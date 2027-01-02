package app.modelhub;

import java.util.List;

import org.json.JSONArray;
import org.json.JSONObject;

import app.modelhub.dsh.DshAgentBridge;
import app.modelhub.dsh.DshMuxClient;

/** Bridges DshAgentBridge with LingdaRuntime / WorkHost / Store / Http / MainActivity. */
public class DshRuntimeBridge {
    private static final int MAX_PUSH_CHARS = 512 * 1024;
    private final LingdaRuntime lingda;
    private final MainActivity app;
    private final WorkHost host;
    private final Store store;
    private final DshAgentBridge bridge;
    private final DshPhone phone;

    public DshRuntimeBridge(LingdaRuntime lingda, MainActivity app, WorkHost host) {
        this.lingda = lingda;
        this.app = app;
        this.host = host;
        this.store = new Store(app);
        this.bridge = new DshAgentBridge(new DshMuxClient(), new BridgeHostAccess(), new BridgeEventSink());
        this.phone = new DshPhone(() -> host.ensureLocalPeer(lingda), (id, value) -> lingda.reply(id, value, null));
    }

    public void request(String id, String op, String args) {
        if ("dsh_phone_complete".equals(op) || "dsh_phone_cancel".equals(op)) {
            phone.request(id, op, args);
            return;
        }
        bridge.request(id, op, args, new DshAgentBridge.Callback() {
            @Override public void done(Object value, String error) {
                if (error == null && "dsh_state".equals(op) && value instanceof JSONObject) {
                    decorateState((JSONObject) value);
                }
                lingda.reply(id, value, error);
            }
        });
    }

    /** Adds Linux rootfs readiness and unpack progress to dsh_state without changing the bridge contract. */
    private void decorateState(JSONObject state) {
        try {
            state.put("enginePhase", host.localEnginePhase());
            boolean linuxReady = lingda.ready();
            state.put("linuxReady", linuxReady);
            state.put("linuxBundled", lingda.isBundled());
            int pct = lingda.installPercent();
            if (pct >= 0 && !linuxReady) state.put("progress", Math.max(0, Math.min(100, pct)));
            String phase = lingda.installPhase();
            state.put("installPhase", phase != null ? phase : "");
        } catch (Exception ignored) {}
    }

    /** Opens DshWebActivity for the current local Peer without stopping or owning the engine. */
    public void openDshWeb() {
        bridge.request("native-open-web", "dsh_open_web", "{}", new DshAgentBridge.Callback() {
            @Override public void done(Object value, String error) {
                if (error != null) android.util.Log.w("Lingda", "openDshWeb: " + error);
            }
        });
    }

    public void openDshWeb(LingdaRuntime runtime) {
        openDshWeb();
    }

    public void close() {
        phone.close();
        bridge.close();
    }

    private static void logWarn(String tag, String message) {
        try { android.util.Log.w("Lingda", tag + ": " + message); } catch (Throwable ignored) {}
    }

    private final class BridgeHostAccess implements DshAgentBridge.HostAccess {
        @Override public JSONObject panels(String sid,JSONObject args,boolean act)throws Exception{
            return host.ensureLocalPeer(lingda).panels(sid,args,act);
        }
        @Override public Object rpc(String method, JSONObject args) throws Exception {
            WorkHost.Peer p = host.ensureLocalPeer(lingda);
            try {
                Object value = p.rpcDetailed(method, args != null ? args : new JSONObject());
                return value == JSONObject.NULL ? null : value;
            } catch (WorkHost.RpcException e) {
                throw new DshAgentBridge.RpcException(e.code, e.getMessage());
            }
        }

        @Override public DshAgentBridge.ConnectionInfo ensureConnection() throws Exception {
            WorkHost.Peer p = host.ensureLocalPeer(lingda);
            String origin = p.originUrl();
            String wsUrl = origin.startsWith("http://")
                    ? "ws://" + origin.substring(7) + "/api/remote.mux"
                    : origin + "/api/remote.mux";
            return new DshAgentBridge.ConnectionInfo(origin, wsUrl, p.cookieHeader());
        }

        @Override public void openWebUi() throws Exception {
            WorkHost.Peer p = host.ensureLocalPeer(lingda);
            final String origin = p.originUrl();
            final String url = p.tokenUrl();
            final List<String> cookies = p.cookies();
            app.runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        DshWebActivity.start(app, origin, url, cookies);
                    } catch (Exception e) {
                        logWarn("DshWebActivity", e.getMessage() != null ? e.getMessage() : "start failed");
                    }
                }
            });
        }

        @Override public String resolveServiceKey(String serviceId, String base) throws Exception {
            if (serviceId == null || !serviceId.matches("[A-Za-z0-9_-]{1,64}"))
                throw new IllegalArgumentException("serviceId 不合法");
            String problem = Http.serviceProblem(base);
            if (problem != null) throw new IllegalArgumentException(problem);
            if (!store.hasSecret(serviceId)) throw new IllegalArgumentException("该服务尚未保存密钥");
            return Http.boundWorkSecret(store, serviceId, base);
        }

        @Override public void validateServiceBase(String base) throws Exception {
            String problem = Http.serviceProblem(base);
            if (problem != null) throw new IllegalArgumentException(problem);
        }

        @Override public Object safeDelete(JSONObject args) throws Exception {
            String sessionId = args != null ? args.optString("sessionId", "") : "";
            WorkHost.Peer p = host.ensureLocalPeer(lingda);
            try {
                return p.safeDeleteSession(sessionId);
            } catch (WorkHost.RpcException e) {
                throw new DshAgentBridge.RpcException(e.code, e.getMessage());
            }
        }
    }

    private final class BridgeEventSink implements DshAgentBridge.EventSink {
        @Override public void emit(JSONArray batch) {
            if (batch == null) return;
            String payload = batch.toString();
            if (payload.length() > MAX_PUSH_CHARS) return;
            // MainActivity.js already switches to the UI thread and checks webAlive().
            app.js("(function(){var f=window.__dshNativeEvent||window.__dshEvent;if(f)f(" + payload + ");})();");
        }
    }
}
