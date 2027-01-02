package app.modelhub.phone.a11y;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.PixelCopy;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;

import app.modelhub.PhoneContentSurface;
import app.modelhub.PhoneContracts.Action;
import app.modelhub.PhoneContracts.Box;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** Only the registered content view. No global input or display-capture fallback. */
final class ContentTouch {
    private ContentTouch() {}

    /** Main thread only. Bind the copied pixels and subsequent input to the same visible rectangle. */
    private static View resolve(long token) {
        View view = PhoneContentSurface.view(token);
        Window window = PhoneContentSurface.window(token);
        if (view == null || window == null || !view.isAttachedToWindow() || !view.hasWindowFocus()
                || !view.isShown() || !view.isEnabled() || view.getAlpha() != 1f || !view.getMatrix().isIdentity()
                || view.getRootView() != window.getDecorView()
                || (window.getAttributes().flags & (WindowManager.LayoutParams.FLAG_SECURE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE)) != 0) return null;
        WindowInsets insets = view.getRootWindowInsets();
        if (Build.VERSION.SDK_INT >= 30 && insets != null && insets.isVisible(WindowInsets.Type.ime())) return null;
        return view;
    }

    private static Box bounds(View view) {
        int[] xy = new int[2];
        view.getLocationOnScreen(xy);
        return new Box(xy[0], xy[1], xy[0] + view.getWidth(), xy[1] + view.getHeight());
    }

    static Bitmap capture(VisionWindow visual, long budgetMs) {
        return capture(visual, budgetMs, 0,0);
    }

    static final int LONG_EDGE = 896;
    static Box frameBox(Box screen,Box area) {
        float scale = Math.min(1f,LONG_EDGE/(float)Math.max(screen.width(),screen.height()));
        return new Box(Math.round(area.left*scale), Math.round(area.top*scale),
                Math.round(area.right*scale),Math.round(area.bottom*scale));
    }

    // Sample the view directly into a small bitmap. No full-screen capture, encoding or I/O.
    static Bitmap capture(VisionWindow visual, long budgetMs, boolean sample) {
        int edge=sample ? ContentMotion.EDGE : 0;
        return capture(visual,budgetMs,edge,edge);
    }

    static Bitmap capture(VisionWindow visual, long budgetMs, int width, int height) {
        if (width<0 || height<0 || width>1024 || height>1024 || (height==0)!=(width==0)) return null;
        boolean sample = width>0;
        if (Build.VERSION.SDK_INT < 26 || Looper.myLooper() == Looper.getMainLooper()) return null;
        Handler main = new Handler(Looper.getMainLooper());
        CompletableFuture<Bitmap> ready = new CompletableFuture<>();
        main.post(() -> {
            if (ready.isDone()) return;
            try {
                View view = resolve(visual.contentToken);
                if (view == null) { ready.complete(null); return; }
                Box area = bounds(view);
                if (sample && !area.toString().equals(String.valueOf(visual.contentBounds))) {
                    ready.complete(null);
                    return;
                }
                if (area.intersect(visual.screen).area() != area.area() ||
                        area.area() < visual.screen.area() * 0.75) { ready.complete(null); return; }
                int[] position = new int[2];
                view.getLocationInWindow(position);
                Rect region = new Rect(position[0], position[1], position[0]+area.width(), position[1]+area.height());
                // Scale in PixelCopy, never allocate a full-size display bitmap for
                // an observation that will be sent at reduced resolution.
                Box reduced = sample ? null : frameBox(visual.screen,area);
                Bitmap copy = Bitmap.createBitmap(sample ? width : reduced.width(),
                        sample ? height : reduced.height(), Bitmap.Config.ARGB_8888);
                PixelCopy.request(PhoneContentSurface.window(visual.contentToken), region, copy, result -> {
                    boolean retained = false;
                    try {
                        if (result == PixelCopy.SUCCESS && !ready.isDone() && view == resolve(visual.contentToken)
                                && area.toString().equals(bounds(view).toString())) {
                            if (!sample) visual.contentBounds = area;
                            retained = ready.complete(copy);
                        }
                    } finally {
                        if (!retained) { copy.recycle(); ready.complete(null); }
                    }
                }, main);
            } catch (RuntimeException unavailable) { ready.complete(null); }
        });
        try {
            Bitmap copy = ready.get(Math.min(budgetMs, 2500L), TimeUnit.MILLISECONDS);
            if (copy == null) return null;
            if (sample) return copy;
            Box area = visual.contentBounds;
            if (area.area() == visual.screen.area()) return copy;
            try {
                Box screen=frameBox(visual.screen,visual.screen);
                Box reduced=frameBox(visual.screen,area);
                Bitmap padded = Bitmap.createBitmap(screen.width(), screen.height(), Bitmap.Config.ARGB_8888);
                new Canvas(padded).drawBitmap(copy,null,new Rect(reduced.left,reduced.top,reduced.right,reduced.bottom),null);
                return padded;
            } finally { copy.recycle(); }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (Exception unavailable) {
            // PixelCopy has no cancellation API. A late result is recycled by its callback.
        } finally { ready.cancel(false); }
        return null;
    }

    static boolean permits(VisionWindow v, Action a, int x, int y, int endX, int endY) {
        Box box = v.contentBounds;
        return box != null && v.contentToken > 0 && v.contentToken == a.contentToken && a.owner > 0
                && x >= box.left && x < box.right && y >= box.top && y < box.bottom
                && endX >= box.left && endX < box.right && endY >= box.top && endY < box.bottom
                && !UiTree.crossesSecretField(v.masks, x, y, endX, endY);
    }

    // Called on the main thread for every sample of a live drag.
    static View sameView(VisionWindow v) {
        View view = resolve(v.contentToken);
        return view != null && v.contentBounds != null && v.contentBounds.toString().equals(bounds(view).toString())
                ? view : null;
    }

    /** Immutable display-space polyline. Check the actual segments, never the shortcut between endpoints. */
    static final class Stroke {
        private final int[] xy;
        final int segments;
        private Stroke(int[] xy) { this.xy = xy; segments = xy.length / 2 - 1; }

        static Stroke prepare(VisionWindow v, VisionWindow current, Action a, int width, int height) {
            return prepare(v,current,a,width,height,null);
        }

        private static Stroke blocked(String[] why,String reason) {
            if (why!=null) why[0]=reason;
            return null;
        }

        static Stroke prepare(VisionWindow v, VisionWindow current, Action a, int width, int height,String[] why) {
            boolean swipe = "swipe".equals(a.gesture);
            int n = a.path == null ? 0 : a.path.length;
            if (v==null || a.owner<=0 || a.contentToken!=v.contentToken ||
                    width <= 0 || height <= 0 || !v.samePage(current) || a.path != null
                    && (!swipe || n == 0 || n % 2 != 0 || n > Action.MAX_WAYPOINTS * 2))
                return blocked(why,"任务或截图已变化");
            int[] p = new int[n+4];
            p[0] = a.x; p[1] = a.y;
            if (n != 0) System.arraycopy(a.path, 0, p, 2, n);
            p[n+2] = swipe ? a.x2 : a.x;
            p[n+3] = swipe ? a.y2 : a.y;
            double fx = (double)v.screen.width()/width, fy = (double)v.screen.height()/height;
            for (int i = 0; i < p.length; i += 2) {
                if (p[i] < 0 || p[i] >= width || p[i+1] < 0 || p[i+1] >= height)
                    return blocked(why,"坐标超出截图");
                p[i] = (int)Math.round(p[i] * fx);
                p[i+1] = (int)Math.round(p[i+1] * fy);
                if (!v.window.contains(p[i],p[i+1]) || !current.window.contains(p[i],p[i+1]))
                    return blocked(why,"坐标超出窗口");
                if (i>0) {
                    String source=v.obstruction(p[i-2],p[i-1],p[i],p[i+1]);
                    if (source!=null) return blocked(why,"第 "+(i/2)+" 段遇到原图"+source);
                    String live=current.obstruction(p[i-2],p[i-1],p[i],p[i+1]);
                    if (live!=null) return blocked(why,"第 "+(i/2)+" 段遇到当前"+live);
                    if (v.contentToken>0 && !permits(v,a,p[i-2],p[i-1],p[i],p[i+1]))
                        return blocked(why,"坐标超出内容范围");
                }
            }
            return new Stroke(p);
        }

        int x(int point) { return xy[2*point]; }
        int y(int point) { return xy[2*point+1]; }

        boolean crosses(Box cover) {
            for (int i = 2; i < xy.length; i += 2)
                if (cover.intersectsSegment(xy[i-2],xy[i-1],xy[i],xy[i+1])) return true;
            return false;
        }

        long until(int segment, long duration) { return duration * (segment + 1) / segments; }

        float at(int segment, int axis, long elapsed, long duration) {
            int i = 2 * segment + axis;
            long start = segment * duration / segments, end = until(segment, duration);
            float t = Math.max(0f, Math.min(1f, (elapsed-start)/(float)(end-start)));
            return xy[i] + t * (xy[i+2]-xy[i]);
        }
    }

    enum Outcome {
        SENT(""), NO_TARGET("未锁定可跟随目标，未触摸"), INVALID("手势参数无效"), LOST("触摸窗口已变化"), STOPPED("触摸授权中断或出现遮挡"),
        LATE("触摸线程掉帧"), STALE_FRAME("视觉采样超时"), CHECK_TIMEOUT("窗口复核超时"),
        REFUSED("页面未接收触摸"), TIMEOUT("手势回执超时"), ERROR("手势派发中断");
        final String reason;
        Outcome(String reason) { this.reason = reason; }
    }

    static Outcome dispatch(VisionWindow v, Action a, Stroke stroke, Action.Live active) {
        if (stroke == null || v.contentToken <= 0 || a.contentToken != v.contentToken || a.owner <= 0
                || Looper.myLooper() == Looper.getMainLooper()) return Outcome.INVALID;
        final boolean swipe = "swipe".equals(a.gesture);
        if (!swipe && !"tap".equals(a.gesture) && !"long".equals(a.gesture)) return Outcome.INVALID;
        final long duration = swipe ? a.durationMs : "long".equals(a.gesture) || a.longPress
                ? ViewConfiguration.getLongPressTimeout() + 180L : 65L;
        if (swipe && (duration < 100 || duration > 2000)) return Outcome.INVALID;
        Handler main = new Handler(Looper.getMainLooper());
        CompletableFuture<Outcome> done = new CompletableFuture<>();
        long deadline = SystemClock.uptimeMillis() + duration + 1000L;
        main.post(new Runnable() {
            View receiver;
            long down, previous;
            int segment;
            float lastX, lastY;
            void cancel(long now, Outcome why) {
                try {
                    if (receiver != null && receiver.isAttachedToWindow()) send(MotionEvent.ACTION_CANCEL,now);
                } catch (RuntimeException detached) { /* The receiver is no longer usable. */ }
                finally { done.complete(why); }
            }
            boolean send(int type, long now) {
                MotionEvent event = MotionEvent.obtain(down, now, type, lastX, lastY, 0);
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                try { return receiver.dispatchTouchEvent(event); }
                finally { event.recycle(); }
            }
            public void run() {
                long now = SystemClock.uptimeMillis();
                try {
                    View view = resolve(v.contentToken);
                    if (done.isDone() || now > deadline) { cancel(now,Outcome.TIMEOUT); return; }
                    if (view == null || !v.contentBounds.toString().equals(bounds(view).toString())
                            || receiver != null && receiver != view) { cancel(now,Outcome.LOST); return; }
                    if (!active.allowed()) { cancel(now,Outcome.STOPPED); return; }
                    if (swipe && receiver != null && now - previous > 200L) {
                        cancel(now,Outcome.LATE);
                        return;
                    }
                    boolean first = receiver == null;
                    if (first) { receiver = view; down = now; }
                    previous = now;
                    long elapsed = now - down;
                    lastX = stroke.at(segment,0,elapsed,duration) - v.contentBounds.left;
                    lastY = stroke.at(segment,1,elapsed,duration) - v.contentBounds.top;
                    // Even a late frame must land on each corner, never cut through a masked region.
                    if (elapsed >= stroke.until(segment,duration) && ++segment == stroke.segments) {
                        // Some views apply displacement only on MOVE and use UP solely to release.
                        if (swipe && !send(MotionEvent.ACTION_MOVE,now)) { cancel(now,Outcome.REFUSED); return; }
                        if (swipe && (done.isDone() || resolve(v.contentToken) != receiver || !active.allowed())) {
                            cancel(now,Outcome.STOPPED);
                            return;
                        }
                        done.complete(send(MotionEvent.ACTION_UP,now) ? Outcome.SENT : Outcome.REFUSED);
                        return;
                    }
                    if ((first || swipe) && !send(first ? MotionEvent.ACTION_DOWN : MotionEvent.ACTION_MOVE,now)) {
                        if (first) done.complete(Outcome.REFUSED); else cancel(now,Outcome.REFUSED);
                        return;
                    }
                    long next = Math.min(now+16L, down+stroke.until(segment,duration));
                    if (!main.postAtTime(this,next)) cancel(now,Outcome.ERROR);
                } catch (RuntimeException interrupted) { cancel(now,Outcome.ERROR); }
            }
        });
        try { return done.get(duration + 1100L, TimeUnit.MILLISECONDS); }
        catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
        catch (Exception unavailable) { /* An unacknowledged input must not be repeated. */ }
        finally { done.cancel(false); }
        return Outcome.TIMEOUT;
    }
}
