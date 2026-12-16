package app.modelhub;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLException;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONObject;

/** One build-selected HTTPS origin. No arbitrary URLs, request headers or raw replies in JS. */
final class AccountClient {
    interface Session {
        String read();
        boolean write(String value);
    }

    private static final String NAME = "[a-z][a-z0-9_-]{3,23}";
    private static final String TOKEN = "[A-Za-z0-9_-]{43}";
    private static final String TERMS = "account-v1";
    private final Session session;
    private final String origin;
    private final OkHttpClient http = new OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(5, TimeUnit.SECONDS).callTimeout(9, TimeUnit.SECONDS).build();
    private boolean checked;
    private boolean closed;

    AccountClient(String origin, Session session) {
        if (origin == null || origin.length() > 270 ||
                !origin.matches("https://[a-z0-9][a-z0-9.-]+[a-z0-9](:[0-9]{1,5})?"))
            throw new IllegalArgumentException("Invalid account origin");
        this.origin = origin;
        this.session = session;
    }

    synchronized void close() {
        closed = true;
        http.dispatcher().cancelAll();
    }

    private synchronized boolean persist(String token) {
        return !closed && session.write(token == null ? null : origin + "\n" + token);
    }

    private String token() throws Failure {
        String saved = session.read();
        if (saved == null) return null;
        if (!saved.startsWith(origin + "\n")) throw new Failure("locked");
        String value = saved.substring(origin.length() + 1);
        if (!value.matches(TOKEN)) throw new Failure("locked");
        return value;
    }

    private static final class Failure extends Exception {
        final String code;
        Failure(String code) { this.code = code; }
    }

    private JSONObject send(String method, String path, String token, JSONObject data) throws Exception {
        Request.Builder req = new Request.Builder().url(origin + path)
                .header("Accept", "application/json").header("Cache-Control","no-store");
        if (token != null) req.header("Authorization", "Bearer " + token);
        RequestBody body = data == null ? null : RequestBody.create(
                data.toString().getBytes(StandardCharsets.UTF_8), MediaType.get("application/json"));
        req.method(method, body);
        okhttp3.Call call = http.newCall(req.build());
        synchronized (this) {
            if (closed) throw new Failure("offline");
        }
        try (Response response = call.execute()) {
            int status = response.code();
            if (status == 429) throw new Failure("slow_down");
            if (status == 401) throw new Failure(token == null ? "invalid_login" : "session_expired");
            if (status >= 500) throw new Failure("offline");
            if (response.isRedirect() || response.body() == null ||
                    !response.header("Content-Type", "").split(";")[0].trim().equalsIgnoreCase("application/json"))
                throw new Failure("incompatible");
            byte[] bytes = response.peekBody(4097).bytes();
            if (bytes.length > 4096) throw new Failure("incompatible");
            JSONObject obj = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            if (status != 200) {
                String code = obj.optString("error");
                if (!code.matches("invalid_(account|nickname|password|invite|registration)|account_exists|terms_required"))
                    code = "unavailable";
                throw new Failure(code);
            }
            return obj;
        }
    }

    private void check() throws Exception {
        if (checked) return;
        JSONObject meta = send("GET", "/v1/capabilities", null, null);
        if (!"lingda-account".equals(meta.opt("service")) || meta.optInt("api") != 1 ||
                !TERMS.equals(meta.opt("termsVersion"))) throw new Failure("incompatible");
        checked = true;
    }

    private JSONObject identity(JSONObject reply, String requested) throws Exception {
        String name = reply.getString("account"), nick = reply.getString("nickname");
        long until = reply.getLong("expiresAt");
        if (!name.matches(NAME) || (requested != null && !name.equals(requested)) ||
                nick.isEmpty() || nick.codePointCount(0,nick.length()) > 24 || until <= 0)
            throw new Failure("incompatible");
        return new JSONObject().put("ok",true).put("account",name).put("nickname",nick).put("expiresAt",until);
    }

    private JSONObject perform(String op, String raw) throws Exception {
        JSONObject ok = new JSONObject().put("ok",true);
        String saved;
        try {
            saved = token();
        } catch (Failure e) {
            if (!"logout".equals(op)) throw e;
            if (!persist(null)) throw new Failure("storage");
            return ok.put("localOnly",true);
        }
        if ("logout".equals(op)) {
            // Local sign-out must work even when the server cannot be reached.
            if (!persist(null)) throw new Failure("storage");
            if (saved == null) return ok;
            try {
                check();
                if (send("DELETE","/v1/session",saved,null).optBoolean("signedOut")) return ok;
            } catch (Failure e) {
                if ("session_expired".equals(e.code)) return ok;
            } catch (Exception ignored) {}
            return ok.put("localOnly",true);
        }
        // Opening or retrying the page must actually check the live endpoint.
        if ("status".equals(op)) checked = false;
        check();
        if ("status".equals(op)) {
            if (saved == null) return ok;
            try {
                return identity(send("GET","/v1/session",saved,null), null);
            } catch (Failure e) {
                if (!"session_expired".equals(e.code)) throw e;
                if (!persist(null)) throw new Failure("storage");
                return ok.put("expired", true);
            }
        }
        boolean reg = "register".equals(op);
        if ((!reg && !"login".equals(op)) || saved != null) throw new Failure("refresh");
        JSONObject data = new JSONObject(raw);
        String name = data.getString("account");
        if (data.length() != (reg ? 5 : 2) || !name.matches(NAME) || !(data.opt("password") instanceof String))
            throw new Failure("invalid_account");
        if (reg && (!TERMS.equals(data.opt("termsVersion")) || !(data.opt("nickname") instanceof String)
                || !(data.opt("invite") instanceof String))) throw new Failure("invalid_registration");
        JSONObject reply = send("POST",reg ? "/v1/register" : "/v1/session",null,data);
        JSONObject result = identity(reply,name);
        String token = reply.getString("token");
        if (!token.matches(TOKEN)) throw new Failure("incompatible");
        if (!persist(token)) {
            try { send("DELETE","/v1/session",token,null); } catch (Exception ignored) {}
            throw new Failure("storage");
        }
        return result;
    }

    String run(String op, String raw) {
        String error;
        try {
            return perform(op,raw).toString();
        } catch (Failure e) {
            error = e.code;
        } catch (SSLException e) {
            checked = false;
            error = "certificate";
        } catch (IOException e) {
            checked = false;
            error = "offline";
        } catch (Exception e) {
            error = "incompatible";
        }
        return "{\"ok\":false,\"error\":\"" + error + "\"}";
    }
}
