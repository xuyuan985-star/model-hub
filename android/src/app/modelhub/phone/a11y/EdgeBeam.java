package app.modelhub.phone.a11y;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.Shader;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;

/**
 * 屏幕四边的光带：正在替用户操作时亮起，暂停时变暗，全屏不可触摸。
 * 语义照抄 dsh-Go 的 EdgeBeam.kt（自绘，不吃触摸）。
 */
public final class EdgeBeam {

    private static final int BAND_DP = 28;
    private static final int LINE_DP = 2;
    private static final long FRAME_MS = 16L;

    private final Context context;
    private final WindowManager wm;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final float density;

    private BeamView view;
    private WindowManager.LayoutParams params;
    private boolean attached;
    private boolean on;
    private boolean paused;
    private boolean hidden;
    private float level;
    /** 拆除后 frame 不再自续，set / setHidden 也不再重排。 */
    private volatile boolean destroyed;

    private final Runnable frame = new Runnable() {
        @Override public void run() {
            if (destroyed) return;
            float target = on && !hidden ? 1f : 0f;
            float step = 1f / 12f;
            if (level < target) level = Math.min(target, level + step);
            else if (level > target) level = Math.max(target, level - step);
            if (view != null) view.invalidate();
            if (level != target && !destroyed) main.postDelayed(this, FRAME_MS);
        }
    };

    public EdgeBeam(Context context, WindowManager wm) {
        this.context = context;
        this.wm = wm;
        this.density = context.getResources().getDisplayMetrics().density;
    }

    public View root() {
        return view;
    }

    /** 挂上全屏窗口；已经挂过只刷新尺寸。 */
    public void attach(String title, boolean dark, long seed, boolean startHidden) {
        main.post(new Runnable() {
            @Override public void run() {
                hidden = startHidden;
                if (attached) {
                    relayout();
                    return;
                }
                view = new BeamView();
                view.setVisibility(startHidden ? View.INVISIBLE : View.VISIBLE);
                params = new WindowManager.LayoutParams(
                        WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                        PixelFormat.TRANSLUCENT);
                params.gravity = Gravity.TOP | Gravity.LEFT;
                params.setTitle(title);
                Point size = new Point();
                wm.getDefaultDisplay().getRealSize(size);
                params.width = Math.max(size.x, 1);
                params.height = Math.max(size.y, 1);
                try {
                    wm.addView(view, params);
                    attached = true;
                } catch (Throwable e) {
                    view = null;
                    params = null;
                    attached = false;
                }
            }
        });
    }

    public void set(boolean on, boolean paused) {
        main.post(new Runnable() {
            @Override public void run() {
                if (destroyed) return;
                EdgeBeam.this.on = on;
                EdgeBeam.this.paused = paused;
                main.removeCallbacks(frame);
                main.post(frame);
            }
        });
    }

    public void setHidden(final boolean hide) {
        main.post(new Runnable() {
            @Override public void run() {
                if (destroyed) return;
                hidden = hide;
                if (view != null) view.setVisibility(hide ? View.INVISIBLE : View.VISIBLE);
                main.removeCallbacks(frame);
                main.post(frame);
            }
        });
    }

    public void relayout() {
        if (!attached || view == null || params == null) return;
        Point size = new Point();
        wm.getDefaultDisplay().getRealSize(size);
        params.width = Math.max(size.x, 1);
        params.height = Math.max(size.y, 1);
        try {
            wm.updateViewLayout(view, params);
        } catch (Throwable ignored) {
            // 窗口已被移除。
        }
    }

    /** 服务拆除：停掉自续的 frame，再移除窗口。 */
    public void destroy() {
        destroyed = true;
        main.removeCallbacks(frame);
        detach(false);
    }

    public void detach(final boolean animated) {
        main.post(new Runnable() {
            @Override public void run() {
                main.removeCallbacks(frame);
                if (!animated) level = 0f;
                if (attached && view != null) {
                    try {
                        wm.removeView(view);
                    } catch (Throwable ignored) {
                        // 已移除。
                    }
                }
                view = null;
                params = null;
                attached = false;
                on = false;
                paused = false;
                level = 0f;
            }
        });
    }

    private final class BeamView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        BeamView() {
            super(context);
            setWillNotDraw(false);
        }

        @Override protected void onDraw(Canvas canvas) {
            if (level <= 0.01f) return;
            int w = getWidth();
            int h = getHeight();
            if (w <= 0 || h <= 0) return;
            int alpha = (int) (255f * level * (paused ? 0.5f : 1f));
            int r = paused ? 214 : 61;
            int g = paused ? 158 : 122;
            int b = paused ? 46 : 255;
            int core = Color.argb(alpha, r, g, b);
            int none = Color.argb(0, r, g, b);
            float band = BAND_DP * density;
            float line = LINE_DP * density;

            paint.setStyle(Paint.Style.FILL);
            paint.setShader(new LinearGradient(0, 0, 0, band, core, none, Shader.TileMode.CLAMP));
            canvas.drawRect(0, 0, w, band, paint);
            paint.setShader(new LinearGradient(0, h, 0, h - band, core, none, Shader.TileMode.CLAMP));
            canvas.drawRect(0, h - band, w, h, paint);
            paint.setShader(new LinearGradient(0, 0, band, 0, core, none, Shader.TileMode.CLAMP));
            canvas.drawRect(0, 0, band, h, paint);
            paint.setShader(new LinearGradient(w, 0, w - band, 0, core, none, Shader.TileMode.CLAMP));
            canvas.drawRect(w - band, 0, w, h, paint);

            paint.setShader(null);
            paint.setColor(core);
            canvas.drawRect(0, 0, w, line, paint);
            canvas.drawRect(0, h - line, w, h, paint);
            canvas.drawRect(0, 0, line, h, paint);
            canvas.drawRect(w - line, 0, w, h, paint);
        }
    }
}
