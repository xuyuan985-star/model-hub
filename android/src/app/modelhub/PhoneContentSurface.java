package app.modelhub;

import android.app.Activity;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityNodeInfo;
import java.lang.ref.WeakReference;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** UI-thread registry for a single foreground content view. Never register app chrome or a bridge page. */
public final class PhoneContentSurface {
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static WeakReference<Activity> owner = new WeakReference<>(null);
    private static WeakReference<View> surface = new WeakReference<>(null);
    private static long generation;
    private static boolean resumed;
    private static final View.OnLayoutChangeListener layout = (v,l,t,r,b,ol,ot,or,ob) -> {
        if (surface.get() == v && (l!=ol || t!=ot || r!=or || b!=ob)) ++generation;
    };

    private PhoneContentSurface() {}

    static void attach(Activity activity, View content) {
        if (activity.isFinishing() || activity.isDestroyed() || content == null
                || content.getRootView() != activity.getWindow().getDecorView()) return;
        View old = surface.get();
        if (old != null) old.removeOnLayoutChangeListener(layout);
        owner = new WeakReference<>(activity);
        surface = new WeakReference<>(content);
        resumed = activity.hasWindowFocus();
        ++generation;
        content.addOnLayoutChangeListener(layout);
    }

    static void detach(Activity activity) {
        if (owner.get() != activity) return;
        View old = surface.get();
        if (old != null) old.removeOnLayoutChangeListener(layout);
        owner.clear();
        surface.clear();
        resumed = false;
        ++generation;
    }

    static void focus(Activity activity, boolean active) {
        if (owner.get() != activity) return;
        resumed = active;
        ++generation;
    }

    static void userTouch(Activity activity) {
        // An injected gesture is dispatched directly to the registered view, never through Activity.
        if (owner.get() == activity) ++generation;
    }

    private static View checked() {
        Activity a = owner.get();
        View v = surface.get();
        if (!resumed || a == null || v == null || a.isFinishing() || a.isDestroyed()
                || a.isInMultiWindowMode() || a.isInPictureInPictureMode() || !a.hasWindowFocus()
                || !v.isAttachedToWindow() || !v.isShown() || !v.hasWindowFocus() || v.getAlpha() < 1f
                || v.getDisplay() == null || v.getDisplay().getDisplayId() != Display.DEFAULT_DISPLAY
                || v.getRootView() != a.getWindow().getDecorView()
                || (a.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0) return null;
        Rect rect = new Rect();
        if (!v.getGlobalVisibleRect(rect) || rect.width() != v.getWidth() || rect.height() != v.getHeight()) return null;
        return v;
    }

    public static View view(long token) {
        return Looper.myLooper() == Looper.getMainLooper() && token > 0 && token == generation ? checked() : null;
    }

    public static Window window(long token) {
        Activity a = owner.get();
        return a != null && view(token) != null ? a.getWindow() : null;
    }

    public static long token(String pkg, int windowId, int width, int height) {
        return awaitToken(requestToken(pkg, windowId, width, height),500L);
    }

    /** A foreground recheck can start this before walking the accessibility tree. */
    public static FutureTask<Long> requestToken(String pkg, int windowId, int width, int height) {
        if (pkg == null || windowId < 0) return null;
        FutureTask<Long> query = new FutureTask<>(() -> {
            View v = checked();
            if (v == null || !pkg.equals(v.getContext().getPackageName())) return 0L;
            Point size = new Point();
            v.getDisplay().getRealSize(size);
            if (size.x != width || size.y != height) return 0L;
            AccessibilityNodeInfo info = v.getRootView().createAccessibilityNodeInfo();
            if (info == null) return 0L;
            try { return windowId == info.getWindowId() ? generation : 0L; }
            finally { info.recycle(); }
        });
        if (Looper.myLooper() == Looper.getMainLooper()) query.run();
        else if (!main.post(query)) return null;
        return query;
    }

    public static long awaitToken(FutureTask<Long> query, long budgetMs) {
        if (query == null) return 0;
        try { return query.get(Math.max(0,budgetMs), TimeUnit.MILLISECONDS); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        catch (Exception unavailable) { /* unavailable */ }
        finally { if (!query.isDone()) query.cancel(false); }
        return 0;
    }
}
