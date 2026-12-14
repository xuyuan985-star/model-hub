package app.modelhub.phone.a11y;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.SystemClock;
import android.view.Display;

import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import app.modelhub.PhoneContracts;

/**
 * 无障碍截图：优先按窗口截（API 34+），否则截整屏；截之前把自己的悬浮层藏起来。
 * 密码 / 机密输入框涂灰，编号画在图上，缩到长边 1300 以内压 JPEG。
 * 语义照抄 dsh-Go 的 ScreenShooter.kt。
 */
public final class ScreenShooter {
    private ScreenShooter() {}

    private static final int MAX_EDGE = 1300;
    private static final int JPEG_QUALITY = 80;
    private static final int RETRY_SLEEP_MS = 1050;

    /** 图上要标编号的元素。 */
    public static final class Mark {
        public final PhoneContracts.Box bounds;
        public final int id;
        public final String kind;

        public Mark(PhoneContracts.Box bounds, int id, String kind) {
            this.bounds = bounds;
            this.id = id;
            this.kind = kind;
        }
    }

    public static final class Shot {
        public byte[] data;
        public String mime = "image/jpeg";
        public int width;
        public int height;
        /** 页面禁止截图（安全窗口）。 */
        public boolean secure;
        /** 截到的是全黑图。 */
        public boolean black;
        public String error;
    }

    private static final class Raw {
        Bitmap bitmap;
        int errorCode;
        String error;
    }

    public static Shot take(AccessibilityService service, PhoneContracts.UserGate gate, int windowId,
                            List<PhoneContracts.Box> secrets, List<Mark> marks, long budgetMs) {
        Shot shot = new Shot();
        if (Build.VERSION.SDK_INT < 30) {
            shot.error = "本机系统低于 Android 11，不支持无障碍截图";
            return shot;
        }
        long deadline = SystemClock.uptimeMillis() + (budgetMs > 0 ? budgetMs : 8000L);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        Raw raw;
        try {
            raw = request(service, gate, windowId, executor, deadline, 0);
        } finally {
            executor.shutdownNow();
        }

        if (raw.bitmap == null) {
            // 旧系统没有 SECURE_WINDOW 错误码，安全窗口只会回 INTERNAL_ERROR。
            // 方向偏安全：标 secure，让 filterScreen 把图清掉，模型只拿文字。
            boolean secureWindow = raw.errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW
                    || (Build.VERSION.SDK_INT < 34
                        && raw.errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERNAL_ERROR);
            if (secureWindow) {
                shot.secure = true;
                shot.error = "此页面禁止截图（安全窗口）";
            } else if (raw.error != null) {
                shot.error = raw.error;
            } else {
                shot.error = "截图失败（错误码 " + raw.errorCode + "）";
            }
            return shot;
        }

        Bitmap bitmap = raw.bitmap;
        try {
            shot.black = looksBlack(bitmap);
            if (shot.black) shot.error = "截图全黑，无法判断原因；可继续使用文字";
            annotate(bitmap, secrets, marks);
            int w = bitmap.getWidth();
            int h = bitmap.getHeight();
            shot.width = w;
            shot.height = h;
            float factor = Math.min(1f, (float) MAX_EDGE / (float) Math.max(w, h));
            Bitmap scaled = factor >= 1f ? bitmap
                    : Bitmap.createScaledBitmap(bitmap, Math.max(1, Math.round(w * factor)),
                            Math.max(1, Math.round(h * factor)), true);
            ByteArrayOutputStream out = new ByteArrayOutputStream(64 * 1024);
            scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
            shot.data = out.toByteArray();
            if (scaled != bitmap) scaled.recycle();
        } catch (Throwable e) {
            shot.data = null;
            shot.error = "截图处理失败：" + e.getMessage();
        } finally {
            bitmap.recycle();
        }
        return shot;
    }

    private static Raw request(final AccessibilityService service, final PhoneContracts.UserGate gate,
                               final int windowId, Executor executor, long deadline, int attempt) {
        final CountDownLatch latch = new CountDownLatch(1);
        final Raw raw = new Raw();
        AccessibilityService.TakeScreenshotCallback callback =
                new AccessibilityService.TakeScreenshotCallback() {
                    @Override public void onSuccess(AccessibilityService.ScreenshotResult result) {
                        try {
                            HardwareBuffer buffer = result.getHardwareBuffer();
                            Bitmap wrapped = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                            if (wrapped != null) raw.bitmap = wrapped.copy(Bitmap.Config.ARGB_8888, true);
                            buffer.close();
                        } catch (Throwable e) {
                            raw.error = "截图失败：" + e.getMessage();
                        }
                        latch.countDown();
                    }

                    @Override public void onFailure(int errorCode) {
                        raw.errorCode = errorCode;
                        latch.countDown();
                    }
                };

        boolean byWindow = Build.VERSION.SDK_INT >= 34 && windowId >= 0;
        boolean hid = false;
        try {
            // 两条路都要先让悬浮层让开：按窗口截同样会把胶囊 / 确认卡拍进去。
            if (gate != null) {
                gate.hideForCapture(true);
                hid = true;
            }
            if (byWindow) {
                service.takeScreenshotOfWindow(windowId, executor, callback);
            } else {
                service.takeScreenshot(Display.DEFAULT_DISPLAY, executor, callback);
            }
            long wait = Math.max(200L, deadline - SystemClock.uptimeMillis());
            latch.await(wait, TimeUnit.MILLISECONDS);
        } catch (Throwable e) {
            raw.error = "截图失败：" + e.getMessage();
        } finally {
            if (hid && gate != null) gate.hideForCapture(false);
        }

        if (raw.bitmap == null && attempt == 0) {
            // R3-P2-17：按窗口截失败（窗口已不在 / 内部错误）就回落整屏，别让模型白丢一张图。
            boolean windowGone = byWindow
                    && (raw.errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_INVALID_WINDOW
                        || raw.errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERNAL_ERROR);
            if (windowGone && SystemClock.uptimeMillis() + 400L < deadline) {
                return request(service, gate, -1, executor, deadline, attempt + 1);
            }
            if (raw.errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT
                    && SystemClock.uptimeMillis() + RETRY_SLEEP_MS + 400L < deadline) {
                SystemClock.sleep(RETRY_SLEEP_MS);
                return request(service, gate, windowId, executor, deadline, attempt + 1);
            }
        }
        return raw;
    }

    /** 32×32 采样，97% 以上像素接近纯黑就算全黑。 */
    private static boolean looksBlack(Bitmap bitmap) {
        int w = bitmap.getWidth();
        int h = bitmap.getHeight();
        if (w <= 0 || h <= 0) return false;
        int dark = 0;
        int total = 0;
        for (int gy = 0; gy < 32; gy++) {
            for (int gx = 0; gx < 32; gx++) {
                int x = (int) ((gx + 0.5f) * w / 32f);
                int y = (int) ((gy + 0.5f) * h / 32f);
                int px = bitmap.getPixel(Math.min(x, w - 1), Math.min(y, h - 1));
                int max = Math.max(Color.red(px), Math.max(Color.green(px), Color.blue(px)));
                if (max < 12) dark++;
                total++;
            }
        }
        return total > 0 && (double) dark / total >= 0.97;
    }

    private static void annotate(Bitmap bitmap, List<PhoneContracts.Box> secrets, List<Mark> marks) {
        Canvas canvas = new Canvas(bitmap);
        if (secrets != null) {
            Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
            fill.setColor(Color.rgb(128, 128, 128));
            for (int i = 0; i < secrets.size(); i++) {
                PhoneContracts.Box box = secrets.get(i);
                if (box == null || box.isEmpty()) continue;
                canvas.drawRect(new Rect(box.left, box.top, box.right, box.bottom), fill);
            }
        }
        if (marks == null) return;
        Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(2f);
        stroke.setColor(Color.argb(200, 61, 90, 152));
        Paint labelBg = new Paint(Paint.ANTI_ALIAS_FLAG);
        labelBg.setColor(Color.argb(230, 33, 50, 98));
        Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
        text.setColor(Color.WHITE);
        text.setTextSize(18f);
        text.setTypeface(Typeface.DEFAULT_BOLD);
        Paint halo = new Paint(Paint.ANTI_ALIAS_FLAG);
        halo.setColor(Color.WHITE);
        halo.setTextSize(18f);
        halo.setTypeface(Typeface.DEFAULT_BOLD);
        halo.setStyle(Paint.Style.STROKE);
        halo.setStrokeWidth(1.5f);

        for (int i = 0; i < marks.size(); i++) {
            Mark mark = marks.get(i);
            if (mark == null || mark.bounds == null || mark.bounds.isEmpty()) continue;
            if (ScreenFormat.KIND_LIST.equals(mark.kind)) continue;
            RectF rect = new RectF(mark.bounds.left, mark.bounds.top, mark.bounds.right, mark.bounds.bottom);
            canvas.drawRoundRect(rect, 6f, 6f, stroke);
            String label = String.valueOf(mark.id);
            float width = text.measureText(label);
            float x = rect.left;
            float y = Math.max(rect.top, 20f);
            canvas.drawRoundRect(new RectF(x, y - 20f, x + width + 10f, y + 4f), 4f, 4f, labelBg);
            canvas.drawText(label, x + 5f, y, halo);
            canvas.drawText(label, x + 5f, y, text);
        }
    }
}
