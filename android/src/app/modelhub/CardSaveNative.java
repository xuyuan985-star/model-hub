package app.modelhub;

import android.content.Context;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;

import org.json.JSONObject;

/**
 * Optional, provisioned card lab. No endpoint, arbitrary HTTP headers, filenames or
 * bearer tokens are exposed to JavaScript. Neither normal APK includes the certificate.
 */
final class CardSaveNative {
    static final String LAB_ID = "app.modelhub.trial.savelab";
    static final String POINTS_ID = "app.modelhub.trial.pointslab";
    private static final String CERT = "card-save/local-public.pem";
    private static final String ORIGIN = "https://127.0.0.1:38118";
    private static final int MAX_BYTES = 768 * 1024;
    private final WebView web;
    private final Store files;
    private final CardRestore restore;
    private final X509Certificate certificate;
    private final SSLContext tls;
    private final ThreadPoolExecutor io = new ThreadPoolExecutor(1, 1, 15, TimeUnit.SECONDS,
            new ArrayBlockingQueue<Runnable>(3));
    private volatile boolean closed;
    private volatile boolean foreground;
    private final AtomicLong consentFence = new AtomicLong();
    private volatile String token;
    private boolean rewards, assigned;

    private static boolean provisioned(Context context, String name) {
        try (InputStream flag=context.getAssets().open("card-save/"+name)) {
            return flag.read() == '1' && flag.read() == -1;
        } catch (java.io.IOException absent) { return false; }
    }

    static CardSaveNative attach(Context context, WebView web, Store store) {
        String pkg = context.getPackageName();
        boolean accountBuild = "app.modelhub".equals(pkg) && provisioned(context,"private-accounts-v1");
        if (!LAB_ID.equals(pkg) && !POINTS_ID.equals(pkg) && !"app.modelhub.trial".equals(pkg) && !accountBuild) return null;
        try (InputStream file = context.getAssets().open(CERT)) {
            X509Certificate certificate = (X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificate(file);
            CardSaveNative bridge = new CardSaveNative(web, store, certificate);
            if (POINTS_ID.equals(pkg)) {
                try (InputStream flag=context.getAssets().open("card-save/points-lab-v2")) {
                    bridge.rewards = flag.read() == '2' && flag.read() == -1;
                } catch (java.io.IOException absent) { bridge.rewards=false; }
            }
            bridge.assigned = (bridge.rewards || accountBuild) && provisioned(context,"assigned-mock-v1");
            if (accountBuild && !bridge.assigned) return null;
            web.addJavascriptInterface(bridge, "CardSaveNative");
            return bridge;
        } catch (Exception unavailable) {
            // A normal, unprovisioned release has no feature, account prompt, or traffic.
            return null;
        }
    }

    private CardSaveNative(WebView page, Store files, X509Certificate cert) throws Exception {
        web = page;
        this.files = files;
        restore = files.cardRestore();
        certificate = cert;
        KeyStore anchors = KeyStore.getInstance(KeyStore.getDefaultType());
        anchors.load(null);
        anchors.setCertificateEntry("usb-card-lab", cert);
        TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(anchors);
        tls = SSLContext.getInstance("TLS");
        tls.init(null, trust.getTrustManagers(), null);
        io.allowCoreThreadTimeOut(true);
    }

    @JavascriptInterface public boolean available() { return !closed; }
    @JavascriptInterface public boolean assignedAvailable() { return !closed && assigned; }
    @JavascriptInterface public boolean pointsLab() { return !closed && rewards; }
    @JavascriptInterface public boolean foreground() { return foreground && !closed; }

    void foreground(boolean active) {
        foreground = active;
        if (!active) consentFence.incrementAndGet();
        if (!closed) web.evaluateJavascript("window.__privateForeground&&window.__privateForeground("
                + (active ? "true" : "false") + ")", null);
    }

    // A local opt-out survives a process death. Only the one-bit withdrawal marker is stored.
    private String marker(String user) {
        if (user == null || !user.matches("test-[a-z0-9][a-z0-9-]{1,23}")) return null;
        String hash = sha256(user);
        return hash.length() == 64 ? "pending-off-" + hash : null;
    }
    @JavascriptInterface public boolean withdrawalPending(String user) {
        String key = marker(user);
        return key == null || files.read(key) != null;
    }
    @JavascriptInterface public boolean markWithdrawal(String user) {
        consentFence.incrementAndGet();
        String key = marker(user);
        return !closed && key != null && files.write(key, "1");
    }

    @JavascriptInterface public String sha256(String value) {
        try {
            byte[] raw = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder(64);
            for (byte n : raw) out.append(Integer.toHexString((n & 255) | 256).substring(1));
            return out.toString();
        } catch (Exception failure) {
            return "";
        }
    }

    @JavascriptInterface public boolean hasPrevious() {
        return !closed && restore.previous() != null;
    }

    @JavascriptInterface public String previous() {
        if (closed) return null;
        String blob = restore.previous();
        if (blob == null || blob.length() < 67 || blob.charAt(64) != '\n') return null;
        String raw = blob.substring(65);
        return sha256(raw).equals(blob.substring(0, 64)) ? raw : null;
    }

    @JavascriptInterface public boolean restoreCards(String raw, String replacement) {
        if (closed || raw == null || replacement == null ||
                raw.length() > Store.MAX_FILE_BYTES || replacement.length() > Store.MAX_FILE_BYTES) return false;
        String checksum = sha256(raw);
        return checksum.length() == 64 && restore.apply(replacement, checksum + "\n" + raw);
    }

    private void reply(String id, String json) {
        if (closed) return;
        web.post(() -> {
            if (!closed) web.evaluateJavascript("window.__cardBackupDone&&window.__cardBackupDone("
                    + JSONObject.quote(id) + "," + JSONObject.quote(json) + ")", null);
        });
    }

    // Cancel fences are checked again on the main thread, including work queued behind login.
    private final java.util.concurrent.ConcurrentHashMap<String,Boolean> assignedCalls =
            new java.util.concurrent.ConcurrentHashMap<>();

    @JavascriptInterface public void cancelAssigned(String id) {
        if (id != null) assignedCalls.replace(id, Boolean.TRUE, Boolean.FALSE);
    }

    private void assignedRequest(String id, String action, String body, long fence) {
        final String expected = token;
        if (assignedCalls.putIfAbsent(id, Boolean.TRUE) != null) return;
        final AssignedClient.Current current = () -> assignedAvailable() && foreground() && fence == consentFence.get()
                && expected == token && Boolean.TRUE.equals(assignedCalls.get(id));
        try {
            io.execute(() -> {
                if (closed) { assignedCalls.remove(id); return; }
                String response;
                try {
                    if (!current.ok()) throw new AssignedClient.Inactive();
                    if (expected == null) throw new AssignedClient.Expired();
                    response = new AssignedClient(files, tls, certificate, expected, current)
                            .invoke(action, body).put("status",200).toString();
                } catch (AssignedClient.Expired expired) {
                    if (expected == token) { activeUser = null; token = null; }
                    response = "{\"status\":401,\"error\":\"session_expired\"}";
                } catch (AssignedClient.Inactive unavailable) {
                    response = "{\"status\":403,\"error\":\"assignment_expired\"}";
                } catch (Exception rejected) {
                    response = "{\"status\":0,\"error\":\"assignment_failed\"}";
                }
                final String result = response;
                if (!web.post(() -> {
                    boolean deliver = current.ok() || (token == null && fence == consentFence.get()
                            && result.startsWith("{\"status\":401,") && foreground());
                    assignedCalls.remove(id);
                    if (closed) return;
                    String data = deliver ? result : "{\"status\":403,\"error\":\"assignment_expired\"}";
                    web.evaluateJavascript("window.__cardBackupDone&&window.__cardBackupDone("
                            + JSONObject.quote(id) + "," + JSONObject.quote(data) + ")", null);
                })) assignedCalls.remove(id);
            });
        } catch (RejectedExecutionException overloaded) {
            assignedCalls.remove(id);
            reply(id, "{\"status\":429,\"error\":\"slow_down\"}");
        }
    }

    @JavascriptInterface public void request(String id, String action, long revision, String body) {
        if (closed || id == null || !id.matches("cards[0-9]{1,24}") || action == null || body == null) return;
        if ("logout".equals(action) || "withdraw".equals(action) || "login".equals(action)
                || "register".equals(action)) consentFence.incrementAndGet();
        final long fence = consentFence.get();
        if ("assignedList".equals(action) || "assignedText".equals(action) || "assignedMedia".equals(action)) {
            if (assignedAvailable()) assignedRequest(id, action, body, fence);
            else reply(id, "{\"status\":403,\"error\":\"assignment_expired\"}");
            return;
        }
        try {
            io.execute(() -> {
                if (closed) return;
                try {
                    reply(id, invoke(action, revision, body, fence).toString());
                } catch (Exception unavailable) {
                    reply(id, "{\"status\":0,\"error\":\"offline\"}");
                }
            });
        } catch (RejectedExecutionException overloaded) {
            reply(id, "{\"status\":429,\"error\":\"slow_down\"}");
        }
    }

    private volatile String activeUser;
    private JSONObject invoke(String action, long revision, String body, long fence) throws Exception {
        String method, path;
        boolean points = action.startsWith("point");
        if (points && (!pointsLab() || !foreground() || fence != consentFence.get()))
            return new JSONObject().put("status", 403).put("error", "points_unavailable");
        switch (action) {
            case "points": method = "GET"; path = "/v2/points"; break;
            case "pointGo": method = "POST"; path = "/v2/points/go"; break;
            case "pointSign": method = "POST"; path = "/v2/points/sign"; break;
            case "pointStart": method = "POST"; path = "/v2/points/start"; break;
            case "pointAnswer": method = "POST"; path = "/v2/points/answer"; break;
            case "pointUse": method = "POST"; path = "/v2/points/use"; break;
            case "pointHistory": method = "POST"; path = "/v2/points/history"; break;
            case "login": method = "POST"; path = "/v1/session"; break;
            case "register": method = "POST"; path = "/v1/register"; break;
            case "logout": method = "DELETE"; path = "/v1/session"; break;
            case "meta": method = "GET"; path = "/v1/cards/meta"; break;
            case "read": method = "GET"; path = "/v1/cards"; break;
            case "upload": method = "PUT"; path = "/v1/cards"; break;
            case "profileMeta": method = "GET"; path = "/v1/profile/meta"; break;
            case "profileRead": method = "GET"; path = "/v1/profile"; break;
            case "profileUpload": method = "PUT"; path = "/v1/profile"; break;
            case "stats": method = "GET"; path = "/v1/stats"; break;
            case "consent": method = "PUT"; path = "/v1/stats"; break;
            case "withdraw": method = "DELETE"; path = "/v1/stats"; break;
            case "pulse": method = "POST"; path = "/v1/heartbeat"; break;
            case "catalog": method = "GET"; path = "/v1/catalog"; break;
            case "reminder": method = "GET"; path = "/v1/reminder"; break;
            case "remind": method = "POST"; path = "/v1/reminder"; break;
            case "finishReminder": method = "PUT"; path = "/v1/reminder"; break;
            default: throw new IllegalArgumentException();
        }
        boolean login = action.equals("login") || action.equals("register");
        boolean upload = action.equals("upload") || action.equals("profileUpload");
        boolean writing = method.equals("POST") || method.equals("PUT");
        boolean pulse = action.equals("pulse");
        String session = login ? null : token;
        if (login || action.equals("logout")) { token = null; activeUser = null; }
        if (!login && session == null) return new JSONObject().put("status", 401).put("error", "session_expired");
        if (pulse && (fence != consentFence.get() || !foreground() || withdrawalPending(activeUser)))
            return new JSONObject().put("status", 403).put("error", "stats_inactive");
        if (revision < 0 || revision > 999999999999999L) throw new IllegalArgumentException();
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > (action.equals("upload") ? MAX_BYTES : action.equals("profileUpload") ? 512 : writing ? 2048 : 0))
            return new JSONObject().put("status", 413).put("error", "too_large");
        certificate.checkValidity();
        HttpsURLConnection connection = (HttpsURLConnection) new URL(ORIGIN + path).openConnection(Proxy.NO_PROXY);
        try {
            connection.setSSLSocketFactory(tls.getSocketFactory());
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(4000);
            connection.setReadTimeout(8000);
            connection.setRequestMethod(method);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cache-Control", "no-store");
            if (session != null) connection.setRequestProperty("Authorization", "Bearer " + session);
            if (upload) connection.setRequestProperty("If-Match", "\"" + revision + "\"");
            if (writing) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            }
            connection.connect();
            if (!certificate.equals(connection.getServerCertificates()[0])) throw new java.io.IOException();
            if (points && (fence != consentFence.get() || !foreground() || session != token))
                throw new java.io.IOException();
            if (pulse && (fence != consentFence.get() || !foreground() || withdrawalPending(activeUser)))
                return new JSONObject().put("status", 403).put("error", "stats_inactive");
            if (writing) {
                try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            }
            int status = connection.getResponseCode();
            if (status == 401) { token = null; activeUser = null; }
            if (status >= 300 && status < 400) throw new java.io.IOException();
            try (InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                if (in == null) throw new java.io.IOException();
                int responseLimit = points ? 16384 : action.equals("read") ? 2 * MAX_BYTES + 8192
                        : action.equals("catalog") ? 2 * 65536 + 8192 : 8192;
                String raw = Store.readUtf8(in, responseLimit);
                if (raw == null) throw new java.io.IOException();
                JSONObject answer = new JSONObject(raw);
                Object secret = answer.remove("token");
                if (login && status == 200) {
                    if (!(secret instanceof String) || !((String) secret).matches("[A-Za-z0-9_-]{43}"))
                        throw new java.io.IOException();
                    String user = answer.optString("account");
                    if (marker(user) == null || !user.equals(new JSONObject(body).optString("account")))
                        throw new java.io.IOException();
                    if (!closed) { activeUser = user; token = (String) secret; }
                }
                if ("withdraw".equals(action) && status == 200 && !answer.optBoolean("granted", true)) {
                    String key = marker(activeUser);
                    if (key != null && files.read(key) != null && !files.delete(key)) throw new java.io.IOException();
                }
                return answer.put("status", status);
            }
        } finally {
            connection.disconnect();
        }
    }

    void close() {
        closed = true;
        foreground = false;
        activeUser = null;
        token = null;
        assignedCalls.clear();
        io.shutdownNow();
        web.removeJavascriptInterface("CardSaveNative");
    }
}
