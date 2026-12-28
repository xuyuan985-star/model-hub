package app.modelhub.dsh;

import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import org.json.JSONArray;
import org.json.JSONObject;

/** Pure JVM state-machine tests for DshAgentBridge (no android.* class is ever touched). */
public final class DshAgentBridgeTest {
    private static final String SECRET = "sk-test-secret-123456";
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final String NL = "\n";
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

    private interface Cond { boolean ok() throws Exception; }

    private static void awaitUntil(Cond c, long timeoutMs, String msg) throws Exception {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (c.ok()) { checks++; return; }
            Thread.sleep(20L);
        }
        if (c.ok()) { checks++; return; }
        throw new AssertionError("timeout waiting for: " + msg);
    }

    // ------------------------------------------------------------ Fake Transport
    private static final class FakeConn implements DshAgentBridge.Transport.Connection {
        final String wsUrl;
        final String cookie;
        final DshAgentBridge.Transport.Listener listener;
        final List<String> sent = Collections.synchronizedList(new ArrayList<String>());
        final AtomicInteger closeCalls = new AtomicInteger();
        volatile boolean closedFlag = false;

        FakeConn(String wsUrl, String cookie, DshAgentBridge.Transport.Listener listener) {
            this.wsUrl = wsUrl;
            this.cookie = cookie;
            this.listener = listener;
        }

        @Override public boolean send(String text) {
            if (closedFlag) return false;
            sent.add(text);
            return true;
        }

        @Override public void close() {
            closeCalls.incrementAndGet();
            closedFlag = true;
        }

        List<JSONObject> frames() {
            List<JSONObject> out = new ArrayList<>();
            synchronized (sent) {
                for (String s : sent) {
                    JSONObject f = DshMuxProtocol.parseFrame(s);
                    if (f != null) out.add(f);
                }
            }
            return out;
        }

        List<JSONObject> opens(String endpoint) {
            List<JSONObject> out = new ArrayList<>();
            for (JSONObject f : frames()) {
                if ("open".equals(f.optString("type", "")) && endpoint.equals(f.optString("endpoint", ""))) out.add(f);
            }
            return out;
        }

        List<JSONObject> cancelsFor(String streamId) {
            List<JSONObject> out = new ArrayList<>();
            for (JSONObject f : frames()) {
                if ("cancel".equals(f.optString("type", "")) && streamId.equals(f.optString("streamId", ""))) out.add(f);
            }
            return out;
        }

        List<JSONObject> itemsFor(String streamId) {
            List<JSONObject> out = new ArrayList<>();
            for (JSONObject f : frames()) {
                if ("item".equals(f.optString("type", "")) && streamId.equals(f.optString("streamId", ""))) out.add(f);
            }
            return out;
        }

        void item(String streamId, Object value) {
            try {
                listener.onText(DshMuxProtocol.encode(DshMuxProtocol.itemFrame(streamId, value)));
            } catch (Exception e) { throw new AssertionError(e); }
        }

        void end(String streamId) {
            listener.onText(DshMuxProtocol.encode(DshMuxProtocol.endFrame(streamId)));
        }

        void error(String streamId, String message) {
            try {
                JSONObject f = new JSONObject().put("type", "error").put("streamId", streamId)
                        .put("error", new JSONObject().put("code", "stream_error").put("message", message));
                listener.onText(f.toString());
            } catch (Exception e) { throw new AssertionError(e); }
        }
    }

    private static final class FakeTransport implements DshAgentBridge.Transport {
        final List<FakeConn> conns = Collections.synchronizedList(new ArrayList<FakeConn>());
        final AtomicInteger openCalls = new AtomicInteger();

        @Override public DshAgentBridge.Transport.Connection open(String wsUrl, String cookieHeader, DshAgentBridge.Transport.Listener listener) {
            openCalls.incrementAndGet();
            FakeConn c = new FakeConn(wsUrl, cookieHeader, listener);
            conns.add(c);
            return c;
        }

        FakeConn last() {
            synchronized (conns) {
                check(!conns.isEmpty(), "at least one transport connection opened");
                return conns.get(conns.size() - 1);
            }
        }
    }

    // ------------------------------------------------------------ Fake HostAccess
    private static final class Reply {
        final Object value;
        final Exception error;
        Reply(Object value, Exception error) { this.value = value; this.error = error; }
    }

    private static final class FakeHost implements DshAgentBridge.HostAccess {
        final List<String> methods = Collections.synchronizedList(new ArrayList<String>());
        final List<JSONObject> argsList = Collections.synchronizedList(new ArrayList<JSONObject>());
        final Map<String, ConcurrentLinkedQueue<Reply>> scripts = new ConcurrentHashMap<String, ConcurrentLinkedQueue<Reply>>();
        final ConcurrentLinkedQueue<Long> describeRevisions = new ConcurrentLinkedQueue<Long>();
        final AtomicReference<JSONObject> safeDeleteArg = new AtomicReference<JSONObject>();
        volatile DshAgentBridge.ConnectionInfo info = new DshAgentBridge.ConnectionInfo(
                "http://127.0.0.1:23456", "ws://127.0.0.1:23456/api/remote.mux", "token=abc123");
        volatile int ensureCalls = 0;
        volatile int openWebUiCalls = 0;
        volatile long describeRevision = 7L;
        volatile String serviceKey = SECRET;
        volatile String serviceKeyError = null;
        volatile Exception validateBaseError = null;
        volatile String safeDeleteMode = "delete";
        volatile String safeDeleteError = null;
        volatile Runnable beforeEventsResultError = null;

        void script(String method, Object value) {
            queue(method).add(new Reply(value, null));
        }

        void scriptError(String method, Exception error) {
            queue(method).add(new Reply(null, error));
        }

        private ConcurrentLinkedQueue<Reply> queue(String method) {
            ConcurrentLinkedQueue<Reply> q = scripts.get(method);
            if (q == null) {
                q = new ConcurrentLinkedQueue<Reply>();
                scripts.put(method, q);
            }
            return q;
        }

        List<Integer> indicesOf(String method) {
            List<Integer> idx = new ArrayList<Integer>();
            synchronized (methods) {
                for (int i = 0; i < methods.size(); i++) if (method.equals(methods.get(i))) idx.add(Integer.valueOf(i));
            }
            return idx;
        }

        JSONObject nthArgs(String method, int n) {
            List<Integer> idx = indicesOf(method);
            if (n >= idx.size()) throw new AssertionError("missing nth RPC call " + method + " #" + n + " calls=" + idx.size());
            return argsList.get(idx.get(n).intValue());
        }

        int countArgsWith(String method, String key, String val) {
            int c = 0;
            for (Integer i : indicesOf(method)) {
                if (val.equals(argsList.get(i.intValue()).optString(key, null))) c++;
            }
            return c;
        }

        @Override public Object rpc(String method, JSONObject args) throws Exception {
            JSONObject a = args != null ? args : new JSONObject();
            methods.add(method);
            argsList.add(a);
            ConcurrentLinkedQueue<Reply> q = scripts.get(method);
            Reply r = q != null ? q.poll() : null;
            if (r != null) {
                if (r.error != null) {
                    if ("$events/result".equals(method) && beforeEventsResultError != null) {
                        Runnable hook = beforeEventsResultError;
                        beforeEventsResultError = null;
                        hook.run();
                    }
                    throw r.error;
                }
                return r.value;
            }
            if ("$events/result".equals(method)) return null;
            if ("settings/describe".equals(method)) {
                Long rev = describeRevisions.poll();
                long useRev = rev != null ? rev.longValue() : describeRevision;
                return new JSONObject().put("writable", true).put("namespaces", new JSONArray().put(
                        new JSONObject().put("ns", "llm-pi-ai").put("revision", useRev)
                                .put("value", new JSONObject().put("providers", new JSONObject()))));
            }
            if ("settings/mutate".equals(method)) return new JSONObject().put("revision", describeRevision + 1);
            if ("llm/discoverModels".equals(method)) {
                return new JSONArray()
                        .put(new JSONObject().put("id", "model-a").put("name", "Model A").put("contextWindow", 128000L))
                        .put(new JSONObject().put("id", "model-b").put("name", "Model B"));
            }
            if ("terminal/create".equals(method)) {
                JSONObject req = a.optJSONObject("request");
                String id = req != null ? req.optString("id", "t") : "t";
                return new JSONObject().put("id", id).put("title", "bash").put("state", "running")
                        .put("cols", req != null ? req.optInt("cols", 80) : 80)
                        .put("rows", req != null ? req.optInt("rows", 24) : 24);
            }
            if ("terminal/close".equals(method)) return null;
            if ("userQuestions/answer".equals(method)) return Boolean.TRUE;
            return new JSONObject().put("method", method).put("args", a);
        }

        @Override public DshAgentBridge.ConnectionInfo ensureConnection() throws Exception {
            ensureCalls++;
            return info;
        }

        @Override public void openWebUi() {
            openWebUiCalls++;
        }

        @Override public String resolveServiceKey(String serviceId, String base) throws Exception {
            if (serviceKeyError != null) throw new Exception(serviceKeyError);
            return serviceKey;
        }

        @Override public void validateServiceBase(String base) throws Exception {
            if (validateBaseError != null) throw validateBaseError;
            if (base == null || !base.startsWith("https://")) throw new IllegalArgumentException("must be https");
        }

        @Override public Object safeDelete(JSONObject args) throws Exception {
            safeDeleteArg.set(args);
            if (safeDeleteError != null) throw new Exception(safeDeleteError);
            return new JSONObject().put("ok", true).put("mode", safeDeleteMode);
        }
    }

    // ------------------------------------------------------------ Recording Sink & Callback
    private static final class Sink implements DshAgentBridge.EventSink {
        final List<JSONObject> events = Collections.synchronizedList(new ArrayList<JSONObject>());

        @Override public void emit(JSONArray batch) {
            for (int i = 0; i < batch.length(); i++) {
                JSONObject o = batch.optJSONObject(i);
                if (o != null) events.add(o);
            }
        }

        List<JSONObject> snapshot() {
            synchronized (events) { return new ArrayList<JSONObject>(events); }
        }

        JSONObject find(final String kind, final String field, final String fieldVal) {
            for (JSONObject o : snapshot()) {
                if (!kind.equals(o.optString("kind", null))) continue;
                if (field == null) return o;
                if (fieldVal.equals(o.optString(field, null))) return o;
            }
            return null;
        }

        JSONObject await(final String kind, final String field, final String fieldVal, long timeoutMs) throws Exception {
            final AtomicReference<JSONObject> found = new AtomicReference<JSONObject>();
            awaitUntil(new Cond() {
                @Override public boolean ok() {
                    JSONObject o = find(kind, field, fieldVal);
                    if (o == null) return false;
                    found.set(o);
                    return true;
                }
            }, timeoutMs, "event kind=" + kind + " " + field + "=" + fieldVal);
            return found.get();
        }

        String allText() {
            JSONArray arr = new JSONArray();
            for (JSONObject o : snapshot()) arr.put(o);
            return arr.toString();
        }

        void clear() {
            events.clear();
        }
    }

    private static final class Call implements DshAgentBridge.Callback {
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicInteger doneCount = new AtomicInteger();
        volatile Object value;
        volatile String error;

        @Override public void done(Object value, String error) {
            this.value = value;
            this.error = error;
            doneCount.incrementAndGet();
            latch.countDown();
        }

        Call await() throws Exception {
            check(latch.await(25, TimeUnit.SECONDS), "callback completed within 25s");
            Thread.sleep(25L);
            eq(Integer.valueOf(1), Integer.valueOf(doneCount.get()), "callback invoked exactly once");
            return this;
        }
    }

    private static final class Env implements AutoCloseable {
        final FakeTransport transport = new FakeTransport();
        final FakeHost host = new FakeHost();
        final Sink sink = new Sink();
        final DshAgentBridge bridge = new DshAgentBridge(transport, host, sink);
        final Map<String, String> eventsStreams = new ConcurrentHashMap<String, String>();

        Call call(String op, String argsJson) throws Exception {
            Call cb = new Call();
            bridge.request("w1", op, argsJson, cb);
            return cb.await();
        }

        Object ok(String op, String argsJson) throws Exception {
            Call cb = call(op, argsJson);
            check(cb.error == null, op + " expected success but got error=" + cb.error);
            return cb.value;
        }

        String fail(String op, String argsJson) throws Exception {
            Call cb = call(op, argsJson);
            check(cb.value == null, op + " expected null value on failure, got=" + cb.value);
            check(cb.error != null && !cb.error.isEmpty(), op + " expected non-empty error");
            return cb.error;
        }

        FakeConn connectReady(String clientId) throws Exception {
            return connectReady(clientId, "{}");
        }

        FakeConn connectReady(String clientId, String connectArgs) throws Exception {
            final int prevCount = transport.openCalls.get();
            Call cb = new Call();
            bridge.request("wc", "dsh_connect", connectArgs, cb);
            awaitUntil(new Cond() {
                @Override public boolean ok() { return transport.openCalls.get() > prevCount; }
            }, 10000, "transport.open called");
            FakeConn c = transport.last();
            eq("ws://127.0.0.1:23456/api/remote.mux", c.wsUrl, "wsUrl derived from origin");
            eq("token=abc123", c.cookie, "cookie header passed to WS handshake");
            c.listener.onOpen();
            awaitUntil(new Cond() {
                @Override public boolean ok() { return !c.opens("$events").isEmpty(); }
            }, 5000, "$events open frame sent after onOpen");
            JSONObject evOpen = c.opens("$events").get(0);
            String eventsStreamId = evOpen.getString("streamId");
            check(evOpen.getJSONObject("payload").has("args"), "events open payload wraps args");
            eq(Integer.valueOf(0), Integer.valueOf(evOpen.getJSONObject("payload").getJSONObject("args").length()), "events payload.args is empty");
            eventsStreams.put(clientId, eventsStreamId);
            JSONObject ready = new JSONObject().put("type", "ready").put("clientId", clientId)
                    .put("host", new JSONObject().put("home", "/root"));
            c.item(eventsStreamId, ready);
            cb.await();
            check(cb.error == null, "dsh_connect succeeded: " + cb.error);
            check(cb.value instanceof JSONObject, "dsh_connect returns JSONObject");
            JSONObject st = (JSONObject) cb.value;
            eq(Boolean.TRUE, st.get("ready"), "connect ready true");
            eq(Boolean.TRUE, st.get("connected"), "connect connected true");
            eq(clientId, st.getString("clientId"), "connect clientId");
            eq(Integer.valueOf(23456), Integer.valueOf(st.getInt("port")), "connect port");
            eq("http://127.0.0.1:23456", st.getString("origin"), "connect origin");
            return c;
        }

        @Override public void close() { bridge.close(); }
    }

    private static void deliverEvents(Env e, FakeConn c, String clientId, JSONObject value) {
        c.item(e.eventsStreams.get(clientId), value);
    }

    private static String objArgs(Object... kv) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i < kv.length; i += 2) o.put(String.valueOf(kv[i]), kv[i + 1]);
        } catch (Exception ex) { throw new AssertionError(ex); }
        return o.toString();
    }

    public static void main(String[] args) throws Exception {
        testInitialStateAndBadArgs();
        testConnectLifecycleAndEpochGuard();
        testDisconnectAndOpenWeb();
        testEmitWaterfallAndCancel();
        testWaterfallResultRetriesAndGeneration();
        testRpcWhitelistBlacklist();
        testHistoryRead();
        testFollowActivationUnfollowEnd();
        testQuestionAttachAnswerDetach();
        testImportServiceOrderKeyIsolation();
        testSharedService();
        testSetApiKeyContractAndRedaction();
        testTerminalContract();
        testSafeDeleteContract();
        testSafeDeleteReleasesConnectedStreams();
        testSafeDeleteUnconnectedStillCallsHost();
        testSafeDeleteHostErrorAfterCleanup();
        System.out.println("DshAgentBridgeTest OK: " + checks + " assertions passed");
    }

    private static void testInitialStateAndBadArgs() throws Exception {
        Env e = new Env();
        try {
            JSONObject st = (JSONObject) e.ok("dsh_state", "{}");
            eq(Boolean.FALSE, st.get("ready"), "initial ready false");
            eq(Boolean.FALSE, st.get("connected"), "initial connected false");
            eq("idle", st.getString("phase"), "initial phase idle");
            eq(Integer.valueOf(0), Integer.valueOf(st.getInt("generation")), "initial generation 0");
            eq("", st.getString("clientId"), "initial clientId empty");
            eq(Integer.valueOf(0), Integer.valueOf(st.getInt("port")), "initial port 0");
            eq("", st.getString("origin"), "initial origin empty");
            eq("", st.getString("lastError"), "initial lastError empty");
            e.fail("dsh_state", "{broken-json");
            e.fail("dsh_state", "[1,2]");
            e.fail("dsh_unknown_op", "{}");
            eq("事件流未就绪", e.fail("dsh_waterfall_result",
                    objArgs("eventId", "ev-x", "outcome", DshMuxProtocol.outcomeAllowOnce())),
                    "waterfall result without ready stream errors clearly");
        } finally { e.close(); }
    }

    private static void testConnectLifecycleAndEpochGuard() throws Exception {
        Env e = new Env();
        try {
            FakeConn c1 = e.connectReady("client-1");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.ensureCalls), "ensureConnection called once");
            JSONObject st1 = (JSONObject) e.ok("dsh_state", "{}");
            eq("ready", st1.getString("phase"), "phase ready after $events ready");
            eq(Integer.valueOf(1), Integer.valueOf(st1.getInt("generation")), "first generation is 1");

            JSONObject again = (JSONObject) e.ok("dsh_connect", "{}");
            eq(Boolean.TRUE, again.get("ready"), "idempotent connect ready");
            eq(Integer.valueOf(1), Integer.valueOf(e.transport.openCalls.get()), "no second WS opened");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.ensureCalls), "ensureConnection not called again");

            e.sink.clear();
            c1.listener.onClosed("remote bye");
            JSONObject closedEv = e.sink.await("mux-closed", null, null, 5000);
            eq("remote bye", closedEv.getString("reason"), "mux-closed reason");
            awaitUntil(new Cond() {
                @Override public boolean ok() throws Exception {
                    return !((JSONObject) e.ok("dsh_state", "{}")).getBoolean("connected");
                }
            }, 3000, "connected false after remote close");

            FakeConn c2 = e.connectReady("client-2");
            eq(Integer.valueOf(2), Integer.valueOf(((JSONObject) e.ok("dsh_state", "{}")).getInt("generation")), "generation 2 after reconnect");

            // Restart while connected closes old socket and opens a new generation 3.
            final int prevOpens = e.transport.openCalls.get();
            Call restartCb = new Call();
            e.bridge.request("wr", "dsh_connect", objArgs("restart", Boolean.TRUE), restartCb);
            awaitUntil(new Cond() {
                @Override public boolean ok() { return e.transport.openCalls.get() > prevOpens; }
            }, 5000, "restart opened new socket");
            final FakeConn c3 = e.transport.last();
            c3.listener.onOpen();
            awaitUntil(new Cond() {
                @Override public boolean ok() { return !c3.opens("$events").isEmpty(); }
            }, 5000, "restart $events open sent");
            final String es3 = c3.opens("$events").get(0).getString("streamId");
            c3.item(es3, new JSONObject().put("type", "ready").put("clientId", "client-3"));
            restartCb.await();
            eq(Boolean.TRUE, ((JSONObject) restartCb.value).get("ready"), "restart ready true");
            eq(Integer.valueOf(3), Integer.valueOf(((JSONObject) restartCb.value).getInt("generation")), "generation 3 after restart");
            check(c1.closeCalls.get() + c2.closeCalls.get() >= 2, "old sockets closed on restart");

            // Late frames from retired socket must be ignored (epoch guard).
            e.sink.clear();
            c2.item(e.eventsStreams.get("client-2"), new JSONObject().put("type", "emit").put("event", "stale/event").put("args", new JSONArray()));
            c3.item(es3, new JSONObject().put("type", "emit").put("event", "fresh/event").put("args", new JSONArray()));
            e.sink.await("emit", "event", "fresh/event", 3000);
            check(e.sink.find("emit", "event", "stale/event") == null, "retired socket events ignored");
        } finally { e.close(); }
    }

    private static void testDisconnectAndOpenWeb() throws Exception {
        Env e = new Env();
        try {
            FakeConn c1 = e.connectReady("client-1");
            e.sink.clear();
            JSONObject d = (JSONObject) e.ok("dsh_disconnect", "{}");
            eq(Boolean.FALSE, d.get("ready"), "disconnect ready false");
            eq(Boolean.FALSE, d.get("connected"), "disconnect connected false");
            check(c1.closeCalls.get() >= 1, "WS close called on disconnect");
            Thread.sleep(150L);
            check(e.sink.find("mux-closed", null, null) == null, "deliberate disconnect does not emit mux-closed");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.ensureCalls), "disconnect does not touch engine lifecycle");

            JSONObject w = (JSONObject) e.ok("dsh_open_web", "{}");
            eq(Boolean.TRUE, w.get("opened"), "dsh_open_web opened:true");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.openWebUiCalls), "host.openWebUi called");
        } finally { e.close(); }
    }

    private static void testEmitWaterfallAndCancel() throws Exception {
        Env e = new Env();
        try {
            FakeConn c = e.connectReady("client-1");
            deliverEvents(e, c, "client-1", new JSONObject().put("type", "emit")
                    .put("event", "api-session/status").put("args", new JSONArray().put("sess-1").put(true)));
            JSONObject ev1 = e.sink.await("emit", "event", "api-session/status", 3000);
            check(ev1.get("args") instanceof JSONArray, "args array passed raw");
            eq("sess-1", ev1.getJSONArray("args").getString(0), "args[0] sessionId");
            eq(Boolean.TRUE, ev1.getJSONArray("args").get(1), "args[1] running");

            deliverEvents(e, c, "client-1", new JSONObject().put("type", "emit")
                    .put("event", "custom/object").put("args", new JSONObject().put("foo", "bar")));
            JSONObject ev2 = e.sink.await("emit", "event", "custom/object", 3000);
            check(ev2.get("args") instanceof JSONObject, "object args passed raw");
            eq("bar", ev2.getJSONObject("args").getString("foo"), "object args field");

            JSONObject apReq = new JSONObject().put("toolName", "bash").put("callId", "c-1")
                    .put("reason", "run ls").put("displayReason", new JSONObject().put("zh", "运行 ls").put("en", "Run ls"));
            deliverEvents(e, c, "client-1", new JSONObject().put("type", "waterfall")
                    .put("event", "approval/request").put("eventId", "ev-ap-1").put("agentId", "sess-9").put("request", apReq));
            JSONObject apEv = e.sink.await("waterfall", "eventId", "ev-ap-1", 3000);
            eq("approval/request", apEv.getString("event"), "approval event string");
            eq("sess-9", apEv.getString("agentId"), "waterfall agentId == sessionId");
            eq("bash", apEv.getJSONObject("request").getString("toolName"), "toolName in request");
            eq("运行 ls", DshMuxProtocol.approvalReason(apEv.getJSONObject("request")), "zh displayReason");

            deliverEvents(e, c, "client-1", new JSONObject().put("type", "waterfall")
                    .put("event", "user-questions/request").put("eventId", "ev-q-1").put("agentId", "sess-9")
                    .put("request", new JSONObject().put("wait", new JSONObject().put("callId", "w-1").put("timed", true))));
            JSONObject qEv = e.sink.await("waterfall", "eventId", "ev-q-1", 3000);
            eq("user-questions/request", qEv.getString("event"), "user-questions event literal");

            deliverEvents(e, c, "client-1", new JSONObject().put("type", "cancel").put("eventId", "ev-q-1"));
            eq("ev-q-1", e.sink.await("waterfall-cancel", "eventId", "ev-q-1", 3000).getString("eventId"), "waterfall-cancel");

            int beforeRpc = e.host.indicesOf("$events/result").size();
            deliverEvents(e, c, "client-1", new JSONObject().put("type", "waterfall")
                    .put("event", "third-party/custom").put("eventId", "ev-unknown-1").put("agentId", "sess-9")
                    .put("request", new JSONObject().put("a", 1)));
            awaitUntil(new Cond() {
                @Override public boolean ok() { return e.host.countArgsWith("$events/result", "eventId", "ev-unknown-1") >= 1; }
            }, 5000, "unknown waterfall auto $events/result");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.countArgsWith("$events/result", "eventId", "ev-unknown-1")), "one auto next reply");
            eq(Integer.valueOf(beforeRpc + 1), Integer.valueOf(e.host.indicesOf("$events/result").size()), "exactly one $events/result RPC added");
            JSONObject autoArgs = null;
            for (Integer i : e.host.indicesOf("$events/result")) {
                JSONObject a = e.host.argsList.get(i.intValue());
                if ("ev-unknown-1".equals(a.optString("eventId", null))) autoArgs = a;
            }
            check(autoArgs != null, "auto args captured");
            eq(Integer.valueOf(3), Integer.valueOf(autoArgs.length()), "auto args exact 3 keys");
            eq("client-1", autoArgs.getString("clientId"), "auto clientId");
            eq("next", autoArgs.getJSONObject("outcome").getString("kind"), "unknown waterfall outcome next");
            eq(Integer.valueOf(1), Integer.valueOf(autoArgs.getJSONObject("outcome").length()), "next outcome exactKeys");
            check(e.sink.find("waterfall", "eventId", "ev-unknown-1") == null, "unknown waterfall not pushed to JS");
            for (JSONObject f : c.frames()) check(!f.toString().contains("ev-unknown-1"), "no WS reply for waterfall result");

            JSONObject wr = (JSONObject) e.ok("dsh_waterfall_result", objArgs(
                    "eventId", "ev-ap-1", "outcome", DshMuxProtocol.outcomeAllowOnce()));
            eq(Boolean.TRUE, wr.get("sent"), "waterfall result sent:true");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.countArgsWith("$events/result", "eventId", "ev-ap-1")), "manual result sent once via HTTP RPC");
        } finally { e.close(); }
    }

    private static void testWaterfallResultRetriesAndGeneration() throws Exception {
        Env e = new Env();
        try {
            e.connectReady("client-1");
            final String staleMsg = "typert gateway: Remote event result identifies no active event stream";

            e.host.scriptError("$events/result", new DshAgentBridge.RpcException("gateway/internal", staleMsg));
            e.host.scriptError("$events/result", new DshAgentBridge.RpcException("gateway/internal", staleMsg));
            long t0 = System.currentTimeMillis();
            JSONObject okRetry = (JSONObject) e.ok("dsh_waterfall_result", objArgs(
                    "eventId", "ev-retry-ok", "outcome", DshMuxProtocol.outcomeReject()));
            long dt = System.currentTimeMillis() - t0;
            eq(Boolean.TRUE, okRetry.get("sent"), "retry eventually succeeds");
            eq(Integer.valueOf(3), Integer.valueOf(e.host.countArgsWith("$events/result", "eventId", "ev-retry-ok")), "exactly 3 attempts");
            check(dt >= 450L, "two 300ms sleeps observed (dt=" + dt + ")");

            for (int i = 0; i < 5; i++) {
                e.host.scriptError("$events/result", new DshAgentBridge.RpcException("gateway/internal", staleMsg));
            }
            String err = e.fail("dsh_waterfall_result", objArgs(
                    "eventId", "ev-stale-always", "outcome", DshMuxProtocol.outcomeAllowOnce()));
            check(err.contains("identifies no active event stream"), "safe stale message surfaced: " + err);
            eq(Integer.valueOf(3), Integer.valueOf(e.host.countArgsWith("$events/result", "eventId", "ev-stale-always")), "max 3 attempts (2 retries)");

            ConcurrentLinkedQueue<Reply> qResult = e.host.scripts.get("$events/result");
            if (qResult != null) qResult.clear();
            e.host.scriptError("$events/result", new DshAgentBridge.RpcException("bad", "invalid outcome shape"));
            String nonStaleErr = e.fail("dsh_waterfall_result", objArgs(
                    "eventId", "ev-non-stale", "outcome", DshMuxProtocol.outcomeNext()));
            eq("invalid outcome shape", nonStaleErr, "non-stale error message passthrough");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.countArgsWith("$events/result", "eventId", "ev-non-stale")), "non-stale not retried");

            // Retry picks up latest generation clientId after reconnect between attempts.
            final Call[] connectCb = new Call[1];
            e.host.beforeEventsResultError = new Runnable() {
                @Override public void run() {
                    Call cb = new Call();
                    connectCb[0] = cb;
                    e.bridge.request("wrc", "dsh_connect", objArgs("restart", Boolean.TRUE), cb);
                    try { cb.latch.await(10, TimeUnit.SECONDS); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                }
            };
            e.host.scriptError("$events/result", new DshAgentBridge.RpcException("gateway/internal", staleMsg));
            Thread trigger = new Thread(new Runnable() {
                @Override public void run() {
                    try {
                        while (connectCb[0] == null) Thread.sleep(5L);
                        long deadline = System.currentTimeMillis() + 5000;
                        while (e.transport.conns.size() < 2 && System.currentTimeMillis() < deadline) Thread.sleep(10L);
                        FakeConn c2 = e.transport.last();
                        c2.listener.onOpen();
                        deadline = System.currentTimeMillis() + 5000;
                        while (c2.opens("$events").isEmpty() && System.currentTimeMillis() < deadline) Thread.sleep(10L);
                        String es2 = c2.opens("$events").get(0).getString("streamId");
                        c2.item(es2, new JSONObject().put("type", "ready").put("clientId", "client-new-gen"));
                    } catch (Exception ignored) {}
                }
            }, "test-reconnect-trigger");
            trigger.setDaemon(true);
            trigger.start();
            JSONObject genRes = (JSONObject) e.ok("dsh_waterfall_result", objArgs(
                    "eventId", "ev-gen-switch", "outcome", DshMuxProtocol.outcomeNext()));
            eq(Boolean.TRUE, genRes.get("sent"), "retry after generation switch sent");
            List<JSONObject> calls = new ArrayList<JSONObject>();
            for (Integer i : e.host.indicesOf("$events/result")) {
                JSONObject a = e.host.argsList.get(i.intValue());
                if ("ev-gen-switch".equals(a.optString("eventId", null))) calls.add(a);
            }
            eq(Integer.valueOf(2), Integer.valueOf(calls.size()), "2 attempts for generation switch");
            eq("client-1", calls.get(0).getString("clientId"), "attempt 0 used old clientId");
            eq("client-new-gen", calls.get(1).getString("clientId"), "attempt 1 used latest generation clientId");
        } finally { e.close(); }
    }

    private static void testRpcWhitelistBlacklist() throws Exception {
        Env e = new Env();
        try {
            JSONObject raw = new JSONObject().put("items", new JSONArray().put(new JSONObject().put("sessionId", "abc")));
            e.host.script("session/list", raw);
            Object out = e.ok("dsh_rpc", objArgs("method", "session/list", "args", new JSONObject().put("_request", new JSONObject())));
            check(out == raw, "dsh_rpc returns exact host.rpc result object");
            eq(Integer.valueOf(0), Integer.valueOf(e.host.nthArgs("session/list", 0).getJSONObject("_request").length()), "session/list _request:{} wrapper");

            e.ok("dsh_rpc", objArgs("method", "session/modelCatalog"));
            eq(Integer.valueOf(0), Integer.valueOf(e.host.nthArgs("session/modelCatalog", 0).length()), "missing args defaults to {}");

            e.ok("dsh_rpc", objArgs("method", "commands/execute"
                    + "", "args", null));
            e.ok("dsh_rpc", objArgs("method", "commands/execute", "args",
                    new JSONObject().put("agentId", "s1").put("line", "/permission read-only").put("submittedAttachments", new JSONArray())));
            eq("s1", e.host.nthArgs("commands/execute", 1).getString("agentId"), "commands/execute flat agentId");
            e.ok("dsh_rpc", objArgs("method", "terminal/list", "args", new JSONObject().put("sessionId", "s1")));
            eq("s1", e.host.nthArgs("terminal/list", 0).getString("sessionId"), "terminal/list sessionId key");

            int rpcCount = e.host.methods.size();
            String[] badMethods = {
                "credentials/set", "credentials/unset", "$events/result",
                "pluginManager/installBundle", "pluginManager/listBundles",
                "../session/list", "a/b/c", "1abc/list", "session/list?x=1", "", "session/list" + NL, "bad method"
            };
            for (String m : badMethods) {
                eq("不允许的操作", e.fail("dsh_rpc", objArgs("method", m, "args", new JSONObject())),
                        "blacklist/regex rejects " + m);
            }
            eq("不允许的操作", e.fail("dsh_rpc", "{}"), "missing method rejected");
            eq(Integer.valueOf(rpcCount), Integer.valueOf(e.host.methods.size()), "no blacklisted call reached host.rpc");
        } finally { e.close(); }
    }

    private static void testHistoryRead() throws Exception {
        try (Env e = new Env()) {
            FakeConn c = e.connectReady("client-history");
            JSONObject main = new JSONObject().put("sessionId", "s-main").put("cwd", "hidden-path")
                    .put("updatedAt", 42).put("projections", new JSONObject()
                    .put("values", new JSONObject().put("title", "Test chat").put("extra", "private")));
            JSONArray rows = new JSONArray().put(main).put(main)
                    .put(new JSONObject().put("sessionId", "empty").put("blank", true))
                    .put(new JSONObject().put("sessionId", "archived"))
                    .put(new JSONObject().put("sessionId", "in-use").put("running", true))
                    .put(new JSONObject().put("sessionId", "nested").put("parentSessionId", "s-main"))
                    .put(new JSONObject().put("sessionId", "child").put("origin", "subagent"));
            for (int i = 0; i < 4; i++) {
                final int n = i;
                e.host.script("session/list", new JSONObject().put("items", rows));
                Call cb = new Call();
                e.bridge.request("history", "dsh_history", i == 0 ? "{}" : objArgs("sessionId", "s-main"), cb);
                awaitUntil(() -> c.opens("workspace/follow").size() > n, 3000, "request archive state");
                String id = c.opens("workspace/follow").get(i).getString("streamId");
                JSONObject state = new JSONObject();
                if (i != 3) state.put("archivedSessionIds", new JSONArray().put("archived").put(i == 2 ? "s-main" : "other"));
                c.item(id, new JSONObject().put("type", "baseline").put("value", state));
                if (i == 0) {
                    check(cb.await().error == null, "history list success");
                    JSONArray result = ((JSONObject) cb.value).getJSONArray("items");
                    check(result.length() == 1 && result.getJSONObject(0).getString("title").equals("Test chat"),
                            "history excludes archived, active, duplicate, blank and child sessions");
                    check(!result.toString().contains("private") && !result.toString().contains("hidden-path"),
                            "only minimal list metadata returned");
                    check(c.opens("session/follow").isEmpty(), "listing does not follow or activate sessions");
                } else if (i == 1) {
                    awaitUntil(() -> c.opens("session/follow").size() == 1, 3000, "history read snapshot");
                    JSONObject frame = c.opens("session/follow").get(0);
                    JSONObject req = frame.getJSONObject("payload").getJSONObject("args").getJSONObject("request");
                    check(!req.has("activate") && !req.has("assistantStream"), "snapshot omits opt-in fields");
                    String streamId = frame.getString("streamId");
                    c.item(streamId, new JSONObject().put("type", "snapshot").put("records", new JSONArray()));
                    check(cb.await().error == null && ((JSONObject) cb.value).has("snapshot"), "selected snapshot received");
                    check(!c.cancelsFor(streamId).isEmpty(), "cancel snapshot stream");
                } else {
                    check(cb.await().error != null && c.opens("session/follow").size() == 1, "fail closed on archive or absent state");
                }
                check(!c.cancelsFor(id).isEmpty(), "workspace baseline stream cancelled");
            }
            check(!e.host.methods.contains("session/prompt") && !e.host.methods.contains("session/create"), "read only history");
        }
    }

    private static void testFollowActivationUnfollowEnd() throws Exception {
        Env e = new Env();
        try {
            FakeConn c = e.connectReady("client-1");
            JSONObject f = (JSONObject) e.ok("dsh_follow", objArgs("sessionId", "s-f1", "maxMessages", Integer.valueOf(120)));
            eq("s-f1", f.getString("sessionId"), "follow returns sessionId");
            eq(Boolean.TRUE, f.get("following"), "follow following true");

            awaitUntil(new Cond() {
                @Override public boolean ok() { return c.opens("session/follow").size() >= 2; }
            }, 3000, "main follow + activation short stream opened");
            List<JSONObject> opens = c.opens("session/follow");
            String mainId = null, actId = null;
            for (JSONObject o : opens) {
                eq("session/follow", o.getString("endpoint"), "endpoint session/follow");
                hasOneArgsWrapper(o);
                JSONObject req = o.getJSONObject("payload").getJSONObject("args").getJSONObject("request");
                eq("session", req.getJSONObject("address").getString("kind"), "address kind session");
                eq("s-f1", req.getJSONObject("address").getString("sessionId"), "address sessionId");
                if (req.optBoolean("activate", false)) actId = o.getString("streamId");
                else if (req.optBoolean("assistantStream", false)) {
                    mainId = o.getString("streamId");
                    eq(Integer.valueOf(120), Integer.valueOf(req.getInt("maxMessages")), "main maxMessages honored");
                }
            }
            check(mainId != null && actId != null && !mainId.equals(actId), "distinct main and activation streams");

            int beforeOpens = c.opens("session/follow").size();
            JSONObject f2 = (JSONObject) e.ok("dsh_follow", objArgs("sessionId", "s-f1"));
            eq(Boolean.TRUE, f2.get("following"), "idempotent follow following");
            Thread.sleep(100L);
            eq(Integer.valueOf(beforeOpens), Integer.valueOf(c.opens("session/follow").size()), "idempotent follow sends no new open frames");

            c.item(actId, new JSONObject().put("type", "snapshot").put("cursor", Integer.valueOf(5)));
            final String fAct = actId;
            awaitUntil(new Cond() {
                @Override public boolean ok() { return !c.cancelsFor(fAct).isEmpty(); }
            }, 1800, "activation cancel sent on snapshot well within 2s");
            check(c.cancelsFor(mainId).isEmpty(), "main follow stream not cancelled by activation");

            JSONObject frameVal = new JSONObject().put("type", "assistant-stream")
                    .put("frame", new JSONObject().put("type", "text-delta").put("text", "你好"));
            c.item(mainId, frameVal);
            JSONObject fev = e.sink.await("follow", "sessionId", "s-f1", 3000);
            eq("assistant-stream", fev.getJSONObject("data").getString("type"), "follow data verbatim");
            eq("你好", fev.getJSONObject("data").getJSONObject("frame").getString("text"), "follow data frame text");

            e.ok("dsh_follow", objArgs("sessionId", "s-f-timeout"));
            awaitUntil(new Cond() {
                @Override public boolean ok() { return c.opens("session/follow").size() >= 4; }
            }, 3000, "timeout session streams opened");
            String timeoutAct = null;
            for (JSONObject o : c.opens("session/follow")) {
                JSONObject req = o.getJSONObject("payload").getJSONObject("args").getJSONObject("request");
                if (req.optBoolean("activate", false)
                        && "s-f-timeout".equals(req.getJSONObject("address").optString("sessionId"))) {
                    timeoutAct = o.getString("streamId");
                }
            }
            check(timeoutAct != null, "timeout activation stream id found");
            final String tAct = timeoutAct;
            awaitUntil(new Cond() {
                @Override public boolean ok() { return !c.cancelsFor(tAct).isEmpty(); }
            }, 3200, "activation timeout cancel sent after ~2s");

            JSONObject uf = (JSONObject) e.ok("dsh_unfollow", objArgs("sessionId", "s-f1"));
            eq(Boolean.FALSE, uf.get("following"), "unfollow following false");
            check(!c.cancelsFor(mainId).isEmpty(), "unfollow sent cancel for main stream");
            e.ok("dsh_unfollow", objArgs("sessionId", "s-f1"));

            e.ok("dsh_follow", objArgs("sessionId", "s-f-end"));
            String endMain = findMainStream(c, "s-f-end");
            c.end(endMain);
            JSONObject endEv = e.sink.await("follow-end", "sessionId", "s-f-end", 3000);
            check(!endEv.has("error"), "clean follow-end has no error key");

            e.ok("dsh_follow", objArgs("sessionId", "s-f-err"));
            String errMain = findMainStream(c, "s-f-err");
            c.error(errMain, "stream exploded");
            JSONObject errEv = e.sink.await("follow-end", "sessionId", "s-f-err", 3000);
            eq("stream exploded", errEv.getString("error"), "follow-end error message");

            e.fail("dsh_follow", objArgs("sessionId", ""));
        } finally { e.close(); }
    }

    private static void hasOneArgsWrapper(JSONObject open) {
        JSONObject payload = open.optJSONObject("payload");
        check(payload != null && payload.length() == 1 && payload.has("args"), "mux open payload wraps single args key");
    }

    private static String findMainStream(FakeConn c, String sid) {
        for (JSONObject o : c.opens("session/follow")) {
            JSONObject req = o.optJSONObject("payload").optJSONObject("args").optJSONObject("request");
            if (req != null && req.optBoolean("assistantStream", false)
                    && req.optJSONObject("address").optString("sessionId", "").equals(sid)) {
                return o.getString("streamId");
            }
        }
        throw new AssertionError("main stream not found for " + sid);
    }

    private static void testQuestionAttachAnswerDetach() throws Exception {
        Env e = new Env();
        try {
            FakeConn c = e.connectReady("client-1");
            JSONObject a1 = (JSONObject) e.ok("dsh_attach_question", objArgs("sessionId", "sess-q", "callId", "w-1"));
            eq(Boolean.TRUE, a1.get("attached"), "attach attached true");
            List<JSONObject> opens = c.opens("userQuestions/attachWait");
            eq(Integer.valueOf(1), Integer.valueOf(opens.size()), "attachWait open sent");
            hasOneArgsWrapper(opens.get(0));
            JSONObject pargs = opens.get(0).getJSONObject("payload").getJSONObject("args");
            eq(Integer.valueOf(2), Integer.valueOf(pargs.length()), "attachWait args flat agentId+callId only");
            eq("sess-q", pargs.getString("agentId"), "attachWait agentId");
            eq("w-1", pargs.getString("callId"), "attachWait callId");
            String st1 = opens.get(0).getString("streamId");

            c.item(st1, new JSONObject().put("remainingMs", Integer.valueOf(3500)));
            JSONObject qEv = e.sink.await("question-wait", "callId", "w-1", 3000);
            eq("sess-q", qEv.getString("sessionId"), "question-wait sessionId");
            eq(Integer.valueOf(3500), Integer.valueOf(qEv.getJSONObject("data").getInt("remainingMs")), "question-wait remainingMs data");

            c.end(st1);
            JSONObject endEv = e.sink.await("question-wait-end", "callId", "w-1", 3000);
            eq("sess-q", endEv.getString("sessionId"), "question-wait-end sessionId");
            check(!endEv.has("error"), "clean question-wait-end omits error");

            e.sink.clear();
            e.ok("dsh_attach_question", objArgs("sessionId", "sess-q", "callId", "w-1"));
            String st2 = c.opens("userQuestions/attachWait").get(1).getString("streamId");
            c.error(st2, "wait aborted");
            JSONObject errEv = e.sink.await("question-wait-end", "callId", "w-1", 3000);
            eq("wait aborted", errEv.getString("error"), "question-wait-end error");

            e.ok("dsh_attach_question", objArgs("sessionId", "sess-q", "callId", "w-2"));
            String st3 = c.opens("userQuestions/attachWait").get(2).getString("streamId");
            JSONObject det = (JSONObject) e.ok("dsh_detach_question", objArgs("sessionId", "sess-q", "callId", "w-2"));
            eq(Boolean.FALSE, det.get("attached"), "detach attached false");
            check(!c.cancelsFor(st3).isEmpty(), "detach sends cancel frame");

            e.host.script("userQuestions/answer", Boolean.TRUE);
            JSONArray answers = new JSONArray().put(DshMuxProtocol.answerItem("q1", new JSONArray().put("A"), null));
            JSONObject ans = (JSONObject) e.ok("dsh_answer_question", objArgs(
                    "sessionId", "sess-q", "callId", "c-cont", "answers", answers));
            eq(Boolean.TRUE, ans.get("answered"), "answered true from RPC value==true");
            JSONObject ua = e.host.nthArgs("userQuestions/answer", 0);
            eq(Integer.valueOf(3), Integer.valueOf(ua.length()), "userQuestions/answer flat agentId/callId/answer");
            eq("sess-q", ua.getString("agentId"), "userQuestions/answer agentId");
            eq("c-cont", ua.getString("callId"), "userQuestions/answer callId");
            eq(answers.toString(), ua.getJSONObject("answer").getJSONArray("answers").toString(), "answer.answers passthrough");

            e.host.script("userQuestions/answer", Boolean.TRUE);
            e.ok("dsh_rpc", objArgs("method", "userQuestions/answer", "args",
                    new JSONObject().put("agentId", "sess-q").put("callId", "c2")
                            .put("answer", new JSONObject().put("answers", answers))));
        } finally { e.close(); }
    }

    private static void testSharedService() throws Exception {
        Env e = new Env();
        try {
            JSONObject input = new JSONObject(objArgs("serviceId", "svc_test_01", "route", "lingda-svc-test-01",
                    "shared", true, "base", "https://api.deepseek.com", "model", "private/active:latest",
                    "models", new JSONArray().put("listed").put("listed").put("bad name").put("sk-hidden")));
            JSONObject out = (JSONObject) e.ok("dsh_import_service", input.toString());
            eq("private/active:latest", out.getString("defaultModel"), "manual selection wins even when unlisted");
            eq("lingda-svc-test-01", out.getString("route"), "exact bound identity");
            eq(2, out.getInt("modelCount"), "only safe unique model ids");
            eq(Arrays.asList("credentials/set", "settings/describe", "settings/mutate"),
                    new ArrayList<String>(e.host.methods), "no list dependency for an explicit model");
            String firstRef = e.host.nthArgs("credentials/set", 0).getString("ref");
            String settings = e.host.nthArgs("settings/mutate", 0).toString();
            check(settings.contains("private") && settings.contains("listed") && !settings.contains("bad name")
                    && !settings.contains("sk-hidden") && !settings.contains(SECRET), "only model ids and credential ref saved");
            input.put("serviceId", "svc_test_02");
            e.fail("dsh_import_service", input.toString());
            input.put("route", "lingda-svc-test-02").put("model", "sk-hidden");
            e.fail("dsh_import_service", input.toString());
            input.put("model", "private/active:latest");
            e.ok("dsh_import_service", input.toString());
            eq(6, e.host.methods.size(), "invalid routes never write credentials");
            check(!firstRef.equals(e.host.nthArgs("credentials/set", 1).getString("ref")), "separate refs at same endpoint");
            check(!e.sink.allText().contains(SECRET) && !out.toString().contains(SECRET), "no secret in frontend");
        } finally { e.close(); }
    }

    private static void testImportServiceOrderKeyIsolation() throws Exception {
        Env e = new Env();
        try {
            String args = objArgs("serviceId", "svc_demo1234", "base", "https://api.deepseek.com",
                    "api", "openai-completions", "model", "model-b");
            JSONObject res = (JSONObject) e.ok("dsh_import_service", args);
            eq(Integer.valueOf(3), Integer.valueOf(res.length()), "import result has exact keys route/modelCount/defaultModel");
            check(res.has("route") && res.has("modelCount") && res.has("defaultModel"), "import result fields");
            String route = res.getString("route");
            check(route.matches("^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$"), "route pattern valid: " + route);
            eq(Integer.valueOf(2), Integer.valueOf(res.getInt("modelCount")), "modelCount");
            eq("model-b", res.getString("defaultModel"), "model in list selected");
            check(!res.toString().contains(SECRET), "secret never in import result");
            check(!e.sink.allText().contains(SECRET), "secret never in EventSink");

            eq(Arrays.asList("credentials/set", "llm/discoverModels", "settings/describe", "settings/mutate"),
                    new ArrayList<String>(e.host.methods), "exact RPC call order");
            JSONObject cs = e.host.nthArgs("credentials/set", 0);
            eq(SECRET, cs.getString("value"), "credentials/set value is secret");
            String ref = cs.getString("ref");
            check(ref.matches("^[A-Za-z_][A-Za-z0-9_]*$"), "ref valid identifier: " + ref);
            eq(Integer.valueOf(2), Integer.valueOf(cs.length()), "credentials/set args {ref,value}");

            JSONObject dm = e.host.nthArgs("llm/discoverModels", 0);
            eq("llm-pi-ai", dm.getString("settingsNs"), "discoverModels settingsNs");
            JSONObject dreq = dm.getJSONObject("request");
            eq("https://api.deepseek.com", dreq.getString("baseURL"), "discover baseURL");
            eq("openai-completions", dreq.getString("api"), "discover api");
            eq(SECRET, dreq.getString("apiKey"), "discover apiKey");
            check(!dreq.has("provider"), "discover request omits provider so Host probes baseURL");

            eq(Integer.valueOf(0), Integer.valueOf(e.host.nthArgs("settings/describe", 0).length()), "settings/describe args {}");
            JSONObject mut = e.host.nthArgs("settings/mutate", 0);
            eq("llm-pi-ai", mut.getString("ns"), "mutate ns");
            eq(Long.valueOf(7L), Long.valueOf(mut.getLong("expectedRevision")), "mutate expectedRevision from describe");
            assertProviderOps(mut.getJSONArray("ops"), route, ref, "https://api.deepseek.com", "openai-completions");
            check(!mut.toString().contains(SECRET), "apiKeyEnv is ref name, key never in settings/mutate");

            e.host.methods.clear();
            e.host.argsList.clear();
            e.host.scriptError("credentials/set", new DshAgentBridge.RpcException("credential/rejected", "rejected"));
            JSONObject res2 = (JSONObject) e.ok("dsh_import_service", objArgs(
                    "serviceId", "svc_demo1234", "base", "https://api.deepseek.com", "model", "missing-model"));
            eq("model-a", res2.getString("defaultModel"), "fallback defaultModel first discovered");
            JSONObject cs2 = e.host.nthArgs("credentials/set", 1);
            String fallbackRef = cs2.getString("ref");
            check(fallbackRef.startsWith("LINGDA_SVC_") && fallbackRef.matches("^[A-Za-z_][A-Za-z0-9_]*$"),
                    "fallback ref LINGDA_SVC_<hash>: " + fallbackRef);
            JSONObject opsMap2 = opsToMap(e.host.nthArgs("settings/mutate", 0).getJSONArray("ops"));
            eq(fallbackRef, opsMap2.get("apiKeyEnv"), "apiKeyEnv uses the ref that succeeded");
            eq("openai-completions", opsMap2.get("api"), "default api openai-completions");

            e.host.methods.clear();
            e.host.argsList.clear();
            e.host.describeRevisions.add(Long.valueOf(11L));
            e.host.describeRevisions.add(Long.valueOf(12L));
            e.host.scriptError("settings/mutate", new DshAgentBridge.RpcException("settings/conflict", "settings/conflict: stale revision"));
            JSONObject res3 = (JSONObject) e.ok("dsh_import_service", objArgs(
                    "serviceId", "svc_demo1234", "base", "https://api.deepseek.com"));
            check(res3.getInt("modelCount") == 2, "conflict retry eventually succeeds");
            eq(Integer.valueOf(2), Integer.valueOf(e.host.indicesOf("settings/describe").size()), "describe re-read on conflict");
            eq(Integer.valueOf(2), Integer.valueOf(e.host.indicesOf("settings/mutate").size()), "mutate retried once on conflict");
            eq(Long.valueOf(12L), Long.valueOf(e.host.nthArgs("settings/mutate", 1).getLong("expectedRevision")), "second mutate uses fresh revision");

            e.host.methods.clear();
            e.host.serviceKeyError = "未找到该服务的密钥";
            String skErr = e.fail("dsh_import_service", objArgs("serviceId", "svc_none", "base", "https://api.deepseek.com"));
            check(!skErr.contains(SECRET), "resolve failure error has no secret");
            eq(Integer.valueOf(0), Integer.valueOf(e.host.methods.size()), "no RPC made when key resolution fails");
            e.host.serviceKeyError = null;

            e.host.scriptError("llm/discoverModels",
                    new Exception("HTTP 401 unauthorized: key " + SECRET + " is invalid (prefix " + SECRET + ")"));
            String leakErr = e.fail("dsh_import_service", objArgs("serviceId", "svc_demo1234", "base", "https://api.deepseek.com"));
            check(!leakErr.contains(SECRET), "key redacted from error message: " + leakErr);
            check(!e.sink.allText().contains(SECRET), "key never pushed to EventSink on error");
        } finally { e.close(); }
    }

    private static JSONObject opsToMap(JSONArray ops) throws Exception {
        JSONObject m = new JSONObject();
        for (int i = 0; i < ops.length(); i++) {
            JSONObject op = ops.getJSONObject(i);
            JSONArray p = op.getJSONArray("path");
            eq(Integer.valueOf(3), Integer.valueOf(p.length()), "settings op path length 3");
            eq("providers", p.getString(0), "path[0] providers");
            eq("set", op.getString("op"), "SettingsOp op=set");
            m.put(p.getString(2), op.get("value"));
        }
        return m;
    }

    private static void assertProviderOps(JSONArray ops, String route, String ref, String base, String api) throws Exception {
        JSONObject m = opsToMap(ops);
        for (int i = 0; i < ops.length(); i++) eq(route, ops.getJSONObject(i).getJSONArray("path").getString(1), "path[1] route");
        eq(base, m.getString("baseURL"), "ops baseURL");
        eq(api, m.getString("api"), "ops api");
        eq(ref, m.getString("apiKeyEnv"), "ops apiKeyEnv == credentials ref");
        check(m.optString("displayName", "").length() > 0, "displayName non-empty");
        Object modelsObj = m.get("models");
        check(modelsObj instanceof JSONArray, "models is JSONArray");
        JSONArray models = (JSONArray) modelsObj;
        check(models.length() >= 1, "models non-empty");
        for (int i = 0; i < models.length(); i++) {
            Object el = models.get(i);
            check(el instanceof JSONObject, "models elements MUST be JSONObjects {id,...}, not strings");
            check(((JSONObject) el).getString("id").length() > 0, "model id string non-empty");
        }
    }

    private static void testSetApiKeyContractAndRedaction() throws Exception {
        final String manualKey = "sk-manual-verysecret-777";
        Env e = new Env();
        try {
            JSONObject res = (JSONObject) e.ok("dsh_set_api_key", objArgs(
                    "base", "https://api.openai.com/v1", "key", manualKey));
            eq(Integer.valueOf(3), Integer.valueOf(res.length()), "set_api_key returns {route, modelCount, defaultModel}");
            check(res.has("route") && res.has("modelCount") && res.has("defaultModel"), "set_api_key fields");
            check(!res.toString().contains(manualKey), "manual key never in result");
            check(!e.sink.allText().contains(manualKey), "manual key never in sink");
            eq("LINGDA_MANUAL_KEY", e.host.nthArgs("credentials/set", 0).getString("ref"), "manual ref LINGDA_MANUAL_KEY");
            eq(manualKey, e.host.nthArgs("credentials/set", 0).getString("value"), "manual key value in credentials/set");
            eq("openai-completions", e.host.nthArgs("llm/discoverModels", 0).getJSONObject("request").getString("api"),
                    "default api openai-completions");
            JSONObject mutOps = opsToMap(e.host.nthArgs("settings/mutate", 0).getJSONArray("ops"));
            eq("LINGDA_MANUAL_KEY", mutOps.get("apiKeyEnv"), "apiKeyEnv LINGDA_MANUAL_KEY");
            check(!e.host.nthArgs("settings/mutate", 0).toString().contains(manualKey), "key never in settings/mutate");

            e.host.methods.clear();
            String badApiErr = e.fail("dsh_set_api_key", objArgs(
                    "base", "https://api.openai.com", "api", "anthropic-messages", "key", manualKey));
            check(!badApiErr.contains(manualKey), "bad api error redacted");
            String[] badKeys = { "", "has space " + manualKey, manualKey + "\t", manualKey + NL,
                    "new " + manualKey + " {{secret:FOO}}", repeat("a", 4097), manualKey + "€" };
            for (String bk : badKeys) {
                String err = e.fail("dsh_set_api_key", objArgs("base", "https://api.openai.com", "key", bk));
                check(!err.contains("verysecret"), "validation error never echoes key: " + err);
            }
            String httpErr = e.fail("dsh_set_api_key", objArgs("base", "http://example.com/v1", "key", manualKey));
            check(!httpErr.contains(manualKey), "http base error redacted");
            String queryErr = e.fail("dsh_set_api_key", objArgs("base", "https://api.openai.com/?key=" + manualKey, "key", manualKey));
            check(!queryErr.contains(manualKey), "query url error redacted");
            eq(Integer.valueOf(0), Integer.valueOf(e.host.methods.size()), "invalid set_api_key input performs no RPC calls");

            final String secret2 = "sk-discover-error-secret-999";
            e.host.scriptError("llm/discoverModels", new Exception("401 Unauthorized: api_key=" + secret2 + " rejected"));
            Call cb = e.call("dsh_set_api_key", objArgs(
                    "base", "https://api.openai.com", "api", "openai-responses", "key", secret2));
            check(cb.error != null, "discoverModels error reported to JS");
            String valStr = String.valueOf(cb.value);
            check(!cb.error.contains(secret2), "cb.error must not contain fake key: " + cb.error);
            check(!valStr.contains(secret2), "cb.value toString must not contain fake key");
            check(cb.error.contains("***"), "redaction marker present in cb.error");

            e.host.methods.clear();
            e.host.validateBaseError = new Exception("serviceProblem: 不在允许的服务域名内");
            String vbErr = e.fail("dsh_set_api_key", objArgs("base", "https://untrusted.example.com", "key", manualKey));
            check(vbErr.contains("域名") && !vbErr.contains(manualKey), "serviceProblem error surfaced safely");
            eq(Integer.valueOf(0), Integer.valueOf(e.host.methods.size()), "validateServiceBase failure stops before RPC");
        } finally { e.close(); }
    }

    private static String repeat(String s, int n) {
        StringBuilder sb = new StringBuilder(s.length() * n);
        for (int i = 0; i < n; i++) sb.append(s);
        return sb.toString();
    }

    private static void testTerminalContract() throws Exception {
        Env e = new Env();
        try {
            FakeConn c = e.connectReady("client-1");
            JSONObject openRes = (JSONObject) e.ok("dsh_term_open", objArgs(
                    "sessionId", "sess-t", "cols", Integer.valueOf(100), "rows", Integer.valueOf(30), "shellPath", "/bin/bash"));
            String termId = openRes.getString("id");
            check(termId != null && !termId.isEmpty(), "dsh_term_open returns top-level id string");
            eq(termId, openRes.getString("termId"), "dsh_term_open termId alias equals id");
            check(openRes.getBoolean("requireSnapshot"), "opening the stream is not input readiness");

            JSONObject createArgs = e.host.nthArgs("terminal/create", 0);
            eq(Integer.valueOf(2), Integer.valueOf(createArgs.length()), "terminal/create {agentId, request}");
            eq("sess-t", createArgs.getString("agentId"), "terminal/create agentId = sessionId");
            JSONObject creq = createArgs.getJSONObject("request");
            eq(termId, creq.getString("id"), "terminal/create request.id matches returned id");
            eq(Integer.valueOf(100), Integer.valueOf(creq.getInt("cols")), "create cols");
            eq(Integer.valueOf(30), Integer.valueOf(creq.getInt("rows")), "create rows");
            eq("/bin/bash", creq.getString("shellPath"), "shellPath in request");

            List<JSONObject> attaches = c.opens("terminal/attach");
            eq(Integer.valueOf(1), Integer.valueOf(attaches.size()), "terminal/attach opened");
            hasOneArgsWrapper(attaches.get(0));
            JSONObject apArgs = attaches.get(0).getJSONObject("payload").getJSONObject("args");
            eq(Integer.valueOf(2), Integer.valueOf(apArgs.length()), "terminal/attach flat {agentId,id}");
            eq("sess-t", apArgs.getString("agentId"), "attach agentId");
            eq(termId, apArgs.getString("id"), "attach id == termId");
            final String attachStream = attaches.get(0).getString("streamId");
            check(!attachStream.equals(termId), "mux streamId distinct from termId");

            c.item(attachStream, new JSONObject().put("type", "snapshot").put("sequence", Integer.valueOf(0)).put("screen", "$ prompt ")
                    .put("info", new JSONObject().put("id", termId)).put("writable", Boolean.TRUE));
            JSONObject snapEv = e.sink.await("terminal", "id", termId, 3000);
            eq("snapshot", snapEv.getJSONObject("data").getString("type"), "terminal snapshot data.type");
            eq("$ prompt ", snapEv.getJSONObject("data").getString("screen"), "terminal snapshot screen");
            check(!snapEv.has("sessionId"), "terminal push exact {kind,id,data} shape (no extra sessionId field)");

            c.item(attachStream, new JSONObject().put("type", "output").put("sequence", Integer.valueOf(1)).put("data", "hello\r" + NL));
            awaitUntil(new Cond() {
                @Override public boolean ok() {
                    for (JSONObject ev : e.sink.snapshot()) {
                        if ("terminal".equals(ev.optString("kind")) && ev.optJSONObject("data") != null
                                && "output".equals(ev.optJSONObject("data").optString("type"))) return true;
                    }
                    return false;
                }
            }, 3000, "terminal output pushed");

            JSONObject in1 = (JSONObject) e.ok("dsh_term_input", objArgs("id", termId, "data", "ls" + NL));
            eq(1, in1.getInt("lastSequence"), "first write should be confirmed by ACK 1");
            eq(Boolean.TRUE, in1.get("sent"), "term_input sent true");
            e.ok("dsh_term_input", objArgs("id", termId, "data", "pwd" + NL));
            JSONObject rz = (JSONObject) e.ok("dsh_term_resize", objArgs(
                    "id", termId, "cols", Integer.valueOf(120), "rows", Integer.valueOf(40)));
            eq(Boolean.TRUE, rz.get("resized"), "term_resize resized true");
            List<JSONObject> items = c.itemsFor(attachStream);
            eq(Integer.valueOf(3), Integer.valueOf(items.size()), "3 item frames sent (2 write + 1 resize)");
            JSONObject v0 = items.get(0).getJSONObject("value");
            eq("write", v0.getString("type"), "value.type write");
            eq(Integer.valueOf(1), Integer.valueOf(v0.getInt("sequence")), "first write sequence 1");
            eq("ls" + NL, v0.getString("data"), "first write data");
            eq(Integer.valueOf(2), Integer.valueOf(items.get(1).getJSONObject("value").getInt("sequence")), "second write sequence 2");
            JSONObject v2 = items.get(2).getJSONObject("value");
            eq("resize", v2.getString("type"), "value.type resize");
            eq(Integer.valueOf(3), Integer.valueOf(v2.getInt("sequence")), "resize shares sequence counter -> 3");
            eq(Integer.valueOf(120), Integer.valueOf(v2.getInt("cols")), "resize cols");
            eq(Integer.valueOf(40), Integer.valueOf(v2.getInt("rows")), "resize rows");

            StringBuilder big = new StringBuilder();
            for (int i = 0; i < 3000; i++) big.append("汉");
            e.ok("dsh_term_input", objArgs("id", termId, "data", big.toString()));
            List<JSONObject> afterItems = c.itemsFor(attachStream);
            StringBuilder joined = new StringBuilder();
            int writeCount = 0;
            for (JSONObject f : afterItems) {
                JSONObject val = f.getJSONObject("value");
                if ("write".equals(val.optString("type")) && val.getInt("sequence") >= 4) {
                    String chunk = val.getString("data");
                    check(chunk.getBytes(UTF8).length <= 8192, "write chunk <= 8192 bytes");
                    joined.append(chunk);
                    writeCount++;
                }
            }
            check(writeCount >= 2, "9000-byte payload split into multiple writes");
            eq(big.toString(), joined.toString(), "chunks reassemble exactly without broken chars");

            e.sink.clear();
            e.ok("dsh_term_open", objArgs("sessionId", "sess-t", "id", "term-end"));
            JSONObject createSecond = e.host.nthArgs("terminal/create", 1);
            eq(Integer.valueOf(80), Integer.valueOf(createSecond.getJSONObject("request").getInt("cols")), "default cols 80");
            eq(Integer.valueOf(24), Integer.valueOf(createSecond.getJSONObject("request").getInt("rows")), "default rows 24");
            check(!createSecond.getJSONObject("request").has("shellPath"), "shellPath omitted when not given");
            String endAttachStream = null;
            for (JSONObject o : c.opens("terminal/attach")) {
                if ("term-end".equals(o.getJSONObject("payload").getJSONObject("args").optString("id"))) {
                    endAttachStream = o.getString("streamId");
                }
            }
            check(endAttachStream != null, "second attach stream found");
            c.end(endAttachStream);
            final String fEndTerm = "term-end";
            awaitUntil(new Cond() {
                @Override public boolean ok() {
                    for (JSONObject ev : e.sink.snapshot()) {
                        if ("terminal".equals(ev.optString("kind")) && fEndTerm.equals(ev.optString("id"))
                                && ev.optJSONObject("data") != null
                                && "end".equals(ev.optJSONObject("data").optString("type"))) return true;
                    }
                    return false;
                }
            }, 3000, "terminal stream end pushed as {kind:terminal, data:{type:end}}");
            for (JSONObject ev : e.sink.snapshot()) {
                if ("terminal".equals(ev.optString("kind")) && fEndTerm.equals(ev.optString("id"))
                        && "end".equals(ev.optJSONObject("data").optString("type"))) {
                    check(!ev.optJSONObject("data").has("error"), "clean end data has no error key");
                }
            }
            e.fail("dsh_term_input", objArgs("id", "term-end", "data", "x"));

            e.sink.clear();
            e.ok("dsh_term_open", objArgs("sessionId", "sess-t", "id", "term-err"));
            String errStream = null;
            for (JSONObject o : c.opens("terminal/attach")) {
                if ("term-err".equals(o.getJSONObject("payload").getJSONObject("args").optString("id"))) {
                    errStream = o.getString("streamId");
                }
            }
            check(errStream != null, "err attach stream found");
            c.error(errStream, "pty died");
            final String fErrTerm = "term-err";
            awaitUntil(new Cond() {
                @Override public boolean ok() {
                    for (JSONObject ev : e.sink.snapshot()) {
                        if ("terminal".equals(ev.optString("kind")) && fErrTerm.equals(ev.optString("id"))
                                && ev.optJSONObject("data") != null
                                && "end".equals(ev.optJSONObject("data").optString("type"))
                                && "pty died".equals(ev.optJSONObject("data").optString("error"))) return true;
                    }
                    return false;
                }
            }, 3000, "terminal error pushed in data.error");

            e.sink.clear();
            int closeCallsBefore = e.host.indicesOf("terminal/close").size();
            JSONObject closeRes = (JSONObject) e.ok("dsh_term_close", objArgs("id", termId));
            eq(Boolean.TRUE, closeRes.get("closed"), "term_close closed true");
            check(!c.cancelsFor(attachStream).isEmpty(), "term_close sends cancel frame on attach stream");
            JSONObject tcArgs = e.host.nthArgs("terminal/close", closeCallsBefore);
            eq(Integer.valueOf(2), Integer.valueOf(tcArgs.length()), "terminal/close flat {agentId,id}");
            eq("sess-t", tcArgs.getString("agentId"), "terminal/close agentId");
            eq(termId, tcArgs.getString("id"), "terminal/close id");
            awaitUntil(new Cond() {
                @Override public boolean ok() {
                    for (JSONObject ev : e.sink.snapshot()) {
                        if ("terminal".equals(ev.optString("kind")) && ev.optJSONObject("data") != null
                                && termId.equals(ev.optString("id"))
                                && "end".equals(ev.optJSONObject("data").optString("type"))) return true;
                    }
                    return false;
                }
            }, 2000, "close emits terminal end event");
            e.fail("dsh_term_input", objArgs("id", termId, "data", "x"));
            e.fail("dsh_term_resize", objArgs("id", "missing-term", "cols", Integer.valueOf(80), "rows", Integer.valueOf(24)));

            e.ok("dsh_rpc", objArgs("method", "terminal/shells", "args", new JSONObject().put("agentId", "sess-t")));
        } finally { e.close(); }
    }

    private static void testSafeDeleteContract() throws Exception {
        Env e = new Env();
        try {
            JSONObject r1 = (JSONObject) e.ok("dsh_safe_delete", objArgs("sessionId", "sess-del-1"));
            eq(Boolean.TRUE, r1.get("ok"), "safe_delete ok true");
            eq("delete", r1.getString("mode"), "safe_delete mode delete");
            eq("sess-del-1", e.host.safeDeleteArg.get().getString("sessionId"), "safeDelete arg sessionId");

            e.host.safeDeleteMode = "archive";
            JSONObject r2 = (JSONObject) e.ok("dsh_safe_delete", objArgs("sessionId", "sess-del-2"));
            eq("archive", r2.getString("mode"), "safe_delete fallback mode archive");

            e.host.safeDeleteError = "delete timed out after 25s";
            String err = e.fail("dsh_safe_delete", objArgs("sessionId", "sess-del-3"));
            check(err.contains("timed out"), "safe_delete error surfaced: " + err);
            e.host.safeDeleteError = null;

            e.host.safeDeleteArg.set(null);
            e.fail("dsh_safe_delete", objArgs("sessionId", ""));
            e.fail("dsh_safe_delete", objArgs("sessionId", repeat("x", 257)));
            e.fail("dsh_safe_delete", objArgs("sessionId", "bad" + NL + "id"));
            check(e.host.safeDeleteArg.get() == null, "invalid sessionId never reaches host.safeDelete");
        } finally { e.close(); }
    }

    private static final class CountingHost implements DshAgentBridge.HostAccess {
        final FakeHost delegate;
        final AtomicInteger safeDeleteCalls = new AtomicInteger();
        final List<JSONObject> safeDeleteArgs = Collections.synchronizedList(new ArrayList<JSONObject>());

        CountingHost(FakeHost delegate) { this.delegate = delegate; }

        @Override public Object rpc(String method, JSONObject args) throws Exception { return delegate.rpc(method, args); }
        @Override public DshAgentBridge.ConnectionInfo ensureConnection() throws Exception { return delegate.ensureConnection(); }
        @Override public void openWebUi() throws Exception { delegate.openWebUi(); }
        @Override public String resolveServiceKey(String serviceId, String base) throws Exception { return delegate.resolveServiceKey(serviceId, base); }
        @Override public void validateServiceBase(String base) throws Exception { delegate.validateServiceBase(base); }

        @Override public Object safeDelete(JSONObject args) throws Exception {
            safeDeleteCalls.incrementAndGet();
            safeDeleteArgs.add(new JSONObject(args.toString()));
            return delegate.safeDelete(args);
        }
    }

    private static final class SafeDeleteEnv implements AutoCloseable {
        final FakeTransport transport = new FakeTransport();
        final FakeHost fakeHost = new FakeHost();
        final CountingHost host = new CountingHost(fakeHost);
        final Sink sink = new Sink();
        final DshAgentBridge bridge = new DshAgentBridge(transport, host, sink);

        Call call(String op, String argsJson) throws Exception {
            Call cb = new Call();
            bridge.request("w-del", op, argsJson, cb);
            return cb.await();
        }

        Object ok(String op, String argsJson) throws Exception {
            Call cb = call(op, argsJson);
            check(cb.error == null, op + " expected success but got error=" + cb.error);
            return cb.value;
        }

        String fail(String op, String argsJson) throws Exception {
            Call cb = call(op, argsJson);
            check(cb.value == null, op + " expected null value on failure, got=" + cb.value);
            check(cb.error != null && !cb.error.isEmpty(), op + " expected non-empty error");
            return cb.error;
        }

        FakeConn connectReady(String clientId) throws Exception {
            final int prevCount = transport.openCalls.get();
            Call cb = new Call();
            bridge.request("w-del", "dsh_connect", "{}", cb);
            awaitUntil(new Cond() {
                @Override public boolean ok() { return transport.openCalls.get() > prevCount; }
            }, 10000, "transport.open called");
            FakeConn c = transport.last();
            c.listener.onOpen();
            awaitUntil(new Cond() {
                @Override public boolean ok() { return !c.opens("$events").isEmpty(); }
            }, 5000, "$events open frame sent after onOpen");
            String eventsStreamId = c.opens("$events").get(0).getString("streamId");
            c.item(eventsStreamId, new JSONObject().put("type", "ready").put("clientId", clientId));
            cb.await();
            check(cb.error == null, "dsh_connect succeeded: " + cb.error);
            return c;
        }

        @Override public void close() { bridge.close(); }
    }

    private static String findQuestionStream(FakeConn c, String sid, String callId) {
        for (JSONObject o : c.opens("userQuestions/attachWait")) {
            JSONObject payload = o.optJSONObject("payload");
            JSONObject args = payload != null ? payload.optJSONObject("args") : null;
            if (args != null && sid.equals(args.optString("agentId", ""))
                    && callId.equals(args.optString("callId", ""))) {
                return o.getString("streamId");
            }
        }
        throw new AssertionError("attachWait stream not found for " + sid + "/" + callId);
    }

    private static void testSafeDeleteReleasesConnectedStreams() throws Exception {
        SafeDeleteEnv e = new SafeDeleteEnv();
        try {
            FakeConn c = e.connectReady("client-del-1");
            String sid = "sess-safe-del-connected";
            String other = sid + "-other";
            e.ok("dsh_follow", objArgs("sessionId", sid));
            String followMain = findMainStream(c, sid);
            e.ok("dsh_follow", objArgs("sessionId", other));
            String otherMain = findMainStream(c, other);
            e.ok("dsh_attach_question", objArgs("sessionId", sid, "callId", "w-1"));
            e.ok("dsh_attach_question", objArgs("sessionId", sid, "callId", "w-2"));
            e.ok("dsh_attach_question", objArgs("sessionId", other, "callId", "w-1"));
            String q1 = findQuestionStream(c, sid, "w-1");
            String q2 = findQuestionStream(c, sid, "w-2");
            String otherQ = findQuestionStream(c, other, "w-1");
            check(c.cancelsFor(followMain).isEmpty(), "follow main has no cancel before safe delete");
            check(c.cancelsFor(q1).isEmpty() && c.cancelsFor(q2).isEmpty(), "attachWait streams have no cancel before safe delete");
            check(c.cancelsFor(otherMain).isEmpty() && c.cancelsFor(otherQ).isEmpty(), "other session streams untouched before safe delete");
            JSONObject res = (JSONObject) e.ok("dsh_safe_delete", objArgs("sessionId", sid));
            eq(Boolean.TRUE, res.get("ok"), "connected safe_delete returns host ok");
            eq("delete", res.getString("mode"), "connected safe_delete returns host mode unchanged");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.safeDeleteCalls.get()), "connected safe_delete calls host.safeDelete exactly once");
            JSONObject hostArg = e.host.safeDeleteArgs.get(0);
            eq(Integer.valueOf(1), Integer.valueOf(hostArg.length()), "host.safeDelete args only sessionId");
            eq(sid, hostArg.getString("sessionId"), "host.safeDelete args sessionId");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(followMain).size()), "safe_delete cancels target follow main stream once");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(q1).size()), "safe_delete cancels first target attachWait stream once");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(q2).size()), "safe_delete cancels second target attachWait stream once");
            check(c.cancelsFor(otherMain).isEmpty(), "safe_delete leaves other session follow stream alive");
            check(c.cancelsFor(otherQ).isEmpty(), "safe_delete leaves other session attachWait stream alive");
            e.ok("dsh_safe_delete", objArgs("sessionId", sid));
            eq(Integer.valueOf(2), Integer.valueOf(e.host.safeDeleteCalls.get()), "repeated safe_delete calls host once more");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(followMain).size()), "repeated safe_delete does not recancel follow stream");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(q1).size()), "repeated safe_delete does not recancel attachWait w-1");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(q2).size()), "repeated safe_delete does not recancel attachWait w-2");
        } finally { e.close(); }
    }

    private static void testSafeDeleteUnconnectedStillCallsHost() throws Exception {
        SafeDeleteEnv e = new SafeDeleteEnv();
        try {
            e.fakeHost.safeDeleteMode = "archive";
            JSONObject res = (JSONObject) e.ok("dsh_safe_delete", objArgs("sessionId", "sess-del-unconnected"));
            eq(Boolean.TRUE, res.get("ok"), "unconnected safe_delete returns host ok");
            eq("archive", res.getString("mode"), "unconnected safe_delete returns host mode unchanged");
            eq(Integer.valueOf(1), Integer.valueOf(e.host.safeDeleteCalls.get()), "unconnected safe_delete calls host.safeDelete exactly once");
            JSONObject arg = e.host.safeDeleteArgs.get(0);
            eq(Integer.valueOf(1), Integer.valueOf(arg.length()), "unconnected host args only sessionId");
            eq("sess-del-unconnected", arg.getString("sessionId"), "unconnected host args sessionId");
            eq(Integer.valueOf(0), Integer.valueOf(e.transport.openCalls.get()), "unconnected safe_delete opens no mux transport");
            e.fail("dsh_safe_delete", objArgs("sessionId", ""));
            eq(Integer.valueOf(1), Integer.valueOf(e.host.safeDeleteCalls.get()), "invalid sessionId still does not reach host when unconnected");
        } finally { e.close(); }
    }

    private static void testSafeDeleteHostErrorAfterCleanup() throws Exception {
        SafeDeleteEnv e = new SafeDeleteEnv();
        try {
            FakeConn c = e.connectReady("client-del-err");
            String sid = "sess-safe-del-error";
            e.ok("dsh_follow", objArgs("sessionId", sid));
            String main = findMainStream(c, sid);
            e.ok("dsh_attach_question", objArgs("sessionId", sid, "callId", "w-err"));
            String q = findQuestionStream(c, sid, "w-err");
            e.fakeHost.safeDeleteError = "delete timed out after 25s";
            String err = e.fail("dsh_safe_delete", objArgs("sessionId", sid));
            check(err.contains("timed out"), "host.safeDelete error propagated after cleanup: " + err);
            eq(Integer.valueOf(1), Integer.valueOf(e.host.safeDeleteCalls.get()), "host.safeDelete called exactly once before throwing");
            eq(sid, e.host.safeDeleteArgs.get(0).getString("sessionId"), "host.safeDelete received target sessionId on error path");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(main).size()), "follow stream cancelled before host error");
            eq(Integer.valueOf(1), Integer.valueOf(c.cancelsFor(q).size()), "attachWait stream cancelled before host error");
        } finally { e.close(); }
    }
}
