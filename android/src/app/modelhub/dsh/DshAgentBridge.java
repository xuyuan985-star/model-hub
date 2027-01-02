package app.modelhub.dsh;

import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;
import static app.modelhub.dsh.DshMuxProtocol.add;
import static app.modelhub.dsh.DshMuxProtocol.optString;
import static app.modelhub.dsh.DshMuxProtocol.put;

/** Core DSH agent bridge: mux lifecycle, $events routing and dsh_* ops. Pure Java 8 + org.json. */
public class DshAgentBridge {
    public interface Transport {
        interface Listener {
            void onOpen();
            void onText(String text);
            void onClosed(String reason);
            void onFailure(String message);
        }
        Connection open(String wsUrl, String cookieHeader, Listener listener);
        interface Connection {
            boolean send(String text);
            void close();
        }
    }

    public interface HostAccess {
        default JSONObject panels(String sid,JSONObject args,boolean act)throws Exception{
            throw new BridgeException("当前主机不支持插件面板");
        }
        Object rpc(String method, JSONObject args) throws Exception;
        ConnectionInfo ensureConnection() throws Exception;
        void openWebUi() throws Exception;
        String resolveServiceKey(String serviceId, String base) throws Exception;
        void validateServiceBase(String base) throws Exception;
        Object safeDelete(JSONObject args) throws Exception;
    }

    public static final class ConnectionInfo {
        public final String origin;
        public final String wsUrl;
        public final int port;
        private final String cookieHeader;

        public ConnectionInfo(String origin, String wsUrl, String cookieHeader) {
            this(origin, wsUrl, cookieHeader, derivePort(origin != null ? origin : wsUrl));
        }

        public ConnectionInfo(String origin, String wsUrl, String cookieHeader, int port) {
            this.origin = origin != null ? origin : "";
            this.wsUrl = wsUrl;
            this.cookieHeader = cookieHeader != null ? cookieHeader : "";
            this.port = port > 0 ? port : derivePort(this.origin);
        }

        public String cookieHeader() { return cookieHeader; }
    }

    public interface EventSink {
        void emit(JSONArray batch);
    }

    public interface Callback {
        void done(Object value, String error);
    }

    public static class RpcException extends Exception {
        public final String code;
        public RpcException(String code, String message) {
            super(message);
            this.code = code;
        }
        public String getCode() { return code; }
    }

    private static final class BridgeException extends Exception {
        BridgeException(String message) { super(message); }
    }

    private interface StreamHandler {
        void onItem(Object value);
        void onEnd();
        void onError(JSONObject error);
    }

    private static final class SocketCtx {
        final long epoch;
        final String wsUrl;
        final String cookieHeader;
        final String eventsStreamId = UUID.randomUUID().toString();
        volatile Transport.Connection conn;
        volatile boolean retired;
        volatile int generation;
        SocketCtx(long epoch, String wsUrl, String cookieHeader) {
            this.epoch = epoch;
            this.wsUrl = wsUrl;
            this.cookieHeader = cookieHeader != null ? cookieHeader : "";
        }
    }

    private static final class FollowEntry {
        final String streamId;
        final int generation;
        FollowEntry(String streamId, int generation) { this.streamId = streamId; this.generation = generation; }
    }

    private static final class TermEntry {
        final String id;
        final String sessionId;
        final String streamId;
        final SocketCtx socket;
        final AtomicInteger seq = new AtomicInteger(0);
        volatile int cols;
        volatile int rows;
        TermEntry(String id, String sessionId, String streamId, SocketCtx socket, int cols, int rows) {
            this.id = id;
            this.sessionId = sessionId;
            this.streamId = streamId;
            this.socket = socket;
            this.cols = cols;
            this.rows = rows;
        }
    }

    private static final Pattern METHOD_PATTERN =
            Pattern.compile("^[a-zA-Z][a-zA-Z0-9]{0,40}(/[a-zA-Z][a-zA-Z0-9]{0,40})?$");
    private static final Pattern ROUTE_PATTERN =
            Pattern.compile("^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$");
    private static final int MAX_PUSH_CHARS = 512 * 1024;
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int ACTIVATE_TIMEOUT_MS = 2000;

    private final Transport transport;
    private final HostAccess host;
    private final EventSink sink;
    private final ExecutorService executor;
    private final ScheduledExecutorService scheduler;
    private final Object startLock = new Object();
    private final Object stateLock = new Object();

    private volatile boolean closed;
    private final AtomicBoolean closeOnce = new AtomicBoolean(false);
    private final AtomicBoolean readingHistory = new AtomicBoolean(false);
    private long epochSeq;
    private long nextGeneration;
    private volatile int generation;
    private volatile SocketCtx current;
    private volatile Transport.Connection connection;
    private volatile boolean wsOpen;
    private volatile boolean ready;
    private volatile String phase = "idle";
    private volatile String clientId = "";
    private volatile String lastError = "";
    private volatile int port;
    private volatile String origin = "";

    private final ConcurrentHashMap<String, StreamHandler> streams = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, FollowEntry> follows = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Boolean> activated = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, String> questionStreams = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, TermEntry> terms = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, ScheduledFuture<?>> activationTimers = new ConcurrentHashMap<>();

    public DshAgentBridge(Transport transport, HostAccess host, EventSink sink) {
        if (transport == null || host == null || sink == null) throw new IllegalArgumentException("bridge 依赖不能为空");
        this.transport = transport;
        this.host = host;
        this.sink = sink;
        this.executor = Executors.newFixedThreadPool(4, daemonThreadFactory("dsh-agent"));
        this.scheduler = Executors.newSingleThreadScheduledExecutor(daemonThreadFactory("dsh-agent-timer"));
    }

    public void request(String id, String op, String argsJson, final Callback cb) {
        if (cb == null) return;
        Runnable task = new Runnable() {
            @Override public void run() {
                try {
                    Object value = dispatch(op, parseArgs(argsJson));
                    safeDone(cb, value, null);
                } catch (Throwable t) {
                    safeDone(cb, null, errorMessage(t));
                }
            }
        };
        try {
            executor.execute(task);
        } catch (RejectedExecutionException e) {
            safeDone(cb, null, "DSH 桥已关闭");
        }
    }

    public void close() {
        if (!closeOnce.compareAndSet(false, true)) return;
        closed = true;
        synchronized (startLock) {
            closeCurrentSocketLocked(true);
        }
        try { scheduler.shutdownNow(); } catch (Exception ignored) {}
        try { executor.shutdownNow(); } catch (Exception ignored) {}
    }

    private Object dispatch(String op, JSONObject args) throws Exception {
        if (closed) throw new BridgeException("DSH 桥已关闭");
        if (op == null) throw new BridgeException("不支持的 DSH 操作");
        switch (op) {
            case "dsh_state": return stateJson();
            case "dsh_connect": return doConnect(args.optBoolean("restart", false));
            case "dsh_disconnect": return doDisconnect();
            case "dsh_open_web": return doOpenWeb();
            case "dsh_rpc": return doRpc(args);
            case "dsh_panel_read": return doPanel(args,false);
            case "dsh_panel_act": return doPanel(args,true);
            case "dsh_team_read": return doTeam(args,false);
            case "dsh_team_write": return doTeam(args,true);
            case "dsh_history": return doHistory(args);
            case "dsh_waterfall_result": return doWaterfallResult(args);
            case "dsh_follow": return doFollow(args);
            case "dsh_unfollow": return doUnfollow(args);
            case "dsh_attach_question": return doAttachQuestion(args);
            case "dsh_detach_question": return doDetachQuestion(args);
            case "dsh_answer_question": return doAnswerQuestion(args);
            case "dsh_import_service": return importService(args, false);
            case "dsh_set_api_key": return importService(args, true);
            case "dsh_term_open": return doTermOpen(args);
            case "dsh_term_input": return doTermInput(args);
            case "dsh_term_resize": return doTermResize(args);
            case "dsh_term_close": return doTermClose(args);
            case "dsh_safe_delete": return doSafeDelete(args);
            default: throw new BridgeException("不支持的 DSH 操作: " + op);
        }
    }

    private static JSONObject parseArgs(String argsJson) throws Exception {
        if (argsJson == null || argsJson.trim().isEmpty()) return new JSONObject();
        Object parsed;
        try {
            parsed = new JSONTokener(argsJson.trim()).nextValue();
        } catch (Exception e) {
            throw new BridgeException("参数 JSON 格式错误");
        }
        if (!(parsed instanceof JSONObject)) throw new BridgeException("参数必须是 JSON 对象");
        return (JSONObject) parsed;
    }

    private static void safeDone(Callback cb, Object value, String error) {
        try { cb.done(value, error); } catch (Throwable ignored) {}
    }

    private static String errorMessage(Throwable t) {
        if (t == null) return "操作未完成";
        String m = t.getMessage();
        if (m == null || m.trim().isEmpty()) m = t.getClass().getSimpleName();
        if (m.length() > 600) m = m.substring(0, 600);
        return m;
    }

    private JSONObject stateJson() {
        synchronized (stateLock) {
            JSONObject o = new JSONObject();
            boolean connected = wsOpen && connection != null && current != null && !current.retired;
            put(o, "ready", ready && connected);
            put(o, "connected", connected);
            put(o, "phase", phase);
            put(o, "generation", generation);
            put(o, "clientId", clientId != null ? clientId : "");
            put(o, "port", port);
            put(o, "origin", origin != null ? origin : "");
            put(o, "lastError", lastError != null ? lastError : "");
            return o;
        }
    }

    // ------------------------------------------------------------------
    // Connection lifecycle
    // ------------------------------------------------------------------

    private Object doConnect(boolean restart) throws Exception {
        synchronized (startLock) {
            if (closed) throw new BridgeException("DSH 桥已关闭");
            if (!restart) {
                synchronized (stateLock) {
                    if (ready && wsOpen && connection != null && current != null && !current.retired)
                        return stateJson();
                }
            }
            ConnectionInfo info = host.ensureConnection();
            if (info == null || info.wsUrl == null || info.wsUrl.isEmpty())
                throw new BridgeException("引擎连接信息不可用");
            closeCurrentSocketLocked(false);
            final long myEpoch;
            synchronized (stateLock) {
                epochSeq++;
                myEpoch = epochSeq;
                phase = "starting";
                wsOpen = false;
                ready = false;
                clientId = "";
                lastError = "";
                origin = info.origin != null ? info.origin : "";
                port = info.port > 0 ? info.port : derivePort(info.origin);
            }
            final SocketCtx sc = new SocketCtx(myEpoch, info.wsUrl, info.cookieHeader());
            Transport.Listener listener = new Transport.Listener() {
                @Override public void onOpen() { postOnExecutor(new Runnable() {
                    @Override public void run() { handleSocketOpen(sc); } }); }
                @Override public void onText(final String text) { postOnExecutor(new Runnable() {
                    @Override public void run() { handleText(sc, text); } }); }
                @Override public void onClosed(final String reason) { postOnExecutor(new Runnable() {
                    @Override public void run() { handleSocketEnd(sc, reason, false); } }); }
                @Override public void onFailure(final String message) { postOnExecutor(new Runnable() {
                    @Override public void run() { handleSocketEnd(sc, message, true); } }); }
            };
            Transport.Connection conn;
            try {
                conn = transport.open(info.wsUrl, info.cookieHeader(), listener);
            } catch (Exception e) {
                synchronized (stateLock) { if (myEpoch == epochSeq) { phase = "error"; lastError = errorMessage(e); } }
                throw e;
            }
            synchronized (sc) {
                sc.conn = conn;
                sc.notifyAll();
            }
            synchronized (stateLock) {
                if (closed || myEpoch != epochSeq || sc.retired) {
                    try { conn.close(); } catch (Exception ignored) {}
                    throw new BridgeException("DSH 连接已取消");
                }
                current = sc;
                connection = conn;
            }

            long deadline = System.currentTimeMillis() + CONNECT_TIMEOUT_MS;
            synchronized (stateLock) {
                while (!ready && !closed && myEpoch == epochSeq && lastError.isEmpty()) {
                    long rem = deadline - System.currentTimeMillis();
                    if (rem <= 0L) break;
                    try {
                        stateLock.wait(Math.min(rem, 500L));
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
                if (ready && wsOpen && myEpoch == epochSeq && !closed) return stateJson();
                String err;
                if (closed || myEpoch != epochSeq) err = "DSH 连接已取消";
                else if (!lastError.isEmpty()) err = lastError;
                else {
                    err = "DSH 事件流连接超时，请稍后重试";
                    phase = "error";
                    lastError = err;
                }
                throw new BridgeException(err);
            }
        }
    }

    private void handleSocketOpen(SocketCtx sc) {
        synchronized (sc) {
            while (sc.conn == null && !sc.retired) {
                try { sc.wait(200L); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
                if (sc.retired) return;
            }
        }
        synchronized (stateLock) {
            if (closed || sc.retired || sc.epoch != epochSeq) return;
            nextGeneration++;
            generation = (int) nextGeneration;
            sc.generation = generation;
            wsOpen = true;
            ready = false;
            clientId = "";
            lastError = "";
            phase = "starting";
            cancelAllActivationsLocked();
            streams.clear();
            follows.clear();
            questionStreams.clear();
            terms.clear();
            activated.clear();
            stateLock.notifyAll();
        }
        sendRaw(sc, DshMuxProtocol.openFrame(sc.eventsStreamId, DshMuxProtocol.EVENTS_ENDPOINT, new JSONObject()));
    }

    private void handleSocketEnd(SocketCtx sc, String reason, boolean failure) {
        SocketCtx closedCtx;
        synchronized (stateLock) {
            if (closed || sc.retired || sc.epoch != epochSeq || current != sc) return;
            sc.retired = true;
            closedCtx = sc;
            current = null;
            connection = null;
            wsOpen = false;
            ready = false;
            clientId = "";
            phase = failure ? "error" : "idle";
            lastError = reason != null ? reason : "";
            cancelAllActivationsLocked();
            streams.clear();
            follows.clear();
            questionStreams.clear();
            terms.clear();
            activated.clear();
            stateLock.notifyAll();
        }
        try { if (closedCtx.conn != null) closedCtx.conn.close(); } catch (Exception ignored) {}
        JSONObject ev = new JSONObject();
        put(ev, "kind", "mux-closed");
        put(ev, "reason", lastErrorSafe(reason));
        push(ev);
    }

    private static String lastErrorSafe(String reason) {
        return reason != null ? reason : "";
    }

    private void closeCurrentSocketLocked(boolean deliberate) {
        Transport.Connection toClose = null;
        synchronized (stateLock) {
            SocketCtx sc = current;
            current = null;
            connection = null;
            epochSeq++;
            if (sc != null) {
                sc.retired = true;
                toClose = sc.conn;
            }
            wsOpen = false;
            ready = false;
            clientId = "";
            if (deliberate) {
                phase = "idle";
                lastError = "";
            }
            cancelAllActivationsLocked();
            streams.clear();
            follows.clear();
            questionStreams.clear();
            terms.clear();
            activated.clear();
            stateLock.notifyAll();
        }
        if (toClose != null) { try { toClose.close(); } catch (Exception ignored) {} }
    }

    private void cancelAllActivationsLocked() {
        for (ScheduledFuture<?> f : activationTimers.values()) {
            try { f.cancel(false); } catch (Exception ignored) {}
        }
        activationTimers.clear();
    }

    private Object doDisconnect() throws Exception {
        synchronized (startLock) {
            closeCurrentSocketLocked(true);
        }
        JSONObject o = new JSONObject();
        put(o, "ready", false);
        put(o, "connected", false);
        return o;
    }

    private Object doOpenWeb() throws Exception {
        host.ensureConnection();
        host.openWebUi();
        JSONObject o = new JSONObject();
        put(o, "opened", true);
        return o;
    }

    // ------------------------------------------------------------------
    // $events stream handling
    // ------------------------------------------------------------------

    private void handleText(SocketCtx sc, String text) {
        if (closed) return;
        synchronized (stateLock) {
            if (sc.retired || sc.epoch != epochSeq || current != sc) return;
        }
        JSONObject frame = DshMuxProtocol.parseFrame(text);
        if (frame == null) return;
        String type = DshMuxProtocol.frameType(frame);
        String streamId = DshMuxProtocol.streamIdOf(frame);
        if ("item".equals(type)) {
            Object value = DshMuxProtocol.valueOf(frame);
            if (sc.eventsStreamId.equals(streamId)) {
                handleEventsItem(sc, value);
                return;
            }
            StreamHandler h = streams.get(streamId);
            if (h != null) {
                try { h.onItem(value); } catch (Throwable ignored) {}
            }
        } else if ("end".equals(type)) {
            if (sc.eventsStreamId.equals(streamId)) {
                handleSocketEnd(sc, "事件流已结束", false);
                return;
            }
            StreamHandler h = streams.remove(streamId);
            if (h != null) {
                try { h.onEnd(); } catch (Throwable ignored) {}
            }
        } else if ("error".equals(type)) {
            JSONObject err = frame.optJSONObject("error");
            String msg = err != null ? optString(err, "message", "流错误") : "流错误";
            if (sc.eventsStreamId.equals(streamId)) {
                handleSocketEnd(sc, msg, true);
                return;
            }
            StreamHandler h = streams.remove(streamId);
            if (h != null) {
                try { h.onError(err != null ? err : new JSONObject()); } catch (Throwable ignored) {}
            }
        }
    }

    private void handleEventsItem(SocketCtx sc, Object value) {
        if (!(value instanceof JSONObject)) return;
        JSONObject obj = (JSONObject) value;
        String type = optString(obj, "type", "");
        if ("ready".equals(type)) {
            String cid = optString(obj, "clientId", "");
            synchronized (stateLock) {
                if (closed || sc.retired || sc != current) return;
                clientId = cid;
                ready = wsOpen && cid.length() > 0;
                if (ready) { phase = "ready"; lastError = ""; }
                else { phase = "error"; lastError = "事件流缺少 clientId"; }
                stateLock.notifyAll();
            }
            JSONObject ev = new JSONObject();
            put(ev, "kind", "ready");
            put(ev, "clientId", cid);
            put(ev, "generation", generation);
            push(ev);
        } else if ("emit".equals(type)) {
            JSONObject ev = new JSONObject();
            put(ev, "kind", "emit");
            put(ev, "event", obj.opt("event") != null ? obj.opt("event") : JSONObject.NULL);
            Object rawArgs = obj.opt("args");
            put(ev, "args", rawArgs != null ? rawArgs : JSONObject.NULL);
            push(ev);
        } else if ("waterfall".equals(type)) {
            String event = optString(obj, "event", "");
            String eventId = optString(obj, "eventId", "");
            String agentId = optString(obj, "agentId", "");
            Object request = obj.opt("request");
            if (request == null || request == JSONObject.NULL) request = new JSONObject();
            if (DshMuxProtocol.isKnownWaterfall(event)) {
                JSONObject ev = new JSONObject();
                put(ev, "kind", "waterfall");
                put(ev, "event", event);
                put(ev, "eventId", eventId);
                put(ev, "agentId", agentId);
                put(ev, "request", request);
                push(ev);
            } else if (!eventId.isEmpty()) {
                // Unknown waterfall must never hang upstream: reply {kind:"next"} over unary HTTP RPC.
                try {
                    sendWaterfallResultInternal(eventId, DshMuxProtocol.outcomeNext());
                } catch (Exception ignored) {
                }
            }
        } else if ("cancel".equals(type)) {
            JSONObject ev = new JSONObject();
            put(ev, "kind", "waterfall-cancel");
            put(ev, "eventId", optString(obj, "eventId", ""));
            push(ev);
        }
    }

    // ------------------------------------------------------------------
    // Unary RPC and waterfalls
    // ------------------------------------------------------------------

    private final AtomicBoolean changingTeam=new AtomicBoolean();
    private JSONObject doPanel(JSONObject args,boolean act)throws Exception{
        String sid=args.getString("sessionId");
        SocketCtx sc=requireLiveSocket();
        FollowEntry entry=follows.get(sid);
        if(sc!=current||sc.retired||entry==null||entry.generation!=sc.generation)
            throw new BridgeException("当前工作会话未连接，请重试");
        if((act||args.has("pkg"))&&args.optInt("generation",-1)!=sc.generation)
            throw new BridgeException("主机连接已变更，请先刷新");
        if(act&&!changingTeam.compareAndSet(false,true))throw new BridgeException("请等待上次操作完成");
        try{
            JSONObject result=host.panels(sid,args,act);
            if(sc!=current||sc.retired||entry!=follows.get(sid))throw new BridgeException("会话已变更，请重新核对");
            return result.put("generation",sc.generation);
        }finally{if(act)changingTeam.set(false);}
    }

    private JSONObject doTeam(JSONObject args,boolean change)throws Exception{
        final String sid=args.getString("sessionId");
        final SocketCtx sc=requireLiveSocket();
        if(change && !changingTeam.compareAndSet(false,true))throw new BridgeException("正在核对团队操作，请稍候");
        try{
            if(change && args.optInt("generation",-1)!=sc.generation)throw new BridgeException("主机连接已变更，请先刷新");
            DshTeams.Rpc scope=(method,params)->{
                FollowEntry entry=follows.get(sid);
                if(sc!=current||sc.retired||entry==null||entry.generation!=sc.generation)
                    throw new BridgeException("当前对话未连接，请重试");
                return host.rpc(method,params);
            };
            JSONObject response=new DshTeams(scope,sid,sc.generation).handle(args,change);
            if(sc!=current||sc.retired)throw new BridgeException("主机连接已变更，请重新核对");
            return response;
        }finally{if(change)changingTeam.set(false);}
    }

    private static boolean isBlacklistedRpc(String method) {
        return "credentials/set".equals(method)
                || "credentials/unset".equals(method)
                || DshMuxProtocol.EVENTS_RESULT_METHOD.equals(method)
                || "agentTeams/setEnabled".equals(method) || method.startsWith("subagents/")
                || method.startsWith("pluginManager/");
    }

    private Object doRpc(JSONObject args) throws Exception {
        String method = args != null ? optString(args, "method", null) : null;
        if (method == null || !METHOD_PATTERN.matcher(method).matches() || isBlacklistedRpc(method))
            throw new BridgeException("不允许的操作");
        JSONObject inner = args.optJSONObject("args");
        if (inner == null) inner = new JSONObject();
        if("commands/execute".equals(method) && inner.optString("line","").trim().matches("(?is)^/atp(?:\\s.*)?$"))
            throw new BridgeException("请从团队页面查看协作规程");
        Object value = host.rpc(method, inner);
        return value == JSONObject.NULL ? null : value;
    }

    // Read one baseline without activating the Agent or registering a long-lived
    // follow. Retire the short stream even if the caller closes the history sheet.
    private JSONObject historyFrame(SocketCtx sc, String endpoint, JSONObject args, String type) throws Exception {
        String streamId = UUID.randomUUID().toString();
        CountDownLatch ready = new CountDownLatch(1);
        AtomicReference<JSONObject> first = new AtomicReference<>();
        StreamHandler handler = new StreamHandler() {
            @Override public void onItem(Object value) {
                if (value instanceof JSONObject && type.equals(((JSONObject) value).optString("type"))) {
                    first.compareAndSet(null, (JSONObject) value);
                    ready.countDown();
                }
            }
            @Override public void onEnd() { ready.countDown(); }
            @Override public void onError(JSONObject error) { ready.countDown(); }
        };
        synchronized (stateLock) {
            if (sc != current || sc.retired) throw new BridgeException("DSH 事件流已断开");
            muxOpen(sc, streamId, endpoint, args, handler);
        }
        try {
            if (!ready.await(8, TimeUnit.SECONDS) || first.get() == null || sc != current || sc.retired)
                throw new BridgeException("baseline".equals(type) ? "未能确认归档状态，请重试" : "未能读取会话内容，请重试");
            return first.get();
        } finally {
            if (streams.remove(streamId, handler)) sendRaw(sc, DshMuxProtocol.cancelFrame(streamId));
        }
    }

    // Session/list includes archived and child sessions. Recheck eligibility
    // when opening a selection, including after a possible engine reconnect.
    private JSONObject doHistory(JSONObject args) throws Exception {
        if (!readingHistory.compareAndSet(false, true)) throw new BridgeException("正在读取本机会话，请稍后重试");
        try {
            SocketCtx sc = requireLiveSocket();
            String selected = optString(args, "sessionId", "");
            Object data = host.rpc("session/list", new JSONObject().put("_request", new JSONObject()));
            JSONArray items = data instanceof JSONObject ? ((JSONObject) data).optJSONArray("items") : null;
            if (items == null) throw new BridgeException("未能读取本机会话列表");
            JSONObject workspace = historyFrame(sc, "workspace/follow", new JSONObject(), "baseline").optJSONObject("value");
            JSONArray archived = workspace == null ? null : workspace.optJSONArray("archivedSessionIds");
            if (archived == null) throw new BridgeException("未能确认归档状态，请重试");
            Set<String> exclude = new HashSet<>();
            for (int i = 0; i < archived.length(); i++) exclude.add(archived.optString(i));
            JSONArray rows = new JSONArray();
            for (int i = 0; i < items.length(); i++) {
                JSONObject row = items.optJSONObject(i);
                if (row == null || row.optBoolean("blank") || row.optBoolean("archived") || row.optBoolean("running")
                        || !row.isNull("parentSessionId") || "subagent".equals(row.optString("origin"))) continue;
                String sid = optString(row, "sessionId", "");
                if (!sid.matches("[A-Za-z0-9][A-Za-z0-9._:-]{0,255}") || !exclude.add(sid)) continue;
                if (!selected.isEmpty()) {
                    if (!selected.equals(sid)) continue;
                    JSONObject address = new JSONObject().put("kind", "session").put("sessionId", sid);
                    // As in dsh_client's read-only follow, opt-in flags are omitted.
                    JSONObject request = new JSONObject().put("address", address).put("maxMessages", 80);
                    JSONObject snapshot = historyFrame(sc, "session/follow", new JSONObject().put("request", request), "snapshot");
                    JSONObject projections = snapshot.optJSONObject("projections");
                    JSONObject values = projections == null ? null : projections.optJSONObject("values");
                    if (values != null && values.optBoolean("running")) throw new BridgeException("这条会话仍在运行");
                    return new JSONObject().put("sessionId", sid).put("snapshot", snapshot);
                }
                JSONObject projections = row.optJSONObject("projections");
                JSONObject values = projections == null ? null : projections.optJSONObject("values");
                String title = values == null ? "" : optString(values, "title", "");
                if (title.isEmpty()) title = optString(row, "title", "");
                rows.put(new JSONObject().put("sessionId", sid).put("updatedAt", row.optLong("updatedAt"))
                        .put("title", title.substring(0, Math.min(title.length(), 140))));
            }
            if (!selected.isEmpty()) throw new BridgeException("会话已变更或不可用，请重新查找");
            return new JSONObject().put("items", rows);
        } finally {
            readingHistory.set(false);
        }
    }

    private Object doWaterfallResult(JSONObject args) throws Exception {
        String eventId = args != null ? optString(args, "eventId", "") : "";
        JSONObject outcome = args != null ? args.optJSONObject("outcome") : null;
        if (eventId.isEmpty()) throw new BridgeException("eventId 不能为空");
        if (outcome == null) throw new BridgeException("outcome 必须是对象");
        sendWaterfallResultInternal(eventId, outcome);
        JSONObject o = new JSONObject();
        put(o, "sent", true);
        return o;
    }

    private void sendWaterfallResultInternal(String eventId, JSONObject outcome) throws Exception {
        String lastErr = "事件流未就绪";
        for (int attempt = 0; attempt < 3; attempt++) {
            String cid = clientId;
            if (cid == null || cid.isEmpty()) {
                if (attempt == 0) throw new BridgeException("事件流未就绪");
                lastErr = "事件流未就绪";
            } else {
                try {
                    JSONObject req = new JSONObject();
                    put(req, "clientId", cid);
                    put(req, "eventId", eventId);
                    put(req, "outcome", outcome);
                    host.rpc(DshMuxProtocol.EVENTS_RESULT_METHOD, req);
                    return;
                } catch (Exception e) {
                    String msg = errorMessage(e);
                    lastErr = msg;
                    if (!DshMuxProtocol.isEventStreamInvalidMessage(msg)) throw e;
                }
            }
            if (attempt < 2) {
                try {
                    Thread.sleep(300L);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new BridgeException("应答已中断");
                }
            }
        }
        throw new BridgeException(lastErr);
    }

    private Object doAnswerQuestion(JSONObject args) throws Exception {
        String sessionId = optString(args, "sessionId", "");
        if (sessionId.isEmpty()) sessionId = optString(args, "agentId", "");
        String callId = optString(args, "callId", "");
        if (sessionId.isEmpty() || callId.isEmpty()) throw new BridgeException("sessionId 和 callId 不能为空");
        JSONArray answers = args.optJSONArray("answers");
        JSONObject wrapped = args.optJSONObject("answer");
        if (answers == null && wrapped != null) answers = wrapped.optJSONArray("answers");
        if (answers == null) throw new BridgeException("answers 不能为空");
        JSONObject answerObj = new JSONObject();
        put(answerObj, "answers", answers);
        JSONObject rpcArgs = new JSONObject();
        put(rpcArgs, "agentId", sessionId);
        put(rpcArgs, "callId", callId);
        put(rpcArgs, "answer", answerObj);
        Object value = host.rpc("userQuestions/answer", rpcArgs);
        JSONObject out = new JSONObject();
        put(out, "answered", Boolean.TRUE.equals(value));
        return out;
    }

    // ------------------------------------------------------------------
    // session/follow streams
    // ------------------------------------------------------------------

    private SocketCtx requireLiveSocket() throws BridgeException {
        SocketCtx sc = current;
        if (closed || sc == null || sc.retired || connection == null || !wsOpen)
            throw new BridgeException("DSH 事件流未连接，请先调用 dsh_connect");
        return sc;
    }

    private Object doSafeDelete(JSONObject args) throws Exception {
        String sessionId = optString(args, "sessionId", "");
        if (sessionId.isEmpty() || sessionId.length() > 256) throw new BridgeException("sessionId 不合法");
        for (int i = 0; i < sessionId.length(); i++) {
            char ch = sessionId.charAt(i);
            if (ch < 0x20 || ch == 0x7f) throw new BridgeException("sessionId 不合法");
        }
        releaseSessionStreamsForDelete(sessionId);
        JSONObject req = new JSONObject();
        put(req, "sessionId", sessionId);
        Object result = host.safeDelete(req);
        return result == JSONObject.NULL ? null : result;
    }

    private void releaseSessionStreamsForDelete(String sessionId) {
        try {
            SocketCtx sc = current;
            if (closed || sc == null || sc.retired || connection == null || !wsOpen) return;
            try {
                doUnfollow(new JSONObject().put("sessionId", sessionId));
            } catch (Throwable ignored) {}
            String prefix = qKey(sessionId, "");
            for (String key : questionStreams.keySet()) {
                if (!key.startsWith(prefix)) continue;
                String callId = key.substring(prefix.length());
                try {
                    doDetachQuestion(new JSONObject().put("sessionId", sessionId).put("callId", callId));
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
    }

    private Object doFollow(JSONObject args) throws Exception {
        final String sessionId = optString(args, "sessionId", "");
        if (sessionId.isEmpty()) throw new BridgeException("sessionId 不能为空");
        int maxMessages = args.optInt("maxMessages", 80);
        if (maxMessages <= 0) maxMessages = 80;
        final SocketCtx sc = requireLiveSocket();

        synchronized (stateLock) {
            if (sc != current || sc.retired) throw new BridgeException("DSH 事件流已断开");
            FollowEntry existing = follows.get(sessionId);
            if (existing != null && existing.generation == sc.generation && streams.containsKey(existing.streamId)) {
                JSONObject o = new JSONObject();
                put(o, "sessionId", sessionId);
                put(o, "following", true);
                return o;
            }
            final String streamId = UUID.randomUUID().toString();
            StreamHandler handler = new StreamHandler() {
                @Override public void onItem(Object value) {
                    JSONObject ev = new JSONObject();
                    put(ev, "kind", "follow");
                    put(ev, "sessionId", sessionId);
                    put(ev, "data", value != null ? value : JSONObject.NULL);
                    push(ev);
                }
                @Override public void onEnd() {
                    removeFollowMapping(sessionId, streamId);
                    pushFollowEnd(sessionId, null);
                }
                @Override public void onError(JSONObject error) {
                    removeFollowMapping(sessionId, streamId);
                    pushFollowEnd(sessionId, error != null ? optString(error, "message", "流错误") : "流错误");
                }
            };
            JSONObject request = new JSONObject();
            JSONObject address = new JSONObject();
            put(address, "kind", "session");
            put(address, "sessionId", sessionId);
            put(request, "address", address);
            put(request, "assistantStream", true);
            put(request, "maxMessages", maxMessages);
            JSONObject openArgs = new JSONObject();
            put(openArgs, "request", request);
            follows.put(sessionId, new FollowEntry(streamId, sc.generation));
            muxOpen(sc, streamId, "session/follow", openArgs, handler);
        }

        final String actKey = sc.generation + ":" + sessionId;
        if (activated.putIfAbsent(actKey, Boolean.TRUE) == null) {
            openActivationStream(sc, sessionId);
        }
        JSONObject o = new JSONObject();
        put(o, "sessionId", sessionId);
        put(o, "following", true);
        return o;
    }

    private void removeFollowMapping(String sessionId, String streamId) {
        FollowEntry fe = follows.get(sessionId);
        if (fe != null && fe.streamId.equals(streamId)) follows.remove(sessionId);
    }

    private void pushFollowEnd(String sessionId, String error) {
        JSONObject ev = new JSONObject();
        put(ev, "kind", "follow-end");
        put(ev, "sessionId", sessionId);
        if (error != null) put(ev, "error", error);
        push(ev);
    }

    private void openActivationStream(final SocketCtx sc, final String sessionId) {
        final String shortStreamId = UUID.randomUUID().toString();
        final AtomicBoolean done = new AtomicBoolean(false);
        final Runnable cleanup = new Runnable() {
            @Override public void run() {
                ScheduledFuture<?> f = activationTimers.remove(shortStreamId);
                if (f != null) { try { f.cancel(false); } catch (Exception ignored) {} }
            }
        };
        StreamHandler handler = new StreamHandler() {
            @Override public void onItem(Object value) {
                if (done.get() || !(value instanceof JSONObject)) return;
                if ("snapshot".equals(optString((JSONObject) value, "type", ""))) {
                    if (done.compareAndSet(false, true)) {
                        streams.remove(shortStreamId);
                        cleanup.run();
                        sendRaw(sc, DshMuxProtocol.cancelFrame(shortStreamId));
                    }
                }
            }
            @Override public void onEnd() {
                done.set(true);
                streams.remove(shortStreamId);
                cleanup.run();
            }
            @Override public void onError(JSONObject error) {
                done.set(true);
                streams.remove(shortStreamId);
                cleanup.run();
            }
        };
        JSONObject address = new JSONObject();
        put(address, "kind", "session");
        put(address, "sessionId", sessionId);
        JSONObject request = new JSONObject();
        put(request, "address", address);
        put(request, "activate", true);
        put(request, "maxMessages", 1);
        JSONObject openArgs = new JSONObject();
        put(openArgs, "request", request);
        try {
            muxOpen(sc, shortStreamId, "session/follow", openArgs, handler);
            ScheduledFuture<?> fut = scheduler.schedule(new Runnable() {
                @Override public void run() {
                    if (done.compareAndSet(false, true)) {
                        streams.remove(shortStreamId);
                        cleanup.run();
                        sendRaw(sc, DshMuxProtocol.cancelFrame(shortStreamId));
                    }
                }
            }, ACTIVATE_TIMEOUT_MS, TimeUnit.MILLISECONDS);
            activationTimers.put(shortStreamId, fut);
            if (done.get() && activationTimers.remove(shortStreamId, fut)) fut.cancel(false);
        } catch (Exception ignored) {
            done.set(true);
            streams.remove(shortStreamId);
            cleanup.run();
        }
    }

    private Object doUnfollow(JSONObject args) throws Exception {
        String sessionId = optString(args, "sessionId", "");
        if (sessionId.isEmpty()) throw new BridgeException("sessionId 不能为空");
        FollowEntry fe = follows.remove(sessionId);
        if (fe != null) {
            streams.remove(fe.streamId);
            sendCancelOnCurrent(fe.streamId);
        }
        JSONObject o = new JSONObject();
        put(o, "sessionId", sessionId);
        put(o, "following", false);
        return o;
    }

    // ------------------------------------------------------------------
    // userQuestions/attachWait
    // ------------------------------------------------------------------

    private static String qKey(String sessionId, String callId) {
        return sessionId.length() + ":" + sessionId + callId;
    }

    private Object doAttachQuestion(JSONObject args) throws Exception {
        final String sessionId = optString(args, "sessionId", "");
        final String callId = optString(args, "callId", "");
        if (sessionId.isEmpty() || callId.isEmpty()) throw new BridgeException("sessionId 和 callId 不能为空");
        final SocketCtx sc = requireLiveSocket();
        final String key = qKey(sessionId, callId);
        synchronized (stateLock) {
            if (sc != current || sc.retired) throw new BridgeException("DSH 事件流已断开");
            String old = questionStreams.get(key);
            if (old != null && streams.containsKey(old)) {
                JSONObject o = new JSONObject();
                put(o, "attached", true);
                return o;
            }
            final String streamId = UUID.randomUUID().toString();
            StreamHandler handler = new StreamHandler() {
                @Override public void onItem(Object value) {
                    JSONObject ev = new JSONObject();
                    put(ev, "kind", "question-wait");
                    put(ev, "sessionId", sessionId);
                    put(ev, "callId", callId);
                    put(ev, "data", value != null ? value : JSONObject.NULL);
                    push(ev);
                }
                @Override public void onEnd() { endQuestion(key, streamId, sessionId, callId, null); }
                @Override public void onError(JSONObject error) {
                    endQuestion(key, streamId, sessionId, callId, error != null ? optString(error, "message", "流错误") : "流错误");
                }
            };
            JSONObject openArgs = new JSONObject();
            put(openArgs, "agentId", sessionId);
            put(openArgs, "callId", callId);
            questionStreams.put(key, streamId);
            muxOpen(sc, streamId, "userQuestions/attachWait", openArgs, handler);
        }
        JSONObject o = new JSONObject();
        put(o, "attached", true);
        return o;
    }

    private void endQuestion(String key, String streamId, String sessionId, String callId, String error) {
        streams.remove(streamId);
        if (streamId.equals(questionStreams.get(key))) questionStreams.remove(key);
        JSONObject ev = new JSONObject();
        put(ev, "kind", "question-wait-end");
        put(ev, "sessionId", sessionId);
        put(ev, "callId", callId);
        if (error != null && !error.isEmpty()) put(ev, "error", error);
        push(ev);
    }

    private Object doDetachQuestion(JSONObject args) throws Exception {
        String sessionId = optString(args, "sessionId", "");
        String callId = optString(args, "callId", "");
        if (sessionId.isEmpty() || callId.isEmpty()) throw new BridgeException("sessionId 和 callId 不能为空");
        String streamId = questionStreams.remove(qKey(sessionId, callId));
        if (streamId != null) {
            streams.remove(streamId);
            sendCancelOnCurrent(streamId);
        }
        JSONObject o = new JSONObject();
        put(o, "attached", false);
        return o;
    }

    // ------------------------------------------------------------------
    // Service import (key stays native, never returned or emitted)
    // ------------------------------------------------------------------

    private Object importService(JSONObject args, boolean fromUserKey) throws Exception {
        String key = null;
        try {
            String base = optString(args, "base", "").trim();
            if (!validServiceBase(base)) throw new BridgeException("请输入不含凭据和参数的 HTTPS 接口根地址");
            String api = optString(args, "api", "openai-completions");
            if (api.isEmpty()) api = "openai-completions";
            if (!"openai-completions".equals(api) && !"openai-responses".equals(api))
                throw new BridgeException("不支持的接口协议: " + api);
            host.validateServiceBase(base);
            if (fromUserKey) {
                key = optString(args, "key", "");
                if (key.isEmpty()) key = optString(args, "apiKey", "");
                if (!key.matches("[!-~]{1,4096}") || key.contains("{{secret:")) {
                    key = null;
                    throw new BridgeException("API 密钥格式不正确");
                }
            } else {
                String serviceId = optString(args, "serviceId", "");
                if (!serviceId.matches("[A-Za-z0-9_-]{1,64}")) throw new BridgeException("serviceId 不合法");
                key = host.resolveServiceKey(serviceId, base);
                if (key == null || key.isEmpty()) throw new BridgeException("未找到该服务的密钥");
            }
            return doImportWithKey(args, base, api, key, fromUserKey ? "LINGDA_MANUAL_KEY" : null);
        } catch (Exception e) {
            String msg = e.getMessage();
            if (msg == null || msg.trim().isEmpty()) msg = e.getClass().getSimpleName();
            if (key != null && !key.isEmpty()) msg = msg.replace(key, "***");
            if (msg.length() > 600) msg = msg.substring(0, 600);
            throw new BridgeException(msg);
        }
    }

    private Object doImportWithKey(JSONObject args, String base, String api, String key, String primaryRefOverride) throws Exception {
        // The shared text API is an already bound credential. Use the exact saved
        // model even when GET /models is unsupported or omits a private deployment.
        JSONArray saved = null;
        String route = deriveRoute(base, optString(args, "route", ""));
        if (args.optBoolean("shared", false)) {
            String id = optString(args, "serviceId", "");
            if (primaryRefOverride != null || !"openai-completions".equals(api)
                    || !id.matches("[a-z0-9]+(?:_[a-z0-9]+)*") || id.length() > 41)
                throw new BridgeException("不支持的共享接口");
            route = "lingda-" + id.replace('_', '-');
            if (!route.equals(optString(args, "route", ""))) throw new BridgeException("接口标识不一致");
            String selected = optString(args, "model", "");
            if (!validSharedModel(selected) || selected.contains(key)) throw new BridgeException("请选择有效的模型 ID");
            saved = new JSONArray();
            add(saved, new JSONObject().put("id", selected));
            JSONArray ids = args.optJSONArray("models");
            if (ids != null) {
                for (int i = 0; i < Math.min(360, ids.length()); i++) {
                    String model = ids.optString(i, "");
                    if (validSharedModel(model) && !model.contains(key)) add(saved, new JSONObject().put("id", model));
                }
            }
        }
        String primaryRef = primaryRefOverride != null ? primaryRefOverride : deriveKeyRef(route);
        String fallbackRef = "LINGDA_SVC_" + shortHash(route + "|" + base);
        List<String> refs = Arrays.asList(primaryRef, fallbackRef);
        String refUsed = null;
        Exception lastCredError = null;
        for (String ref : refs) {
            try {
                JSONObject cArgs = new JSONObject();
                put(cArgs, "ref", ref);
                put(cArgs, "value", key);
                host.rpc("credentials/set", cArgs);
                refUsed = ref;
                break;
            } catch (Exception e) {
                lastCredError = e;
            }
        }
        if (refUsed == null) {
            if (lastCredError != null) throw lastCredError;
            throw new BridgeException("凭据写入失败");
        }

        JSONArray discovered = saved;
        if (saved == null) {
            JSONObject req = new JSONObject();
            put(req, "baseURL", base);
            put(req, "api", api);
            put(req, "apiKey", key);
            JSONObject discArgs = new JSONObject();
            put(discArgs, "settingsNs", "llm-pi-ai");
            put(discArgs, "request", req);
            Object discValue = host.rpc("llm/discoverModels", discArgs);
            if (discValue instanceof JSONArray) discovered = (JSONArray) discValue;
            else if (discValue instanceof JSONObject) discovered = ((JSONObject) discValue).optJSONArray("models");
        }

        JSONArray models = new JSONArray();
        Set<String> seen = new HashSet<>();
        if (discovered != null) {
            for (int i = 0; i < discovered.length(); i++) {
                JSONObject item = discovered.optJSONObject(i);
                if (item == null) continue;
                String id = optString(item, "id", "").trim();
                if (id.isEmpty() || !seen.add(id)) continue;
                JSONObject m = new JSONObject();
                put(m, "id", id);
                String name = optString(item, "name", "").trim();
                if (!name.isEmpty()) put(m, "name", name);
                long cw = item.optLong("contextWindow", 0L);
                if (cw > 0L) put(m, "contextWindow", cw);
                long mt = item.optLong("maxTokens", 0L);
                if (mt > 0L) put(m, "maxTokens", mt);
                add(models, m);
            }
        }
        String wantedModel = optString(args, "model", "").trim();
        if (models.length() == 0) {
            if (wantedModel.isEmpty()) throw new BridgeException("接口未发现可用模型，请指定 model");
            JSONObject m = new JSONObject();
            put(m, "id", wantedModel);
            add(models, m);
        }
        String defaultModel = null;
        if (!wantedModel.isEmpty()) {
            for (int i = 0; i < models.length(); i++) {
                if (wantedModel.equals(optString(models.optJSONObject(i), "id", ""))) {
                    defaultModel = wantedModel;
                    break;
                }
            }
        }
        if (defaultModel == null) defaultModel = optString(models.optJSONObject(0), "id", wantedModel);

        String displayName = optString(args, "displayName", "").trim();
        if (displayName.isEmpty()) displayName = defaultDisplayName(base, route);

        boolean mutated = false;
        Exception lastMutateError = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            long revision = readSettingsRevision();
            JSONObject mArgs = new JSONObject();
            put(mArgs, "ns", "llm-pi-ai");
            put(mArgs, "ops", buildProviderOps(route, displayName, api, base, refUsed, models));
            put(mArgs, "expectedRevision", revision);
            try {
                host.rpc("settings/mutate", mArgs);
                mutated = true;
                break;
            } catch (Exception e) {
                lastMutateError = e;
                String code = e instanceof RpcException ? ((RpcException) e).code : null;
                String msg = errorMessage(e);
                boolean conflict = "settings/conflict".equals(code)
                        || (code != null && code.contains("conflict"))
                        || msg.contains("settings/conflict");
                if (!conflict || attempt == 1) throw e;
            }
        }
        if (!mutated) {
            if (lastMutateError != null) throw lastMutateError;
            throw new BridgeException("settings/mutate 未完成");
        }

        JSONObject out = new JSONObject();
        put(out, "route", route);
        put(out, "modelCount", models.length());
        put(out, "defaultModel", defaultModel);
        return out;
    }

    private long readSettingsRevision() throws Exception {
        Object described = host.rpc("settings/describe", new JSONObject());
        if (!(described instanceof JSONObject)) throw new BridgeException("settings/describe 返回异常");
        JSONObject desc = (JSONObject) described;
        JSONArray namespaces = desc.optJSONArray("namespaces");
        if (namespaces != null) {
            for (int i = 0; i < namespaces.length(); i++) {
                JSONObject entry = namespaces.optJSONObject(i);
                if (entry != null && "llm-pi-ai".equals(optString(entry, "ns", ""))) {
                    long rev = entry.optLong("revision", -1L);
                    if (rev >= 0L) return rev;
                }
            }
        }
        long topRev = desc.optLong("revision", -1L);
        if (topRev >= 0L) return topRev;
        throw new BridgeException("未找到 llm-pi-ai 配置版本号");
    }

    private static JSONArray buildProviderOps(String route, String displayName, String api, String base,
                                               String refUsed, JSONArray models) {
        JSONArray ops = new JSONArray();
        add(ops, setOp(route, "displayName", displayName));
        add(ops, setOp(route, "api", api));
        add(ops, setOp(route, "baseURL", base));
        add(ops, setOp(route, "apiKeyEnv", refUsed));
        add(ops, setOp(route, "models", models));
        return ops;
    }

    private static JSONObject setOp(String route, String field, Object value) {
        JSONArray path = new JSONArray();
        add(path, "providers");
        add(path, route);
        add(path, field);
        JSONObject op = new JSONObject();
        put(op, "op", "set");
        put(op, "path", path);
        put(op, "value", value);
        return op;
    }

    private static boolean validSharedModel(String model) {
        return model != null && model.length() <= 160 && !model.contains("..") && !model.contains("://")
                && !model.matches("(?i)^(sk-|ak-|bearer).*")
                && model.matches("[a-zA-Z0-9_\\u3400-\\u9fff][a-zA-Z0-9_\\u3400-\\u9fff./:+@-]*");
    }

    private static boolean validServiceBase(String base) {
        return base != null && base.length() <= 512
                && base.matches("https://[a-z0-9.-]+(?:/[a-zA-Z0-9._~-]+)*")
                && !base.matches(".*/\\.{1,2}(?:/.*)?")
                && !base.matches("(?i).*/(?:sk-|bearer).*");
    }

    private static String deriveRoute(String base, String explicit) {
        String candidate = explicit != null ? explicit.trim() : "";
        if (candidate.isEmpty()) {
            String hostPart = "";
            try { hostPart = new URI(base).getHost(); } catch (Exception ignored) {}
            if (hostPart == null || hostPart.isEmpty()) hostPart = base;
            hostPart = hostPart.toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "").replaceFirst("^api\\.", "");
            int dot = hostPart.indexOf(".");
            if (dot > 0) hostPart = hostPart.substring(0, dot);
            candidate = "lingda-" + hostPart;
        }
        String clean = candidate.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9-]+", "-").replaceAll("-{2,}", "-");
        while (clean.startsWith("-")) clean = clean.substring(1);
        while (clean.endsWith("-")) clean = clean.substring(0, clean.length() - 1);
        if (clean.length() > 48) clean = clean.substring(0, 48).replaceAll("-+$", "");
        if (!ROUTE_PATTERN.matcher(clean).matches()) clean = "lingda-provider-" + shortHash(candidate).substring(0, 8).toLowerCase(Locale.ROOT);
        return clean;
    }

    private static String deriveKeyRef(String route) {
        String upper = route.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+", "_");
        return upper + "_API_KEY";
    }

    private static String defaultDisplayName(String base, String route) {
        try {
            String h = new URI(base).getHost();
            if (h != null && !h.isEmpty()) return h;
        } catch (Exception ignored) {}
        return route;
    }

    private static String shortHash(String s) {
        String hex = Integer.toHexString(s.hashCode()) + Integer.toHexString((s + "|lingda").hashCode());
        while (hex.length() < 12) hex = "0" + hex;
        return hex.substring(0, 12).toUpperCase(Locale.ROOT);
    }

    // ------------------------------------------------------------------
    // Terminal ops (terminal/* unary + terminal/attach duplex mux stream)
    // ------------------------------------------------------------------

    private Object doTermOpen(JSONObject args) throws Exception {
        String sessionId = optString(args, "sessionId", "");
        if (sessionId.isEmpty()) sessionId = optString(args, "agentId", "");
        if (sessionId.isEmpty()) throw new BridgeException("sessionId 不能为空");
        String termId = optString(args, "id", "");
        if (termId.isEmpty()) termId = optString(args, "termId", "");
        if (termId.isEmpty()) termId = UUID.randomUUID().toString();
        if (!isTermId(termId)) throw new BridgeException("终端 id 格式不正确");
        int cols = clamp(args.optInt("cols", 80), 2, 500);
        int rows = clamp(args.optInt("rows", 24), 1, 200);
        final String shellPath = optString(args, "shellPath", "");
        final String fTermId = termId;
        final String fSessionId = sessionId;
        final SocketCtx sc = requireLiveSocket();

        JSONObject req = new JSONObject();
        put(req, "id", termId);
        put(req, "cols", cols);
        put(req, "rows", rows);
        if (!shellPath.isEmpty()) put(req, "shellPath", shellPath);
        JSONObject createArgs = new JSONObject();
        put(createArgs, "agentId", sessionId);
        put(createArgs, "request", req);
        Object created = host.rpc("terminal/create", createArgs);
        JSONObject info = created instanceof JSONObject ? (JSONObject) created : new JSONObject();
        if (!info.has("id")) put(info, "id", termId);

        final String streamId = UUID.randomUUID().toString();
        final TermEntry te = new TermEntry(termId, sessionId, streamId, sc, cols, rows);
        StreamHandler handler = new StreamHandler() {
            @Override public void onItem(Object value) {
                JSONObject ev = new JSONObject();
                put(ev, "kind", "terminal");
                put(ev, "id", fTermId);
                put(ev, "data", value != null ? value : JSONObject.NULL);
                push(ev);
            }
            @Override public void onEnd() { endTerm(fTermId, te, null); }
            @Override public void onError(JSONObject error) {
                endTerm(fTermId, te, error != null ? optString(error, "message", "流错误") : "流错误");
            }
        };
        JSONObject attachArgs = new JSONObject();
        put(attachArgs, "agentId", sessionId);
        put(attachArgs, "id", termId);
        synchronized (stateLock) {
            if (sc != current || sc.retired) throw new BridgeException("DSH 事件流已断开");
            TermEntry prev = terms.get(termId);
            if (prev != null) {
                streams.remove(prev.streamId);
                sendRaw(prev.socket, DshMuxProtocol.cancelFrame(prev.streamId));
            }
            terms.put(termId, te);
            muxOpen(sc, streamId, "terminal/attach", attachArgs, handler);
        }

        JSONObject out = new JSONObject();
        put(out, "id", termId);
        put(out, "termId", termId);
        put(out, "sessionId", sessionId);
        put(out, "info", info);
        put(out, "attached", true);
        // A stream being opened does not imply the PTY is writable.
        put(out, "requireSnapshot", true);
        return out;
    }

    private void endTerm(String termId, TermEntry te, String error) {
        streams.remove(te.streamId);
        if (terms.get(termId) == te) terms.remove(termId);
        pushTerminalEnd(termId, error);
    }

    private void pushTerminalEnd(String termId, String error) {
        JSONObject data = new JSONObject();
        put(data, "type", "end");
        if (error != null && !error.isEmpty()) put(data, "error", error);
        JSONObject ev = new JSONObject();
        put(ev, "kind", "terminal");
        put(ev, "id", termId);
        put(ev, "data", data);
        push(ev);
    }

    private Object doTermInput(JSONObject args) throws Exception {
        String id = optString(args, "id", "");
        if (id.isEmpty()) id = optString(args, "termId", "");
        TermEntry te = id.isEmpty() ? null : terms.get(id);
        if (te == null) throw new BridgeException("终端未连接，请先 dsh_term_open");
        Object rawData = args != null ? args.opt("data") : null;
        if (!(rawData instanceof String)) throw new BridgeException("data 必须是字符串");
        String data = (String) rawData;
        int i = 0;
        int n = data.length();
        int lastSequence = 0;
        while (i < n) {
            int end = i;
            int bytes = 0;
            while (end < n) {
                int cp = data.codePointAt(end);
                int cl = Character.charCount(cp);
                int b = cp <= 0x7F ? 1 : (cp <= 0x7FF ? 2 : (cp <= 0xFFFF ? 3 : 4));
                if (bytes + b > 8192) break;
                bytes += b;
                end += cl;
            }
            JSONObject v = new JSONObject();
            put(v, "type", "write");
            lastSequence = te.seq.incrementAndGet();
            put(v, "sequence", lastSequence);
            put(v, "data", data.substring(i, end));
            if (!sendRaw(te.socket, DshMuxProtocol.itemFrame(te.streamId, v)))
                throw new BridgeException("终端输入发送失败");
            i = end;
        }
        JSONObject o = new JSONObject();
        put(o, "sent", true);
        // Return the last write sequence so the UI can distinguish transport
        // success from a host ACK (which can refuse the write).
        put(o, "lastSequence", lastSequence);
        return o;
    }

    private Object doTermResize(JSONObject args) throws Exception {
        String id = optString(args, "id", "");
        if (id.isEmpty()) id = optString(args, "termId", "");
        TermEntry te = id.isEmpty() ? null : terms.get(id);
        if (te == null) throw new BridgeException("终端未连接，请先 dsh_term_open");
        int cols = clamp(args.optInt("cols", te.cols), 2, 500);
        int rows = clamp(args.optInt("rows", te.rows), 1, 200);
        te.cols = cols;
        te.rows = rows;
        JSONObject v = new JSONObject();
        put(v, "type", "resize");
        put(v, "sequence", te.seq.incrementAndGet());
        put(v, "cols", cols);
        put(v, "rows", rows);
        if (!sendRaw(te.socket, DshMuxProtocol.itemFrame(te.streamId, v)))
            throw new BridgeException("终端尺寸调整发送失败");
        JSONObject o = new JSONObject();
        put(o, "resized", true);
        put(o, "cols", cols);
        put(o, "rows", rows);
        return o;
    }

    private Object doTermClose(JSONObject args) throws Exception {
        String id = optString(args, "id", "");
        if (id.isEmpty()) id = optString(args, "termId", "");
        if (id.isEmpty()) throw new BridgeException("终端 id 不能为空");
        TermEntry te = terms.remove(id);
        String agentId = null;
        if (te != null) {
            agentId = te.sessionId;
            streams.remove(te.streamId);
            sendRaw(te.socket, DshMuxProtocol.cancelFrame(te.streamId));
        }
        if (agentId == null || agentId.isEmpty()) {
            agentId = optString(args, "agentId", "");
            if (agentId.isEmpty()) agentId = optString(args, "sessionId", "");
        }
        if (!agentId.isEmpty()) {
            JSONObject closeArgs = new JSONObject();
            put(closeArgs, "agentId", agentId);
            put(closeArgs, "id", id);
            host.rpc("terminal/close", closeArgs);
        }
        if (te != null) pushTerminalEnd(id, null);
        JSONObject o = new JSONObject();
        put(o, "closed", true);
        put(o, "id", id);
        return o;
    }

    // ------------------------------------------------------------------
    // Shared plumbing
    // ------------------------------------------------------------------

    private void muxOpen(SocketCtx sc, String streamId, String endpoint, JSONObject args, StreamHandler handler) throws BridgeException {
        streams.put(streamId, handler);
        if (!sendRaw(sc, DshMuxProtocol.openFrame(streamId, endpoint, args))) {
            streams.remove(streamId);
            throw new BridgeException("DSH 流打开失败: " + endpoint);
        }
    }

    private void sendCancelOnCurrent(String streamId) {
        SocketCtx sc = current;
        if (sc != null) sendRaw(sc, DshMuxProtocol.cancelFrame(streamId));
    }

    private boolean sendRaw(SocketCtx sc, JSONObject frame) {
        if (sc == null || sc.retired || sc.conn == null || frame == null) return false;
        try {
            return sc.conn.send(DshMuxProtocol.encode(frame));
        } catch (Throwable t) {
            return false;
        }
    }

    private void push(JSONObject event) {
        if (closed || event == null || sink == null) return;
        try {
            JSONArray batch = new JSONArray();
            batch.put(event);
            if (batch.toString().length() > MAX_PUSH_CHARS) return;
            sink.emit(batch);
        } catch (Throwable ignored) {
        }
    }

    private void postOnExecutor(Runnable r) {
        if (closed) return;
        try {
            executor.execute(r);
        } catch (RejectedExecutionException ignored) {
        }
    }

    private static int clamp(int value, int min, int max) {
        return value < min ? min : (value > max ? max : value);
    }

    private static boolean isTermId(String id) {
        if (id == null || id.isEmpty() || id.length() > 128) return false;
        for (int i = 0; i < id.length(); i++) {
            char c = id.charAt(i);
            boolean ok = (c >= "a".charAt(0) && c <= "z".charAt(0))
                    || (c >= "A".charAt(0) && c <= "Z".charAt(0))
                    || (c >= "0".charAt(0) && c <= "9".charAt(0))
                    || c == '_' || c == '-';
            if (!ok) return false;
        }
        return true;
    }

    private static int derivePort(String origin) {
        if (origin == null) return 0;
        try { return new URI(origin).getPort(); } catch (Exception e) { return 0; }
    }

    private static ThreadFactory daemonThreadFactory(final String prefix) {
        return new ThreadFactory() {
            private final AtomicInteger counter = new AtomicInteger(0);
            @Override public Thread newThread(Runnable r) {
                Thread t = new Thread(r, prefix + "-" + counter.incrementAndGet());
                t.setDaemon(true);
                return t;
            }
        };
    }
}
