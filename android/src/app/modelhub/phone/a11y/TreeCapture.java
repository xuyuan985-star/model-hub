package app.modelhub.phone.a11y;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import android.view.accessibility.AccessibilityWindowInfo;

import app.modelhub.PhoneContracts;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * 读一次主屏上的窗口：给 ScreenFormat 用的纯 UiWindow，加上它们索引的原生节点
 * （UiNode.ref），Actuator 就靠这些节点动手。新快照顶替旧快照后用 recycle() 释放。
 * 语义照抄 dsh-Go 的 TreeCapture.kt。
 */
public final class TreeCapture {
    private TreeCapture() {}

    public static final int MAX_NODES = 2000;
    public static final int MAX_DEPTH = 80;
    public static final int MAX_WINDOWS = 4;

    private static final String EXTRA_ROLE_DESCRIPTION = "AccessibilityNodeInfo.roleDescription";
    private static final String EXTRA_CHROME_ROLE = "AccessibilityNodeInfo.chromeRole";

    /** 抓屏结果：契约 Capture + 原生节点表（ref → 节点）。 */
    public static final class Result {
        /** 最上层在前，最后一个是主窗口；前台没有可读内容时为空。 */
        public PhoneContracts.Capture capture = new PhoneContracts.Capture();
        /** 按 UiNode.ref 索引的原生节点。 */
        public final List<AccessibilityNodeInfo> natives = new ArrayList<AccessibilityNodeInfo>();
        /** null = 系统没给窗口枚举，键盘状态未知。 */
        public Boolean keyboardShown;
        /** 所有在屏的内容窗口都扫过了。 */
        public boolean targetComplete;
        public boolean deadlineHit;
        long foregroundEpoch;
        long windowsMs, rootMs, tokenMs, treeMs, maxChildMs;
        int siblingReads;
        /** Native registration identity only. Never derived from a title, text or view id. */
        long contentToken;
        /** 访问过的节点数（含元数据根与不可见节点）。 */
        public int visitedNodes;
        /** 未过滤的窗口 id 列表（含当前在屏外的窗口）。 */
        public int[] allWindowIds;
        /** Areas outside the app, including small system and floating windows omitted from the text tree. */
        final List<PhoneContracts.Box> covered = new ArrayList<PhoneContracts.Box>();
        /** 前台窗口读不到内容的标题（受敏感视图策略限制）。 */
        public String hiddenTitle;
        /** 前台窗口在但只给空布局壳的标题。 */
        public String unreadableTitle;

        public AccessibilityNodeInfo nativeAt(int ref) {
            if (ref < 0 || ref >= natives.size()) return null;
            return natives.get(ref);
        }

        public PhoneContracts.Box windowBounds(int windowId) {
            for (int i = 0; i < capture.windows.size(); i++) {
                PhoneContracts.UiWindow window = capture.windows.get(i);
                if (window != null && window.id == windowId) return window.bounds;
            }
            return null;
        }

        @SuppressWarnings("deprecation")
        public void recycle() {
            if (Build.VERSION.SDK_INT < 33) {
                for (int i = 0; i < natives.size(); i++) {
                    try {
                        natives.get(i).recycle();
                    } catch (Throwable ignored) {
                        // 节点可能已被系统回收。
                    }
                }
            }
            natives.clear();
        }
    }

    private static final class State {
        final long deadline;
        boolean checking;
        int siblingReads;
        long maxChildMs;
        final List<AccessibilityNodeInfo> natives = new ArrayList<AccessibilityNodeInfo>(256);
        final Rect rect = new Rect();
        int count;
        int visitedNodes;
        int contentWindows;
        boolean truncated;
        boolean partial;

        State(long deadline) { this.deadline = deadline; }
    }

    /**
     * @param screen      屏幕矩形（真实分辨率）
     * @param ownPackage  本应用包名（判断自己是否在前台）
     * @param budgetMs    抓屏时间预算，超时标 truncated
     */
    public static Result capture(AccessibilityService service, PhoneContracts.Box screen, String ownPackage, long budgetMs) {
        return capture(service,screen,ownPackage,budgetMs,-1);
    }

    // Reuse the original window id solely to start a concurrent *new* token query.
    // The same full mask/interaction tree must still be read on every check.
    static Result capture(AccessibilityService service, PhoneContracts.Box screen, String ownPackage,
                          long budgetMs, int expectedWindow) {
        State st = new State(SystemClock.uptimeMillis() + budgetMs);
        st.checking = expectedWindow>=0;
        java.util.concurrent.FutureTask<Long> token = st.checking
                ? app.modelhub.PhoneContentSurface.requestToken(ownPackage,expectedWindow,screen.width(),screen.height()) : null;
        Result result = new Result();
        PhoneContracts.Capture cap = result.capture;
        cap.screen = screen;
        cap.takenAt = SystemClock.uptimeMillis();

        List<AccessibilityWindowInfo> all = null;
        try {
            all = service.getWindows();
        } catch (Throwable ignored) {
            all = null;
        }

        result.windowsMs = SystemClock.uptimeMillis()-cap.takenAt;
        List<AccessibilityWindowInfo> sorted;
        if (all == null) {
            sorted = new ArrayList<AccessibilityWindowInfo>();
        } else {
            result.allWindowIds = new int[all.size()];
            int[] types = new int[all.size()];
            for (int i = 0; i < all.size(); i++) {
                AccessibilityWindowInfo w = all.get(i);
                result.allWindowIds[i] = w.getId();
                types[i] = w.getType();
            }
            result.keyboardShown = WindowContent.keyboardShown(types, AccessibilityWindowInfo.TYPE_INPUT_METHOD);
            sorted = new ArrayList<AccessibilityWindowInfo>(all);
            Collections.sort(sorted, new Comparator<AccessibilityWindowInfo>() {
                @Override public int compare(AccessibilityWindowInfo a, AccessibilityWindowInfo b) {
                    return b.getLayer() - a.getLayer();
                }
            });
            // 只数内容窗口：给 targetComplete 用，与格式化循环提前退出无关。
            double screenArea = Math.max(screen.area(), 1L);
            for (int i = 0; i < all.size(); i++) {
                AccessibilityWindowInfo w = all.get(i);
                w.getBoundsInScreen(st.rect);
                PhoneContracts.Box box = new PhoneContracts.Box(st.rect.left, st.rect.top, st.rect.right, st.rect.bottom)
                        .intersect(screen);
                if (box.isEmpty()) continue;
                if (w.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) result.covered.add(box);
                if (w.getType() == AccessibilityWindowInfo.TYPE_APPLICATION
                        || (w.getType() == AccessibilityWindowInfo.TYPE_SYSTEM
                            && box.area() / screenArea >= 0.5)) {
                    st.contentWindows++;
                }
            }
        }

        List<PhoneContracts.UiWindow> chosen = new ArrayList<PhoneContracts.UiWindow>();
        String topPackage = null;
        boolean ownFront = false;
        boolean systemFront = false;
        String hidden = null;
        String unreadable = null;
        double screenArea = Math.max(screen.area(), 1L);

        try {
            for (int index = 0; index < sorted.size(); index++) {
                AccessibilityWindowInfo w = sorted.get(index);
                int type = w.getType();
                if (type == AccessibilityWindowInfo.TYPE_INPUT_METHOD) continue;
                if (type != AccessibilityWindowInfo.TYPE_APPLICATION && type != AccessibilityWindowInfo.TYPE_SYSTEM) {
                    continue; // 自己的悬浮层、别的服务的悬浮层、分屏分隔、放大镜
                }
                w.getBoundsInScreen(st.rect);
                PhoneContracts.Box bounds = new PhoneContracts.Box(st.rect.left, st.rect.top, st.rect.right, st.rect.bottom);
                double share = bounds.intersect(screen).area() / screenArea;
                if (share <= 0) continue;
                // 状态栏、导航栏、悬浮球：小系统窗口是 chrome，不是内容。
                if (type == AccessibilityWindowInfo.TYPE_SYSTEM && share < 0.5) continue;
                if (chosen.size() >= MAX_WINDOWS) {
                    st.truncated = true;
                    break;
                }

                if (st.checking && (st.contentWindows!=1 || !Boolean.FALSE.equals(result.keyboardShown) ||
                        type!=AccessibilityWindowInfo.TYPE_APPLICATION || w.getId()!=expectedWindow ||
                        !w.isFocused() || share<0.8 || SystemClock.uptimeMillis()>=st.deadline)) {
                    st.partial=true;
                    break;
                }
                long rootAt = SystemClock.uptimeMillis();
                AccessibilityNodeInfo root = null;
                try {
                    root = w.getRoot();
                } catch (Throwable ignored) {
                    root = null;
                }
                if (root == null && (w.isActive() || w.isFocused())) {
                    root = activeRoot(service, w.getId());
                }
                result.rootMs += SystemClock.uptimeMillis()-rootAt;
                if (root == null) {
                    // 对话框、分屏窗格、被输入法挤过的应用窗口也会读不到。
                    if (type == AccessibilityWindowInfo.TYPE_APPLICATION) {
                        if (WindowContent.rootGap(chosen.size()) == WindowContent.RootGap.FRONT) {
                            hidden = titleOf(w);
                        } else {
                            st.partial = true;
                        }
                        break;
                    }
                    st.partial = true;
                    continue;
                }

                String pkg = textOf(root.getPackageName());
                if (chosen.isEmpty()) {
                    topPackage = pkg;
                    ownFront = pkg != null && pkg.equals(ownPackage);
                    systemFront = type == AccessibilityWindowInfo.TYPE_SYSTEM;
                    if (ownFront && !systemFront && w.isFocused() && w.getId() >= 0
                            && root.getWindowId() == w.getId()
                            && (Build.VERSION.SDK_INT < 30 || w.getDisplayId() == android.view.Display.DEFAULT_DISPLAY)) {
                        if (!st.checking) {
                            result.contentToken = app.modelhub.PhoneContentSurface.token(
                                    pkg, w.getId(), screen.width(), screen.height());
                        } else if (expectedWindow == w.getId()) {
                            long tokenAt = SystemClock.uptimeMillis();
                            result.contentToken = app.modelhub.PhoneContentSurface.awaitToken(
                                    token,st.deadline-SystemClock.uptimeMillis());
                            result.tokenMs += SystemClock.uptimeMillis()-tokenAt;
                        }
                    }
                }
                if (st.checking && (!ownFront || result.contentToken<=0 ||
                        SystemClock.uptimeMillis()>=st.deadline)) {
                    release(root);
                    st.partial=true;
                    break;
                }
                String title = titleOf(w);
                long treeAt=SystemClock.uptimeMillis();
                PhoneContracts.UiNode node = convert(root, 0, st);
                result.treeMs += SystemClock.uptimeMillis()-treeAt;
                // 看整棵子树，不只是根的子节点数：一串空布局仍然是读不到；没有标签的画布不算被过滤。
                boolean emptyFront = chosen.isEmpty()
                        && type == AccessibilityWindowInfo.TYPE_APPLICATION
                        && result.contentToken <= 0 && !st.truncated && !WindowContent.usable(node);
                if (emptyFront) unreadable = title == null ? "" : title;

                PhoneContracts.UiWindow window = new PhoneContracts.UiWindow();
                window.id = w.getId();
                window.system = type == AccessibilityWindowInfo.TYPE_SYSTEM;
                window.packageName = pkg;
                window.title = title;
                window.bounds = bounds;
                window.root = node;
                chosen.add(window);

                if (emptyFront || share >= 0.8) break; // 不透过读不到的前台窗口往下读
            }
        } finally {
            if (token!=null && !token.isDone()) token.cancel(false);
            if (Build.VERSION.SDK_INT < 33 && all != null) {
                for (int i = 0; i < all.size(); i++) {
                    try {
                        all.get(i).recycle();
                    } catch (Throwable ignored) {
                        // 已回收。
                    }
                }
            }
        }

        boolean allTargetWindowsRead = all != null && !chosen.isEmpty() && chosen.size() == st.contentWindows;
        cap.windows = chosen;
        cap.packageName = topPackage;
        cap.ownAppInFront = ownFront;
        cap.systemInFront = systemFront;
        cap.truncated = st.truncated;
        result.deadlineHit = (st.checking || st.truncated) && SystemClock.uptimeMillis() >= st.deadline;
        cap.partial = st.partial;
        cap.keyboardShown = result.keyboardShown != null && result.keyboardShown.booleanValue();
        cap.hiddenWindowTitle = hidden != null;
        cap.unreadableWindowTitle = unreadable != null;

        result.natives.addAll(st.natives);
        result.visitedNodes = st.visitedNodes;
        result.siblingReads=st.siblingReads;
        result.maxChildMs=st.maxChildMs;
        result.hiddenTitle = hidden;
        result.unreadableTitle = unreadable;
        result.targetComplete = allTargetWindowsRead && !st.truncated && !st.partial && !result.deadlineHit
                && hidden == null && unreadable == null;
        if (!result.targetComplete || cap.keyboardShown || chosen.size() != 1) result.contentToken = 0;
        return result;
    }

    /** 最上层的应用 / 全屏系统窗口的包名，不读树。 */
    public static String foregroundPackage(AccessibilityService service, PhoneContracts.Box screen) {
        List<AccessibilityWindowInfo> all;
        try {
            all = service.getWindows();
        } catch (Throwable e) {
            return null;
        }
        if (all == null) return null;
        Rect rect = new Rect();
        try {
            List<AccessibilityWindowInfo> sorted = new ArrayList<AccessibilityWindowInfo>(all);
            Collections.sort(sorted, new Comparator<AccessibilityWindowInfo>() {
                @Override public int compare(AccessibilityWindowInfo a, AccessibilityWindowInfo b) {
                    return b.getLayer() - a.getLayer();
                }
            });
            double screenArea = Math.max(screen.area(), 1L);
            for (int i = 0; i < sorted.size(); i++) {
                AccessibilityWindowInfo w = sorted.get(i);
                int type = w.getType();
                if (type != AccessibilityWindowInfo.TYPE_APPLICATION && type != AccessibilityWindowInfo.TYPE_SYSTEM) continue;
                w.getBoundsInScreen(rect);
                double share = new PhoneContracts.Box(rect.left, rect.top, rect.right, rect.bottom)
                        .intersect(screen).area() / screenArea;
                if (type == AccessibilityWindowInfo.TYPE_SYSTEM && share < 0.5) continue;
                AccessibilityNodeInfo root;
                try {
                    root = w.getRoot();
                } catch (Throwable e) {
                    root = null;
                }
                if (root == null && (w.isActive() || w.isFocused())) root = activeRoot(service, w.getId());
                if (root == null) continue;
                try {
                    return textOf(root.getPackageName());
                } finally {
                    release(root);
                }
            }
        } finally {
            if (Build.VERSION.SDK_INT < 33) {
                for (int i = 0; i < all.size(); i++) {
                    try {
                        all.get(i).recycle();
                    } catch (Throwable ignored) {
                        // 已回收。
                    }
                }
            }
        }
        return null;
    }

    private static AccessibilityNodeInfo activeRoot(AccessibilityService service, int windowId) {
        AccessibilityNodeInfo root;
        try {
            root = service.getRootInActiveWindow();
        } catch (Throwable e) {
            return null;
        }
        if (root == null) return null;
        if (root.getWindowId() == windowId) return root;
        release(root);
        return null;
    }

    @SuppressWarnings("deprecation")
    private static void release(AccessibilityNodeInfo node) {
        if (node == null) return;
        if (Build.VERSION.SDK_INT < 33) {
            try {
                node.recycle();
            } catch (Throwable ignored) {
                // 已回收。
            }
        }
    }

    private static String titleOf(AccessibilityWindowInfo w) {
        if (Build.VERSION.SDK_INT < 24) return null;
        try {
            return textOf(w.getTitle());
        } catch (Throwable e) {
            return null;
        }
    }

    private static String textOf(CharSequence value) {
        return value == null ? null : value.toString();
    }

    @SuppressWarnings("deprecation")
    private static SiblingRead<AccessibilityNodeInfo> readSibling(AccessibilityNodeInfo parent,int index,State st) {
        // Only the read-only, registered-surface verifier may overlap two
        // sibling lookups. The parent, child and deadline all belong to this
        // exact capture. No cached nodes, no input or active-window lookup.
        final AccessibilityNodeInfo copy;
        try {copy=AccessibilityNodeInfo.obtain(parent);}
        catch (RuntimeException gone) {return null;}
        if (copy==null) return null;
        long deadline=st.deadline;
        SiblingRead<AccessibilityNodeInfo> pending=SiblingRead.start(
                ()->SystemClock.uptimeMillis()<deadline?copy.getChild(index):null,
                ()->release(copy),TreeCapture::release);
        if (pending!=null) st.siblingReads++;
        return pending;
    }

    private static PhoneContracts.UiNode convert(AccessibilityNodeInfo node, int depth, State st) {
        st.visitedNodes++;
        if (!node.isVisibleToUser()) {
            release(node);
            return null;
        }
        node.getBoundsInScreen(st.rect);
        PhoneContracts.Box bounds = new PhoneContracts.Box(st.rect.left, st.rect.top, st.rect.right, st.rect.bottom);

        PhoneContracts.UiNode out = new PhoneContracts.UiNode();
        out.ref = st.natives.size();
        st.natives.add(node);
        st.count++;

        int rawChildren = node.getChildCount();
        boolean subtreeComplete = true;
        if (depth < MAX_DEPTH) {
            SiblingRead<AccessibilityNodeInfo> pending=null;
            try {
                for (int i=0;i<rawChildren;i++) {
                    long start=SystemClock.uptimeMillis();
                    if (st.count>=MAX_NODES || start>st.deadline ||
                            st.checking && Thread.currentThread().isInterrupted()) {
                        st.truncated=true;
                        subtreeComplete=false;
                        break;
                    }
                    AccessibilityNodeInfo child;
                    if (pending!=null) {
                        child=pending.take(st.deadline-start);
                        pending.close();
                        pending=null;
                    } else {
                        if (st.checking && i+1<rawChildren && st.count+1<MAX_NODES && start+8<st.deadline)
                            pending=readSibling(node,i+1,st);
                        try {child=node.getChild(i);}
                        catch (Throwable e) {child=null;}
                    }
                    if (st.checking) st.maxChildMs=Math.max(st.maxChildMs,SystemClock.uptimeMillis()-start);
                    if (child==null || st.checking && child.getWindowId()!=node.getWindowId()) {
                        release(child);
                        st.partial=true;
                        subtreeComplete=false;
                        if (st.checking) break;
                        continue;
                    }
                    // Consume results in the same order as the sequential scan.
                    PhoneContracts.UiNode converted=convert(child,depth+1,st);
                    if (converted!=null) out.children.add(converted);
                    if (st.checking && (st.partial || st.truncated)) {
                        subtreeComplete=false;
                        break;
                    }
                }
            } finally { if (pending!=null) pending.close(); }
        } else if (rawChildren > 0) {
            st.truncated = true;
            subtreeComplete = false;
        }

        int scroll = 0;
        boolean actionClick = false;
        List<AccessibilityAction> actions = null;
        try {
            actions = node.getActionList();
        } catch (Throwable e) {
            actions = null;
        }
        if (actions != null) {
            for (int i = 0; i < actions.size(); i++) {
                AccessibilityAction action = actions.get(i);
                if (action == null) continue;
                int id = action.getId();
                int bit = scrollBit(id);
                if (bit != 0 && node.isScrollable()) scroll |= bit;
                if (id == AccessibilityNodeInfo.ACTION_CLICK) actionClick = true;
            }
        }

        String roleHint = null;
        if (!st.checking) try {
            Bundle extras = node.getExtras();
            if (extras != null) {
                CharSequence role = extras.getCharSequence(EXTRA_ROLE_DESCRIPTION);
                if (role == null) role = extras.getCharSequence(EXTRA_CHROME_ROLE);
                if (role != null) roleHint = role.toString().toLowerCase(Locale.ROOT);
            }
        } catch (Throwable ignored) {
            roleHint = null;
        }

        boolean showingHint = Build.VERSION.SDK_INT >= 26 && node.isShowingHintText();
        String className = textOf(node.getClassName());
        out.className = className == null ? "" : className;
        out.text = textOf(node.getText());
        out.desc = textOf(node.getContentDescription());
        out.hint = Build.VERSION.SDK_INT >= 26 ? textOf(node.getHintText()) : null;
        out.viewId = node.getViewIdResourceName();
        out.bounds = bounds;
        out.clickable = node.isClickable();
        out.longClickable = node.isLongClickable();
        out.editable = node.isEditable();
        out.scrollable = node.isScrollable();
        out.checkable = node.isCheckable();
        out.checked = node.isChecked();
        out.selected = node.isSelected();
        out.focused = node.isFocused();
        out.enabled = node.isEnabled();
        out.password = node.isPassword();
        out.heading = Build.VERSION.SDK_INT >= 28 && node.isHeading();
        out.showingHint = showingHint;
        out.scroll = scroll;
        out.roleHint = roleHint;
        out.stateDesc = Build.VERSION.SDK_INT >= 30 ? textOf(node.getStateDescription()) : null;

        if (st.checking) {
            // Only available to VisionWindow. No text formatter, range,
            // locale preferences or actuator is constructed on this path.
            out.rawChildCount=rawChildren;
            out.actionClick=actionClick;
            out.subtreeReadComplete=subtreeComplete;
            return out;
        }
        AccessibilityNodeInfo.RangeInfo range = null;
        try {
            range = node.getRangeInfo();
        } catch (Throwable ignored) {
            range = null;
        }
        if (range != null) {
            out.rangeCurrent = ScreenText.fmt(range.getCurrent());
            out.rangeMax = ScreenText.fmt(range.getMax());
        }
        out.rawChildCount = rawChildren;
        out.actionClick = actionClick;
        out.subtreeReadComplete = subtreeComplete;
        out.packageName = textOf(node.getPackageName());
        if (subtreeComplete && "com.android.settings:id/dragList".equals(out.viewId)
                && "com.android.settings".equals(out.packageName)) {
            for (PhoneContracts.UiNode row : out.children) {
                AccessibilityNodeInfo nativeRow = st.natives.get(row.ref);
                if (LocalePreference.moveToTop(nativeRow) == 0) continue;
                String title = LocalePreference.rowTitle(nativeRow);
                if (title == null || title.isEmpty()) continue;
                row.text = PhoneContracts.LOCALE_PREFIX + title;
                row.viewId = PhoneContracts.LOCALE_FIRST;
                row.clickable = true;
                row.longClickable = false;
            }
        }
        return out;
    }

    private static int scrollBit(int actionId) {
        if (actionId == AccessibilityAction.ACTION_SCROLL_FORWARD.getId()) return PhoneContracts.Scroll.FORWARD;
        if (actionId == AccessibilityAction.ACTION_SCROLL_BACKWARD.getId()) return PhoneContracts.Scroll.BACKWARD;
        if (actionId == AccessibilityAction.ACTION_SCROLL_UP.getId()) return PhoneContracts.Scroll.UP;
        if (actionId == AccessibilityAction.ACTION_SCROLL_DOWN.getId()) return PhoneContracts.Scroll.DOWN;
        if (actionId == AccessibilityAction.ACTION_SCROLL_LEFT.getId()) return PhoneContracts.Scroll.LEFT;
        if (actionId == AccessibilityAction.ACTION_SCROLL_RIGHT.getId()) return PhoneContracts.Scroll.RIGHT;
        return 0;
    }
}
