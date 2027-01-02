package app.modelhub;

import java.util.ArrayList;
import java.util.List;

/**
 * 手机操控契约：原生层（无障碍驱动）与工具层（PhoneCore）共用的数据类型。
 * 签名固定：两边的实现都只读这份文件，不要改这里的任何 public 成员；
 * 真要加字段就在各自实现里扩展子类/旁路表，不要动契约。
 * 纯 Java 8，不依赖 androidx，可脱离 Android 单元测试。
 */
public final class PhoneContracts {
    // A system-provided accessibility action on an existing language row, never a gesture.
    public static final String LOCALE_FIRST = "lingda:action/preferred_system_language";
    public static final String LOCALE_PREFIX = "设为系统首选语言 · ";
    private PhoneContracts() {}

    // ================= 几何 =================
    public static final class Box {
        public int left, top, right, bottom;
        public Box() {}
        public Box(int l, int t, int r, int b) { left = l; top = t; right = r; bottom = b; }
        public int width() { return right - left; }
        public int height() { return bottom - top; }
        public int centerX() { return (left + right) / 2; }
        public int centerY() { return (top + bottom) / 2; }
        public boolean isEmpty() { return right <= left || bottom <= top; }
        public long area() { return isEmpty() ? 0L : (long) width() * height(); }
        public boolean contains(int x, int y) { return x >= left && x < right && y >= top && y < bottom; }

        public Box intersect(Box o) {
            if (o == null) return this;
            int l = Math.max(left, o.left), t = Math.max(top, o.top);
            int r = Math.min(right, o.right), b = Math.min(bottom, o.bottom);
            if (r <= l || b <= t) return new Box(0, 0, 0, 0);
            return new Box(l, t, r, b);
        }

        /** 竖直方向的重叠比例（重叠高度 / 较短边），用来判断两行是不是同一行。 */
        public double rowOverlap(Box o) {
            if (o == null) return 0;
            int h = Math.min(bottom, o.bottom) - Math.max(top, o.top);
            if (h <= 0) return 0;
            int shorter = Math.min(height(), o.height());
            return shorter <= 0 ? 0 : (double) h / shorter;
        }

        /** 线段 (x,y)-(x2,y2) 是否穿过本矩形（Liang–Barsky，端点落在矩形内也算）。 */
        public boolean intersectsSegment(int x, int y, int x2, int y2) {
            if (isEmpty()) return false;
            double dx = x2 - x, dy = y2 - y;
            double t0 = 0, t1 = 1;
            double[] p = {-dx, dx, -dy, dy};
            double[] q = {x - left, right - x, y - top, bottom - y};
            for (int i = 0; i < 4; i++) {
                if (p[i] == 0) { if (q[i] < 0) return false; }
                else {
                    double r = q[i] / p[i];
                    if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
                    else { if (r < t0) return false; if (r < t1) t1 = r; }
                }
            }
            return t0 <= t1;
        }

        @Override public String toString() { return left + "," + top + "," + right + "," + bottom; }
    }

    // ================= 滚动方向位 =================
    public static final class Scroll {
        public static final int FORWARD = 1, BACKWARD = 2, UP = 4, DOWN = 8, LEFT = 16, RIGHT = 32;
        private Scroll() {}
    }

    // ================= 无障碍树 =================
    public static final class UiNode {
        public int ref = -1;
        public String className, text, desc, hint, viewId, packageName, roleHint, stateDesc;
        public Box bounds;
        public boolean clickable, longClickable, editable, scrollable, checkable, checked, selected, focused;
        public boolean enabled = true, password, heading, showingHint, actionClick, subtreeReadComplete;
        public int scroll = 0, rawChildCount = -1;
        public String rangeCurrent, rangeMax;
        public List<UiNode> children = new ArrayList<UiNode>();
    }

    public static final class UiWindow {
        public int id;
        public boolean system;
        public String packageName, title;
        public Box bounds;
        public UiNode root;
    }

    /** 一次抓屏的结果。原生节点引用由驱动自己按 windowId+ref 保管，不放进契约。 */
    public static final class Capture {
        public List<UiWindow> windows = new ArrayList<UiWindow>();
        public Box screen = new Box(0, 0, 0, 0);
        public boolean keyboardShown, truncated, partial, ownAppInFront, systemInFront;
        public boolean hiddenWindowTitle, unreadableWindowTitle;
        public String packageName;
        public long takenAt;
    }

    // ================= 给模型看的屏幕 =================
    public static final class Element {
        public int id;                 // 本屏编号，只在本屏有效
        public int windowId;
        public int ref;                // 对应 UiNode.ref
        public String packageName;
        public String kind;            // item | input | list
        public String role;            // button / input / list / tab / text / image / heading / switch / ...
        public String label;           // 渲染后的标签（已截断）
        public String fullText;        // 未截断全文
        public String value;           // 输入框当前值
        public String viewId;
        public Box bounds;
        public boolean clickable, longClickable, editable, password, secret, checkable, checked, selected, focused, enabled = true;
        public int scroll;
        public boolean horizontal;
        public String sensitiveWord;   // 命中 SafetyGate 确认词时非空
        public Integer listId, parentId;
        public String key;             // 指纹，用于「相对上一屏新增」的判定
    }

    public static final class ScreenSnapshot {
        // Native-only identity of an opted-in foreground view. Never read from a tool request.
        public long contentToken;
        public String id;              // m1 / m2 …（每屏递增）
        public String text;            // 模型读的文本
        public String appLabel, packageName;
        public boolean secure, poorTree, hidden, unreadable, detail;
        public boolean keyboardShown, captureComplete;
        // A complete changed native observation made after a confirmed scroll.
        public boolean scrollObserved;
        public int screenWidth, screenHeight;
        public int imageWidth, imageHeight;
        /** Local-only motion counters, never unapproved images. */
        public int visualSamples, visualChanges;
        public boolean followAllowed, afterTap, localFollowOnly;
        public int remainingFrames=-1;
        // Opaque binding verified only in native code. Not part of the model protocol.
        public int visionWindowId=-1;
        public long visionWindowEpoch;
        public boolean appVision;
        public String visualEffect, visualRegion, visualIssue;
        public transient boolean treeTimedOut;
        public transient volatile int[] visualCells; // Native comparison only. Do not serialize.
        public long frameMs;
        public GestureStats gestureStats;
        public byte[] image;           // image:true 且允许时才有
        public String imageMime;
        /** Ephemeral. Only affects native change detection, never serialized as a separate field. */
        public String numericDisplay;
        public List<Element> elements = new ArrayList<Element>();
        public long takenAt;
    }

    public static final class TargetInfo {
        public long contentToken;
        public String screenId;
        public int elementId;
        public String role, label, packageName, appLabel, viewId, inputLabel;
        public boolean password, secretField, editable, searchField, clickable, enabled = true;
        public Box bounds;
    }

    // ================= 动作 =================
    /** 工具层 → 驱动的动作描述。kind ∈ tap|type|scroll|key|tapXY|open|read */
    /** Ephemeral diagnostics. No coordinates, screen contents, or other app information. */
    public static final class GestureStats {
        public long checkMs, inputMs;
        public int controlFrames, controlFirst, controlLast;
        public volatile int controlMoves;
        public long controlSpan, controlMaxGap, controlStart;
        public int controlChecks, controlDroppedChecks, controlGaps;
        public long controlMaxCheck, controlPendingMs, controlMaxSample, controlMaxDecision;
        public long controlHeldCycleMs, controlReserveMs, controlReleaseMs;
        public volatile int controlNodes, controlSiblingReads;
        public volatile long controlChildMs;
        public volatile long controlWindowsMs, controlRootMs, controlTokenMs, controlTreeMs, controlMaskMs;
        // Only a confirmed DOWN and its final UP/CANCEL delimit contact.
        public volatile long contactMs = -1;
        public volatile String controlCheckIssue, controlInterruption;
        public volatile boolean contactAttempted, upAccepted, accepted;
        public String controlEnd;
    }
    public static final class Action {
        public long contentToken;
        public boolean appVision;
        // Assigned only by PhoneCore after approval. Not accepted from tool arguments.
        public long owner;
        public String confirmedLocaleLabel;
        public interface Live { boolean allowed(); }
        // Local, ephemeral acknowledgements only. No targets, text or absolute points.
        public interface Feedback { void accepted(long owner,String kind,int count,int dx,int dy); }
        public Live live;
        public String kind;
        public String screenId;
        public int elementId = -1;
        public boolean longPress;
        public String text;            // type：要输入的文本；tap：期望文字（可选）
        // Optional local workflow preconditions. Rechecked on the live UI after any approval.
        public String expectedApp, expectedTitle, expectedValue, expectedPrompt;
        public String targetText;      // type：目标输入框当前文字（可选校验）
        public boolean submit;
        public String direction;       // up|down|left|right
        public String key;             // back|home|recents|notifications
        public int x, y, x2, y2;
        public static final int MAX_WAYPOINTS = 8;
        public int[] path;             // Optional intermediate screenshot coordinates x,y,… for one continuous swipe.
        public String gesture = "tap"; // tap|long|swipe
        public final GestureStats stats = new GestureStats();
        // Only for one locally adjusted drag on a registered content surface.
        public String followColour;
        public long durationMs = 400;
        public String openTarget;      // open：包名/应用名/网址
        public boolean background;
    }

    public static final class ActionResult {
        // Raised only before DOWN, on a changed page within the exact same content window.
        public boolean contentChanged;
        public boolean ok;
        public String message;
        public ScreenSnapshot screen;   // 动作后的新快照（可选）
        public boolean staleSnapshot;
        public TargetInfo target;
    }

    public static final class CollectResult {
        public boolean ok;
        public String message;
        public List<String> items = new ArrayList<String>();
        public int pages;
        public boolean complete;
        public String stopReason;
        public ScreenSnapshot screen;
    }

    // ================= 工具输出 =================
    public static final class ToolOutput {
        public boolean ok;
        // Acknowledged OS events only. These are not claims about their effects.
        public int acceptedTaps, acceptedLongPresses, acceptedScrolls;
        public long overlayWaitMs;
        public String text;             // 给模型看的文本
        public String dataJson;         // 结构化数据（可选，JSON 字符串）
        public String error;
        public String confirmId;        // 需要确认时：网页层拿它调 Native.phoneConfirm
        public String confirmTitle, confirmBody, confirmDetail;
        public boolean confirmRound;
        public ScreenSnapshot snapshot;
        public boolean isError, cancelled;
        public boolean appUnresolved; // Name lookup failed before any launch attempt.
    }

    // ================= 驱动接口（无障碍层实现，工具层调用） =================
    public interface PhoneDriver {
        boolean available();
        /** Check only the front application. Do not capture content or a screenshot. */
        default String foregroundPackage() { return null; }
        /** 读屏。detail 附坐标；image 请求截图（可能被安全策略省略）。 */
        ScreenSnapshot snapshot(boolean detail, boolean image);
        /** Only after the native content-window grant, never for external windows. */
        default ScreenSnapshot snapshotContent(long token, boolean image) { return null; }
        /** New masked pixels for one locally planned follow. Never an uploadable image. */
        default ScreenSnapshot snapshotLocalContent(long token) { return null; }
        /** Fail closed if a scoped foreground window changed before capture. */
        default ScreenSnapshot snapshotApp(ScreenSnapshot window, boolean image) { return null; }
        default void watchContent(ScreenSnapshot observation, Action.Live allowed) {}
        default int[] awaitContentFeedback(ScreenSnapshot observation, long budgetMs) { return null; }
        /** A task-scoped local readout, available only after native opt-in. */
        default boolean enableNumericDisplay(ScreenSnapshot screen, Action.Live valid) { return false; }
        /** 按编号/文字执行一个动作。 */
        ActionResult perform(Action a);
        /** 翻页收集列表文字。 */
        CollectResult collect(String screenId, int listId, int maxPages, String until, Action.Live live);
        /** 解析编号 → 目标信息（确认卡要显示它）。找不到返回 null。 */
        TargetInfo target(String screenId, int elementId);
        /** 屏幕是否熄灭 / 锁屏。 */
        boolean screenOff();
    }

    // ================= 确认闸（悬浮层实现，工具层调用） =================
    public interface UserGate {
        /**
         * 弹确认卡。返回 "once"（允许一次）或 "cancel"（取消）。普通步骤另可返回
         * "task"（本轮）、"full"（本会话）或 "approved"（重新核验选择器刚应用的授权）。
         * 悬浮层不可用时返回 null，交给上层走网页确认（ToolOutput.confirmId）。
         */
        String ask(String title, String body, String detail, long timeoutMs);
        default String ask(String title, String body, String detail, long timeoutMs, boolean canAllowRound) {
            return ask(title, body, detail, timeoutMs);
        }
        default void setWaived(boolean on) {}
        /** 更新悬浮岛状态行 / 思考摘要。 */
        void say(String status, String thought);
        /** 任务状态变化：active 时显示胶囊/小球与边缘光带。 */
        void onTask(boolean active, String status, boolean paused);
        /** 截图时隐藏非交互装饰。控制栏保持可点击且由截图掩码排除。 */
        void hideForCapture(boolean hide);
        void destroy();
    }

    // ================= 系统动作（工具层调用） =================
    /** A single settings launch request. Only the native resolver supplies the package. */
    public static final class SettingsLaunch {
        public final String packageName, page;
        public SettingsLaunch(String packageName, String page) {
            this.packageName = packageName;
            this.page = page;
        }
    }

    public interface SystemApi {
        /** [label, packageName] 列表 */
        List<String[]> apps();
        boolean openApp(String appOrPackage, boolean background);
        boolean openUrl(String url, boolean background);
        /** kind ∈ alarm|timer|calendar|dial|sms_draft|share|navigate|settings；args 为该 kind 的 JSON。返回说明文本。 */
        String intent(String kind, String argsJson);
        /** Null means there is no verifiable system handler or launch failed. */
        default SettingsLaunch settings(String page, String app) { return null; }
        default String systemLocales() { return ""; }
        String calendarList(String startDate, String endDate);
        boolean notify(String title, String text);
        /** op ∈ set|get */
        String clipboard(String op, String text);
        /** 在本应用沙箱里跑一条 shell（android_shell 工具）。 */
        String shell(String command, long timeoutMs);
    }
    // ================= 工具宿主（网页层 Bridge 调用，工具层实现） =================
    /**
     * 网页层只认这个接口。所有方法都是同步的，网页侧用 Promise 包一层（Native 桥本身是同步的）。
     * 约定：入参/出参一律是 JSON 字符串；出参根对象固定含 {ok, text, error}。
     */
    public interface ToolHost {
        /** 工具清单（OpenAI tools 数组的 JSON，固定不变）。 */
        String toolsJson();
        /** 执行一个工具。argsJson 为工具入参。返回 ToolOutput 的 JSON。 */
        String runTool(String name, String argsJson);
        /** 任务态：{active, paused, stopped, stopReason, status, thought, app, taskId, steps[]} */
        String taskState();
        /** 用户在网页里点「停止」。 */
        void stopTask(String reason);
        /** 网页确认卡回传：decision ∈ once|task|cancel|approved。approved 本身不授予权限。 */
        String confirm(String confirmId, String decision);
        /** 策略读写。getPolicies 返回 PhonePolicies 的 JSON。 */
        String getPolicies();
        /** 返回 {ok, error}。任务进行中且试图解除硬规则时 ok=false。 */
        String setPolicies(String json);
        /** 可选模型设置（快速操控用）：{provider, model}。 */
        String setOperatorModel(String json);
        /** 技能：{skills:[{name,display,description,state,updated}], drafts:[{id,name,display,description,body}]} */
        String skillsJson();
        String acceptSkill(String draftId, String editedJson);
        String discardSkill(String draftId);
        String importSkill(String markdown);
        String deleteSkill(String name);
        /** 最近操作记录（不含屏幕内容）。 */
        String traceJson();
        /** 诊断 / 自检：section ∈ summary|evidence|appErrors|engine|failure|voice */
        String diagnostics(String section, boolean refresh);
        /** 重新读一次应用名单（无障碍开关变化后刷新缓存）。 */
        void refreshApps();
    }

    // ================= 端侧模型宿主（网页层 Bridge 调用，llm 层实现） =================
    /**
     * 手机本地跑大模型（llama.cpp / Llamatik）。与工具层完全独立，不得引用 phone/a11y 或 phone/core。
     * 约定：入参/出参一律 JSON 字符串；出参根对象固定含 {ok, text, error}。
     * 生成与下载都是异步任务：先拿 jobId，再轮询，绝不在桥线程里阻塞。
     */
    public interface ModelHost {
        /** 运行时信息：{ok,text,error,dataJson}；dataJson={libLoaded,abi,threads,modelId,modelPath,ctxSize,busy} */
        String info();
        /** 模型清单：{ok,models:[{id,name,sizeMb,quant,installed,path}],error} */
        String models();
        /** 载入模型：{ok,error,ms} */
        String init(String modelId);
        /** 发起一次生成，立即返回：{ok,jobId,error}。promptJson={prompt,maxTokens,temperature,threads,stop} */
        String generate(String modelId, String promptJson);
        /** 轮询生成：{ok,done,text,error,ms,tokens} */
        String poll(String jobId);
        /** 取消生成：{ok,error} */
        String cancel(String jobId);
        /** 释放模型：{ok,error} */
        String shutdown();
        /** 下载模型到应用沙箱，立即返回：{ok,jobId,error}。支持断点续传。 */
        String download(String modelId, String url, long sizeMb);
        /** 轮询下载：{ok,done,bytes,total,error} */
        String downloadPoll(String jobId);
    }
    /*
     * ================= BRIDGE NAMES（网页层 <-> 原生层，唯一约定） =================
     * MainActivity 的 Bridge 必须原样提供下列 @JavascriptInterface，网页层只认这些名字。
     * 出入参一律 JSON 字符串；Native 桥是同步的，网页侧自己包 Promise。
     *
     *   phoneAvailable()                        -> boolean   无障碍是否已开启
     *   phoneTools()                            -> {"tools":[...]}   OpenAI tools 数组，固定不变
     *   phoneRun(name, argsJson)                -> ToolOutput JSON
     *   phoneTaskState()                        -> {active,paused,stopped,stopReason,status,thought,app,taskId,steps:[]}
     *   phoneStop(reason)                       -> void
     *   phoneConfirm(confirmId, decision)       -> {ok,error,confirmId,result:{text,snapshot,confirmId,confirmTitle,confirmBody,confirmDetail}}
     *                                          decision ∈ once|task|cancel
     *                                          result 是被确认那次动作真正执行后的 ToolOutput；
     *                                          连续确认时 confirmId 原样带回下一张卡的编号。
     *   phonePolicies()                         -> PhonePolicies JSON
     *   phoneSetPolicies(json)                  -> {ok,error}  任务进行中解除硬规则 -> ok:false
     *   phoneOperatorModel(json)                -> {ok,error}  {provider,model}
     *   phoneSkills()                           -> {skills:[{name,display,description,state,updated}],drafts:[{id,name,display,description,body}]}
     *   phoneSkillAccept(draftId, editedJson)   -> {ok,error}
     *   phoneSkillDiscard(draftId)              -> {ok,error}
     *   phoneSkillImport(markdown)              -> {ok,error}
     *   phoneSkillDelete(name)                  -> {ok,error}
     *   phoneTrace()                            -> {tasks:[...]}  最近操作记录，不含屏幕内容
     *   phoneDiagnostics(section, refresh)      -> {ok,text,error}
     *   phoneRefreshApps()                      -> void
     *
     * 端侧模型（Llamatik / llama.cpp，arm64-v8a，纯 CPU）：
     * 这 9 个方法**不挂在 Native 上**，而是挂在独立的 JS 接口对象 NativeLlm 上
     * （MainActivity 里 web.addJavascriptInterface(new app.modelhub.llm.LlmBridge(this), "NativeLlm")），
     * 与工具层 Bridge 分开，避免两边抢 MainActivity 的同一个类。网页层用 window.NativeLlm.xxx()。
     *   llmInfo()                               -> {ok,text,error,dataJson}
     *   llmModels()                             -> {ok,models:[{id,name,sizeMb,quant,installed,path}],error}
     *   llmInit(modelId)                        -> {ok,error,ms}
     *   llmGenerate(modelId, promptJson)        -> {ok,jobId,error}   promptJson={prompt,maxTokens,temperature,threads,stop}
     *   llmPoll(jobId)                          -> {ok,done,text,error,ms,tokens}
     *   llmCancel(jobId)                        -> {ok,error}
     *   llmShutdown()                           -> {ok,error}
     *   llmDownload(modelId, url, sizeMb)       -> {ok,jobId,error}   断点续传到 filesDir/models
     *   llmDownloadPoll(jobId)                  -> {ok,done,bytes,total,error}
     *
     * ToolOutput JSON 形状（phoneRun 的返回值）：
     *   {ok:boolean, text:string, error:string, dataJson:string, isError:boolean,
     *    confirmId:string, confirmTitle:string, confirmBody:string, confirmDetail:string,
     *    snapshot:{id,text,appLabel,packageName,detail,poorTree,secure,image,imageMime,elements:[]}}
     * phoneConfirm 的返回值不是裸 ToolOutput，而是包了一层 result（见上）：
     *   {ok:boolean, error:string, confirmId:string,
     *    result:{text:string, snapshot:{...},
     *            confirmId:string, confirmTitle:string, confirmBody:string, confirmDetail:string}}
     * 网页层读 reply.result.text / reply.result.snapshot；result.confirmId 是下一张卡的编号。
     *
     * 工具集（模型看到的名字，固定 19 个，永不随权限状态变化，否则 KV 缓存失效）：
     *   apps open intent calendar_list notify clipboard screen collect tap type scroll key
     *   tap_xy handoff android_shell run diagnostics task
     */
}
