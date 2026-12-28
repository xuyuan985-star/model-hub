package app.modelhub;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.json.JSONObject;

/** Run on the JVM with org.json, app classes and android.jar. Uses loopback only. */
public final class WorkHostCatalogTest {
    private static final String MODERN = "models/catalog";
    private static final String LEGACY = "session/modelCatalog";
    private static final String MISSING = "gateway/invocation-unavailable";
    private final List<String> calls = new CopyOnWriteArrayList<>();
    private volatile int status;
    private volatile String error, endpoint;

    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private void serve(HttpExchange ex) throws IOException {
        try {
            if ("/".equals(ex.getRequestURI().getPath())) {
                ex.getResponseHeaders().add("Set-Cookie", "local=mock; Path=/");
                ex.sendResponseHeaders(302, -1);
                return;
            }
            JSONObject body = new JSONObject(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            String method = body.getString("method");
            check(ex.getRequestURI().getPath().equals("/api/" + method), "bad route");
            check(body.getJSONObject("payload").getJSONObject("args").getInt("probe") == 17, "lost arguments");
            check("client-request".equals(body.optString("type")), "bad envelope");
            calls.add(method);
            boolean first = calls.size() == 1;
            JSONObject result = new JSONObject();
            if (first && error != null) {
                JSONObject err = new JSONObject().put("code", error).put("message", "mock failure");
                if (endpoint != null) err.put("details", new JSONObject().put("endpoint", endpoint));
                result.put("ok", false).put("error", err);
            } else {
                result.put("ok", true).put("value", new JSONObject().put("source", method));
            }
            JSONObject response = new JSONObject().put("type", "server-response")
                    .put("rpcId", body.getString("rpcId")).put("result", result);
            byte[] bytes = response.toString().getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(first ? status : 200, bytes.length);
            ex.getResponseBody().write(bytes);
        } finally {
            ex.close();
        }
    }

    private void probe(WorkHost.Peer peer, String name, int code, String err, String path,
                       String expectedFailure, String... routes) throws Exception {
        calls.clear();
        status = code;
        error = err;
        endpoint = path;
        try {
            JSONObject res = (JSONObject) peer.rpcDetailed(name, new JSONObject().put("probe", 17));
            check(expectedFailure == null, "swallowed " + expectedFailure);
            check(routes[routes.length - 1].equals(res.getString("source")), "wrong result");
        } catch (WorkHost.RpcException e) {
            check(e.code.equals(expectedFailure), "unexpected error " + e.code);
        }
        check(Arrays.asList(routes).equals(new ArrayList<>(calls)), "wrong or repeated RPC " + calls);
    }

    private void run() throws Exception {
        HttpServer host = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        host.createContext("/", this::serve);
        host.start();
        try {
            WorkHost.Peer peer = new WorkHost.Peer("http://127.0.0.1:" + host.getAddress().getPort(), "mock_catalog_1228");
            for (String name : new String[] {MODERN, LEGACY}) {
                probe(peer, name, 200, null, null, null, MODERN);
                probe(peer, name, 404, null, null, null, MODERN, LEGACY);
                probe(peer, name, 200, MISSING, MODERN, null, MODERN, LEGACY);
                for (int http : new int[] {401, 403, 429, 500}) {
                    probe(peer, name, http, null, null, "http_" + http, MODERN);
                }
                probe(peer, name, 200, "denied", MODERN, "denied", MODERN);
                probe(peer, name, 200, MISSING, LEGACY, MISSING, MODERN);
                probe(peer, name, 200, MISSING, null, MISSING, MODERN);
            }
            probe(peer, "session/selectModel", 404, null, null, "http_404", "session/selectModel");
            System.out.println("PASS catalog aliases, payload, legacy hosts and no replay of denied or unrelated RPCs");
        } finally {
            host.stop(0);
        }
    }

    public static void main(String[] args) throws Exception {
        new WorkHostCatalogTest().run();
    }
}
