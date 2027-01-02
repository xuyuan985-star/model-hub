package app.modelhub;

import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import app.modelhub.LingdaRuntime.WorkError;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

/** Port of DSH Go's connection, HTTP carrier, plugins and sessions APIs.
 * Pairings live only in this Activity. Never expose their credentials to chat or storage. */
final class WorkHost {
    final RemoteLink link;
    WorkHost(RemoteLink link){this.link=link;}
    private volatile Peer pc, local;
    private volatile Process server;
    private final Map<String,String> sessions=new HashMap<>();
    private final Map<String,String> requests=new HashMap<>();
    private volatile String pairingId="";
    String connection(){return pairingId;}
    private volatile boolean closed;
    String remote(){Peer p=pc;return p==null||p.relay!=null&&!link.connected()?"":p.origin;}
    JSONObject relay(JSONObject data)throws Exception{
        String action=data.getString("action");
        if(pc!=null&&pc.relay==null&&!"status".equals(action))throw new WorkError("请先断开 DSH Web 主机");
        JSONObject view=link.action(action,data);
        // Cancelling a temporary ticket is never permission to retire a saved
        // connection or to clear the per-chat task associations.
        if("cancel".equals(action))return view;
        if("disconnect".equals(action)||"forget".equals(action)){
            pc=null;pairingId="";sessions.clear();requests.clear();
        }else if(link.connected()&&(pc==null||!pairingId.equals(link.binding()))){
            sessions.clear();requests.clear();
            JSONObject history=link.jobs();
            String id=link.binding();
            if(id.equals(history.optString("binding"))){
                JSONObject map=history.getJSONObject("map");
                for(Iterator<String> it=map.keys();it.hasNext();){
                    String thread=it.next();
                    JSONObject item=map.getJSONObject(thread);
                    sessions.put(thread,item.getString("session"));
                    requests.put(thread,item.getString("job"));
                }
            }
            pairingId=id;
            pc=new Peer(link,id);
        }
        return view;
    }
    boolean active(){return local!=null;}
    // Activity recreation can overlap the old Activity's asynchronous close(). The two
    // hosts share a workspace and pid file, so only one may start/retire a web engine.
    private static final Object ENGINE_LOCK=new Object();
    private static WorkHost engineOwner;
    private EngineChildren children;
    void close(){
        closed=true;
        link.close();
        pc=null;
        if(server!=null)new Thread(this::stop,"PluginsStop").start();
    }
    // DshProcess.kt: identify only this launch's parent + guest before every signal.
    private static String readFile(File file)throws Exception{
        try(InputStream in=new FileInputStream(file)){return LingdaRuntime.read(in,32768).trim();}
    }
    static final class Owned {
        final int pid,parent;
        final String started;
        Owned(int id,String raw)throws IOException{
            pid=id;
            int end=raw.lastIndexOf(") ");
            if(id<=1||end<0||!raw.startsWith(id+" ("))throw new IOException();
            String[] fields=raw.substring(end+2).split(" +");
            if(fields.length<20||"Z".equals(fields[0])||"X".equals(fields[0])
                    ||!fields[1].matches("[0-9]+")||!fields[19].matches("[0-9]+"))throw new IOException();
            parent=Integer.parseInt(fields[1]);started=fields[19];
        }
        boolean same(Owned now){
            return now!=null&&pid==now.pid&&started.equals(now.started);
        }
    }
    static class Processes {
        Owned current(int pid){
            try{
                if(pid>1&&android.system.Os.stat("/proc/"+pid).st_uid==android.os.Process.myUid())
                    return new Owned(pid,readFile(new File("/proc/"+pid+"/stat")));
            }catch(Exception ignored){}
            return null;
        }
        String command(int pid){
            try{return readFile(new File("/proc/"+pid+"/cmdline"));}catch(Exception ignored){return "";}
        }
        String[] pids(){return new File("/proc").list();}
        void signal(int pid,int signal)throws Exception{android.system.Os.kill(pid,signal);}
    }
    static final class EngineChildren {
        final Processes table;
        final File record;
        final int appPid,port;
        Owned parent,guest;
        EngineChildren(Processes table,File record,int appPid,int port){
            this.table=table;this.record=record;this.appPid=appPid;this.port=port;
        }
        boolean launcher(Owned proc){
            if(proc==null||proc.parent!=appPid)return false;
            String[] args=table.command(proc.pid).split("\0");
            if(args.length<2||!"libproot.so".equals(new File(args[0]).getName()))return false;
            String root="--rootfs="+record.getParentFile().getParent();
            // Distinguish the web engine from PRoot sessions running Remote or Linux tools.
            return Arrays.asList(args).contains(root)&&args[args.length-1].contains(
                    "exec /usr/local/bin/dsh web ")&&args[args.length-1].contains(" --port "+port+" ");
        }
        void capture(int pid,boolean fallback){
            if(guest!=null)return; // Never retarget a later process reusing the pid file.
            Owned child=table.current(pid);
            if(child!=null){
                Owned candidate=table.current(child.parent);
                if((parent==null?launcher(candidate):parent.same(candidate))
                        &&table.command(pid).contains("dsh")&&child.same(table.current(pid))){
                    parent=candidate;
                    guest=child;
                    return;
                }
            }
            // Startup may fail before the shell writes its pid. A verified PRoot
            // can still reap the entire guest with SIGQUIT even without that file.
            if(!fallback||parent!=null)return;
            String[] names=table.pids();
            if(names!=null)for(String name:names){
                if(!name.matches("[0-9]{1,9}"))continue;
                Owned candidate=table.current(Integer.parseInt(name));
                if(launcher(candidate)){parent=candidate;break;}
            }
        }
        void capture(boolean fallback){
            int pid=-1;
            try{
                if(android.system.OsConstants.S_ISREG(android.system.Os.lstat(record.getPath()).st_mode))
                    pid=Integer.parseInt(readFile(record));
            }catch(Exception ignored){}
            capture(pid,fallback);
        }
        boolean signal(Owned proc,int value){
            try{
                if(proc!=null&&proc.same(table.current(proc.pid))){
                    table.signal(proc.pid,value);
                    return true;
                }
            }catch(Exception ignored){}
            return false;
        }
    }
    void stop(){synchronized(ENGINE_LOCK){stopLocked();}}
    private void stopLocked(){
        Process p=server;
        if(p==null)return;
        EngineChildren owned=children;
        if(p.isAlive()){
            owned.capture(true);
            if(owned.signal(owned.guest,android.system.OsConstants.SIGTERM))waitExit(p,5000L);
            if(p.isAlive()&&owned.signal(owned.parent,android.system.OsConstants.SIGQUIT))waitExit(p,2000L);
        }
        // A launcher exit alone doesn't prove node has exited. Check the cached
        // identity again even if init has already adopted that same guest.
        owned.signal(owned.guest,android.system.OsConstants.SIGKILL);
        if(p.isAlive()){p.destroyForcibly();waitExit(p,1000L);}
        local=null;server=null;children=null;
        if(engineOwner==this)engineOwner=null;
    }
    private static void waitExit(Process proc,long ms){
        long until=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(ms);
        boolean interrupted=false;
        while(proc.isAlive()&&System.nanoTime()<until){
            try{if(proc.waitFor(100,TimeUnit.MILLISECONDS))break;}
            catch(InterruptedException e){interrupted=true;}
        }
        if(interrupted)Thread.currentThread().interrupt();
    }
    Object start(LingdaRuntime runtime)throws Exception{
        if(active())return handle("plugins",new JSONObject(),null);
        ensureLocalPeer(runtime);
        return handle("plugins",new JSONObject(),null);
    }
    Peer localPeer(){return local;}
    // A direct RPC can start the engine before the event socket connects.
    // Never take ENGINE_LOCK in a status poll while launch() is pairing.
    String localEnginePhase(){
        Process p=server;
        if(p==null||!p.isAlive())return "idle";
        return local!=null?"ready":"starting";
    }
    String localOrigin(){Peer p=local;return p==null?"":p.originUrl();}
    private static final int TAIL_LINES=6,TAIL_CHARS=600;
    /** Never let pairing credentials or other secrets reach a diagnostic message. */
    private static boolean sensitiveLine(String line){
        String low=line.toLowerCase(Locale.ROOT);
        return low.contains("token")||low.contains("authorization")||low.contains("bearer")||low.contains("secret")
            ||low.contains("apikey")||low.contains("api_key")||low.contains("password");
    }
    private static void appendTail(ArrayDeque<String> tail,String line){
        if(line==null)return;
        String s=line.replaceAll("[\\x00-\\x08\\x0b-\\x1f\\x7f]","").trim();
        if(s.isEmpty()||sensitiveLine(s))return;
        if(s.length()>200)s=s.substring(0,200)+"…";
        synchronized(tail){
            tail.addLast(s);
            while(tail.size()>TAIL_LINES)tail.removeFirst();
        }
    }
    private static String tailSummary(ArrayDeque<String> tail){
        StringBuilder sb=new StringBuilder();
        synchronized(tail){
            for(String line:tail){
                if(sb.length()+line.length()+1>TAIL_CHARS)break;
                if(sb.length()>0)sb.append(" | ");
                sb.append(line);
            }
        }
        return sb.toString();
    }
    Peer ensureLocalPeer(LingdaRuntime runtime)throws Exception{
        synchronized(ENGINE_LOCK){
            if(closed)throw new IOException("本机插件服务已关闭");
            if(local!=null&&server!=null&&server.isAlive())return local;
            if(engineOwner!=null){
                if(engineOwner!=this&&!engineOwner.closed)throw new WorkError("本机 DSH 正在另一个窗口运行");
                engineOwner.stopLocked();
            }
            return launch(runtime);
        }
    }
    private Peer launch(LingdaRuntime runtime)throws Exception{
        if(android.os.Build.VERSION.SDK_INT<26)throw new WorkError("需要 Android 8 或更高版本");
        // First run or missing rootfs: unpack the bundled Linux runtime automatically; concurrent callers share one attempt.
        runtime.ensureInstalled();
        int port;
        try(ServerSocket s=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))){port=s.getLocalPort();}
        final Process proc;
        runtime.markEngineStarting();
        try {
            if(closed)throw new IOException("本机插件服务已关闭");
            File pidFile=runtime.guestRecord();
            if(!pidFile.delete()&&pidFile.exists())throw new IOException("无法清理旧的引擎运行记录");
            children=new EngineChildren(new Processes(),pidFile,android.os.Process.myPid(),port);
            server=proc=runtime.spawn(port);
            engineOwner=this;
            String base="http://127.0.0.1:"+port;
            String prefix="dsh web: "+base+"/?token=";
            ArrayBlockingQueue<String> launched=new ArrayBlockingQueue<>(1);
            final ArrayDeque<String> tail=new ArrayDeque<>();
            Thread reader=new Thread(()->{
                try(BufferedReader r=new BufferedReader(new InputStreamReader(proc.getInputStream(),UTF_8))){
                    for(String line;(line=r.readLine())!=null;){
                        if(line.startsWith(prefix)){launched.offer(line.substring(prefix.length()).trim());continue;}
                        appendTail(tail,line);
                    }
                }catch(Exception ignored){}
                launched.offer("");
                synchronized(ENGINE_LOCK){if(server==proc)stopLocked();}
            },"WorkPlugins");
            reader.setDaemon(true);
            reader.start();
            try {
                String pairing=launched.poll(90,TimeUnit.SECONDS);
                if(pairing==null||pairing.isEmpty()){
                    if(pairing!=null)try{proc.waitFor(800,TimeUnit.MILLISECONDS);}catch(InterruptedException ie){Thread.currentThread().interrupt();}
                    int exit=-1;
                    try{exit=proc.exitValue();}catch(IllegalThreadStateException running){exit=-1;}
                    String detail=tailSummary(tail);
                    StringBuilder msg=new StringBuilder("插件服务没有成功启动");
                    if(exit>=0)msg.append("（进程退出码 ").append(exit).append("）");
                    else msg.append(pairing==null?"（等待超时）":"（进程未输出配对信息）");
                    if(!detail.isEmpty())msg.append("：").append(detail);
                    throw new WorkError(msg.toString());
                }
                children.capture(false);
                Peer peer=new Peer(base,pairing);
                if(server!=proc||closed)throw new IOException("本机插件服务已关闭");
                local=peer;
                return peer;
            }catch(Exception e){
                stopLocked();
                throw e;
            }
        } finally {
            runtime.markEngineIdle();
        }
    }
    Object handle(String op,JSONObject data,MainActivity app)throws Exception{
        if(op.equals("pair")){
            if(link.paired()&&link.auto())throw new WorkError("请先断开 Remote 连接");
            URI u=new URI(data.getString("url").trim());
            String q=u.getRawQuery();
            if(!"https".equals(u.getScheme())||u.getHost()==null||u.getRawUserInfo()!=null||
               u.getRawFragment()!=null||!u.getRawPath().matches("/?")||q==null||!q.startsWith("token="))
                throw new WorkError("请填写本人电脑提供的 HTTPS 配对链接");
            Peer peer=new Peer("https://"+u.getRawAuthority(),q.substring(6));
            Object list=list(peer);
            sessions.clear();requests.clear();pairingId=UUID.randomUUID().toString();pc=peer;return list;
        }
        if(op.equals("disconnect")){if(pc!=null&&pc.relay!=null)link.action("disconnect",new JSONObject());pc=null;sessions.clear();requests.clear();pairingId="";return "已断开";}
        if(op.equals("pluginConfigList") || op.equals("pluginConfigGet") || op.equals("pluginConfigSet")){
            Peer channel=local;
            if(channel==null)throw new WorkError("请先启动本机插件服务");
            PluginSettings settings=new PluginSettings(channel::bridge);
            if(op.equals("pluginConfigList"))return settings.entries();
            if(channel.bundles.blocked(data.optString("name")))throw new WorkError("请先重启本机 DSH");
            return settings.edit(data,op.equals("pluginConfigSet"));
        }
        if(op.equals("pluginActions")||op.equals("plugin_run")||op.equals("plugin_invoke")){
            Peer channel=local;
            if(channel==null)throw new WorkError("请先启动本机插件服务");
            JSONArray actions=channel.actions();
            if(op.equals("pluginActions"))return actions;
            String key=data.getString("key");
            for(int i=0;i<actions.length();i++){
                JSONObject action=actions.getJSONObject(i);
                if(key.equals(action.getString("key"))){
                    if(!action.optString("rev").equals(data.getString("rev")))throw new WorkError("插件版本已变化，请重新选择");
                    if(op.equals("plugin_invoke"))return channel.invokeResult(action,data);
                    return channel.invoke(action,data);
                }
            }
            throw new WorkError("此操作不再可用，请刷新插件");
        }
        if(op.equals("plugins")||op.equals("install")||op.equals("enable")||op.equals("remove")){
            Peer p=local;
            if(p==null)throw new WorkError("请先启动本机插件服务");
            JSONArray market=null;
            if(op.equals("install")){
                try(InputStream in=app.getAssets().open("web/seed/work-market.json")){
                    market=new JSONArray(LingdaRuntime.read(in,1024*1024));
                }
            }
            JSONArray output=p.bundles.run(op,data,market);
            if("remove".equals(op)&&app!=null&&p.bundles.needsRestart(data.optString("name")))
                app.runOnUiThread(()->android.widget.Toast.makeText(app,AppLanguage.text(
                        "插件已卸载，请在当前任务结束后重启本机 DSH 生效",
                        "Plugin removed. Restart local DSH after this task to apply it."),android.widget.Toast.LENGTH_LONG).show());
            return output;
        }
        Peer p=pc;
        if(p==null||!p.origin.equals(data.optString("host"))||!pairingId.equals(data.optString("pairing")))throw new WorkError("电脑连接已改变，请重新确认");
        if(op.equals("pcList"))return list(p);
        String thread=data.getString("thread");
        if(thread.isEmpty()||thread.length()>128)throw new WorkError("无法关联当前对话");
        String sid=sessions.get(thread);
        String previous=requests.get(thread);
        if(op.equals("pc_status")||op.equals("pc_stop")||op.equals("pcStop")){
            if(sid==null||previous==null)throw new WorkError("当前对话还没有发送过电脑任务");
            if(data.has("job")&&!previous.equals(data.optString("job")))throw new WorkError("当前对话的电脑任务已切换");
            if(op.equals("pc_status"))return status(p,sid,previous).put("job",previous);
            if(status(p,sid,previous).optBoolean("done"))return "电脑任务已经结束";
            p.rpc("session/cancel",new JSONObject().put("request",new JSONObject().put("sessionId",sid)));
            return "已向电脑发送停止请求";
        }
        if(op.equals("pc_send")){
            String prompt=data.getString("text").trim();
            if(prompt.isEmpty()||prompt.length()>4096)throw new WorkError("请输入 1 至 4096 字的任务");
            // 新任务会替换本会话唯一可查询的任务编号。把两次轮询之间结束的结果一并交回。
            JSONObject completed=previous==null?null:status(p,sid,previous).put("job",previous);
            if(completed!=null && !completed.optBoolean("done"))throw new WorkError("电脑仍有任务，请先查询进度或停止");
            if(sid==null){
                JSONObject opened=(JSONObject)p.rpc("session/create",new JSONObject().put("request",new JSONObject()));
                sid=opened.getString("sessionId");
                sessions.put(thread,sid);
            }
            JSONObject request=new JSONObject().put("sessionId",sid).put("mode","queue")
                .put("requestId",UUID.randomUUID().toString()).put("content",new JSONArray().put(new JSONObject().put("type","text").put("text",prompt)));
            p.rpc("session/prompt",new JSONObject().put("request",request));
            String job=request.getString("requestId");
            requests.put(thread,job);
            if(p.relay!=null)link.record(thread,sid,job);
            return new JSONObject().put("job",job).put("previous",completed);
        }
        throw new WorkError("当前对话没有关联的电脑任务");
    }
    private JSONObject status(Peer p,String sid,String job)throws Exception{
        JSONObject address=new JSONObject().put("kind","session").put("sessionId",sid);
        JSONObject request=new JSONObject().put("address",address).put("maxMessages",80);
        JSONObject page=(JSONObject)p.rpc("session/page",new JSONObject().put("request",request));
        return ComputerReply.from(page,job);
    }
    private JSONArray list(Peer p)throws Exception{
        JSONObject all=(JSONObject)p.rpc("session/list",new JSONObject().put("_request",new JSONObject()));
        JSONArray list=all.getJSONArray("items"),out=new JSONArray();
        for(int i=0;i<list.length();i++){
            JSONObject item=list.getJSONObject(i);
            String id=item.optString("sessionId");
            if(item.has("parentSessionId")&&!item.isNull("parentSessionId"))continue;
            String shortId=id.substring(0,Math.min(8,id.length()));
            String title="";
            JSONObject proj=item.optJSONObject("projections");
            JSONObject values=proj!=null?proj.optJSONObject("values"):null;
            if(values!=null){Object t=values.opt("title");if(t instanceof String)title=(String)t;}
            if(title.isEmpty())title=shortId;
            Object cwdRaw=item.opt("cwd");
            String cwd=cwdRaw instanceof String?(String)cwdRaw:"";
            out.put(new JSONObject().put("id",shortId).put("running",item.optBoolean("running"))
                .put("fullId",id).put("title",title).put("updatedAt",item.optLong("updatedAt",0L)).put("cwd",cwd));
        }
        return out;
    }
    static final class Peer {
        private final PluginBundles bundles=new PluginBundles(this::rpc);
        private final String origin;
        private final RemoteLink relay;
        private final String binding;
        private final String token;
        Peer(RemoteLink link,String id){origin=link.label();binding=id;relay=link;token="";}
        private final CookieManager jar=new CookieManager(null,CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        Peer(String base,String token)throws Exception{
            origin=base;relay=null;binding="";this.token=token;
            if(!token.matches("[A-Za-z0-9_-]{12,256}"))throw new WorkError("配对链接格式不正确");
            HttpURLConnection c=open("/?token="+token);
            try{
                int code=c.getResponseCode();
                if(code!=302&&code!=303)throw new WorkError("配对失败，请使用电脑本次启动的链接");
                jar.put(new URI(base+"/"),c.getHeaderFields());
                if(jar.getCookieStore().getCookies().isEmpty())throw new WorkError("主机未确认配对");
            }finally{c.disconnect();}
        }
        HttpURLConnection open(String path)throws Exception{
            HttpURLConnection c=(HttpURLConnection)new URL(origin+path).openConnection(Proxy.NO_PROXY);
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setConnectTimeout(10000);c.setReadTimeout(25000);
            return c;
        }
        HttpURLConnection openCompanion(String path)throws Exception{
            if(relay!=null||!origin.startsWith("http://127.0.0.1:"))throw new WorkError("仅支持本机 DSH");
            String route="/dsh-go/v1/companion/"+path;
            List<String> cookies=jar.get(new URI(origin+route),Collections.<String,List<String>>emptyMap()).get("Cookie");
            if(cookies==null||cookies.isEmpty())throw new WorkError("本机 DSH 未授权");
            HttpURLConnection c=open(route);
            for(String cookie:cookies)if(cookie!=null)c.addRequestProperty("Cookie",cookie);
            return c;
        }
        private JSONObject bridge(String path,JSONObject body)throws Exception{
            HttpURLConnection c=open("/dsh-go/v1/"+path);
            try{
                List<String> cookies=jar.get(new URI(origin+"/dsh-go/v1/"),Collections.<String,List<String>>emptyMap()).get("Cookie");
                if(cookies!=null)for(String cookie:cookies)c.addRequestProperty("Cookie",cookie);
                if(body!=null){
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type","application/json");
                    byte[] bytes=body.toString().getBytes(UTF_8);
                    c.setFixedLengthStreamingMode(bytes.length);
                    try(OutputStream out=c.getOutputStream()){out.write(bytes);}
                }
                int code=c.getResponseCode();
                if(code!=200){
                    if(path.startsWith("plugin-config"))throw new WorkError(code==409?"插件配置已变化或被覆盖，请重新读取":
                            code==422?"插件拒绝了这项配置":"配置接口不可用（HTTP "+code+"）");
                    String detail=null;
                    try(InputStream err=c.getErrorStream()){
                        if(err!=null){String text=LingdaRuntime.read(err,65536);try{JSONObject j=new JSONObject(text);detail=extractErrorMessage(j);if(detail==null){Object e=j.opt("error");if(e instanceof String)detail=(String)e;}}catch(Exception ignored){}}
                    }catch(Exception ignored){}
                    if(detail!=null&&!detail.isEmpty())throw new WorkError("插件调用失败："+detail+"（HTTP "+code+"）");
                    throw new WorkError("插件未提供可用操作 · HTTP "+code);
                }
                try(InputStream in=c.getInputStream()){return new JSONObject(LingdaRuntime.read(in,2*1024*1024));}
            }finally{c.disconnect();}
        }
        JSONObject panels(String sid,JSONObject args,boolean act)throws Exception{
            if(relay!=null||!origin.startsWith("http://127.0.0.1:"))throw new WorkError("插件面板需要本机 DSH");
            return new DshPanels(this::bridge).run(sid,args,act,bundles.run("plugins",new JSONObject(),null));
        }
        JSONArray actions()throws Exception{
            // The toolbox carries user-approved text only. A Lingda thread ID is not a
            // DSH session ID. Do not advertise or invoke session-scoped actions here.
            String[] surfaces={"composer.actions","composer.tools","message.actions"};
            JSONObject catalog=bridge("contributions?v=1&app=2.3.3&locale=zh-CN&surfaces=composer.actions,composer.tools,message.actions&components=",null);
            if(catalog.optInt("v")!=1 || catalog.has("error"))
                throw new WorkError("插件能力协议不兼容，请核对 DSH Go 版本");
            JSONArray plugins=catalog.getJSONArray("plugins"),result=new JSONArray();
            for(int i=0;i<plugins.length();i++){
                JSONObject plugin=plugins.getJSONObject(i),items=plugin.optJSONObject("contributes");
                if(items==null||plugin.optString("version").isEmpty()||!"ok".equals(plugin.optString("state"))||bundles.blocked(plugin.optString("pkg")))continue;
                for(String surface:surfaces){
                    JSONArray choices=items.optJSONArray(surface);
                    for(int j=0;choices!=null && j<choices.length() && result.length()<80;j++){
                        JSONObject a=choices.getJSONObject(j);
                        JSONArray needs=a.optJSONArray("requires");
                        if(!a.optBoolean("ready")||a.has("panel")&&!a.isNull("panel")||(needs!=null&&needs.length()>0))continue;
                        // A host-only panel is not an executable text tool.
                        JSONArray effects=a.optJSONArray("effect");
                        if(effects!=null && effects.length()>0 && effectText(effects).isEmpty())continue;
                        String pkg=plugin.getString("pkg"),id=a.getString("id");
                        // This dynamic handler only opens a native panel. Read its DSH
                        // commands through the verified team-session route instead.
                        if("dsh-agent-team-playbook".equals(pkg) && "open-playbook".equals(id))continue;
                        String field="message.actions".equals(surface)?"message":"draft";
                        JSONArray wants=plugin.optJSONArray("wants");
                        boolean accepts=false;
                        for(int k=0;wants!=null&&k<wants.length();k++)if(field.equals(wants.opt(k)))accepts=true;
                        result.put(new JSONObject().put("key",pkg+":"+surface+":"+id)
                            .put("pkg",pkg).put("surface",surface).put("id",id)
                            .put("label",a.optString("label",id)).put("rev",plugin.optString("version"))
                            .put("acceptsText",accepts && (effects==null||effects.length()==0))
                            .put("staticEffects",a.optJSONArray("effect")));
                    }
                }
            }
            return result;
        }
        String invoke(JSONObject action,JSONObject data)throws Exception{
            JSONObject res=invokeResult(action,data);
            if(res.getJSONArray("effects").length()==0 || effectText(res.getJSONArray("effects")).isEmpty())
                throw new WorkError("未收到可展示的插件结果，请在插件工坊核对");
            return res.getString("text");
        }
        JSONObject invokeResult(JSONObject action,JSONObject data)throws Exception{
            JSONArray staticEffects=action.optJSONArray("staticEffects");
            if(staticEffects!=null&&staticEffects.length()>0)return invokeResultJson(action,staticEffects,staticEffects,true);
            JSONObject req=buildInvokeRequest(action,data);
            JSONArray effects=null;
            BridgeStream stream=new BridgeStream(origin,bridgeCookie());
            try{
                stream.open(10000L);
                req.put("stream",stream.connId());
                JSONObject res=bridge("invoke",req);
                if(res.optInt("v")!=1)throw new WorkError("插件回执协议不兼容");
                if(!res.has("pending") && res.optJSONArray("effects")==null && !res.has("error") && !res.optBoolean("isError"))
                    throw new WorkError("插件没有返回有效回执");
                JSONObject pending=res.optJSONObject("pending");
                if(pending!=null&&!pending.optString("id").isEmpty()){
                    String pid=pending.getString("id");
                    long tmo=pending.optLong("timeoutMs",30000L);
                    long waitMs=Math.max(5000L,Math.min(90000L,tmo+5000L));
                    try{effects=pendingFrameEffects(stream.await(pid,waitMs));}
                    catch(Exception e){stream.sendCancel(pid);throw e;}
                }else{
                    checkErrorResult(res);
                    effects=res.optJSONArray("effects");
                }
            }finally{stream.close();}
            return invokeResultJson(action,effects,staticEffects,false);
        }
        static JSONObject buildInvokeRequest(JSONObject action,JSONObject data)throws Exception{
            if(action==null||data==null)throw new WorkError("缺少插件运行参数");
            String pkg=action.optString("pkg"),id=action.optString("id"),surface=action.optString("surface");
            if(pkg.isEmpty()||id.isEmpty()||surface.isEmpty())throw new WorkError("插件操作信息不完整");
            String content=data.optString("text");
            if(content.length()>4096)throw new WorkError("输入最多 4096 字");
            JSONObject ctx=new JSONObject();
            if(!surface.matches("composer[.](actions|tools)|message[.]actions"))throw new WorkError("此操作需要真实的 DSH 会话上下文");
            if(action.optBoolean("acceptsText"))ctx.put(surface.equals("message.actions")?"message":"draft",content);
            JSONObject req=new JSONObject().put("v",1).put("locale","zh-CN").put("context",ctx)
                .put("scope",new JSONObject()).put("surface",surface).put("pkg",pkg).put("id",id);
            return req;
        }
        static String effectText(JSONArray effects){
            StringBuilder out=new StringBuilder();
            for(int i=0;effects!=null&&i<effects.length();i++){
                JSONObject effect=effects.optJSONObject(i);
                if(effect==null)continue;
                String type=effect.optString("type");
                JSONObject body=effect;
                if(type.isEmpty()&&effect.length()==1){
                    String k=effect.keys().next();
                    type=k;
                    if(effect.opt(k) instanceof JSONObject)body=(JSONObject)effect.opt(k);
                }
                if(type.matches("toast|insert|copy")){
                    appendText(out,body.optString("text",body.optString(type)));
                }else if(type.matches("modal|alert|confirm|sheet")){
                    appendText(out,body.optString("title"));
                    String v=body.optString("text");
                    if(v.isEmpty())v=body.optString("body");
                    if(v.isEmpty())v=body.optString("message");
                    appendText(out,v);
                }else if(type.equals("patch")){
                    JSONObject d=body.optJSONObject("data");
                    if(d!=null)for(String k:new String[]{"text","message","title","body"}){
                        Object v=d.opt(k);
                        if(v instanceof String)appendText(out,(String)v);
                    }
                }
            }
            return out.toString();
        }
        private static void appendText(StringBuilder out,String value){
            if(value==null||value.isEmpty())return;
            if(out.length()>0)out.append("\n");
            out.append(value);
        }
        static String displayText(JSONArray effects){
            String text=effectText(effects);
            return text.isEmpty()?"插件已响应，没有文字结果。跳转和其他附加动作未执行。":text.substring(0,Math.min(8000,text.length()));
        }
        static JSONArray pendingFrameEffects(JSONObject frame)throws WorkError{
            if(frame==null)throw new WorkError("插件异步结果为空");
            String t=frame.optString("t");
            if("void".equals(t)){
                String reason=frame.optString("reason");
                String base=reason.equals("timeout")?"插件异步结果超时":reason.equals("cancelled")?"插件异步执行已取消":"插件异步执行失败";
                String detail=extractErrorMessage(frame);
                Object err=frame.opt("error");
                if((detail==null||detail.isEmpty())&&err instanceof String)detail=(String)err;
                throw new WorkError(detail!=null&&!detail.isEmpty()?base+"："+detail:base);
            }
            if(!"done".equals(t))throw new WorkError("未知的插件异步消息："+t);
            checkErrorResult(frame);
            JSONArray effects=frame.optJSONArray("effects");
            return effects!=null?effects:new JSONArray();
        }
        static void checkErrorResult(JSONObject res)throws WorkError{
            if(res==null)return;
            Object err=res.opt("error");
            boolean bad=res.optBoolean("isError",false)||(err instanceof JSONObject)||(err instanceof String&&!((String)err).isEmpty());
            if(!bad)return;
            String msg=err instanceof String?(String)err:extractErrorMessage(res);
            if(msg==null||msg.isEmpty())msg=errorDetail(res);
            throw new WorkError(msg==null||msg.isEmpty()?"插件返回错误结果":msg);
        }
        private static String errorDetail(JSONObject res){
            JSONArray content=res.optJSONArray("content");
            for(int i=0;content!=null&&i<content.length();i++){
                JSONObject c=content.optJSONObject(i);
                if(c!=null&&c.opt("text") instanceof String&&!c.optString("text").isEmpty())return c.optString("text");
            }
            JSONArray issues=res.optJSONArray("issues");
            for(int i=0;issues!=null&&i<issues.length();i++){
                JSONObject it=issues.optJSONObject(i);
                if(it!=null&&!it.optString("message").isEmpty())return it.optString("message");
            }
            return null;
        }
        private static JSONObject invokeResultJson(JSONObject action,JSONArray effects,JSONArray staticEffects,boolean usedStatic)throws Exception{
            return new JSONObject()
                .put("key",action.optString("key"))
                .put("text",displayText(effects))
                .put("effects",effects!=null?effects:new JSONArray())
                .put("staticEffects",staticEffects!=null?staticEffects:new JSONArray())
                .put("usedStatic",usedStatic);
        }
        private String bridgeCookie(){
            try{
                List<String> list=jar.get(new URI(origin+"/dsh-go/v1/stream"),Collections.<String,List<String>>emptyMap()).get("Cookie");
                if(list==null||list.isEmpty())return "";
                StringBuilder sb=new StringBuilder();
                for(String c:list){if(c==null||c.isEmpty())continue;if(sb.length()>0)sb.append("; ");sb.append(c);}
                return sb.toString();
            }catch(Exception e){return "";}
        }
        String originUrl(){return origin;}
        String tokenUrl(){return token!=null&&!token.isEmpty()?origin+"/?token="+token:origin+"/";}
        String cookieHeader(){
            try{
                List<String> list=jar.get(new URI(origin+"/api/"),Collections.<String,List<String>>emptyMap()).get("Cookie");
                if(list==null||list.isEmpty())return "";
                StringBuilder sb=new StringBuilder();
                for(String c:list){if(c==null||c.isEmpty())continue;if(sb.length()>0)sb.append("; ");sb.append(c);}
                return sb.toString();
            }catch(Exception e){return "";}
        }
        List<String> cookies(){
            List<String> out=new ArrayList<>();
            for(HttpCookie c:jar.getCookieStore().getCookies()){
                if(c==null||c.getName()==null||c.hasExpired())continue;
                StringBuilder sb=new StringBuilder();
                sb.append(c.getName()).append("=").append(c.getValue()!=null?c.getValue():"");
                String p=c.getPath();
                sb.append("; Path=").append(p!=null&&!p.isEmpty()?p:"/");
                sb.append("; HttpOnly; SameSite=Strict");
                if(c.getSecure())sb.append("; Secure");
                out.add(sb.toString());
            }
            return out;
        }
        private boolean supportsSessionDeletion(){
            HttpURLConnection c=null;
            try{
                c=open("/dsh-go/v1/sessions/deletion");
                List<String> ck=jar.get(new URI(origin+"/dsh-go/v1/sessions/deletion"),Collections.<String,List<String>>emptyMap()).get("Cookie");
                if(ck!=null)for(String cookie:ck)if(cookie!=null)c.addRequestProperty("Cookie",cookie);
                if(c.getResponseCode()!=200)return false;
                String text;
                try(InputStream in=c.getInputStream()){text=LingdaRuntime.read(in,65536);}
                JSONObject j=new JSONObject(text);
                return j.optInt("version",-1)==1&&j.optBoolean("supported",false);
            }catch(Exception e){return false;}
            finally{if(c!=null)c.disconnect();}
        }
        Object safeDeleteSession(String sessionId)throws Exception{
            if(sessionId==null||sessionId.isEmpty()||sessionId.length()>256)throw new WorkError("sessionId 不合法");
            for(int i=0;i<sessionId.length();i++){char ch=sessionId.charAt(i);if(ch<0x20||ch==0x7f)throw new WorkError("sessionId 不合法");}
            if(relay!=null)throw new WorkError("仅支持删除本机会话");
            if(!supportsSessionDeletion())return archiveSession(sessionId);
            HttpURLConnection c=open("/dsh-go/v1/sessions/delete");
            try{
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type","application/json");
                List<String> ck=jar.get(new URI(origin+"/dsh-go/v1/sessions/delete"),Collections.<String,List<String>>emptyMap()).get("Cookie");
                if(ck!=null)for(String cookie:ck)if(cookie!=null)c.addRequestProperty("Cookie",cookie);
                byte[] bytes=new JSONObject().put("sessionId",sessionId).toString().getBytes(UTF_8);
                c.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream out=c.getOutputStream()){out.write(bytes);}
                int status=c.getResponseCode();
                if(status==200){
                    String text;
                    try(InputStream in=c.getInputStream()){text=LingdaRuntime.read(in,262144);}
                    JSONObject j;
                    try{j=new JSONObject(text);}catch(Exception e){throw new WorkError("删除会话失败：服务端响应格式异常");}
                    if(j.optBoolean("deleted",false)&&sessionId.equals(j.optString("sessionId","")))
                        return new JSONObject().put("ok",true).put("mode","delete");
                    throw new WorkError("删除会话未完成");
                }
                String code="",message="";
                try{
                    InputStream es=c.getErrorStream();
                    if(es!=null){
                        try(InputStream in=es){
                            try{
                                JSONObject j=new JSONObject(LingdaRuntime.read(in,65536));
                                JSONObject error=j.optJSONObject("error");
                                if(error!=null){
                                    Object value=error.opt("code");
                                    if(value instanceof String)code=(String)value;
                                    value=error.opt("message");
                                    if(value instanceof String)message=(String)value;
                                }
                            }catch(Exception ignored){}
                        }
                    }
                }catch(Exception ignored){}
                if((status==503&&(code.isEmpty()||"unavailable".equals(code)))||status==405||status==501)
                    return archiveSession(sessionId);
                if(status==404||"not-found".equals(code)){
                    try{archiveSession(sessionId);}catch(Exception ignored){}
                    return new JSONObject().put("ok",true).put("mode","archive");
                }
                if("session-active".equals(code))throw new WorkError("该会话正在执行任务，请先停止后再删除");
                if("session-related".equals(code))throw new WorkError("该会话有关联的定时任务，请先处理后再删除");
                if("writer-held".equals(code))throw new WorkError("会话正被占用，请稍后重试");
                if(status==409)throw new WorkError("删除会话未完成：会话正忙或被占用");
                String detail=safeDeleteFailureDetail(message);
                if(detail!=null)throw new WorkError("删除会话失败："+detail);
                throw new WorkError("删除会话失败，请稍后重试");
            }finally{c.disconnect();}
        }
        private Object archiveSession(String sessionId)throws Exception{
            JSONObject req=new JSONObject().put("request",new JSONObject().put("sessionId",sessionId).put("stopActivity",true));
            rpcDetailed("workspace/archiveSession",req);
            return new JSONObject().put("ok",true).put("mode","archive");
        }
        private static String safeDeleteFailureDetail(String message){
            if(message==null||message.isEmpty()||message.length()>120||message.trim().isEmpty())return null;
            for(int i=0;i<message.length();i++){
                char ch=message.charAt(i);
                if(Character.isISOControl(ch)||ch==0x2028||ch==0x2029)return null;
            }
            return message;
        }
        Object rpcDetailed(String method,JSONObject args)throws Exception{
            if(relay!=null)return rpc(method,args);
            // Both the WebView and DshPhone use the catalog. DSH Go moved it
            // to models/catalog. Only an absent endpoint permits legacy retry.
            if("session/modelCatalog".equals(method)||"models/catalog".equals(method)){
                try{return localRpc("models/catalog",args);}
                catch(RpcException e){
                    if(!e.endpointAbsent)throw e;
                    return localRpc("session/modelCatalog",args);
                }
            }
            return localRpc(method,args);
        }
        private Object localRpc(String method,JSONObject args)throws Exception{
            String id=UUID.randomUUID().toString();
            JSONObject body=new JSONObject().put("type","client-request").put("rpcId",id).put("method",method)
                .put("payload",new JSONObject().put("args",args!=null?args:new JSONObject()));
            HttpURLConnection c=open("/api/"+method);
            try{
                c.setDoOutput(true);
                if("llm/discoverModels".equals(method))c.setReadTimeout(90000);
                else if("commands/execute".equals(method))c.setReadTimeout(120000);
                c.setRequestProperty("Content-Type","application/json");
                List<String> ck=jar.get(new URI(origin+"/api/"+method),Collections.<String,List<String>>emptyMap()).get("Cookie");
                if(ck!=null)for(String cookie:ck)if(cookie!=null)c.addRequestProperty("Cookie",cookie);
                byte[] bytes=body.toString().getBytes(UTF_8);
                c.setFixedLengthStreamingMode(bytes.length);
                try(OutputStream out=c.getOutputStream()){out.write(bytes);}
                int status=c.getResponseCode();
                if(status!=200){
                    String errText="";
                    InputStream es=c.getErrorStream();
                    if(es!=null){try(InputStream in=es){errText=LingdaRuntime.read(in,262144);}catch(Exception ignored){}}
                    String msg=null;
                    try{msg=extractErrorMessage(new JSONObject(errText));}catch(Exception ignored){}
                    if(msg==null||msg.isEmpty())msg="主机拒绝请求 · "+status;
                    throw new RpcException("http_"+status,msg,status==404);
                }
                JSONObject res;
                try(InputStream in=c.getInputStream()){res=new JSONObject(LingdaRuntime.read(in,8*1024*1024));}
                if(!"server-response".equals(res.optString("type"))||!id.equals(res.optString("rpcId")))throw new WorkError("主机协议不兼容");
                JSONObject result=res.optJSONObject("result");
                if(result==null)throw new WorkError("主机协议不兼容");
                if(!result.optBoolean("ok")){
                    JSONObject err=result.optJSONObject("error");
                    String code=err!=null?err.optString("code","rpc_error"):"rpc_error";
                    String msg=err!=null?err.optString("message","操作未完成"):"操作未完成";
                    if(code==null||code.isEmpty()||"null".equals(code))code="rpc_error";
                    if(msg==null||msg.isEmpty()||"null".equals(msg))msg="操作未完成";
                    JSONObject details=err!=null?err.optJSONObject("details"):null;
                    throw new RpcException(code,msg,"gateway/invocation-unavailable".equals(code)
                            && details!=null && method.equals(details.opt("endpoint")));
                }
                return result.has("value")?result.opt("value"):null;
            }finally{c.disconnect();}
        }
        Object rpc(String method,JSONObject args)throws Exception{
            if(relay!=null)return relay.rpc(method,args,binding);
            String id=UUID.randomUUID().toString();
            JSONObject body=new JSONObject().put("type","client-request").put("rpcId",id).put("method",method)
                .put("payload",new JSONObject().put("args",args));
            HttpURLConnection c=open("/api/"+method);
            try{
                c.setDoOutput(true);
                if(method.endsWith("installBundle"))c.setReadTimeout(180000);
                c.setRequestProperty("Content-Type","application/json");
                for(String cookie:jar.get(new URI(origin+"/api/"+method),Collections.<String,List<String>>emptyMap()).get("Cookie"))
                    c.addRequestProperty("Cookie",cookie);
                try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(UTF_8));}
                if(c.getResponseCode()!=200)throw new WorkError("主机拒绝请求 · "+c.getResponseCode());
                JSONObject res;
                try(InputStream in=c.getInputStream()){res=new JSONObject(LingdaRuntime.read(in,4194304));}
                if(!"server-response".equals(res.optString("type"))||!id.equals(res.optString("rpcId")))throw new WorkError("主机协议不兼容");
                JSONObject result=res.getJSONObject("result");
                if(!result.optBoolean("ok"))throw new WorkError("主机未接受此操作，请检查主机配置");
                return result.opt("value");
            }finally{c.disconnect();}
        }
    }
    // One short-lived WebSocket per pending invocation, closed in the caller's finally block.
    static final class BridgeStream extends WebSocketListener {
        private final String origin, cookie;
        private final Object lock = new Object();
        private final Map<String, JSONObject> finished = new HashMap<>();
        private final OkHttpClient client;
        private volatile WebSocket socket;
        private String connId, failure;
        private boolean closed;

        BridgeStream(String origin, String cookie) {
            this.origin = origin;
            this.cookie = cookie == null ? "" : cookie;
            client = new OkHttpClient.Builder()
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .pingInterval(20, TimeUnit.SECONDS)
                .build();
        }

        void open(long timeoutMs) throws WorkError {
            Request.Builder b = new Request.Builder().url(origin + "/dsh-go/v1/stream");
            if (!cookie.isEmpty()) b.header("Cookie", cookie);
            socket = client.newWebSocket(b.build(), this);
            long deadline = System.currentTimeMillis() + timeoutMs;
            synchronized (lock) {
                while (connId == null) {
                    if (failure != null) throw new WorkError("连接插件异步通道失败：" + failure);
                    if (closed) throw new WorkError("插件异步通道已关闭");
                    long left = deadline - System.currentTimeMillis();
                    if (left <= 0) throw new WorkError("连接插件异步通道超时");
                    try { lock.wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new WorkError("连接插件异步通道被中断"); }
                }
            }
        }

        String connId() {
            synchronized (lock) { return connId; }
        }

        // Protocol §4.7: done/void travels over WS and can beat the HTTP invoke response carrying pending.id.
        JSONObject await(String pendingId, long timeoutMs) throws WorkError {
            long deadline = System.currentTimeMillis() + timeoutMs;
            synchronized (lock) {
                for (;;) {
                    JSONObject frame = finished.remove(pendingId);
                    if (frame != null) return frame;
                    if (failure != null) throw new WorkError("读取插件异步结果失败：" + failure);
                    if (closed) throw new WorkError("插件异步连接已断开");
                    long left = deadline - System.currentTimeMillis();
                    if (left <= 0) throw new WorkError("插件异步结果超时");
                    try { lock.wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new WorkError("读取插件异步结果被中断"); }
                }
            }
        }

        void sendCancel(String pendingId) {
            WebSocket s = socket;
            if (s == null || pendingId == null || pendingId.isEmpty()) return;
            try { s.send(new JSONObject().put("t", "cancel").put("pending", pendingId).toString()); } catch (Exception ignored) {}
        }

        void close() {
            synchronized (lock) { closed = true; lock.notifyAll(); }
            WebSocket s = socket;
            if (s != null) try { s.close(1000, "bye"); } catch (Exception ignored) {}
            try { client.connectionPool().evictAll(); } catch (Exception ignored) {}
            try { client.dispatcher().executorService().shutdownNow(); } catch (Exception ignored) {}
        }

        @Override public void onOpen(WebSocket webSocket, Response response) {
            webSocket.send("{\"t\":\"hello\",\"v\":[1],\"locale\":\"zh-CN\"}");
        }

        @Override public void onMessage(WebSocket webSocket, String text) {
            JSONObject msg;
            try { msg = new JSONObject(text); } catch (Exception e) { return; }
            String t = msg.optString("t");
            synchronized (lock) {
                if ("welcome".equals(t)) {
                    if(msg.optInt("v")!=1)failure="插件流协议不兼容";
                    else connId = msg.optString("conn");
                    lock.notifyAll();
                } else if ("done".equals(t) || "void".equals(t)) {
                    String pid = msg.optString("pending");
                    if (!pid.isEmpty()) finished.put(pid, msg);
                    lock.notifyAll();
                } else if ("error".equals(t)) {
                    if (failure == null) failure = msg.optString("message", msg.optString("code", "bridge error"));
                    lock.notifyAll();
                }
            }
        }

        @Override public void onClosing(WebSocket webSocket, int code, String reason) {
            webSocket.close(code, reason);
            closedReason(code + (reason.isEmpty() ? "" : " " + reason));
        }

        @Override public void onClosed(WebSocket webSocket, int code, String reason) {
            closedReason(code + (reason.isEmpty() ? "" : " " + reason));
        }

        @Override public void onFailure(WebSocket webSocket, Throwable t, Response response) {
            synchronized (lock) {
                closed = true;
                if (failure == null) failure = t.getMessage() != null ? t.getMessage() : t.toString();
                lock.notifyAll();
            }
        }

        private void closedReason(String why) {
            synchronized (lock) {
                closed = true;
                if (failure == null) failure = "连接关闭(" + why + ")";
                lock.notifyAll();
            }
        }
    }
    static String extractErrorMessage(JSONObject o){
        if(o==null)return null;
        Object m=o.opt("message");
        if(m instanceof String && !((String)m).isEmpty())return (String)m;
        JSONObject e=o.optJSONObject("error");
        if(e!=null){Object em=e.opt("message");if(em instanceof String && !((String)em).isEmpty())return (String)em;}
        JSONObject r=o.optJSONObject("result");
        if(r!=null)return extractErrorMessage(r);
        return null;
    }
    public static final class RpcException extends Exception {
        public final String code;
        private final boolean endpointAbsent;
        public RpcException(String code,String message){this(code,message,false);}
        private RpcException(String code,String message,boolean absent){
            super(message);this.code=code!=null?code:"rpc_error";endpointAbsent=absent;
        }
        public String getCode(){return code;}
    }
}
