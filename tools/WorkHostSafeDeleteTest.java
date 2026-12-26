package app.modelhub;

import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONObject;

/** Pure JVM coverage for WorkHost.Peer.safeDeleteSession HTTP mapping and fallback. */
public final class WorkHostSafeDeleteTest {
    private static final String TOKEN = "test_token_123456";
    private static final String COOKIE = "dsh_session=testcookie";
    private static final String DELETE_PATH = "/dsh-go/v1/sessions/delete";
    private static final String DELETION_PATH = "/dsh-go/v1/sessions/deletion";
    private static final String ARCHIVE_PATH = "/api/workspace/archiveSession";
    private static final String SUPPORTED_BODY = "{\"supported\":true,\"version\":1}";
    private static int checks = 0;

    private static void check(boolean ok, String msg) {
        checks++;
        if (!ok) throw new AssertionError(msg);
    }

    private static void eq(Object expected, Object actual, String msg) {
        checks++;
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(msg + " expected=" + expected + " actual=" + actual);
        }
    }

    private interface Action {
        Object run() throws Exception;
    }

    private static LingdaRuntime.WorkError expectWorkError(Action action, String label) throws Exception {
        try {
            action.run();
        } catch (LingdaRuntime.WorkError e) {
            checks++;
            return e;
        } catch (Throwable t) {
            throw new AssertionError(label + ": expected WorkError but got " + t, t);
        }
        throw new AssertionError(label + ": expected WorkError but call succeeded");
    }

    private static String repeat(char ch, int count) {
        StringBuilder sb = new StringBuilder(count);
        for (int i = 0; i < count; i++) sb.append(ch);
        return sb.toString();
    }

    private static String errorJson(String code, String message) {
        try {
            return new JSONObject().put("error", new JSONObject().put("code", code).put("message", message)).toString();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private static final class Req {
        final String method;
        final String path;
        final String query;
        final String body;
        final String cookie;
        final String contentType;

        Req(String method, String path, String query, String body, String cookie, String contentType) {
            this.method = method;
            this.path = path;
            this.query = query;
            this.body = body;
            this.cookie = cookie;
            this.contentType = contentType;
        }
    }

    private static final class MockBridge implements AutoCloseable {
        final HttpServer server;
        final List<Req> requests = Collections.synchronizedList(new ArrayList<Req>());
        volatile int deletionStatus = 200;
        volatile String deletionBody = SUPPORTED_BODY;
        volatile int deleteStatus = 200;
        volatile String deleteBody = "{}";
        volatile int archiveStatus = 200;
        volatile String archiveErrorBody = errorJson("archive_failed", "archive rejected by mock");

        MockBridge() throws IOException {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/", new HttpHandler() {
                @Override public void handle(HttpExchange exchange) throws IOException {
                    handleRequest(exchange);
                }
            });
            server.setExecutor(null);
            server.start();
        }

        String base() {
            return "http://127.0.0.1:" + server.getAddress().getPort();
        }

        @Override public void close() {
            server.stop(0);
        }

        void reset() {
            requests.clear();
        }

        List<Req> list(String method, String path) {
            List<Req> out = new ArrayList<Req>();
            synchronized (requests) {
                for (Req r : requests) {
                    if (method.equals(r.method) && path.equals(r.path)) out.add(r);
                }
            }
            return out;
        }

        int count(String method, String path) {
            return list(method, path).size();
        }

        Req only(String method, String path) {
            List<Req> found = list(method, path);
            eq(Integer.valueOf(1), Integer.valueOf(found.size()), "exactly one " + method + " " + path);
            return found.get(0);
        }

        private void handleRequest(HttpExchange exchange) throws IOException {
            String method = exchange.getRequestMethod();
            URI uri = exchange.getRequestURI();
            String path = uri.getPath();
            String query = uri.getRawQuery();
            String body = readAll(exchange.getRequestBody());
            Headers headers = exchange.getRequestHeaders();
            Req rec = new Req(method, path, query == null ? "" : query, body,
                    joinHeader(headers, "Cookie"), headers.getFirst("Content-Type"));
            requests.add(rec);
            try {
                if ("GET".equals(method) && "/".equals(path)) {
                    if (!("token=" + TOKEN).equals(query)) {
                        send(exchange, 403, "text/plain", "bad token");
                        return;
                    }
                    exchange.getResponseHeaders().set("Location", "/");
                    exchange.getResponseHeaders().add("Set-Cookie", COOKIE + "; Path=/");
                    send(exchange, 302, null, "");
                } else if ("GET".equals(method) && DELETION_PATH.equals(path)) {
                    send(exchange, deletionStatus, "application/json", deletionBody);
                } else if ("POST".equals(method) && DELETE_PATH.equals(path)) {
                    send(exchange, deleteStatus, "application/json", deleteBody);
                } else if ("POST".equals(method) && ARCHIVE_PATH.equals(path)) {
                    handleArchive(exchange, body);
                } else {
                    send(exchange, 404, "application/json", "{\"error\":\"unexpected route\"}");
                }
            } finally {
                exchange.close();
            }
        }

        private void handleArchive(HttpExchange exchange, String body) throws IOException {
            if (archiveStatus != 200) {
                send(exchange, archiveStatus, "application/json", archiveErrorBody);
                return;
            }
            try {
                JSONObject request = new JSONObject(body);
                String rpcId = request.getString("rpcId");
                String sid = request.getJSONObject("payload").getJSONObject("args")
                        .getJSONObject("request").getString("sessionId");
                JSONObject value = new JSONObject().put("archivedSessionIds", new JSONArray().put(sid));
                JSONObject response = new JSONObject().put("type", "server-response").put("rpcId", rpcId)
                        .put("result", new JSONObject().put("ok", true).put("value", value));
                send(exchange, 200, "application/json", response.toString());
            } catch (Exception e) {
                send(exchange, 400, "application/json", "{\"error\":\"bad archive request\"}");
            }
        }
    }

    private static String readAll(InputStream in) throws IOException {
        try (InputStream input = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = input.read(buf)) != -1;) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String joinHeader(Headers headers, String name) {
        List<String> values = headers.get(name);
        if (values == null || values.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        for (String value : values) {
            if (value == null || value.isEmpty()) continue;
            if (sb.length() > 0) sb.append("; ");
            sb.append(value);
        }
        return sb.toString();
    }

    private static void send(HttpExchange exchange, int status, String contentType, String body) throws IOException {
        byte[] bytes = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
        if (contentType != null) exchange.getResponseHeaders().set("Content-Type", contentType);
        if (bytes.length == 0) {
            exchange.sendResponseHeaders(status, -1);
            return;
        }
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private static void configureSupported(MockBridge mock) {
        mock.deletionStatus = 200;
        mock.deletionBody = SUPPORTED_BODY;
    }

    private static void assertArchiveResult(Object raw, String label) {
        check(raw instanceof JSONObject, label + " returns JSONObject");
        JSONObject result = (JSONObject) raw;
        eq(Boolean.TRUE, result.get("ok"), label + " ok true");
        eq("archive", result.getString("mode"), label + " mode archive");
        eq(Integer.valueOf(2), Integer.valueOf(result.length()), label + " result only ok+mode");
    }

    private static void assertArchiveRequest(Req req, String sid) {
        eq("POST", req.method, "archive uses POST");
        check(req.cookie.contains(COOKIE), "archive request carries pairing cookie: " + req.cookie);
        eq("application/json", req.contentType, "archive content type");
        JSONObject body = new JSONObject(req.body);
        eq("client-request", body.getString("type"), "archive request envelope type");
        eq("workspace/archiveSession", body.getString("method"), "archive RPC method");
        check(!body.optString("rpcId", "").isEmpty(), "archive request has rpcId");
        JSONObject payload = body.getJSONObject("payload");
        eq(Integer.valueOf(1), Integer.valueOf(payload.length()), "archive payload only args");
        JSONObject args = payload.getJSONObject("args");
        eq(Integer.valueOf(1), Integer.valueOf(args.length()), "archive args only request wrapper");
        JSONObject request = args.getJSONObject("request");
        eq(Integer.valueOf(2), Integer.valueOf(request.length()), "archive request only sessionId+stopActivity");
        eq(sid, request.getString("sessionId"), "archive request sessionId");
        eq(Boolean.TRUE, request.get("stopActivity"), "archive request stopActivity true");
    }

    private static void assertDeleteRequest(Req req, String sid) {
        eq("POST", req.method, "delete uses POST");
        check(req.cookie.contains(COOKIE), "delete request carries pairing cookie: " + req.cookie);
        eq("application/json", req.contentType, "delete content type");
        JSONObject body = new JSONObject(req.body);
        eq(Integer.valueOf(1), Integer.valueOf(body.length()), "delete body has only sessionId key");
        eq(sid, body.getString("sessionId"), "delete body sessionId");
    }

    private static LingdaRuntime.WorkError assertDeleteError(MockBridge mock, final WorkHost.Peer peer,
            String sid, int status, String body, String expectedExact, String label) throws Exception {
        mock.reset();
        configureSupported(mock);
        mock.deleteStatus = status;
        mock.deleteBody = body;
        final String id = sid;
        LingdaRuntime.WorkError err = expectWorkError(new Action() {
            @Override public Object run() throws Exception {
                return peer.safeDeleteSession(id);
            }
        }, label);
        if (expectedExact != null) eq(expectedExact, err.getMessage(), label + " message");
        eq(Integer.valueOf(0), Integer.valueOf(mock.count("POST", ARCHIVE_PATH)), label + " must not archive");
        assertDeleteRequest(mock.only("POST", DELETE_PATH), sid);
        return err;
    }

    private static void assertArchiveFallback(MockBridge mock, WorkHost.Peer peer, String sid,
            int deleteStatus, String deleteBody, String label) throws Exception {
        mock.reset();
        configureSupported(mock);
        mock.deleteStatus = deleteStatus;
        mock.deleteBody = deleteBody;
        mock.archiveStatus = 200;
        assertArchiveResult(peer.safeDeleteSession(sid), label);
        Req probe = mock.only("GET", DELETION_PATH);
        check(probe.cookie.contains(COOKIE), label + " capability request carries pairing cookie: " + probe.cookie);
        assertDeleteRequest(mock.only("POST", DELETE_PATH), sid);
        assertArchiveRequest(mock.only("POST", ARCHIVE_PATH), sid);
    }

    public static void main(String[] args) throws Exception {
        MockBridge mock = new MockBridge();
        try {
            WorkHost.Peer peer = new WorkHost.Peer(mock.base(), TOKEN);
            Req pair = mock.only("GET", "/");
            eq("token=" + TOKEN, pair.query, "pairing request carries token query");
            mock.reset();

            testUnsupportedFallback(mock, peer);
            testDeleteSuccess(mock, peer);
            testDeleteIncomplete(mock, peer);
            testUnavailableFallback(mock, peer);
            testNotFoundArchiveBestEffort(mock, peer);
            testKnownConflicts(mock, peer);
            testGenericFailures(mock, peer);
            testInvalidSessionIds(mock, peer);

            System.out.println("WorkHostSafeDeleteTest OK " + checks + " checks");
        } finally {
            mock.close();
        }
    }

    private static void testUnsupportedFallback(MockBridge mock, WorkHost.Peer peer) throws Exception {
        String[] labels = {"deletion GET non-200", "supported false", "version 2", "deletion GET malformed JSON"};
        int[] statuses = {503, 200, 200, 200};
        String[] bodies = {
            errorJson("unavailable", "deletion probe unavailable"),
            "{\"supported\":false,\"version\":1}",
            "{\"supported\":true,\"version\":2}",
            "{broken"
        };
        for (int i = 0; i < labels.length; i++) {
            String label = labels[i];
            String sid = "sess-unsupported-" + i;
            mock.reset();
            mock.deletionStatus = statuses[i];
            mock.deletionBody = bodies[i];
            mock.archiveStatus = 200;
            mock.deleteStatus = 200;
            mock.deleteBody = "{\"deleted\":true,\"sessionId\":\"" + sid + "\"}";
            assertArchiveResult(peer.safeDeleteSession(sid), label);
            Req probe = mock.only("GET", DELETION_PATH);
            check(probe.cookie.contains(COOKIE), label + " capability request carries pairing cookie: " + probe.cookie);
            eq(Integer.valueOf(0), Integer.valueOf(mock.count("POST", DELETE_PATH)), label + " must not call delete");
            assertArchiveRequest(mock.only("POST", ARCHIVE_PATH), sid);
        }
    }

    private static void testDeleteSuccess(MockBridge mock, WorkHost.Peer peer) throws Exception {
        mock.reset();
        configureSupported(mock);
        mock.archiveStatus = 200;
        String sid = "sess-delete-ok";
        mock.deleteStatus = 200;
        mock.deleteBody = "{\"deleted\":true,\"sessionId\":\"" + sid + "\"}";
        Object raw = peer.safeDeleteSession(sid);
        check(raw instanceof JSONObject, "delete success returns JSONObject");
        JSONObject result = (JSONObject) raw;
        eq(Boolean.TRUE, result.get("ok"), "delete success ok true");
        eq("delete", result.getString("mode"), "delete success mode delete");
        eq(Integer.valueOf(2), Integer.valueOf(result.length()), "delete result only ok+mode");
        Req probe = mock.only("GET", DELETION_PATH);
        check(probe.cookie.contains(COOKIE), "capability GET carries pairing cookie: " + probe.cookie);
        assertDeleteRequest(mock.only("POST", DELETE_PATH), sid);
        eq(Integer.valueOf(0), Integer.valueOf(mock.count("POST", ARCHIVE_PATH)), "delete success must not archive");
    }

    private static void testDeleteIncomplete(MockBridge mock, WorkHost.Peer peer) throws Exception {
        String sid = "sess-delete-incomplete";
        String[] bodies = {
            "{\"deleted\":false,\"sessionId\":\"" + sid + "\"}",
            "{\"deleted\":true,\"sessionId\":\"someone-else\"}",
            "{}",
            "{broken"
        };
        String[] expected = {
            "删除会话未完成",
            "删除会话未完成",
            "删除会话未完成",
            "删除会话失败：服务端响应格式异常"
        };
        for (int i = 0; i < bodies.length; i++) {
            String label = "delete 200 incomplete #" + i;
            mock.reset();
            configureSupported(mock);
            mock.deleteStatus = 200;
            mock.deleteBody = bodies[i];
            final WorkHost.Peer p = peer;
            final String id = sid;
            LingdaRuntime.WorkError err = expectWorkError(new Action() {
                @Override public Object run() throws Exception {
                    return p.safeDeleteSession(id);
                }
            }, label);
            eq(expected[i], err.getMessage(), label + " exact message");
            eq(Integer.valueOf(0), Integer.valueOf(mock.count("POST", ARCHIVE_PATH)), label + " must not archive");
            assertDeleteRequest(mock.only("POST", DELETE_PATH), sid);
        }
    }

    private static void testUnavailableFallback(MockBridge mock, WorkHost.Peer peer) throws Exception {
        assertArchiveFallback(mock, peer, "sess-unavailable-1", 503,
                errorJson("unavailable", "Safe session deletion is not installed on this host."), "503 unavailable");
        assertArchiveFallback(mock, peer, "sess-unavailable-2", 503,
                errorJson("", "missing code on 503"), "503 empty code");
        assertArchiveFallback(mock, peer, "sess-unavailable-3", 503,
                "{\"error\":{\"message\":\"missing code field\"}}", "503 missing code field");
        assertArchiveFallback(mock, peer, "sess-unavailable-4", 503, "", "503 empty body");
        assertArchiveFallback(mock, peer, "sess-unavailable-5", 503,
                "<html>gateway error</html>", "503 non-JSON body");
        assertArchiveFallback(mock, peer, "sess-unavailable-6", 405,
                errorJson("failed", "method not allowed"), "405 fallback");
        assertArchiveFallback(mock, peer, "sess-unavailable-7", 501,
                errorJson("failed", "not implemented"), "501 fallback");
    }

    private static void testNotFoundArchiveBestEffort(MockBridge mock, WorkHost.Peer peer) throws Exception {
        String sid = "sess-not-found";
        String notFound = errorJson("not-found", "Session was not found.");
        int[] deleteStatuses = {404, 404, 404, 400};
        String[] deleteBodies = {notFound, notFound, "", notFound};
        int[] archiveStatuses = {200, 500, 500, 500};
        for (int i = 0; i < deleteStatuses.length; i++) {
            String label = "not-found archive best-effort #" + i;
            mock.reset();
            configureSupported(mock);
            mock.deleteStatus = deleteStatuses[i];
            mock.deleteBody = deleteBodies[i];
            mock.archiveStatus = archiveStatuses[i];
            assertArchiveResult(peer.safeDeleteSession(sid), label);
            assertDeleteRequest(mock.only("POST", DELETE_PATH), sid);
            assertArchiveRequest(mock.only("POST", ARCHIVE_PATH), sid);
        }
    }

    private static void testKnownConflicts(MockBridge mock, WorkHost.Peer peer) throws Exception {
        String active = "该会话正在执行任务，请先停止后再删除";
        String related = "该会话有关联的定时任务，请先处理后再删除";
        String held = "会话正被占用，请稍后重试";
        String busy = "删除会话未完成：会话正忙或被占用";
        assertDeleteError(mock, peer, "sess-active", 409,
                errorJson("session-active", "Session has active work."), active, "409 session-active");
        assertDeleteError(mock, peer, "sess-related", 409,
                errorJson("session-related", "Session has related scheduled tasks."), related, "409 session-related");
        assertDeleteError(mock, peer, "sess-writer", 409,
                errorJson("writer-held", "Session is owned by another writer. Try again after it closes."), held, "409 writer-held");
        assertDeleteError(mock, peer, "sess-active-other-status", 503,
                errorJson("session-active", "Session has active work."), active, "known code wins over 503 status");
        assertDeleteError(mock, peer, "sess-409-empty", 409, "", busy, "409 empty body generic busy");
        assertDeleteError(mock, peer, "sess-409-unknown", 409,
                errorJson("some-unknown-code", "do not leak this raw detail"), busy, "409 unknown code generic busy");
    }

    private static void testGenericFailures(MockBridge mock, WorkHost.Peer peer) throws Exception {
        String retry = "删除会话失败，请稍后重试";
        String canonical = "Session deletion failed. Retry to finish cleanup.";
        assertDeleteError(mock, peer, "sess-500-failed", 500,
                errorJson("failed", canonical), "删除会话失败：" + canonical, "500 failed adopts clean message");
        assertDeleteError(mock, peer, "sess-500-empty-msg", 500,
                errorJson("failed", ""), retry, "500 empty message uses retry text");
        assertDeleteError(mock, peer, "sess-500-121", 500,
                errorJson("failed", repeat('m', 121)), retry, "500 message over 120 chars rejected");
        assertDeleteError(mock, peer, "sess-500-120", 500,
                errorJson("failed", repeat('m', 120)), "删除会话失败：" + repeat('m', 120), "500 message at 120 chars accepted");
        assertDeleteError(mock, peer, "sess-500-newline", 500,
                errorJson("failed", "bad\ndetail"), retry, "500 message newline rejected");
        assertDeleteError(mock, peer, "sess-500-tab", 500,
                errorJson("failed", "bad\tdetail"), retry, "500 message tab rejected");
        assertDeleteError(mock, peer, "sess-500-control", 500,
                errorJson("failed", "bad" + (char) 7 + "detail"), retry, "500 message control char rejected");
        assertDeleteError(mock, peer, "sess-500-line-sep", 500,
                errorJson("failed", "bad" + (char) 0x2028 + "detail"), retry, "500 message Unicode line separator rejected");
        assertDeleteError(mock, peer, "sess-500-spaces", 500,
                errorJson("failed", "   "), retry, "500 whitespace-only message rejected");
        assertDeleteError(mock, peer, "sess-500-nonstring", 500,
                "{\"error\":{\"code\":\"failed\",\"message\":{\"nested\":1}}}", retry, "500 non-string message rejected");
        LingdaRuntime.WorkError html = assertDeleteError(mock, peer, "sess-500-html", 500,
                "<html><body>gateway error</body></html>", null, "500 HTML body wrapped");
        check(html.getMessage().startsWith("删除会话失败"), "500 HTML error starts with safe prefix: " + html.getMessage());
        LingdaRuntime.WorkError empty = assertDeleteError(mock, peer, "sess-500-empty", 500,
                "", null, "500 empty body wrapped");
        check(empty.getMessage().startsWith("删除会话失败"), "500 empty error starts with safe prefix: " + empty.getMessage());
        assertDeleteError(mock, peer, "sess-415", 415,
                errorJson("failed", "Unsupported Media Type."), "删除会话失败：Unsupported Media Type.", "415 failed adopts message");
        assertDeleteError(mock, peer, "sess-400", 400,
                errorJson("unknown-code", "detail from bridge"), "删除会话失败：detail from bridge", "400 unknown code adopts message");
        assertDeleteError(mock, peer, "sess-503-failed", 503,
                errorJson("failed", "backend unavailable detail"), "删除会话失败：backend unavailable detail",
                "503 failed is not the unavailable fallback");
    }

    private static void testInvalidSessionIds(MockBridge mock, WorkHost.Peer peer) throws Exception {
        mock.reset();
        configureSupported(mock);
        String[] invalid = {
            null, "", repeat('x', 257), "\n", "bad\nid", "bad\tid", "bad\rid", "bad" + (char) 1 + "id", "bad" + (char) 127 + "id"
        };
        for (int i = 0; i < invalid.length; i++) {
            final WorkHost.Peer p = peer;
            final String id = invalid[i];
            LingdaRuntime.WorkError err = expectWorkError(new Action() {
                @Override public Object run() throws Exception {
                    return p.safeDeleteSession(id);
                }
            }, "invalid sessionId #" + i);
            eq("sessionId 不合法", err.getMessage(), "invalid sessionId #" + i + " exact message");
        }
        eq(Integer.valueOf(0), Integer.valueOf(mock.requests.size()), "invalid sessionIds make no HTTP requests");
    }
}
