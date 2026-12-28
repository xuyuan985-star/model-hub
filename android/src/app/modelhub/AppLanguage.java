package app.modelhub;

import org.json.JSONObject;

/** Mirrors the WebView preference. Never keep the settings object or user strings. */
public final class AppLanguage {
    private static volatile boolean english;

    private AppLanguage() {}

    static void sync(String json) {
        try {
            english = json != null && "en".equals(new JSONObject(json).optString("language"));
        } catch (Exception ignored) {
            english = false;
        }
    }

    public static String text(String zh, String en) {
        return english ? en : zh;
    }

    static String approval(String label) {
        if (!english || label == null) return label;
        switch (label) {
            case "取消": return "Cancel";
            case "应用": return "Apply";
            case "应用并继续": return "Apply and continue";
            case "每步询问": return "Ask each time";
            case "Full · 本会话": return "Full · this chat";
            case "只允许本轮": return "This task only";
            case "每次敏感操作都单独弹窗询问，确认后才执行": return "Ask before every sensitive action.";
            case "本会话普通步骤免确认，敏感操作仍会询问": return "Allow routine steps in this chat. Sensitive actions still need approval.";
            case "仅本轮普通操作免确认，任务结束自动恢复": return "Allow routine steps until this task ends.";
            case "仅本轮普通操作免确认": return "Routine steps allowed for this task only.";
            case "本会话已开启 Full，敏感操作仍会询问": return "Full access in this chat. Sensitive actions still need approval.";
            case "已恢复每步询问": return "Set to ask each time.";
            case "本轮任务已结束，审批未更改": return "The task ended. Approval settings are unchanged.";
            default: return label;
        }
    }
}
