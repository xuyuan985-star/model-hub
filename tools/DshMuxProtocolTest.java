package app.modelhub.dsh;

import org.json.JSONArray;
import org.json.JSONObject;

/** Pure JVM unit tests for DshMuxProtocol wire builders, parsers and outcome helpers. */
public final class DshMuxProtocolTest {
    private static int checks = 0;

    private static void check(boolean ok, String msg) {
        checks++;
        if (!ok) throw new AssertionError(msg);
    }

    private static void eq(Object expected, Object actual, String msg) {
        checks++;
        if (expected == null ? actual != null : !expected.equals(actual))
            throw new AssertionError(msg + " expected=" + expected + " actual=" + actual);
    }

    private static void hasOnlyKeys(JSONObject o, String... keys) {
        check(o != null, "object non-null");
        eq(Integer.valueOf(keys.length), Integer.valueOf(o.length()), "key count");
        for (int i = 0; i < keys.length; i++) check(o.has(keys[i]), "has key " + keys[i]);
    }

    public static void main(String[] args) throws Exception {
        check(!System.getProperty("java.vm.name", "").contains("Dalvik"), "runs on pure JVM");
        testFrames();
        testParseAndAccessors();
        testOutcomes();
        testApprovalHelpers();
        System.out.println("DshMuxProtocolTest OK: " + checks + " assertions passed");
    }

    private static void testFrames() throws Exception {
        JSONObject args = new JSONObject().put("request", new JSONObject().put("sessionId", "s1"));
        JSONObject open = DshMuxProtocol.openFrame("st-1", "session/follow", args);
        hasOnlyKeys(open, "type", "streamId", "endpoint", "payload");
        eq("open", open.getString("type"), "open type");
        eq("st-1", open.getString("streamId"), "open streamId");
        eq("session/follow", open.getString("endpoint"), "open endpoint");
        JSONObject payload = open.getJSONObject("payload");
        hasOnlyKeys(payload, "args");
        check(payload.getJSONObject("args") == args, "open payload.args is exact args object");

        JSONObject emptyArgs = new JSONObject();
        JSONObject evOpen = DshMuxProtocol.openFrame("ev-stream", "$events", emptyArgs);
        eq("$events", evOpen.getString("endpoint"), "$events endpoint");
        eq(Integer.valueOf(0), Integer.valueOf(evOpen.getJSONObject("payload").getJSONObject("args").length()), "$events args empty");

        JSONObject nullArgsOpen = DshMuxProtocol.openFrame("st-2", "e", null);
        check(nullArgsOpen.getJSONObject("payload").optJSONObject("args") != null, "null args becomes {} object");

        JSONObject val = new JSONObject().put("k", 1);
        JSONObject item = DshMuxProtocol.itemFrame("st-1", val);
        hasOnlyKeys(item, "type", "streamId", "value");
        eq("item", item.getString("type"), "item type");
        check(item.get("value") == val, "item value identity preserved");

        JSONObject arrItem = DshMuxProtocol.itemFrame("st-1", new JSONArray().put("a").put(2));
        check(arrItem.get("value") instanceof JSONArray, "item value array preserved");
        JSONObject nullItem = DshMuxProtocol.itemFrame("st-1", null);
        check(nullItem.get("value") == JSONObject.NULL, "null value encoded as JSON null");

        JSONObject end = DshMuxProtocol.endFrame("st-9");
        hasOnlyKeys(end, "type", "streamId");
        eq("end", end.getString("type"), "end type");
        eq("st-9", end.getString("streamId"), "end streamId");

        JSONObject cancel = DshMuxProtocol.cancelFrame("st-9");
        hasOnlyKeys(cancel, "type", "streamId");
        eq("cancel", cancel.getString("type"), "cancel type");
        eq("st-9", cancel.getString("streamId"), "cancel streamId");
    }

    private static void testParseAndAccessors() throws Exception {
        JSONObject src = DshMuxProtocol.itemFrame("s-42", "text-payload");
        String text = DshMuxProtocol.encode(src);
        check(text.startsWith("{"), "encode produces JSON object text");
        JSONObject parsed = DshMuxProtocol.parseFrame(text);
        check(parsed != null, "parse valid frame");
        eq("item", DshMuxProtocol.frameType(parsed), "frameType");
        eq("s-42", DshMuxProtocol.streamIdOf(parsed), "streamIdOf");
        eq("text-payload", DshMuxProtocol.valueOf(parsed), "valueOf string");

        check(DshMuxProtocol.parseFrame(null) == null, "null parse -> null");
        check(DshMuxProtocol.parseFrame("") == null, "empty parse -> null");
        check(DshMuxProtocol.parseFrame("   ") == null, "blank parse -> null");
        check(DshMuxProtocol.parseFrame("{not json") == null, "invalid json -> null");
        check(DshMuxProtocol.parseFrame("[1,2,3]") == null, "array json -> null");
        check(DshMuxProtocol.parseFrame("123") == null, "number json -> null");
        check(DshMuxProtocol.parseFrame("\"str\"") == null, "string json -> null");
        check(DshMuxProtocol.parseFrame("true") == null, "bool json -> null");
        check(DshMuxProtocol.parseFrame("null") == null, "json null -> null");

        eq("", DshMuxProtocol.frameType(null), "null frameType safe");
        eq("", DshMuxProtocol.streamIdOf(null), "null streamIdOf safe");
        check(DshMuxProtocol.valueOf(null) == null, "null valueOf safe");

        JSONObject nullVal = DshMuxProtocol.parseFrame("{\"type\":\"item\",\"streamId\":\"x\",\"value\":null}");
        check(nullVal != null, "explicit null value frame parses");
        check(DshMuxProtocol.valueOf(nullVal) == JSONObject.NULL, "valueOf returns JSONObject.NULL for JSON null");
        check(DshMuxProtocol.unwrap(JSONObject.NULL) == null, "unwrap NULL -> null");
        eq("abc", DshMuxProtocol.unwrap("abc"), "unwrap value unchanged");
        eq("fb", DshMuxProtocol.optString(new JSONObject().put("k", JSONObject.NULL), "k", "fb"), "optString NULL fallback");
    }

    private static void testOutcomes() throws Exception {
        JSONObject next = DshMuxProtocol.outcomeNext();
        hasOnlyKeys(next, "kind");
        eq("next", next.getString("kind"), "outcomeNext kind");

        JSONObject allow = DshMuxProtocol.outcomeAllowOnce();
        hasOnlyKeys(allow, "kind", "value");
        eq("result", allow.getString("kind"), "allow kind");
        eq("allowed-once", allow.getString("value"), "allow value");

        JSONObject rej = DshMuxProtocol.outcomeReject();
        hasOnlyKeys(rej, "kind", "value");
        eq("result", rej.getString("kind"), "reject kind");
        eq("rejected", rej.getString("value"), "reject value");

        JSONObject ai1 = DshMuxProtocol.answerItem("q1", new JSONArray().put("opt-a").put("opt-b"), null);
        hasOnlyKeys(ai1, "id", "selected");
        check(!ai1.has("custom"), "custom null -> no custom key");
        eq(Integer.valueOf(2), Integer.valueOf(ai1.getJSONArray("selected").length()), "selected options kept");

        JSONObject ai2 = DshMuxProtocol.answerItem("q2", new JSONArray().put("must-be-cleared"), "custom text");
        hasOnlyKeys(ai2, "id", "selected", "custom");
        eq(Integer.valueOf(0), Integer.valueOf(ai2.getJSONArray("selected").length()), "custom non-null -> selected must be empty");
        eq("custom text", ai2.getString("custom"), "custom text preserved");

        JSONObject ai3 = DshMuxProtocol.answerItem("q3", new JSONArray().put("must-clear-empty-str"), "");
        hasOnlyKeys(ai3, "id", "selected", "custom");
        eq(Integer.valueOf(0), Integer.valueOf(ai3.getJSONArray("selected").length()), "empty-string custom non-null still empties selected");

        JSONArray answers = new JSONArray().put(ai1).put(ai2);
        JSONObject oq = DshMuxProtocol.outcomeQuestion(answers);
        hasOnlyKeys(oq, "kind", "value");
        eq("result", oq.getString("kind"), "outcomeQuestion kind");
        JSONObject valObj = oq.getJSONObject("value");
        hasOnlyKeys(valObj, "answers");
        eq(Integer.valueOf(2), Integer.valueOf(valObj.getJSONArray("answers").length()), "answers array length");

        JSONObject r1 = DshMuxProtocol.outcomeRejected("declined", null);
        hasOnlyKeys(r1, "kind", "error");
        eq("rejected", r1.getString("kind"), "rejected kind");
        JSONObject e1 = r1.getJSONObject("error");
        hasOnlyKeys(e1, "name", "message");
        eq("UserQuestionError", e1.getString("name"), "UserQuestionError name");
        eq("declined", e1.getString("message"), "declined message");

        JSONObject r2 = DshMuxProtocol.outcomeRejected("timed out", "ASK_TIMED_OUT");
        hasOnlyKeys(r2, "kind", "error");
        JSONObject e2 = r2.getJSONObject("error");
        hasOnlyKeys(e2, "name", "message", "code");
        eq("ASK_TIMED_OUT", e2.getString("code"), "timeout code present");

        JSONObject r3 = DshMuxProtocol.outcomeRejected("m", "");
        hasOnlyKeys(r3.getJSONObject("error"), "name", "message");
        JSONObject[] all = {next, allow, rej, oq, r1, r2};
        for (int i = 0; i < all.length; i++) {
            JSONObject rt = DshMuxProtocol.parseFrame(all[i].toString());
            check(rt != null, "outcome JSON round-trip");
        }
    }

    private static void testApprovalHelpers() {
        eq("tool", DshMuxProtocol.approvalToolName(null), "default tool on null");
        eq("tool", DshMuxProtocol.approvalToolName(new JSONObject()), "default tool on empty");
        eq("bash", DshMuxProtocol.approvalToolName(new JSONObject().put("toolName", "bash")), "explicit toolName");

        JSONObject req = new JSONObject()
                .put("reason", "raw reason")
                .put("displayReason", new JSONObject().put("zh", "中文原因").put("en", "English reason"));
        eq("中文原因", DshMuxProtocol.approvalReason(req), "zh displayReason first");
        JSONObject req2 = new JSONObject()
                .put("reason", "raw reason")
                .put("displayReason", new JSONObject().put("en", "English reason"));
        eq("English reason", DshMuxProtocol.approvalReason(req2), "en fallback when zh missing");
        JSONObject req3 = new JSONObject()
                .put("reason", "raw reason")
                .put("displayReason", new JSONObject().put("zh", JSONObject.NULL));
        eq("raw reason", DshMuxProtocol.approvalReason(req3), "reason fallback");
        eq("", DshMuxProtocol.approvalReason(new JSONObject()), "empty string fallback");
        eq("", DshMuxProtocol.approvalReason(null), "null req safe");

        check(DshMuxProtocol.isEventStreamInvalidMessage("typert gateway: Remote event result identifies no active event stream"), "stale literal detected");
        check(!DshMuxProtocol.isEventStreamInvalidMessage("network timeout"), "unrelated error false");
        check(!DshMuxProtocol.isEventStreamInvalidMessage(null), "null msg false");

        check(DshMuxProtocol.isKnownWaterfall("approval/request"), "approval/request known");
        check(DshMuxProtocol.isKnownWaterfall("user-questions/request"), "user-questions/request known");
        check(!DshMuxProtocol.isKnownWaterfall("userQuestions"), "bare userQuestions not waterfall name");
        check(!DshMuxProtocol.isKnownWaterfall("custom/event"), "unknown waterfall not known");
    }
}