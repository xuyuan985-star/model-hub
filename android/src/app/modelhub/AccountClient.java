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
    // Discard idle sockets well before the upstream keep-alive cutoff. Only reads
    // may reconnect transparently. A write can have succeeded even if its reply was lost.
    private final OkHttpClient http = new OkHttpClient.Builder()
            .connectionPool(new okhttp3.ConnectionPool(5, 25, TimeUnit.SECONDS))
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(5, TimeUnit.SECONDS).callTimeout(9, TimeUnit.SECONDS).build();
    private final OkHttpClient reads = http.newBuilder().retryOnConnectionFailure(true).build();
    // A gateway can silently forget an idle connection before a model POST.
    // Retire idle model sockets separately, keeping short tool bursts warm.
    // The account pool, dispatcher and one-shot/no-replay policy stay intact.
    private final OkHttpClient models = http.newBuilder()
            .connectionPool(new okhttp3.ConnectionPool(2, 4, TimeUnit.SECONDS))
            .pingInterval(15, TimeUnit.SECONDS)
            .callTimeout(80, TimeUnit.SECONDS).readTimeout(75, TimeUnit.SECONDS).build();
    private boolean checked;
    private boolean openRegistration;
    private boolean friendRooms;
    private boolean publicPool;
    private boolean poolXp;
    private String phoneBinding = "";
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
        http.connectionPool().evictAll();
        models.connectionPool().evictAll();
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

    // Prevent follow-up requests even for a proxy returning 503 with Retry-After: 0.
    private static RequestBody jsonOnce(JSONObject value) {
        final byte[] bytes = value.toString().getBytes(StandardCharsets.UTF_8);
        return new RequestBody() {
            @Override public MediaType contentType() { return MediaType.get("application/json"); }
            @Override public long contentLength() { return bytes.length; }
            @Override public boolean isOneShot() { return true; }
            @Override public void writeTo(okio.BufferedSink sink) throws IOException { sink.write(bytes); }
        };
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
        req.method(method, data == null ? null : jsonOnce(data));
        okhttp3.Call call = ("GET".equals(method) ? reads : http).newCall(req.build());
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
            if (status == 503 && data != null && "send".equals(data.opt("phoneAction")))
                throw new Failure("sms_unavailable");
            if (status >= 500) throw new Failure("offline");
            if (response.isRedirect() || response.body() == null ||
                    !response.header("Content-Type", "").split(";")[0].trim().equalsIgnoreCase("application/json"))
                throw new Failure("incompatible");
            boolean rooms = "/v1/rooms".equals(path);
            int limit = rooms ? 65536 : 4096;
            byte[] bytes = response.peekBody(limit+1).bytes();
            if (bytes.length > limit) throw new Failure("incompatible");
            JSONObject obj = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            if (status != 200) {
                String code = obj.optString("error");
                if (rooms && code.matches("friends_only|no_peer|not_member|not_recipient|already_requested|room_unavailable|wrong_game|not_waiting|revision_conflict|room_limit|friend_limit|illegal_move|not_your_turn"))
                    throw new Failure(code);
                if (data != null && data.has("phoneAction") &&
                        code.matches("invalid_phone|wrong_password|phone_unavailable|phone_changed|phone_unsupported|account_changed|invalid_sms_code|expired_sms_code"))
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
        String method = meta.optString("phoneBinding", "");
        phoneBinding = method.matches("sms|password") ? method : "";
        friendRooms = meta.optInt("friendRooms") == 1 && meta.optInt("friendMatches") == 1
                && meta.optInt("roomArena")==2;
        checked = true;
    }

    private static final String SIX = "[0-9]{6}";
    private static final String CARD = "(sk|mcp)-[a-z0-9-]{1,32}";
    private static final String FACE = "pyro|hydro|cryo|electro|anemo|dendro|geo|omni";

    private static void expectRoom(boolean valid) throws Failure {
        if (!valid) throw new Failure("incompatible");
    }

    private static int number(JSONObject o, String field, int min, int max) throws Exception {
        Object value=o.get(field);
        expectRoom(value instanceof Integer || value instanceof Long);
        long n=o.getLong(field);
        expectRoom(n>=min && n<=max);
        return (int)n;
    }

    private static JSONObject roomInfo(JSONObject item, String game) throws Exception {
        String code=item.getString("code"), phase=item.getString("phase"), peer=item.getString("peer");
        String mode=item.getString("mode");
        int seat=number(item,"seat",0,1), rev=number(item,"rev",0,100000);
        long until=item.getLong("until"), due=item.getLong("due");
        expectRoom(game.equals(item.opt("game")) && item.opt("code") instanceof String && code.matches(SIX)
                && phase.matches("waiting|playing|fighting|closed|finished|declined")
                && mode.matches("friend|code|auto") && (peer.isEmpty() || peer.matches(NAME))
                && until>0 && due>=0 && due<=until);
        return new JSONObject().put("game",game).put("code",code).put("phase",phase)
                .put("seat",seat).put("rev",rev).put("until",until).put("peer",peer)
                .put("mode",mode).put("due",due);
    }

    private static void ids(JSONArray values, int limit, String pattern) throws Exception {
        expectRoom(values.length()<=limit);
        for (int i=0;i<values.length();i++) {
            expectRoom(values.get(i) instanceof String && values.getString(i).matches(pattern));
        }
    }

    private static void duelSide(JSONObject side) throws Exception {
        number(side,"dice",0,32);
        number(side,"hand",0,10);
        number(side,"deck",0,60);
        number(side,"discard",0,60);
        number(side,"tax",0,50);
        number(side,"quicken",0,50);
        expectRoom(side.length()==14 && side.get("ended") instanceof Boolean
                && side.get("switchedFree") instanceof Boolean && side.get("bloom") instanceof Boolean);
        JSONObject mods=side.getJSONObject("mods");
        expectRoom(mods.length()==3);
        for (String key:new String[]{"atkBonus","freeSwitch","discount"}) number(mods,key,0,100);
        if (!side.isNull("echo")) {
            JSONObject echo=side.getJSONObject("echo");
            expectRoom(echo.length()==2 && echo.getString("el").matches(FACE));
            number(echo,"uses",0,12);
        }
        JSONArray supports=side.getJSONArray("supports");
        expectRoom(supports.length()<=4);
        for (int i=0;i<supports.length();i++) {
            JSONObject support=supports.getJSONObject(i);
            expectRoom(support.length()==2 && support.getString("key").matches(CARD));
            number(support,"hp",0,100);
        }
    }

    private static JSONObject matchView(JSONObject room, JSONObject m) throws Exception {
        boolean finished="finished".equals(room.getString("phase"));
        boolean fighting="fighting".equals(room.getString("phase"));
        boolean brawl="brawl".equals(room.getString("game"));
        int seat=room.getInt("seat"), turn=number(m,"turn",-1,1), winner=number(m,"winner",-2,1);
        JSONArray actions=m.getJSONArray("actions"), teams=m.getJSONArray("teams"), recent=m.getJSONArray("recent");
        int round=number(m,"round",0,100);
        expectRoom((finished || fighting ? turn==-1 : turn>=0) && (finished ? winner>=-1 : winner==-2)
                && (!fighting || brawl) && actions.length()<=400 && (turn==seat)==(actions.length()>0)
                && teams.length()==(brawl && !m.has("picks") || fighting ? 0 : 2) && recent.length()<=3);
        String prefix=room.getString("code")+"/"+room.getInt("rev")+"/"+turn+"/";
        JSONArray safeActions=new JSONArray();
        for (int i=0;i<actions.length();i++) {
            JSONObject a=actions.getJSONObject(i);
            String kind=a.getString("kind");
            expectRoom((prefix+i).equals(a.getString("id")) &&
                    kind.matches(brawl ? "lock" : "act|card|switch|end|tune|lock|all|reroll|keep"));
            JSONObject action=new JSONObject().put("id",prefix+i).put("kind",kind);
            if (brawl) {
                expectRoom(number(a,"pick",0,5)==i);
                action.put("pick",i);
            } else {
                if ("act".equals(kind)) {
                    expectRoom(a.getString("t").matches("atk|skill|burst"));
                    action.put("t",a.getString("t"));
                }
                if (kind.matches("card|tune")) {
                    expectRoom(a.getString("key").matches(CARD));
                    action.put("key",a.getString("key"));
                }
                if (kind.matches("lock|tune")) action.put("die",number(a,"die",0,31));
                if ("switch".equals(kind) || a.has("to")) action.put("to",number(a,"to",0,2));
            }
            expectRoom(action.length()==a.length());
            safeActions.put(action);
        }
        for (int i=0;i<teams.length();i++) {
            JSONObject team=teams.getJSONObject(i);
            JSONArray units=team.getJSONArray("units");
            expectRoom(units.length()==(brawl?1:3));
            number(team,"active",0,units.length()-1);
            if (brawl) expectRoom(team.length()==2);
            else duelSide(team);
            for (int j=0;j<units.length();j++) {
                JSONObject u=units.getJSONObject(j);
                expectRoom(u.length()==(brawl?5:11) && u.get("name") instanceof String && u.getString("name").length()<=32);
                number(u,"hp",0,number(u,"max",1,10000));
                number(u,"shield",0,5000);
                number(u,"energy",0,100);
                if (!brawl) {
                    number(u,"hero",0,14);
                    number(u,"burn",0,100);
                    number(u,"frozen",0,100);
                    number(u,"used",0,100);
                    expectRoom(u.getString("aura").matches("|"+FACE) && u.getString("equip").matches("|"+CARD));
                }
            }
        }
        for (int i=0;i<recent.length();i++)
            expectRoom(recent.get(i) instanceof String && recent.getString(i).length()<=120);
        JSONObject safe=new JSONObject().put("turn",turn).put("winner",winner).put("round",round)
                .put("actions",safeActions).put("teams",teams).put("recent",recent);
        if (brawl) {
            if (m.has("picks")) {
                JSONArray picks=m.getJSONArray("picks");
                expectRoom((finished||fighting) && picks.length()==2 && m.getLong("starts")>0);
                for(int i=0;i<2;i++)expectRoom(picks.getInt(i)>=0 && picks.getInt(i)<6);
                safe.put("picks",picks).put("starts",m.getLong("starts"))
                        .put("seed",number(m,"seed",0,Integer.MAX_VALUE)).put("frames",number(m,"frames",1,10000));
            } else if (m.has("lockedPick")) {
                expectRoom(seat==0 && turn==1);
                safe.put("lockedPick",number(m,"lockedPick",0,5));
            }
        } else {
            JSONObject self=m.getJSONObject("self");
            JSONArray hand=self.getJSONArray("hand"), dice=self.getJSONArray("dice"), locks=self.getJSONArray("locks");
            ids(hand,10,CARD); ids(dice,32,FACE);
            expectRoom(self.length()==5 && locks.length()<=dice.length()
                    && hand.length()==teams.getJSONObject(seat).getInt("hand")
                    && dice.length()==teams.getJSONObject(seat).getInt("dice"));
            for(int i=0;i<locks.length();i++)expectRoom(locks.getInt(i)>=0 && locks.getInt(i)<dice.length());
            number(self,"rerolls",0,10); number(self,"all",0,10);
            JSONArray pending=m.getJSONArray("pending"), fx=m.getJSONArray("fx");
            expectRoom(m.getString("stage").matches("reroll|action") && pending.length()==2 && fx.length()<=20);
            for(int i=0;i<2;i++)expectRoom(pending.getInt(i)>=0 && pending.getInt(i)<=2);
            for(int i=0;i<fx.length();i++){
                JSONObject effect=fx.getJSONObject(i);
                expectRoom(effect.getString("kind").matches("heal|switch|draw|attack|card|tune|end|shield"));
                java.util.Iterator<String> keys=effect.keys();
                while(keys.hasNext()){
                    String name=keys.next();
                    if (name.matches("fromSide|toSide")) number(effect,name,0,1);
                    else if(name.matches("fromIdx|toIdx")) number(effect,name,0,2);
                    else if(name.matches("index|dmg|val|die")) number(effect,name,0,5000);
                    else if(name.matches("burst|first")) expectRoom(effect.get(name) instanceof Boolean);
                    else if(name.equals("key")) expectRoom(effect.getString(name).matches(CARD));
                    else if(name.equals("el")) expectRoom(effect.getString(name).matches(FACE+"|phys"));
                    else expectRoom(name.matches("label|kind|reaction|actor|skill")
                            && effect.get(name) instanceof String && effect.getString(name).length()<80);
                }
            }
            safe.put("stage",m.getString("stage")).put("self",self).put("pending",pending).put("fx",fx)
                    .put("first",number(m,"first",0,1)).put("nextFirst",number(m,"nextFirst",-1,1));
        }
        if (finished) {
            expectRoom(m.getString("reason").matches("victory|resign|timeout"));
            safe.put("rating",number(m,"rating",0,1000000)).put("change",number(m,"change",-32,32))
                    .put("reason",m.getString("reason"));
        }
        return safe;
    }

    private JSONObject rooms(String saved, JSONObject input) throws Exception {
        if (saved==null) throw new Failure("session_expired");
        if (!friendRooms) throw new Failure("rooms_unsupported");
        String scope=roomSession();
        if (scope.isEmpty() || !scope.equals(input.remove("scope"))) throw new Failure("account_changed");
        String op=input.getString("op"), game=input.getString("game");
        if (!game.matches("duel|brawl")) throw new Failure("incompatible");
        int teamField=input.has("team")?1:0;
        if (teamField!=0) {
            expectRoom("duel".equals(game) && op.matches("join|queue|create"));
            JSONArray team=input.getJSONArray("team");
            expectRoom(team.length()==4);
            int seen=0;
            for(int i=0;i<4;i++){
                int id=team.getInt(i);
                expectRoom(team.get(i) instanceof Integer && id>=0 && id<(i==3?3:15));
                if(i!=3){expectRoom((seen&(1<<id))==0);seen|=1<<id;}
            }
        }
        if (op.matches("request|accept|reject") || ("create".equals(op) && input.has("account"))) {
            expectRoom(input.length()==3+teamField && input.getString("account").matches(NAME));
        } else if ("move".equals(op)) {
            int rev=number(input,"rev",1,99999);
            String code=input.getString("code");
            expectRoom(input.get("code") instanceof String && code.matches(SIX)
                    && input.getString("action").matches(code+"/"+rev+"/[01]/[0-9]{1,3}")
                    && input.length()==(input.has("mask")?6:5));
            if(input.has("mask")){
                expectRoom("duel".equals(game));
                number(input,"mask",1,Integer.MAX_VALUE);
            }
        } else if (op.matches("view|join|leave|decline")) {
            expectRoom(input.length()==("view".equals(op)?3:4)+teamField
                    && input.get("code") instanceof String && input.getString("code").matches(SIX));
            if (!"view".equals(op)) number(input,"rev",0,"join".equals(op)?0:99999);
        } else expectRoom(op.matches("inbox|create|queue") && input.length()==2+teamField);
        JSONObject reply=send("POST","/v1/rooms",saved,input);
        if (!scope.equals(roomSession()) || !saved.equals(token())) throw new Failure("account_changed");
        if (!game.equals(reply.opt("game"))) throw new Failure("incompatible");
        JSONObject result=new JSONObject().put("game",game);
        if ("inbox".equals(op)) {
            JSONObject rank=reply.getJSONObject("rank"), clean=new JSONObject();
            for (String key:new String[]{"rating","position","wins","draws","losses"})
                clean.put(key,number(rank,key,0,100000000));
            result.put("rank",clean);
            for (String key : new String[]{"friends","incoming","outgoing","rooms"}) {
                JSONArray list=reply.getJSONArray(key), safe=new JSONArray();
                if (list.length()>100) throw new Failure("incompatible");
                for (int i=0; i<list.length(); i++) {
                    if ("rooms".equals(key)) {
                        safe.put(roomInfo(list.getJSONObject(i),game));
                    } else {
                        String name=list.getString(i);
                        if (!name.matches(NAME)) throw new Failure("incompatible");
                        safe.put(name);
                    }
                }
                result.put(key,safe);
            }
        } else if (op.matches("create|view|join|move|queue|leave|decline")) {
            result=roomInfo(reply,game);
            if (input.has("code") && !input.getString("code").equals(result.getString("code")))
                throw new Failure("incompatible");
            if ("move".equals(op) && result.getInt("rev")!=input.getInt("rev")+1)
                throw new Failure("incompatible");
            if (op.matches("view|move|leave") && result.getString("phase").matches("playing|finished|fighting")) {
                if (!reply.has("match")) throw new Failure("rooms_unsupported");
                result.put("match",matchView(result,reply.getJSONObject("match")));
            }
        } else if (!reply.getString("state").matches("friends|pending|rejected")) throw new Failure("incompatible");
        result.put("serverTime",reply.getLong("serverTime"));
        return new JSONObject().put("ok",true).put("room",result);
    }

    private JSONObject phoneInfo(JSONObject safe, JSONObject reply) throws Exception {
        if (!phoneBinding.isEmpty()) safe.put("phoneBinding",phoneBinding);
        if (reply != null && !reply.isNull("phone")) {
            JSONObject phone=reply.optJSONObject("phone");
            if (phone==null || !(phone.opt("tail") instanceof String) ||
                    !phone.getString("tail").matches("[0-9]{4}") || !(phone.opt("verified") instanceof Boolean))
                throw new Failure("incompatible");
            safe.put("phone",new JSONObject().put("tail",phone.getString("tail"))
                    .put("verified",phone.getBoolean("verified")));
        }
        return safe;
    }

    private String mobile(String input) throws Failure {
        if (input.length()>32) throw new Failure("invalid_phone");
        String value=input.replaceAll("[\\s()-]","");
        if (value.startsWith("0086")) value="+"+value.substring(2);
        if (value.matches("1[3-9][0-9]{9}")) value="+86"+value;
        if (!value.matches("\\+[1-9][0-9]{7,14}") ||
                (value.startsWith("+86")&&!value.matches("\\+861[3-9][0-9]{9}")))
            throw new Failure("invalid_phone");
        return value;
    }

    private JSONObject linkPhone(String saved, JSONObject input) throws Exception {
        if (saved==null) throw new Failure("session_expired");
        String action=input.optString("phoneAction","");
        boolean unbind="unbind".equals(action), sendCode="send".equals(action);
        if (!action.matches("send|bind|unbind") || !input.optString("forAccount","").matches(NAME))
            throw new Failure("invalid_phone");
        if (!unbind && (phoneBinding.isEmpty() || (sendCode && !"sms".equals(phoneBinding))))
            throw new Failure("phone_unsupported");
        boolean code="bind".equals(action) && "sms".equals(phoneBinding);
        String field=code?"code":"password";
        if (input.length()!=(unbind?3:4) || !(input.opt(field) instanceof String))
            throw new Failure("invalid_phone");
        String proof=input.getString(field);
        if (code && !proof.matches(SIX)) throw new Failure("invalid_sms_code");
        if (!code && (proof.isEmpty() || proof.codePointCount(0,proof.length())>128))
            throw new Failure("wrong_password");
        JSONObject data=new JSONObject().put("phoneAction",action).put("forAccount",input.getString("forAccount"))
                .put(field,proof);
        if (!unbind) data.put("number",mobile(input.getString("number")));
        JSONObject reply=send("POST","/v1/session",saved,data);
        JSONObject safe=new JSONObject().put("ok",true);
        if (sendCode) {
            if (!Boolean.TRUE.equals(reply.opt("sent"))) throw new Failure("incompatible");
            return safe.put("sent",true);
        }
        if (!Boolean.TRUE.equals(reply.opt("changed")) || !reply.has("phone") || unbind!=reply.isNull("phone"))
            throw new Failure("incompatible");
        phoneInfo(safe,reply);
        if (!unbind && (!data.getString("number").endsWith(safe.getJSONObject("phone").getString("tail"))
                || safe.getJSONObject("phone").getBoolean("verified")!=code))
            throw new Failure("incompatible");
        return safe;
    }

    private JSONObject identity(JSONObject reply, String requested) throws Exception {
        String name = reply.getString("account"), nick = reply.getString("nickname");
        long until = reply.getLong("expiresAt");
        if (!name.matches(NAME) || (requested != null && !name.equals(requested)) ||
                nick.isEmpty() || nick.codePointCount(0,nick.length()) > 24 || until <= 0)
            throw new Failure("incompatible");
        return phoneInfo(new JSONObject().put("ok",true).put("account",name).put("nickname",nick)
                .put("expiresAt",until).put("openRegistration",openRegistration),reply);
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

    // Only the explicit pool picker can request a catalogue. A provider list
    // describes candidate IDs, not quota. Revalidate on a non-default send:
    // no cached credentials, new host, redirects, or alternate-API fallback.
    private JSONArray poolModels(String saved, Direct route) throws Exception {
        Request req=new Request.Builder().url(route.base+"/models")
                .header("Authorization","Bearer "+route.key).header("Cache-Control","no-store").get().build();
        try (Response response=reads.newCall(req).execute()) {
            if (!response.isSuccessful()) throw new Failure(providerError(response,false));
            if (response.body()==null) throw new Failure("provider_failed");
            byte[] raw=response.peekBody(524289).bytes();
            if (raw.length>524288) throw new Failure("provider_failed");
            JSONArray rows=new JSONObject(new String(raw,StandardCharsets.UTF_8)).getJSONArray("data");
            java.util.Set<String> ids=new java.util.LinkedHashSet<>();
            for (int i=0;i<rows.length() && ids.size()<256;i++) {
                Object row=rows.opt(i);
                Object id=row instanceof JSONObject?((JSONObject)row).opt("id"):row;
                if (id instanceof String && ((String)id).matches("[A-Za-z0-9][A-Za-z0-9_./:+@-]{0,127}")
                        && !((String)id).matches("(?i)(sk-|ak-|bearer).*") && !((String)id).contains("..")
                        && !((String)id).contains("://") && !containsSecret(id,route.key,saved)) ids.add((String)id);
            }
            if (ids.isEmpty()) throw new Failure("unsupported_feature");
            if (closed || !saved.equals(token()) || System.nanoTime()-route.deadline>=0)
                throw new Failure("assignment_expired");
            return new JSONArray(ids);
        }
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
        if (route==null || !route.binding.equals(input.opt("binding"))) throw new Failure("assignment_expired");
        String requested=input.getString("model");
        if (!route.model.equals(requested)) {
            if (!pool) throw new Failure("assignment_expired");
            JSONArray models=poolModels(saved,route);
            boolean found=false;
            for (int i=0;i<models.length();i++) if (requested.equals(models.getString(i))) found=true;
            if (!found) throw new Failure("provider_denied");
        }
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
        // Ordinary assigned chat accepts only user/assistant input. Add trusted host
        // context after validation, without changing news or phone transcripts.
        JSONArray messages=list;
        if (!phone && !news) {
            messages=new JSONArray().put(new JSONObject().put("role","system").put("content",
                "你是安卓应用「灵搭」AI 工作里的助手。宿主应用与模型提供方可能不同。本轮仅文字对话，不能直接读屏或操作设备。"));
            for (int i=0;i<list.length();i++) messages.put(list.get(i));
        }
        JSONObject body=new JSONObject().put("model",requested).put("messages",messages).put("stream",false);
        AssignedPhone tools=phone?new AssignedPhone(input.getJSONArray("tools")):null;
        if (phone) tools.prepare(body,list);
        if (news) body.put("max_tokens",4096);
        Request req=new Request.Builder().url(route.base+"/chat/completions")
            .header("Authorization","Bearer "+route.key).header("Cache-Control","no-store")
            .header("Idempotency-Key",input.getString("requestId"))
            .post(jsonOnce(body)).build();
        okhttp3.Call call=models.newCall(req);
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
        } catch (IOException e) {
            if (cancelled || direct!=route) throw new Failure("cancelled");
            if (e instanceof SSLException) throw new Failure("certificate");
            throw new Failure(e instanceof java.io.InterruptedIOException
                    ? "provider_timeout" : "provider_connection");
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
            phoneInfo(ok.put("openRegistration", openRegistration),null);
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
        if ("phoneLink".equals(op)) return linkPhone(saved,new JSONObject(raw));
        if ("rooms".equals(op)) return rooms(saved,new JSONObject(raw));
        if ("poolApply".equals(op)) return applyPool(saved,new JSONObject(raw));
        if ("poolModels".equals(op)) {
            JSONObject input=new JSONObject(raw);
            String scope=poolScope(saved,input);
            if (input.length()!=2) throw new Failure("incompatible");
            JSONArray ids=poolModels(saved,poolGrant(saved,input.getString("binding")));
            if (!scope.equals(roomSession())) throw new Failure("account_changed");
            return ok.put("models",ids);
        }
        if ("poolUrl".equals(op) || "poolCopy".equals(op))
            return poolValue(saved,new JSONObject(raw),"poolCopy".equals(op));
        if ("status".equals(op)) {
            phoneInfo(ok.put("openRegistration", openRegistration),null);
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
        boolean byPhone = !reg && !name.matches(NAME) && !phoneBinding.isEmpty() &&
                (name.startsWith("+") || name.matches("[0-9].*"));
        if (data.length() != (reg ? 5 : 2) || (!name.matches(NAME) && !byPhone) ||
                !(data.opt("password") instanceof String)) throw new Failure("invalid_account");
        if (byPhone) data.put("account",mobile(name));
        if (reg && (!TERMS.equals(data.opt("termsVersion")) || !(data.opt("nickname") instanceof String)
                || !(data.opt("invite") instanceof String))) throw new Failure("invalid_registration");
        if (reg && !openRegistration && data.getString("invite").isEmpty()) throw new Failure("invalid_invite");
        if (!session.canWrite()) throw new Failure("unlock_required");
        JSONObject reply = send("POST",reg ? "/v1/register" : "/v1/session",null,data);
        JSONObject verified = identity(reply,byPhone?null:name);
        if (byPhone && (!verified.has("phone") ||
                !data.getString("account").endsWith(verified.getJSONObject("phone").getString("tail"))))
            throw new Failure("incompatible");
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
