package app.modelhub;

import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import app.modelhub.LingdaRuntime.WorkError;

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
        if("disconnect".equals(action)||"forget".equals(action)||"cancel".equals(action)){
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
    private volatile File pidFile;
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
    private static final class Owned {
        final int pid,parent;
        final String started;
        Owned(int id,String expect)throws Exception{
            if(id<=1||android.system.Os.stat("/proc/"+id).st_uid!=android.os.Process.myUid())throw new IOException();
            pid=id;
            String[] fields=stat();
            parent=Integer.parseInt(fields[1]);started=fields[19];
            if(!readFile(new File("/proc/"+id+"/cmdline")).contains(expect))throw new IOException();
        }
        String[] stat()throws Exception{
            String raw=readFile(new File("/proc/"+pid+"/stat"));
            return raw.substring(raw.lastIndexOf(')')+2).split(" +");
        }
        void signal(int value)throws Exception{
            if(started.equals(stat()[19])&&android.system.Os.stat("/proc/"+pid).st_uid==android.os.Process.myUid())
                android.system.Os.kill(pid,value);
        }
    }
    synchronized void stop(){
        Process p=server;
        if(p==null)return;
        if(android.os.Build.VERSION.SDK_INT<26){p.destroy();return;}
        try{
            if(p.isAlive()){
                Owned child=new Owned(Integer.parseInt(readFile(pidFile)),"dsh");
                Owned parent=new Owned(child.parent,"libproot.so");
                if(parent.parent!=android.os.Process.myPid())throw new IOException();
                child.signal(android.system.OsConstants.SIGTERM);
                if(!p.waitFor(5,TimeUnit.SECONDS))parent.signal(android.system.OsConstants.SIGQUIT);
                if(!p.waitFor(2,TimeUnit.SECONDS))child.signal(android.system.OsConstants.SIGKILL);
            }
        }catch(Exception ignored){}
        if(p.isAlive())p.destroyForcibly();
        local=null;server=null;
    }
    Object start(LingdaRuntime runtime)throws Exception{
        if(active())return handle("plugins",new JSONObject(),null);
        if(android.os.Build.VERSION.SDK_INT<26)throw new WorkError("插件服务需要 Android 8 或更高版本");
        int port;
        try(ServerSocket s=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))){port=s.getLocalPort();}
        final Process proc;
        synchronized(this){
            if(closed)throw new IOException();
            pidFile=runtime.guestRecord();
            if(pidFile.exists()&&!pidFile.delete())throw new IOException();
            server=proc=runtime.spawn(port);
        }
        String base="http://127.0.0.1:"+port;
        String prefix="dsh web: "+base+"/?token=";
        ArrayBlockingQueue<String> launched=new ArrayBlockingQueue<>(1);
        new Thread(()->{
            try(BufferedReader r=new BufferedReader(new InputStreamReader(proc.getInputStream(),UTF_8))){
                for(String line;(line=r.readLine())!=null;){
                    if(line.startsWith(prefix))launched.offer(line.substring(prefix.length()).trim());
                }
            }catch(Exception ignored){}
            launched.offer("");
            synchronized(this){if(server==proc){local=null;server=null;}}
        },"WorkPlugins").start();
        try {
            String pairing=launched.poll(90,TimeUnit.SECONDS);
            if(pairing==null||pairing.isEmpty())throw new WorkError("插件服务没有成功启动");
            Peer peer=new Peer(base,pairing);
            if(server!=proc||closed)throw new IOException();
            local=peer;
            return handle("plugins",new JSONObject(),null);
        }catch(Exception e){stop();throw e;}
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
        if(op.equals("pluginActions")||op.equals("plugin_run")){
            Peer channel=local;
            if(channel==null)throw new WorkError("请先启动本机插件服务");
            JSONArray actions=channel.actions();
            if(op.equals("pluginActions"))return actions;
            String key=data.getString("key");
            for(int i=0;i<actions.length();i++){
                JSONObject action=actions.getJSONObject(i);
                if(key.equals(action.getString("key"))){
                    if(!action.optString("rev").equals(data.getString("rev")))throw new WorkError("插件版本已变化，请重新选择");
                    return channel.invoke(action,data);
                }
            }
            throw new WorkError("此操作不再可用，请刷新插件");
        }
        if(op.equals("plugins")||op.equals("install")||op.equals("enable")||op.equals("remove")){
            Peer p=local;
            if(p==null)throw new WorkError("请先启动本机插件服务");
            Object outcome=null;
            if(op.equals("install")){
                String spec=data.getString("spec");
                boolean found=false;
                try(InputStream in=app.getAssets().open("web/seed/work-market.json")){
                    JSONArray market=new JSONArray(LingdaRuntime.read(in,1024*1024));
                    for(int i=0;i<market.length();i++)if(spec.equals(market.getJSONObject(i).getString("spec")))found=true;
                }
                if(!found)throw new WorkError("请从插件目录选择");
                JSONObject options=new JSONObject().put("enabled",false).put("saveExact",true).put("requestId",UUID.randomUUID().toString());
                outcome=p.rpc("pluginManager/installBundle",new JSONObject().put("spec",spec).put("options",options));
            }else if(!op.equals("plugins")){
                JSONArray existing=(JSONArray)p.rpc("pluginManager/listBundles",new JSONObject());
                String name=data.optString("name");
                JSONObject selected=null;
                for(int i=0;i<existing.length();i++){
                    JSONObject bundle=existing.getJSONObject(i);
                    if(!name.isEmpty() && name.equals(bundle.optString("name")) && bundle.optBoolean("installed",true))selected=bundle;
                }
                if(selected==null)throw new WorkError("插件不在本机已安装列表，请刷新");
                if(!selected.isNull("readOnlyReason")&&!selected.optString("readOnlyReason").isEmpty())throw new WorkError("此插件由运行环境管理");
                JSONObject args=new JSONObject().put("name",name);
                if(op.equals("remove")){
                    if(!selected.optBoolean("removable"))throw new WorkError("此插件不允许卸载");
                    outcome=p.rpc("pluginManager/removeBundle",args);
                }else outcome=p.rpc("pluginManager/setBundleEnabled",args.put("enabled",data.getBoolean("enabled")));
            }
            if(outcome instanceof JSONObject && !((JSONObject)outcome).optBoolean("ok",true))
                throw new WorkError("插件操作未完成，请刷新后重试");
            JSONArray items=(JSONArray)p.rpc("pluginManager/listBundles",new JSONObject());
            JSONArray output=new JSONArray();
            for(int i=0;i<items.length();i++){
                JSONObject item=items.getJSONObject(i);
                if(!item.optBoolean("installed",true)||item.optString("name").isEmpty())continue;
                output.put(new JSONObject().put("name",item.getString("name")).put("enabled",item.optBoolean("enabled"))
                    .put("version",item.optString("version","")).put("description",item.optString("description",""))
                    .put("removable",item.optBoolean("removable")).put("readOnly",!item.isNull("readOnlyReason")&&!item.optString("readOnlyReason").isEmpty()));
            }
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
            out.put(new JSONObject().put("id",id.substring(0,Math.min(8,id.length()))).put("running",item.optBoolean("running")));
        }
        return out;
    }
    private static final class Peer {
        private final String origin;
        private final RemoteLink relay;
        private final String binding;
        Peer(RemoteLink link,String id){origin=link.label();binding=id;relay=link;}
        private final CookieManager jar=new CookieManager(null,CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        Peer(String base,String token)throws Exception{
            origin=base;relay=null;binding="";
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
                if(c.getResponseCode()!=200)throw new WorkError("插件未提供可用操作 · HTTP "+c.getResponseCode());
                try(InputStream in=c.getInputStream()){return new JSONObject(LingdaRuntime.read(in,2*1024*1024));}
            }finally{c.disconnect();}
        }
        JSONArray actions()throws Exception{
            String[] surfaces={"composer.actions","composer.tools","message.actions","session.actions"};
            JSONObject catalog=bridge("contributions?v=1&app=1.8.2&locale=zh-CN&surfaces=composer.actions,composer.tools,message.actions,session.actions",null);
            JSONArray plugins=catalog.getJSONArray("plugins"),result=new JSONArray();
            for(int i=0;i<plugins.length();i++){
                JSONObject plugin=plugins.getJSONObject(i),items=plugin.optJSONObject("contributes");
                if(items==null||!"ok".equals(plugin.optString("state","ok")))continue;
                for(String surface:surfaces){
                    JSONArray choices=items.optJSONArray(surface);
                    for(int j=0;choices!=null && j<choices.length() && result.length()<80;j++){
                        JSONObject a=choices.getJSONObject(j);
                        JSONArray needs=a.optJSONArray("requires");
                        if(!a.optBoolean("ready",true)||(needs!=null&&needs.length()>0))continue;
                        String pkg=plugin.getString("pkg"),id=a.getString("id");
                        result.put(new JSONObject().put("key",pkg+":"+surface+":"+id)
                            .put("pkg",pkg).put("surface",surface).put("id",id)
                            .put("label",a.optString("label",id)).put("rev",plugin.optString("version"))
                            .put("staticEffects",a.optJSONArray("effect")));
                    }
                }
            }
            return result;
        }
        String invoke(JSONObject action,JSONObject data)throws Exception{
            String content=data.optString("text"),surface=action.getString("surface");
            if(content.length()>4096)throw new WorkError("输入最多 4096 字");
            JSONObject ctx=new JSONObject();
            if(!surface.equals("session.actions"))ctx.put(surface.equals("message.actions")?"message":"draft",content);
            JSONObject req=new JSONObject().put("v",1).put("locale","zh-CN").put("context",ctx)
                .put("scope",new JSONObject().put("sessionId",data.getString("thread")))
                .put("surface",surface).put("pkg",action.getString("pkg")).put("id",action.getString("id"));
            JSONArray effects=action.optJSONArray("staticEffects");
            if(effects==null||effects.length()==0){
                JSONObject res=bridge("invoke",req);
                if(res.optJSONObject("pending")!=null)throw new WorkError("此插件使用异步回调，暂不支持读取");
                effects=res.optJSONArray("effects");
            }
            StringBuilder out=new StringBuilder();
            for(int i=0;effects!=null&&i<effects.length();i++){
                JSONObject effect=effects.getJSONObject(i);
                String type=effect.optString("type");
                if(type.isEmpty()&&effect.length()==1)type=effect.keys().next();
                if(type.matches("toast|insert|copy")){
                    String value=effect.optString("text",effect.optString(type));
                    if(value.isEmpty())continue;
                    if(out.length()>0)out.append("\n");
                    out.append(value);
                }
            }
            return out.length()==0?"插件已响应，没有文字结果。跳转和其他附加动作未执行。":out.substring(0,Math.min(8000,out.length()));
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
}
