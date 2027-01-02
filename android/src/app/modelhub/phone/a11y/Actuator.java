package app.modelhub.phone.a11y;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Log;
import android.view.ViewConfiguration;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import app.modelhub.PhoneContracts;

/**
 * 动作落地：节点动作 → 可点祖先 → 手势，三级降级。
 * 所有派发都在系统调用前核验任务与实际窗口，触摸路径须避开在屏悬浮层。
 */
public final class Actuator {

    public enum Via { NODE, ANCESTOR, GESTURE }

    public static final class Outcome {
        public final boolean accepted;
        public final Via via;
        public final boolean attempted;

        public Outcome(boolean accepted, Via via, boolean attempted) {
            this.accepted = accepted;
            this.via = via;
            this.attempted = attempted;
        }
    }

    private static final long SWIPE_MS = 350L;
    private static final long TAP_MS = 60L;
    private static final long GESTURE_GRACE_MS = 2000L;
    private static final int ANCESTOR_DEPTH = 4;

    private final AccessibilityService service;
    private final HandlerThread gestureThread;
    private final Handler gestureHandler;

    public Actuator(AccessibilityService service) {
        this.service = service;
        this.gestureThread = new HandlerThread("modelhub-a11y-gesture");
        this.gestureThread.start();
        this.gestureHandler = new Handler(this.gestureThread.getLooper());
    }

    public void close() {
        gestureThread.quitSafely();
    }

    // ------------------------------------------------------------------ 点击

    Outcome click(DispatchGuard guard, AccessibilityNodeInfo node, PhoneContracts.Box bounds,
                         PhoneContracts.Box screen, boolean longPress) {
        if (node == null || bounds == null || screen == null) return new Outcome(false, null, false);
        int action = longPress
                ? AccessibilityNodeInfo.ACTION_LONG_CLICK
                : AccessibilityNodeInfo.ACTION_CLICK;
        if (able(node, longPress)) {
            if (!guard.allow(node.getWindowId())) return new Outcome(false, null, false);
            boolean ok = node.performAction(action);
            return new Outcome(ok, ok ? Via.NODE : null, true);
        }
        // 被禁用的控件不点祖先：用户看到的就是灰的，替它找别的入口只会点到别的东西。
        if (!node.isEnabled()) return new Outcome(false, null, false);

        // 祖先链在一次点击里只取一次，不能 recycle：还要继续往上取它的父节点。
        // 中间节点也不 recycle：SDK<33 上 getParent() 可能返回 TreeCapture 手里同一批实例，
        // 提前 recycle 会让 cap.recycle() 二次回收抛 IllegalStateException。
        Rect rect = new Rect();
        AccessibilityNodeInfo current = node;
        for (int depth = 0; depth < ANCESTOR_DEPTH; depth++) {
            AccessibilityNodeInfo parent = current.getParent();
            if (parent == null) break;
            if (able(parent, longPress)) {
                parent.getBoundsInScreen(rect);
                if (rect.contains(bounds.centerX(), bounds.centerY())) {
                    if (!guard.allow(parent.getWindowId())) return new Outcome(false, null, false);
                    boolean ok = parent.performAction(action);
                    return new Outcome(ok, ok ? Via.ANCESTOR : null, true);
                }
            }
            current = parent;
        }

        PhoneContracts.Box visible = bounds.intersect(screen);
        if (visible.isEmpty()) return new Outcome(false, null, false);
        boolean ok = tap(guard, visible.centerX(), visible.centerY(), longPress);
        return new Outcome(ok, ok ? Via.GESTURE : null, !guard.refused());
    }

    private static boolean able(AccessibilityNodeInfo node, boolean longPress) {
        return node.isEnabled() && (longPress ? node.isLongClickable() : node.isClickable());
    }

    // ------------------------------------------------------------------ 手势

    boolean tap(DispatchGuard guard, int x, int y, boolean longPress) {
        Path path = new Path();
        path.moveTo(x, y);
        long duration = longPress
                ? (long) ViewConfiguration.getLongPressTimeout() + 300L
                : TAP_MS;
        return gesture(guard, stroke(path, duration), duration, x, y);
    }

    private boolean swipe(DispatchGuard guard, int x1, int y1, int x2, int y2, long durationMs) {
        Path path = new Path();
        path.moveTo(x1, y1);
        path.lineTo(x2, y2);
        long duration = durationMs <= 0 ? SWIPE_MS : durationMs;
        return gesture(guard, stroke(path, duration), duration, x1, y1, x2, y2);
    }

    /** Android sends a single pointer down / up pair for this entire checked path. */
    boolean swipe(DispatchGuard guard, ContentTouch.Stroke stroke, long durationMs) {
        if (stroke==null || durationMs<100 || durationMs>2000) return false;
        Path path=new Path();
        path.moveTo(stroke.x(0),stroke.y(0));
        for (int i=1;i<=stroke.segments;i++) path.lineTo(stroke.x(i),stroke.y(i));
        int[] points = new int[(stroke.segments+1)*2];
        for (int i=0; i<=stroke.segments; i++) {
            points[i*2] = stroke.x(i);
            points[i*2+1] = stroke.y(i);
        }
        return gesture(guard,stroke(path,durationMs),durationMs,points);
    }

    private static GestureDescription stroke(Path path, long duration) {
        return new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0L, duration))
                .build();
    }

    private boolean gesture(DispatchGuard guard, GestureDescription description, long durationMs, int... points) {
        try {
            final CountDownLatch latch = new CountDownLatch(1);
            final boolean[] completed = new boolean[1];
            if (!guard.allow(-1, points)) return false;
            boolean dispatched = service.dispatchGesture(description,
                    new AccessibilityService.GestureResultCallback() {
                        @Override public void onCompleted(GestureDescription d) {
                            completed[0] = true;
                            latch.countDown();
                        }

                        @Override public void onCancelled(GestureDescription d) {
                            latch.countDown();
                        }
                    }, gestureHandler);
            if (!dispatched) {
                Log.w("ModelHub", "手势没有发出去");
                return false;
            }
            latch.await(durationMs + GESTURE_GRACE_MS, TimeUnit.MILLISECONDS);
            if (!completed[0]) Log.w("ModelHub", "手势未获系统确认（被取消或超时）");
            return completed[0];
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    // ------------------------------------------------------------------ 输入

    boolean setText(DispatchGuard guard, AccessibilityNodeInfo node, String text) {
        if (node == null) return false;
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (!node.isFocused()) {
            if (!guard.allow(node.getWindowId())) return false;
            node.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        }
        return guard.allow(node.getWindowId()) && node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
    }

    // ------------------------------------------------------------------ 滚动

    public boolean hasNativeScroll(int bits, boolean horizontal, String direction) {
        return scrollAction(bits, horizontal, direction) != null;
    }

    Outcome scroll(DispatchGuard guard, AccessibilityNodeInfo node, int bits, boolean horizontal,
                          PhoneContracts.Box bounds, PhoneContracts.Box screen, String direction) {
        if (bounds == null || screen == null) return new Outcome(false, null, false);
        Integer action = scrollAction(bits, horizontal, direction);
        if (node != null && action != null) {
            if (!guard.allow(node.getWindowId())) return new Outcome(false, null, false);
            boolean ok = node.performAction(action.intValue());
            return new Outcome(ok, ok ? Via.NODE : null, true);
        }
        // 手势区去掉顶 5%（状态栏）和底 6%（导航条 / 手势条），免得划出系统手势。
        PhoneContracts.Box area = bounds.intersect(new PhoneContracts.Box(
                screen.left,
                screen.top + screen.height() / 20,
                screen.right,
                screen.bottom - screen.height() * 6 / 100));
        if (area.isEmpty() || area.height() < 40 || area.width() < 40) return new Outcome(false, null, false);
        int cx = area.centerX();
        int cy = area.centerY();
        int dy = area.height() * 3 / 10;
        int dx = area.width() * 3 / 10;
        String dir = direction == null ? "" : direction.toLowerCase(java.util.Locale.ROOT);
        boolean ok;
        if ("down".equals(dir)) {
            ok = swipe(guard, cx, cy + dy, cx, cy - dy, SWIPE_MS); // 看下面：手指往上滑
        } else if ("up".equals(dir)) {
            ok = swipe(guard, cx, cy - dy, cx, cy + dy, SWIPE_MS);
        } else if ("right".equals(dir)) {
            ok = swipe(guard, cx + dx, cy, cx - dx, cy, SWIPE_MS);
        } else if ("left".equals(dir)) {
            ok = swipe(guard, cx - dx, cy, cx + dx, cy, SWIPE_MS);
        } else {
            return new Outcome(false, null, false);
        }
        return new Outcome(ok, ok ? Via.GESTURE : null, !guard.refused());
    }

    private static Integer scrollAction(int bits, boolean horizontal, String direction) {
        String dir = direction == null ? "" : direction.toLowerCase(java.util.Locale.ROOT);
        if ("down".equals(dir)) {
            if ((bits & PhoneContracts.Scroll.DOWN) != 0) return id(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN);
            if (!horizontal && (bits & PhoneContracts.Scroll.FORWARD) != 0) return Integer.valueOf(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD);
        } else if ("up".equals(dir)) {
            if ((bits & PhoneContracts.Scroll.UP) != 0) return id(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP);
            if (!horizontal && (bits & PhoneContracts.Scroll.BACKWARD) != 0) return Integer.valueOf(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
        } else if ("right".equals(dir)) {
            if ((bits & PhoneContracts.Scroll.RIGHT) != 0) return id(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT);
            if (horizontal && (bits & PhoneContracts.Scroll.FORWARD) != 0) return Integer.valueOf(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD);
        } else if ("left".equals(dir)) {
            if ((bits & PhoneContracts.Scroll.LEFT) != 0) return id(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT);
            if (horizontal && (bits & PhoneContracts.Scroll.BACKWARD) != 0) return Integer.valueOf(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
        }
        return null;
    }

    private static Integer id(AccessibilityNodeInfo.AccessibilityAction action) {
        return action == null ? null : Integer.valueOf(action.getId());
    }

    // ------------------------------------------------------------------ 全局键

    boolean global(DispatchGuard guard, String key) {
        String k = key == null ? "" : key.toLowerCase(java.util.Locale.ROOT);
        int action;
        if ("back".equals(k)) action = AccessibilityService.GLOBAL_ACTION_BACK;
        else if ("home".equals(k)) action = AccessibilityService.GLOBAL_ACTION_HOME;
        else if ("recents".equals(k)) action = AccessibilityService.GLOBAL_ACTION_RECENTS;
        else if ("notifications".equals(k)) action = AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS;
        else return false;
        return guard.allow(-1) && service.performGlobalAction(action);
    }

    static void recycleQuietly(AccessibilityNodeInfo node) {
        if (node == null || Build.VERSION.SDK_INT >= 33) return;
        try {
            node.recycle();
        } catch (Throwable ignored) {
            // 已被系统回收。
        }
    }
}
