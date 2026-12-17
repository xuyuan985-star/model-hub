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
import org.json.JSONArray;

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
    private boolean openRegistration;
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
        direct=null;
        cancelText();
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
        if ("GET".equals(method) && token!=null) req.header("X-Lingda-Direct","1");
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
                if (!code.matches("invalid_(account|nickname|password|invite|registration)|account_exists|already_bound|terms_required"))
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
        openRegistration = Boolean.TRUE.equals(meta.opt("openRegistration"));
        checked = true;
    }

    private JSONObject identity(JSONObject reply, String requested) throws Exception {
        String name = reply.getString("account"), nick = reply.getString("nickname");
        long until = reply.getLong("expiresAt");
        if (!name.matches(NAME) || (requested != null && !name.equals(requested)) ||
                nick.isEmpty() || nick.codePointCount(0,nick.length()) > 24 || until <= 0)
            throw new Failure("incompatible");
        return new JSONObject().put("ok",true).put("account",name).put("nickname",nick).put("expiresAt",until)
                .put("openRegistration",openRegistration);
    }

    // Only the native layer sees the direct credential. Recheck the binding on every
    // generation so switching accounts, editing a provider or revoking access takes effect.
    private static final class Direct {
        final String binding, model, base, key;
        Direct(JSONObject a) throws Exception {
            binding=a.getString("binding"); model=a.getString("model");
            base=a.getString("base"); key=a.getString("credential");
            if (!binding.matches("[a-f0-9]{32}") || !model.matches("[A-Za-z0-9][A-Za-z0-9_./:-]{0,127}") ||
                !base.matches("https://[a-z0-9][a-z0-9.-]+[a-z0-9](:[0-9]{1,5})?(/[a-zA-Z0-9_-]+)*") ||
                !new java.net.URI(base).getHost().equals(a.getString("host")) || !key.matches("[!-~]{12,1024}"))
                throw new Failure("incompatible");
        }
    }

    private volatile Direct direct;
    private volatile okhttp3.Call generation;
    private volatile boolean cancelled;
    void prepareText() { cancelled=false; }
    void cancelText() {
        cancelled=true;
        okhttp3.Call active=generation;
        if (active!=null) active.cancel();
    }
    private JSONObject access(JSONObject reply) throws Exception {
        JSONObject a=reply.optJSONObject("access"), safe=new JSONObject().put("active",false);
        direct=null;
        if (a==null || !a.optBoolean("active")) {
            String state=a==null?"":a.optString("state");
            if (state.matches("pending|expired")) safe.put("state",state);
            return safe;
        }
        Direct next=new Direct(a);
        long now=a.getLong("now"), end=Math.min(a.getLong("expires"),reply.getLong("expiresAt"));
        if (end<=now || end-now>86400) throw new Failure("assignment_expired");
        synchronized(this) {
            if (closed) throw new Failure("offline");
            direct=next;
        }
        return safe.put("active",true).put("binding",next.binding).put("host",a.getString("host"))
            .put("models",new JSONObject().put("text",next.model)).put("now",now).put("expires",end);
    }

    private JSONObject current(String saved, String requested) throws Exception {
        JSONObject reply=send("GET","/v1/session",saved,null);
        return identity(reply,requested).put("access",access(reply));
    }

    private JSONObject afterAuth(JSONObject reply, String saved) throws Exception {
        JSONObject identity=identity(reply,null);
        if (reply.optJSONObject("access")==null || !reply.getJSONObject("access").optBoolean("active"))
            return identity.put("access",access(reply));
        try { return current(saved,identity.getString("account")); }
        catch (Exception e) {
            // A successful signup must not be retried if only the configuration fetch failed.
            direct=null;
            return identity.put("access",new JSONObject().put("active",false).put("state","retry"));
        }
    }

    private JSONObject assignedText(String saved, JSONObject input) throws Exception {
        if (input.length()!=6 || !"text".equals(input.opt("kind")) || !"".equals(input.opt("tool")) ||
                !input.getString("requestId").matches("[A-Za-z0-9_-]{8,96}"))
            throw new Failure("incompatible");
        current(saved,null);
        Direct route=direct;
        if (route==null || !route.binding.equals(input.opt("binding")) || !route.model.equals(input.opt("model")))
            throw new Failure("assignment_expired");
        JSONArray list=input.getJSONArray("messages");
        if (list.length()<1 || list.length()>20) throw new Failure("incompatible");
        for (int i=0;i<list.length();i++) {
            JSONObject m=list.getJSONObject(i);
            if (m.length()!=2 || !(m.opt("content") instanceof String) ||
                    !m.getString("role").matches(i==list.length()-1?"user":"user|assistant"))
                throw new Failure("incompatible");
        }
        JSONObject body=new JSONObject().put("model",route.model).put("messages",list).put("stream",false);
        Request req=new Request.Builder().url(route.base+"/chat/completions")
            .header("Authorization","Bearer "+route.key).header("Cache-Control","no-store")
            .header("Idempotency-Key",input.getString("requestId"))
            .post(RequestBody.create(body.toString().getBytes(StandardCharsets.UTF_8),MediaType.get("application/json"))).build();
        okhttp3.Call call=http.newBuilder().callTimeout(80,TimeUnit.SECONDS).readTimeout(75,TimeUnit.SECONDS)
                .build().newCall(req);
        generation=call;
        try {
            if (cancelled || direct!=route || !saved.equals(token())) throw new Failure("cancelled");
            try (Response res=call.execute()) {
                if (!res.isSuccessful() || res.body()==null) throw new Failure("provider_failed");
                byte[] bytes=res.peekBody(524289).bytes();
                if (bytes.length>524288) throw new Failure("provider_failed");
                JSONObject msg=new JSONObject(new String(bytes,StandardCharsets.UTF_8)).getJSONArray("choices")
                        .getJSONObject(0).getJSONObject("message");
                if (!(msg.opt("content") instanceof String)) throw new Failure("provider_failed");
                String text=msg.getString("content");
                if (cancelled || direct!=route || !saved.equals(token())) throw new Failure("cancelled");
                if (text.contains(route.key) || text.contains(saved)) throw new Failure("provider_failed");
                return new JSONObject().put("ok",true).put("text",text);
            }
        } finally { generation=null; }
    }

    private JSONObject perform(String op, String raw) throws Exception {
        if ("logout".equals(op) || "status".equals(op)) direct=null;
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
            ok.put("openRegistration", openRegistration);
            if (saved == null) return ok;
            try {
                check();
                ok.put("openRegistration",openRegistration);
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
            ok.put("openRegistration", openRegistration);
            if (saved == null) return ok;
            try {
                return current(saved,null);
            } catch (Failure e) {
                if (!"session_expired".equals(e.code)) throw e;
                if (!persist(null)) throw new Failure("storage");
                return ok.put("expired", true);
            }
        }
        if ("redeem".equals(op) || "assignedText".equals(op)) {
            if (saved==null) throw new Failure("session_expired");
            JSONObject in=new JSONObject(raw);
            if ("assignedText".equals(op)) return assignedText(saved,in);
            if (!openRegistration || in.length()!=1 || !in.getString("invite").matches("LD-[a-f0-9]{32}"))
                throw new Failure("invalid_invite");
            JSONObject reply=send("POST","/v1/session",saved,new JSONObject().put("redeemInvite",in.getString("invite")));
            return afterAuth(reply,saved);
        }
        boolean reg = "register".equals(op);
        if ((!reg && !"login".equals(op)) || saved != null) throw new Failure("refresh");
        JSONObject data = new JSONObject(raw);
        if (reg && openRegistration && !data.has("invite")) data.put("invite", "");
        String name = data.getString("account");
        if (data.length() != (reg ? 5 : 2) || !name.matches(NAME) || !(data.opt("password") instanceof String))
            throw new Failure("invalid_account");
        if (reg && (!TERMS.equals(data.opt("termsVersion")) || !(data.opt("nickname") instanceof String)
                || !(data.opt("invite") instanceof String))) throw new Failure("invalid_registration");
        if (reg && !openRegistration && data.getString("invite").isEmpty()) throw new Failure("invalid_invite");
        JSONObject reply = send("POST",reg ? "/v1/register" : "/v1/session",null,data);
        identity(reply,name);
        String token = reply.getString("token");
        if (!token.matches(TOKEN)) throw new Failure("incompatible");
        if (!persist(token)) {
            try { send("DELETE","/v1/session",token,null); } catch (Exception ignored) {}
            throw new Failure("storage");
        }
        return afterAuth(reply,token);
    }

    String run(String op, String raw) {
        String error;
        try {
            return perform(op,raw).toString();
        } catch (Failure e) {
            if ("session_expired".equals(e.code)) { direct=null; persist(null); }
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
