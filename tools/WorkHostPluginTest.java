package app.modelhub;

import app.modelhub.LingdaRuntime.WorkError;
import java.io.*;
import java.lang.reflect.Field;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.json.*;

public class WorkHostPluginTest {
    private static final String TOKEN = "tok_test_1234567890";
    private static final String COOKIE = "dsh_session=session-abc";
    private static final String FALLBACK = "插件已响应，没有文字结果。跳转和其他附加动作未执行。";
    private static final String SYNC_TEXT = "同步提示\n插入文本\n补丁文本";
    private static final String EARLY_TEXT = "异步完成\n完成toast";
    private static final String LATE_TEXT = "稍后复制结果";

    private interface Action { void run() throws Exception; }

    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }

    private static void eq(Object expected, Object actual, String msg) {
        if (!Objects.equals(expected, actual)) throw new AssertionError(msg + " expected=<" + expected + "> actual=<" + actual + ">");
    }

    private static void expectError(Action a, String contains) throws Exception {
        try {
            a.run();
        } catch (Throwable t) {
            check(t instanceof WorkError, "expected WorkError containing '" + contains + "' but got " + t.getClass().getName() + ": " + t.getMessage());
            String msg = t.getMessage();
            check(msg != null && msg.contains(contains), "WorkError message '" + msg + "' does not contain '" + contains + "'");
            return;
        }
        throw new AssertionError("expected WorkError containing '" + contains + "' but nothing was thrown");
    }

    private static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    public static void main(String[] args) throws Exception {
        testBuildInvokeRequest();
        testEffectExtraction();
        testPendingFrames();
        MockBridge mock = new MockBridge();
        try {
            mock.start();
            testEndToEnd(mock);
        } finally {
            mock.close();
        }
        sleep(120);
        System.out.println("WorkHostPluginTest OK");
    }

    private static JSONObject action(String pkg, String id, String surface) throws Exception {
        return new JSONObject().put("key", pkg + ":" + surface + ":" + id).put("pkg", pkg).put("id", id).put("surface", surface).put("acceptsText", true).put("rev", "1.2.0");
    }

    private static void testBuildInvokeRequest() throws Exception {
        JSONObject d = new JSONObject().put("text", "你好").put("thread", "thread-1");
        JSONObject r = WorkHost.Peer.buildInvokeRequest(action("pkg.a", "i1", "composer.actions"), d);
        eq(1, r.getInt("v"), "req.v");
        eq("zh-CN", r.getString("locale"), "req.locale");
        eq("你好", r.getJSONObject("context").getString("draft"), "composer draft context");
        check(!r.getJSONObject("scope").has("sessionId"),"local thread not a DSH session");
        eq("composer.actions", r.getString("surface"), "req.surface");
        eq("pkg.a", r.getString("pkg"), "req.pkg");
        eq("i1", r.getString("id"), "req.id");

        r = WorkHost.Peer.buildInvokeRequest(action("pkg.a", "i2", "message.actions"), d);
        eq("你好", r.getJSONObject("context").getString("message"), "message context");
        check(!r.getJSONObject("context").has("draft"), "message context has no draft");

        expectError(() -> WorkHost.Peer.buildInvokeRequest(action("pkg.a","i3","session.actions"),d),"真实的 DSH 会话");
        r=WorkHost.Peer.buildInvokeRequest(action("pkg.a","no-text","composer.tools").put("acceptsText",false),d);
        eq(0,r.getJSONObject("context").length(),"no wants, no content");

        r = WorkHost.Peer.buildInvokeRequest(action("pkg.a", "i4", "composer.tools"), new JSONObject().put("text", "x"));
        check(!r.getJSONObject("scope").has("sessionId"), "empty thread omits sessionId");
        eq("x", r.getJSONObject("context").getString("draft"), "tools draft context");

        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 4096; i++) sb.append('a');
        WorkHost.Peer.buildInvokeRequest(action("pkg.a", "i5", "composer.actions"), new JSONObject().put("text", sb.toString()));
        sb.append('b');
        final String tooLong = sb.toString();
        expectError(() -> WorkHost.Peer.buildInvokeRequest(action("pkg.a", "i5", "composer.actions"), new JSONObject().put("text", tooLong)), "输入最多 4096 字");
        expectError(() -> WorkHost.Peer.buildInvokeRequest(null, new JSONObject()), "缺少插件运行参数");
        expectError(() -> WorkHost.Peer.buildInvokeRequest(action("pkg.a", "i5", "composer.actions"), null), "缺少插件运行参数");
        expectError(() -> WorkHost.Peer.buildInvokeRequest(new JSONObject().put("pkg", "").put("id", "x").put("surface", "composer.actions"), new JSONObject()), "插件操作信息不完整");
    }

    private static void testEffectExtraction() throws Exception {
        JSONArray arr = new JSONArray()
            .put(new JSONObject().put("type", "toast").put("text", "提示一"))
            .put(new JSONObject().put("type", "insert").put("text", "插入内容"))
            .put(new JSONObject().put("type", "copy").put("text", "复制内容"))
            .put(new JSONObject().put("type", "link").put("url", "https://example.com"))
            .put(new JSONObject().put("type", "open").put("page", "home"));
        eq("提示一\n插入内容\n复制内容", WorkHost.Peer.effectText(arr), "toast/insert/copy joined");
        eq("提示一\n插入内容\n复制内容", WorkHost.Peer.displayText(arr), "displayText joined");

        JSONArray shortArr = new JSONArray().put(new JSONObject().put("toast", "简写提示")).put(new JSONObject().put("copy", "简写复制"));
        eq("简写提示\n简写复制", WorkHost.Peer.effectText(shortArr), "single-key shorthand");

        JSONArray onlyJump = new JSONArray().put(new JSONObject().put("type", "open").put("page", "p")).put(new JSONObject().put("type", "link").put("url", "https://a.b"));
        eq(FALLBACK, WorkHost.Peer.displayText(onlyJump), "non-text effects fallback");
        eq(FALLBACK, WorkHost.Peer.displayText(null), "null effects fallback");
        eq(FALLBACK, WorkHost.Peer.displayText(new JSONArray()), "empty effects fallback");

        JSONArray patch = new JSONArray().put(new JSONObject().put("type", "patch").put("data", new JSONObject().put("text", "面板新文本")));
        eq("面板新文本", WorkHost.Peer.effectText(patch), "patch data.text");

        JSONArray modal = new JSONArray()
            .put(new JSONObject().put("type", "modal").put("title", "标题").put("body", "正文"))
            .put(new JSONObject().put("type", "alert").put("message", "提醒消息"))
            .put(new JSONObject().put("type", "confirm").put("title", "确认标题").put("text", "确认内容"))
            .put(new JSONObject().put("sheet", new JSONObject().put("title", "抽屉标题").put("text", "抽屉正文")));
        eq("标题\n正文\n提醒消息\n确认标题\n确认内容\n抽屉标题\n抽屉正文", WorkHost.Peer.effectText(modal), "modal/alert/confirm/sheet texts");

        StringBuilder longSb = new StringBuilder();
        for (int i = 0; i < 9000; i++) longSb.append('x');
        JSONArray longArr = new JSONArray().put(new JSONObject().put("type", "copy").put("text", longSb.toString()));
        eq(8000, WorkHost.Peer.displayText(longArr).length(), "displayText truncated at 8000");
    }

    private static void testPendingFrames() throws Exception {
        JSONArray effects = WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "done").put("pending", "p1").put("effects", new JSONArray().put(new JSONObject().put("type", "insert").put("text", "完成"))));
        eq(1, effects.length(), "done effects length");
        eq(0, WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "done").put("pending", "p1")).length(), "done without effects -> empty array");

        expectError(() -> WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "void").put("reason", "timeout").put("pending", "p")), "超时");
        expectError(() -> WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "void").put("reason", "error").put("pending", "p")), "失败");
        expectError(() -> WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "void").put("reason", "cancelled").put("pending", "p")), "取消");
        expectError(() -> WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "void").put("reason", "error").put("error", new JSONObject().put("message", "真实错误原因"))), "真实错误原因");
        expectError(() -> WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "done").put("isError", true).put("content", new JSONArray().put(new JSONObject().put("type", "text").put("text", "内容错误文本")))), "内容错误文本");
        expectError(() -> WorkHost.Peer.pendingFrameEffects(new JSONObject().put("t", "other")), "未知的插件异步消息");
        expectError(() -> WorkHost.Peer.checkErrorResult(new JSONObject().put("isError", true).put("error", new JSONObject().put("message", "isErrorMsg"))), "isErrorMsg");
        expectError(() -> WorkHost.Peer.checkErrorResult(new JSONObject().put("error", "字符串错误")), "字符串错误");
        WorkHost.Peer.checkErrorResult(new JSONObject().put("v", 1).put("effects", new JSONArray()));
    }

    private static void testEndToEnd(MockBridge mock) throws Exception {
        expectError(() -> new WorkHost.Peer(mock.base(), "bad-token"), "配对链接格式不正确");
        expectError(() -> new WorkHost.Peer(mock.base(), "wrong_token_123456"), "配对失败");
        WorkHost.Peer peer = new WorkHost.Peer(mock.base(), TOKEN);
        eq(mock.base(), peer.originUrl(), "peer origin");
        eq(COOKIE, peer.cookieHeader(), "cookie stored after pairing");

        JSONArray catalog = peer.actions();
        check(catalog.length() == 9, "catalog length 9, got " + catalog.length());
        Map<String, JSONObject> byId = new HashMap<>();
        for (int i = 0; i < catalog.length(); i++) {
            JSONObject a = catalog.getJSONObject(i);
            byId.put(a.getString("id"), a);
        }

        // 1. staticEffects priority: no HTTP invoke, no WebSocket
        int httpBefore = mock.httpInvokeCount.get();
        int wsBefore = mock.wsOpenCount.get();
        JSONObject staticRes = peer.invokeResult(byId.get("static"), new JSONObject().put("text", "输入"));
        eq(true, staticRes.getBoolean("usedStatic"), "static usedStatic");
        eq("静态提示", staticRes.getString("text"), "static text");
        eq(1, staticRes.getJSONArray("effects").length(), "static effects raw array");
        eq("静态提示", peer.invoke(byId.get("static"), new JSONObject()), "static invoke returns String");
        eq(httpBefore, mock.httpInvokeCount.get(), "static did not call HTTP invoke");
        eq(wsBefore, mock.wsOpenCount.get(), "static did not open WS");

        // 2. sync invoke: effects preserved + text extracted + invoke returns String
        JSONObject syncAction = byId.get("sync");
        JSONObject syncRes = peer.invokeResult(syncAction, new JSONObject().put("text", "hi").put("thread", "t1"));
        eq(false, syncRes.getBoolean("usedStatic"), "sync usedStatic false");
        eq(syncAction.getString("key"), syncRes.getString("key"), "sync key");
        eq(4, syncRes.getJSONArray("effects").length(), "sync raw effects length 4");
        eq(SYNC_TEXT, syncRes.getString("text"), "sync extracted text");
        Object invSync = peer.invoke(syncAction, new JSONObject().put("text", "hi"));
        check(invSync instanceof String, "Peer.invoke must return String");
        eq(SYNC_TEXT, invSync, "Peer.invoke string equals result text");
        check(!mock.seenStreamIds.isEmpty() && mock.seenStreamIds.get(0).startsWith("conn-"), "HTTP invoke carried stream conn id");

        // 3. pending done before HTTP response (protocol §4.7 out-of-order)
        String early = peer.invoke(byId.get("async-early"), new JSONObject().put("text", "go"));
        eq(EARLY_TEXT, early, "pending done arriving before HTTP response");

        // 4. pending done after HTTP response via invokeResult
        JSONObject lateRes = peer.invokeResult(byId.get("async-late"), new JSONObject().put("text", "go"));
        eq(false, lateRes.getBoolean("usedStatic"), "async usedStatic false");
        eq(LATE_TEXT, lateRes.getString("text"), "async late text");
        eq(1, lateRes.getJSONArray("effects").length(), "async late raw effects");

        // 5. void error -> WorkError + client sends cancel
        expectError(() -> peer.invoke(byId.get("async-void-error"), new JSONObject()), "失败");
        check(waitFor(new Callable<Boolean>() { public Boolean call() { return mock.cancelledIds.contains("pErr03"); } }, 2000), "client sent cancel after void error");

        // 6. void timeout -> WorkError timeout
        expectError(() -> peer.invoke(byId.get("async-void-timeout"), new JSONObject()), "超时");

        // 7. WS closed mid-pending -> fast WorkError, not hang
        long t0 = System.currentTimeMillis();
        expectError(() -> peer.invoke(byId.get("async-close"), new JSONObject()), "插件异步");
        check(System.currentTimeMillis() - t0 < 4000, "WS close failure surfaced quickly");

        // 8. HTTP 409 error body message surfaced
        expectError(() -> peer.invoke(byId.get("http-409"), new JSONObject()), "no-stream detail msg");

        // 9. isError HTTP 200 result surfaced
        expectError(() -> peer.invoke(byId.get("isError"), new JSONObject()), "插件显式错误");

        // 10. no temporary WS leaked after all invocations
        check(waitFor(new Callable<Boolean>() { public Boolean call() { return mock.wsByConn.isEmpty(); } }, 3000), "all temporary WS connections closed");

        // 11. direct BridgeStream lifecycle: cache, local timeout, cancel frame
        WorkHost.BridgeStream stream = new WorkHost.BridgeStream(mock.base(), COOKIE);
        try {
            stream.open(5000);
            check(stream.connId() != null && stream.connId().startsWith("conn-"), "BridgeStream connId from welcome");
            final String sid = stream.connId();
            MockBridge.WsSession sess = mock.wsByConn.get(sid);
            check(sess != null, "mock registered stream session");
            sess.sendJson(new JSONObject().put("t", "done").put("pending", "pBuffered").put("effects", new JSONArray().put(new JSONObject().put("type", "toast").put("text", "缓冲结果"))));
            sleep(80);
            JSONObject cached = stream.await("pBuffered", 2000);
            eq("缓冲结果", cached.getJSONArray("effects").getJSONObject(0).getString("text"), "BridgeStream buffered early done");
            long a0 = System.currentTimeMillis();
            expectError(() -> stream.await("pNeverArrives", 200), "超时");
            long dt = System.currentTimeMillis() - a0;
            check(dt >= 150 && dt < 1500, "local timeout respected, ms=" + dt);
            stream.sendCancel("pCancelMe");
            expectError(() -> WorkHost.Peer.pendingFrameEffects(stream.await("pCancelMe", 2000)), "取消");
        } finally {
            stream.close();
        }
        check(waitFor(new Callable<Boolean>() { public Boolean call() { return mock.wsByConn.isEmpty(); } }, 3000), "BridgeStream.close released WS");

        // 12. WorkHost.handle contract
        final WorkHost host = new WorkHost(null);
        final JSONObject params = new JSONObject().put("key", syncAction.getString("key")).put("rev", "1.2.0").put("thread", "thread-h").put("text", "hello");
        expectError(() -> host.handle("plugin_run", params, null), "请先启动本机插件服务");
        expectError(() -> host.handle("plugin_invoke", new JSONObject(params.toString()).put("autoStart", true), null), "请先启动本机插件服务");

        Field f = WorkHost.class.getDeclaredField("local");
        f.setAccessible(true);
        f.set(host, peer);

        Object runVal = host.handle("plugin_run", params, null);
        check(runVal instanceof String, "handle(plugin_run) must return String, got " + runVal.getClass());
        eq(SYNC_TEXT, runVal, "handle(plugin_run) string");

        Object invokeVal = host.handle("plugin_invoke", params, null);
        check(invokeVal instanceof JSONObject, "handle(plugin_invoke) must return JSONObject, got " + invokeVal.getClass());
        JSONObject jo = (JSONObject) invokeVal;
        eq(SYNC_TEXT, jo.getString("text"), "plugin_invoke text matches plugin_run");
        check(jo.has("effects") && jo.getJSONArray("effects").length() == 4, "plugin_invoke effects array");
        check(jo.has("staticEffects"), "plugin_invoke staticEffects field present");
        eq(false, jo.getBoolean("usedStatic"), "plugin_invoke usedStatic");
        eq(syncAction.getString("key"), jo.getString("key"), "plugin_invoke key");

        Object invokeEarly = host.handle("plugin_invoke", new JSONObject(params.toString()).put("key", byId.get("async-early").getString("key")), null);
        check(invokeEarly instanceof JSONObject, "plugin_invoke pending returns JSONObject");
        eq(EARLY_TEXT, ((JSONObject) invokeEarly).getString("text"), "plugin_invoke pending text");
        Object runEarly = host.handle("plugin_run", new JSONObject(params.toString()).put("key", byId.get("async-early").getString("key")), null);
        check(runEarly instanceof String, "plugin_run pending still returns String");
        eq(EARLY_TEXT, runEarly, "plugin_run pending text");

        expectError(() -> host.handle("plugin_invoke", new JSONObject(params.toString()).put("rev", "9.9.9"), null), "插件版本已变化");
        expectError(() -> host.handle("plugin_run", new JSONObject(params.toString()).put("key", "no:such:key"), null), "此操作不再可用");
    }

    private interface Callable<T> { T call(); }
    private static boolean waitFor(Callable<Boolean> c, long timeoutMs) throws Exception {
        long end = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < end) {
            if (Boolean.TRUE.equals(c.call())) return true;
            sleep(30);
        }
        return Boolean.TRUE.equals(c.call());
    }

    private static String readHttpLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 16384) throw new IOException("header line too long");
        }
        if (c == -1 && b.size() == 0) return null;
        return new String(b.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private static void sendHttp(Socket s, int status, String reason, Map<String, String> headers, byte[] body) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        if (headers != null) for (Map.Entry<String, String> e : headers.entrySet()) sb.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
        sb.append("Content-Length: ").append(body == null ? 0 : body.length).append("\r\n");
        if (status != 101) sb.append("Connection: close\r\n");
        sb.append("\r\n");
        OutputStream out = s.getOutputStream();
        out.write(sb.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (body != null && body.length > 0) out.write(body);
        out.flush();
    }

    private static void sendJsonHttp(Socket s, int status, JSONObject body) throws IOException {
        Map<String, String> h = new HashMap<>();
        h.put("Content-Type", "application/json; charset=utf-8");
        sendHttp(s, status, status == 200 ? "OK" : "Error", h, body.toString().getBytes(StandardCharsets.UTF_8));
    }

    static final class MockBridge {
        ServerSocket server;
        final AtomicInteger httpInvokeCount = new AtomicInteger();
        final AtomicInteger wsOpenCount = new AtomicInteger();
        final AtomicInteger connSeq = new AtomicInteger();
        final Map<String, WsSession> wsByConn = new ConcurrentHashMap<>();
        final List<String> cancelledIds = Collections.synchronizedList(new ArrayList<String>());
        final List<String> seenStreamIds = Collections.synchronizedList(new ArrayList<String>());
        final Set<Socket> sockets = ConcurrentHashMap.newKeySet();
        volatile boolean running = true;

        String base() { return "http://127.0.0.1:" + server.getLocalPort(); }

        void start() throws Exception {
            server = new ServerSocket();
            server.bind(new InetSocketAddress("127.0.0.1", 0));
            Thread t = new Thread(new Runnable() { public void run() { acceptLoop(); } }, "mock-bridge-accept");
            t.setDaemon(true);
            t.start();
        }

        void close() {
            running = false;
            try { server.close(); } catch (Exception ignored) {}
            for (Socket s : sockets) { try { s.close(); } catch (Exception ignored) {} }
            sockets.clear();
        }

        private void acceptLoop() {
            while (running) {
                try {
                    final Socket s = server.accept();
                    sockets.add(s);
                    s.setSoTimeout(15000);
                    s.setTcpNoDelay(true);
                    Thread t = new Thread(new Runnable() { public void run() { handleSocket(s); } }, "mock-bridge-conn");
                    t.setDaemon(true);
                    t.start();
                } catch (Exception e) {
                    if (!running) return;
                }
            }
        }

        private void handleSocket(Socket s) {
            try {
                InputStream in = s.getInputStream();
                String reqLine = readHttpLine(in);
                if (reqLine == null || reqLine.isEmpty()) { s.close(); sockets.remove(s); return; }
                String[] parts = reqLine.split(" ");
                if (parts.length < 2) { s.close(); sockets.remove(s); return; }
                String method = parts[0], path = parts[1];
                Map<String, String> headers = new HashMap<>();
                String line;
                while ((line = readHttpLine(in)) != null && !line.isEmpty()) {
                    int idx = line.indexOf(':');
                    if (idx > 0) {
                        String k = line.substring(0, idx).trim().toLowerCase(Locale.ROOT);
                        String v = line.substring(idx + 1).trim();
                        if (headers.containsKey(k)) headers.put(k, headers.get(k) + "; " + v);
                        else headers.put(k, v);
                    }
                }
                String cookie = headers.get("cookie");
                boolean authed = cookie != null && cookie.contains("dsh_session=session-abc");

                if ("websocket".equalsIgnoreCase(headers.get("upgrade")) && path.startsWith("/dsh-go/v1/stream")) {
                    if (!authed) { sendHttp(s, 401, "Unauthorized", null, new byte[0]); s.close(); sockets.remove(s); return; }
                    String key = headers.get("sec-websocket-key");
                    MessageDigest md = MessageDigest.getInstance("SHA-1");
                    byte[] sha = md.digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.ISO_8859_1));
                    String accept = Base64.getEncoder().encodeToString(sha);
                    Map<String, String> h = new HashMap<>();
                    h.put("Upgrade", "websocket");
                    h.put("Connection", "Upgrade");
                    h.put("Sec-WebSocket-Accept", accept);
                    sendHttp(s, 101, "Switching Protocols", h, new byte[0]);
                    WsSession sess = new WsSession(s);
                    sess.runLoop(in);
                    return;
                }

                String body = "";
                if (headers.containsKey("content-length")) {
                    int len = Integer.parseInt(headers.get("content-length"));
                    byte[] buf = new byte[len];
                    int off = 0;
                    while (off < len) { int n = in.read(buf, off, len - off); if (n < 0) break; off += n; }
                    body = new String(buf, 0, off, StandardCharsets.UTF_8);
                }

                if (method.equals("GET") && path.startsWith("/?token=")) {
                    String tok = path.substring(path.indexOf('=') + 1);
                    if (TOKEN.equals(tok)) {
                        Map<String, String> h = new HashMap<>();
                        h.put("Location", "/");
                        h.put("Set-Cookie", "dsh_session=session-abc; Path=/; HttpOnly");
                        sendHttp(s, 302, "Found", h, new byte[0]);
                    } else {
                        sendHttp(s, 403, "Forbidden", null, new byte[0]);
                    }
                    s.close(); sockets.remove(s); return;
                }
                if (!authed) { sendJsonHttp(s, 401, new JSONObject().put("error", new JSONObject().put("message", "unauthorized"))); s.close(); sockets.remove(s); return; }

                if (method.equals("GET") && path.startsWith("/dsh-go/v1/contributions")) {
                    JSONArray choices = new JSONArray();
                    choices.put(new JSONObject().put("id", "sync").put("label", "同步").put("ready", true));
                    choices.put(new JSONObject().put("id", "async-early").put("label", "异步早到").put("ready", true));
                    choices.put(new JSONObject().put("id", "async-late").put("label", "异步晚到").put("ready", true));
                    choices.put(new JSONObject().put("id", "async-void-error").put("label", "异步错误").put("ready", true));
                    choices.put(new JSONObject().put("id", "async-void-timeout").put("label", "异步超时").put("ready", true));
                    choices.put(new JSONObject().put("id", "async-close").put("label", "异步断连").put("ready", true));
                    choices.put(new JSONObject().put("id", "http-409").put("label", "HTTP错误").put("ready", true));
                    choices.put(new JSONObject().put("id", "isError").put("label", "显式错误").put("ready", true));
                    choices.put(new JSONObject().put("id", "static").put("label", "静态").put("ready", true).put("effect", new JSONArray().put(new JSONObject().put("type", "toast").put("text", "静态提示"))));
                    JSONObject contributes = new JSONObject().put("composer.actions", choices)
                        .put("session.actions",new JSONArray().put(new JSONObject().put("id","no-session").put("ready",true)));
                    JSONObject plugin = new JSONObject().put("pkg", "pkg.test").put("version", "1.2.0").put("state", "ok").put("wants",new JSONArray().put("draft")).put("contributes", contributes);
                    JSONObject resp = new JSONObject().put("v", 1).put("plugins", new JSONArray().put(plugin));
                    sendJsonHttp(s, 200, resp);
                    s.close(); sockets.remove(s); return;
                }

                if (method.equals("POST") && path.equals("/dsh-go/v1/invoke")) {
                    httpInvokeCount.incrementAndGet();
                    handleInvoke(s, new JSONObject(body));
                    s.close(); sockets.remove(s); return;
                }
                sendHttp(s, 404, "Not Found", null, new byte[0]);
                s.close(); sockets.remove(s);
            } catch (Exception e) {
                try { s.close(); } catch (Exception ignored) {}
                sockets.remove(s);
            }
        }

        private void handleInvoke(final Socket s, JSONObject req) throws Exception {
            String id = req.getString("id");
            if (id.equals("http-409")) {
                sendJsonHttp(s, 409, new JSONObject().put("v", 1).put("error", new JSONObject().put("code", "no-stream").put("message", "no-stream detail msg")));
                return;
            }
            if (id.equals("isError")) {
                sendJsonHttp(s, 200, new JSONObject().put("v", 1).put("isError", true).put("message", "插件显式错误").put("effects", new JSONArray()));
                return;
            }
            String streamId = req.optString("stream");
            seenStreamIds.add(streamId);
            final WsSession sess = wsByConn.get(streamId);
            if (sess == null) {
                sendJsonHttp(s, 409, new JSONObject().put("v", 1).put("error", new JSONObject().put("code", "no-stream").put("message", "a deferred result needs an open stream")));
                return;
            }
            if (id.equals("sync")) {
                sendJsonHttp(s, 200, new JSONObject().put("v", 1).put("effects", new JSONArray()
                    .put(new JSONObject().put("type", "toast").put("text", "同步提示"))
                    .put(new JSONObject().put("type", "insert").put("text", "插入文本"))
                    .put(new JSONObject().put("type", "link").put("url", "https://example.com"))
                    .put(new JSONObject().put("type", "patch").put("data", new JSONObject().put("text", "补丁文本")))));
            } else if (id.equals("async-early")) {
                final String pid = "pEarly01";
                sess.sendJson(new JSONObject().put("t", "done").put("pending", pid).put("effects", new JSONArray()
                    .put(new JSONObject().put("type", "insert").put("text", "异步完成"))
                    .put(new JSONObject().put("type", "toast").put("text", "完成toast"))));
                sleep(30);
                sendJsonHttp(s, 200, new JSONObject().put("v", 1).put("effects", new JSONArray()).put("pending", new JSONObject().put("id", pid).put("timeoutMs", 30000)));
            } else if (id.equals("async-late")) {
                final String pid = "pLate02";
                sendJsonHttp(s, 200, new JSONObject().put("v", 1).put("effects", new JSONArray()).put("pending", new JSONObject().put("id", pid).put("timeoutMs", 30000)));
                startDaemon(new Runnable() { public void run() {
                    sleep(120);
                    try { sess.sendJson(new JSONObject().put("t", "done").put("pending", pid).put("effects", new JSONArray().put(new JSONObject().put("type", "copy").put("text", LATE_TEXT)))); } catch (Exception ignored) {}
                }});
            } else if (id.equals("async-void-error")) {
                final String pid = "pErr03";
                sendJsonHttp(s, 200, new JSONObject().put("v", 1).put("effects", new JSONArray()).put("pending", new JSONObject().put("id", pid).put("timeoutMs", 30000)));
                startDaemon(new Runnable() { public void run() {
                    sleep(60);
                    try { sess.sendJson(new JSONObject().put("t", "void").put("reason", "error").put("pending", pid)); } catch (Exception ignored) {}
                }});
            } else if (id.equals("async-void-timeout")) {
                final String pid = "pTmo04";
                sendJsonHttp(s, 200, new JSONObject().put("v", 1).put("effects", new JSONArray()).put("pending", new JSONObject().put("id", pid).put("timeoutMs", 30000)));
                startDaemon(new Runnable() { public void run() {
                    sleep(60);
                    try { sess.sendJson(new JSONObject().put("t", "void").put("reason", "timeout").put("pending", pid)); } catch (Exception ignored) {}
                }});
            } else if (id.equals("async-close")) {
                final String pid = "pClose05";
                sendJsonHttp(s, 200, new JSONObject().put("v", 1).put("effects", new JSONArray()).put("pending", new JSONObject().put("id", pid).put("timeoutMs", 30000)));
                startDaemon(new Runnable() { public void run() {
                    sleep(60);
                    try { sess.socket.close(); } catch (Exception ignored) {}
                }});
            } else {
                sendJsonHttp(s, 404, new JSONObject().put("error", "unknown id"));
            }
        }

        private void startDaemon(Runnable r) {
            Thread t = new Thread(r, "mock-bridge-task");
            t.setDaemon(true);
            t.start();
        }

        final class WsSession {
            final Socket socket;
            final Object writeLock = new Object();
            volatile String connId;
            volatile boolean closed;
            WsSession(Socket socket) { this.socket = socket; }

            void sendFrame(int op, byte[] payload) throws IOException {
                synchronized (writeLock) {
                    if (closed || socket.isClosed()) return;
                    OutputStream out = socket.getOutputStream();
                    out.write(0x80 | op);
                    int len = payload.length;
                    if (len < 126) out.write(len);
                    else if (len <= 65535) { out.write(126); out.write((len >>> 8) & 255); out.write(len & 255); }
                    else { out.write(127); for (int s = 56; s >= 0; s -= 8) out.write((len >>> s) & 255); }
                    out.write(payload);
                    out.flush();
                }
            }

            void sendJson(JSONObject j) throws IOException { sendFrame(1, j.toString().getBytes(StandardCharsets.UTF_8)); }

            void runLoop(InputStream in) {
                try {
                    DataInputStream din = new DataInputStream(in);
                    for (;;) {
                        int b0 = din.read();
                        if (b0 < 0) break;
                        int b1 = din.read();
                        if (b1 < 0) break;
                        int op = b0 & 0x0F;
                        boolean masked = (b1 & 0x80) != 0;
                        long len = b1 & 0x7F;
                        if (len == 126) len = din.readUnsignedShort();
                        else if (len == 127) len = din.readLong();
                        if (len > 1024 * 1024) break;
                        byte[] mask = new byte[4];
                        if (masked) din.readFully(mask);
                        byte[] payload = new byte[(int) len];
                        din.readFully(payload);
                        if (masked) for (int i = 0; i < payload.length; i++) payload[i] = (byte) (payload[i] ^ mask[i & 3]);
                        if (op == 8) {
                            try { sendFrame(8, payload); } catch (Exception ignored) {}
                            break;
                        } else if (op == 9) {
                            sendFrame(10, payload);
                        } else if (op == 1) {
                            String text = new String(payload, StandardCharsets.UTF_8);
                            JSONObject m = new JSONObject(text);
                            String t = m.optString("t");
                            if ("hello".equals(t)) {
                                check(m.getJSONArray("v").length() > 0, "hello carries v array");
                                connId = "conn-" + connSeq.incrementAndGet();
                                wsByConn.put(connId, this);
                                wsOpenCount.incrementAndGet();
                                sendJson(new JSONObject().put("t", "welcome").put("v", 1).put("bridge", "mock").put("hb", 25).put("conn", connId));
                            } else if ("cancel".equals(t)) {
                                String pid = m.optString("pending");
                                cancelledIds.add(pid);
                                sendJson(new JSONObject().put("t", "void").put("reason", "cancelled").put("pending", pid));
                            }
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    closed = true;
                    if (connId != null) wsByConn.remove(connId, this);
                    try { socket.close(); } catch (Exception ignored) {}
                    sockets.remove(socket);
                }
            }
        }
    }
}
