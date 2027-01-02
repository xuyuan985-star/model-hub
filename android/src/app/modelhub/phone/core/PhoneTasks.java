package app.modelhub.phone.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 任务状态机，照 dsh-Go 的 PhoneTasks.kt。纯 Java 8，时钟注入，冒烟可离线跑。
 * 一轮任务 ≈ 一次网页循环：首个手机工具调用开始，停止 / 熄屏 / 空闲超时结束。
 */
public final class PhoneTasks {
    /** 时钟口：真机用 System.currentTimeMillis，冒烟用手动时钟。 */
    public interface Clock { long now(); }

    public enum StopSource { USER, SCREEN_OFF, ENVIRONMENT }

    public static final String STOPPED_MESSAGE =
            "你停止了本轮手机操作，本轮不再执行手机动作；下一轮会恢复，届时会重新向你确认";
    public static final String CANCELLED_MESSAGE =
            "这一条手机动作已取消，没有执行；本轮其他手机操作不受影响";
    public static final String ENV_STOPPED_MESSAGE =
            "手机操控被系统中断（熄屏或无障碍断开），本轮不再执行手机动作；恢复后下一轮会重新向你确认";
    public static final String PAUSE_TIMEOUT_MESSAGE =
            "本次手机操作等待恢复已满 10 分钟，没有继续执行。请告诉用户，恢复后可以继续。";
    public static final String RUN_ENDED_MESSAGE =
            "本轮已结束，这条手机动作没有执行；下一轮会恢复，届时会重新向你确认";
    public static final String NO_CONFIRM_MESSAGE =
            "这一条需要你确认，但现在无法弹出确认界面，没有执行；本轮其他手机操作不受影响。请允许 model-hub 发通知，或开启无障碍";

    /** 3 分钟无新操作自动结束。 */
    public static final long DEFAULT_IDLE_MS = 3 * 60_000L;
    /** 「本任务免确认」空闲 30 分钟过期。 */
    public static final long DEFAULT_WAIVER_IDLE_MS = 30 * 60_000L;
    public static final long DEFAULT_STOP_HOLD_MS = 30_000L;
    /** 暂停（等待用户恢复）最长 10 分钟，到点自动收掉这一轮。 */
    public static final long PAUSE_TIMEOUT_MS = 10 * 60_000L;

    private final Clock clock;
    private final long idleMs;
    private final long waiverIdleMs;
    private final long stopHoldMs;

    private boolean active;
    private boolean paused;
    private long pausedAt;
    private long taskId;
    private long nextId = 1;
    private long lifecycle;
    private String app;
    private String goal;
    private String status;
    private String thought;
    private String steering = "";
    private long lastCallAt;
    private long stoppedUntil;
    private String stopReason;
    private StopSource stopSource;
    private boolean interrupted;
    private int inFlight;

    private final Set<String> approved = new LinkedHashSet<String>();
    private final Set<String> grants = new LinkedHashSet<String>();
    // A conversation preference belongs to one task lifetime. Never carry it across endLocked.
    public interface ApprovalWriter { void rememberFull(String id); }
    private ApprovalWriter approvalWriter;
    private String conversation;
    private String approval = "ask";
    // A queued unconfirmed write must not outlive the preference it was checked under.
    private long approvalEpoch;
    public synchronized long approvalEpoch(){return approvalEpoch;}
    private void setApproval(String mode){
        if(!mode.equals(approval))approvalEpoch++;
        approval=mode;
    }
    private boolean waived;
    private long waivedAt;

    private final ActionLog log = new ActionLog(300);

    public PhoneTasks(Clock clock) { this(clock, DEFAULT_IDLE_MS, DEFAULT_WAIVER_IDLE_MS, DEFAULT_STOP_HOLD_MS); }

    public PhoneTasks(Clock clock, long idleMs, long waiverIdleMs, long stopHoldMs) {
        this.clock = clock == null ? new Clock() { public long now() { return System.currentTimeMillis(); } } : clock;
        this.idleMs = idleMs;
        this.waiverIdleMs = waiverIdleMs;
        this.stopHoldMs = stopHoldMs;
    }

    // ------------------------------------------------------------------ 生命周期

    /** 准入：返回 null 表示可以执行；返回文案表示本轮被拦（停止保持期内）。 */
    public synchronized String begin() {
        long now = clock.now();
        if (now < stoppedUntil) {
            // 保持期只读不顺延：反复重试不能把停止无限拖长，要恢复必须显式 resume()。
            return (stopSource == StopSource.USER ? STOPPED_MESSAGE : ENV_STOPPED_MESSAGE) + "。";
        }
        interrupted = false;
        if (active && paused && now - pausedAt > PAUSE_TIMEOUT_MS) endPausedLocked();
        if (active && !paused && inFlight == 0 && now - lastCallAt > idleMs) endLocked();
        if (waived && now - waivedAt > waiverIdleMs) waived = false;
        if (!active) {
            active = true;
            taskId = nextId++;
            lifecycle++;
            app = null;
            goal = null;
        }
        lastCallAt = now;
        inFlight++;
        return null;
    }

    /** 一次调用结束。 */
    public synchronized void endCall() {
        if (inFlight > 0) inFlight--;
        lastCallAt = clock.now();
    }

    public synchronized void touch() { lastCallAt = clock.now(); }

    /** 空闲超时：返回 true 表示这一轮刚被收掉。 */
    public synchronized boolean expireIdle() {
        long now = clock.now();
        if (active && !paused && inFlight == 0 && now - lastCallAt > idleMs) { endLocked(); return true; }
        if (active && paused && now - pausedAt > PAUSE_TIMEOUT_MS) { endPausedLocked(); return true; }
        if (waived && now - waivedAt > waiverIdleMs) waived = false;
        return false;
    }

    public synchronized void stop(String reason, StopSource source) {
        long now = clock.now();
        boolean idle = active && !paused && inFlight == 0 && now - lastCallAt > idleMs;
        interrupted = (now < stoppedUntil && interrupted) || (active && !idle);
        if (active) endLocked(); else lifecycle++;
        stoppedUntil = now + stopHoldMs;
        stopReason = reason;
        stopSource = source;
    }

    /** 网页层自然收尾（reason=done）时清掉停止保持。 */
    public synchronized void finish() {
        stoppedUntil = 0L;
        stopReason = null;
        stopSource = null;
        interrupted = false;
        if (paused) paused = false;
        if (active) endLocked(); else lifecycle++;
    }

    public synchronized void endTask() { if (active) endLocked(); else lifecycle++; }

    /** 显式恢复：清掉停止保持期，下一轮立刻可以开始（悬浮岛 / 网页「恢复」按钮用）。 */
    public synchronized void resume() {
        stoppedUntil = 0L;
        stopReason = null;
        stopSource = null;
        interrupted = false;
    }

    private void endPausedLocked() {
        stopReason = PAUSE_TIMEOUT_MESSAGE;
        stopSource = StopSource.ENVIRONMENT;
        endLocked();
    }

    private void endLocked() {
        active = false;
        paused = false;
        pausedAt = 0L;
        conversation = null;
        approvalWriter = null;
        setApproval("ask");
        approved.clear();
        grants.clear();
        waived = false;
        waivedAt = 0L;
        app = null;
        goal = null;
        status = null;
        thought = null;
        steering = "";
        lifecycle++;
    }

    // In-flight reads and inputs must not revive if Pause was pressed and
    // released while Android was processing a window request.
    private long inputEpoch;
    public synchronized long inputEpoch() { return inputEpoch; }
    public synchronized void setPaused(boolean value) {
        if (value && !paused) {
            pausedAt = clock.now();
            inputEpoch++;
        }
        paused = value;
        if (!value) { pausedAt = 0L; lastCallAt = clock.now(); }
    }

    public synchronized void noteApp(String pkg) { if (pkg != null && !pkg.isEmpty()) app = pkg; }

    public synchronized void setGoal(String goal) { this.goal = goal; }

    // Only the live task can consume these user messages. Keep them out of state, logs and storage.
    public synchronized boolean steer(long owner, String text) {
        if (!active || taskId != owner || text == null || text.trim().isEmpty()) return false;
        String next = (steering.isEmpty() ? "" : steering + "\n") + text.trim();
        if (next.length() > 2000) return false;
        steering = next;
        inputEpoch++;
        lastCallAt = clock.now();
        return true;
    }

    public synchronized boolean needsReplan() {
        return !active || paused || !steering.isEmpty();
    }

    public synchronized String takeSteer(long owner) {
        if (!active || paused || taskId != owner) return "";
        String text = steering;
        steering = "";
        return text;
    }

    public synchronized void say(String status, String thought) {
        if (status != null) this.status = status;
        if (thought != null) this.thought = thought;
    }

    // ------------------------------------------------------------------ 授权

    public synchronized boolean attachConversation(String id, long owner, boolean full) {
        return attachConversation(id, owner, full, null);
    }

    public synchronized boolean attachConversation(String id, long owner, boolean full, ApprovalWriter writer) {
        if (!active || owner != taskId || id == null || id.isEmpty()) return false;
        if (conversation != null) return conversation.equals(id);
        conversation = id;
        approvalWriter = writer;
        setApproval(full ? "full" : "ask");
        return true;
    }

    public synchronized String approvalFor(String id) {
        return conversation != null && conversation.equals(id) ? approval : null;
    }

    public synchronized boolean changeApproval(String id, long owner, String mode) {
        if (approvalFor(id) == null || owner != taskId) return false;
        if (!"ask".equals(mode) && !"task".equals(mode) && !"full".equals(mode)) return false;
        setApproval(mode);
        return true;
    }

    // Called only for a confirmed ordinary action on our native overlay.
    public synchronized boolean allowConversation(long generation) {
        if (!active || lifecycle != generation || conversation == null || approvalWriter == null) return false;
        approvalWriter.rememberFull(conversation);
        setApproval("full");
        return true;
    }

    public synchronized void allowRound(long generation) {
        if (lifecycle == generation && conversation != null && !"full".equals(approval)) setApproval("task");
    }

    public synchronized boolean isConversation() { return conversation != null; }
    public synchronized boolean allowOrdinaryWrites() { return conversation != null && !"ask".equals(approval); }

    private static String grantKey(String pkg, String kind) { return (pkg == null ? "" : pkg) + "\u0000" + (kind == null ? "" : kind); }

    public synchronized boolean isApproved(String pkg) { return pkg != null && approved.contains(pkg); }

    public synchronized void approve(String pkg) { if (pkg != null) approved.add(pkg); }

    public synchronized void grant(String pkg, String kind) { grants.add(grantKey(pkg, kind)); }

    public synchronized boolean hasGrant(String pkg, String kind) { return grants.contains(grantKey(pkg, kind)); }

    public synchronized void waive() { waived = true; waivedAt = clock.now(); }

    public synchronized boolean isWaived() { return waived; }

    /** 网页确认「本轮允许」：批准这个应用 + 这类动作；策略是 task 档时整轮免确认。 */
    public synchronized void confirmForTask(String pkg, String reason, boolean waiveTask) {
        approve(pkg);
        grant(pkg, reason);
        if (waiveTask) waive();
    }

    // ------------------------------------------------------------------ 读

    public synchronized boolean isActive() { return active; }
    public synchronized boolean isPaused() { return paused; }
    public synchronized boolean isStopped() { return clock.now() < stoppedUntil; }
    public synchronized boolean isInterrupted() { return interrupted; }
    public synchronized String stopReason() { return stopReason; }
    public synchronized StopSource stopSource() { return stopSource; }
    public synchronized long taskId() { return taskId; }
    public synchronized String app() { return app; }
    public synchronized String goal() { return goal; }
    public synchronized String status() { return status; }
    public synchronized String thought() { return thought; }
    public synchronized long lifecycle() { return lifecycle; }

    /** 网页层任务岛：{active,paused,stopped,stopReason,status,thought,app,taskId,steps:[{tool,app,summary}]} */
    public synchronized Map<String, Object> stateMap() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("active", Boolean.valueOf(active));
        m.put("paused", Boolean.valueOf(paused));
        m.put("stopped", Boolean.valueOf(isStopped()));
        m.put("stopReason", stopReason == null ? "" : stopReason);
        m.put("status", status == null ? "" : status);
        m.put("thought", thought == null ? "" : thought);
        m.put("app", app == null ? "" : app);
        m.put("goal", goal == null ? "" : goal);
        m.put("taskId", Long.valueOf(active ? taskId : 0L));
        m.put("inputEpoch", Long.valueOf(inputEpoch));
        m.put("steeringPending", Boolean.valueOf(!steering.isEmpty()));
        m.put("interrupted", Boolean.valueOf(interrupted));
        m.put("approval", isConversation() ? approval : "ask");
        m.put("waived", Boolean.valueOf(isConversation() ? allowOrdinaryWrites() : waived));
        m.put("stopSource", stopSource == null ? "" : stopSource.name());
        List<Map<String, Object>> steps = new ArrayList<Map<String, Object>>();
        List<ActionLog.Entry> entries = log.entries(20);
        for (int i = 0; i < entries.size(); i++) steps.add(entries.get(i).toMap());
        m.put("steps", steps);
        return m;
    }

    public synchronized void log(String tool, String app, String summary, String decision) {
        log.add(new ActionLog.Entry(clock.now(), tool, app, summary, decision));
    }

    public synchronized List<ActionLog.Entry> recentSteps(int limit) { return log.entries(limit); }

    /** 任务岛步骤清单：只留动作名 / 应用 / 一句摘要，不留屏幕文字。 */
    public static final class ActionLog {
        public static final class Entry {
            public final long time;
            public final String tool, app, summary, decision;

            public Entry(long time, String tool, String app, String summary, String decision) {
                this.time = time; this.tool = tool; this.app = app; this.summary = summary; this.decision = decision;
            }

            public Map<String, Object> toMap() {
                Map<String, Object> m = new LinkedHashMap<String, Object>();
                m.put("tool", tool == null ? "" : tool);
                m.put("app", app == null ? "" : app);
                m.put("summary", summary == null ? "" : summary);
                m.put("decision", decision == null ? "" : decision);
                m.put("time_ms", Long.valueOf(time));
                return m;
            }
        }

        private final int capacity;
        private final List<Entry> items = new ArrayList<Entry>();

        public ActionLog(int capacity) { this.capacity = capacity; }

        public synchronized void add(Entry e) {
            if (e == null) return;
            items.add(e);
            while (items.size() > capacity) items.remove(0);
        }

        /** 倒序（最近在前）。 */
        public synchronized List<Entry> entries(int limit) {
            List<Entry> out = new ArrayList<Entry>();
            for (int i = items.size() - 1; i >= 0 && out.size() < limit; i--) out.add(items.get(i));
            return out;
        }

        public synchronized void clear() { items.clear(); }
    }
}
