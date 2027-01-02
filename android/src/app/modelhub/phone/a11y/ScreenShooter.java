package app.modelhub.phone.a11y;

import app.modelhub.phone.core.VisualComparison;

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
        int[] cells;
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

    // Read only the two known native display fields. This path never produces an image payload.
    static String digits(AccessibilityService service, VisionWindow window, PhoneContracts.Box formula,
                         PhoneContracts.Box result, PhoneContracts.Action.Live valid) {
        if (Build.VERSION.SDK_INT < 30) return null;
        ExecutorService executor = Executors.newSingleThreadExecutor();
        Bitmap bitmap = null;
        try {
            Raw raw = request(service, window.id, executor, SystemClock.uptimeMillis()+2600L, 0, valid);
            bitmap = raw.bitmap;
            if (bitmap == null || !valid.allowed() || looksBlack(bitmap)) return null;
            if (bitmap.getWidth() != window.screen.width() || bitmap.getHeight() != window.screen.height()) {
                if (Build.VERSION.SDK_INT < 34 || bitmap.getWidth() != window.window.width()
                        || bitmap.getHeight() != window.window.height()) return null;
                formula = offset(formula, window.window);
                result = offset(result, window.window);
            }
            String expression = NumberReadout.read(bitmap, formula);
            String value = NumberReadout.read(bitmap, result);
            if (!valid.allowed() || expression == null || value == null || expression.length()>48 || value.length()>48) return null;
            return "算式[" + expression + "] 结果[" + value + "]";
        } finally {
            if (bitmap != null) bitmap.recycle();
            executor.shutdownNow();
        }
    }

    private static PhoneContracts.Box offset(PhoneContracts.Box b, PhoneContracts.Box area) {
        return new PhoneContracts.Box(b.left-area.left, b.top-area.top, b.right-area.left, b.bottom-area.top);
    }

    static Shot take(AccessibilityService service, VisionWindow window, List<Mark> marks, long budgetMs) {
        return take(service,window,marks,budgetMs,false);
    }

    static Shot compare(AccessibilityService service, VisionWindow window,long budgetMs) {
        return take(service,window,java.util.Collections.emptyList(),budgetMs,true);
    }

    private static Shot take(AccessibilityService service, VisionWindow window,List<Mark> marks,long budgetMs,boolean local) {
        Shot shot = new Shot();
        if (window.contentToken == 0 && Build.VERSION.SDK_INT < 30) {
            shot.error = "本机系统低于 Android 11，不支持无障碍截图";
            return shot;
        }
        Raw raw;
        if (window.contentToken > 0) {
            raw = new Raw();
            raw.bitmap = ContentTouch.capture(window, budgetMs);
            if (raw.bitmap == null) {
                shot.error = "当前内容窗口已切换或无法安全取图。";
                return shot;
            }
        } else {
            long deadline = SystemClock.uptimeMillis() + (budgetMs > 0 ? budgetMs : 8000L);
            ExecutorService executor = Executors.newSingleThreadExecutor();
            try {
                raw = request(service, window.id, executor, deadline, 0, null);
            } finally {
                executor.shutdownNow();
            }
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
            if (shot.black) {
                shot.error = "截图全黑，无法判断原因；可继续使用文字";
                return shot;
            }
            boolean liveContent = window.contentToken > 0;
            // Window captures can omit the status bar. Put them back into display coordinates
            // before masking, so both tap_xy and redaction use exactly the same origin.
            if (liveContent) {
                PhoneContracts.Box reduced=ContentTouch.frameBox(window.screen,window.screen);
                if (bitmap.getWidth()!=reduced.width() || bitmap.getHeight()!=reduced.height()) {
                    shot.error="无法核对内容截图尺寸。";
                    return shot;
                }
                // Outward padding protects both pixel resampling and rounding at
                // the padded view boundary. Keep the original masks for touch.
                Canvas canvas=new Canvas(bitmap);
                Paint fill=new Paint();
                fill.setColor(Color.rgb(128,128,128));
                for (PhoneContracts.Box hidden:window.masks) {
                    PhoneContracts.Box mask=ContentTouch.frameBox(window.screen,hidden);
                    canvas.drawRect(mask.left-2,mask.top-2,mask.right+2,mask.bottom+2,fill);
                }
            } else if (bitmap.getWidth() != window.screen.width() || bitmap.getHeight() != window.screen.height()) {
                if (Build.VERSION.SDK_INT < 34 || bitmap.getWidth() != window.window.width()
                        || bitmap.getHeight() != window.window.height()) {
                    shot.error = "无法核对窗口与截图的坐标，仅使用文字";
                    return shot;
                }
                Bitmap display = Bitmap.createBitmap(window.screen.width(), window.screen.height(), Bitmap.Config.ARGB_8888);
                new Canvas(display).drawBitmap(bitmap, window.window.left, window.window.top, null);
                bitmap.recycle();
                bitmap = display;
            }
            Bitmap pooled=Bitmap.createScaledBitmap(bitmap,2*VisualComparison.COLS,2*VisualComparison.ROWS,true);
            int[] sample=new int[pooled.getWidth()*pooled.getHeight()];
            try {
                pooled.getPixels(sample,0,pooled.getWidth(),0,0,pooled.getWidth(),pooled.getHeight());
                shot.cells=VisualComparison.measure(sample,window.screen,window.masks);
            } finally {
                java.util.Arrays.fill(sample,0);
                if (pooled!=bitmap) pooled.recycle();
            }
            if (local) {
                shot.width=bitmap.getWidth();
                shot.height=bitmap.getHeight();
                return shot;
            }
            if (!liveContent) annotate(bitmap, window.masks, marks);
            int w = bitmap.getWidth();
            int h = bitmap.getHeight();
            shot.width = w;
            shot.height = h;
            float factor = liveContent ? 1f : Math.min(1f, (float)MAX_EDGE / (float)Math.max(w,h));
            Bitmap scaled = factor >= 1f ? bitmap
                    : Bitmap.createScaledBitmap(bitmap, Math.max(1, Math.round(w * factor)),
                            Math.max(1, Math.round(h * factor)), true);
            ByteArrayOutputStream out = new ByteArrayOutputStream(64 * 1024);
            scaled.compress(Bitmap.CompressFormat.JPEG, liveContent ? 68 : JPEG_QUALITY, out);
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

    // PhoneCore holds the overlay hidden until the post-capture window check is complete.
    private static Raw request(final AccessibilityService service, final int windowId, Executor executor, long deadline, int attempt,
                               PhoneContracts.Action.Live valid) {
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

        if (valid!=null && !valid.allowed()) return raw;
        boolean byWindow = Build.VERSION.SDK_INT >= 34 && windowId >= 0;
        try {
            if (byWindow) {
                service.takeScreenshotOfWindow(windowId, executor, callback);
            } else {
                service.takeScreenshot(Display.DEFAULT_DISPLAY, executor, callback);
            }
            long wait = Math.max(200L, deadline - SystemClock.uptimeMillis());
            latch.await(wait, TimeUnit.MILLISECONDS);
        } catch (Throwable e) {
            raw.error = "截图失败：" + e.getMessage();
        }

        if (raw.bitmap == null && attempt == 0) {
            if (raw.errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT
                    && SystemClock.uptimeMillis() + RETRY_SLEEP_MS + 400L < deadline) {
                SystemClock.sleep(RETRY_SLEEP_MS);
                return request(service, windowId, executor, deadline, attempt + 1, valid);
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
