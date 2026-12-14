package app.modelhub.phone.core;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 操作记录，照 dsh-Go 的 trace/PhoneTrace.kt。纯 Java 8。
 * 只存动作清单与时间：工具名、起止、结果、是否带图、步骤数。**不存参数、不存屏幕文字、不存图片。**
 */
public final class PhoneTrace {
    public static final int MAX_CALLS = 1000;
    public static final int MAX_WAITS = 2000;
    public static final int MAX_STEPS_PER_TASK = 2000;
    private static final int MAX_TASKS = 40;
    private static final String STORE_NAME = "phone-trace.json";

    private static final Set<String> TOOLS = new HashSet<String>(Arrays.asList(
            "apps", "open", "intent", "calendar_list", "notify", "clipboard", "screen", "collect",
            "tap", "type", "scroll", "key", "tap_xy", "handoff", "android_shell", "diagnostics",
            "replay", "run", "task"));

    public static final class Call {
        public String tool = "unknown";
        public long startMs, endMs, userWaitMs;
        public String outcome = "success";
        public int responseChars;
        public boolean hasImage;
        public int steps;
        public boolean stepsTruncated;

        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("tool", tool);
            m.put("start_ms", Long.valueOf(startMs));
            m.put("end_ms", Long.valueOf(endMs));
            m.put("user_wait_ms", Long.valueOf(userWaitMs));
            m.put("outcome", outcome);
            m.put("response_chars", Integer.valueOf(responseChars));
            m.put("has_image", Boolean.valueOf(hasImage));
            m.put("steps", new ArrayList<Object>());
            m.put("steps_truncated", Boolean.valueOf(stepsTruncated));
            return m;
        }
    }

    public static final class Task {
        public long taskId;
        public long startMs, endMs, userWaitMs;
        public boolean completed;
        public boolean callsTruncated, waitsTruncated;
        public final List<Call> calls = new ArrayList<Call>();

        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("schema_version", Integer.valueOf(1));
            m.put("source", "runtime_counter");
            m.put("clock", "android_elapsed_realtime");
            m.put("task_id", Long.valueOf(taskId));
            m.put("start_ms", Long.valueOf(startMs));
            m.put("end_ms", Long.valueOf(endMs));
            m.put("completed", Boolean.valueOf(completed));
            m.put("user_wait_ms", Long.valueOf(userWaitMs));
            m.put("call_count", Integer.valueOf(calls.size()));
            m.put("calls_truncated", Boolean.valueOf(callsTruncated));
            m.put("waits_truncated", Boolean.valueOf(waitsTruncated));
            List<Object> out = new ArrayList<Object>();
            for (int i = 0; i < calls.size(); i++) out.add(calls.get(i).toMap());
            m.put("calls", out);
            return m;
        }
    }

    private final PhoneStore store;
    private final List<Task> tasks = new ArrayList<Task>();
    private Task current;
    private int totalCalls;
    private int totalWaits;

    public PhoneTrace(PhoneStore store) { this.store = store; }

    public static String toolName(String name) {
        return name != null && TOOLS.contains(name) ? name : "unknown";
    }

    /** 开始一轮；taskId 复用 PhoneTasks 的编号。 */
    public synchronized void beginTask(long taskId, long nowMs) {
        if (current != null) endTask(nowMs, false);
        current = new Task();
        current.taskId = taskId;
        current.startMs = nowMs;
    }

    public synchronized boolean hasTask() { return current != null; }

    public synchronized Call beginCall(String tool, long nowMs) {
        if (current == null) beginTask(0L, nowMs);
        if (totalCalls >= MAX_CALLS) { current.callsTruncated = true; return null; }
        totalCalls++;
        Call c = new Call();
        c.tool = toolName(tool);
        c.startMs = nowMs;
        current.calls.add(c);
        return c;
    }

    public synchronized void endCall(Call c, long nowMs, String outcome, int responseChars, boolean hasImage, long userWaitMs) {
        if (c == null) return;
        c.endMs = nowMs;
        c.outcome = outcome == null ? "error" : outcome;
        c.responseChars = responseChars;
        c.hasImage = hasImage;
        c.userWaitMs = userWaitMs;
        if (current != null) current.userWaitMs += userWaitMs;
    }

    /** run 计划的步骤数（只存个数）。 */
    public synchronized void noteSteps(Call c, int steps) {
        if (c == null) return;
        c.steps = steps;
        if (steps > MAX_STEPS_PER_TASK) { c.steps = MAX_STEPS_PER_TASK; c.stepsTruncated = true; }
    }

    public synchronized void noteWait() {
        if (totalWaits >= MAX_WAITS) { if (current != null) current.waitsTruncated = true; return; }
        totalWaits++;
    }

    public synchronized void endTask(long nowMs, boolean completed) {
        if (current == null) return;
        current.endMs = nowMs;
        current.completed = completed;
        tasks.add(0, current);
        while (tasks.size() > MAX_TASKS) tasks.remove(tasks.size() - 1);
        current = null;
        persist();
    }

    /** {tasks:[{task_id,completed,start_ms,end_ms,user_wait_ms,calls_truncated,calls:[...]}]} */
    public synchronized String json() {
        Map<String, Object> root = new LinkedHashMap<String, Object>();
        List<Object> out = new ArrayList<Object>();
        for (int i = 0; i < tasks.size(); i++) out.add(tasks.get(i).toMap());
        if (current != null) out.add(0, current.toMap());
        root.put("tasks", out);
        return PhoneJson.write(root);
    }

    public synchronized int taskCount() { return tasks.size() + (current == null ? 0 : 1); }

    public synchronized int callCount() { return totalCalls; }

    private void persist() {
        if (store == null) return;
        store.write(STORE_NAME, json());
    }

    /** 启动时把上一轮留下的记录读回来（只读，不动当前轮）。 */
    public synchronized void restore() {
        if (store == null) return;
        String raw = store.read(STORE_NAME);
        Map<String, Object> root = PhoneJson.parseObject(raw);
        if (root == null) return;
        List<Object> list = PhoneJson.asArray(root.get("tasks"));
        if (list == null) return;
        tasks.clear();
        for (int i = 0; i < list.size() && i < MAX_TASKS; i++) {
            Map<String, Object> m = PhoneJson.asObject(list.get(i));
            if (m == null) continue;
            Task t = new Task();
            t.taskId = num(m.get("task_id"));
            t.startMs = num(m.get("start_ms"));
            t.endMs = num(m.get("end_ms"));
            t.userWaitMs = num(m.get("user_wait_ms"));
            t.completed = Boolean.TRUE.equals(m.get("completed"));
            t.callsTruncated = Boolean.TRUE.equals(m.get("calls_truncated"));
            t.waitsTruncated = Boolean.TRUE.equals(m.get("waits_truncated"));
            List<Object> calls = PhoneJson.asArray(m.get("calls"));
            if (calls != null) {
                for (int k = 0; k < calls.size(); k++) {
                    Map<String, Object> cm = PhoneJson.asObject(calls.get(k));
                    if (cm == null) continue;
                    Call c = new Call();
                    c.tool = cm.get("tool") instanceof String ? (String) cm.get("tool") : "unknown";
                    c.startMs = num(cm.get("start_ms"));
                    c.endMs = num(cm.get("end_ms"));
                    c.userWaitMs = num(cm.get("user_wait_ms"));
                    c.outcome = cm.get("outcome") instanceof String ? (String) cm.get("outcome") : "error";
                    c.responseChars = (int) num(cm.get("response_chars"));
                    c.hasImage = Boolean.TRUE.equals(cm.get("has_image"));
                    t.calls.add(c);
                }
            }
            tasks.add(t);
        }
    }

    private static long num(Object v) {
        if (v instanceof Long) return ((Long) v).longValue();
        if (v instanceof Integer) return ((Integer) v).intValue();
        if (v instanceof Double) return (long) ((Double) v).doubleValue();
        return 0L;
    }
}
