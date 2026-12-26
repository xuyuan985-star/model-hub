package app.modelhub.dsh;

import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/** OkHttp WebSocket implementation of DshAgentBridge.Transport (no android.* imports). */
public final class DshMuxClient implements DshAgentBridge.Transport {
    private static final OkHttpClient SHARED = new OkHttpClient.Builder()
            .pingInterval(20, TimeUnit.SECONDS)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(false)
            .build();

    private final OkHttpClient client;

    public DshMuxClient() {
        this(SHARED);
    }

    public DshMuxClient(OkHttpClient client) {
        this.client = client != null ? client : SHARED;
    }

    @Override
    public Connection open(String wsUrl, String cookieHeader, Listener listener) {
        if (wsUrl == null || wsUrl.isEmpty()) throw new IllegalArgumentException("wsUrl 为空");
        Request.Builder builder = new Request.Builder().url(wsUrl);
        if (cookieHeader != null && !cookieHeader.isEmpty()) builder.header("Cookie", cookieHeader);
        OkConnection conn = new OkConnection(listener);
        conn.socket = client.newWebSocket(builder.build(), conn);
        return conn;
    }

    private static final class OkConnection extends WebSocketListener implements Connection {
        private final Listener listener;
        private final AtomicBoolean closed = new AtomicBoolean(false);
        private final AtomicBoolean terminated = new AtomicBoolean(false);
        volatile WebSocket socket;

        OkConnection(Listener listener) {
            this.listener = listener;
        }

        @Override public void onOpen(WebSocket webSocket, Response response) {
            socket = webSocket;
            if (!closed.get()) listener.onOpen();
        }

        @Override public void onMessage(WebSocket webSocket, String text) {
            if (!closed.get() && listener != null) listener.onText(text);
        }

        @Override public void onClosing(WebSocket webSocket, int code, String reason) {
            webSocket.close(code, reason);
        }

        @Override public void onClosed(WebSocket webSocket, int code, String reason) {
            if (terminated.compareAndSet(false, true) && listener != null) {
                String r = reason != null && !reason.isEmpty() ? reason : ("close " + code);
                listener.onClosed(r);
            }
        }

        @Override public void onFailure(WebSocket webSocket, Throwable t, Response response) {
            if (terminated.compareAndSet(false, true) && listener != null) {
                String msg = t != null && t.getMessage() != null && !t.getMessage().isEmpty()
                        ? t.getMessage() : (t != null ? t.getClass().getSimpleName() : "WebSocket 连接失败");
                if (closed.get()) listener.onClosed(msg);
                else listener.onFailure(msg);
            }
        }

        @Override public boolean send(String text) {
            WebSocket s = socket;
            if (s == null || closed.get() || text == null) return false;
            try {
                return s.send(text);
            } catch (Exception e) {
                return false;
            }
        }

        @Override public void close() {
            if (!closed.compareAndSet(false, true)) return;
            WebSocket s = socket;
            if (s != null) {
                try { s.close(1000, "bye"); } catch (Exception ignored) {}
            }
        }
    }
}