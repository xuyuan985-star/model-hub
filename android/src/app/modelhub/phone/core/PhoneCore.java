package app.modelhub.phone.core;

import app.modelhub.PhoneContracts.Action;
import app.modelhub.PhoneContracts.ActionResult;
import app.modelhub.PhoneContracts.CollectResult;
import app.modelhub.PhoneContracts.Element;
import app.modelhub.PhoneContracts.PhoneDriver;
import app.modelhub.PhoneContracts.ScreenSnapshot;
import app.modelhub.PhoneContracts.SettingsLaunch;
import app.modelhub.PhoneContracts.SystemApi;
import app.modelhub.PhoneContracts.TargetInfo;
import app.modelhub.PhoneContracts.ToolHost;
import app.modelhub.PhoneContracts.ToolOutput;
import app.modelhub.PhoneContracts.UserGate;
import app.modelhub.phone.runtime.PhonePlan;
import app.modelhub.phone.runtime.PhonePlanParser;
import app.modelhub.phone.runtime.PhoneSelector;
import app.modelhub.phone.runtime.RuntimeConditions;
import app.modelhub.phone.a11y.ProtectedPages;
import app.modelhub.phone.a11y.ScreenMask;
import app.modelhub.phone.a11y.SensitiveWords;
import app.modelhub.phone.skills.PhoneSkills;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.security.SecureRandom;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;

/**
 * 工具层总装：19 个固定工具 + 安全闸 + 任务状态机 + 操作记录 + 技能学习。
 * 实现 PhoneContracts.ToolHost，网页层只通过它说话。
 *
 * 纯 Java 8，不引 org.json（android.jar 里的 org.json 在脱离设备时是桩），
 * 也不直接碰 Android 类型（instance() 除外），所以可以离线冒烟。
 */
public final class PhoneCore implements ToolHost {

    public static final long HANDOFF_MS = 600_000L;
    public static final long CONFIRM_MS = 30_000L;
    public static final long IMAGE_AGE_MS = 30_000L;
    public static final int MAX_APPS = 150;
    public static final int MAX_COLLECT_CHARS = 16_000;
    public static final int MAX_SHELL_BYTES = 2048;
    public static final long DEFAULT_WAIT_MS = 30_000L;
    public static final long DEFAULT_EXPECT_MS = 5_000L;
    public static final long POLL_MS = 250L;
    public static final int MAX_DIAG_CHARS = 16 * 1024;

    private static final String BT = String.valueOf((char) 96);

    private static final String POLICIES_FILE = "phone-policies.json";
    private static final String OPERATOR_FILE = "phone-operator-model.json";

    private static PhoneCore instance;

    private final PhoneStore store;
    private final PhoneTasks tasks;
    private final PhoneTrace trace;
    private final PhoneSkills skills;
    private final PhoneTasks.Clock clock;
    private final String ownPackage;

    private volatile PhonePolicies policies = new PhonePolicies();
    private volatile SystemApi systemFallback;
    private final Map<String, Object> operatorModel = new LinkedHashMap<String, Object>();

    private final Map<String, Pending> pending = new LinkedHashMap<String, Pending>();
    /** R4-P0-1：确认卡表独立锁，runTool / confirm 不再靠 PhoneCore 监视器互斥。 */
    private final Object pendingLock = new Object();
    /** R4-P0-1：应用名单缓存独立锁，IPC（sys.apps()）不进监视器。 */
    private final Object appLock = new Object();
    /** R4-P0-1：无锁停止标记；runPlan 每步 / waitFor 每轮检查。 */
    private volatile boolean stopRequested;
    private volatile Thread workerThread;
    /** R4-P0-1：工具执行放自有单线程（daemon）执行器，stopTask / requestStop 不再等锁。 */
    private final ExecutorService worker = Executors.newSingleThreadExecutor(new ThreadFactory() {
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "modelhub-phone-core");
            t.setDaemon(true);
            workerThread = t;
            return t;
        }
    });
    /** SEC-07：确认号不可预测（16 字节随机），不能靠数数字猜中。 */
    private final SecureRandom confirmRandom = new SecureRandom();

    private volatile List<String[]> appCache;
    private volatile long appCacheAt;
    private long appCacheTtlMs = 30_000L;

    private volatile ScreenSnapshot lastScreen;
    private long screenOwner = -1;
    private long screenInputEpoch = -1;
    // Set at submission, never at the moment a delayed approval returns.
    // The worker serializes tool runs and pending continuations.
    private volatile long commandEpoch = -1;
    // Owned by the serialized tool worker. Includes overlay placement and dismissal.
    private long overlayWaitMs;

    private boolean staleCommand() {
        return commandEpoch != tasks.inputEpoch() || tasks.needsReplan();
    }

    private boolean sameCommand(Map<String,Object> args) {
        if (!args.containsKey("_ld_task") && !args.containsKey("_ld_input")) return true;
        Object id = args.remove("_ld_task"), epoch = args.remove("_ld_input");
        return id instanceof Number && epoch instanceof Number && tasks.isActive()
                && ((Number)id).doubleValue() == tasks.taskId()
                && ((Number)epoch).doubleValue() == commandEpoch;
    }
    private volatile String lastImageScreenId;
    private volatile long lastImageAt;
    private static final int APP_FRAMES=12, CONTENT_FRAMES=32;
    private static final List<String> IMAGE_GESTURE_FIELDS = Arrays.asList(
            "observation","action","x","y","x2","y2","target","path","duration_ms","vision_host","colour");
    // Never persisted. This grant covers one view generation, one task and one image destination.
    private static final class ContentGrant {
        long owner, token, epoch, started;
        String host;
        volatile int frames;
        int refreshes;
        boolean follow, afterTap, transitionRead;
    }
    private volatile ContentGrant contentGrant;

    // An optional observation-only grant for one external foreground window.
    // Never confers authorization to touch, type or switch applications.
    private static final class AppGrant {
        final String host, pkg;
        final int window,width,height;
        final long generation, owner, approval, started;
        final PhoneDriver driver;
        int frames;
        AppGrant(ScreenSnapshot s,String host,long owner,long approval,long start,PhoneDriver driver) {
            this.host=host; this.owner=owner; this.approval=approval; started=start; this.driver=driver;
            pkg=s.packageName; window=s.visionWindowId; generation=s.visionWindowEpoch;
            width=s.screenWidth; height=s.screenHeight;
        }
        boolean contains(ScreenSnapshot s) {
            return s!=null && s.contentToken==0 && window>=0 && s.visionWindowId==window
                    && s.visionWindowEpoch==generation && pkg.equals(s.packageName)
                    && s.screenWidth==width && s.screenHeight==height;
        }
    }
    private volatile AppGrant appGrant;

    private int acceptedWrites;
    private final List<String> taskSummaries = new ArrayList<String>();
    private List<Object> lastGoodScript;
    /** R4-N15：只存错误码 / 异常类名 / 规则名，不存屏幕原文。 */
    private volatile String lastFailure;
    private boolean draftedThisTask;

    private final PhoneSafetyGate.Source source = new PhoneSafetyGate.Source() {
        public PhonePolicies policies() { return PhoneCore.this.policies; }
        public PhoneTasks tasks() { return PhoneCore.this.tasks; }
        public String ownPackage() { return PhoneCore.this.ownPackage; }
        public String labelOf(String pkg, String appLabel) {
            if (appLabel != null && !appLabel.trim().isEmpty()) return appLabel;
            if (pkg == null || pkg.isEmpty()) return "当前应用";
            String[] entry = appEntry(pkg);
            return entry != null && entry[0] != null ? entry[0] : pkg;
        }
        /** SEC-27：把最近一屏顶部那几行文字当标题，交给 ProtectedPages 做标题级判定。 */
        public List<String> screenTitles() {
            ScreenSnapshot s = lastScreen;
            if (s == null || s.elements == null || s.elements.isEmpty()) return null;
            if (s.screenHeight <= 0) return null;
            List<String> titles = new ArrayList<String>();
            for (int i = 0; i < s.elements.size() && titles.size() < 8; i++) {
                Element e = s.elements.get(i);
                if (e == null || e.bounds == null) continue;
                if (e.label == null || e.label.trim().isEmpty()) continue;
                if (e.bounds.centerY() < s.screenHeight * 0.2) titles.add(e.label);
            }
            return titles.isEmpty() ? null : titles;
        }
    };

    public PhoneCore(PhoneStore store, PhoneTasks.Clock clock, String ownPackage) {
        this.store = store == null ? new PhoneStore.Memory() : store;
        this.clock = clock == null ? new PhoneTasks.Clock() {
            public long now() { return System.currentTimeMillis(); }
        } : clock;
        this.ownPackage = ownPackage;
        this.tasks = new PhoneTasks(this.clock);
        this.trace = new PhoneTrace(this.store);
        this.skills = new PhoneSkills(this.store);
        loadPolicies();
        loadOperator();
        // R4-N14：让 PhoneSystemActions 侧的 deniedNow() 用上当前生效的「不碰」名单。
        PhonePolicies.setActiveDeny(policies.denyPackages);
    }

    /** 设备上的单例：文件落应用沙箱，系统动作走 PhoneSystemActions。 */
    public static synchronized PhoneCore instance(android.content.Context context) {
        if (instance == null) {
            PhoneCore core = new PhoneCore(new PhoneStore.Files(context.getFilesDir()),
                    new PhoneTasks.Clock() {
                        public long now() { return android.os.SystemClock.elapsedRealtime(); }
                    },
                    context.getPackageName());
            core.systemFallback = new PhoneSystemActions(context);
            instance = core;
        }
        return instance;
    }

    /** 冒烟 / 测试用：替换系统动作实现。 */
    public void setSystemFallback(SystemApi api) { this.systemFallback = api; }

    // ================================================================== ToolHost

    public String toolsJson() { return PhoneToolCatalog.listJson(); }

    /**
     * R4-P0-1：工具执行不再持 PhoneCore 监视器——状态读写各走自己的短锁，执行体放自有单线程执行器。
     * 这样 stopTask / requestStop 永远不用等一条正在跑的工具，熄屏 / 无障碍断开也能立刻收住。
     */
    public String runTool(String name, String argsJson) {
        final String toolName = name;
        final String toolArgs = argsJson;
        final long epoch = tasks.inputEpoch();
        return submit(new Callable<String>() {
            public String call() {
                commandEpoch = epoch;
                return runToolOnWorker(toolName, toolArgs);
            }
        });
    }

    /** R4-P0-1：在 worker 上执行（worker 自身递归调用时内联，避免单线程池自锁）。 */
    private <T> T submit(Callable<T> job) {
        if (Thread.currentThread() == workerThread) {
            try {
                return job.call();
            } catch (RuntimeException e) {
                throw e;
            } catch (Exception e) {
                throw new IllegalStateException(e.getClass().getSimpleName());
            }
        }
        Future<T> future = worker.submit(job);
        try {
            return future.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted");
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof RuntimeException) throw (RuntimeException) cause;
            throw new IllegalStateException(cause == null ? "unknown" : cause.getClass().getSimpleName());
        }
    }

    private String runToolOnWorker(String name, String argsJson) {
        overlayWaitMs=0;
        long now = clock.now();
        tasks.expireIdle();
        // 独立查询没有对应的任务结束回调，不能让 begin() 创建悬浮岛。
        // 已有任务（含暂停）及停止保持期仍由正常的准入和分发逻辑处理。
        boolean idleApps = PhoneToolCatalog.APPS.equals(name) && !tasks.isActive() && !tasks.isStopped();
        PhoneTrace.Call call = trace.beginCall(PhoneTrace.toolName(name), now);
        Res res;
        try {
            if (name == null || !PhoneToolCatalog.isKnown(name)) {
                res = err("没有这个工具：" + name + "。可用工具：" + PhoneToolCatalog.namesJoined() + "。");
            } else {
                Map<String, Object> args = PhoneArgs.obj(argsJson);
                if (args == null) {
                    // R5-F5：入参解析失败一律 fail closed（与 setPolicies("不是 JSON") → ok:false 同口径）。
                    // 以前这里 null 会被悄悄换成空对象继续跑，实测 phoneRun('apps','{oops') 就按空参跑成功了：
                    // 模型以为「没传参数」，其实是参数写坏了被吞掉，而且已经动了手机。
                    // 错误码 bad_args 只让 lastFailure 记成 "error:bad_args"，不落任何入参原文（R4-N15）。
                    res = errWithCode(argsJson == null || argsJson.trim().isEmpty()
                            ? "工具 " + name + " 的入参是空的，需要形如 {\"key\":value} 的 JSON 对象；这条没有执行。请把参数写完整后重试。"
                            : "工具 " + name + " 的入参不是 JSON 对象，需要形如 {\"key\":value} 的 JSON 对象；这条没有执行。请把参数写完整后重试。",
                            "bad_args");
                } else if (!sameCommand(args) || commandEpoch != tasks.inputEpoch()) {
                    res = interruptedPlan();
                } else if (idleApps) {
                    res = toolApps(args);
                } else {
                    String blocked = admit();
                    if (blocked != null) res = stopped(blocked);
                    else {
                        if (screenOwner != tasks.lifecycle() || screenInputEpoch != commandEpoch) {
                            screenInputEpoch = commandEpoch;
                            contentGrant = null;
                            appGrant = null;
                            forgetCells(lastScreen);
                            lastScreen = null;
                            lastImageScreenId = null;
                            screenOwner = tasks.lifecycle();
                        }
                        if (!PhoneToolCatalog.TAP_XY.equals(name) && !PhoneToolCatalog.SCREEN.equals(name)) appGrant=null;
                        res = dispatch(name, args, argsJson);
                    }
                }
            }
        } catch (Throwable t) {
            String msg = "手机操作出错：" + t.getClass().getSimpleName()
                    + (t.getMessage() == null ? "" : "：" + t.getMessage());
            // R4-N15：只记异常类名，不把屏幕原文写进诊断。
            lastFailure = "exception:" + t.getClass().getSimpleName();
            // R4-P3-12：静默收口也要留痕。
            warn("runTool", t);
            res = err(msg);
        } finally {
            if (!idleApps) tasks.endCall();
        }
        long end = clock.now();
        res.out.overlayWaitMs=overlayWaitMs;
        String json = toolJson(res.out);
        trace.endCall(call, end, res.outcome, json.length(),
                res.out.snapshot != null && res.out.snapshot.image != null, 0L);
        if (idleApps) trace.endTask(end, res.out.ok);
        // The driver and core keep the observation for hit testing, never the JPEG.
        discardImage(res.out.snapshot);
        // Keep only the masked, short-lived comparison grid for one possible
        // coordinate action. A discarded/filtered picture is never actionable.
        if (res.out.snapshot!=null && !res.out.snapshot.appVision && res.out.snapshot.contentToken==0
                && (res.out.snapshot != lastScreen || lastImageScreenId == null || !res.out.ok))
            forgetCells(res.out.snapshot);
        if ("error".equals(res.outcome) || "denied".equals(res.outcome)) {
            // R4-N15：最近一次失败只留 outcome + 规则名 / 错误码，不留 res.out.error / text 原文。
            lastFailure = res.outcome + (res.code == null ? "" : ":" + res.code);
        }
        return json;
    }

    // The overlay can stop the task before the asynchronous tool callback.
    // Preserve only numeric contact evidence for that command, not the Action,
    // the view, the coordinates or the image.
    private static final class ContactEvidence {
        final long owner, ticket;
        final app.modelhub.PhoneContracts.GestureStats stats;
        ContactEvidence(long owner,long ticket,Action action) {
            this.owner=owner;
            this.ticket=ticket;
            this.stats=action.stats;
        }
    }
    private volatile ContactEvidence recentContact;

    public synchronized String taskState() {
        tasks.expireIdle();
        Map<String,Object> state=tasks.stateMap();
        ContactEvidence gesture=recentContact;
        if (gesture!=null && gesture.owner==tasks.taskId() && (gesture.stats.contactAttempted || gesture.stats.accepted)) {
            Map<String,Object> receipt=new LinkedHashMap<String,Object>();
            receipt.put("owner",gesture.owner);
            receipt.put("ticket",gesture.ticket);
            receipt.put("contactAttempted",gesture.stats.contactAttempted);
            receipt.put("accepted",gesture.stats.accepted);
            receipt.put("released",gesture.stats.upAccepted);
            receipt.put("controlMoves",gesture.stats.controlMoves);
            if (gesture.stats.contactMs>=0) receipt.put("contactMs",gesture.stats.contactMs);
            state.put("contact",receipt);
        }
        return PhoneJson.write(state);
    }

    /** 任务状态机访问器（a11y 侧改用这个，不再反射读私有字段）。 */
    public PhoneTasks tasks() { return tasks; }

    /**
     * R4-P0-1：无锁停止入口。只置 volatile 标记 + 让任务状态机前进（lifecycle 前进会让在等的确认卡全部作废），
     * 不碰 PhoneCore 监视器、不清 pending 表、不等 worker。
     */
    public void requestStop(String reason) {
        String why = reason == null || reason.trim().isEmpty() ? "user" : reason.trim();
        stopRequested = true;
        forgetCells(lastScreen);
        long now = clock.now();
        tasks.stop(why, PhoneTasks.StopSource.USER);
        trace.endTask(now, false);
        notifyGate();
    }

    public void stopTask(String reason) {
        String why = reason == null || reason.trim().isEmpty() ? "user" : reason.trim();
        if (!"done".equals(why)) {
            requestStop(why);
            return;
        }
        // 收尾要等当前工具跑完再落草稿，所以派到 worker 上并等它做完。
        stopRequested = true;
        forgetCells(lastScreen);
        final long now = clock.now();
        if (Thread.currentThread() == workerThread) {
            finishTask(now);
            return;
        }
        Future<?> future = worker.submit(new Runnable() {
            public void run() {
                try {
                    finishTask(now);
                } catch (Throwable t) {
                    lastFailure = "exception:" + t.getClass().getSimpleName();
                    warn("finishTask", t);
                }
            }
        });
        try {
            future.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            lastFailure = "exception:" + (cause == null ? "unknown" : cause.getClass().getSimpleName());
            warn("finishTask", cause == null ? e : cause);
        }
    }

    public String confirm(String confirmId, String decision) {
        final String id = confirmId;
        final String dec = decision;
        return submit(new Callable<String>() {
            public String call() { return confirmOnWorker(id, dec); }
        });
    }

    private String confirmOnWorker(String confirmId, String decision) {
        overlayWaitMs=0;
        long now = clock.now();
        // SEC-07：先 remove 再判，confirmId 用过一次就作废，不能重放。
        Pending p;
        synchronized (pendingLock) {
            p = confirmId == null ? null : pending.remove(confirmId);
        }
        if (p == null) return confirmReply(false, "确认已过期或不存在，没有执行任何动作。", null);
        // SEC-07：确认号只对发起它的那一轮任务有效，换了任务（或任务已结束）一律作废。
        if (p.lifecycle != tasks.lifecycle()) {
            return confirmReply(false, "这条确认不属于当前任务，已作废，没有执行任何动作。", null);
        }
        commandEpoch = p.inputEpoch;
        if (commandEpoch != tasks.inputEpoch())
            return confirmReply(false, "暂停或补充要求前的确认已作废，未执行。请重新看屏。", null);
        if (now - p.createdMs > p.ttlMs) {
            return confirmReply(false, "确认等待已超时，这条手机动作没有执行。", null);
        }
        String d = decision == null ? "cancel" : decision.trim().toLowerCase(Locale.ROOT);
        if (d.equals("cancel")) {
            if (p.handoff) {
                tasks.stop("用户在交还时选择了停止", PhoneTasks.StopSource.USER);
                trace.endTask(now, false);
                notifyGate();
            }
            return confirmReply(false, PhoneTasks.CANCELLED_MESSAGE + "。", null);
        }
        if (!d.equals("once") && !d.equals("task") && !d.equals("approved")) {
            return confirmReply(false, "未知的确认方式。", null);
        }
        if (!d.equals("once") && (p.verdict == null || !p.verdict.canAllowRound() || !tasks.isConversation())) {
            return confirmReply(false, "此步只能单独确认。", null);
        }
        if (staleCommand()) return confirmReply(false, interruptedPlan().out.error, null);
        // 只在同一轮普通操作的有效确认卡上接受「本轮允许」。不修改全局策略。
        if ("task".equals(d)) {
            tasks.allowRound(p.lifecycle);
            refreshApproval();
        }
        PhoneTrace.Call call = trace.beginCall(PhoneTrace.toolName(p.tool), now);
        Res res;
        try {
            res = p.cont.go(d);
        } catch (Throwable t) {
            String msg = "手机操作出错：" + t.getClass().getSimpleName()
                    + (t.getMessage() == null ? "" : "：" + t.getMessage());
            // R4-N15：只记异常类名。
            lastFailure = "exception:" + t.getClass().getSimpleName();
            // R4-P3-12：静默收口也要留痕。
            warn("confirm", t);
            res = err(msg);
        }
        res.out.overlayWaitMs=overlayWaitMs;
        String json = toolJson(res.out);
        trace.endCall(call, clock.now(), res.outcome, json.length(),
                res.out.snapshot != null && res.out.snapshot.image != null, now - p.createdMs);
        return confirmReply(res.out.ok, res.out.ok ? null : (res.out.error == null ? res.out.text : res.out.error), res.out);
    }

    public synchronized String getPolicies() {
        Map<String, Object> map = policies.toMap();
        Map<String, Object> labels = new LinkedHashMap<String, Object>();
        List<String> pkgs = allPolicyPackages();
        for (int i = 0; i < pkgs.size(); i++) {
            String pkg = pkgs.get(i);
            String[] entry = appEntry(pkg);
            labels.put(pkg, entry != null && entry[0] != null ? entry[0] : pkg);
        }
        map.put("labels", labels);
        return PhoneJson.write(map);
    }

    public synchronized String setPolicies(String json) {
        Map<String, Object> map = PhoneJson.parseObject(json);
        if (map == null) return reply(false, "策略不是 JSON 对象。");
        boolean busy = tasks.isActive();
        // SEC-05：任务进行中所有策略字段冻结；「不碰」名单不许清空。统一走 updateProblem 的可读文案。
        String problem = PhonePolicies.updateProblem(map, policies, busy);
        if (problem != null) return reply(false, problem);
        PhonePolicies next = PhonePolicies.update(map, policies, busy);
        if (next == null) return reply(false, "策略没有改动。");
        // R4-N02：放宽类改动（确认方式往上升 / 硬规则开关被打开）需要原生手势凭据，
        // 免得模型或网页一句话就把闸门抬高。默认不设 requireUnlockCredential，行为不变。
        String loosen = unlockProblem(map, next, policies);
        if (loosen != null) return reply(false, loosen);
        policies = next;
        // R4-N14：同步给 PhoneSystemActions 侧的 deniedNow()。
        PhonePolicies.setActiveDeny(next.denyPackages);
        persistPolicies();
        return reply(true, null);
    }

    public synchronized String setOperatorModel(String json) {
        Map<String, Object> map = PhoneJson.parseObject(json);
        if (map == null) return reply(false, "模型设置不是 JSON 对象。");
        String provider = str(map.get("provider"));
        String model = str(map.get("model"));
        if (provider == null || model == null) return reply(false, "需要 provider 和 model。");
        operatorModel.clear();
        operatorModel.put("provider", provider);
        operatorModel.put("model", model);
        store.write(OPERATOR_FILE, PhoneJson.write(operatorModel));
        return reply(true, null);
    }

    public synchronized String skillsJson() { return skills.json(clock.now()); }

    public synchronized String acceptSkill(String draftId, String editedJson) {
        Map<String, Object> edited = PhoneJson.parseObject(editedJson);
        return skills.accept(draftId, edited, clock.now());
    }

    public synchronized String discardSkill(String draftId) { return skills.discard(draftId); }

    public synchronized String importSkill(String markdown) { return skills.importMarkdown(markdown, clock.now()); }

    public synchronized String deleteSkill(String name) { return skills.delete(name); }

    public synchronized String traceJson() { return trace.json(); }

    public synchronized String diagnostics(String section, boolean refresh) {
        String sec = section == null || section.trim().isEmpty() ? "summary" : section.trim();
        if (!PhoneToolCatalog.DIAGNOSTICS_SECTIONS.contains(sec)) {
            return diagReply(false, null, "section 只能是 " + PhoneToolCatalog.DIAGNOSTICS_SECTIONS + "。");
        }
        // R4-P2-9：refresh=true 时先把应用名单缓存清掉重拉，诊断里的应用数才是现在的。
        if (refresh) refreshApps();
        String text = diagnosticsText(sec);
        if (text.length() > MAX_DIAG_CHARS) text = text.substring(0, MAX_DIAG_CHARS) + "\n…（已截断）";
        return diagReply(true, text, null);
    }

    /** R4-P0-1 / P2-9：不再持 PhoneCore 监视器做 IPC，只用 appLock 清缓存。 */
    public void refreshApps() {
        synchronized (appLock) {
            appCache = null;
            appCacheAt = 0L;
        }
        SystemApi sys = system();
        if (sys != null) {
            try { cachedApps(sys); } catch (Throwable t) { warn("refreshApps", t); }
        }
    }

    // ================================================================== 准入

    private String admit() {
        String blocked = tasks.begin();
        if (blocked != null) return blocked;
        // R4-P0-1：新的一轮开始才清停止标记；停止保持期内 begin() 本身就会拦。
        stopRequested = false;
        if (tasks.isInterrupted()) return PhoneTasks.ENV_STOPPED_MESSAGE + "。";
        if (!trace.hasTask()) trace.beginTask(tasks.taskId(), clock.now());
        return null;
    }

    private PhoneDriver driver() { return PhoneRegistry.driver; }

    private SystemApi system() {
        SystemApi sys = PhoneRegistry.system;
        return sys != null ? sys : systemFallback;
    }

    private UserGate gate() { return PhoneRegistry.gate; }

    private String requireDriver() {
        PhoneDriver d = driver();
        if (d == null || !d.available()) {
            return "无障碍服务没有开启，手机操控不可用。请让用户在 系统设置 → 无障碍 里打开灵搭的服务后重试。";
        }
        try {
            if (d.screenOff()) {
                tasks.stop("熄屏", PhoneTasks.StopSource.SCREEN_OFF);
                notifyGate();
                return PhoneTasks.ENV_STOPPED_MESSAGE + "。";
            }
        } catch (Throwable t) { warn("requireDriver", t); }
        return null;
    }

    private String requireSystem() {
        if (system() == null) return "系统动作不可用（SystemApi 尚未接入）。";
        return null;
    }

    // ================================================================== 分发

    private Res dispatch(String name, Map<String, Object> a, String argsJson) {
        if (PhoneToolCatalog.isScreenTool(name)) {
            String missing = requireDriver();
            if (missing != null) return stopped(missing);
        }
        if (staleCommand()) return interruptedPlan();
        if (name.equals(PhoneToolCatalog.APPS)) return toolApps(a);
        if (name.equals(PhoneToolCatalog.OPEN)) return toolOpen(a);
        if (name.equals(PhoneToolCatalog.INTENT)) return toolIntent(a, PhoneJson.write(a));
        if (name.equals(PhoneToolCatalog.CALENDAR_LIST)) return toolCalendar(a);
        if (name.equals(PhoneToolCatalog.NOTIFY)) return toolNotify(a);
        if (name.equals(PhoneToolCatalog.CLIPBOARD)) return toolClipboard(a);
        if (name.equals(PhoneToolCatalog.SCREEN)) return toolScreen(a);
        if (name.equals(PhoneToolCatalog.COLLECT)) return toolCollect(a);
        if (name.equals(PhoneToolCatalog.TAP)) return toolTap(a);
        if (name.equals(PhoneToolCatalog.TYPE)) return toolType(a);
        if (name.equals(PhoneToolCatalog.SCROLL)) return toolScroll(a);
        if (name.equals(PhoneToolCatalog.KEY)) return toolKey(a);
        if (name.equals(PhoneToolCatalog.TAP_XY)) return toolTapXY(a);
        if (name.equals(PhoneToolCatalog.HANDOFF)) return toolHandoff(a);
        if (name.equals(PhoneToolCatalog.ANDROID_SHELL)) return toolShell(a);
        if (name.equals(PhoneToolCatalog.RUN)) return toolRun(a);
        if (name.equals(PhoneToolCatalog.DIAGNOSTICS)) return toolDiagnostics(a);
        if (name.equals(PhoneToolCatalog.TASK)) return toolTask(a);
        return err("没有这个工具：" + name + "。");
    }

    // ================================================================== 系统动作类

    private Res toolApps(Map<String, Object> a) {
        String missing = requireSystem();
        if (missing != null) return err(missing);
        List<String[]> all = cachedApps(system());
        String query = PhoneArgs.str(a, "query");
        List<String[]> hits = filterApps(all, query);
        sortApps(hits);
        int total = hits.size();
        int shown = Math.min(total, MAX_APPS);
        List<Object> data = new ArrayList<Object>();
        ToolOutput o = new ToolOutput();
        o.ok = true;
        if (all.isEmpty()) {
            o.text = "没读到应用列表。";
            o.dataJson = "[]";
            return new Res(o, "success");
        }
        if (hits.isEmpty()) {
            o.text = "没有找到名称或包名含「" + query + "」的应用。";
            o.dataJson = "[]";
            return new Res(o, "success");
        }
        StringBuilder sb = new StringBuilder();
        sb.append("共 ").append(total).append(" 个应用（名称 · 包名）：\n");
        for (int i = 0; i < shown; i++) {
            String[] e = hits.get(i);
            sb.append(e[0]).append(" · ").append(e[1]).append('\n');
            List<Object> pair = new ArrayList<Object>();
            pair.add(e[0]);
            pair.add(e[1]);
            data.add(pair);
        }
        if (total > shown) sb.append("…另有 ").append(total - shown).append(" 个，用 query 缩小范围");
        o.text = sb.toString().trim();
        o.dataJson = PhoneJson.write(data);
        return new Res(o, "success");
    }

    private Res toolOpen(Map<String, Object> a) {
        String missing = requireSystem();
        if (missing != null) return err(missing);
        String app = PhoneArgs.str(a, "app");
        String url = PhoneArgs.str(a, "url");
        boolean background = PhoneArgs.bool(a, "background", false);
        if (app == null && url == null) return err("open 需要 app 或 url 之一。");
        if (app != null && url != null) return err("open 的 app 和 url 一次只能用一个。");

        SystemApi sys = system();
        String message;
        if (app != null) {
            String[] entry = resolveApp(app);
            if (entry == null || (entry.length > 2 && entry[2] != null)) return unresolvedApp(app, entry);
            PhoneSafetyGate.Verdict v = PhoneSafetyGate.checkOpen(source, entry[1], entry[0]);
            if (v.isRefuse()) return failed(v.message);
            if (staleCommand()) return interruptedPlan();
            boolean started = sys.openApp(entry[1], background);
            if (!started) return err("打不开「" + entry[0] + "」（" + entry[1] + "）。");
            message = "已打开「" + entry[0] + "」。启动回话不表示目标业务已经完成。";
            tasks.noteApp(entry[1]);
            if(PhoneArgs.bool(a,"no_screen",false)){
                ToolOutput launched=new ToolOutput();
                launched.ok=true;
                launched.text=message;
                return new Res(launched,"success");
            }
            Res opened = afterSystem(message, entry[1]);
            if (opened.out.ok && PhoneArgs.bool(a, "local_digits", false) && opened.out.snapshot != null
                    && "com.android.bbkcalculator".equals(entry[1])) return enableReadout(opened);
            return opened;
        } else {
            String problem = urlProblem(url);
            if (problem != null) return err(problem);
            if (staleCommand()) return interruptedPlan();
            boolean started = sys.openUrl(url, background);
            if (!started) return err("打不开这个链接：" + url);
            message = "已打开链接。启动回话不表示目标业务已经完成。";
        }
        return afterSystem(message);
    }

    // This approval is separate from both Full and image upload. Never forward pixels.
    private Res enableReadout(Res opened) {
        ScreenSnapshot s = opened.out.snapshot;
        final long owner = tasks.lifecycle();
        final PhoneDriver d = driver();
        final long input = tasks.inputEpoch();
        final Action.Live consent=() -> input==tasks.inputEpoch() && visionLive(owner) && d==driver();
        if (d == null || s.visionWindowId<0 || !imageAllowed(s) || !consent.allowed())
            return failed("无法核对计算器窗口，没有继续操作。");
        String decision = askOverlay("允许本轮在本机识别计算器读数？",
                "仅用于核对系统计算器的算式和结果。当前和后续读数会作为文字发给本轮模型。",
                "只在本次任务中截屏识别，不保存或上传截图。拒绝会停止计算。", false);
        if (!"once".equals(decision) || !consent.allowed())
            return failed("未授权本机核对计算器读数，已停止。");
        java.util.concurrent.atomic.AtomicBoolean valid=new java.util.concurrent.atomic.AtomicBoolean(true);
        if (!d.enableNumericDisplay(s, () -> valid.get() && consent.allowed()))
            return failed("窗口已变或当前设备无法在本机读数，未按键。");
        ScreenSnapshot verified = readScreen(false, false);
        if (!consent.allowed() || verified == null || !checkScope(s,verified)
                || verified.numericDisplay == null || !imageAllowed(verified)) {
            valid.set(false);
            return failed("无法识别计算器显示区，未按键。");
        }
        opened.out.snapshot = verified;
        return opened;
    }

    private Res toolIntent(Map<String, Object> a, String argsJson) {
        String missing = requireSystem();
        if (missing != null) return err(missing);
        String kind = PhoneArgs.enumOr(a, "kind", PhoneToolCatalog.INTENT_KINDS);
        if (kind == null) return err("intent 需要 kind：" + PhoneToolCatalog.INTENT_KINDS + "。");
        String problem = intentProblem(kind, a);
        if (problem != null) return err(problem);
        String app = PhoneArgs.str(a, "app");
        if (app != null) {
            String[] entry = resolveApp(app);
            if (entry == null || (entry.length > 2 && entry[2] != null)) return unresolvedApp(app, entry);
            PhoneSafetyGate.Verdict v = PhoneSafetyGate.checkOpen(source, entry[1], entry[0]);
            if (v.isRefuse()) return failed(v.message);
        }
        // R4-N14：navigate / share / settings 在 PhoneSystemActions 里会自行 resolvePackage 后 setPackage，
        // 不走工具层的 app 参数。这里先按会落到的目标包过一遍 checkOpen，命中「不碰」名单整条拒掉。
        String navigate = navigateProblem(kind, a);
        if (navigate != null) return failed(navigate);
        if (staleCommand()) return interruptedPlan();
        if (kind.equals("settings")) return openSettings(system(), PhoneArgs.str(a, "page"), app);
        String text = system().intent(kind, argsJson == null ? "{}" : argsJson);
        if (text == null || text.trim().isEmpty()) {
            return err("这个意图没有可用处理应用：" + kind + "。请改用界面操作或 handoff。");
        }
        return afterSystem(text);
    }

    private Res openSettings(SystemApi api, String page, String app) {
        SettingsLaunch launch = api.settings(page, app);
        if (launch == null || launch.packageName == null || launch.packageName.isEmpty()) {
            return errWithCode("无法打开可信的系统设置入口（" + page + "），未更改设置。", "settings_unavailable");
        }
        boolean fallback = !page.equals(launch.page);
        boolean privatePage = "usage_time".equals(page);
        Res result = privatePage ? verifyUsageSettings(launch.packageName)
                : afterSystem("已请求打开系统设置（" + page + "）。", launch.packageName);
        ScreenSnapshot screen = result.out.snapshot;
        if (result.out.ok && !privatePage) {
            if (screen == null || !launch.packageName.equals(screen.packageName) || screen.hidden || screen.unreadable) {
                result = errWithCode("已请求打开设置，但未能核对新页面。未更改设置，请用户核对，不要重复打开。", "settings_unverified");
            } else if (fallback) {
                result = errWithCode("目标设置页不可用，只打开了备用页面（" + launch.page + "），未更改设置。", "settings_fallback");
                result.out.snapshot = screen;
            } else {
                result.out.text = "已打开系统设置入口（" + page + "），仅打开页面，未更改设置。请依据当前界面核对。";
            }
        }
        Map<String, Object> info = new LinkedHashMap<String, Object>();
        info.put("started", true);
        info.put("requestedPage", page);
        info.put("launchedPage", launch.page);
        info.put("fallback", fallback);
        info.put("verifiedPackage", privatePage ? result.out.ok : result.out.snapshot != null);
        if (privatePage) info.put("handoff", true);
        if ("language".equals(page)) {
            String locales = api.systemLocales();
            if (locales != null && !locales.isEmpty()) {
                String first = locales.split(",", 2)[0];
                info.put("systemLanguage", first);
                info.put("systemLocales", locales);
                result.out.text += " 当前系统首选语言：" + first + "。";
            }
        }
        result.out.dataJson = PhoneJson.write(info);
        return result;
    }

    private Res verifyUsageSettings(String expected) {
        // Usage history is private. Do not obtain a snapshot, even while waiting for navigation.
        forgetCells(lastScreen);
        lastScreen = null;
        lastImageScreenId = null;
        PhoneDriver d = driver();
        long owner = tasks.lifecycle();
        long deadline = System.nanoTime() + 10_000_000_000L;
        while (d != null && System.nanoTime() < deadline) {
            try { Thread.sleep(200L); }
            catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); break; }
            if (stopRequested || tasks.lifecycle() != owner || staleCommand() || d != driver()
                    || !d.available() || d.screenOff()) break;
            if (expected.equals(d.foregroundPackage())) {
                if (stopRequested || tasks.lifecycle() != owner || staleCommand()) break;
                ToolOutput o = new ToolOutput();
                o.ok = true;
                o.text = "仅打开了使用时间管理入口，未读取使用记录，未设置任何应用限制。请交还用户选择应用和时长并确认，勿继续读屏或代为操作。";
                return new Res(o, "success");
            }
        }
        return errWithCode("已请求打开使用时间管理，未核对到目标应用。未设置限制，请交还用户，勿重复打开或读屏。", "settings_unverified");
    }

    private Res toolCalendar(Map<String, Object> a) {
        String missing = requireSystem();
        if (missing != null) return err(missing);
        String start = PhoneArgs.str(a, "start_date");
        String end = PhoneArgs.str(a, "end_date");
        long days = rangeDays(start, end);
        if (days < 1 || days > 31) {
            return err("INVALID_DATE_RANGE：提供 YYYY-MM-DD 格式的 start_date 和 end_date；结束日期不包含在内，范围为 1–31 天。");
        }
        String text = system().calendarList(start, end);
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = (text == null || text.trim().isEmpty()) ? "这段时间没有可见日程。" : text;
        return new Res(o, "success");
    }

    private Res toolNotify(Map<String, Object> a) {
        String missing = requireSystem();
        if (missing != null) return err(missing);
        String title = PhoneArgs.text(a, "title");
        String text = PhoneArgs.text(a, "text");
        if (title == null || title.trim().isEmpty() || text == null || text.trim().isEmpty()) {
            return err("notify 需要 title 和 text。");
        }
        boolean sent = system().notify(title, text);
        if (!sent) return err("通知没有发出去（系统可能禁止了 model-hub 的通知）。请在回复里直接告诉用户。");
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = "已发通知：" + title;
        return new Res(o, "success");
    }

    private Res toolClipboard(Map<String, Object> a) {
        String missing = requireSystem();
        if (missing != null) return err(missing);
        boolean hasSet = PhoneArgs.provided(a, "set") && a.get("set") instanceof String;
        boolean get = PhoneArgs.bool(a, "get", false);
        if (hasSet && get) return err("clipboard 的 set 和 get 一次只能用一个。");
        if (!hasSet && !get) return err("clipboard 需要 set（写入文字）或 get:true（读取）。");
        if (!hasSet) {
            // R4-N03：读剪贴板 = 把别的应用里的内容搬给模型，必须先过确认卡；读出来还要遮号、查机密词。
            String title = "要读取剪贴板吗";
            String body = "model-hub 想读取你剪贴板里的文字（可能是别的应用刚复制的内容）。";
            String detail = "工具：clipboard get\n读出的文字会先遮掉卡号 / 身份证 / 手机号；"
                    + "如果里面有密码、验证码一类机密内容，整段都不会读出来。";
            String decision = askOverlay(title, body, detail, false);
            if ("once".equals(decision) || "task".equals(decision)) return readClipboard();
            if ("cancel".equals(decision)) return failed(PhoneTasks.CANCELLED_MESSAGE + "。", "clipboard-get");
            Pending p = new Pending();
            p.tool = PhoneToolCatalog.CLIPBOARD;
            p.createdMs = clock.now();
            p.ttlMs = CONFIRM_MS;
            p.cont = new Cont() {
                public Res go(String d) { return readClipboard(); }
            };
            String id = register(p);
            ToolOutput o = new ToolOutput();
            o.ok = true;
            o.text = "需要你确认：" + body;
            o.confirmId = id;
            o.confirmTitle = title;
            o.confirmBody = body;
            o.confirmDetail = detail;
            tasks.log(PhoneToolCatalog.CLIPBOARD, null, "读取剪贴板", "confirm:clipboard-get");
            return new Res(o, "success");
        }
        String out = system().clipboard("set", (String) a.get("set"));
        if (out == null) return err("剪贴板操作失败。");
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = out;
        return new Res(o, "success");
    }

    /** R4-N03：读剪贴板本体——遮号 + 机密词整段丢弃。 */
    private Res readClipboard() {
        String out = system().clipboard("get", null);
        if (out == null) return err("剪贴板操作失败。");
        if (SensitiveWords.secretHit(out, null, null) != null) {
            return failed("剪贴板里是密码 / 验证码一类的机密内容，没有读出来。请让用户自己粘贴。", "clipboard-secret");
        }
        String masked = ScreenMask.mask(out);
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = masked == null ? "" : masked;
        tasks.log(PhoneToolCatalog.CLIPBOARD, null, "读取剪贴板", "confirmed");
        return new Res(o, "success");
    }

    private Res toolShell(Map<String, Object> a) {
        String command = PhoneArgs.text(a, "command");
        if (command == null || command.trim().isEmpty()) return err("android_shell 需要 command。");
        int bytes = utf8Length(command);
        if (bytes > MAX_SHELL_BYTES) {
            return err("android_shell 的 command 最多 " + MAX_SHELL_BYTES + " 个 UTF-8 字节，现在是 " + bytes + "。");
        }
        int timeout = PhoneArgs.clamp(PhoneArgs.intOr(a, "timeout_ms", 30000), 100, 60000);
        Res denied = failed("本机未提供 Shell 执行权限，命令未执行。请交还用户操作。", "shell_not_authorized");
        Map<String, Object> data = new LinkedHashMap<String, Object>();
        data.put("started", Boolean.FALSE);
        data.put("errorCode", "shell_not_authorized");
        data.put("timeoutMs", Long.valueOf(timeout));
        data.put("commandBytes", Long.valueOf(bytes));
        denied.out.dataJson = PhoneJson.write(data);
        return denied;
    }

    private Res toolTask(Map<String, Object> a) {
        String goal = PhoneArgs.str(a, "goal");
        if (goal == null) return err("task 需要 goal。");
        // A local one-shot chat message must never become a reusable automation.
        if (PhoneArgs.bool(a, "private_task", false)) draftedThisTask = true;
        tasks.setGoal(goal);
        tasks.say("执行中", goal);
        notifyGate();
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = "已登记任务目标：" + goal + "。请继续用 screen / run / tap 等工具逐步完成，"
                + "每一步都按屏幕实际内容判断；遇到登录、验证码、支付或没把握的界面就 handoff。";
        return new Res(o, "success");
    }

    private Res toolDiagnostics(Map<String, Object> a) {
        String stray = PhoneArgs.strayKey(a, "section", "refresh");
        if (stray != null) return err("diagnostics 只接受 section 和 refresh，收到：" + stray + "。");
        String section = PhoneArgs.enumOr(a, "section", PhoneToolCatalog.DIAGNOSTICS_SECTIONS);
        if (section == null) section = "summary";
        boolean refresh = PhoneArgs.bool(a, "refresh", true);
        // R4-P2-9：refresh=true 才重拉应用名单。
        if (refresh) refreshApps();
        String text = diagnosticsText(section);
        if (text.length() > MAX_DIAG_CHARS) text = text.substring(0, MAX_DIAG_CHARS) + "\n…（已截断）";
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = text;
        Map<String, Object> data = new LinkedHashMap<String, Object>();
        data.put("code", "ok");
        data.put("section", section);
        data.put("refreshed", Boolean.valueOf(refresh));
        data.put("collectedAt", Long.valueOf(clock.now()));
        data.put("text", text);
        o.dataJson = PhoneJson.write(data);
        return new Res(o, "success");
    }

    // ================================================================== 屏幕类

    private Res toolScreen(Map<String, Object> a) {
        if (a.containsKey("end_observation")) {
            // Dispose of a single approved picture without taking a new
            // screenshot, reading a different app or starting a live session.
            String id=PhoneArgs.str(a,"end_observation");
            ScreenSnapshot prior=lastScreen;
            if (a.size()!=1 || appGrant!=null || prior==null || prior.contentToken!=0 || prior.appVision
                    || id==null || !id.equals(lastImageScreenId) || !id.equals(prior.id))
                return failed("单次看屏编号已失效，未读取新页面。");
            lastImageScreenId=null;
            forgetCells(prior);
            ToolOutput done=new ToolOutput();
            done.ok=true;
            done.text="单次看屏已结束。";
            return new Res(done,"success");
        }
        if (PhoneArgs.bool(a,"end_live",false)) {
            if (appGrant==null || a.size()!=1) return endAppVision("没有可继续的应用窗口。");
            appGrant=null;
            forgetCells(lastScreen);
            lastImageScreenId=null;
            ToolOutput done=new ToolOutput();
            done.ok=true;
            done.text="已结束当前窗口的连续看屏。请根据原任务决定是否继续。";
            return new Res(done,"success");
        }
        boolean detail = PhoneArgs.bool(a, "detail", false);
        boolean image = PhoneArgs.bool(a, "image", false);
        if (a.containsKey("continue_observation")) {
            // Never fall through to a new app, a text-only screen, or another
            // approval dialog on a refresh requested by the visual loop.
            String id = PhoneArgs.str(a, "continue_observation");
            String host = PhoneArgs.str(a, "vision_host");
            ScreenSnapshot prior = lastScreen;
            if (prior!=null && prior.localFollowOnly) return failed("本机观察不能用于请求图片。");
            if (prior!=null && prior.appVision) {
                if (!image || id==null || !id.equals(prior.id) || !id.equals(lastImageScreenId)
                        || clock.now()-lastImageAt<0 || clock.now()-lastImageAt>30000L)
                    return endAppVision("原观察已失效。");
                lastImageScreenId=null;
                return appFrame(prior,host);
            }
            if (!image || prior == null || id == null || !id.equals(prior.id) ||
                    !id.equals(lastImageScreenId) || !contentLive(prior.contentToken, host) ||
                    !imageAllowed(prior) || clock.now()-lastImageAt > 30000L)
                return failed("原观察或内容授权已失效，没有切换到其他页面。");
            lastImageScreenId = null;
            return contentFrame(prior,host);
        }
        appGrant=null;
        ScreenSnapshot s = readScreen(detail, false);
        if (s == null) return err("读屏失败：驱动没有返回屏幕。");
        String readScope = PhoneArgs.str(a,"expected_app");
        if (staleCommand()) return interruptedPlan();
        if (!image && readScope != null && !readScope.equals(s.packageName))
            return failed("前台应用已变，未返回页面。");
        if (image) {
            String host = PhoneArgs.str(a, "vision_host");
            boolean waitContent = PhoneArgs.bool(a, "wait_content", false);
            String expectedApp=PhoneArgs.str(a,"expected_app");
            if (expectedApp!=null && (!expectedApp.equals(s.packageName) || waitContent || s.contentToken!=0
                    || ownPackage.equals(expectedApp) || !PhoneArgs.bool(a,"live",false)))
                return failed("已离开请求看屏的应用，未取图。");
            if (waitContent) {
                // Never forward the interim screen (often the conversation itself).
                long waitStarted = clock.now();
                for (int i=0; i<80 && clock.now()-waitStarted < 30000L && (s == null || s.contentToken <= 0); ++i) {
                    if (!visionLive(screenOwner)) return interruptedPlan();
                    try { Thread.sleep(350); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); return interruptedPlan(); }
                    s = readScreen(detail, false);
                }
                if (s == null || s.contentToken <= 0) return failed("没有等到支持视觉操作的独立内容页。");
            }
            // Busy accessibility trees can be incomplete while a page loads.
            // Retry only a read-only preflight, never the image or an input.
            // A new package, protected view or window cannot inherit this request.
            if (!waitContent && s.contentToken==0 && s.packageName!=null &&
                    !ownPackage.equals(s.packageName) && !PhonePolicies.deniedNow(s.packageName)
                    && !PhonePolicies.isSystemPackage(s.packageName)) {
                for (int attempt=0;attempt<2 && !s.treeTimedOut && !s.captureComplete && !s.secure && !s.hidden
                        && s.visionWindowId>=0 && !s.unreadable && !s.keyboardShown;attempt++) {
                    if (!visionLive(screenOwner)) return interruptedPlan();
                    try { Thread.sleep(130L+attempt*120L); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt();return interruptedPlan(); }
                    ScreenSnapshot check=readScreen(detail,false);
                    if (check==null || !checkScope(s,check) || !visionLive(screenOwner))
                        return failed("读屏期间窗口已变化，未请求截图。");
                    s=check;
                }
            }
            // Web messages, the model and general Full grants cannot authorize screenshots.
            if (host != null && host.length() <= 253 && host.matches("[a-zA-Z0-9.-]+(:[0-9]{1,5})?")
                    && imageAllowed(s) && visionLive(screenOwner)) {
                long owner = screenOwner;
                if (s.contentToken > 0) {
                    if (!contentLive(s.contentToken, host)) {
                        contentGrant = null;
                        long epoch = tasks.approvalEpoch();
                        boolean follow=Boolean.TRUE.equals(a.get("allow_follow"));
                        boolean afterTap=follow && Boolean.TRUE.equals(a.get("after_tap"));
                        String choice = askOverlay("允许本次实时看屏和触摸？",
                                "仅当前内容窗口，本机连续检测变化。4 分钟内最多发送 32 张图到 " + host,
                                afterTap ? "允许点按、长按与连续拖动。点按后本机可直接在新画面寻找标记并按住跟随，单次最长 6 秒。丢失标记即停。离开窗口或手动触摸即失效，可随时停止。" :
                                follow ? "允许点按、长按与连续拖动。每次最多一个手势。本机可在一次拖动中按颜色跟随目标，最长 6 秒，丢失目标即停。离开窗口或手动触摸即失效，可随时停止。" :
                                "允许点按、长按与连续拖动。每次最多一个手势，操作后看新图再决定。离开窗口或手动触摸即失效，可随时停止。", false);
                        if (!"once".equals(choice) || !visionLive(owner) || epoch != tasks.approvalEpoch())
                            return failed("未授权本次内容识别和手势操作。", "cancel");
                        ContentGrant grant = new ContentGrant();
                        grant.owner = owner;
                        grant.epoch = epoch;
                        grant.token = s.contentToken;
                        grant.follow = follow;
                        grant.afterTap = afterTap;
                        grant.host = host;
                        grant.started = clock.now();
                        contentGrant = grant;
                    }
                    return contentFrame(s, host);
                }
                if (PhoneArgs.bool(a,"live",false) && s.visionWindowId>=0 && !ownPackage.equals(s.packageName)) {
                    long epoch=tasks.approvalEpoch();
                    PhoneDriver original=driver();
                    String choice=askOverlay("允许本次连续看屏？",
                            "仅当前窗口 "+s.packageName+"，90 秒内最多发送 12 张图到 "+host,
                            "用于操作前后复查。图片可能包含隐私。切换应用或窗口、锁屏后结束。触摸仍需单独确认。",false);
                    if (!"once".equals(choice) || !visionLive(owner) || epoch!=tasks.approvalEpoch()
                            || original==null || original!=driver())
                        return failed("未授权本次连续看屏。","cancel");
                    appGrant=new AppGrant(s,host,owner,epoch,clock.now(),original);
                    return appFrame(s,host);
                }
                if (expectedApp!=null) return failed("无法核实当前应用的连续看屏窗口，未取图。");
                final PhoneDriver original = driver();
                final long requestEpoch = tasks.inputEpoch();
                String choice = askOverlay("允许上传一张截图？",
                        "发送到 " + host + "\n当前应用：" + s.packageName,
                        "仅上传一张。若随后确认坐标操作，手机会在 30 秒内本地复查目标，不上传复查图。已遮挡已知敏感字段，画面仍可能含隐私。取消则只用文字。", false);
                if (!visionLive(owner) || original!=driver() || requestEpoch!=tasks.inputEpoch()) return interruptedPlan();
                if ("once".equals(choice)) {
                    // A one-shot grant has the same foreground boundary as live viewing.
                    // It never authorizes a new app while the picker or the capture is in flight.
                    ScreenSnapshot approved;
                    try {
                        if (gate()!=null) gate().hideForCapture(true);
                        approved = original.snapshotApp(s,true);
                    } finally {
                        if (gate()!=null) gate().hideForCapture(false);
                    }
                    if (approved == null) return err("无法核对当前窗口，未返回截图。");
                    if (!visionLive(owner) || original!=driver() || requestEpoch!=tasks.inputEpoch()
                            || approved.contentToken != 0 || !s.packageName.equals(approved.packageName)
                            || approved.visionWindowEpoch != s.visionWindowEpoch || approved.visionWindowId != s.visionWindowId
                            || s.screenWidth != approved.screenWidth || s.screenHeight != approved.screenHeight) {
                        discardImage(approved);
                        forgetCells(approved);
                        lastImageScreenId = null;
                        return err("屏幕已变化或任务已中断，未返回截图。");
                    }
                    if (!imageAllowed(approved)) {
                        discardImage(approved);
                        forgetCells(approved);
                        lastImageScreenId = null;
                    }
                    s = keep(approved,true);
                }
            }
            if (s.image == null) {
                s.visualIssue=s.secure || s.hidden || s.unreadable ? "protected" :
                        s.keyboardShown ? "keyboard" : s.treeTimedOut ? "timeout" : !s.captureComplete ? "partial" : "unavailable";
                s.text += "\n本次未提供截图，请只使用当前控件文字或交还用户。";
            }
        }
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = s.text == null ? "" : s.text;
        o.snapshot = s;
        return new Res(o, "success");
    }

    private boolean visionLive(long owner) {
        PhoneDriver d = driver();
        return owner == tasks.lifecycle() && tasks.isActive() && !tasks.isPaused() && !stopRequested
                && !tasks.isStopped() && !tasks.isInterrupted() && !staleCommand()
                && d != null && d.available() && !d.screenOff();
    }

    private static boolean checkScope(ScreenSnapshot a, ScreenSnapshot b) {
        return a.packageName.equals(b.packageName) && b.contentToken==0 &&
                a.screenWidth==b.screenWidth && a.screenHeight==b.screenHeight &&
                a.visionWindowEpoch==b.visionWindowEpoch && a.visionWindowId>=0 &&
                a.visionWindowId==b.visionWindowId;
    }

    private boolean imageAllowed(ScreenSnapshot s) {
        String pkg = s.packageName;
        return pkg != null && !pkg.isEmpty() && !PhonePolicies.deniedNow(pkg)
                && !PhonePolicies.isSystemPackage(pkg) && !ProtectedPages.isProtected(pkg, source.screenTitles())
                && (pkg.equals(ownPackage) ? s.contentToken > 0 && !PhonePolicies.denied(policies.denyPackages,pkg)
                        : s.contentToken == 0 && !PhoneSafetyGate.checkCollect(source, pkg, s.appLabel).isRefuse())
                && !s.hidden && !s.unreadable && !s.secure && !s.keyboardShown && s.captureComplete
                && s.screenWidth > 0 && s.screenHeight > 0;
    }

    private boolean observing(AppGrant grant) {
        if (grant==null || grant!=appGrant || grant.driver!=driver() || !visionLive(grant.owner)
                || grant.approval!=tasks.approvalEpoch() || grant.frames>=APP_FRAMES) return false;
        long elapsed=clock.now()-grant.started;
        return elapsed>=0 && elapsed<90_000L && !PhonePolicies.deniedNow(grant.pkg);
    }

    private Res endAppVision(String reason) {
        appGrant=null;
        if (lastScreen!=null && lastScreen.appVision) forgetCells(lastScreen);
        lastImageScreenId=null;
        return failed(reason+" 已结束本次连续看屏。");
    }

    private Res appFrame(ScreenSnapshot prior,String host) {
        long start=clock.now();
        AppGrant grant=appGrant;
        if (!observing(grant) || !grant.contains(prior) || !grant.host.equals(host) || !imageAllowed(prior))
            return endAppVision("应用、窗口或授权已变化。");
        ScreenSnapshot shot=null;
        try {
            if (gate()!=null) gate().hideForCapture(true);
            // A current tree is required even after an input that returned a snapshot.
            // It is never returned if the package, window or authorization changed.
            ScreenSnapshot check=grant.driver.snapshotApp(prior,false);
            if (!observing(grant) || !grant.contains(check) || !imageAllowed(check))
                return endAppVision("当前窗口不可继续观察。");
            shot=grant.driver.snapshotApp(check,true);
        } catch (Throwable ex) {
            warn("appFrame",ex);
            return endAppVision("未取得当前窗口画面。");
        } finally {
            if (gate()!=null) gate().hideForCapture(false);
        }
        if (!observing(grant) || !grant.contains(shot) || !imageAllowed(shot) || shot.id==null
                || shot.id.equals(prior.id) || shot.image==null || shot.image.length==0) {
            discardImage(shot);
            return endAppVision("未取得可核验的新画面。");
        }
        keep(shot,true);
        if (shot.image==null || !imageAllowed(shot) || !observing(grant)) {
            discardImage(shot);
            return endAppVision("画面受保护或授权已结束。");
        }
        grant.frames++;
        shot.appVision=true;
        shot.remainingFrames=APP_FRAMES-grant.frames;
        shot.frameMs=Math.max(0,clock.now()-start);
        ToolOutput out=new ToolOutput();
        out.ok=true;
        out.text="已取得同一应用窗口的新截图。";
        out.snapshot=shot;
        return new Res(out,"success");
    }

    private String contentProblem(long token, String host) {
        ContentGrant g = contentGrant;
        if (g == null) return "视觉授权已结束";
        if (g.token != token || token<=0) return "窗口标识已变化";
        if (!g.host.equals(host)) return "图片接收地址已变化";
        if (g.epoch != tasks.approvalEpoch()) return "任务审批已变化";
        if (!visionLive(g.owner)) return "当前看屏任务已中断";
        long age = clock.now() - g.started;
        if (age<0 || age>=240_000L) return "看屏授权已到期";
        if (g.frames>=CONTENT_FRAMES) return "本轮看屏已达上限";
        return null;
    }

    private boolean contentLive(long token, String host) {
        return contentProblem(token,host)==null;
    }

    private Res contentFrame(ScreenSnapshot before, String host) {
        return contentFrame(before,host,false);
    }

    private static boolean localObservation(ScreenSnapshot frame) {
        return frame!=null && frame.localFollowOnly && frame.contentToken>0 && !frame.appVision &&
                frame.visualCells!=null && frame.image==null && frame.imageWidth>0 && frame.imageHeight>0;
    }

    private Res contentFrame(ScreenSnapshot before, String host,boolean local) {
        long requestedAt = clock.now();
        if (!contentLive(before.contentToken, host) || !imageAllowed(before))
            return failed("当前内容窗口的视觉授权已结束。");
        ScreenSnapshot after = null;
        // During a transition Android can publish an incomplete tree for a frame. Retry
        // observation only, never input. No image is sent until all checks have succeeded.
        for (int attempt = 0; attempt < 3; ++attempt) {
            if (!contentLive(before.contentToken, host)) break;
            if (attempt != 0) {
                try { Thread.sleep(140L); }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
                ScreenSnapshot check = readContent(before.contentToken, false);
                if (check == null || check.contentToken != before.contentToken || !imageAllowed(check)
                        || !ownPackage.equals(check.packageName) || !contentLive(before.contentToken, host)) break;
            }
            after = readContent(before.contentToken, true,local);
            if (after == null || after.image != null || localObservation(after) || !ownPackage.equals(after.packageName)
                    || after.secure || after.keyboardShown || after.hidden || after.unreadable
                    || (after.contentToken != 0 && after.contentToken != before.contentToken)) break;
        }
        if (after == null || after.contentToken != before.contentToken || !contentLive(before.contentToken, host)
                || !ownPackage.equals(after.packageName) || after.screenWidth != before.screenWidth
                || after.screenHeight != before.screenHeight || after.id == null || after.id.equals(before.id)
                || !imageAllowed(after) || (local ? !localObservation(after) : after.image==null || after.image.length==0)) {
            discardImage(after);
            lastImageScreenId = null;
            contentGrant = null;
            String cause = after == null ? "读屏中断" : after.contentToken == 0 ? "前台内容窗口不可用"
                    : after.contentToken != before.contentToken ? "前台内容窗口已变化"
                    : !imageAllowed(after) ? "窗口保护已生效" : "未取得有效像素";
            try { android.util.Log.w("PhoneVision","content: " + cause); } catch (RuntimeException ignored) {}
            return failed(cause + "，已停止视觉操作。");
        }
        after.frameMs = Math.max(0,clock.now()-requestedAt);
        final ContentGrant grant = contentGrant;
        after.remainingFrames=CONTENT_FRAMES-(++grant.frames);
        after.followAllowed=grant.follow && after.remainingFrames>0;
        PhoneDriver sampler = driver();
        if (!local && sampler != null && grant.frames < CONTENT_FRAMES) {
            sampler.watchContent(after, () -> contentGrant == grant && sampler == driver()
                    && contentLive(grant.token,host) && !PhonePolicies.deniedNow(ownPackage));
        }
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = local ? "已在本机核对新画面。" : "已取得当前内容页截图，请基于新画面判断。";
        // No control tree or page-supplied text leaves a canvas-only interaction.
        after.text = o.text;
        after.elements = new ArrayList<Element>();
        after.poorTree = true;
        o.snapshot = after;
        return new Res(o, "success");
    }

    private static void forgetCells(ScreenSnapshot s) {
        if (s==null) return;
        int[] old=s.visualCells;
        s.visualCells=null;
        if (old!=null) Arrays.fill(old,0);
    }

    private static void compareFrames(ScreenSnapshot before,ScreenSnapshot after,Action action) {
        if (before==null || after==null || before==after) return;
        after.visualEffect=VisualComparison.effect(before.visualCells,after.visualCells);
        if (action!=null && before.imageWidth==after.imageWidth && before.imageHeight==after.imageHeight)
            after.visualRegion=VisualComparison.feedback(before.visualCells,after.visualCells,
                    before.imageWidth,before.imageHeight,action.x,action.y);
        forgetCells(before);
    }

    private static void discardImage(ScreenSnapshot s) {
        if (s == null || s.image == null) return;
        Arrays.fill(s.image, (byte) 0);
        s.image = null;
        s.imageMime = null;
    }

    private Res toolCollect(Map<String, Object> a) {
        final long generation = tasks.lifecycle(), owner = tasks.taskId(), epoch = tasks.approvalEpoch();
        final PhoneDriver reader = driver();
        final long inputEpoch = commandEpoch;
        Action.Live valid = () -> reader != null && reader == driver() && inputEpoch == tasks.inputEpoch() && generation == tasks.lifecycle()
                && owner == tasks.taskId() && !stopRequested && epoch == tasks.approvalEpoch()
                && tasks.isActive() && !tasks.isPaused() && !tasks.isStopped()
                && !tasks.isInterrupted() && !staleCommand();
        if (!valid.allowed()) return interruptedPlan();
        String screen = PhoneArgs.str(a, "screen");
        Integer list = PhoneArgs.integer(a, "list");
        if (screen == null || list == null) return err("collect 需要 screen（屏幕号）和 list（列表编号）。");
        int maxPages = PhoneArgs.clamp(PhoneArgs.intOr(a, "max_pages", 10), 1, 30);
        String until = PhoneArgs.str(a, "until");
        // R4c-N04：collect 是整屏整屏地读，只查入口屏不够（filterScreen 只清快照，不拦驱动层的 picks）。
        // 入口屏 + 这次要翻的列表 pick（驱动侧缓存的 pick，core 只能靠 target() 拿到它的包）都要过 checkCollect。
        ScreenSnapshot cur = lastScreen;
        PhoneSafetyGate.Verdict read = PhoneSafetyGate.checkCollect(source,
                cur == null ? null : cur.packageName, cur == null ? null : cur.appLabel);
        if (read.isRefuse()) {
            tasks.log(PhoneToolCatalog.COLLECT, cur == null ? null : cur.packageName, read.rule, "refused:" + read.rule);
            return failed(read.message, read.rule);
        }
        // 驱动侧缓存的 pick（core 只能靠 target() 拿到它的包）：翻页前必须过同一道闸。
        // 拿不到 pick 说明屏幕已过期或这个编号不是列表，按最严处理，不让驱动自己决定。
        TargetInfo pick = safeTarget(screen, list.intValue());
        if (pick == null) {
            tasks.log(PhoneToolCatalog.COLLECT, cur == null ? null : cur.packageName, "unknown-list", "refused:unknown-list");
            return failed("当前屏幕上找不到这个列表编号（屏幕已过期，或这个编号不是列表），按最严处理：collect 没有执行。请重新读屏后再试。", "unknown-list");
        }
        PhoneSafetyGate.Verdict pickRead = PhoneSafetyGate.checkCollect(source, pick.packageName, pick.appLabel);
        if (pickRead.isRefuse()) {
            tasks.log(PhoneToolCatalog.COLLECT, pick.packageName, pickRead.rule, "refused:" + pickRead.rule);
            return failed(pickRead.message, pickRead.rule);
        }
        CollectResult r;
        try {
            r = reader.collect(screen, list.intValue(), maxPages, until, valid);
            if (!valid.allowed()) return interruptedPlan();
        } catch (Throwable t) {
            warn("collect", t);
            return err("收集失败：" + t.getClass().getSimpleName());
        }
        if (r == null) return err("收集失败：驱动没有返回结果。");
        if (!r.ok && r.screen == null) return failed(r.message == null ? "已停止采集，本轮未回传。" : r.message);
        // R4c-N04：收尾屏复核。翻页途中切到别的应用时，items 是已经抽出来的原文，不经过 filterScreen，
        // 所以这里按收尾屏的包再过一次闸；命中就整轮丢弃，一条都不给模型。
        ScreenSnapshot tail = r.screen;
        PhoneSafetyGate.Verdict tailRead = PhoneSafetyGate.checkCollectTail(source,
                tail == null ? null : tail.packageName, tail == null ? null : tail.appLabel);
        if (tailRead.isRefuse()) {
            tasks.log(PhoneToolCatalog.COLLECT, tail == null ? null : tail.packageName, tailRead.rule, "refused:" + tailRead.rule);
            return failed("收集结束时所在界面没过安全复核，这一轮收集的内容全部丢弃：" + tailRead.message, tailRead.rule);
        }
        List<String> items = r.items == null ? new ArrayList<String>() : r.items;
        StringBuilder sb = new StringBuilder();
        sb.append("收集到 ").append(items.size()).append(" 条（读取 ").append(r.pages)
                .append(" 页，停下原因：").append(r.stopReason == null ? "结束" : r.stopReason).append("）：\n");
        int used = 0;
        int listed = 0;
        for (int i = 0; i < items.size(); i++) {
            String item = items.get(i);
            if (item == null) continue;
            if (used + item.length() > MAX_COLLECT_CHARS) break;
            used += item.length();
            listed++;
            sb.append(i + 1).append(". ").append(item).append('\n');
        }
        if (listed < items.size()) {
            sb.append("…其余 ").append(items.size() - listed).append(" 条超出长度上限，没有列出\n");
        }
        if (!r.complete) sb.append("（列表没有读完：").append(r.stopReason == null ? "未知原因" : r.stopReason).append("）\n");
        ToolOutput o = new ToolOutput();
        o.ok = r.ok;
        o.text = sb.toString().trim();
        if (!r.ok) o.error = r.message == null ? "收集失败" : r.message;
        if (!valid.allowed()) return interruptedPlan();
        if (r.screen != null) o.snapshot = keep(r.screen, false);
        if (!valid.allowed()) return interruptedPlan();
        return new Res(o, r.ok ? "success" : "error");
    }

    private static void preconditions(Action act, Map<String, Object> args) {
        act.expectedApp = PhoneArgs.str(args, "expected_app");
        act.expectedTitle = PhoneArgs.str(args, "expected_title");
        act.expectedValue = PhoneArgs.text(args, "expected_value");
        act.expectedPrompt = PhoneArgs.str(args, "expected_prompt");
    }

    private Res toolTap(Map<String, Object> a) {
        String screen = PhoneArgs.str(a, "screen");
        Integer id = PhoneArgs.integer(a, "id");
        String text = PhoneArgs.str(a, "text");
        boolean longPress = PhoneArgs.bool(a, "long", false);
        if (id == null && text == null) return err("tap 需要 id（元素编号）或 text（目标可见文字）。");
        Action act = new Action();
        act.kind = "tap";
        preconditions(act, a);
        act.screenId = screen;
        act.elementId = id == null ? -1 : id.intValue();
        act.targetText = text;
        act.longPress = longPress;
        String problem = PhoneActionTarget.bind(act, lastScreen);
        if (problem != null) return err(problem);
        TargetInfo target = safeTarget(act.screenId, act.elementId);
        if (target == null) return err("屏幕已更新，请重新读屏。");
        return write(act, longPress ? PhoneSafetyGate.WriteKind.LONG_TAP : PhoneSafetyGate.WriteKind.TAP,
                target, null, false, null, "tap");
    }

    private Res toolType(Map<String, Object> a) {
        String text = PhoneArgs.text(a, "text");
        if (text == null) return err("type 需要 text（要输入的文字）。");
        String screen = PhoneArgs.str(a, "screen");
        Integer id = PhoneArgs.integer(a, "id");
        String targetText = PhoneArgs.str(a, "target_text");
        boolean submit = PhoneArgs.bool(a, "submit", false);
        Action act = new Action();
        act.kind = "type";
        preconditions(act, a);
        act.screenId = screen;
        act.elementId = id == null ? -1 : id.intValue();
        act.targetText = targetText;
        act.text = text;
        act.submit = submit;
        String problem = PhoneActionTarget.bind(act, lastScreen);
        if (problem != null) return err(problem);
        TargetInfo target = safeTarget(act.screenId, act.elementId);
        if (target == null) return err("屏幕已更新，请重新读屏。");
        return write(act, PhoneSafetyGate.WriteKind.TYPE, target, text, submit, null, "type");
    }

    private Res toolScroll(Map<String, Object> a) {
        String direction = PhoneArgs.enumOr(a, "direction", PhoneToolCatalog.DIRECTIONS);
        if (direction == null) return err("scroll 需要 direction：" + PhoneToolCatalog.DIRECTIONS + "。");
        Integer id = PhoneArgs.integer(a, "id");
        Action act = new Action();
        act.kind = "scroll";
        preconditions(act, a);
        act.screenId = PhoneArgs.str(a, "screen");
        act.elementId = id == null ? -1 : id.intValue();
        act.targetText = PhoneArgs.str(a, "text");
        act.direction = direction;
        String problem = PhoneActionTarget.bind(act, lastScreen);
        if (problem != null) return err(problem);
        TargetInfo target = act.elementId > 0 ? safeTarget(act.screenId, act.elementId) : null;
        if (act.elementId > 0 && target == null) return err("屏幕已更新，请重新读屏。");
        return write(act, PhoneSafetyGate.WriteKind.SCROLL, target, null, false, null, "scroll");
    }

    private Res toolKey(Map<String, Object> a) {
        String key = PhoneArgs.enumOr(a, "key", PhoneToolCatalog.KEYS);
        if (key == null) return err("key 需要 key：" + PhoneToolCatalog.KEYS + "。");
        Action act = new Action();
        act.kind = "key";
        preconditions(act, a);
        act.screenId = PhoneArgs.str(a, "screen");
        act.key = key;
        return write(act, PhoneSafetyGate.WriteKind.KEY, null, null, false, null, "key");
    }

    // Coordinates in a path must be JSON integers. Never narrow a wrapped Long into a valid pixel.
    private static Integer pathNumber(Map<String, Object> args, String key) {
        Object value = args.get(key);
        if (!(value instanceof Number)) return null;
        double n = ((Number)value).doubleValue();
        return n >= 0 && n <= Integer.MAX_VALUE && n == Math.rint(n) ? Integer.valueOf((int)n) : null;
    }

    private static void controlMetrics(Map<String,Object> m, app.modelhub.PhoneContracts.GestureStats f) {
        m.put("checkMs",f.checkMs);
        m.put("inputMs",f.inputMs);
        if (f.contactMs>=0) m.put("contactMs",f.contactMs);
        m.put("controlNodes",f.controlNodes);
        m.put("controlSiblingReads",f.controlSiblingReads);
        m.put("controlChildMs",f.controlChildMs);
        m.put("controlWindowsMs",f.controlWindowsMs);
        m.put("controlRootMs",f.controlRootMs);
        m.put("controlTokenMs",f.controlTokenMs);
        m.put("controlTreeMs",f.controlTreeMs);
        m.put("controlMaskMs",f.controlMaskMs);
        m.put("controlFrames",f.controlFrames);
        m.put("controlMoves",f.controlMoves);
        m.put("contactAttempted",f.contactAttempted || f.controlMoves>0);
        if (f.controlInterruption!=null) m.put("controlInterruption",f.controlInterruption);
        m.put("controlStart",f.controlStart);
        m.put("controlSpan",f.controlSpan);
        m.put("controlMaxGap",f.controlMaxGap);
        m.put("controlChecks",f.controlChecks);
        m.put("controlGaps",f.controlGaps);
        m.put("controlDroppedChecks",f.controlDroppedChecks);
        m.put("controlMaxDecision",f.controlMaxDecision);
        m.put("controlMaxCheck",f.controlMaxCheck);
        if (f.controlPendingMs>0) m.put("controlPendingMs",f.controlPendingMs);
        m.put("controlMaxSample",f.controlMaxSample);
        m.put("controlHeldCycleMs",f.controlHeldCycleMs);
        m.put("controlReserveMs",f.controlReserveMs);
        m.put("controlReleaseMs",f.controlReleaseMs);
        if (f.controlCheckIssue!=null) m.put("controlCheckIssue",f.controlCheckIssue);
        m.put("controlFirst",f.controlFirst);
        m.put("controlLast",f.controlLast);
        m.put("controlEnd",f.controlEnd);
    }

    // A cancelled contact may already have moved the view. Do not describe
    // this as either a completed drag or a zero-input result.
    private static Res withControlReceipt(Res result,Action a,boolean complete) {
        if (a.followColour==null || a.stats.controlEnd==null) return result;
        Map<String,Object> receipt=new LinkedHashMap<>();
        boolean attempted=a.stats.contactAttempted || a.stats.controlMoves>0;
        receipt.put("dispatched",attempted);
        receipt.put("partial",!complete && attempted);
        controlMetrics(receipt,a.stats);
        result.out.dataJson=PhoneJson.write(receipt);
        return result;
    }

    private Res toolTapXY(Map<String, Object> a) {
        boolean hasPath = a.containsKey("path");
        String observation = PhoneArgs.str(a, "observation");
        Integer x = pathNumber(a, "x"), y = pathNumber(a, "y");
        if (observation == null || x == null || y == null || x.intValue() < 0 || y.intValue() < 0) {
            return err("tap_xy 需要非负整数 x 和 y。");
        }
        String gesture = PhoneArgs.str(a, "action");
        if (gesture == null) gesture = "tap";
        gesture = gesture.toLowerCase(Locale.ROOT);
        boolean follow="follow".equals(gesture);
        Integer ticket=PhoneArgs.integer(a,"_ld_move");
        a.remove("_ld_move");
        boolean immediate=Boolean.TRUE.equals(a.remove("local_follow_only"));
        if (!IMAGE_GESTURE_FIELDS.containsAll(a.keySet()) || !follow && a.containsKey("colour")
                || !("tap".equals(gesture) || "long".equals(gesture) || "swipe".equals(gesture) || follow))
            return err("手势格式无效。");
        if (follow && (hasPath || !(a.get("colour") instanceof String) ||
                !((String)a.get("colour")).matches("auto|red|orange|yellow|lime|green|mint|cyan|azure|blue|violet|magenta|pink")))
            return err("本机跟随需要可识别的目标颜色，不可指定固定路径。");
        Integer x2 = pathNumber(a, "x2"), y2 = pathNumber(a, "y2");
        boolean hasEnd = a.containsKey("x2") || a.containsKey("y2") || a.containsKey("duration_ms");
        if (a.containsKey("duration_ms") && pathNumber(a, "duration_ms") == null)
            return err("duration_ms 必须是非负整数。");
        int duration = PhoneArgs.intOr(a, "duration_ms", 400);
        if (gesture.equals("swipe")) {
            if (x2 == null || y2 == null || x2.intValue() < 0 || y2.intValue() < 0 || duration < 100 || duration > 2000) {
                return err("swipe 需要非负终点 x2/y2，duration_ms 为 100–2000。");
            }
        } else if (hasEnd) {
            return err("终点与 duration_ms 只用于 swipe。");
        }
        if (lastImageScreenId == null || !lastImageScreenId.equals(observation)
                || lastScreen == null || !observation.equals(lastScreen.id)) {
            return err("屏幕 " + observation + " 不是本任务最近一次实际返回截图的屏幕。请先读屏（image:true）再按坐标操作。");
        }
        long age = clock.now() - lastImageAt;
        if (lastScreen.localFollowOnly && (!follow || !localObservation(lastScreen) || !lastScreen.afterTap ||
                x!=lastScreen.imageWidth/2 || y!=lastScreen.imageHeight/2 || age<0 || age>350))
            return failed("本机观察仅限即时居中跟随，已过期或目标不匹配，未触摸。");
        long limit = IMAGE_AGE_MS;
        if (age < 0 || age > limit) {
            return err("这张截图已经过了 " + (age / 1000) + " 秒（上限 " + (limit / 1000)
                    + " 秒）。请重新读屏（带截图）核对后再按坐标操作。");
        }
        Action act = new Action();
        act.kind = "tapXY";
        act.screenId = observation;
        act.x = x.intValue();
        act.y = y.intValue();
        act.gesture = gesture;
        if (follow) {
            if (!lastScreen.followAllowed || lastScreen.appVision || lastScreen.contentToken<=0
                    || !ownPackage.equals(lastScreen.packageName) || contentGrant==null || !contentGrant.follow)
                return failed("此窗口没有授权本机跟随，未触摸。");
            act.followColour=(String)a.get("colour");
            if ("auto".equals(act.followColour) && !lastScreen.afterTap)
                return failed("本次未允许直接跟随，未触摸。");
            act.gesture="swipe";
            act.x2=act.x;act.y2=act.y;
        }
        if (hasPath) {
            if (!gesture.equals("swipe")) return err("path 仅用于 swipe。");
            List<Object> points = PhoneArgs.list(a, "path");
            if (points == null || points.isEmpty() || points.size() > Action.MAX_WAYPOINTS)
                return err("path 应为 1–8 个中途点。直线滑动请省略 path。");
            if (lastScreen.imageWidth<=0 || lastScreen.imageHeight<=0)
                return err("无法核对路径对应的截图尺寸，未执行。");
            act.path = new int[points.size() * 2];
            for (int i = 0; i < points.size(); i++) {
                Map<String,Object> point = PhoneJson.asObject(points.get(i));
                if (point == null || point.size() != 2) return err("每个中途点只能包含 x、y。");
                Integer px = pathNumber(point, "x"), py = pathNumber(point, "y");
                if (px == null || py == null || px>=lastScreen.imageWidth || py>=lastScreen.imageHeight)
                    return err("每个中途点的 x、y 必须是截图内的非负整数。");
                act.path[2*i] = px;
                act.path[2*i+1] = py;
            }
        }
        if (gesture.equals("swipe")) {
            act.x2 = x2.intValue();
            act.y2 = y2.intValue();
            act.durationMs = duration;
        }
        String coordinate;
        if (follow) coordinate="本机跟随拖动（"+act.followColour+"）";
        else if (gesture.equals("long")) coordinate = "长按截图位置 (" + x + ", " + y + ")";
        else if (gesture.equals("swipe")) coordinate = "从 (" + x + "," + y + ") "
                + (act.path == null ? "" : "经 " + (act.path.length/2) + " 个中途点 ")
                + "滑动到 (" + x2 + "," + y2 + ")，" + duration + " 毫秒";
        else coordinate = "点截图上的位置 (" + x + ", " + y + ")";
        String target = PhoneArgs.str(a, "target");
        if (target != null) coordinate += "，模型标注：" + PhonePolicies.quoteText(target, 48);
        lastImageScreenId = null; // Even a cancelled or timed-out click cannot reuse the photo.
        // SEC-15：坐标点击也要过完整闸。之前 target 传 null，等于把闸的信息全丢了；
        // 这里用这张截图所在屏幕的包名 / 应用名补一个 TargetInfo，拿不到就留空让闸按最严拒。
        TargetInfo coordinateTarget = new TargetInfo();
        coordinateTarget.screenId = observation;
        coordinateTarget.label = coordinate;
        ScreenSnapshot image = lastScreen;
        recentContact=ticket==null || ticket<=0 ? null : new ContactEvidence(tasks.taskId(),ticket,act);
        if (image != null && image.id != null && image.id.equals(observation)) {
            coordinateTarget.packageName = image.packageName;
            coordinateTarget.appLabel = image.appLabel;
            if (image.appVision) {
                AppGrant grant=appGrant;
                String host=PhoneArgs.str(a,"vision_host");
                if (!observing(grant) || !grant.contains(image) || !grant.host.equals(host)
                        || !imageAllowed(image) || target==null || target.trim().isEmpty()
                        || SensitiveWords.confirmHit(target,null)!=null)
                    return endAppVision("授权或目标不匹配，未派发手势。");
                act.appVision=true;
                Res sent=write(act,PhoneSafetyGate.WriteKind.TAP_XY,coordinateTarget,null,false,coordinate,"tap_xy");
                boolean changed="content-changed".equals(sent.code);
                if (!changed && (!sent.out.ok || sent.out.confirmId!=null)) return sent;
                Res feedback=appFrame(changed?image:sent.out.snapshot,host);
                if (!feedback.out.ok) return changed?failed("未派发手势。"+feedback.out.text):missingFeedback(feedback);
                feedback.out.snapshot.gestureStats=act.stats;
                compareFrames(image,feedback.out.snapshot,changed?null:act);
                if (changed) {
                    feedback.out.dataJson="{\"dispatched\":false,\"refreshed\":true}";
                    feedback.out.text="画面已变化，未派发手势。请依据新画面重新决定。";
                } else feedback.out.text="手势已派发，请依据新画面核实效果。";
                return feedback;
            }
            if (image.contentToken > 0) {
                String host = PhoneArgs.str(a, "vision_host");
                String blocked=contentProblem(image.contentToken,host);
                if (blocked!=null) return failed(blocked + "，没有派发手势。");
                if (!imageAllowed(image)) return failed("窗口保护已生效，没有派发手势。");
                if (target==null || target.trim().isEmpty()) return failed("缺少手势目标说明，没有派发手势。");
                if (SensitiveWords.confirmHit(target,null)!=null)
                    return failed("目标需要单独确认，没有派发手势。");
                coordinateTarget.contentToken = act.contentToken = image.contentToken;
                Res sent = write(act, PhoneSafetyGate.WriteKind.TAP_XY, coordinateTarget, null, false, coordinate, "tap_xy");
                if ("content-changed".equals(sent.code) && contentLive(image.contentToken,host)
                        && contentGrant.refreshes < 3) {
                    contentGrant.refreshes++;
                    // A target may move during the post-tap transition. A single
                    // pre-contact miss can take a new masked local observation.
                    // No rearming on a partial touch, timeout or lost marker.
                    long ageOfFrame=clock.now()-image.takenAt;
                    boolean transition=follow && image.afterTap && act.stats.controlEnd==null &&
                            !act.stats.contactAttempted && !contentGrant.transitionRead &&
                            ageOfFrame>=0 && ageOfFrame<2500 && contentGrant.frames+1<CONTENT_FRAMES;
                    boolean localRefresh=transition && localObservation(image);
                    Res update = contentFrame(image,host,localRefresh);
                    if (update.out.ok) {
                        if (follow && act.stats.controlEnd!=null) update.out.snapshot.gestureStats=act.stats;
                        if (transition) {
                            contentGrant.transitionRead=true;
                            update.out.snapshot.afterTap=true;
                        }
                        update.out.text = localRefresh?"画面已切换，未触摸，已在本机重新核对。":follow?"未锁定可跟随目标，未触摸。已重新取图，请按新图决定下一步。":"画面已变化，旧手势未执行。已重新取图，请按新图决定下一步。";
                        update.out.dataJson = "{\"dispatched\":false,\"refreshed\":true}";
                    }
                    return update;
                }
                if (!sent.out.ok || sent.out.confirmId != null) return withControlReceipt(sent,act,false);
                // Recheck the view as soon as a new visual sample changes after release.
                // Samples are never themselves used as an approved observation.
                PhoneDriver observer = driver();
                boolean local="tap".equals(gesture) && contentGrant!=null && contentGrant.afterTap &&
                        immediate && contentGrant.frames+1<CONTENT_FRAMES;
                int[] counts = observer == null ? null : observer.awaitContentFeedback(image,local ? 150L : "tap".equals(gesture) ? 260L : 145L);
                if (counts == null) {
                    try { Thread.sleep("tap".equals(gesture) ? 185L : 75L); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); return interruptedPlan(); }
                }
                Res feedback = contentFrame(image, host,local);
                if (!feedback.out.ok) return withControlReceipt(missingFeedback(feedback),act,true);
                if ("tap".equals(gesture) && contentGrant!=null && contentGrant.afterTap) {
                    feedback.out.snapshot.afterTap=true;
                    contentGrant.afterTap=false;
                }
                feedback.out.snapshot.gestureStats = act.stats;
                compareFrames(image,feedback.out.snapshot,act);
                if (counts != null) {
                    feedback.out.snapshot.visualSamples = counts[0];
                    feedback.out.snapshot.visualChanges = counts[1];
                }
                feedback.out.text = local ? "已派发点按，本机已核对画面，实际效果待确认。" :
                        coordinate + "。已派发，请根据新截图核实实际效果。";
                return feedback;
            }
        }
        return write(act, PhoneSafetyGate.WriteKind.TAP_XY, coordinateTarget, null, false, coordinate, "tap_xy");
    }

    private Res toolHandoff(Map<String, Object> a) {
        String reason = PhoneArgs.str(a, "reason");
        if (reason == null) return err("handoff 需要 reason：一句话告诉用户要做什么。");
        tasks.say("等你接手", reason);
        notifyGate();
        Pending p = new Pending();
        p.tool = PhoneToolCatalog.HANDOFF;
        p.createdMs = clock.now();
        p.ttlMs = HANDOFF_MS;
        p.handoff = true;
        final String why = reason;
        p.cont = new Cont() {
            public Res go(String decision) {
                ScreenSnapshot s = readScreen(false, false);
                ToolOutput o = new ToolOutput();
                o.ok = true;
                o.text = "用户点了「继续」。下面是现在的屏幕；接着做之前先确认状态。（交还原因：" + why + "）";
                o.snapshot = s;
                return new Res(o, "success");
            }
        };
        String id = register(p);
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = "已把手机交给用户：" + reason + "。等用户点「继续」或「停止」，最长 10 分钟。";
        o.confirmId = id;
        o.confirmTitle = "需要你接手";
        o.confirmBody = reason;
        o.confirmDetail = "点「允许一次」表示你已经处理完，可以继续；点「取消」表示停止本轮。";
        return new Res(o, "success");
    }

    // ================================================================== 写动作过闸

    private interface Cont { Res go(String decision); }

    private static final class Pending {
        String id;
        String tool;
        long createdMs;
        long ttlMs;
        boolean handoff;
        /** SEC-07：发起这条确认时所处的任务轮次，用来校验归属。 */
        long lifecycle, inputEpoch;
        PhoneSafetyGate.Verdict verdict;
        Cont cont;
    }

    private String register(Pending p) {
        // SEC-07：确认号用 16 字节随机数（32 位小写 hex），不可枚举、不可预测。
        byte[] raw = new byte[16];
        confirmRandom.nextBytes(raw);
        StringBuilder id = new StringBuilder(32);
        for (int i = 0; i < raw.length; i++) {
            int b = raw[i] & 0xff;
            id.append(Character.forDigit(b >> 4, 16)).append(Character.forDigit(b & 0x0f, 16));
        }
        p.id = id.toString();
        p.lifecycle = tasks.lifecycle();
        p.inputEpoch = commandEpoch;
        synchronized (pendingLock) {
            pending.put(p.id, p);
            while (pending.size() > 8) {
                String first = pending.keySet().iterator().next();
                pending.remove(first);
            }
        }
        return p.id;
    }

    /**
     * R4-P1-3：先问悬浮层确认卡，拿到明确答复就直接执行，不再回落网页 confirmId。
     * 悬浮层画不出来（截图隐藏期 / 主线程 / 不可用）时返回 null，交给网页通道。
     */
    private String askOverlay(String title, String body, String detail, boolean canAllowRound) {
        if (!PhoneRegistry.overlayReady) return null;
        UserGate g = gate();
        if (g == null) return null;
        long start=System.nanoTime();
        try {
            String decision = g.ask(title, body, detail, CONFIRM_MS, canAllowRound);
            return decision == null ? null : decision.trim().toLowerCase(Locale.ROOT);
        } catch (Throwable t) {
            warn("askOverlay", t);
            return null;
        } finally {
            overlayWaitMs+=Math.max(0L,(System.nanoTime()-start)/1_000_000L);
        }
    }

    /**
     * R4-N02：放宽类策略改动要原生手势凭据。返回 null 表示放行。
     * 只在 PhoneRegistry.requireUnlockCredential 为 true 时生效（默认关，行为不变）。
     */
    private String unlockProblem(Map<String, Object> map, PhonePolicies next, PhonePolicies base) {
        if (!PhoneRegistry.requireUnlockCredential) return null;
        if (!PhonePolicies.loosens(next, base)) return null;
        String offered = str(map.get("unlockToken"));
        String expected = PhoneRegistry.unlockToken;
        if (expected != null && !expected.isEmpty() && offered != null && expected.equals(offered)) return null;
        // 没有 token 时只认 3 秒内的真实触摸（同一 elapsedRealtime 时基）。
        long touched = PhoneRegistry.lastTouchAtMs;
        if (touched > 0L) {
            long now = 0L;
            try {
                now = android.os.SystemClock.elapsedRealtime();
            } catch (Throwable t) {
                // R4-P3-12：离线冒烟里 SystemClock 是桩，这里留痕后按「没有可信时基」处理。
                warn("elapsedRealtime", t);
                now = 0L;
            }
            if (now > 0L && now >= touched && now - touched <= 3000L) return null;
        }
        return "这一步在放宽安全策略（确认方式往上抬或打开硬规则开关），需要你在手机上的原生手势确认。"
                + "请在悬浮层点一次「允许」，或带上本次手势凭据 unlockToken 后重试；"
                + "也可以直接告诉 model-hub 不要放宽。";
    }

    /** R4-N14：navigate 会直接 setPackage 到高德 / 百度地图，先过一遍开闸。 */
    private String navigateProblem(String kind, Map<String, Object> a) {
        if (!"navigate".equals(kind)) return null;
        String map = PhoneArgs.str(a, "map");
        String[] targets;
        if (map == null) targets = new String[] { "com.autonavi.minimap", "com.baidu.BaiduMap" };
        else if (map.equals("amap")) targets = new String[] { "com.autonavi.minimap" };
        else if (map.equals("baidu")) targets = new String[] { "com.baidu.BaiduMap" };
        else targets = new String[0];
        for (int i = 0; i < targets.length; i++) {
            PhoneSafetyGate.Verdict v = PhoneSafetyGate.checkOpen(source, targets[i], null);
            if (v.isRefuse()) return v.message;
        }
        return null;
    }

    private Res write(final Action act, final PhoneSafetyGate.WriteKind kind, final TargetInfo target,
                      final String typed, final boolean submit, final String coordinate, final String tool) {
        if (staleCommand()) return interruptedPlan();
        String pkg = actPkg(act, target);
        String appLabel = actLabel(act, target);
        final long approvalEpoch=tasks.approvalEpoch();
        PhoneSafetyGate.Verdict checked =
                PhoneSafetyGate.checkWrite(source, kind, target, pkg, appLabel, typed, submit, coordinate);
        if (checked.isRefuse()) {
            tasks.log(tool, pkg, checked.rule, "refused:" + checked.rule);
            return failed(checked.message, checked.rule);
        }
        if (target != null && "sensitive:locale".equals(checked.reason)) act.confirmedLocaleLabel = target.label;
        if (act.expectedTitle != null && kind == PhoneSafetyGate.WriteKind.TAP && target != null
                && "发送".equals(target.label)) {
            if (!"com.tencent.mobileqq".equals(pkg) || !checked.needsConfirm() || checked.canAllowRound()
                    || act.expectedValue == null || act.expectedValue.isEmpty() || act.expectedValue.length() > 240)
                return failed("缺少单次发送确认，已保留草稿。");
            checked = PhoneSafetyGate.Verdict.confirm(pkg, checked.reason, true, checked.title,
                    "在 QQ 发送给 " + PhonePolicies.quoteText(act.expectedTitle, 32) + "？",
                    PhonePolicies.quoteText(act.expectedValue, 240) + "\n只发送一次。");
        }
        if (act.contentToken > 0 && kind == PhoneSafetyGate.WriteKind.TAP_XY && ownPackage.equals(pkg)) {
            if (contentGrant == null || !contentLive(act.contentToken, contentGrant.host)
                    || !"tap_xy".equals(checked.reason)) return failed("视觉授权已结束。");
            return execute(act, kind, tool, pkg, false, approvalEpoch);
        }
        final PhoneSafetyGate.Verdict v = checked;
        if (v.needsConfirm()) {
            // R4-P1-3：悬浮层可用时先问悬浮层；答复明确就直接执行，只有它画不出来才回落网页 confirmId。
            long owner = tasks.lifecycle();
            boolean canAllowRound = v.canAllowRound() && tasks.isConversation();
            String decision = askOverlay(v.title, v.body, v.detail, canAllowRound);
            if (owner != tasks.lifecycle() || stopRequested) return stopped(PhoneTasks.STOPPED_MESSAGE);
            if (!"cancel".equals(decision) && staleCommand()) return interruptedPlan();
            if ("approved".equals(decision))
                return resumeOrdinary(act, kind, tool, v, owner, approvalEpoch);
            if ("full".equals(decision)) {
                if (!canAllowRound || !tasks.allowConversation(owner)) return stopped("会话已变更，未开启 Full。");
                refreshApproval();
                decision = "once";
            }
            if (canAllowRound && "task".equals(decision)) {
                tasks.allowRound(owner);
                refreshApproval();
            }
            if ("once".equals(decision) || (canAllowRound && "task".equals(decision))) {
                tasks.log(tool, pkg, logReason(v.reason), "confirm:" + logReason(v.reason));
                return execute(act, kind, tool, v.packageName, true, approvalEpoch);
            }
            if ("cancel".equals(decision)) {
                tasks.log(tool, pkg, logReason(v.reason), "cancelled");
                return failed(PhoneTasks.CANCELLED_MESSAGE + "。", "cancel");
            }
            Pending p = new Pending();
            p.tool = tool;
            p.createdMs = clock.now();
            p.ttlMs = CONFIRM_MS;
            p.verdict = v;
            p.cont = new Cont() {
                public Res go(String d) {
                    if ("approved".equals(d)) return resumeOrdinary(act, kind, tool, v, owner, approvalEpoch);
                    return execute(act, kind, tool, v.packageName, true, approvalEpoch);
                }
            };
            String id = register(p);
            ToolOutput o = new ToolOutput();
            o.ok = true;
            o.text = "需要你确认：" + v.body;
            o.confirmId = id;
            o.confirmTitle = v.title;
            o.confirmBody = v.body;
            o.confirmDetail = v.detail;
            o.confirmRound = canAllowRound;
            tasks.log(tool, pkg, logReason(v.reason), "confirm:" + logReason(v.reason));
            return new Res(o, "success");
        }
        return execute(act, kind, tool, pkg, false, approvalEpoch);
    }

    // A picker change can dismiss a waiting ordinary step. It never counts as an
    // explicit one-time confirmation. Revocation must still reach the live driver.
    private Res resumeOrdinary(Action act, PhoneSafetyGate.WriteKind kind, String tool,
                               PhoneSafetyGate.Verdict verdict, long generation, long previousEpoch) {
        long epoch = tasks.approvalEpoch();
        if (!verdict.canAllowRound() || generation != tasks.lifecycle() || previousEpoch == epoch
                || !tasks.allowOrdinaryWrites()) return failed("当前步骤没有有效的会话授权。");
        return execute(act, kind, tool, verdict.packageName, false, epoch);
    }

    private Res execute(Action act, PhoneSafetyGate.WriteKind kind, String tool, String pkg, boolean confirmed, long approvalEpoch) {
        if (act.confirmedLocaleLabel != null && (!confirmed || !policies.unlocks.systemPages))
            return failed("更改系统语言需要单次确认，未执行。");
        if (!confirmed && approvalEpoch != tasks.approvalEpoch()) return failed("审批已变更，本步未执行。");
        if (stopRequested || staleCommand()) return interruptedPlan();
        final long owner=tasks.taskId();
        final long generation=tasks.lifecycle();
        act.owner=owner;
        final long inputEpoch=commandEpoch;
        final PhoneDriver executor=driver();
        final ContentGrant viewGrant = act.contentToken <= 0 ? null : contentGrant;
        final AppGrant observation=act.appVision ? appGrant : null;
        act.live=()->!stopRequested && inputEpoch==tasks.inputEpoch() && executor!=null && executor==driver()
                && (confirmed || approvalEpoch==tasks.approvalEpoch()) && generation==tasks.lifecycle()
                && (!act.appVision || observing(observation))
                && (act.contentToken == 0 || viewGrant != null && viewGrant == contentGrant
                        && contentLive(act.contentToken, viewGrant.host))
                && owner==tasks.taskId() && !staleCommand()
                && tasks.isActive() && !tasks.isPaused() && !tasks.isStopped() && !tasks.isInterrupted();
        ActionResult r;
        try {
            if (!act.live.allowed()) return interruptedPlan();
            r = executor.perform(act);
        } catch (Throwable t) {
            warn("perform", t);
            return errWithCode("动作执行失败：" + t.getClass().getSimpleName()
                    + (t.getMessage() == null ? "" : "：" + t.getMessage()), "perform");
        }
        if (r == null) return err("动作执行失败：驱动没有返回结果。");
        if (r.contentChanged && !r.ok && kind == PhoneSafetyGate.WriteKind.TAP_XY) {
            tasks.log(tool, pkg, "画面已变化", "not-dispatched");
            return failed("画面已变化，未执行手势，请重新读屏。", "content-changed");
        }
        ScreenSnapshot s = r.screen == null ? null : keep(r.screen, false);
        if (s != null && s.packageName != null) tasks.noteApp(s.packageName);
        String summary = actSummary(act);
        tasks.log(tool, pkg, summary, !r.ok ? "unconfirmed" : confirmed ? "confirmed" : "allowed");
        if (r.ok) {
            acceptedWrites++;
            taskSummaries.add(summary);
        }
        ToolOutput o = new ToolOutput();
        o.ok = r.ok;
        if (act.stats.accepted) {
            if ("tap".equals(act.kind)) {
                if (act.longPress) o.acceptedLongPresses=1;
                else o.acceptedTaps=1;
            } else if ("scroll".equals(act.kind)) o.acceptedScrolls=1;
        }
        StringBuilder sb = new StringBuilder();
        if (r.message != null && !r.message.trim().isEmpty()) sb.append(r.message);
        else sb.append(r.ok ? "已执行。" : "动作没有成功。");
        if (r.staleSnapshot) sb.append("（返回的屏幕可能已经过期，请重新读屏核对。）");
        o.text = sb.toString();
        o.snapshot = s;
        if (act.confirmedLocaleLabel != null && r.ok && system() != null) {
            String locales = system().systemLocales();
            if (locales != null && !locales.isEmpty()) {
                Map<String, Object> receipt = new LinkedHashMap<String, Object>();
                receipt.put("systemLanguage", locales.split(",", 2)[0]);
                receipt.put("systemLocales", locales);
                o.dataJson = PhoneJson.write(receipt);
            }
        }
        if (!r.ok) o.error = r.message == null ? "动作没有成功" : r.message;
        return new Res(o, r.ok ? "success" : "error");
    }

    /** 任务岛里只留规则名，不留从屏幕文字里命中的敏感词。 */
    private static String logReason(String reason) {
        if (reason == null) return null;
        if (reason.startsWith("sensitive:")) return "sensitive";
        return reason;
    }

    private static String actSummary(Action act) {
        if (act.kind == null) return "动作";
        if (act.kind.equals("key")) return "按系统键 " + act.key;
        if (act.kind.equals("scroll")) return "滚动 " + act.direction;
        if (act.kind.equals("type")) return "输入文字" + (act.submit ? "并提交" : "");
        if (act.kind.equals("tapXY")) return "按坐标 " + act.gesture;
        if (act.kind.equals("tap")) return act.longPress ? "长按元素" : "点元素";
        return act.kind;
    }

    private String actPkg(Action act, TargetInfo target) {
        if (target != null && target.packageName != null) return target.packageName;
        ScreenSnapshot s = lastScreen;
        if (s != null && (act.screenId == null || s.id == null || act.screenId.equals(s.id))) return s.packageName;
        return null;
    }

    private String actLabel(Action act, TargetInfo target) {
        if (target != null && target.appLabel != null) return target.appLabel;
        ScreenSnapshot s = lastScreen;
        if (s != null && (act.screenId == null || s.id == null || act.screenId.equals(s.id))) return s.appLabel;
        return null;
    }

    private TargetInfo safeTarget(String screenId, int elementId) {
        try {
            return driver().target(screenId, elementId);
        } catch (Throwable t) {
            warn("target", t);
            return null;
        }
    }

    // ================================================================== run 解释器

    private static final class RunState {
        ScreenSnapshot screen;
        ScreenSnapshot reference;
        ScreenSnapshot panel;
        final StringBuilder text = new StringBuilder();
        int executed, taps, longs, scrolls;
        void acknowledge(ToolOutput receipt) {
            taps+=receipt.acceptedTaps;
            longs+=receipt.acceptedLongPresses;
            scrolls+=receipt.acceptedScrolls;
        }
        void report(ToolOutput out) {
            out.acceptedTaps=taps;
            out.acceptedLongPresses=longs;
            out.acceptedScrolls=scrolls;
        }
        boolean background;
        String skill;
    }

    private Res toolRun(Map<String, Object> a) {
        String skillName = PhoneArgs.str(a, "skill");
        List<Object> rawSteps = PhoneJson.asArray(a.get("steps"));
        if (skillName == null && (rawSteps == null || rawSteps.isEmpty())) {
            return err("run 需要 steps（非空数组）或 skill。");
        }
        if (skillName != null && rawSteps != null && !rawSteps.isEmpty()) {
            return err("run 的 steps 和 skill 二选一。");
        }
        PhonePlan.Plan plan;
        try {
            if (skillName != null) {
                PhoneSkills.Skill skill = skills.find(skillName);
                if (skill == null) return err("没有这个技能：" + skillName + "。");
                if (PhoneSkills.STATE_SUSPENDED.equals(skill.state)) {
                    return err("技能 " + skillName + " 最近多次不灵，已自动停用。请改用 steps 手工完成。");
                }
                String scriptJson = skills.script(skillName);
                if (scriptJson == null) {
                    return err("技能 " + skillName + " 没有可回放的脚本（正文里没有 " + BT + BT + BT
                            + "json 围栏的 steps）。请按它的文档用 steps 执行。");
                }
                Map<String, Object> params = PhoneJson.asObject(a.get("params"));
                if (params != null && !params.isEmpty()) scriptJson = fillParams(scriptJson, params);
                plan = PhonePlanParser.parseScript(scriptJson, "background".equals(PhoneArgs.str(a, "screen")), skillName);
            } else {
                plan = PhonePlanParser.parse(a, null);
            }
        } catch (PhonePlanParser.PlanException e) {
            return err(e.getMessage());
        }
        RunState st = new RunState();
        st.background = plan.background;
        st.skill = skillName;
        st.screen = lastScreen;
        st.reference = lastScreen;
        if (st.screen == null || (plan.background && st.screen.id != null && !st.screen.id.startsWith("b"))) {
            ScreenSnapshot s = readScreen(false, false);
            if (s != null) { st.screen = s; st.reference = s; }
        }
        return runPlan(plan, 0, st);
    }

    // Reads can refresh the controls but cannot transfer permission to
    // another window. Bind at the first tap even if a later control has not
    // appeared yet. An explicit navigation or wait starts a new segment.
    private static boolean moreTaps(PhonePlan.Plan plan,int index) {
        for (int i=index+1;i<plan.steps.size();i++) {
            String kind=plan.steps.get(i).action.kind;
            if ("tap".equals(kind)) return true;
            if (!"read".equals(kind)) break;
        }
        return false;
    }

    private Res runPlan(final PhonePlan.Plan plan, final int from, final RunState st) {
        for (int i = from; i < plan.steps.size(); i++) {
            final PhonePlan.Step step = plan.steps.get(i);
            final int index = i;
            // R4-P0-1：每一步开跑前看一眼停止标记，用户叫停后不再发下一个动作。
            if (stopRequested) return stopped(PhoneTasks.STOPPED_MESSAGE + "。");
            if (staleCommand()) return interruptedPlan();
            String kind=step.action.kind;
            if (!"tap".equals(kind) && !"read".equals(kind)) st.panel=null;
            if (!plan.background && "tap".equals(kind) && (st.panel!=null || moreTaps(plan,i))) {
                if (st.panel==null) st.panel=st.screen;
                if (st.screen==null || st.panel.packageName==null || !checkScope(st.panel,st.screen) ||
                        !st.screen.captureComplete || st.screen.hidden || st.screen.unreadable ||
                        st.screen.secure || st.screen.keyboardShown ||
                        st.panel.numericDisplay!=null && st.screen.numericDisplay==null)
                    return planStopped(st,stepFailed(st,"原窗口或读数已变化，未继续点按。"),step,index);
            }
            // Snapshot the entry screen before *any* step or confirmation.
            // Immediate and delayed results must compare with the same baseline.
            final ScreenSnapshot before=st.screen;
            Res res = execStep(plan, step, st);
            if (res == null) continue;
            if (res.out.confirmId != null && !res.out.confirmId.isEmpty()) {
                synchronized (pendingLock) {
                    Pending p = pending.get(res.out.confirmId);
                    if (p != null) {
                        final Cont inner = p.cont;
                        p.cont = new Cont() {
                            public Res go(String decision) {
                                Res first = inner.go(decision);
                                first=verifyStep(st,step,first,before);
                                if (!first.out.ok) return planStopped(st,first,step,index);
                                st.executed++;
                                appendStep(st, index, step, first);
                                return runPlan(plan, index + 1, st);
                            }
                        };
                    }
                }
                st.report(res.out);
                return res;
            }
            res=verifyStep(st,step,res,before);
            if (!res.out.ok) {
                if (st.skill != null) skills.recordUse(st.skill, false, clock.now());
                return planStopped(st, res, step, index);
            }
            st.executed++;
            appendStep(st, index, step, res);
        }
        if (st.skill != null) skills.recordUse(st.skill, true, clock.now());
        if (lastGoodScript == null && st.skill == null) {
            List<Object> script = scriptOf(plan);
            if (!script.isEmpty()) lastGoodScript = script;
        }
        ToolOutput o = new ToolOutput();
        o.ok = true;
        st.report(o);
        o.text = "计划完成（" + st.executed + " 步）。" + (st.text.length() == 0 ? "" : "\n" + st.text.toString().trim());
        o.snapshot = st.screen;
        return new Res(o, "success");
    }

    private static void appendStep(RunState st, int index, PhonePlan.Step step, Res res) {
        String line = "第 " + (index + 1) + " 步 " + step.action.name();
        if (res.out.text != null && !res.out.text.trim().isEmpty()) {
            String t = res.out.text.trim();
            if (t.length() > 160) t = t.substring(0, 160) + "…";
            line = line + "：" + t;
        }
        if (st.text.length() > 0) st.text.append('\n');
        st.text.append(line);
    }

    private Res planStopped(RunState st, Res res, PhonePlan.Step step, int index) {
        StringBuilder sb = new StringBuilder();
        sb.append("计划在第 ").append(index + 1).append(" 步（").append(step.action.name()).append("）停下：");
        sb.append(res.out.error != null && !res.out.error.isEmpty() ? res.out.error : res.out.text);
        if (st.text.length() > 0) sb.append("\n").append(st.text.toString().trim());
        sb.append("\n停下后按最后屏修订剩余步骤，未知结果不要重试。");
        ToolOutput o = new ToolOutput();
        o.ok = false;
        o.isError = true;
        o.cancelled = res.out.cancelled;
        st.report(o);
        o.text = sb.toString();
        o.error = res.out.error != null && !res.out.error.isEmpty() ? res.out.error : res.out.text;
        o.snapshot = st.screen;
        return new Res(o, res.outcome);
    }

    /** 执行一步；返回 null 表示这步被跳过（optional 且目标不存在）。 */
    private Res execStep(PhonePlan.Plan plan, PhonePlan.Step step, RunState st) {
        PhonePlan.Action a = step.action;
        if (a.kind.equals("read")) {
            ScreenSnapshot s = readScreen(false, false);
            if (s == null) return err("读屏失败：驱动没有返回屏幕。");
            st.screen = s;
            st.reference = s;
            ToolOutput o = new ToolOutput();
            o.ok = true;
            o.text = "已读屏。";
            o.snapshot = s;
            return new Res(o, "success");
        }
        if (a.kind.equals("wait")) {
            long timeout = step.timeoutMs == null ? DEFAULT_WAIT_MS : step.timeoutMs.longValue();
            RuntimeConditions.Check c = waitFor(a.until, st, timeout, st.screen);
            // R4-P0-1：waitFor 返回 null = 等待途中被叫停。
            if (c == null) return staleCommand() ? interruptedPlan() : stopped(PhoneTasks.STOPPED_MESSAGE + "。");
            ToolOutput o = new ToolOutput();
            o.snapshot = st.screen;
            if (c.isMet()) {
                o.ok = true;
                o.text = "等到条件成立。";
                return new Res(o, "success");
            }
            o.ok = false;
            o.isError = true;
            o.text = c.isAmbiguous() ? c.describe(a.until)
                    : "等了 " + (timeout / 1000) + " 秒条件仍不成立：" + a.until.describe();
            o.error = o.text;
            return new Res(o, "error");
        }
        if (a.kind.equals("open")) {
            Map<String, Object> args = new LinkedHashMap<String, Object>();
            if (a.app != null) args.put("app", a.app);
            if (a.url != null) args.put("url", a.url);
            args.put("background", Boolean.valueOf(plan.background));
            Res r = toolOpen(args);
            if (r.out.snapshot != null) { st.screen = r.out.snapshot; st.reference = r.out.snapshot; }
            return r;
        }

        if (st.screen == null) {
            ScreenSnapshot s = readScreen(false, false);
            if (s == null) return err("读屏失败：驱动没有返回屏幕。");
            st.screen = s;
            st.reference = s;
        }
        PhoneSelector.Frame frame = new PhoneSelector.Frame();
        frame.snapshot = st.screen;
        frame.reference = st.reference == null ? st.screen : st.reference;
        frame.background = plan.background;

        Element target = null;
        if (a.on != null) {
            PhoneSelector.Resolved r = PhoneSelector.resolve(a.on, frame);
            if (r.isAmbiguous()) {
                return stepFailed(st, "目标不唯一：" + a.on.describe() + "。请读屏后用编号或更精确的选择器重试。");
            }
            if (r.isNotFound()) {
                if (step.optional) return null;
                return stepFailed(st, "没找到目标：" + a.on.describe() + "。");
            }
            target = r.element;
        }

        if (a.kind.equals("collect")) {
            if (target == null) return err("collect 步骤需要 on 选择器（列表）。");
            Map<String, Object> args = new LinkedHashMap<String, Object>();
            args.put("screen", st.screen.id);
            args.put("list", Integer.valueOf(target.id));
            args.put("max_pages", Integer.valueOf(PhoneArgs.clamp(a.maxPages, 1, 30)));
            if (a.untilText != null) args.put("until", a.untilText);
            return toolCollect(args);
        }

        Action act = new Action();
        act.screenId = st.screen.id;
        act.elementId = target == null ? -1 : target.id;
        PhoneSafetyGate.WriteKind kind;
        if (a.kind.equals("tap")) {
            act.kind = "tap";
            act.longPress = a.longPress;
            kind = a.longPress ? PhoneSafetyGate.WriteKind.LONG_TAP : PhoneSafetyGate.WriteKind.TAP;
        } else if (a.kind.equals("type")) {
            act.kind = "type";
            act.text = a.text;
            act.submit = a.submit;
            kind = PhoneSafetyGate.WriteKind.TYPE;
        } else if (a.kind.equals("scroll")) {
            act.kind = "scroll";
            act.direction = a.direction;
            kind = PhoneSafetyGate.WriteKind.SCROLL;
        } else if (a.kind.equals("key")) {
            act.kind = "key";
            act.key = a.key;
            kind = PhoneSafetyGate.WriteKind.KEY;
        } else {
            return err("不认识的步骤类型：" + a.kind);
        }

        TargetInfo info = target == null ? null : safeTarget(act.screenId, act.elementId);
        if (target != null && info == null) info = targetOf(st.screen, target);
        return write(act, kind, info, a.text, a.submit, null, "run:" + a.kind);
    }

    private Res verifyStep(RunState st,PhonePlan.Step step,Res res,ScreenSnapshot before) {
        if (res.out.confirmId!=null) return res;
        st.acknowledge(res.out);
        if (res.out.snapshot != null) { st.screen = res.out.snapshot; st.reference = res.out.snapshot; }
        if (res.out.ok && step.expect != null) {
            if (st.screen==null || st.screen==before) {
                ScreenSnapshot fresh=readScreen(false,false);
                if (fresh==null) return stepFailed(st,"执行后无法取得新的画面，未核实结果。");
                st.screen=st.reference=fresh;
            }
            long timeout = step.timeoutMs == null ? DEFAULT_EXPECT_MS : step.timeoutMs.longValue();
            RuntimeConditions.Check c = waitFor(step.expect, st, timeout, before);
            // waitFor may advance the screen beyond the action's original
            // response. Preserve its final observation for the next selector.
            res.out.snapshot=st.screen;
            if (c == null) return staleCommand() ? interruptedPlan() : stopped(PhoneTasks.STOPPED_MESSAGE + "。");
            if (!c.isMet()) {
                return stepFailed(st, "这一步执行了，但期望没达成：" + c.describe(step.expect));
            }
        }
        return res;
    }

    private Res stepFailed(RunState st, String message) {
        ToolOutput o = new ToolOutput();
        o.ok = false;
        o.isError = true;
        o.text = message;
        o.error = message;
        o.snapshot = st.screen;
        return new Res(o, "error");
    }

    private RuntimeConditions.Check waitFor(PhonePlan.Condition condition, RunState st, long timeoutMs, ScreenSnapshot before) {
        long deadline = clock.now() + timeoutMs;
        RuntimeConditions.Check last;
        // Standalone wait starts from its entry screen. A step expectation
        // starts from the pre-action screen, even if the action changed it at once.
        final Set<String> beforeKeys = RuntimeConditions.keys(before);
        while (true) {
            // R4-P0-1：等待每轮检查停止标记，停止后立刻返回 null（调用方转成 stopped）。
            if (stopRequested || staleCommand()) return null;
            RuntimeConditions.State state = new RuntimeConditions.State();
            PhoneSelector.Frame frame = new PhoneSelector.Frame();
            frame.snapshot = st.screen;
            frame.reference = st.reference == null ? st.screen : st.reference;
            frame.background = st.background;
            state.frame = frame;
            state.before = before;
            state.beforeKeys = beforeKeys;
            state.nowKeys = RuntimeConditions.keys(st.screen);
            last = RuntimeConditions.evaluate(condition, state);
            if (!last.isPending()) return last;
            if (clock.now() >= deadline) return last;
            try {
                Thread.sleep(POLL_MS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return last;
            }
            ScreenSnapshot s = readScreen(false, false);
            if (s != null) { st.screen = s; st.reference = s; }
        }
    }

    private TargetInfo targetOf(ScreenSnapshot s, Element e) {
        TargetInfo t = new TargetInfo();
        t.screenId = s == null ? null : s.id;
        t.elementId = e.id;
        t.role = e.role;
        t.label = e.label;
        t.packageName = e.packageName != null ? e.packageName : (s == null ? null : s.packageName);
        t.appLabel = s == null ? null : s.appLabel;
        t.viewId = e.viewId;
        t.password = e.password;
        t.secretField = e.secret;
        t.editable = e.editable;
        t.searchField = e.editable && e.viewId != null && e.viewId.toLowerCase(Locale.ROOT).contains("search");
        t.clickable = e.clickable;
        t.enabled = e.enabled;
        t.bounds = e.bounds;
        return t;
    }

    // ================================================================== 读屏

    private ScreenSnapshot readContent(long token, boolean image) {
        return readContent(token,image,false);
    }

    private ScreenSnapshot readContent(long token, boolean image,boolean local) {
        PhoneDriver d = driver();
        if (token <= 0 || d == null || !d.available()) return null;
        try {
            ScreenSnapshot s = local ? d.snapshotLocalContent(token) : d.snapshotContent(token,image);
            if (s == null) return null;
            if (s.contentToken != token || !ownPackage.equals(s.packageName)) {
                discardImage(s);
                lastImageScreenId = null;
                return s;
            }
            return keep(s,image);
        } catch (Throwable t) {
            warn("snapshotContent",t);
            return null;
        }
    }

    private ScreenSnapshot readScreen(boolean detail, boolean image) {
        PhoneDriver d = driver();
        if (d == null) return null;
        ScreenSnapshot s;
        try {
            if (gate() != null) gate().hideForCapture(true);
            s = d.snapshot(detail, image);
        } catch (Throwable t) {
            warn("snapshot", t);
            return null;
        } finally {
            if (gate() != null) gate().hideForCapture(false);
        }
        return keep(s, image);
    }

    /** 过闸 + 记账：记最近屏与最近一次实际返回的截图。 */
    private ScreenSnapshot keep(ScreenSnapshot s, boolean requestedImage) {
        if (s == null) return null;
        lastImageScreenId = null;
        if (!requestedImage) discardImage(s);
        PhoneSafetyGate.filterScreen(source, s);
        if (s.contentToken > 0 && ownPackage.equals(s.packageName)) {
            // A registration is not permission to send this view's accessibility text.
            s.text = "当前为独立内容窗口，需要授权看图。";
            s.elements = new ArrayList<Element>();
            s.poorTree = true;
        }
        ScreenSnapshot old = lastScreen;
        if (old != s && old != null && !old.appVision && old.contentToken == 0) forgetCells(old);
        if (s.image == null && !s.appVision && s.contentToken == 0) forgetCells(s);
        lastScreen = s;
        if (s.packageName != null) tasks.noteApp(s.packageName);
        if (s.image != null && s.image.length > 0 || requestedImage && localObservation(s) && imageAllowed(s)) {
            lastImageScreenId = s.id;
            lastImageAt = s.takenAt > 0 ? s.takenAt : clock.now();
        }
        return s;
    }

    private Res afterSystem(String message) {
        return afterSystem(message, null);
    }

    // DSH Go PhoneCore.afterSystem: wait for the target before returning a snapshot.
    // Never retry the launch or send the previous app's screen as a successful result.
    private Res afterSystem(String message, String expected) {
        ScreenSnapshot s = null;
        PhoneDriver d = driver();
        long owner = tasks.lifecycle();
        if (d != null && d.available()) {
            // Leave time for the user to read a system launch confirmation.
            // Observe only. Never press the prompt or repeat the launch.
            long deadline = System.nanoTime() + 30_000_000_000L;
            int emptyTargetReads = 0;
            for (int attempt = 0; attempt == 0 || System.nanoTime() < deadline; attempt++) {
                if (expected != null) {
                    try { Thread.sleep(attempt < 6 || emptyTargetReads > 0 ? 150L : attempt < 25 ? 360L : 650L); }
                    catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        return failed("已尝试打开应用，等待界面时被中断，请勿重复执行。");
                    }
                }
                if (stopRequested || tasks.lifecycle() != owner || tasks.isPaused())
                    return failed("等待新界面时任务已停止或暂停。");
                s = readScreen(false, false);
                if (expected == null) break;
                if (stopRequested || tasks.lifecycle() != owner || staleCommand() || d != driver()
                        || !d.available() || d.screenOff())
                    return failed("未能核对目标界面，请用户核对，不要重复打开。");
                if (s != null && expected.equals(s.packageName)) {
                    // The launch window can own the package before the controls are attached.
                    // Wait briefly for a usable tree. Never replay a tap or relaunch the app.
                    if (++emptyTargetReads >= 4 || s.secure || (s.elements != null && !s.elements.isEmpty())) break;
                } else emptyTargetReads = 0;
                s = null;
            }
            if (expected != null && s == null)
                return failed("已尝试打开应用，尚未看到目标界面，请用户核对，不要重复打开。");
        }
        ToolOutput o = new ToolOutput();
        o.ok = true;
        o.text = message;
        o.snapshot = s;
        return new Res(o, "success");
    }

    // ================================================================== 收尾 / 技能起草

    private void finishTask(long now) {
        boolean hadTask = tasks.isActive();
        if (hadTask && !draftedThisTask && acceptedWrites >= 3) draftFromTask(now);
        tasks.finish();
        trace.endTask(now, true);
        acceptedWrites = 0;
        taskSummaries.clear();
        lastGoodScript = null;
        draftedThisTask = false;
        notifyGate();
    }

    private void draftFromTask(long now) {
        draftedThisTask = true;
        String seed = tasks.app() == null ? tasks.goal() : tasks.app();
        String name = skills.freshName(seed);
        String app = source.labelOf(tasks.app(), null);
        String goal = tasks.goal() == null ? "（未登记目标）" : tasks.goal();

        StringBuilder body = new StringBuilder();
        body.append("## 入口\n");
        body.append("在「").append(app).append("」里从当前界面进入；本次目标是：").append(goal).append("\n\n");
        body.append("## 步骤\n");
        if (lastGoodScript != null) {
            body.append("按下面的脚本执行，<参数> 用 params 传入：\n");
            body.append(BT).append(BT).append(BT).append("json\n")
                    .append(PhoneJson.write(scriptMap(lastGoodScript))).append("\n")
                    .append(BT).append(BT).append(BT).append("\n");
        } else {
            int n = Math.min(taskSummaries.size(), 20);
            for (int i = 0; i < n; i++) body.append(i + 1).append(". ").append(taskSummaries.get(i)).append('\n');
        }
        body.append("\n## 容易出错的地方\n");
        body.append("滚动后编号会变，每一步前先读屏；同名元素用 run 的完整选择器（view_id / in / index）。\n\n");
        body.append("## 怎样算办成\n");
        body.append("最后一步返回成功提示，且屏幕上的结果与目标一致；结果未知不要重试。\n\n");
        body.append("## 什么时候停下交给你\n");
        body.append("出现登录、支付或没把握的界面就 handoff。\n");

        String text = body.toString();
        // R4-N12：整份正文过一遍机密词，命中就整份不落盘（草稿里可能夹着密码 / 一次性口令）。
        if (SensitiveWords.secretHit(text, null, null) != null) {
            lastFailure = "denied:draft-secret";
            return;
        }
        skills.draft(name, "手机流程 · " + app, "在「" + app + "」里完成：" + goal, text, now);
    }

    private static Map<String, Object> scriptMap(List<Object> steps) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("steps", steps);
        return m;
    }

    private static List<Object> scriptOf(PhonePlan.Plan plan) {
        List<Object> out = new ArrayList<Object>();
        for (int i = 0; i < plan.steps.size(); i++) {
            PhonePlan.Step s = plan.steps.get(i);
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("do", s.action.name());
            if (s.action.app != null) m.put("app", s.action.app);
            if (s.action.url != null) m.put("url", s.action.url);
            if (s.action.text != null) m.put("text", "<参数>");
            if (s.action.submit) m.put("submit", Boolean.TRUE);
            if (s.action.direction != null) m.put("dir", s.action.direction);
            if (s.action.key != null) m.put("key", s.action.key);
            if (s.action.longPress) m.put("long", Boolean.TRUE);
            if (s.action.on != null) m.put("on", selectorMap(s.action.on));
            if (s.action.until != null) m.put("until", conditionMap(s.action.until));
            else if (s.action.untilText != null) m.put("until", s.action.untilText);
            out.add(m);
        }
        return out;
    }

    private static Map<String, Object> selectorMap(PhonePlan.Selector s) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        if (s.byId) { m.put("screen", s.screen); m.put("id", Integer.valueOf(s.id)); return m; }
        if (s.text != null) m.put("text", s.text);
        if (s.desc != null) m.put("desc", s.desc);
        if (s.viewId != null) m.put("view_id", s.viewId);
        if (s.role != null) m.put("role", s.role);
        if (s.index != null) m.put("index", s.index);
        if (s.within != null) m.put("in", selectorMap(s.within));
        return m;
    }

    private static Map<String, Object> conditionMap(PhonePlan.Condition c) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        if (c.kind == null) return m;
        if (c.kind.equals("exists") || c.kind.equals("gone")) m.put(c.kind, selectorMap(c.selector));
        else if (c.kind.equals("app")) m.put("app", c.packageName);
        else if (c.kind.equals("changed")) m.put("changed", Boolean.TRUE);
        else if (c.kind.equals("text_equals")) {
            Map<String, Object> inner = new LinkedHashMap<String, Object>();
            inner.put("on", selectorMap(c.selector));
            inner.put("text", c.text);
            m.put("text_equals", inner);
        } else {
            List<Object> kids = new ArrayList<Object>();
            for (int i = 0; i < c.children.size(); i++) kids.add(conditionMap(c.children.get(i)));
            m.put(c.kind, kids);
        }
        return m;
    }

    /** 把脚本里的 <参数> 依次换成 params 的值。 */
    static String fillParams(String script, Map<String, Object> params) {
        String out = script;
        List<Object> values = new ArrayList<Object>(params.values());
        String token = "<参数>";
        for (int i = 0; i < values.size(); i++) {
            Object v = values.get(i);
            if (v == null) continue;
            int at = out.indexOf(token);
            if (at < 0) break;
            out = out.substring(0, at) + String.valueOf(v) + out.substring(at + token.length());
        }
        return out;
    }

    // ================================================================== 应用名单

    private List<String[]> cachedApps(SystemApi sys) {
        long now = clock.now();
        // R4-P0-1：IPC（sys.apps()）不放进 PhoneCore 监视器，只用 appLock。
        synchronized (appLock) {
            if (appCache != null && now - appCacheAt < appCacheTtlMs) return appCache;
        }
        List<String[]> list = sys.apps();
        List<String[]> out = new ArrayList<String[]>();
        if (list != null) {
            for (int i = 0; i < list.size(); i++) {
                String[] e = list.get(i);
                if (e == null || e.length < 2 || e[1] == null) continue;
                if (ownPackage != null && ownPackage.equals(e[1])) continue;
                out.add(new String[]{e[0] == null ? e[1] : e[0], e[1]});
            }
        }
        synchronized (appLock) {
            appCache = out;
            appCacheAt = now;
        }
        return out;
    }

    private String[] appEntry(String pkg) {
        SystemApi sys = system();
        if (sys == null || pkg == null) return null;
        List<String[]> all;
        try { all = cachedApps(sys); } catch (Throwable t) { warn("apps", t); return null; }
        for (int i = 0; i < all.size(); i++) if (pkg.equals(all.get(i)[1])) return all.get(i);
        return null;
    }

    private static List<String[]> filterApps(List<String[]> all, String query) {
        List<String[]> hits = new ArrayList<String[]>();
        if (query == null) { hits.addAll(all); return hits; }
        String q = query.toLowerCase(Locale.ROOT);
        for (int i = 0; i < all.size(); i++) {
            String[] e = all.get(i);
            String label = e[0] == null ? "" : e[0].toLowerCase(Locale.ROOT);
            String pkg = e[1] == null ? "" : e[1].toLowerCase(Locale.ROOT);
            if (label.contains(q) || pkg.contains(q)) hits.add(e);
        }
        return hits;
    }

    private static void sortApps(List<String[]> list) {
        Collections.sort(list, new Comparator<String[]>() {
            public int compare(String[] a, String[] b) {
                String la = a[0] == null ? "" : a[0];
                String lb = b[0] == null ? "" : b[0];
                int c = la.compareToIgnoreCase(lb);
                return c != 0 ? c : (a[1] == null ? "" : a[1]).compareTo(b[1] == null ? "" : b[1]);
            }
        });
    }

    private static Res unresolvedApp(String app, String[] entry) {
        Res unresolved = err(entry == null ? "没找到应用「" + app + "」。用 apps 查一下名称或包名。" : entry[2]);
        unresolved.out.appUnresolved = true;
        return unresolved;
    }

    /** Repeat permission never follows a fuzzy or ambiguous display name. */
    public String exactTarget(String query) {
        String[] entry = resolveApp(query);
        if (entry == null || entry.length < 2 || entry[1] == null ||
            !(query.equalsIgnoreCase(entry[0]) || query.equals(entry[1]))) return null;
        return PhoneSafetyGate.checkOpen(source,entry[1],entry[0]).isRefuse() ? null : entry[1];
    }

    /** 解析应用名或包名。匹配到多项时第三项放错误文案。 */
    private String[] resolveApp(String query) {
        SystemApi sys = system();
        if (sys == null) return null;
        List<String[]> all = cachedApps(sys);
        for (int i = 0; i < all.size(); i++) if (query.equals(all.get(i)[1])) return all.get(i);
        String q = query.trim().toLowerCase(Locale.ROOT);
        List<String[]> exact = new ArrayList<String[]>();
        List<String[]> loose = new ArrayList<String[]>();
        for (int i = 0; i < all.size(); i++) {
            String label = all.get(i)[0] == null ? "" : all.get(i)[0].trim().toLowerCase(Locale.ROOT);
            if (label.equals(q)) exact.add(all.get(i));
            else if (label.contains(q) || all.get(i)[1].toLowerCase(Locale.ROOT).contains(q)) loose.add(all.get(i));
        }
        if (exact.size() == 1) return exact.get(0);
        List<String[]> pool = exact.size() > 1 ? exact : loose;
        if (pool.size() == 1) return pool.get(0);
        if (pool.isEmpty()) return null;
        StringBuilder sb = new StringBuilder("「" + query + "」对应多个应用，请用包名指定：");
        int n = Math.min(pool.size(), 8);
        for (int i = 0; i < n; i++) {
            if (i > 0) sb.append("；");
            sb.append(pool.get(i)[0]).append(" · ").append(pool.get(i)[1]);
        }
        return new String[]{null, null, sb.toString()};
    }

    private List<String> allPolicyPackages() {
        List<String> out = new ArrayList<String>();
        out.addAll(policies.denyPackages);
        for (int i = 0; i < policies.confirmEveryWritePackages.size(); i++) {
            String p = policies.confirmEveryWritePackages.get(i);
            if (!out.contains(p)) out.add(p);
        }
        for (int i = 0; i < policies.alwaysAllowPackages.size(); i++) {
            String p = policies.alwaysAllowPackages.get(i);
            if (!out.contains(p)) out.add(p);
        }
        return out;
    }

    // ================================================================== 校验

    private static String urlProblem(String url) {
        if (url == null || url.trim().isEmpty()) return "open 的 url 是空的。";
        if (url.length() > 4000) return "链接太长（最多 4000 字符）。";
        for (int i = 0; i < url.length(); i++) {
            char c = url.charAt(i);
            if (Character.isWhitespace(c) || c < 0x20) return "链接里不能有空白或控制字符。";
        }
        int colon = url.indexOf(':');
        if (colon <= 0) return "链接必须有 scheme（如 https://）。";
        String scheme = url.substring(0, colon).toLowerCase(Locale.ROOT);
        // R4-N09：黑名单改白名单——只放 http / https / geo / mailto / tel，其余一律拒并要求 handoff。
        List<String> allowed = Arrays.asList("http", "https", "geo", "mailto", "tel");
        if (!allowed.contains(scheme)) {
            return "这个 scheme 不允许打开：" + scheme + "。只允许 http / https / geo / mailto / tel；"
                    + "要用别的应用请 handoff，让用户自己点。";
        }
        return null;
    }

    private static String intentProblem(String kind, Map<String, Object> a) {
        if (kind.equals("alarm")) {
            Integer hour = PhoneArgs.integer(a, "hour");
            Integer minute = PhoneArgs.integer(a, "minute");
            if (hour == null || minute == null || hour.intValue() < 0 || hour.intValue() > 23
                    || minute.intValue() < 0 || minute.intValue() > 59) {
                return "alarm 需要 hour（0–23）和 minute（0–59）。";
            }
            List<Integer> days = PhoneArgs.intList(a, "days");
            if (days != null) {
                for (int i = 0; i < days.size(); i++) {
                    int d = days.get(i).intValue();
                    if (d < 1 || d > 7) return "alarm 的 days 取值 1–7（1=周一 … 7=周日）。";
                }
            }
        } else if (kind.equals("timer")) {
            Integer seconds = PhoneArgs.integer(a, "seconds");
            if (seconds == null || seconds.intValue() < 1 || seconds.intValue() > 86400) {
                return "timer 需要 seconds（1–86400）。";
            }
        } else if (kind.equals("calendar")) {
            if (PhoneArgs.str(a, "title") == null) return "calendar 需要 title。";
            String begin = PhoneArgs.str(a, "begin");
            if (begin == null) return "calendar 需要 begin（如 2026-10-24T19:00）。";
            String end = PhoneArgs.str(a, "end");
            if (end != null && end.compareTo(begin) < 0) return "calendar 的 end 不能早于 begin。";
        } else if (kind.equals("dial")) {
            String number = PhoneArgs.str(a, "number");
            if (number == null || !number.matches("^\\+?[0-9][0-9 ()\\-]{1,30}$")) return "dial 需要 number（电话号码）。";
        } else if (kind.equals("sms_draft") || kind.equals("share")) {
            String t = PhoneArgs.text(a, "text");
            if (t == null || t.trim().isEmpty()) return kind + " 需要 text。";
        } else if (kind.equals("navigate")) {
            boolean hasDest = PhoneArgs.str(a, "destination") != null;
            Double lat = PhoneArgs.dbl(a, "lat");
            Double lng = PhoneArgs.dbl(a, "lng");
            if (!hasDest && (lat == null || lng == null)) return "navigate 需要 destination，或成对的 lat 与 lng。";
            if (lat != null && lng == null) return "navigate 的 lat 和 lng 必须成对给出。";
            String mode = PhoneArgs.str(a, "mode");
            if (mode != null && !PhoneToolCatalog.NAV_MODES.contains(mode)) {
                return "navigate 的 mode 只能是 " + PhoneToolCatalog.NAV_MODES + "。";
            }
            String map = PhoneArgs.str(a, "map");
            if (map != null && !map.equals("amap") && !map.equals("baidu")) return "navigate 的 map 只能是 amap 或 baidu。";
        } else if (kind.equals("settings")) {
            String page = PhoneArgs.enumOr(a, "page", PhoneToolCatalog.SETTINGS_PAGES);
            if (page == null) return "settings 需要 page：" + PhoneToolCatalog.SETTINGS_PAGES + "。";
            if (page.equals("app_notifications") && PhoneArgs.str(a, "app") == null) {
                return "settings 的 app_notifications 还需要 app（哪个应用）。";
            }
        }
        return null;
    }

    /** 校验日期区间；返回天数，非法返回 -1。 */
    static long rangeDays(String start, String end) {
        if (start == null || end == null) return -1;
        if (!start.matches("^\\d{4}-\\d{2}-\\d{2}$") || !end.matches("^\\d{4}-\\d{2}-\\d{2}$")) return -1;
        long s = epochDay(start);
        long e = epochDay(end);
        if (s < 0 || e < 0) return -1;
        return e - s;
    }

    private static long epochDay(String ymd) {
        int y = Integer.parseInt(ymd.substring(0, 4));
        int m = Integer.parseInt(ymd.substring(5, 7));
        int d = Integer.parseInt(ymd.substring(8, 10));
        if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return -1;
        java.util.Calendar c = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"));
        c.clear();
        c.set(y, m - 1, d);
        return c.getTimeInMillis() / 86400000L;
    }

    /** R4-P3-7：按当月实际天数校验日，避免 2 月 31 日被 Calendar 悄悄滚到 3 月。 */
    private static int daysInMonth(int y, int m) {
        if (m == 2) return ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) ? 29 : 28;
        if (m == 4 || m == 6 || m == 9 || m == 11) return 30;
        return 31;
    }

    static int utf8Length(String s) {
        int n = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 0x80) n += 1;
            else if (c < 0x800) n += 2;
            else if (Character.isHighSurrogate(c) && i + 1 < s.length() && Character.isLowSurrogate(s.charAt(i + 1))) { n += 4; i++; }
            else n += 3;
        }
        return n;
    }

    // ================================================================== 诊断

    private String diagnosticsText(String section) {
        StringBuilder sb = new StringBuilder();
        if (section.equals("summary")) {
            PhoneDriver d = driver();
            sb.append("model-hub 手机操控诊断（采集于 ").append(clock.now()).append(" ms）\n");
            sb.append("无障碍驱动：").append(d == null ? "未接入" : (d.available() ? "已就绪" : "不可用")).append('\n');
            sb.append("确认闸（悬浮层）：").append(gate() == null ? "未接入（走网页确认）" : "已接入").append('\n');
            sb.append("系统动作：").append(system() == null ? "未接入" : "已接入").append('\n');
            sb.append("本应用包名：").append(ownPackage == null ? "未知" : ownPackage).append('\n');
            sb.append("确认方式：").append(tasks.isConversation() ? (tasks.allowOrdinaryWrites() ? "普通操作免确认" : "逐步询问") : policies.confirmMode.wire).append('\n');
            sb.append("不碰名单：").append(policies.denyPackages.size()).append(" 个；每步确认：")
                    .append(policies.confirmEveryWritePackages.size()).append(" 个\n");
            sb.append("解除限制：系统页=").append(policies.unlocks.systemPages)
                    .append(" 密码框=").append(policies.unlocks.secretFields)
                    .append(" 本应用=").append(policies.unlocks.ownApp).append('\n');
            sb.append("任务：").append(tasks.isActive() ? "进行中" : "空闲")
                    .append("；记录 ").append(trace.taskCount()).append(" 个任务 / ")
                    .append(trace.callCount()).append(" 次调用\n");
            sb.append("技能：").append(skills.all().size()).append(" 个，草稿 ")
                    .append(skills.draftList().size()).append(" 份\n");
            sb.append("最近一次失败：").append(lastFailure == null ? "无" : lastFailure).append('\n');
        } else if (section.equals("evidence")) {
            sb.append("最近操作记录（只含动作与时间，不含屏幕内容）：\n");
            String json = trace.json();
            if (json.length() > MAX_DIAG_CHARS - 200) json = json.substring(0, MAX_DIAG_CHARS - 200);
            sb.append(json);
        } else if (section.equals("appErrors")) {
            sb.append("v1 没有接入应用崩溃日志采集。\n");
            sb.append("可以在 系统设置 → 应用 → model-hub 里查看崩溃记录，或用 adb logcat -b crash 查看。\n");
        } else if (section.equals("engine")) {
            sb.append("工具层引擎：固定 19 个工具（").append(PhoneToolCatalog.namesJoined()).append("）。\n");
            sb.append("run 解释器最多 ").append(PhonePlanParser.MAX_STEPS).append(" 步，条件嵌套最多 ")
                    .append(PhonePlanParser.MAX_DEPTH).append(" 层。\n");
            sb.append("确认卡最长 ").append(CONFIRM_MS / 1000).append(" 秒；交还最长 ")
                    .append(HANDOFF_MS / 60000).append(" 分钟。\n");
            sb.append("截图图龄上限为 ").append(IMAGE_AGE_MS / 1000).append(" 秒。\n");
        } else if (section.equals("failure")) {
            sb.append("最近一次失败：").append(lastFailure == null ? "无" : lastFailure).append('\n');
            sb.append("停止状态：").append(tasks.isStopped() ? ("停止中（" + tasks.stopReason() + "）") : "无").append('\n');
        } else if (section.equals("voice")) {
            sb.append("v1 没有接入语音输入。\n");
        }
        return sb.toString();
    }

    // ================================================================== 持久化

    private void loadPolicies() {
        String text = store.read(POLICIES_FILE);
        if (text == null) return;
        Map<String, Object> map = PhoneJson.parseObject(text);
        if (map == null) return;
        PhonePolicies p = PhonePolicies.fromMap(map, new PhonePolicies());
        if (p != null) policies = p;
        // R4-N14：同步给 PhoneSystemActions 侧的 deniedNow()。
        PhonePolicies.setActiveDeny(policies.denyPackages);
    }

    private void persistPolicies() { store.write(POLICIES_FILE, PhoneJson.write(policies.toMap())); }

    private void loadOperator() {
        String text = store.read(OPERATOR_FILE);
        if (text == null) return;
        Map<String, Object> map = PhoneJson.parseObject(text);
        if (map == null) return;
        operatorModel.clear();
        operatorModel.putAll(map);
    }

    public void pauseTask(boolean paused) {
        tasks.setPaused(paused);
        notifyGate();
    }

    public void refreshApproval() {
        UserGate g = gate();
        if (g == null) return;
        try { g.setWaived(tasks.allowOrdinaryWrites()); } catch (Throwable t) { warn("setWaived", t); }
    }

    private void notifyGate() {
        refreshApproval();
        UserGate g = gate();
        if (g == null) return;
        try { g.onTask(tasks.isActive(), tasks.status(), tasks.isPaused()); } catch (Throwable t) { warn("onTask", t); }
    }

    // ================================================================== 输出

    private static final class Res {
        final ToolOutput out;
        final String outcome;
        /** R4-N15：规则名 / 错误码，诊断里只留这个，不留屏幕原文。 */
        final String code;
        Res(ToolOutput out, String outcome) { this(out, outcome, null); }
        Res(ToolOutput out, String outcome, String code) {
            this.out = out;
            this.outcome = outcome;
            this.code = code;
        }
    }

    private static Res err(String message) { return errWithCode(message, null); }

    private static Res errWithCode(String message, String code) {
        ToolOutput o = new ToolOutput();
        o.ok = false;
        o.isError = true;
        o.error = message;
        o.text = message;
        return new Res(o, "error", code);
    }

    private static Res interruptedPlan() {
        return failed("用户暂停或补充了要求，原计划中剩余的步骤未执行。继续前先读屏核对已完成的部分。");
    }

    private static Res stopped(String message) {
        ToolOutput o = new ToolOutput();
        o.ok = false;
        o.isError = true;
        o.error = message;
        o.text = message;
        return new Res(o, "stopped", "stopped");
    }

    private static Res missingFeedback(Res feedback) {
        Res result=failed("手势已发出，但未取得新画面，不要重试。" + feedback.out.text);
        result.out.dataJson="{\"dispatched\":true,\"refreshed\":false}";
        return result;
    }

    private static Res failed(String message) { return failed(message, null); }

    private static Res failed(String message, String code) {
        ToolOutput o = new ToolOutput();
        o.ok = false;
        o.isError = true;
        o.cancelled = "cancel".equals(code);
        o.error = message;
        o.text = message;
        return new Res(o, "denied", code);
    }

    /** R4-P3-12：静默 catch 也要留痕（android.jar 里 Log 是桩，所以自己兜住）。 */
    private static void warn(String where, Throwable t) {
        try {
            android.util.Log.w("ModelHub", where + ": " + (t == null ? "unknown" : t.getClass().getSimpleName()));
        } catch (Throwable ignored) {
            // 离线冒烟 / Log 不可用时不做任何事。
        }
    }

    private static String reply(boolean ok, String error) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("ok", Boolean.valueOf(ok));
        m.put("error", error == null ? "" : error);
        return PhoneJson.write(m);
    }

    private static String diagReply(boolean ok, String text, String error) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("ok", Boolean.valueOf(ok));
        m.put("text", text == null ? "" : text);
        m.put("error", error == null ? "" : error);
        return PhoneJson.write(m);
    }

    private static String confirmReply(boolean ok, String error, ToolOutput out) {
        Map<String, Object> root = new LinkedHashMap<String, Object>();
        root.put("ok", Boolean.valueOf(ok));
        root.put("error", error == null ? "" : error);
        Map<String, Object> result = new LinkedHashMap<String, Object>();
        result.put("text", out == null || out.text == null ? "" : out.text);
        result.put("snapshot", out == null || out.snapshot == null ? null : snapshotMap(out.snapshot));
        // SEC-14 补闸之后，run 计划里 scroll / key / tap 都要过闸：确认完这一步继续跑，
        // 下一步再要确认时那张卡的编号必须原样带回，否则网页层拿不到第二张卡，计划会静默停住。
        // 编号照抄原生已经发出去的那一张，不重新生成，也不放宽任何闸。
        String nextId = out == null || out.confirmId == null ? "" : out.confirmId;
        result.put("confirmId", nextId);
        result.put("confirmTitle", out == null || out.confirmTitle == null ? "" : out.confirmTitle);
        result.put("confirmBody", out == null || out.confirmBody == null ? "" : out.confirmBody);
        result.put("confirmRound", Boolean.valueOf(out != null && out.confirmRound));
        result.put("confirmDetail", out == null || out.confirmDetail == null ? "" : out.confirmDetail);
        root.put("confirmId", nextId);
        if (out!=null) inputCounts(result,out);
        root.put("result", result);
        return PhoneJson.write(root);
    }

    private static void inputCounts(Map<String,Object> m,ToolOutput o) {
        if (o.overlayWaitMs>0) m.put("overlayWaitMs",o.overlayWaitMs);
        if (o.acceptedTaps>0) m.put("acceptedTaps",o.acceptedTaps);
        if (o.acceptedLongPresses>0) m.put("acceptedLongPresses",o.acceptedLongPresses);
        if (o.acceptedScrolls>0) m.put("acceptedScrolls",o.acceptedScrolls);
    }

    static String toolJson(ToolOutput o) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("ok", Boolean.valueOf(o.ok));
        m.put("text", o.text == null ? "" : o.text);
        m.put("error", o.error == null ? "" : o.error);
        m.put("dataJson", o.dataJson == null ? "" : o.dataJson);
        inputCounts(m,o);
        m.put("isError", Boolean.valueOf(o.isError));
        if (o.appUnresolved) m.put("appUnresolved", true);
        if (o.cancelled) m.put("cancelled", true);
        m.put("confirmId", o.confirmId == null ? "" : o.confirmId);
        m.put("confirmTitle", o.confirmTitle == null ? "" : o.confirmTitle);
        m.put("confirmBody", o.confirmBody == null ? "" : o.confirmBody);
        m.put("confirmRound", Boolean.valueOf(o.confirmRound));
        m.put("confirmDetail", o.confirmDetail == null ? "" : o.confirmDetail);
        m.put("snapshot", o.snapshot == null ? null : snapshotMap(o.snapshot));
        return PhoneJson.write(m);
    }

    static Map<String, Object> snapshotMap(ScreenSnapshot s) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("id", s.id == null ? "" : s.id);
        m.put("text", s.text == null ? "" : s.text);
        m.put("appLabel", s.appLabel == null ? "" : s.appLabel);
        m.put("packageName", s.packageName == null ? "" : s.packageName);
        m.put("detail", Boolean.valueOf(s.detail));
        m.put("poorTree", Boolean.valueOf(s.poorTree));
        m.put("secure", Boolean.valueOf(s.secure));
        m.put("hidden", Boolean.valueOf(s.hidden));
        m.put("unreadable", Boolean.valueOf(s.unreadable));
        m.put("captureComplete", Boolean.valueOf(s.captureComplete));
        if (s.scrollObserved && s.captureComplete) m.put("scrollObserved",Boolean.TRUE);
        m.put("keyboardShown", Boolean.valueOf(s.keyboardShown));
        // Only the task-authorized numeric reader can populate this field.
        // Never interpret text supplied by a screen element as a verified readout.
        if (s.numericDisplay != null && s.captureComplete && !s.keyboardShown
                && !s.hidden && !s.secure && !s.unreadable && "com.android.bbkcalculator".equals(s.packageName))
            m.put("numericDisplay", s.numericDisplay);
        m.put("screenWidth", Integer.valueOf(s.screenWidth));
        m.put("screenHeight", Integer.valueOf(s.screenHeight));
        m.put("image", s.image == null ? null : base64(s.image));
        if (s.image==null && s.visualIssue!=null) m.put("visualIssue",s.visualIssue);
        if (s.image != null) m.put("imageApproved", Boolean.TRUE);
        if (localObservation(s)) m.put("localFollowOnly",Boolean.TRUE);
        if (localObservation(s) || s.image != null && (s.contentToken > 0 || s.appVision)) {
            m.put(s.appVision ? "appVision" : "contentVision", Boolean.TRUE);
            if (s.remainingFrames>=0) m.put("remainingFrames",s.remainingFrames);
            if (s.visualEffect!=null) m.put("visualEffect",s.visualEffect);
            if (s.visualRegion!=null) m.put("visualRegion",s.visualRegion);
            if (s.contentToken>0) {
                if (s.followAllowed) m.put("followAllowed",Boolean.TRUE);
                if (s.afterTap && s.followAllowed) m.put("afterTap",Boolean.TRUE);
                String boxes=VisualComparison.landmarks(s.visualCells,s.imageWidth,s.imageHeight);
                if (boxes!=null) m.put("visualBoxes",boxes);
            }
            if (s.imageWidth > 0 && s.imageHeight > 0) {
                m.put("imageWidth", s.imageWidth);
                m.put("imageHeight", s.imageHeight);
            }
            m.put("visualSamples", s.visualSamples);
            m.put("visualChanges", s.visualChanges);
            m.put("frameMs", s.frameMs);
            if (s.gestureStats != null) {
                m.put("checkMs", s.gestureStats.checkMs);
                m.put("inputMs", s.gestureStats.inputMs);
                if (s.contentToken>0 && s.gestureStats.controlEnd!=null) {
                    controlMetrics(m,s.gestureStats);
                }
            }
        }
        m.put("imageMime", s.imageMime == null ? "" : s.imageMime);
        List<Object> elements = new ArrayList<Object>();
        if (s.elements != null) {
            for (int i = 0; i < s.elements.size(); i++) {
                Element e = s.elements.get(i);
                if (e == null) continue;
                Map<String, Object> em = new LinkedHashMap<String, Object>();
                em.put("id", Integer.valueOf(e.id));
                em.put("kind", e.kind == null ? "" : e.kind);
                em.put("role", e.role == null ? "" : e.role);
                em.put("label", e.label == null ? "" : e.label);
                em.put("value", e.value == null ? "" : e.value);
                em.put("viewId", e.viewId == null ? "" : e.viewId);
                em.put("password", Boolean.valueOf(e.password));
                em.put("secret", Boolean.valueOf(e.secret));
                em.put("editable", Boolean.valueOf(e.editable));
                em.put("focused", Boolean.valueOf(e.focused));
                em.put("enabled", Boolean.valueOf(e.enabled));
                em.put("clickable", Boolean.valueOf(e.clickable));
                em.put("bounds", e.bounds == null ? "" : e.bounds.toString());
                elements.add(em);
            }
        }
        m.put("elements", elements);
        return m;
    }

    private static final char[] B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

    /** 自写 base64：java.util.Base64 要 API 26，android.util.Base64 在纯 JVM 上是桩。 */
    static String base64(byte[] data) {
        StringBuilder sb = new StringBuilder();
        int n = data.length;
        int i = 0;
        while (i + 2 < n) {
            int v = ((data[i] & 0xff) << 16) | ((data[i + 1] & 0xff) << 8) | (data[i + 2] & 0xff);
            sb.append(B64[(v >> 18) & 63]).append(B64[(v >> 12) & 63]).append(B64[(v >> 6) & 63]).append(B64[v & 63]);
            i += 3;
        }
        int rest = n - i;
        if (rest == 1) {
            int v = (data[i] & 0xff) << 16;
            sb.append(B64[(v >> 18) & 63]).append(B64[(v >> 12) & 63]).append("==");
        } else if (rest == 2) {
            int v = ((data[i] & 0xff) << 16) | ((data[i + 1] & 0xff) << 8);
            sb.append(B64[(v >> 18) & 63]).append(B64[(v >> 12) & 63]).append(B64[(v >> 6) & 63]).append('=');
        }
        return sb.toString();
    }

    private static String str(Object v) {
        if (!(v instanceof String)) return null;
        String s = ((String) v).trim();
        return s.isEmpty() ? null : s;
    }
}
