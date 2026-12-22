package app.modelhub;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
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
        default boolean canWrite() { return true; }
        default boolean hasSession() { return read() != null; }
        default String localRewards() { return null; }
        default boolean copyPoolValue(String field, String value) { return false; }
    }

    private static final String NAME = "[a-z][a-z0-9_-]{3,23}";
    private static final String TOKEN = "[A-Za-z0-9_-]{43}";
    private static final String TERMS = "account-v1";
    private static final String PRESENCE = "session-v1";
    private static final long BEAT_NS = TimeUnit.SECONDS.toNanos(90);
    private final Session session;
    private final String origin;
    private final OkHttpClient http = new OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(5, TimeUnit.SECONDS).callTimeout(9, TimeUnit.SECONDS).build();
    private boolean checked;
    private boolean openRegistration;
    private boolean friendRooms;
    private boolean publicPool;
    private boolean poolXp;
    // Opaque UI generation. Never expose the account token, even to identify a login.
    private String roomScope = java.util.UUID.randomUUID().toString();
    synchronized String roomSession() {
        return closed || !session.hasSession() ? "" : roomScope;
    }
    private boolean closed;
    private final ScheduledExecutorService beats = Executors.newSingleThreadScheduledExecutor();
    private ScheduledFuture<?> scheduled;
    private okhttp3.Call heartbeat;
    private boolean visible, inactive;
    private long generationId, due = System.nanoTime();
    private long presenceRevision;

    AccountClient(String origin, Session session) {
        if (origin == null || origin.length() > 270 ||
                !origin.matches("https://[a-z0-9][a-z0-9.-]+[a-z0-9](:[0-9]{1,5})?"))
            throw new IllegalArgumentException("Invalid account origin");
        this.origin = origin;
        this.session = session;
    }

    synchronized void close() {
        closed = true;
        unschedule();
        beats.shutdownNow();
        direct=null;
        cancelText();
        http.dispatcher().cancelAll();
    }

    private synchronized boolean persist(String token) {
        if (closed) return false;
        unschedule();
        presenceRevision = 0;
        due = System.nanoTime();
        inactive = true;
        if (!session.write(token == null ? null : origin + "\n" + token)) return false;
        roomScope = java.util.UUID.randomUUID().toString();
        inactive = token == null;
        if (!inactive) schedule();
        return true;
    }

    synchronized void foreground(boolean active) {
        if (closed || visible == active) return;
        visible = active;
        if (active) schedule(); else unschedule();
    }

    // Lifecycle and session changes invalidate queued work. No WebView
    // timer, foreground service or account/model request slot is needed for a pulse.
    private synchronized void unschedule() {
        generationId++;
        if (scheduled != null) scheduled.cancel(false);
        scheduled = null;
        if (heartbeat != null) heartbeat.cancel();
        heartbeat = null;
    }

    private synchronized void schedule() {
        if (closed || !visible || inactive || scheduled != null || !session.hasSession()) return;
        long ticket = generationId;
        scheduled = beats.schedule(() -> beat(ticket), Math.max(0L, due - System.nanoTime()), TimeUnit.NANOSECONDS);
    }

    private void beat(long ticket) {
        boolean stop = false;
        try {
            long revision;
            synchronized (this) {
                if (closed || !visible || ticket != generationId) return;
                revision = presenceRevision;
                due = System.nanoTime() + BEAT_NS;
            }
            String saved = token();
            if (saved == null) { stop = true; return; }
            // Negotiate a short-lived aggregate count separately from legacy
            // voluntary statistics. Never PUT an opt-in on the user's behalf.
            if (revision == 0) {
                JSONObject info = send("GET", "/v1/stats", saved, null, ticket);
                Object value = info.opt("revision");
                if (!PRESENCE.equals(info.opt("presence")) || !(value instanceof Number) ||
                        (revision = ((Number) value).longValue()) <= 0 || revision >= (1L << 53) ||
                        revision != ((Number) value).doubleValue()) {
                    stop = true;
                    return;
                }
                synchronized (this) {
                    if (ticket != generationId) return;
                    presenceRevision = revision;
                }
            }
            JSONObject body = new JSONObject().put("version", PRESENCE).put("revision", revision);
            JSONObject result = send("POST", "/v1/heartbeat", saved, body, ticket);
            stop = !Boolean.TRUE.equals(result.opt("ok")) || result.optInt("window") != 300;
        } catch (Failure e) {
            stop = e.code.matches("stats_inactive|stats_changed|session_expired|incompatible|unavailable");
        } catch (Exception transientError) {
            // A missed beat never changes the login, retries immediately or queues history.
        } finally {
            synchronized (this) {
                if (ticket == generationId) {
                    heartbeat = null;
                    scheduled = null;
                    inactive = stop;
                    if (!stop) schedule();
                }
            }
        }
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
        return send(method, path, token, data, -1);
    }

    private JSONObject send(String method, String path, String token, JSONObject data, long ticket) throws Exception {
        return send(method, path, token, data, ticket, null);
    }

    private JSONObject send(String method, String path, String token, JSONObject data, long ticket, String poolBinding) throws Exception {
        Request.Builder req = new Request.Builder().url(origin + path)
                .header("Accept", "application/json").header("Cache-Control","no-store");
        if (token != null) req.header("Authorization", "Bearer " + token);
        if ("GET".equals(method) && "/v1/session".equals(path) && token!=null) req.header("X-Lingda-Direct","1");
        if (poolBinding!=null) req.header("X-Lingda-Pool", poolBinding);
        RequestBody body = data == null ? null : RequestBody.create(
                data.toString().getBytes(StandardCharsets.UTF_8), MediaType.get("application/json"));
        req.method(method, body);
        okhttp3.Call call = http.newCall(req.build());
        synchronized (this) {
            if (closed) throw new Failure("offline");
            if (ticket >= 0) {
                if (!visible || ticket != generationId || inactive) throw new Failure("offline");
                heartbeat = call;
            }
        }
        try (Response response = call.execute()) {
            int status = response.code();
            if (status == 429) throw new Failure("slow_down");
            if (status == 401) throw new Failure(token == null ? "invalid_login" : "session_expired");
            if (status >= 500) throw new Failure("offline");
            if (response.isRedirect() || response.body() == null ||
                    !response.header("Content-Type", "").split(";")[0].trim().equalsIgnoreCase("application/json"))
                throw new Failure("incompatible");
            boolean rooms = "/v1/rooms".equals(path);
            int limit = rooms ? 16384 : 4096;
            byte[] bytes = response.peekBody(limit+1).bytes();
            if (bytes.length > limit) throw new Failure("incompatible");
            JSONObject obj = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            if (status != 200) {
                String code = obj.optString("error");
                if (rooms && code.matches("friends_only|no_peer|not_member|not_recipient|already_requested|room_unavailable|wrong_game|not_waiting|revision_conflict|room_limit|friend_limit|illegal_move|not_your_turn"))
                    throw new Failure(code);
                if (!code.matches("invalid_(account|nickname|password|invite|registration)|account_exists|already_bound|terms_required|stats_inactive|stats_changed"))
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
        publicPool = meta.optInt("publicPool") == 1;
        poolXp = meta.optInt("poolXp") == 1;
        friendRooms = meta.optInt("friendRooms") == 1 && meta.optInt("friendMatches") == 1;
        checked = true;
    }

    private static JSONObject roomInfo(JSONObject item, String game) throws Exception {
        String code=item.getString("code"), phase=item.getString("phase");
        int seat=item.getInt("seat"), rev=item.getInt("rev");
        long until=item.getLong("until");
        if (!game.equals(item.opt("game")) || !code.matches("[a-f0-9]{12}") ||
                !phase.matches("waiting|playing|closed|finished|declined") ||
                (seat!=0 && seat!=1) || rev<0 || until<=0) throw new Failure("incompatible");
        return new JSONObject().put("game",game).put("code",code).put("phase",phase)
                .put("seat",seat).put("rev",rev).put("until",until);
    }

    private static JSONObject matchView(JSONObject room, JSONObject match) throws Exception {
        boolean finished="finished".equals(room.getString("phase"));
        boolean brawl="brawl".equals(room.getString("game"));
        int turn=match.getInt("turn"), winner=match.getInt("winner");
        JSONArray actions=match.getJSONArray("actions"), teams=match.getJSONArray("teams");
        JSONArray recent=match.getJSONArray("recent"), samples=match.getJSONArray("samples");
        int frames=match.getInt("frames"), round=match.getInt("round");
        if ((finished ? turn!=-1 || winner < -1 || winner>1 : turn<0 || turn>1 || winner!=-2) ||
                teams.length()!=(brawl && !finished ? 0 : 2) || actions.length()>64 ||
                (turn==room.getInt("seat"))!=(actions.length()>0) || recent.length()>3 ||
                frames<0 || frames>2250 || round<0 || round>100 ||
                samples.length()!=(brawl && finished ? (frames+5)/6+1 : 0))
            throw new Failure("incompatible");
        String prefix=room.getString("code")+"/"+room.getInt("rev")+"/"+turn+"/";
        for (int i=0;i<actions.length();i++) {
            JSONObject a=actions.getJSONObject(i);
            if (a.length()!=3 || !(prefix+i).equals(a.getString("id")) ||
                    !a.getString("kind").matches(brawl ? "lock" : "act|card|switch|end") ||
                    a.getString("label").length()>80) throw new Failure("incompatible");
        }
        for (int i=0;i<teams.length();i++) {
            JSONObject team=teams.getJSONObject(i);
            JSONArray units=team.getJSONArray("units");
            if (team.length()!=(brawl?2:3) || (!brawl && (team.getInt("dice")<0 || team.getInt("dice")>100)) ||
                    units.length()!=(brawl?1:3) || team.getInt("active")<0 ||
                    team.getInt("active")>=units.length()) throw new Failure("incompatible");
            for (int j=0;j<units.length();j++) {
                JSONObject u=units.getJSONObject(j);
                if (u.length()!=5 || u.getString("name").length()>32 || u.getInt("hp")<0 ||
                        u.getInt("max")<1 || u.getInt("shield")<0 || u.getInt("energy")<0)
                    throw new Failure("incompatible");
            }
        }
        for (int i=0;i<recent.length();i++)
            if (!(recent.get(i) instanceof String) || recent.getString(i).length()>120) throw new Failure("incompatible");
        for (int i=0;i<samples.length();i++) {
            JSONArray row=samples.getJSONArray(i);
            if (row.length()!=6) throw new Failure("incompatible");
            for (int j=0;j<6;j++)
                if (row.getInt(j)<0 || row.getInt(j)>(j%3==2?5000:360)) throw new Failure("incompatible");
        }
        return new JSONObject().put("turn",turn).put("winner",winner).put("round",round)
                .put("actions",actions).put("teams",teams).put("recent",recent)
                .put("samples",samples).put("frames",frames);
    }

    private JSONObject rooms(String saved, JSONObject input) throws Exception {
        if (saved==null) throw new Failure("session_expired");
        if (!friendRooms) throw new Failure("rooms_unsupported");
        String scope=roomSession();
        if (scope.isEmpty() || !scope.equals(input.remove("scope"))) throw new Failure("account_changed");
        String op=input.getString("op"), game=input.getString("game");
        if (!game.matches("duel|brawl")) throw new Failure("incompatible");
        if (op.matches("request|accept|reject") || ("create".equals(op) && input.has("account"))) {
            if (input.length()!=3 || !input.getString("account").matches(NAME)) throw new Failure("incompatible");
        } else if ("move".equals(op)) {
            int rev=input.getInt("rev");
            String code=input.getString("code");
            if (input.length()!=5 || rev<1 || !code.matches("[a-f0-9]{12}") ||
                    !input.getString("action").matches(code+"/"+rev+"/[01]/[0-9]{1,3}"))
                throw new Failure("incompatible");
        } else if (op.matches("view|join")) {
            boolean join="join".equals(op);
            if (input.length()!=(join?4:3) || !input.getString("code").matches("[a-f0-9]{12}") ||
                    (join && input.getInt("rev")!=0)) throw new Failure("incompatible");
        } else if (!op.matches("inbox|create") || input.length()!=2) throw new Failure("incompatible");
        JSONObject reply=send("POST","/v1/rooms",saved,input);
        if (!scope.equals(roomSession()) || !saved.equals(token())) throw new Failure("account_changed");
        if (!game.equals(reply.opt("game"))) throw new Failure("incompatible");
        JSONObject result=new JSONObject().put("game",game);
        if ("inbox".equals(op)) {
            for (String key : new String[]{"friends","incoming","outgoing","rooms"}) {
                JSONArray list=reply.getJSONArray(key), safe=new JSONArray();
                if (list.length()>100) throw new Failure("incompatible");
                for (int i=0; i<list.length(); i++) {
                    if ("rooms".equals(key)) {
                        JSONObject item=list.getJSONObject(i);
                        String peer=item.getString("peer");
                        if (!peer.isEmpty() && !peer.matches(NAME)) throw new Failure("incompatible");
                        safe.put(roomInfo(item,game).put("peer",peer));
                    } else {
                        String name=list.getString(i);
                        if (!name.matches(NAME)) throw new Failure("incompatible");
                        safe.put(name);
                    }
                }
                result.put(key,safe);
            }
        } else if (op.matches("create|view|join|move")) {
            result=roomInfo(reply,game);
            if (input.has("code") && !input.getString("code").equals(result.getString("code")))
                throw new Failure("incompatible");
            if ("move".equals(op) && result.getInt("rev")!=input.getInt("rev")+1)
                throw new Failure("incompatible");
            if (op.matches("view|move") && result.getString("phase").matches("playing|finished")) {
                if (!reply.has("match")) throw new Failure("rooms_unsupported");
                result.put("match",matchView(result,reply.getJSONObject("match")));
            }
        } else if (!reply.getString("state").matches("friends|pending|rejected")) throw new Failure("incompatible");
        return new JSONObject().put("ok",true).put("room",result);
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
        final boolean phoneTools, newsTranslation;
        final long deadline;
        Direct(JSONObject a) throws Exception {
            binding=a.getString("binding"); model=a.getString("model");
            phoneTools=Boolean.TRUE.equals(a.opt("phoneTools"));
            newsTranslation=!a.has("newsTranslation") || Boolean.TRUE.equals(a.opt("newsTranslation"));
            deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(a.getLong("expires")-a.getLong("now"));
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
            .put("phoneTools",next.phoneTools).put("newsTranslation",next.newsTranslation)
            .put("models",new JSONObject().put("text",next.model)).put("now",now).put("expires",end);
    }

    private static final String POOL_HOST = "amr-link.open-design.ai";
    private static final String POOL_URL = "https://" + POOL_HOST + "/v1";

    // Never forward raw configuration, even if a server sends more than the display fields.
    private JSONObject poolSummary(JSONObject reply) throws Exception {
        JSONObject pool=reply.getJSONObject("pool");
        String state=pool.getString("state");
        if (!state.matches("none|pending|active|expired|revoked|unavailable|empty")) throw new Failure("incompatible");
        JSONObject safe=new JSONObject().put("state",state).put("autoXp",poolXp);
        if ("none".equals(state)) return safe;
        String route=pool.getString("route");
        if (!route.matches("xp|promo")) throw new Failure("incompatible");
        safe.put("route",route);
        if (!"active".equals(state)) return safe;
        String binding=pool.getString("binding"), model=pool.getString("model"), host=pool.getString("host");
        long now=pool.getLong("now"), end=pool.getLong("expires");
        if (!binding.matches("[a-f0-9]{32}") || !model.matches("[A-Za-z0-9][A-Za-z0-9_./:-]{0,127}") ||
                !host.matches("[a-z0-9][a-z0-9.-]{1,382}[a-z0-9]") || now<=0 || end<=now || end-now>86400)
            throw new Failure("incompatible");
        if (POOL_HOST.equals(host)) safe.put("base",POOL_URL);
        return safe.put("active",true).put("binding",binding).put("host",host)
                .put("models",new JSONObject().put("text",model)).put("now",now).put("expires",end)
                .put("phoneTools",false).put("newsTranslation",false);
    }

    // RewardCenter awards at least 15 XP for each claimed badge. Ignore unclaimed
    // progress, arbitrary totals and unknown IDs. No reward history leaves the device.
    private boolean hasPoolXp() {
        try {
            String raw=session.localRewards();
            if (raw==null) return false;
            JSONObject rewards=new JSONObject(raw);
            if (rewards.optInt("version")!=1) return false;
            JSONObject claimed=rewards.getJSONObject("claimed");
            java.util.Iterator<String> ids=claimed.keys();
            while (ids.hasNext()) {
                String id=ids.next();
                if (!id.matches("pack[.](first|shelf|ten|vault|atlas)|tycoon[.](start|lane|voyage|city|capital)|"+
                        "brawl[.](seat|scout|season|master|legend)|duel[.](first|chain|guard|victory|peak)|"+
                        "fish[.](air|light|verify|dawn|watch)")) continue;
                Object stamp=claimed.opt(id);
                if ((stamp instanceof Long || stamp instanceof Integer) && ((Number)stamp).longValue()>0) return true;
            }
        } catch (Exception ignored) { /* Malformed local record. */ }
        return false;
    }

    private String poolScope(String saved, JSONObject input) throws Exception {
        if (saved==null) throw new Failure("session_expired");
        String scope=roomSession();
        if (scope.isEmpty() || !scope.equals(input.opt("scope"))) throw new Failure("account_changed");
        if (!publicPool) throw new Failure("pool_unsupported");
        return scope;
    }

    private JSONObject applyPool(String saved, JSONObject input) throws Exception {
        String scope=poolScope(saved,input);
        if (input.length()!=2 || !input.getString("route").matches("xp|promo")) throw new Failure("incompatible");
        JSONObject body=new JSONObject();
        if ("xp".equals(input.getString("route"))) {
            if (!poolXp) throw new Failure("pool_unsupported");
            if (!hasPoolXp()) throw new Failure("xp_required");
            body.put("claimPoolXp",true);
        } else body.put("applyPool","promo");
        JSONObject response=send("POST","/v1/session",saved,body);
        if (!scope.equals(roomSession()) || !saved.equals(token())) throw new Failure("account_changed");
        return new JSONObject().put("ok",true).put("access",new JSONObject().put("pool",poolSummary(response)));
    }

    private Direct poolGrant(String saved, String binding) throws Exception {
        if (!publicPool || !binding.matches("[0-9a-f]{32}")) throw new Failure("unsupported_feature");
        JSONObject reply=send("GET","/v1/session",saved,null,-1,binding);
        JSONObject granted=reply.optJSONObject("access");
        if (granted==null || !"active".equals(granted.opt("state")) || !Boolean.TRUE.equals(granted.opt("active")) ||
                !binding.equals(granted.opt("binding")) || !granted.optString("route").matches("xp|promo"))
            throw new Failure("assignment_expired");
        long now=granted.getLong("now"), until=Math.min(reply.getLong("expiresAt"),granted.getLong("expires"));
        if (now<=0 || until<=now || until-now>86400) throw new Failure("assignment_expired");
        Direct grant=new Direct(granted);
        if (POOL_HOST.equals(granted.getString("host")) && !POOL_URL.equals(grant.base))
            throw new Failure("incompatible");
        return grant;
    }

    private JSONObject poolValue(String saved, JSONObject input, boolean copy) throws Exception {
        String scope=poolScope(saved,input);
        String field=copy ? input.getString("field") : "base";
        if (input.length()!=(copy?3:2) || !field.matches("key|base")) throw new Failure("incompatible");
        Direct grant=poolGrant(saved,input.getString("binding"));
        if (!scope.equals(roomSession()) || !saved.equals(token())) throw new Failure("account_changed");
        if (System.nanoTime()>=grant.deadline) throw new Failure("assignment_expired");
        // The public URL includes the provider's exact port and path. The key stays native.
        if (!copy) return new JSONObject().put("ok",true).put("base",grant.base);
        String text="key".equals(field)?grant.key:grant.base;
        if (!session.copyPoolValue(field,text)) throw new Failure("clipboard_failed");
        return new JSONObject().put("ok",true);
    }

    private JSONObject current(String saved, String requested) throws Exception {
        JSONObject reply=send("GET","/v1/session",saved,null);
        JSONObject safe=access(reply);
        if (publicPool && reply.has("pool")) safe.put("pool",poolSummary(reply));
        return identity(reply,requested).put("access",safe);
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
        boolean phone="phone".equals(input.opt("tool")), news="news".equals(input.opt("tool"));
        boolean pool=Boolean.TRUE.equals(input.opt("pool"));
        if (input.length()!=(phone||pool?7:6) || !"text".equals(input.opt("kind")) ||
                (!phone && !news && !"".equals(input.opt("tool"))) ||
                !input.getString("requestId").matches("[A-Za-z0-9_-]{8,96}"))
            throw new Failure("incompatible");
        if (pool) {
            if (phone || news) throw new Failure("unsupported_feature");
            Direct grant=poolGrant(saved,input.getString("binding"));
            synchronized(this) {
                if (closed) throw new Failure("offline");
                direct=grant;
            }
        } else current(saved,null);
        Direct route=direct;
        if (route==null || !route.binding.equals(input.opt("binding")) || !route.model.equals(input.opt("model")))
            throw new Failure("assignment_expired");
        if ((phone && !route.phoneTools) || (news && !route.newsTranslation))
            throw new Failure("unsupported_feature");
        JSONArray list=input.getJSONArray("messages");
        if (list.length()<1 || list.length()>(phone?48:news?1:20)) throw new Failure("incompatible");
        for (int i=0;!phone && i<list.length();i++) {
            JSONObject m=list.getJSONObject(i);
            if (m.length()!=2 || !(m.opt("content") instanceof String) ||
                    !m.getString("role").matches(i==list.length()-1?"user":"user|assistant"))
                throw new Failure("incompatible");
        }
        JSONObject body=new JSONObject().put("model",route.model).put("messages",list).put("stream",false);
        AssignedPhone tools=phone?new AssignedPhone(input.getJSONArray("tools")):null;
        if (phone) tools.prepare(body,list);
        if (news) body.put("max_tokens",4096);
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
                if (!res.isSuccessful()) throw new Failure(providerError(res,phone));
                if (res.body()==null) throw new Failure("provider_failed");
                byte[] bytes=res.peekBody(524289).bytes();
                if (bytes.length>524288) throw new Failure("provider_failed");
                JSONObject response=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
                if (!response.isNull("error"))
                    throw new Failure(providerError(res.code(),response.optJSONObject("error"),phone));
                JSONObject choice=response.getJSONArray("choices").getJSONObject(0);
                JSONObject msg=choice.getJSONObject("message");
                if (cancelled || direct!=route || !saved.equals(token())) throw new Failure("cancelled");
                if (System.nanoTime()-route.deadline>=0) throw new Failure("assignment_expired");
                if (containsSecret(msg,route.key,saved)) throw new Failure("provider_failed");
                JSONObject result=new JSONObject().put("ok",true);
                if (phone && (!msg.isNull("function_call") || !msg.isNull("tool_calls") && msg.optJSONArray("tool_calls")==null))
                    throw new Failure("invalid_tool");
                if (phone && msg.optJSONArray("tool_calls")!=null && msg.getJSONArray("tool_calls").length()>0) {
                    try {
                        tools.accept(choice,result);
                    } catch (Exception invalid) { throw new Failure("invalid_tool"); }
                    // Decode the nested JSON string as well, before passing any action to WebView.
                    String args=result.getJSONArray("calls").getJSONObject(0)
                            .getJSONObject("function").getString("arguments");
                    if (containsSecret(new JSONObject(args),route.key,saved)) throw new Failure("provider_failed");
                } else if (phone && "tool_calls".equals(choice.opt("finish_reason"))) {
                    throw new Failure("invalid_tool");
                } else if (!(msg.opt("content") instanceof String)) throw new Failure("provider_failed");
                return result.put("text",msg.isNull("content")?"":msg.getString("content"));
            }
        } finally { generation=null; }
    }

    private static boolean containsSecret(Object value,String key,String token) throws Exception {
        if (value instanceof JSONObject) {
            JSONObject o=(JSONObject)value;
            java.util.Iterator<String> keys=o.keys();
            while (keys.hasNext()) if (containsSecret(o.get(keys.next()),key,token)) return true;
        } else if (value instanceof JSONArray) {
            JSONArray a=(JSONArray)value;
            for (int i=0;i<a.length();i++) if (containsSecret(a.get(i),key,token)) return true;
        } else if (value instanceof String) {
            String s=(String)value;
            return s.contains(key) || s.contains(token);
        }
        return false;
    }

    // Never forward upstream error bodies, which may include credentials or input.
    private static String providerError(Response res,boolean phone) {
        JSONObject error=null;
        try {
            error=new JSONObject(res.peekBody(4096).string()).optJSONObject("error");
        } catch (Exception ignored) {}
        return providerError(res.code(),error,phone);
    }
    private static String providerError(int status,JSONObject error,boolean phone) {
        String code=error==null?"":(error.optString("code","")+" "+error.optString("type","")).toLowerCase(java.util.Locale.ROOT);
        if (status==402 || code.matches(".*(insufficient_quota|insufficient_balance|balance_not_enough|quota_exceeded).*"))
            return "quota_exhausted";
        if (status==429) return "provider_busy";
        if (phone && code.matches(".*(unsupported_tools|tools_not_supported|unsupported_parameter|function_call_not_supported).*"))
            return "unsupported_feature";
        if (status==401 || status==403) return "provider_denied";
        return "provider_failed";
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
        if ("status".equals(op) || ("rooms".equals(op) && !friendRooms)) checked = false;
        check();
        if ("rooms".equals(op)) return rooms(saved,new JSONObject(raw));
        if ("poolApply".equals(op)) return applyPool(saved,new JSONObject(raw));
        if ("poolUrl".equals(op) || "poolCopy".equals(op))
            return poolValue(saved,new JSONObject(raw),"poolCopy".equals(op));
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
            if ("assignedText".equals(op)) {
                try { return assignedText(saved,in); }
                finally { direct=null; }
            }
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
        if (!session.canWrite()) throw new Failure("unlock_required");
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
