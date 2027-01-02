package app.modelhub.phone.a11y;

import app.modelhub.phone.core.VisualComparison;

import android.accessibilityservice.AccessibilityService;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.BitmapFactory;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import app.modelhub.PhoneContracts;
import app.modelhub.phone.core.PhonePolicies;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 无障碍驱动：读屏、点、输入、滚动、按键、坐标手势、列表整理。
 * 语义照 dsh-Go 的 MainScreenDriver.kt；确认闸与不碰名单在工具层（PhoneSafetyGate），这里只做驱动自己的硬规则。
 * 每次动作后重新抓屏并发布新快照，模型永远看得到动作之后的屏幕。
 */
public final class PhoneA11yDriver implements PhoneContracts.PhoneDriver {
    private static final long CAPTURE_MS = 2000L;
    private static final long OBSERVE_MS = 4800L;
    private static final long SHOT_MS = 8000L;
    private static final long COLLECT_MS = 100000L;
    private static final int COLLECT_CHARS = 60000;
    private static final int MAX_TYPE_CHARS = 2000;
    private static final long READ_BACK_MS = 1500L;
    private static final long READ_BACK_STEP_MS = 100L;

    private static final int MATCH_SAME = 0;
    private static final int MATCH_FORMATTED = 1;
    private static final int MATCH_EMPTY = 2;
    private static final int MATCH_DIFFERENT = 3;
    private static final int MATCH_UNKNOWN = 4;

    private static final String SUBMIT_CHANGED =
            "原输入目标、内容或任务状态已变化，没有继续提交；请核对原输入框，不要重复输入或自动提交。";
    private static final String OWN_APP = "这是 model-hub 自己的界面，不操作。";
    private static final String PROTECTED_PAGE =
            "此页限制点击和输入。可继续读屏，列表可尝试 scroll。需点击或输入时用 handoff 交给用户。";
    private static final String SECRET_FIELD =
            "这是密码 / 验证码一类的输入框，model-hub 不替用户点或填。请用 handoff 让用户自己来。";
    private static final String PASSWORD_BOX = "这是密码框，model-hub 不代填。请用 handoff 让用户自己输入。";
    private static final String AFTER_UNREADABLE = "（没能读到新屏幕，无法追加验证；不要自动重试。）";
    private static final String DENIED_APP =
            "这个应用在默认不碰名单里（银行、券商、支付类），没有执行。要用就 handoff 给用户。";
    private static final String SCREEN_CHANGED =
            "前台已经换成别的应用，刚才那一屏的坐标 / 按键对不上了，没有执行；请重新 screen 再来。";
    /** R4c-N04：collect 翻页途中命中不碰名单 → 停止翻页并整轮丢弃（与 core 的 checkCollectTail 同口径）。 */
    private static final String COLLECT_DENIED_APP =
            "翻页途中切到了默认不碰的应用（银行、券商、支付类），这一轮收集的内容全部丢弃，一条都没有给出。"
                    + "要用就 handoff 给用户。";
    /** R4c-N04：collect 翻页途中拿不到包名 → 按最严处理，整轮丢弃（SEC-15 同口径）。 */
    private static final String COLLECT_UNKNOWN_APP =
            "翻页途中拿不到当前应用（无障碍没读到包名），按最严处理：这一轮收集的内容全部丢弃，"
                    + "一条都没有给出。请重新读屏后再试。";

    /** 屏幕编号进程级递增：服务重连后编号不复用。 */
    private static final AtomicInteger COUNTER = new AtomicInteger(0);

    private final AccessibilityService service;
    private final PhoneContracts.UserGate gate;
    private final PhoneContracts.Action.Feedback receipts;
    private final String ownPackage;
    private final Actuator actuator;
    private final ActionFeedback feedback = new ActionFeedback();
    private static final String HALTED = "任务已暂停、停止或失去无障碍权限，未发出下一步。";
    private boolean live(PhoneContracts.Action a) {
        return !closed && a.live != null && a.live.allowed();
    }

    private static final String VIVO_CALCULATOR = "com.android.bbkcalculator";
    private volatile NumberReadout.Grant numericGrant;

    @Override public synchronized boolean enableNumericDisplay(PhoneContracts.ScreenSnapshot original, PhoneContracts.Action.Live valid) {
        numericGrant=null;
        if (Build.VERSION.SDK_INT < 30 || original==null || !VIVO_CALCULATOR.equals(original.packageName)
                || closed || screenOff() || valid==null) return false;
        String pkg=original.packageName;
        NumberReadout.Grant grant=new NumberReadout.Grant(original,valid);
        try {
            android.content.pm.ApplicationInfo app = service.getPackageManager().getApplicationInfo(pkg, 0);
            if ((app.flags & android.content.pm.ApplicationInfo.FLAG_SYSTEM) == 0) return false;
        } catch (Exception unavailable) { return false; }
        if (!grant.permits(original,foregroundEpoch)) return false;
        numericGrant = grant;
        return true;
    }

    private static void findDisplay(PhoneContracts.UiNode n, PhoneContracts.Box[] boxes) {
        if (n == null || n.password) return;
        if ((VIVO_CALCULATOR+":id/formula").equals(n.viewId)) boxes[0]=n.bounds;
        if ((VIVO_CALCULATOR+":id/result").equals(n.viewId)) boxes[1]=n.bounds;
        for (PhoneContracts.UiNode child : n.children) findDisplay(child, boxes);
    }

    private static PhoneContracts.Box[] displayBoxes(TreeCapture.Result cap,VisionWindow window) {
        if (window==null || cap.capture.windows.size()!=1) return null;
        PhoneContracts.Box[] boxes = new PhoneContracts.Box[2];
        findDisplay(cap.capture.windows.get(0).root,boxes);
        for (PhoneContracts.Box b : boxes) {
            if (b==null || b.isEmpty() || b.intersect(window.window).area()!=b.area()
                    || b.intersect(window.screen).area()!=b.area() || b.height()>window.screen.height()/4) return null;
            for (PhoneContracts.Box cover : cap.covered) if (!cover.intersect(b).isEmpty()) return null;
        }
        return boxes[0].bottom>boxes[1].top?null:boxes;
    }

    private void readDisplay(TreeCapture.Result cap, PhoneContracts.ScreenSnapshot s) {
        final NumberReadout.Grant grant=numericGrant;
        if (grant==null) return;
        PhoneContracts.Action.Live valid=() -> grant==numericGrant && !closed && !screenOff()
                && grant.permits(s,foregroundEpoch) && s.visionWindowEpoch==foregroundEpoch;
        if (!valid.allowed()) {numericGrant=null;return;}
        VisionWindow window=VisionWindow.from(cap.capture,cap.covered,cap.targetComplete);
        PhoneContracts.Box[] boxes=displayBoxes(cap,window);
        if (boxes==null) return;
        String reading=ScreenShooter.digits(service,window,boxes[0],boxes[1],valid);
        if (!valid.allowed()) {numericGrant=null;return;}
        if (reading==null) return;
        TreeCapture.Result after=capture();
        try {
            VisionWindow verified=VisionWindow.from(after.capture,after.covered,after.targetComplete);
            PhoneContracts.Box[] current=displayBoxes(after,verified);
            if (!valid.allowed() || after.foregroundEpoch!=s.visionWindowEpoch ||
                    !window.sameCapture(verified) || current==null) { numericGrant=null;return; }
            for (int i=0;i<2;i++) {
                PhoneContracts.Box a=boxes[i],b=current[i];
                if (a.left!=b.left || a.top!=b.top || a.right!=b.right || a.bottom!=b.bottom) return;
            }
            if (!valid.allowed()) {numericGrant=null;return;}
            s.numericDisplay=reading;
            s.text="本机视觉读数 "+reading+"（空括号表示空白）"+(char)10+s.text;
        } finally { after.recycle(); }
    }

    private volatile State last;
    private volatile long foregroundEpoch;
    private String foregroundApp;
    private int foregroundWindow=-1;

    // Runs on the service main thread. Never acquire the snapshot lock here
    // while its worker might be waiting on the main thread.
    public void onForegroundEvent(String pkg,int window) {
        if (pkg!=null && (!pkg.equals(foregroundApp) || window!=foregroundWindow)) {
            foregroundApp=pkg;
            foregroundWindow=window;
            foregroundEpoch++;
        }
    }
    private volatile ContentWatch watch;

    private void stopWatch() {
        ContentWatch current = watch;
        watch = null;
        if (current != null) current.close();
    }

    @Override public synchronized void watchContent(PhoneContracts.ScreenSnapshot image, PhoneContracts.Action.Live allowed) {
        State st = last;
        if (closed || st == null || st.snapshot != image || st.visual == null ||
                image.contentToken <= 0 || st.visual.contentToken != image.contentToken ||
                image.image == null || st.visual.contentBounds == null || !allowed.allowed()) return;
        stopWatch();
        ContentWatch active = new ContentWatch(st.visual,
                () -> !closed && last == st && allowed.allowed());
        watch = active;
        new Thread(active,"LingdaVisualFeedback").start();
    }

    @Override public int[] awaitContentFeedback(PhoneContracts.ScreenSnapshot image, long budgetMs) {
        ContentWatch current = watch;
        State st = last;
        return current != null && st != null && st.snapshot == image ? current.after(budgetMs) : null;
    }
    private volatile boolean closed;

    public PhoneA11yDriver(AccessibilityService service, PhoneContracts.UserGate gate, String ownPackage) {
        this.service = service;
        this.gate = gate;
        this.receipts = gate instanceof PhoneContracts.Action.Feedback ?
                (PhoneContracts.Action.Feedback) gate : null;
        this.ownPackage = ownPackage;
        this.actuator = new Actuator(service);
    }

    /** 服务断开时调用：停掉手势线程（D-20），不再对外宣称可用。 */
    public void close() {
        closed = true;
        stopWatch();
        numericGrant = null;
        State current = last;
        if (current != null) eraseGrid(current.snapshot);
        last = null;
        actuator.close();
    }

    // ================================================================== PhoneDriver

    @Override
    public boolean available() {
        return !closed;
    }

    @Override
    public synchronized PhoneContracts.ScreenSnapshot snapshot(boolean detail, boolean image) {
        return snapshot(detail,image,0);
    }

    @Override
    public synchronized PhoneContracts.ScreenSnapshot snapshotContent(long token, boolean image) {
        return token <= 0 ? null : snapshot(true,image,token);
    }

    @Override public synchronized PhoneContracts.ScreenSnapshot snapshotApp(PhoneContracts.ScreenSnapshot window,boolean image) {
        if (window==null || window.visionWindowId<0 || window.contentToken!=0 || screenOff() || closed
                || window.visionWindowEpoch!=foregroundEpoch || window.packageName==null
                || ownPackage.equals(window.packageName)) return null;
        stopWatch();
        TreeCapture.Result cap=capture();
        try {
            PhoneContracts.Capture c=cap.capture;
            if (!window.packageName.equals(c.packageName) || cap.contentToken!=0 || c.ownAppInFront
                    || !cap.targetComplete || c.windows.size()!=1 || c.windows.get(0).id!=window.visionWindowId
                    || c.screen==null || c.screen.width()!=window.screenWidth || c.screen.height()!=window.screenHeight
                    || foregroundEpoch!=window.visionWindowEpoch || screenOff()) return null;
            PhoneContracts.ScreenSnapshot shot=publish(cap,window.detail,image);
            if (window.visionWindowEpoch!=foregroundEpoch || screenOff() || closed) {
                eraseGrid(shot);
                if (shot.image!=null) java.util.Arrays.fill(shot.image,(byte)0);
                last=null;
                return null;
            }
            return shot;
        } finally { cap.recycle(); }
    }

    @Override public synchronized PhoneContracts.ScreenSnapshot snapshotLocalContent(long token) {
        return token<=0 ? null : snapshot(true,true,token,true);
    }

    private PhoneContracts.ScreenSnapshot snapshot(boolean detail, boolean image, long token) {
        return snapshot(detail,image,token,false);
    }

    private PhoneContracts.ScreenSnapshot snapshot(boolean detail, boolean image, long token,boolean local) {
        stopWatch();
        PhoneContracts.Box screen = screenBounds();
        TreeCapture.Result cap = capture(screen);
        try {
            // A scoped frame can only come from PixelCopy of this exact view. In particular,
            // a late activity switch must never fall through to an external display shot.
            boolean same = token == 0 || (cap.contentToken == token && ownPackage.equals(cap.capture.packageName));
            if (local && !same) return null;
            return publish(cap, detail, image && same,local);
        } catch (Throwable t) {
            PhoneContracts.ScreenSnapshot s = new PhoneContracts.ScreenSnapshot();
            s.id = "s" + COUNTER.incrementAndGet();
            s.text = "读屏失败：" + t.getClass().getSimpleName();
            s.packageName = cap.capture.packageName;
            s.screenWidth = screen.width();
            s.screenHeight = screen.height();
            s.hidden = true;
            s.takenAt = SystemClock.elapsedRealtime();
            return s;
        } finally {
            cap.recycle();
        }
    }

    @Override
    public PhoneContracts.ActionResult perform(PhoneContracts.Action a) {
        if (a == null || a.kind == null) return refuse("没有动作可执行。");
        if (!live(a)) return refuse(HALTED);
        PhoneA11yGate controls=gate instanceof PhoneA11yGate?(PhoneA11yGate)gate:null;
        if (controls!=null) controls.inputActive(true);
        try {
            if ("tap".equals(a.kind)) return doTap(a);
            if ("type".equals(a.kind)) return doType(a);
            if ("scroll".equals(a.kind)) return doScroll(a);
            if ("key".equals(a.kind)) return doKey(a);
            if ("tapXY".equals(a.kind)) return doTapXY(a);
            return refuse("驱动不支持的动作：" + a.kind + "。");
        } catch (Throwable t) {
            String msg = t.getMessage();
            return refuse("手机操作出错：" + t.getClass().getSimpleName() + (msg == null ? "" : "：" + msg));
        } finally {
            if (controls!=null) controls.inputActive(false);
        }
    }

    private static PhoneContracts.CollectResult dropped(String why) {
        PhoneContracts.CollectResult failure = new PhoneContracts.CollectResult();
        failure.items = new ArrayList<String>();
        failure.ok = false;
        failure.message = failure.stopReason = why;
        return failure;
    }

    @Override
    public synchronized PhoneContracts.CollectResult collect(String screenId, int listId, int maxPages,
                                                             String until, PhoneContracts.Action.Live task) {
        PhoneA11yGate controls=gate instanceof PhoneA11yGate?(PhoneA11yGate)gate:null;
        if (controls!=null) controls.inputActive(true);
        try {
            return collectPages(screenId,listId,maxPages,until,task);
        } finally {
            if (controls!=null) controls.inputActive(false);
        }
    }

    private PhoneContracts.CollectResult collectPages(String screenId, int listId, int maxPages,
                                                       String until, PhoneContracts.Action.Live task) {
        final long epoch = foregroundEpoch;
        PhoneContracts.Action.Live running = () -> task != null && !closed && epoch == foregroundEpoch
                && task.allowed() && !screenOff();
        if (!running.allowed()) return dropped(HALTED);
        PhoneContracts.CollectResult out = new PhoneContracts.CollectResult();
        out.items = new ArrayList<String>();
        State st = last;
        if (st == null || screenId == null || !screenId.equals(st.snapshot.id)) {
            return dropped(SCREEN_CHANGED);
        }
        Pick pick = st.picks.get(Integer.valueOf(listId));
        if (pick == null || !ScreenFormat.KIND_LIST.equals(pick.element.kind)) {
            return dropped("此编号不是列表。请重新读屏并选取列表。");
        }

        if (pick.element.windowId != st.topWindowId || st.snapshot.visionWindowEpoch != epoch
                || st.snapshot.packageName == null || !st.snapshot.packageName.equals(pick.element.packageName))
            return dropped(SCREEN_CHANGED);
        int pages = Math.max(1, Math.min(30, maxPages));
        CollectedItems items = new CollectedItems();
        long deadline = SystemClock.uptimeMillis() + COLLECT_MS;
        int read = 0;
        int idle = 0;
        String stop = null;
        /** R4c-N04：非 null = 逐页复核没过，这一轮 items 整轮丢弃（一条都不给模型）。 */
        String discard = null;
        boolean complete = false;
        String fingerprint = pick.fingerprint;
        int windowId = pick.element.windowId;
        String pkg = pick.element.packageName;

        while (stop == null) {
            if (!running.allowed()) return dropped(HALTED);
            if (SystemClock.uptimeMillis() >= deadline) return dropped("整理超时，本轮已丢弃。");
            TreeCapture.Result cap = TreeCapture.capture(service, screenBounds(), ownPackage, OBSERVE_MS);
            cap.foregroundEpoch = epoch;
            String stopNow = null;
            boolean completeNow = false;
            ScreenFormat.Indexed hit = null;
            try {
                PhoneContracts.Capture c = cap.capture;
                if (!running.allowed()) return dropped(HALTED);
                if (!st.snapshot.packageName.equals(c.packageName) || c.windows.isEmpty()
                        || c.windows.get(0).id != st.topWindowId) return dropped(SCREEN_CHANGED);
                if (c.ownAppInFront || ownPackage.equals(c.packageName)) {
                    stopNow = "这是 model-hub 自己的界面，只读当前这一页，不翻页。";
                } else if (WindowContent.unavailable(cap.hiddenTitle != null, cap.unreadableTitle != null, c.windows.size())) {
                    stopNow = "这一屏读不到内容（可能受敏感视图策略限制），无法确认列表是否到底。";
                } else {
                    hit = followList(c, windowId, pkg, fingerprint);
                    // R4c-N04：逐页复核。翻页途中切到别的应用时，items 是抽出来的原文、不经过 filterScreen，
                    // 所以每页读到新包之后、读这一页之前先过一次闸：live 前台包 + 这一页列表所在窗口的包都查
                    // （与 doKey / doTapXY 的 live 复核同口径），拿不到包名按最严拒。
                    // 命中就停止翻页，并把这一轮（已读页 + 这一页）全部丢弃，一条都不给模型。
                    String pageWhy = hit == null ? null
                            : collectPageRefusal(c.packageName, hit.element == null ? null : hit.element.packageName);
                    if (pageWhy != null) {
                        stopNow = pageWhy;
                        discard = pageWhy;
                    } else if (hit == null) {
                        stopNow = "列表不见了（界面变了）";
                    } else {
                        if (hit.windowId != st.topWindowId || !st.snapshot.packageName.equals(hit.element.packageName)
                                || !running.allowed()) return dropped(SCREEN_CHANGED);
                        CollectedItems.Page page = items.readPage(hit.itemTexts, until, !cap.targetComplete);
                        if (!hit.itemTexts.isEmpty()) read++;
                        if (page.stopReason != null) {
                            stopNow = page.stopReason;
                        } else if (hit.itemTexts.isEmpty()) {
                            stopNow = "列表没有可读条目，无法确认是否到底";
                            completeNow = true;
                        } else if (page.found) {
                            stopNow = "找到了「" + ScreenText.clip(until, 30) + "」";
                            completeNow = true;
                        } else if (items.chars() > COLLECT_CHARS) {
                            stopNow = "内容太多，先停在这里";
                        } else if (read > 1 && page.added == 0) {
                            idle++;
                            if (idle >= 2) {
                                stopNow = "没有读到更多条目，可能已经到底";
                                completeNow = true;
                            }
                        } else {
                            idle = 0;
                            if (read >= pages) stopNow = "达到页数上限（" + pages + " 页）";
                            else if (SystemClock.uptimeMillis() > deadline) stopNow = "超时";
                        }
                        if (!running.allowed()) return dropped(HALTED);
                        if (stopNow == null && read >= pages) stopNow = "达到页数上限（" + pages + " 页）";
                        if (stopNow == null) {
                            AccessibilityNodeInfo node = cap.nativeAt(hit.ref);
                            String dir = hit.element.horizontal ? "right" : "down";
                            DispatchGuard check = dispatchGuard(cap, () -> running.allowed()
                                    && SystemClock.uptimeMillis() < deadline);
                            Actuator.Outcome o = actuator.scroll(check, node, hit.element.scroll,
                                    hit.element.horizontal, hit.bounds, c.screen, dir);
                            if (!running.allowed() || check.refused()) return dropped(SCREEN_CHANGED);
                            if (!o.accepted) stopNow = "系统没有接受滚动，无法确认是否到底";
                        }
                    }
                }
                if (hit != null && discard == null) {
                    fingerprint = hit.fingerprint;
                    windowId = hit.windowId;
                    pkg = hit.element.packageName;
                }
            } finally {
                cap.recycle();
            }
            if (stopNow != null) {
                stop = stopNow;
                complete = completeNow;
            }
        }

        if (discard != null) return dropped(discard);
        if (!running.allowed()) return dropped(HALTED);
        PhoneContracts.ScreenSnapshot tail = snapshot(false, false);
        if (!running.allowed() || tail == null || !st.snapshot.packageName.equals(tail.packageName)
                || tail.visionWindowId != st.topWindowId || tail.visionWindowEpoch != epoch
                || PhonePolicies.deniedNow(tail.packageName)) return dropped(SCREEN_CHANGED);

        out.ok = true;
        out.items = items.items;
        out.pages = read;
        out.complete = complete;
        out.stopReason = stop;
        out.message = "已读 " + read + " 页，共 " + items.items.size() + " 条" + (stop == null ? "" : "；" + stop) + "。";
        out.screen = tail;
        return out;
    }

    /**
     * R4c-N04：collect 翻页循环的逐页复核（与 doKey / doTapXY 的 live 复核同口径）。
     * livePkg = 这一屏真实前台的包；listPkg = 这一页列表所在窗口的包。两个都查：
     *  1) 任一拿不到（null / 空白）→ 按最严拒（SEC-15），不猜；
     *  2) 任一命中不碰名单（内置 DEFAULT_DENY + 当前生效名单，deniedNow）→ 拒。
     * 返回 null = 这一页可以读。
     */
    private static String collectPageRefusal(String livePkg, String listPkg) {
        if (livePkg == null || livePkg.trim().isEmpty()
                || listPkg == null || listPkg.trim().isEmpty()) {
            return COLLECT_UNKNOWN_APP;
        }
        if (PhonePolicies.deniedNow(livePkg) || PhonePolicies.deniedNow(listPkg)) return COLLECT_DENIED_APP;
        return null;
    }

    @Override
    public synchronized PhoneContracts.TargetInfo target(String screenId, int elementId) {
        State st = last;
        if (st == null || screenId == null || !screenId.equals(st.snapshot.id)) return null;
        Pick pick = st.picks.get(Integer.valueOf(elementId));
        if (pick == null) return null;
        return info(screenId, pick);
    }

    @Override
    public boolean screenOff() {
        KeyguardManager km = (KeyguardManager) service.getSystemService(Context.KEYGUARD_SERVICE);
        if (km != null && km.isKeyguardLocked()) return true;
        PowerManager pm = (PowerManager) service.getSystemService(Context.POWER_SERVICE);
        return pm != null && !pm.isInteractive();
    }

    // ================================================================== 读屏

    private static void eraseGrid(PhoneContracts.ScreenSnapshot s) {
        int[] cells = s.visualCells;
        s.visualCells = null;
        if (cells != null) java.util.Arrays.fill(cells,0);
    }

    private static void expireGrid(PhoneContracts.ScreenSnapshot s) {
        java.lang.ref.WeakReference<PhoneContracts.ScreenSnapshot> ref = new java.lang.ref.WeakReference<>(s);
        long delay = Math.max(0L,app.modelhub.phone.core.PhoneCore.IMAGE_AGE_MS
                - (SystemClock.elapsedRealtime()-s.takenAt));
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            PhoneContracts.ScreenSnapshot prior = ref.get();
            if (prior != null) eraseGrid(prior);
        }, delay);
    }

    private PhoneContracts.ScreenSnapshot publish(TreeCapture.Result cap, boolean detail, boolean image) {
        return publish(cap,detail,image,false);
    }

    private PhoneContracts.ScreenSnapshot publish(TreeCapture.Result cap, boolean detail, boolean image,boolean local) {
        PhoneContracts.Capture c = cap.capture;
        PhoneContracts.Box screen = c.screen == null ? screenBounds() : c.screen;
        String screenId = "s" + COUNTER.incrementAndGet();
        boolean hidden = cap.hiddenTitle != null;
        boolean unreadable = cap.unreadableTitle != null;
        String pkg = c.packageName;
        String appLabel = appLabel(pkg);

        ScreenFormat.Input in = new ScreenFormat.Input();
        in.screenId = screenId;
        in.appLabel = appLabel;
        in.packageName = pkg;
        in.screenWidth = screen.width();
        in.screenHeight = screen.height();
        in.keyboardShown = cap.keyboardShown;
        in.windows = c.windows;
        in.detail = detail;
        in.unreadable = unreadable;
        in.captureComplete = cap.targetComplete;
        State previous = last;
        if (previous != null && previous.snapshot.packageName != null
                && previous.snapshot.packageName.equals(pkg)) {
            in.previousKeys = previous.keys;
        }
        if (hidden) in.notes.add("提示：当前应用隐藏了无障碍内容，这一屏读不到。请 handoff 让用户接手。");
        if (unreadable) in.notes.add("提示：这一屏只给出空布局，读不到内容（多半被敏感视图策略挡了）。请 handoff 让用户接手。");
        if (c.truncated) in.notes.add("提示：窗口或节点太多，这一屏只读了一部分。");

        ScreenFormat.Formatted f = ScreenFormat.format(in);

        PhoneContracts.ScreenSnapshot s = new PhoneContracts.ScreenSnapshot();
        s.id = screenId;
        s.text = f.text;
        s.appLabel = appLabel;
        s.packageName = pkg;
        s.poorTree = f.poorTree;
        s.hidden = hidden;
        s.unreadable = unreadable;
        s.detail = detail;
        s.keyboardShown = Boolean.TRUE.equals(cap.keyboardShown);
        s.captureComplete = cap.targetComplete;
        s.treeTimedOut = cap.deadlineHit;
        s.screenWidth = screen.width();
        s.screenHeight = screen.height();
        // A partial tree can only bind a text preflight retry. Image grants,
        // snapshotApp and VisionWindow still require a complete capture.
        if (!ownPackage.equals(pkg) && c.windows.size()==1) {
            s.visionWindowId=c.windows.get(0).id;
            s.visionWindowEpoch=cap.foregroundEpoch;
        }
        s.elements = f.elements;
        s.takenAt = SystemClock.elapsedRealtime();

        if (!image && numericGrant!=null) readDisplay(cap, s);
        int imageWidth = 0;
        int imageHeight = 0;
        boolean internal = ownPackage.equals(pkg);
        VisionWindow visual = (image || cap.contentToken > 0) && !screenOff() && (!internal || cap.contentToken > 0)
                ? VisionWindow.from(c, cap.covered, cap.targetComplete, cap.contentToken) : null;
        if (visual != null && internal) s.contentToken = visual.contentToken;
        if (internal && image && visual == null) {
            android.util.Log.w("PhoneVision", cap.contentToken == 0
                    ? "no-window complete=" + cap.targetComplete + " partial=" + c.partial + " truncated=" + c.truncated
                    : "content-protected");
        }
        if (image && visual != null && previous != null && previous.topWindowId == visual.id
                && pkg.equals(previous.snapshot.packageName)
                // The page can change while loading or after input. Match the same native
                // view here, then revalidate page/masks across PixelCopy and before input.
                && (internal ? visual.contentToken == previous.snapshot.contentToken : previous.keys.equals(f.keys)
                    && sameTargets(previous.snapshot.elements, s.elements))
                && previous.screen.width() == screen.width() && previous.screen.height() == screen.height()) {
            List<ScreenShooter.Mark> marks = new ArrayList<ScreenShooter.Mark>();
            for (int i = 0; !internal && i < f.elements.size(); i++) {
                PhoneContracts.Element e = f.elements.get(i);
                if (e == null || e.bounds == null || e.bounds.isEmpty()) continue;
                marks.add(new ScreenShooter.Mark(e.bounds, e.id, e.kind));
            }
            if (!internal && (closed || cap.foregroundEpoch!=foregroundEpoch || screenOff())) {
                s.hidden = true;
                return s;
            }
            if (local && (!internal || visual.contentToken<=0)) return null;
            if (local) s.takenAt=SystemClock.elapsedRealtime();
            ScreenShooter.Shot shot = local ? ScreenShooter.compare(service,visual,SHOT_MS)
                    : ScreenShooter.take(service, visual, marks, SHOT_MS);
            if (shot.secure) {
                s.secure = true;
                s.text = s.text + "\n提示：这个窗口禁止截屏，只有文字，没有截图；不能使用 tap_xy。";
            } else if (local && !shot.black && shot.cells!=null && shot.width>0 && shot.height>0
                    && stillVisible(visual) && !closed) {
                s.localFollowOnly=true;
                s.visualCells=shot.cells;
                s.imageWidth=imageWidth=shot.width;
                s.imageHeight=imageHeight=shot.height;
            } else if (!local && shot.data != null && shot.data.length > 0 && (internal || cap.foregroundEpoch==foregroundEpoch)
                    && stillVisible(visual) && !closed && (internal || cap.foregroundEpoch==foregroundEpoch)) {
                s.image = shot.data;
                s.visualCells=shot.cells;
                if (!internal && s.visualCells!=null) expireGrid(s);
                s.imageMime = shot.mime;
                int[] size = imageSize(shot.data);
                imageWidth = size[0];
                imageHeight = size[1];
                s.imageWidth = imageWidth; s.imageHeight = imageHeight;
                if (shot.error != null) s.text = s.text + "\n提示：" + shot.error;
            } else {
                if (internal) android.util.Log.w("PhoneVision", shot.data != null ? "capture-changed"
                        : shot.black ? "capture-black" : "capture-unavailable");
                if (shot.data != null) java.util.Arrays.fill(shot.data, (byte)0);
                if (shot.cells != null) java.util.Arrays.fill(shot.cells,0);
                if (shot.error != null) s.text = s.text + "\n提示：" + shot.error;
            }
        }

        List<ScreenFormat.Indexed> all = ScreenFormat.index(c.windows);
        Map<String, List<ScreenFormat.Indexed>> byFingerprint = new HashMap<String, List<ScreenFormat.Indexed>>();
        Map<DispatchTargetMatch.Identity, Integer> identityCounts =
                new HashMap<DispatchTargetMatch.Identity, Integer>();
        for (int i = 0; i < all.size(); i++) {
            ScreenFormat.Indexed ix = all.get(i);
            List<ScreenFormat.Indexed> same = byFingerprint.get(ix.fingerprint);
            if (same == null) {
                same = new ArrayList<ScreenFormat.Indexed>();
                byFingerprint.put(ix.fingerprint, same);
            }
            same.add(ix);
            DispatchTargetMatch.Identity id = DispatchTargetMatch.identityOf(ix);
            if (id != null) {
                Integer n = identityCounts.get(id);
                identityCounts.put(id, Integer.valueOf(n == null ? 1 : n.intValue() + 1));
            }
        }

        Map<Integer, Pick> picks = new LinkedHashMap<Integer, Pick>();
        for (int i = 0; i < f.elements.size(); i++) {
            PhoneContracts.Element e = f.elements.get(i);
            String fp = f.fingerprintById.get(Integer.valueOf(e.id));
            List<ScreenFormat.Indexed> same = fp == null ? null : byFingerprint.get(fp);
            ScreenFormat.Indexed ix = same != null && same.size() == 1 ? same.get(0) : null;
            DispatchTargetMatch.Identity id = ix != null
                    ? DispatchTargetMatch.identityOf(ix)
                    : new DispatchTargetMatch.Identity(e.windowId, e.kind, e.role, e.viewId, e.label,
                            Boolean.valueOf(e.checked), null, e.packageName);
            Integer count = id == null ? null : identityCounts.get(id);
            picks.put(Integer.valueOf(e.id), new Pick(e, fp, id, e.bounds,
                    count == null ? 0 : count.intValue(), ix));
        }

        State state = new State(s, screen, picks, cap.targetComplete, f.keys, imageWidth, imageHeight,
                c.windows.isEmpty() ? -1 : c.windows.get(0).id, s.image == null && !internal ? null : visual);
        last = state;
        return s;
    }

    private static boolean sameTargets(List<PhoneContracts.Element> previous, List<PhoneContracts.Element> current) {
        if (previous.size() != current.size()) return false;
        for (int i = 0; i < current.size(); ++i) {
            PhoneContracts.Element a = previous.get(i), b = current.get(i);
            if (a == null || b == null || a.windowId != b.windowId || a.enabled != b.enabled ||
                    a.checked != b.checked || a.selected != b.selected ||
                    !java.util.Objects.equals(a.viewId, b.viewId) || !java.util.Objects.equals(a.label, b.label) ||
                    !String.valueOf(a.bounds).equals(String.valueOf(b.bounds))) return false;
        }
        return true;
    }

    private boolean stillVisible(VisionWindow visual) {
        TreeCapture.Result current = capture();
        try {
            return !screenOff() && visual.sameCapture(
                    VisionWindow.from(current.capture, current.covered, current.targetComplete, current.contentToken));
        } finally {
            current.recycle();
        }
    }

    private PhoneContracts.TargetInfo info(String screenId, Pick pick) {
        PhoneContracts.Element e = pick.element;
        PhoneContracts.TargetInfo t = new PhoneContracts.TargetInfo();
        t.screenId = screenId;
        t.elementId = e.id;
        t.role = e.role;
        t.label = e.label;
        t.packageName = e.packageName;
        t.appLabel = appLabel(e.packageName);
        t.viewId = e.viewId;
        t.password = e.password;
        t.editable = e.editable;
        t.clickable = e.clickable || e.longClickable;
        t.enabled = e.enabled;
        t.bounds = e.bounds;

        PhoneContracts.UiNode node = pick.indexed == null || pick.indexed.item == null
                ? null : pick.indexed.item.node;
        String hint = null;
        String className = null;
        if (node != null) {
            hint = ScreenText.clean(node.hint);
            if (hint == null && node.showingHint) hint = ScreenText.clean(node.text);
            className = node.className;
            t.secretField = pick.indexed.item.secret
                    || (node.editable && SensitiveWords.secretHit(hint, node.desc, node.viewId) != null);
        } else {
            t.secretField = e.secret;
        }
        t.inputLabel = hint != null ? hint : e.label;
        t.searchField = e.editable && isSearchInput(className, e.viewId);
        return t;
    }

    // ================================================================== 动作

    /** 本机连续操作只附加约束。确认等待中切走或改了题目、会话、草稿，就不能再执行。 */
    private boolean stillExpected(PhoneContracts.Action a, TreeCapture.Result now) {
        return expectedProblem(a,now)==null;
    }

    private String expectedProblem(PhoneContracts.Action a, TreeCapture.Result now) {
        PhoneContracts.Capture c = now.capture;
        State origin = last;
        if (a.screenId!=null) {
            if (origin==null || !a.screenId.equals(origin.snapshot.id))
                return "观察已失效，未发送操作。";
            if (c.windows.isEmpty() || origin.topWindowId!=c.windows.get(0).id)
                return "窗口已切换，未发送操作。";
            if (!DispatchGuard.sameWindow(origin.topWindowId,origin.snapshot.visionWindowEpoch,
                    c.windows.get(0).id,now.foregroundEpoch,foregroundEpoch))
                return "前台状态在读屏后发生变化，未发送操作。";
        }
        if (a.expectedApp != null && (!a.expectedApp.equals(c.packageName) || c.ownAppInFront
                || now.hiddenTitle != null || now.unreadableTitle != null || c.windows.isEmpty()))
            return "前台应用与目标不一致，未发送操作。";
        if (a.expectedTitle == null && a.expectedPrompt == null && a.expectedValue == null) return null;
        if (c.windows.isEmpty() || c.windows.get(0).root == null) return "窗口不可读，未发送操作。";
        int[] counts = new int[3];
        countExpected(c.windows.get(0).root, a, c.screen, counts);
        if ((a.expectedTitle == null || counts[0] == 1)
                && (a.expectedPrompt == null || counts[1] == 1)
                && (a.expectedValue == null || counts[2] == 1)) return null;
        return "对话、题目或草稿已变化，未发送操作。";
    }

    private static void countExpected(PhoneContracts.UiNode node, PhoneContracts.Action a,
                                      PhoneContracts.Box screen, int[] counts) {
        if (node == null) return;
        if (node.bounds != null && !node.bounds.isEmpty() && !node.password) {
            if (node.editable) {
                String content = node.showingHint || node.text == null ? "" : node.text;
                if (content.equals(a.expectedValue)) counts[2]++;
            } else {
                if (a.expectedTitle != null && node.bounds.bottom <= screen.top + screen.height()/5
                        && (a.expectedTitle.equals(node.text) || a.expectedTitle.equals(node.desc))) counts[0]++;
                if (a.expectedPrompt != null && (a.expectedPrompt.equals(node.text)
                        || a.expectedPrompt.equals(node.desc))) counts[1]++;
            }
        }
        for (PhoneContracts.UiNode ch : node.children) countExpected(ch, a, screen, counts);
    }

    private PhoneContracts.ActionResult doTap(PhoneContracts.Action a) {
        State st = last;
        if (st == null || a.screenId == null || !a.screenId.equals(st.snapshot.id)) {
            return stale("屏幕编号 " + a.screenId + " 已过期，请先看新屏幕再点。");
        }
        if (a.elementId <= 0) return refuseFresh("没有指定要点哪个编号；请先读屏，再按编号点。");
        Pick pick = st.picks.get(Integer.valueOf(a.elementId));
        if (pick == null) return refuseFresh("这个编号在屏幕 " + a.screenId + " 上找不到，请重新读屏。");
        if (ScreenFormat.KIND_LIST.equals(pick.element.kind)
                && !pick.element.clickable && !pick.element.longClickable) {
            return refuseFresh("[" + a.elementId + "] 是列表本身，不能点。看更多用 scroll，整理全部条目用 collect。");
        }
        String what = brief(pick.element.label == null || pick.element.label.isEmpty()
                ? pick.element.role : pick.element.label);
        String verb = a.longPress ? "长按" : "点击";

        TreeCapture.Result now = capture();
        try {
            String why = guard(now);
            if (why != null) return refuse(why);
            String problem=expectedProblem(a,now);
            if (problem!=null) return refuseFresh(problem);
            Resolved resolved = resolveTarget(st, pick, now);
            if (resolved.hit == null) return refuseFresh(resolved.refusal);
            AccessibilityNodeInfo node = now.nativeAt(resolved.hit.ref);
            if (node == null) return refuseFresh("目标已不在当前屏幕，没有执行；看新屏幕再选。");
            if (node.isPassword() || (node.isEditable() && isSecretNode(node))) return refuse(SECRET_FIELD);

            if(!node.isEnabled()||!node.isVisibleToUser())
                return refuseFresh("目标已经不可见或不可用，没有点击。请核对新屏幕。");
            int action=ActionFeedback.target(a,resolved.hit.element);
            long surface=ActionFeedback.surface(st.snapshot);
            if(feedback.blocked(a.owner,surface,action))return duplicate(false);
            if(!live(a))return refuse(HALTED);
            if (a.confirmedLocaleLabel != null || PhoneContracts.LOCALE_FIRST.equals(pick.element.viewId)
                    || PhoneContracts.LOCALE_FIRST.equals(resolved.hit.element.viewId)) {
                if (a.longPress || a.confirmedLocaleLabel == null
                        || !PhoneContracts.LOCALE_FIRST.equals(resolved.hit.element.viewId)
                        || !"com.android.settings".equals(now.capture.packageName)
                        || !a.confirmedLocaleLabel.equals(pick.element.label)
                        || !a.confirmedLocaleLabel.equals(resolved.hit.element.label)
                        || !node.refresh()) return refuse("未能核对已确认的语言，未更改设置。");
                int move = LocalePreference.moveToTop(node);
                String title = LocalePreference.rowTitle(node);
                if (move == 0 || title == null || !a.confirmedLocaleLabel.equals(PhoneContracts.LOCALE_PREFIX + title)
                        || !live(a)) return refuse("系统语言列表已变化，未更改设置。");
                String original = deviceLocales();
                if (!dispatchGuard(now,a.live).allow(node.getWindowId())) return refuse(SCREEN_CHANGED);
                boolean accepted = node.performAction(move);
                if (accepted) awaitLanguageConfiguration(a, original);
                if (!live(a)) return refuse(HALTED);
                return observe(a,surface,action,false,accepted,"已请求调整系统首选语言，请核对系统读数。");
            }
            String original = "com.android.settings".equals(now.capture.packageName) ? deviceLocales() : null;
            Actuator.Outcome out = actuator.click(dispatchGuard(now,a.live), node, resolved.hit.bounds, now.capture.screen, a.longPress);
            if (!out.accepted && !out.attempted) {
                return after("这次" + verb + "没有发出。请先用 screen 读取当前屏幕后重新选择。", false);
            }
            if (out.accepted && original != null) {
                awaitLanguageConfiguration(a, original);
                if (!live(a)) return refuse(HALTED);
            }
            boolean moved=pick.bounds!=null&&resolved.hit.bounds!=null&&
                    (pick.bounds.left!=resolved.hit.bounds.left||pick.bounds.top!=resolved.hit.bounds.top);
            PhoneContracts.ActionResult r = observe(a,surface,action,false,out.accepted,
                    (moved?"目标位置已变化，已重新定位。":"")+"已提交" + verb + "「" + what + "」。");
            r.target = info(a.screenId, pick);
            return r;
        } finally {
            now.recycle();
        }
    }

    private static String deviceLocales() {
        return android.content.res.Resources.getSystem().getConfiguration().getLocales().toLanguageTags();
    }

    // LocalePicker recreates its window even when only a secondary language was added.
    // Wait before the first observation. Never re-send the action or retry a protected screen.
    private void awaitLanguageConfiguration(PhoneContracts.Action a, String before) {
        int checks = a.confirmedLocaleLabel != null ? 20 : 4;
        for (int i = 0; i < checks && live(a); i++) {
            try {
                Thread.sleep(100L);
                if (!before.equals(deviceLocales())) {
                    for (int n = 0; n < 15 && live(a); n++) Thread.sleep(100L);
                    return;
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private PhoneContracts.ActionResult doType(PhoneContracts.Action a) {
        State st = last;
        if (st == null || a.screenId == null || !a.screenId.equals(st.snapshot.id)) {
            return stale("屏幕编号 " + a.screenId + " 已过期，请先看新屏幕再输入。");
        }
        if (a.elementId <= 0) return refuseFresh("没有指定要输入哪个输入框；请先读屏，再按编号输入。");
        Pick pick = st.picks.get(Integer.valueOf(a.elementId));
        if (pick == null) return refuseFresh("这个编号在屏幕 " + a.screenId + " 上找不到，请重新读屏。");
        String text = a.text == null ? "" : a.text;
        String name = brief(pick.element.label == null || pick.element.label.isEmpty()
                ? "输入框" : pick.element.label);
        if (!ScreenFormat.KIND_INPUT.equals(pick.element.kind) || !pick.element.editable) {
            return refuseFresh("[" + a.elementId + "]「" + name + "」不是输入框：先点它，等输入框出现再输入。");
        }
        if (pick.element.password) return refuse(PASSWORD_BOX);
        if (text.length() > MAX_TYPE_CHARS) return refuse("一次最多输入 2000 字。");

        TreeCapture.Result now = capture();
        try {
            String why = guard(now);
            if (why != null) return refuse(why);
            String problem=expectedProblem(a,now);
            if (problem!=null) return refuseFresh(problem);
            Resolved resolved = resolveTarget(st, pick, now);
            if (resolved.hit == null) return refuseFresh(resolved.refusal);
            AccessibilityNodeInfo node = now.nativeAt(resolved.hit.ref);
            if (node == null) return refuseFresh("目标输入框已不在当前屏幕，没有执行；看新屏幕再选。");
            if (node.isPassword()) return refuse(PASSWORD_BOX);
            boolean currentSecret = node.isPassword() || (node.isEditable() && isSecretNode(node));
            if (currentSecret) return refuse(SECRET_FIELD);
            if (!(node.refresh() && node.isFocused())) {
                return refuseFresh("焦点已变，没有继续输入或提交；请核对新屏幕。");
            }
            if (a.expectedValue != null && !a.expectedValue.equals(readBackText(node))) {
                return refuseFresh("输入框内容已变，已保留原文。");
            }
            if(!live(a))return refuse(HALTED);
            if (!actuator.setText(dispatchGuard(now,a.live), node, text)) {
                return after("输入未获系统确认，输入、焦点或点击可能已产生部分效果；请先核对新屏幕，不要重复输入。", false);
            }
            String got = readBack(node, text, !a.submit);
            int match = readBackMatch(got, text, !a.submit);
            if (match == MATCH_DIFFERENT || match == MATCH_UNKNOWN) {
                return after(readBackMismatch(got, currentSecret), false);
            }
            String message = typedNote(name, match);
            PhoneContracts.ActionResult r;
            if (!a.submit) {
                r = after(message, true);
            } else {
                SubmitResult submitted = submit(a, message, st, pick, resolved.hit, node, text, currentSecret);
                r = after(submitted.message, submitted.ok);
            }
            r.target = info(a.screenId, pick);
            return r;
        } finally {
            now.recycle();
        }
    }

    private PhoneContracts.ActionResult doScroll(PhoneContracts.Action a) {
        State st = last;
        String dir = a.direction == null ? "down" : a.direction;
        String dirWord;
        if ("down".equals(dir)) dirWord = "向下";
        else if ("up".equals(dir)) dirWord = "向上";
        else if ("left".equals(dir)) dirWord = "向左";
        else if ("right".equals(dir)) dirWord = "向右";
        else return refuse("滚动方向只支持 up / down / left / right。");
        if (st == null || a.screenId == null || !a.screenId.equals(st.snapshot.id)) {
            return stale("屏幕编号 " + a.screenId + " 已过期，请先看新屏幕再滚动。");
        }

        Pick pick = null;
        if (a.elementId > 0) {
            pick = st.picks.get(Integer.valueOf(a.elementId));
            if (pick == null) return refuseFresh("这个编号在屏幕 " + a.screenId + " 上找不到，请重新读屏。");
            if (!ScreenFormat.KIND_LIST.equals(pick.element.kind) && pick.element.listId != null) {
                Pick listPick = st.picks.get(pick.element.listId);
                if (listPick != null) pick = listPick;
            }
        } else {
            pick = largestList(st);
        }
        boolean horizontal = "left".equals(dir) || "right".equals(dir);

        TreeCapture.Result now = capture();
        try {
            PhoneContracts.Capture c = now.capture;
            if (c.ownAppInFront || ownPackage.equals(c.packageName)) return refuse(OWN_APP);
            if (!stillExpected(a, now) || st.snapshot.packageName == null || !st.snapshot.packageName.equals(c.packageName))
                return refuseFresh("前台应用已变化，已停止滚动。");
            long surface=ActionFeedback.surface(st.snapshot);
            int action=ActionFeedback.target(a,pick==null?null:pick.element);
            if(feedback.blocked(a.owner,surface,action))return duplicate(true);
            if (pick == null) {
                if (WindowContent.unavailable(now.hiddenTitle != null, now.unreadableTitle != null,
                        c.windows.size())) {
                    return refuseFresh("这一屏读不到内容（可能受敏感视图策略限制），不盲滑。请 handoff。");
                }
                PhoneContracts.Box screen = c.screen;
                PhoneContracts.Box area = new PhoneContracts.Box(screen.left,
                        screen.top + screen.height() / 5, screen.right, screen.bottom - screen.height() / 6);
                if(!live(a))return refuse(HALTED);
                DispatchGuard check=dispatchGuard(now,a.live);
                Actuator.Outcome out = actuator.scroll(check, null, 0, horizontal, area, screen, dir);
                if (check.refused()) return refuse("任务、窗口或遮挡已变化，没有滑动。");
                if(!out.attempted)return refuseFresh("可滚动范围太小，未发出滑动。请重新读屏。");
                return observe(a,surface,action,true,out.accepted,"已提交" + dirWord + "滑动屏幕。");
            }
            Resolved resolved = resolveTarget(st, pick, now);
            if (resolved.hit == null) return refuseFresh(resolved.refusal);
            AccessibilityNodeInfo node = now.nativeAt(resolved.hit.ref);
            if(node==null||!node.isEnabled()||!node.isVisibleToUser())
                return refuseFresh("滚动目标已变化或不可用，没有滑动。请核对新屏幕。");
            if(!live(a))return refuse(HALTED);
            DispatchGuard check=dispatchGuard(now,a.live);
            Actuator.Outcome out = actuator.scroll(check, node, resolved.hit.element.scroll,
                    resolved.hit.element.horizontal, resolved.hit.bounds, c.screen, dir);
            if (check.refused()) return refuse("任务、窗口或遮挡已变化，没有滚动。");
            if(!out.attempted)return refuseFresh("可滚动范围太小，未发出滚动。请重新读屏。");
            String what = ScreenFormat.KIND_LIST.equals(resolved.hit.kind)
                    ? "滚动列表 [" + pick.element.id + "]" : "滚动";
            return observe(a,surface,action,true,out.accepted,"已提交" + dirWord + what + "。");
        } finally {
            now.recycle();
        }
    }

    private PhoneContracts.ActionResult doKey(PhoneContracts.Action a) {
        String key = a.key;
        // R3-N07：按键前按当前真实屏幕复核，别把全局键发到已经切走的 App 上。
        State st = last;
        if (a.screenId != null && (st == null || !a.screenId.equals(st.snapshot.id))) {
            return stale("屏幕编号 " + a.screenId + " 已过期，按键没有发；请重新 screen 再按。");
        }
        TreeCapture.Result now = capture();
        try {
            String why = guard(now);
            if (why != null) return refuse(why);
            PhoneContracts.Capture live = now.capture;
            if (!stillExpected(a, now)) return refuse(SCREEN_CHANGED);
            if (PhonePolicies.deniedNow(live.packageName)) return refuse(DENIED_APP);
            if (a.screenId != null && (live.packageName == null || st.snapshot.packageName == null
                    || !live.packageName.equals(st.snapshot.packageName))) {
                return refuse(SCREEN_CHANGED);
            }
            if (!live(a)) return refuse(HALTED);
            if (!actuator.global(dispatchGuard(now,a.live),key)) return refuse("窗口变化或系统没有执行这个按键。");
        } finally {
            now.recycle();
        }
        String what;
        if ("back".equals(key)) what = "已提交返回键操作。";
        else if ("home".equals(key)) what = "已提交回到桌面的按键操作。";
        else if ("recents".equals(key)) what = "已提交打开最近任务的按键操作。";
        else if ("notifications".equals(key)) what = "已提交打开通知栏的按键操作。";
        else what = "已提交按键操作。";
        return after(what, true);
    }

    private PhoneContracts.ActionResult doTapXY(PhoneContracts.Action a) {
        State st = last;
        if (st == null || a.screenId == null || !a.screenId.equals(st.snapshot.id)) {
            return stale("屏幕编号 " + a.screenId + " 已过期，坐标对不上了。请重新 screen 加 image 再点。");
        }
        if (st.snapshot.hidden) {
            return refuse("这一屏读不到内容（可能受敏感视图策略限制），不盲点。请 handoff。");
        }
        if (st.imageWidth <= 0 || st.imageHeight <= 0 || st.visual == null) {
            return refuse("屏幕 " + a.screenId + " 没有已通过本次过滤的截图。坐标操作要先用 screen 加 image 拿一张实际保留的截图。");
        }
        String gesture = a.gesture == null ? "tap" : a.gesture;
        boolean swipe = "swipe".equals(gesture);
        boolean longPress = "long".equals(gesture) || a.longPress;
        if (swipe && (a.durationMs < 100L || a.durationMs > 2000L)) {
            return refuse("滑动时长须为 100–2000 毫秒。");
        }
        if (a.x < 0 || a.y < 0 || a.x >= st.imageWidth || a.y >= st.imageHeight) {
            return refuse("坐标 (" + a.x + ", " + a.y + ") 不在这张截图里（"
                    + st.imageWidth + "×" + st.imageHeight + "）。");
        }
        if (swipe && (a.x2 < 0 || a.y2 < 0 || a.x2 >= st.imageWidth || a.y2 >= st.imageHeight)) {
            return refuse("滑动终点不在截图内。");
        }
        if (a.path != null && !swipe || (!swipe && !longPress && !"tap".equals(gesture)))
            return refuse("手势格式不正确。");
        final boolean follow=a.followColour!=null;
        if (follow && (!swipe || a.contentToken<=0 || a.appVision || a.path!=null
                || !st.snapshot.followAllowed || a.x2!=a.x || a.y2!=a.y))
            return refuse("仅支持已获准的本机跟随拖动。");
        final int observedWindows = windowVersion;
        long checkStart = SystemClock.elapsedRealtime();
        TreeCapture.Result now = a.contentToken>0 ? captureContent(a) : capture();
        try {
            PhoneContracts.Capture c = now.capture;
            boolean internal = c.ownAppInFront || ownPackage.equals(c.packageName);
            if (internal && (!ownPackage.equals(c.packageName) || now.contentToken <= 0
                    || now.contentToken != a.contentToken || now.contentToken != st.snapshot.contentToken))
                return refuse(a.contentToken<=0 ? OWN_APP : !now.targetComplete
                        ? "窗口控件尚未读全，没有触摸。" : "窗口标识已变化，没有触摸。");
            if (!internal && (a.contentToken != 0 || st.snapshot.contentToken != 0)) return stale(SCREEN_CHANGED);
            // R3-N05：坐标是按缓存那一屏算的，live 复核要过不碰名单，且前台还得是同一个包。
            if (PhonePolicies.deniedNow(c.packageName)) return refuse(DENIED_APP);
            if (c.packageName == null || st.snapshot.packageName == null
                    || !c.packageName.equals(st.snapshot.packageName)) {
                return refuse(SCREEN_CHANGED);
            }
            if (ProtectedPages.isProtected(c.packageName, ProtectedPages.titleTexts(topRoot(c), c.screen.height()))) {
                return refuse("此页限制坐标操作。可继续读屏，列表可尝试 scroll。需点击或输入时用 handoff 交给用户。");
            }
            final VisionWindow.MaskIndex index=follow ? new VisionWindow.MaskIndex(now.contentToken) : null;
            VisionWindow current = VisionWindow.from(c, now.covered, now.targetComplete, now.contentToken,index);
            if (!internal && (st.snapshot.visionWindowEpoch!=foregroundEpoch
                    || st.snapshot.visualCells==null || st.snapshot.appVision!=a.appVision))
                return refuse(SCREEN_CHANGED);
            if (current != null && st.visual.id == current.id && !screenOff()
                    && !st.visual.samePage(current) && live(a)) {
                PhoneContracts.ActionResult changed = refuse("内容已变化，未派发手势。");
                changed.contentChanged = true;
                return changed;
            }
            if (internal && current==null) return refuse("当前画面无法安全复核，没有触摸。");
            if (screenOff() || !st.visual.samePage(current)
                    || SystemClock.elapsedRealtime() - st.snapshot.takenAt > app.modelhub.phone.core.PhoneCore.IMAGE_AGE_MS) return stale(SCREEN_CHANGED);
            double fx = (double) c.screen.width() / (double) st.imageWidth;
            double fy = (double) c.screen.height() / (double) st.imageHeight;
            int sx = (int) Math.round(a.x * fx);
            int sy = (int) Math.round(a.y * fy);
            ContentWatch observer = watch;
            if (internal && observer != null && observer.moved(st.visual,sx,sy)) {
                PhoneContracts.ActionResult changed = refuse("画面切换后目标位置已变化，需重新判断。");
                changed.contentChanged = true;
                return changed;
            }
            String[] issue=new String[1];
            ContentTouch.Stroke stroke=ContentTouch.Stroke.prepare(st.visual,current,a,st.imageWidth,st.imageHeight,issue);
            if (stroke==null) {
                return refuse("未触摸，"+issue[0]+"。请核对当前画面。");
            }
            long probeAt=0;
            if (!internal) {
                // During a model request or approval a custom view can change
                // without emitting a new accessibility node. Recheck the actual
                // visible endpoints locally. No image data crosses this boundary.
                if (!live(a) || foregroundEpoch!=st.snapshot.visionWindowEpoch) return refuse(HALTED);
                ScreenShooter.Shot probe=null;
                try {
                    if (gate!=null) gate.hideForCapture(true);
                    VisionWindow checkedWindow;
                    TreeCapture.Result visible=capture();
                    try {
                        checkedWindow=VisionWindow.from(visible.capture,visible.covered,visible.targetComplete,visible.contentToken);
                        if (!live(a) || !current.samePage(checkedWindow) || ContentTouch.Stroke.prepare(
                                st.visual,checkedWindow,a,st.imageWidth,st.imageHeight)==null)
                            return refuse(SCREEN_CHANGED);
                    } finally { visible.recycle(); }
                    probeAt=SystemClock.elapsedRealtime();
                    probe=ScreenShooter.compare(service,checkedWindow,Math.min(800L,SHOT_MS));
                    if (!live(a) || probe.secure || probe.black || probe.cells==null ||
                            foregroundEpoch!=st.snapshot.visionWindowEpoch || !stillVisible(checkedWindow))
                        return refuse(SCREEN_CHANGED);
                    for(int point=0;point<=stroke.segments;point++) {
                        if (VisualComparison.targetStable(st.snapshot.visualCells,probe.cells,current.screen,
                                stroke.x(point),stroke.y(point))) continue;
                        PhoneContracts.ActionResult changed=refuse("目标外观已变化，未触摸。");
                        changed.contentChanged=true;
                        return changed;
                    }
                } finally {
                    if (probe!=null && probe.cells!=null) java.util.Arrays.fill(probe.cells,0);
                    if (!st.snapshot.appVision) eraseGrid(st.snapshot);
                    if (gate!=null) gate.hideForCapture(false);
                }
            }
            if(!live(a))return refuse(HALTED);
            long checked = SystemClock.elapsedRealtime();
            final long comparedAt = probeAt;
            PhoneContracts.Action.Live valid = new PhoneContracts.Action.Live() {
                volatile int seen = observedWindows;
                public boolean allowed() {
                    if (st != last || !live(a) || screenOff() || PhonePolicies.deniedNow(st.snapshot.packageName)
                            || !internal && (st.snapshot.visionWindowEpoch!=foregroundEpoch || comparedAt<=0
                                || SystemClock.elapsedRealtime()-comparedAt>800L
                                || SystemClock.elapsedRealtime()-st.snapshot.takenAt>app.modelhub.phone.core.PhoneCore.IMAGE_AGE_MS)) {
                        if (follow) a.stats.controlInterruption="task";
                        return false;
                    }
                    int version = windowVersion;
                    if (seen == version) return true;
                    if (follow) { a.stats.controlInterruption="window";return false; }
                    if (!pathUncovered(current,stroke) || windowVersion!=version) return false;
                    seen = version;
                    return true;
                }
            };
            if (!valid.allowed()) return refuse(HALTED);
            if (internal && !swipe && !longPress && observer!=null)
                observer.markContact(st.visual,sx,sy);
            ContentTouch.Outcome outcome;
            if (follow && internal) {
                final PhoneContracts.GestureStats probe=new PhoneContracts.GestureStats();
                outcome=FollowGesture.run(st.visual,current,a,stroke,observer,valid,()->{
                    probe.controlCheckIssue=null;
                    if (!valid.allowed()) return false;
                    // No long page-read retry with a pointer held. The original proof
                    // expires independently if accessibility or the UI thread stalls.
                    TreeCapture.Result liveView=TreeCapture.capture(service,current.screen,ownPackage,190L,current.id);
                    try {
                        probe.controlNodes=liveView.visitedNodes;
                        probe.controlSiblingReads=liveView.siblingReads;
                        probe.controlChildMs=liveView.maxChildMs;
                        probe.controlWindowsMs=liveView.windowsMs;
                        probe.controlRootMs=liveView.rootMs;
                        probe.controlTokenMs=liveView.tokenMs;
                        probe.controlTreeMs=liveView.treeMs;
                        long scanAt=SystemClock.elapsedRealtime();
                        boolean same=valid.allowed() && current.sameCapture(VisionWindow.from(liveView.capture,
                                liveView.covered,liveView.targetComplete,liveView.contentToken,index));
                        probe.controlMaskMs=SystemClock.elapsedRealtime()-scanAt;
                        if (!same) probe.controlCheckIssue=liveView.deadlineHit?"deadline":
                                !liveView.targetComplete?"partial":liveView.contentToken!=a.contentToken?"owner":"changed";
                        return same;
                    } finally { liveView.recycle(); }
                },receipts,checkStart,probe);
                a.stats.checkMs=checked-checkStart;
                a.stats.inputMs=SystemClock.elapsedRealtime()-checked;
                if (outcome!=ContentTouch.Outcome.SENT && outcome!=ContentTouch.Outcome.NO_TARGET) {
                    a.stats.controlEnd=outcome==ContentTouch.Outcome.TIMEOUT?"watchdog":
                            outcome==ContentTouch.Outcome.CHECK_TIMEOUT?"check":
                            outcome==ContentTouch.Outcome.LOST?"page":outcome==ContentTouch.Outcome.INVALID?"mask":"cancel";
                }
                if (outcome==ContentTouch.Outcome.NO_TARGET) {
                    PhoneContracts.ActionResult changed=refuse(outcome.reason);
                    changed.contentChanged=true;
                    return changed;
                }
            } else {
                outcome=internal ? ContentTouch.dispatch(st.visual,a,stroke,valid) : null;
            }
            DispatchGuard finalCheck = internal ? null : dispatchGuard(now,valid);
            boolean ok = internal ? outcome == ContentTouch.Outcome.SENT : swipe
                    ? actuator.swipe(finalCheck,stroke,a.durationMs)
                    : actuator.tap(finalCheck,sx, sy, longPress);
            if (finalCheck != null && finalCheck.refused()) return refuse("窗口、任务或遮挡已变化，未发送手势。");
            a.stats.checkMs = checked-checkStart;
            a.stats.inputMs = SystemClock.elapsedRealtime()-checked;
            String verb = swipe ? "滑动" : (longPress ? "长按" : "点击");
            if (internal) {
                if (!ok) return refuse(outcome.reason + "，可能已有部分效果，请核对当前页面，不要重试。");
            }
            if (!ok) {
                return after("系统未确认手势完成；可能已产生部分效果，请先读屏，不要直接重试。", false);
            }
            a.stats.accepted=true;
            if (receipts!=null && !follow)
                receipts.accepted(a.owner,swipe?"swipe":longPress?"long":"tap",1,0,0);
            if (internal) {
                // Core obtains a fresh image immediately. Do not wait for animations to stop.
                PhoneContracts.ActionResult sent = new PhoneContracts.ActionResult();
                sent.ok = true;
                sent.message = "已派发" + verb + "，请核对新画面。";
                return sent;
            }
            return after("已提交" + verb + "截图上的 (" + a.x + ", " + a.y + ")。", true);
        } finally {
            now.recycle();
        }
    }

    private DispatchGuard dispatchGuard(TreeCapture.Result cap, PhoneContracts.Action.Live live) {
        PhoneContracts.Capture c = cap.capture;
        int target = c.windows.isEmpty() ? -1 : c.windows.get(0).id;
        return new DispatchGuard(SystemClock::uptimeMillis,
                () -> !closed && cap.foregroundEpoch == foregroundEpoch && !screenOff()
                        && c.packageName != null && !PhonePolicies.deniedNow(c.packageName)
                        && live != null && live.allowed(),
                (window, points) -> dispatchWindow(c, window, points), target);
    }

    private boolean dispatchWindow(PhoneContracts.Capture c, int target, int[] path) {
        int version = windowVersion;
        PhoneContracts.Box display = screenBounds();
        if (display.width() != c.screen.width() || display.height() != c.screen.height()
                || !DispatchGuard.inside(display, path)) return false;
        List<AccessibilityWindowInfo> windows = service.getWindows();
        if (windows == null) return false;
        boolean focused = false;
        try {
            android.graphics.Rect rect = new android.graphics.Rect();
            for (AccessibilityWindowInfo w : windows) {
                w.getBoundsInScreen(rect);
                PhoneContracts.Box bounds = new PhoneContracts.Box(rect.left, rect.top, rect.right, rect.bottom)
                        .intersect(display);
                if (w.getId() == target) {
                    if (Build.VERSION.SDK_INT >= 30 && w.getDisplayId() != Display.DEFAULT_DISPLAY) return false;
                    focused = w.isFocused() && DispatchGuard.inside(bounds,path)
                            && (w.getType() == AccessibilityWindowInfo.TYPE_APPLICATION
                                || c.systemInFront && w.getType() == AccessibilityWindowInfo.TYPE_SYSTEM);
                } else if (!bounds.isEmpty()) {
                    if (w.isFocused() || w.getType() == AccessibilityWindowInfo.TYPE_APPLICATION
                            || w.getType() == AccessibilityWindowInfo.TYPE_SYSTEM && bounds.area() >= display.area()/2
                            || DispatchGuard.crosses(bounds,path)) return false;
                }
            }
        } finally {
            if (Build.VERSION.SDK_INT < 33) for (AccessibilityWindowInfo w : windows) w.recycle();
        }
        if (path.length > 0 && (!(gate instanceof PhoneA11yGate)
                || !((PhoneA11yGate) gate).pathClear(path))) return false;
        return focused && version == windowVersion;
    }

    private volatile int windowVersion;
    public void onWindowsChange() { windowVersion++; }

    private boolean pathUncovered(VisionWindow v, ContentTouch.Stroke stroke) {
        List<AccessibilityWindowInfo> windows = service.getWindows();
        if (windows == null) return false;
        try {
            boolean focused = false;
            android.graphics.Rect rect = new android.graphics.Rect();
            for (AccessibilityWindowInfo w : windows) {
                if (w.getId() == v.id) {
                    focused = w.isFocused() && w.getType() == AccessibilityWindowInfo.TYPE_APPLICATION;
                    continue;
                }
                w.getBoundsInScreen(rect);
                PhoneContracts.Box cover = new PhoneContracts.Box(rect.left, rect.top, rect.right, rect.bottom)
                        .intersect(v.screen);
                if (cover.isEmpty()) continue;
                if (w.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD
                        || w.getType() == AccessibilityWindowInfo.TYPE_APPLICATION
                        || cover.area() >= v.screen.area() * 0.5
                        || stroke.crosses(cover)) return false;
            }
            return focused;
        } finally {
            if (Build.VERSION.SDK_INT < 33) for (AccessibilityWindowInfo w : windows) w.recycle();
        }
    }

    // ================================================================== 输入提交

    private SubmitResult submit(PhoneContracts.Action a, String message, State st, Pick pick, ScreenFormat.Indexed typed,
                                AccessibilityNodeInfo typedNode, String text, boolean currentSecret) {
        int typedInputType = typedNode.getInputType();
        TreeCapture.Result fresh = capture();
        try {
            PhoneContracts.Capture c = fresh.capture;
            if (WindowContent.unavailable(fresh.hiddenTitle != null, fresh.unreadableTitle != null, c.windows.size())) {
                return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            }
            if (c.packageName == null || !c.packageName.equals(st.snapshot.packageName)) {
                return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            }
            if (c.windows.isEmpty() || !DispatchGuard.sameWindow(st.topWindowId,st.snapshot.visionWindowEpoch,
                    c.windows.get(0).id,fresh.foregroundEpoch,foregroundEpoch)) {
                return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            }
            List<ScreenFormat.Indexed> candidates = ScreenFormat.index(c.windows);
            ScreenFormat.Indexed witness = null;
            int hits = 0;
            for (int i = 0; i < candidates.size(); i++) {
                ScreenFormat.Indexed ix = candidates.get(i);
                if (!ScreenFormat.KIND_INPUT.equals(ix.kind)) continue;
                if (ix.windowId != pick.element.windowId) continue;
                if (typed.fingerprint != null && typed.fingerprint.equals(ix.fingerprint)) {
                    witness = ix;
                    hits++;
                }
            }
            if (hits != 1 || witness == null) return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            AccessibilityNodeInfo node = fresh.nativeAt(witness.ref);
            if (node == null) return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            if (!(node.refresh() && node.isEditable() && node.isEnabled() && node.isVisibleToUser()
                    && node.getWindowId() == pick.element.windowId
                    && textEquals(node.getPackageName(), st.snapshot.packageName)
                    && textEquals(node.getViewIdResourceName(), pick.element.viewId))) {
                return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            }
            if (ProtectedPages.isProtected(c.packageName, ProtectedPages.titleTexts(topRoot(c), c.screen.height()))) {
                return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            }
            if (node.isPassword() || (node.isEditable() && isSecretNode(node))) {
                return new SubmitResult(message + " " + SUBMIT_CHANGED, true);
            }

            String nowText = readBackText(node);
            boolean hintShown = Build.VERSION.SDK_INT >= 26 && node.isShowingHintText();
            if ((hintShown && !nowText.isEmpty()) || readBackMatch(nowText, text, false) == MATCH_DIFFERENT) {
                return new SubmitResult(readBackMismatch(nowText, currentSecret), false);
            }

            boolean sameInput = witness.fingerprint.equals(typed.fingerprint)
                    && node.getInputType() == typedInputType
                    && submitFocusMatches(node, fresh, witness.windowId);
            int actionId = -1;
            if (Build.VERSION.SDK_INT >= 30) {
                actionId = AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId();
            }
            boolean submitted = false;
            if (sameInput && actionId >= 0) {
                List<AccessibilityNodeInfo.AccessibilityAction> actions = node.getActionList();
                boolean has = false;
                if (actions != null) {
                    for (int i = 0; i < actions.size(); i++) {
                        AccessibilityNodeInfo.AccessibilityAction action = actions.get(i);
                        if (action != null && action.getId() == actionId) {
                            has = true;
                            break;
                        }
                    }
                }
                submitted = has && dispatchGuard(fresh,a.live).allow(node.getWindowId()) && node.performAction(actionId);
            }
            if (submitted) {
                return new SubmitResult(message + "已提交键盘上的发送 / 搜索操作。", true);
            }
            return new SubmitResult(message + " 但键盘提交未获系统确认；不要重复输入或提交，请先核对新屏幕。", false);
        } finally {
            fresh.recycle();
        }
    }

    private static boolean submitFocusMatches(AccessibilityNodeInfo node, TreeCapture.Result cap, int windowId) {
        if (!(node.isFocused() && node.isEditable() && node.isEnabled() && node.isVisibleToUser())) return false;
        PhoneContracts.Capture c = cap.capture;
        if (c.windows.isEmpty()) return false;
        PhoneContracts.UiNode root = c.windows.get(0).root;
        if (root == null) return false;
        AccessibilityNodeInfo nativeRoot = cap.nativeAt(root.ref);
        if (nativeRoot == null) return false;
        AccessibilityNodeInfo focus = nativeRoot.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        return focus != null && focus.equals(node) && focus.getWindowId() == windowId;
    }

    private static String readBack(AccessibilityNodeInfo node, String expected, boolean ignoreSpaces) {
        long deadline = SystemClock.uptimeMillis() + READ_BACK_MS;
        while (true) {
            if (!node.refresh()) return null;
            String got = readBackText(node);
            int match = readBackMatch(got, expected, ignoreSpaces);
            if (match == MATCH_SAME || match == MATCH_FORMATTED) return got;
            if (SystemClock.uptimeMillis() >= deadline) return got;
            SystemClock.sleep(READ_BACK_STEP_MS);
        }
    }

    private static String readBackText(AccessibilityNodeInfo node) {
        if (Build.VERSION.SDK_INT >= 26 && node.isShowingHintText()) return "";
        CharSequence t = node.getText();
        return t == null ? "" : t.toString();
    }

    private static int readBackMatch(String got, String expected, boolean ignoreSpaces) {
        if (got == null) return MATCH_UNKNOWN;
        if (got.equals(expected)) return MATCH_SAME;
        if (got.isEmpty()) return MATCH_EMPTY;
        if (typedForm(got, ignoreSpaces).equals(typedForm(expected, ignoreSpaces))) return MATCH_FORMATTED;
        return MATCH_DIFFERENT;
    }

    private static String typedForm(String value, boolean ignoreSpaces) {
        if (value == null) return "";
        StringBuilder sb = new StringBuilder(value.length());
        boolean pendingNewline = false;
        boolean pendingSpace = false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.getType(c) == Character.FORMAT && c != '\u200C' && c != '\u200D') continue;
            char n = normalizeChar(c);
            if (Character.isWhitespace(n)) {
                if (ignoreSpaces) continue;
                if (isLineBreak(n)) {
                    pendingNewline = true;
                    pendingSpace = false;
                } else if (!pendingNewline) {
                    pendingSpace = true;
                }
                continue;
            }
            if (pendingNewline) {
                sb.append('\n');
                pendingNewline = false;
                pendingSpace = false;
            } else if (pendingSpace) {
                sb.append(' ');
                pendingSpace = false;
            }
            sb.append(n);
        }
        int from = 0;
        int to = sb.length();
        while (from < to && sb.charAt(from) == ' ') from++;
        while (to > from && sb.charAt(to - 1) == ' ') to--;
        return sb.substring(from, to);
    }

    private static char normalizeChar(char c) {
        if (c >= '\uFF01' && c <= '\uFF5E') return (char) (c - 0xFEE0);
        if (c == '\u2212' || c == '\u2010' || c == '\u2011') return '-';
        if (c == '\u00D7') return '*';
        if (c == '\u00F7') return '/';
        return c;
    }

    private static boolean isLineBreak(char c) {
        return c == '\n' || c == '\r' || c == '\u000B' || c == '\u000C'
                || c == '\u0085' || c == '\u2028' || c == '\u2029';
    }

    private static String typedNote(String name, int match) {
        if (match == MATCH_SAME) return "已在「" + name + "」输入，回读一致。";
        if (match == MATCH_FORMATTED) return "已在「" + name + "」输入，回读一致（应用调整了写法）。";
        return "已在「" + name + "」输入，但读回来是空的：这个应用可能不把框里的字交给读屏"
                + "（比如计算器的显示屏），无法确认内容。不要重复输入，能截图就截图核对。";
    }

    private static String readBackMismatch(String got, boolean currentSecret) {
        if (got == null) {
            return "已输入，但未能确认当前输入框内容。没有重试，也没有提交；请看新屏幕决定下一步。";
        }
        String now;
        if (currentSecret) {
            now = "这是密码 / 验证码框，框里的内容不回传";
        } else {
            String masked = ScreenMask.mask(got);
            now = "框里现在是" + (ScreenText.isBlank(masked) ? "空" : "「" + ScreenText.clip(masked, 40) + "」");
        }
        return "已输入，但回读不一致：" + now + "。没有重试，也没有提交；请看新屏幕决定下一步。";
    }

    // ================================================================== 工具

    private TreeCapture.Result capture() {
        return capture(screenBounds());
    }

    // A large, frequently updating window may never fit the default budget.
    // Give a subsequent read a bounded extension. Keep all depth, node,
    // coverage, owner, visibility and sensitive-target checks unchanged.
    private volatile long slowReadUntil;
    private TreeCapture.Result capture(PhoneContracts.Box screen) {
        long start=SystemClock.uptimeMillis();
        long budget=start<slowReadUntil ? 5000L : CAPTURE_MS;
        long epoch=foregroundEpoch;
        TreeCapture.Result cap=TreeCapture.capture(service,screen,ownPackage,budget);
        cap.foregroundEpoch=epoch;
        if (cap.deadlineHit && cap.contentToken==0 && !cap.capture.ownAppInFront && !cap.capture.systemInFront)
            slowReadUntil=SystemClock.uptimeMillis()+45000L;
        return cap;
    }

    private TreeCapture.Result captureContent(PhoneContracts.Action a) {
        TreeCapture.Result now=capture();
        // WebView can replace a child while its accessibility tree is being read.
        // Retry the incomplete read only. All view generation, mask, page and time
        // checks are still required before the first DOWN.
        if (!now.targetComplete && now.capture.partial && !now.capture.truncated
                && !now.capture.keyboardShown && ownPackage.equals(now.capture.packageName)
                && now.capture.windows.size()==1 && live(a) && !screenOff()) {
            now.recycle();
            return capture();
        }
        return now;
    }

    @Override
    public String foregroundPackage() {
        return available() && !screenOff() ? TreeCapture.foregroundPackage(service, screenBounds()) : null;
    }

    private PhoneContracts.Box screenBounds() {
        int w = 0;
        int h = 0;
        DisplayManager dm = (DisplayManager) service.getSystemService(Context.DISPLAY_SERVICE);
        Display display = dm == null ? null : dm.getDisplay(Display.DEFAULT_DISPLAY);
        if (display != null) {
            android.graphics.Point p = new android.graphics.Point();
            display.getRealSize(p);
            w = p.x;
            h = p.y;
        }
        return new PhoneContracts.Box(0, 0, w, h);
    }

    private String appLabel(String pkg) {
        if (pkg == null || pkg.isEmpty()) return null;
        try {
            PackageManager pm = service.getPackageManager();
            if (pm == null) return null;
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(ai);
            return label == null ? null : label.toString();
        } catch (Throwable t) {
            return null;
        }
    }

    private static int[] imageSize(byte[] data) {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, options);
        return new int[] { options.outWidth, options.outHeight };
    }

    private String guard(TreeCapture.Result now) {
        PhoneContracts.Capture c = now.capture;
        if (c.ownAppInFront || ownPackage.equals(c.packageName)) return OWN_APP;
        if (ProtectedPages.isProtected(c.packageName, ProtectedPages.titleTexts(topRoot(c), c.screen.height()))) {
            return PROTECTED_PAGE;
        }
        return null;
    }

    private static PhoneContracts.UiNode topRoot(PhoneContracts.Capture c) {
        return c.windows.isEmpty() ? null : c.windows.get(0).root;
    }

    private static boolean isSecretNode(AccessibilityNodeInfo node) {
        String hint = null;
        if (Build.VERSION.SDK_INT >= 26) {
            CharSequence h = node.getHintText();
            if (h != null) hint = h.toString();
            if (hint == null && node.isShowingHintText() && node.getText() != null) {
                hint = node.getText().toString();
            }
        }
        CharSequence d = node.getContentDescription();
        return SensitiveWords.secretHit(hint, d == null ? null : d.toString(), node.getViewIdResourceName()) != null;
    }

    private static boolean isSearchInput(String className, String viewId) {
        if (className != null) {
            if ("android.widget.SearchView".equals(className)
                    || "android.widget.SearchView$SearchAutoComplete".equals(className)
                    || "androidx.appcompat.widget.SearchView".equals(className)
                    || "androidx.appcompat.widget.SearchView$SearchAutoComplete".equals(className)
                    || "android.support.v7.widget.SearchView".equals(className)
                    || "android.support.v7.widget.SearchView$SearchAutoComplete".equals(className)) {
                return true;
            }
        }
        return viewId != null && viewId.toLowerCase(Locale.ROOT).contains("search");
    }

    private static boolean textEquals(CharSequence a, String b) {
        String left = a == null ? null : a.toString();
        return left == null ? b == null : left.equals(b);
    }

    private static String brief(String value) {
        return ScreenText.clip(value == null ? "" : value, 24);
    }

    private static Pick largestList(State st) {
        Pick best = null;
        long bestArea = -1L;
        for (Pick p : st.picks.values()) {
            if (!ScreenFormat.KIND_LIST.equals(p.element.kind)) continue;
            long area = p.element.bounds == null ? 0L : (long) p.element.bounds.area();
            if (area > bestArea) {
                bestArea = area;
                best = p;
            }
        }
        return best;
    }

    private static ScreenFormat.Indexed followList(PhoneContracts.Capture c, int windowId, String pkg, String fingerprint) {
        List<ScreenFormat.Indexed> all = ScreenFormat.index(c.windows);
        ScreenFormat.Indexed exact = null;
        int exactHits = 0;
        ScreenFormat.Indexed only = null;
        int count = 0;
        for (int i = 0; i < all.size(); i++) {
            ScreenFormat.Indexed ix = all.get(i);
            if (!ScreenFormat.KIND_LIST.equals(ix.kind)) continue;
            if (ix.windowId != windowId) continue;
            if (pkg != null && ix.element.packageName != null && !pkg.equals(ix.element.packageName)) continue;
            only = ix;
            count++;
            if (fingerprint != null && fingerprint.equals(ix.fingerprint)) {
                exact = ix;
                exactHits++;
            }
        }
        if (exactHits == 1) return exact;
        return count == 1 ? only : null;
    }

    private static Resolved resolveTarget(State st, Pick pick, TreeCapture.Result now) {
        List<ScreenFormat.Indexed> all = ScreenFormat.index(now.capture.windows);
        // R3-N06：只在目标原来那个包的窗口里找；别 App 里同位置同标签的控件不算它。
        String pkg = pick.element == null ? null : pick.element.packageName;
        List<ScreenFormat.Indexed> candidates = all;
        if (pkg != null) {
            candidates = new ArrayList<ScreenFormat.Indexed>();
            for (int i = 0; i < all.size(); i++) {
                ScreenFormat.Indexed ix = all.get(i);
                if (ix.element == null || ix.element.packageName == null) continue;
                if (!pkg.equals(ix.element.packageName)) continue;
                candidates.add(ix);
            }
        }
        DispatchTargetMatch.Result r = DispatchTargetMatch.resolve(pick.identity, pick.fingerprint,
                pick.bounds, pick.matchCount, st.captureComplete, now.targetComplete, candidates);
        if (r.kind == DispatchTargetMatch.FOUND && r.target != null) return new Resolved(r.target, null);
        String why = DispatchTargetMatch.refusal(r, pick.element.label);
        return new Resolved(null, why != null ? why : "目标已不在当前屏幕，没有执行；看新屏幕再选。");
    }

    // ------------------------------------------------------------------ 结果构造

    private static PhoneContracts.ActionResult refuse(String message) {
        PhoneContracts.ActionResult r = new PhoneContracts.ActionResult();
        r.ok = false;
        r.message = message;
        return r;
    }

    /** 拒绝并附一张新读屏：模型可以直接按新屏幕重新选。 */
    private PhoneContracts.ActionResult refuseFresh(String message) {
        PhoneContracts.ActionResult r = refuse(message);
        r.screen = snapshot(false, false);
        return r;
    }

    private PhoneContracts.ActionResult stale(String message) {
        PhoneContracts.ActionResult r = refuse(message);
        r.screen = snapshot(false, false);
        return r;
    }

    private volatile long lastUiChange;

    /** Accessibility callbacks just tick the clock. Never block the service thread. */
    public void onUiChange() { lastUiChange = SystemClock.uptimeMillis(); }

    private void awaitUiQuiet() {
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) return;
        long start = SystemClock.uptimeMillis();
        while (!Thread.currentThread().isInterrupted()) {
            long now = SystemClock.uptimeMillis();
            // Allow the first transition to start. Animated pages must not stall a task.
            long ready = Math.min(start + 850L, Math.max(start + 200L, lastUiChange + 135L));
            if (ready <= now) return;
            try { Thread.sleep(ready - now); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
        }
    }

    private PhoneContracts.ActionResult duplicate(boolean scroll) {
        return refuseFresh("当前界面未变化，已拦截重复"+(scroll?"滚动":"点击")+"。请核对当前页或交给用户，不要重试。");
    }

    private PhoneContracts.ActionResult observe(PhoneContracts.Action a,long previous,int action,
                                                  boolean scroll,boolean accepted,String submitted) {
        a.stats.accepted=accepted;
        if (accepted && receipts!=null && a.confirmedLocaleLabel==null)
            receipts.accepted(a.owner,scroll?"scroll":a.longPress?"long":"tap",1,0,0);
        boolean needsDigits=numericGrant!=null && last!=null && last.snapshot.numericDisplay!=null;
        PhoneContracts.ActionResult r=after(submitted,accepted);
        boolean missingDigits = (needsDigits || numericGrant!=null) && (r.screen == null || r.screen.numericDisplay == null);
        if(accepted && ActionFeedback.needsRecheck(r.screen,previous,missingDigits) && live(a)){
            // Give a slow transition one more read. Never re-dispatch the write.
            try{Thread.sleep(missingDigits ? 380 : 185);}catch(InterruptedException interrupted){Thread.currentThread().interrupt();}
            if(!Thread.currentThread().isInterrupted() && live(a)){
                r.screen=tryPostActionScreen();
                r.message=submitted;
            }
        }
        boolean readable=ActionFeedback.readable(r.screen);
        if ((needsDigits || numericGrant!=null) && (r.screen==null || r.screen.numericDisplay==null)) readable=false;
        boolean unchanged=readable && previous!=0 && previous==ActionFeedback.surface(r.screen);
        if(!accepted||!readable||unchanged){
            feedback.hold(a.owner,previous,action);
            r.ok=false;
            r.message=(!readable?"动作已发出，未能读取新界面":!accepted?"系统没有确认"+(scroll?"滚动":"点击")+"结果":
                    scroll?"滚动后可见内容未变化，可能已到边界":"点击后界面未变化，无法确认是否生效")
                    +"。请核对当前界面，不要重复执行。";
        } else if (scroll && previous!=0 && live(a) && r.screen.captureComplete &&
                !r.screen.keyboardShown && ActionFeedback.surface(r.screen)!=0) {
            r.screen.scrollObserved=true;
        }
        return r;
    }

    // The compact floating control may dock exactly over a readout after a tap.
    // Use the same brief overlay suppression as an explicit screen observation.
    private PhoneContracts.ScreenSnapshot postActionScreen() {
        if (numericGrant==null || gate==null) return snapshot(false,false);
        try {
            gate.hideForCapture(true);
            return snapshot(false,false);
        } finally {
            gate.hideForCapture(false);
        }
    }

    // Both reads must fail closed so a capture failure cannot bypass feedback.hold().
    private PhoneContracts.ScreenSnapshot tryPostActionScreen() {
        try {
            return postActionScreen();
        } catch (Throwable t) {
            return null;
        }
    }

    private PhoneContracts.ActionResult after(String message, boolean ok) {
        awaitUiQuiet();
        PhoneContracts.ActionResult r = refuse(message);
        r.ok = ok;
        PhoneContracts.ScreenSnapshot fresh = tryPostActionScreen();
        r.screen = fresh;
        if (fresh == null || fresh.hidden || fresh.unreadable) {
            r.message = message + AFTER_UNREADABLE;
        }
        return r;
    }

    // ================================================================== 状态

    private static final class State {
        final PhoneContracts.ScreenSnapshot snapshot;
        final PhoneContracts.Box screen;
        final Map<Integer, Pick> picks;
        final boolean captureComplete;
        final Set<String> keys;
        final int imageWidth;
        final int imageHeight;
        final int topWindowId;
        final VisionWindow visual;

        State(PhoneContracts.ScreenSnapshot snapshot, PhoneContracts.Box screen, Map<Integer, Pick> picks,
              boolean captureComplete, Set<String> keys, int imageWidth, int imageHeight, int topWindowId, VisionWindow visual) {
            this.snapshot = snapshot;
            this.screen = screen;
            this.picks = picks;
            this.captureComplete = captureComplete;
            this.keys = keys;
            this.imageWidth = imageWidth;
            this.imageHeight = imageHeight;
            this.topWindowId = topWindowId;
            this.visual = visual;
        }
    }

    /** 上一屏的一个编号：模型看到的那一行 + 复核用的指纹与身份。 */
    private static final class Pick {
        final PhoneContracts.Element element;
        final String fingerprint;
        final DispatchTargetMatch.Identity identity;
        final PhoneContracts.Box bounds;
        final int matchCount;
        final ScreenFormat.Indexed indexed;

        Pick(PhoneContracts.Element element, String fingerprint, DispatchTargetMatch.Identity identity,
             PhoneContracts.Box bounds, int matchCount, ScreenFormat.Indexed indexed) {
            this.element = element;
            this.fingerprint = fingerprint;
            this.identity = identity;
            this.bounds = bounds;
            this.matchCount = matchCount;
            this.indexed = indexed;
        }
    }

    private static final class Resolved {
        final ScreenFormat.Indexed hit;
        final String refusal;

        Resolved(ScreenFormat.Indexed hit, String refusal) {
            this.hit = hit;
            this.refusal = refusal;
        }
    }

    private static final class SubmitResult {
        final String message;
        final boolean ok;

        SubmitResult(String message, boolean ok) {
            this.message = message;
            this.ok = ok;
        }
    }
}
