package app.modelhub.dsh;

import org.json.JSONArray;
import org.json.JSONTokener;
import org.json.JSONException;
import org.json.JSONObject;

/** Pure JSON builders/parsers for the DSH remote mux wire protocol. No Android or OkHttp types. */
public final class DshMuxProtocol {
    public static final String EVENTS_ENDPOINT = "$events";
    public static final String EVENTS_RESULT_METHOD = "$events/result";
    public static final String EVENT_APPROVAL_REQUEST = "approval/request";
    public static final String EVENT_USER_QUESTIONS_REQUEST = "user-questions/request";
    public static final String STALE_EVENT_STREAM_MESSAGE = "identifies no active event stream";

    private DshMuxProtocol() {}

    public static JSONObject openFrame(String streamId, String endpoint, JSONObject args) {
        JSONObject frame = new JSONObject();
        put(frame, "type", "open");
        put(frame, "streamId", streamId);
        put(frame, "endpoint", endpoint);
        JSONObject payload = new JSONObject();
        put(payload, "args", args != null ? args : new JSONObject());
        put(frame, "payload", payload);
        return frame;
    }

    public static JSONObject itemFrame(String streamId, Object value) {
        JSONObject frame = new JSONObject();
        put(frame, "type", "item");
        put(frame, "streamId", streamId);
        put(frame, "value", value != null ? value : JSONObject.NULL);
        return frame;
    }

    public static JSONObject endFrame(String streamId) {
        JSONObject frame = new JSONObject();
        put(frame, "type", "end");
        put(frame, "streamId", streamId);
        return frame;
    }

    public static JSONObject cancelFrame(String streamId) {
        JSONObject frame = new JSONObject();
        put(frame, "type", "cancel");
        put(frame, "streamId", streamId);
        return frame;
    }

    public static String encode(JSONObject frame) {
        return frame == null ? "{}" : frame.toString();
    }

    /** Returns the parsed JSON object, or null for null/empty/malformed/non-object input. */
    public static JSONObject parseFrame(String text) {
        if (text == null || text.isEmpty()) return null;
        try {
            Object parsed = new JSONTokener(text).nextValue();
            return parsed instanceof JSONObject ? (JSONObject) parsed : null;
        } catch (Exception e) {
            return null;
        }
    }

    public static String frameType(JSONObject f) {
        return f == null ? "" : optString(f, "type", "");
    }

    public static String streamIdOf(JSONObject f) {
        return f == null ? "" : optString(f, "streamId", "");
    }

    /** Raw frame value: JSONObject, JSONArray, String, Number, Boolean, JSONObject.NULL, or null if absent. */
    public static Object valueOf(JSONObject f) {
        return f == null ? null : f.opt("value");
    }

    /** Converts org.json sentinel JSONObject.NULL to Java null. */
    public static Object unwrap(Object value) {
        return value == JSONObject.NULL ? null : value;
    }

    public static JSONObject outcomeNext() {
        JSONObject o = new JSONObject();
        put(o, "kind", "next");
        return o;
    }

    public static JSONObject outcomeAllowOnce() {
        JSONObject o = new JSONObject();
        put(o, "kind", "result");
        put(o, "value", "allowed-once");
        return o;
    }

    public static JSONObject outcomeReject() {
        JSONObject o = new JSONObject();
        put(o, "kind", "result");
        put(o, "value", "rejected");
        return o;
    }

    public static JSONObject outcomeQuestion(JSONArray answers) {
        JSONObject inner = new JSONObject();
        put(inner, "answers", answers != null ? answers : new JSONArray());
        JSONObject o = new JSONObject();
        put(o, "kind", "result");
        put(o, "value", inner);
        return o;
    }

    /** One QuestionAnswer: custom != null clears selected to [] and adds custom; custom == null omits custom. */
    public static JSONObject answerItem(String id, JSONArray selected, String custom) {
        JSONObject item = new JSONObject();
        put(item, "id", id);
        if (custom != null) {
            put(item, "selected", new JSONArray());
            put(item, "custom", custom);
        } else {
            put(item, "selected", selected != null ? selected : new JSONArray());
        }
        return item;
    }

    public static JSONObject outcomeRejected(String message, String code) {
        JSONObject error = new JSONObject();
        put(error, "name", "UserQuestionError");
        put(error, "message", message != null ? message : "declined");
        if (code != null && !code.isEmpty()) put(error, "code", code);
        JSONObject o = new JSONObject();
        put(o, "kind", "rejected");
        put(o, "error", error);
        return o;
    }

    public static String approvalToolName(JSONObject req) {
        String name = req != null ? optString(req, "toolName", "") : "";
        return name.isEmpty() ? "tool" : name;
    }

    /** Localized display reason: displayReason.zh -> displayReason.en -> reason -> "" (never null). */
    public static String approvalReason(JSONObject req) {
        if (req == null) return "";
        JSONObject display = req.optJSONObject("displayReason");
        String zh = display != null ? optString(display, "zh", "") : "";
        if (!zh.isEmpty()) return zh;
        String en = display != null ? optString(display, "en", "") : "";
        if (!en.isEmpty()) return en;
        return optString(req, "reason", "");
    }

    public static boolean isEventStreamInvalidMessage(String msg) {
        return msg != null && msg.contains(STALE_EVENT_STREAM_MESSAGE);
    }

    public static boolean isKnownWaterfall(String event) {
        return EVENT_APPROVAL_REQUEST.equals(event) || EVENT_USER_QUESTIONS_REQUEST.equals(event);
    }

    /** Null-safe string getter consistent across Android org.json and desktop json.jar. */
    public static String optString(JSONObject obj, String key, String fallback) {
        if (obj == null || key == null) return fallback;
        Object v = obj.opt(key);
        return v instanceof String ? (String) v : fallback;
    }

    public static void put(JSONObject obj, String key, Object value) {
        try {
            obj.put(key, value != null ? value : JSONObject.NULL);
        } catch (Exception ignored) {
        }
    }

    public static void add(JSONArray array, Object value) {
        array.put(value != null ? value : JSONObject.NULL);
    }
}