package app.modelhub.phone.a11y;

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
    private final String ownPackage;
    private final Actuator actuator;
    private final ActionFeedback feedback = new ActionFeedback();
    private static final String HALTED = "任务已暂停、停止或失去无障碍权限，未发出下一步。";
    private boolean live(PhoneContracts.Action a) {
        return !closed && a.live != null && a.live.allowed();
    }

    private static final String VIVO_CALCULATOR = "com.android.bbkcalculator";
    private volatile PhoneContracts.Action.Live numericGrant;

    @Override public synchronized boolean enableNumericDisplay(String pkg, PhoneContracts.Action.Live valid) {
        if (Build.VERSION.SDK_INT < 30 || !VIVO_CALCULATOR.equals(pkg) || closed || !valid.allowed()) return false;
        try {
            android.content.pm.ApplicationInfo app = service.getPackageManager().getApplicationInfo(pkg, 0);
            if ((app.flags & android.content.pm.ApplicationInfo.FLAG_SYSTEM) == 0) return false;
        } catch (Exception unavailable) { return false; }
        numericGrant = valid;
        return true;
    }

    private static void findDisplay(PhoneContracts.UiNode n, PhoneContracts.Box[] boxes) {
        if (n == null || n.password) return;
        if ((VIVO_CALCULATOR+":id/formula").equals(n.viewId)) boxes[0]=n.bounds;
        if ((VIVO_CALCULATOR+":id/result").equals(n.viewId)) boxes[1]=n.bounds;
        for (PhoneContracts.UiNode child : n.children) findDisplay(child, boxes);
    }

    private void readDisplay(TreeCapture.Result cap, PhoneContracts.ScreenSnapshot s) {
        PhoneContracts.Action.Live grant = numericGrant;
        if (grant == null) return;
        if (!VIVO_CALCULATOR.equals(s.packageName) || !grant.allowed() || closed || screenOff()) {
            numericGrant = null;
            return;
        }
        VisionWindow window=VisionWindow.from(cap.capture, cap.covered, cap.targetComplete);
        if (window == null) return;
        PhoneContracts.Box[] boxes = new PhoneContracts.Box[2];
        findDisplay(cap.capture.windows.get(0).root,boxes);
        for (PhoneContracts.Box b : boxes) {
            if (b==null || b.isEmpty() || b.intersect(window.window).area()!=b.area()
                    || b.intersect(window.screen).area()!=b.area() || b.height()>window.screen.height()/4) return;
            for (PhoneContracts.Box cover : cap.covered) if (!cover.intersect(b).isEmpty()) return;
        }
        if (boxes[0].bottom > boxes[1].top) return;
        String reading = ScreenShooter.digits(service,window,boxes[0],boxes[1]);
        if (reading == null || !stillVisible(window) || grant!=numericGrant || !grant.allowed()) return;
        s.numericDisplay=reading;
        s.text="本机视觉读数 "+reading+"（空括号表示空白）"+(char)10+s.text;
    }

    private volatile State last;
    private volatile boolean closed;

    public PhoneA11yDriver(AccessibilityService service, PhoneContracts.UserGate gate, String ownPackage) {
        this.service = service;
        this.gate = gate;
        this.ownPackage = ownPackage;
        this.actuator = new Actuator(service, gate);
    }

    /** 服务断开时调用：停掉手势线程（D-20），不再对外宣称可用。 */
    public void close() {
        closed = true;
        numericGrant = null;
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
        PhoneContracts.Box screen = screenBounds();
        TreeCapture.Result cap = TreeCapture.capture(service, screen, ownPackage, CAPTURE_MS);
        try {
            return publish(cap, detail, image);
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
        }
    }

    @Override
    public synchronized PhoneContracts.CollectResult collect(String screenId, int listId, int maxPages, String until) {
        PhoneContracts.CollectResult out = new PhoneContracts.CollectResult();
        out.items = new ArrayList<String>();
        State st = last;
        if (st == null || screenId == null || !screenId.equals(st.snapshot.id)) {
            out.ok = false;
            out.message = "屏幕编号 " + screenId + " 已过期，请先看新屏幕再整理。";
            out.screen = snapshot(false, false);
            return out;
        }
        Pick pick = st.picks.get(Integer.valueOf(listId));
        if (pick == null || !ScreenFormat.KIND_LIST.equals(pick.element.kind)) {
            out.ok = false;
            out.message = "这个编号不是列表；collect 需要列表编号（屏幕文本里标「列表」的那种）。";
            out.screen = snapshot(false, false);
            return out;
        }

        int pages = maxPages < 1 ? 1 : maxPages;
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
            TreeCapture.Result cap = TreeCapture.capture(service, screenBounds(), ownPackage, OBSERVE_MS);
            String stopNow = null;
            boolean completeNow = false;
            ScreenFormat.Indexed hit = null;
            try {
                PhoneContracts.Capture c = cap.capture;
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
                        if (stopNow == null) {
                            AccessibilityNodeInfo node = cap.nativeAt(hit.ref);
                            String dir = hit.element.horizontal ? "right" : "down";
                            Actuator.Outcome o = actuator.scroll(node, hit.element.scroll,
                                    hit.element.horizontal, hit.bounds, c.screen, dir);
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

        if (discard != null) {
            // R4c-N04：逐页复核没过 → 整轮丢弃（与 core 的 checkCollectTail 同口径）：
            // 已经抽出来的 items 一条都不给模型，也不报页数。
            out.ok = false;
            out.items = new ArrayList<String>();
            out.pages = 0;
            out.complete = false;
            out.stopReason = discard;
            out.message = discard;
            out.screen = snapshot(false, false);
            return out;
        }

        out.ok = true;
        out.items = items.items;
        out.pages = read;
        out.complete = complete;
        out.stopReason = stop;
        out.message = "已读 " + read + " 页，共 " + items.items.size() + " 条" + (stop == null ? "" : "；" + stop) + "。";
        out.screen = snapshot(false, false);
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

    private PhoneContracts.ScreenSnapshot publish(TreeCapture.Result cap, boolean detail, boolean image) {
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
        s.screenWidth = screen.width();
        s.screenHeight = screen.height();
        s.elements = f.elements;
        s.takenAt = SystemClock.elapsedRealtime();

        if (!image && numericGrant!=null) readDisplay(cap, s);
        int imageWidth = 0;
        int imageHeight = 0;
        VisionWindow visual = image && !screenOff() && !ownPackage.equals(pkg)
                ? VisionWindow.from(c, cap.covered, cap.targetComplete) : null;
        if (visual != null && previous != null && previous.topWindowId == visual.id
                && pkg.equals(previous.snapshot.packageName) && previous.keys.equals(f.keys)
                && sameTargets(previous.snapshot.elements, s.elements)
                && previous.screen.width() == screen.width() && previous.screen.height() == screen.height()) {
            List<ScreenShooter.Mark> marks = new ArrayList<ScreenShooter.Mark>();
            for (int i = 0; i < f.elements.size(); i++) {
                PhoneContracts.Element e = f.elements.get(i);
                if (e == null || e.bounds == null || e.bounds.isEmpty()) continue;
                marks.add(new ScreenShooter.Mark(e.bounds, e.id, e.kind));
            }
            ScreenShooter.Shot shot = ScreenShooter.take(service, visual, marks, SHOT_MS);
            if (shot.secure) {
                s.secure = true;
                s.text = s.text + "\n提示：这个窗口禁止截屏，只有文字，没有截图；不能使用 tap_xy。";
            } else if (shot.data != null && shot.data.length > 0 && stillVisible(visual)) {
                s.image = shot.data;
                s.imageMime = shot.mime;
                int[] size = imageSize(shot.data);
                imageWidth = size[0];
                imageHeight = size[1];
                if (shot.error != null) s.text = s.text + "\n提示：" + shot.error;
            } else if (shot.error != null) {
                s.text = s.text + "\n提示：" + shot.error;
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
                c.windows.isEmpty() ? -1 : c.windows.get(0).id, s.image == null ? null : visual);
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
                    VisionWindow.from(current.capture, current.covered, current.targetComplete));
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
        PhoneContracts.Capture c = now.capture;
        if (a.expectedApp != null && (!a.expectedApp.equals(c.packageName) || c.ownAppInFront
                || now.hiddenTitle != null || now.unreadableTitle != null || c.windows.isEmpty())) return false;
        if (a.expectedTitle == null && a.expectedPrompt == null && a.expectedValue == null) return true;
        if (c.windows.isEmpty() || c.windows.get(0).root == null) return false;
        int[] counts = new int[3];
        countExpected(c.windows.get(0).root, a, c.screen, counts);
        return (a.expectedTitle == null || counts[0] == 1)
                && (a.expectedPrompt == null || counts[1] == 1)
                && (a.expectedValue == null || counts[2] == 1);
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
            if (!stillExpected(a, now)) return refuseFresh("应用、对话、题目或草稿已变化，已停止。");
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
            Actuator.Outcome out = actuator.click(node, resolved.hit.bounds, now.capture.screen, a.longPress);
            if (!out.accepted && !out.attempted) {
                return after("这次" + verb + "没有发出。请先用 screen 读取当前屏幕后重新选择。", false);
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
            if (!stillExpected(a, now)) return refuseFresh("应用、对话、题目或草稿已变化，已停止。");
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
            if (!actuator.setText(node, text)) {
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
                Actuator.Outcome out = actuator.scroll(null, 0, horizontal, area, screen, dir);
                if(!out.attempted)return refuseFresh("可滚动范围太小，未发出滑动。请重新读屏。");
                return observe(a,surface,action,true,out.accepted,"已提交" + dirWord + "滑动屏幕。");
            }
            Resolved resolved = resolveTarget(st, pick, now);
            if (resolved.hit == null) return refuseFresh(resolved.refusal);
            AccessibilityNodeInfo node = now.nativeAt(resolved.hit.ref);
            if(node==null||!node.isEnabled()||!node.isVisibleToUser())
                return refuseFresh("滚动目标已变化或不可用，没有滑动。请核对新屏幕。");
            if(!live(a))return refuse(HALTED);
            Actuator.Outcome out = actuator.scroll(node, resolved.hit.element.scroll,
                    resolved.hit.element.horizontal, resolved.hit.bounds, c.screen, dir);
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
        } finally {
            now.recycle();
        }
        if(!live(a))return refuse(HALTED);
        if (!actuator.global(key)) return refuse("系统没有执行这个按键。");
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

        TreeCapture.Result now = capture();
        try {
            PhoneContracts.Capture c = now.capture;
            if (c.ownAppInFront || ownPackage.equals(c.packageName)) return refuse(OWN_APP);
            // R3-N05：坐标是按缓存那一屏算的，live 复核要过不碰名单，且前台还得是同一个包。
            if (PhonePolicies.deniedNow(c.packageName)) return refuse(DENIED_APP);
            if (c.packageName == null || st.snapshot.packageName == null
                    || !c.packageName.equals(st.snapshot.packageName)) {
                return refuse(SCREEN_CHANGED);
            }
            if (ProtectedPages.isProtected(c.packageName, ProtectedPages.titleTexts(topRoot(c), c.screen.height()))) {
                return refuse("此页限制坐标操作。可继续读屏，列表可尝试 scroll。需点击或输入时用 handoff 交给用户。");
            }
            VisionWindow current = VisionWindow.from(c, now.covered, now.targetComplete);
            if (screenOff() || !st.visual.samePage(current)
                    || SystemClock.elapsedRealtime() - st.snapshot.takenAt > 30000L) return stale(SCREEN_CHANGED);
            double fx = (double) c.screen.width() / (double) st.imageWidth;
            double fy = (double) c.screen.height() / (double) st.imageHeight;
            int sx = (int) Math.round(a.x * fx);
            int sy = (int) Math.round(a.y * fy);
            int sx2 = swipe ? (int) Math.round(a.x2 * fx) : sx;
            int sy2 = swipe ? (int) Math.round(a.y2 * fy) : sy;
            if (UiTree.crossesSecretField(st.visual.masks, sx, sy, sx2, sy2)
                    || UiTree.crossesSecretField(current.masks, sx, sy, sx2, sy2)) {
                return refuse("截图手势经过遮罩、系统或敏感区域，请交给用户。");
            }
            if(!live(a))return refuse(HALTED);
            boolean ok = swipe
                    ? actuator.swipe(sx, sy, sx2, sy2, a.durationMs)
                    : actuator.tap(sx, sy, longPress);
            String verb = swipe ? "滑动" : (longPress ? "长按" : "点击");
            if (!ok) {
                return after("系统未确认手势完成；可能已产生部分效果，请先读屏，不要直接重试。", false);
            }
            return after("已提交" + verb + "截图上的 (" + a.x + ", " + a.y + ")。", true);
        } finally {
            now.recycle();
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
            if (c.windows.isEmpty() || c.windows.get(0).id != st.topWindowId) {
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
                submitted = has && live(a) && node.performAction(actionId);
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
        return TreeCapture.capture(service, screenBounds(), ownPackage, CAPTURE_MS);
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
        PhoneContracts.ActionResult r=after(submitted,accepted);
        boolean missingDigits = numericGrant != null && (r.screen == null || r.screen.numericDisplay == null);
        if(accepted && (missingDigits || (previous!=0 && previous==ActionFeedback.surface(r.screen))) && live(a)){
            // Give a slow transition one more read. Never re-dispatch the write.
            try{Thread.sleep(missingDigits ? 380 : 185);}catch(InterruptedException interrupted){Thread.currentThread().interrupt();}
            if(live(a))r.screen=postActionScreen();
        }
        boolean readable=ActionFeedback.readable(r.screen);
        if (numericGrant!=null && (r.screen==null || r.screen.numericDisplay==null)) readable=false;
        boolean unchanged=readable && previous!=0 && previous==ActionFeedback.surface(r.screen);
        if(!accepted||!readable||unchanged){
            feedback.hold(a.owner,previous,action);
            r.ok=false;
            r.message=(!readable?"动作已发出，未能读取新界面":!accepted?"系统没有确认"+(scroll?"滚动":"点击")+"结果":
                    scroll?"滚动后可见内容未变化，可能已到边界":"点击后界面未变化，无法确认是否生效")
                    +"。请核对当前界面，不要重复执行。";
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

    private PhoneContracts.ActionResult after(String message, boolean ok) {
        awaitUiQuiet();
        PhoneContracts.ActionResult r = refuse(message);
        r.ok = ok;
        PhoneContracts.ScreenSnapshot fresh;
        try {
            fresh = postActionScreen();
        } catch (Throwable t) {
            fresh = null;
        }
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
