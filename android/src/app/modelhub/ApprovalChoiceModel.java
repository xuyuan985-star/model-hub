package app.modelhub;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Pure Java model for the native phone-approval picker.
 * No android.* or View/Dialog dependencies so desktop JVM tests can run it directly.
 */
public final class ApprovalChoiceModel {
    public static final String MODE_ASK = "ask";
    public static final String MODE_FULL = "full";
    public static final String MODE_TASK = "task";

    public static final String FAILURE_TOAST = "本轮任务已结束，审批未更改";
    public static final String BASELINE_NOTE =
            "Full 仅对当前会话生效。单独允许过的同一应用查询、打开或本机查找和点数字可以复用。";

    public static final class Option {
        public final String mode;
        public final String label;
        public final String desc;

        public Option(String mode, String label, String desc) {
            this.mode = mode;
            this.label = label;
            this.desc = desc;
        }
    }

    /** Pure result of applying the chosen mode once ConversationApprovals.choose succeeds. */
    public static final class Decision {
        public final String chatId;
        public final String mode;
        public final String resumePendingId;
        public final String toastText;
        public final String successToast;
        public final String failureToast;
        public final boolean refreshApproval;

        private Decision(String chatId, String mode, String resumePendingId, String toastText) {
            this.chatId = chatId == null ? "" : chatId;
            this.mode = mode;
            this.resumePendingId = resumePendingId;
            this.toastText = toastText;
            this.successToast = toastText;
            this.failureToast = FAILURE_TOAST;
            this.refreshApproval = true;
        }

        private Decision(String chatId, String mode, String resumePendingId, String toastText, boolean refreshApproval) {
            this.chatId = chatId;
            this.mode = mode;
            this.resumePendingId = resumePendingId == null ? "" : resumePendingId;
            this.toastText = toastText;
            this.successToast = toastForMode(mode);
            this.failureToast = FAILURE_TOAST;
            this.refreshApproval = refreshApproval;
        }
    }

    private final String chatId;
    private final boolean active;
    private final String initialCurrentMode;
    private final List<Option> options;
    private String selectedMode;
    private boolean fullAcknowledged;

    private ApprovalChoiceModel(String chatId, boolean active, String currentMode, boolean fullAcknowledged) {
        this.chatId = chatId == null ? "" : chatId;
        this.active = active;
        this.initialCurrentMode = currentMode;
        List<Option> list = new ArrayList<Option>();
        list.add(new Option(MODE_ASK, "每步询问", "每次敏感操作都单独弹窗询问，确认后才执行"));
        list.add(new Option(MODE_FULL, "Full · 本会话", "本会话普通步骤免确认，敏感操作仍会询问"));
        if (active) {
            list.add(new Option(MODE_TASK, "只允许本轮", "仅本轮普通操作免确认，任务结束自动恢复"));
        }
        this.options = Collections.unmodifiableList(list);
        this.selectedMode = containsMode(currentMode) ? currentMode : MODE_ASK;
        this.fullAcknowledged = fullAcknowledged;
    }

    public static ApprovalChoiceModel create(String chatId, boolean active, String currentMode, boolean fullAcknowledged) {
        return new ApprovalChoiceModel(chatId, active, currentMode, fullAcknowledged);
    }

    public String getChatId() { return chatId; }
    public boolean isActive() { return active; }
    public String getCurrentMode() { return initialCurrentMode; }
    public List<Option> getOptions() { return options; }
    public List<Option> options() { return options; }

    public boolean containsMode(String mode) {
        if (mode == null) return false;
        for (int i = 0; i < options.size(); i++) {
            if (mode.equals(options.get(i).mode)) return true;
        }
        return false;
    }

    public String getSelectedMode() { return selectedMode; }

    /** Ignores null, unknown, or unavailable modes (e.g. task when no task is active). */
    public void setSelectedMode(String mode) {
        if (containsMode(mode)) selectedMode = mode;
    }

    public boolean isFullAcknowledged() { return fullAcknowledged; }
    public void setFullAcknowledged(boolean value) { fullAcknowledged = value; }

    /** Full requires explicit risk acknowledgement only when moving from a non-Full mode. */
    public boolean requiresFullAck() {
        return MODE_FULL.equals(selectedMode) && !MODE_FULL.equals(initialCurrentMode);
    }

    public boolean isConfirmEnabled() {
        return !requiresFullAck() || fullAcknowledged;
    }

    public String warningText() {
        String body;
        if (MODE_FULL.equals(selectedMode)) {
            body = "本会话内普通步骤免确认；敏感操作、坐标点击和系统按键仍会单独确认。切回询问将清除已记住的单次允许。";
        } else if (MODE_TASK.equals(selectedMode)) {
            body = "仅当前这一轮任务的普通操作免确认，任务结束后自动恢复；敏感操作始终单独确认。";
        } else {
            body = "每次敏感操作都会单独询问你。";
        }
        return body + "\n" + BASELINE_NOTE;
    }

    public Decision buildDecision(boolean taskActive, String pendingId) {
        return forMode(selectedMode, taskActive, pendingId);
    }

    public static Decision forMode(String mode, boolean taskActive, String pendingId) {
        String m = isKnownMode(mode) ? mode : MODE_ASK;
        return new Decision(null, m, computeResume(taskActive, m, pendingId), toastForMode(m));
    }

    /** Pure result decision after ConversationApprovals.choose returns chosen (or throws). */
    public static Decision forResult(boolean chosen, String mode, boolean taskActive, String pendingId) {
        String m = isKnownMode(mode) ? mode : MODE_ASK;
        if (!chosen) return new Decision(null, m, "", FAILURE_TOAST, false);
        return new Decision(null, m, computeResume(taskActive, m, pendingId), toastForMode(m), true);
    }

    public Decision buildDecision(String chatId, boolean taskActive, String pendingId) {
        Decision base = forMode(selectedMode, taskActive, pendingId);
        return new Decision(chatId, base.mode, base.resumePendingId, base.toastText);
    }

    public static String computeResume(boolean taskActive, String mode, String pendingId) {
        boolean nonAsk = MODE_FULL.equals(mode) || MODE_TASK.equals(mode);
        return taskActive && nonAsk && pendingId != null && pendingId.matches("[0-9a-f]{32}") ? pendingId : "";
    }

    public static String toastForMode(String mode) {
        if (MODE_TASK.equals(mode)) return "仅本轮普通操作免确认";
        if (MODE_FULL.equals(mode)) return "本会话已开启 Full，敏感操作仍会询问";
        return "已恢复每步询问";
    }

    public static String failureToast() { return FAILURE_TOAST; }

    public static boolean isKnownMode(String mode) {
        return MODE_ASK.equals(mode) || MODE_FULL.equals(mode) || MODE_TASK.equals(mode);
    }

    /** Pure freshness check used for real touch timestamps recorded on native dialog views. */
    public static boolean isRecentTouch(long nowMs, long lastTouchMs, long windowMs) {
        return lastTouchMs > 0L && windowMs >= 0L && nowMs >= lastTouchMs && nowMs - lastTouchMs <= windowMs;
    }
}