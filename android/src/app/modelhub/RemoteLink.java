package app.modelhub;

import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import app.modelhub.LingdaRuntime.WorkError;

/** DSH Go Remote runs as a child process with private pipes, no listener or WebView access to the keys. */
final class RemoteLink {
    private final LingdaRuntime runtime;
    private final SharedPreferences prefs;
    private final String alias="lingda.remote.1";
    private volatile JSONObject snapshot=new JSONObject();
    private volatile Process process;
    private BufferedWriter pipe;
    private volatile boolean closed;
    private int serial;
    private static final Object STORE_LOCK=new Object();
    // Used exclusively on LingdaRuntime's serial worker. Never persisted or
    // passed to Remote. Only established bindings are shared between chats.
    private final RemotePairingScope pending=new RemotePairingScope();
    private final Map<Integer,ArrayBlockingQueue<JSONObject>> waiting=new ConcurrentHashMap<>();
    RemoteLink(MainActivity ctx,LingdaRuntime host){
        runtime=host;
        prefs=ctx.getSharedPreferences("remote_link",Context.MODE_PRIVATE);
    }
    private SecretKey key(boolean create)throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(ks.containsAlias(alias))return (SecretKey)ks.getKey(alias,null);
        if(!create)throw new IOException();
        KeyGenerator generator=KeyGenerator.getInstance("AES","AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    // Android can change the process-local preferences before commit() reports
    // a disk failure. Restore the previous sealed record and flags together.
    // No plaintext credentials are read or written here.
    static boolean persist(SharedPreferences prefs,SharedPreferences.Editor next){
        synchronized(STORE_LOCK){
            String vault=prefs.getString("vault",null),jobs=prefs.getString("jobs",null);
            boolean paired=prefs.getBoolean("paired",false),auto=prefs.getBoolean("auto",false);
            boolean hadPair=prefs.contains("paired"),hadAuto=prefs.contains("auto");
            boolean ok=false;
            try{
                ok=next.commit();
                return ok;
            }finally{
                if(!ok){
                    SharedPreferences.Editor rollback=prefs.edit().putString("vault",vault).putString("jobs",jobs);
                    if(hadPair)rollback.putBoolean("paired",paired);else rollback.remove("paired");
                    if(hadAuto)rollback.putBoolean("auto",auto);else rollback.remove("auto");
                    rollback.commit();
                }
            }
        }
    }
    private synchronized boolean commit(Process owner,JSONObject vault)throws Exception{
        if(closed||process!=owner)return false;
        if(vault.getJSONObject("target").length()==0 && vault.getJSONObject("values").length()==0)return persist(prefs,prefs.edit().clear());
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key(true));
        String sealed=Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+"."+Base64.encodeToString(c.doFinal(vault.toString().getBytes(UTF_8)),Base64.NO_WRAP);
        JSONObject target=vault.getJSONObject("target");
        SharedPreferences.Editor ed=prefs.edit().putString("vault",sealed).putBoolean("auto",target.optBoolean("auto"))
            .putBoolean("paired",target.length()!=0);
        if(target.length()==0)ed.remove("jobs");
        return persist(prefs,ed);
    }
    private JSONObject saved()throws WorkError{
        try{
            String value=prefs.getString("vault","");
            if(value.isEmpty())return new JSONObject();
            String[] parts=value.split("\\.");
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
            return new JSONObject(new String(c.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),UTF_8));
        }catch(Exception e){throw new WorkError("配对资料无法解锁，请解锁手机后重试，或移除本机配对");}
    }
    boolean paired(){synchronized(STORE_LOCK){return prefs.getBoolean("paired",false);}}
    boolean auto(){synchronized(STORE_LOCK){return prefs.getBoolean("auto",false);}}
    boolean connected(){return "connected".equals(snapshot.optString("phase"));}
    String binding(){return snapshot.optString("binding");}
    String label(){return snapshot.optString("name","DSH Remote");}
    JSONObject jobs()throws Exception{return new JSONObject(prefs.getString("jobs","{}"));}
    synchronized void record(String thread,String session,String job)throws Exception{
        JSONObject history=jobs();
        if(!binding().equals(history.optString("binding")))history=new JSONObject().put("binding",binding()).put("map",new JSONObject());
        history.getJSONObject("map").put(thread,new JSONObject().put("session",session).put("job",job));
        prefs.edit().putString("jobs",history.toString()).apply();
    }
    private synchronized void write(Process owner,JSONObject object)throws Exception{
        if(owner==null||owner!=process||closed)throw new IOException();
        pipe.write(object.toString());pipe.newLine();pipe.flush();
    }
    private void read(Process owner){
        try(BufferedReader in=new BufferedReader(new InputStreamReader(owner.getInputStream(),UTF_8))){
            String line;
            while((line=in.readLine())!=null&&owner==process){
                if(line.length()>8*1024*1024)throw new IOException();
                if(!line.startsWith("{"))continue;
                JSONObject msg=new JSONObject(line);
                if(msg.has("save")){
                    boolean ok=false;
                    try{ok=commit(owner,msg.getJSONObject("vault"));}catch(Exception ignored){}
                    write(owner,new JSONObject().put("ack",msg.getInt("save")).put("ok",ok));
                }else if(msg.has("state")){
                    synchronized(this){
                        if(owner==process)snapshot=msg.getJSONObject("state");
                    }
                }else{
                    ArrayBlockingQueue<JSONObject> reply=waiting.get(msg.optInt("id",-1));
                    if(reply!=null)reply.offer(msg);
                }
            }
        }catch(Exception ignored){}
        finally{
            synchronized(this){
                if(process==owner){
                    process=null;pipe=null;snapshot=new JSONObject();
                    for(ArrayBlockingQueue<JSONObject> pending:waiting.values())pending.offer(new JSONObject());
                }
            }
            owner.destroy();
        }
    }
    private void start()throws Exception{
        if(process!=null)return;
        JSONObject initial=saved();
        synchronized(this){
            if(closed)throw new IOException();
            Process guest=runtime.startRemote();
            process=guest;pipe=new BufferedWriter(new OutputStreamWriter(guest.getOutputStream(),UTF_8));
            new Thread(()->read(guest),"RemoteBridge").start();
        }
        try{snapshot=(JSONObject)call("init",initial);}
        catch(Exception e){stop();throw e;}
    }
    private Object call(String op,JSONObject input)throws Exception{
        int id=++serial;
        ArrayBlockingQueue<JSONObject> q=new ArrayBlockingQueue<>(1);
        waiting.put(id,q);
        try{
            write(process,new JSONObject().put("id",id).put("op",op).put("data",input));
            JSONObject reply=q.poll(65,TimeUnit.SECONDS);
            if(reply==null){stop();throw new WorkError("远程连接超时，请核对电脑端状态，任务未自动重发");}
            if(reply.length()==0)throw new WorkError("远程客户端已退出，请检查运行环境");
            if(reply.has("error"))throw new WorkError(message(reply.optString("error")));
            return reply.get("result");
        }finally{waiting.remove(id);}
    }
    private static String message(String code){
        switch(code){
            case "PAIRING_SCAN_INVALID":return "无法识别，请使用 DSH Remote 插件的配对二维码或链接";
            case "HTTPS_REQUIRED":return "请使用 HTTPS 配对服务";
            case "PAIRING_UNSUPPORTED":case "PAIRING_REQUIRED":return "此服务不支持扫码配对，请更新电脑端 Remote 插件";
            case "PAIRING_EXPIRED":case "PAIRING_CLOSED":case "PAIRING_ATTEMPT_USED":return "配对码已失效，请在电脑上刷新";
            case "PAIRING_ACCOUNT_CONFLICT":case "ALREADY_PAIRED":return "请先移除当前配对";
            case "PEER_IDENTITY_MISMATCH":case "PAIRING_IDENTITY_MISMATCH":return "电脑身份不匹配，已停止连接，请核对指纹";
            case "DEVICE_REVOKED":case "DEVICE_NOT_FOUND":case "ACCOUNT_AUTH_REQUIRED":return "电脑授权不可用，请重新配对";
            case "HOST_OFFLINE":return "电脑离线，请打开电脑端 DSH 和 Remote 插件";
            case "MEMBERSHIP_REQUIRED":return "当前账号没有远程服务权限";
            case "TLS_ERROR":return AppLanguage.text(
                    "无法建立安全连接，请核对 Remote 服务域名、证书和手机时间。未完成连接。",
                    "Secure connection failed. Check the Remote domain, certificate and phone clock.");
            case "STORE_FAILED":return AppLanguage.text("手机未能保存配对设置，请检查可用空间并解锁手机后重试。",
                    "Could not save pairing settings. Check storage, unlock your phone and try again.");
            case "STORE_UNCONFIRMED":return AppLanguage.text("尚未收到手机的保存确认，请核对配对状态。",
                    "Save not confirmed. Check pairing status.");
            case "TIMEOUT":return AppLanguage.text("Remote 服务响应超时，请先核对电脑端的配对状态。",
                    "Remote timed out. Check pairing status on the computer first.");
            case "CONNECTION_FAILED":return "无法连接配对服务，请检查网络和服务地址";
            case "RPC_REFUSED":return "电脑未接受此操作，请检查电脑端会话";
            case "RATE_LIMITED":case "PAIRING_BUSY":return "配对服务繁忙，请稍后重试";
            default:return "远程连接未完成，请检查电脑端配对状态";
        }
    }
    JSONObject action(String command,JSONObject data)throws Exception{
        String thread=data.optString("thread",""),attempt=data.optString("attempt","");
        if(process==null)pending.clear();
        boolean owns=pending.owns(thread,attempt);
        if(process!=null && pending.active() &&
                ("cancel".equals(command)&&owns ||
                 ("status".equals(command)||"restore".equals(command)) && paired())){
            // A slow preferences commit can outlive the Dart ACK deadline.
            // Drain earlier notifications on the worker, never the pipe reader.
            call("status",new JSONObject());
            if("unsaved".equals(snapshot.optString("phase")) && paired()){
                stop();
                pending.clear();
            }
        }
        if("cancel".equals(command)){
            if(!owns)return new JSONObject().put("phase","idle");
            if(paired())return new JSONObject().put("phase","idle");
            try{
                call("cancel",new JSONObject());
                // A completed claim may have won the race. The Dart host
                // ignores cancellation once a target exists.
                if("idle".equals(snapshot.optString("phase")))stop();
            }finally{pending.clear();}
            return new JSONObject().put("phase","idle");
        }
        if(("resolve".equals(command)||"claim".equals(command)) && (!owns||paired()))
            throw new WorkError("配对已结束，请在当前对话重新扫码");
        if(pending.active() && !paired() && ("forget".equals(command)||"disconnect".equals(command)||"connect".equals(command)))
            throw new WorkError("请先在原对话结束配对");
        if("retrySave".equals(command) && (!owns || !"unsaved".equals(snapshot.optString("phase"))))
            throw new WorkError("请在原对话中重新确认配对状态");
        if("forget".equals(command)){
            pending.clear();
            stop();
            if(!persist(prefs,prefs.edit().clear()))throw new WorkError("未能清除本机配对");
            return new JSONObject().put("phase","idle");
        }
        if(!Arrays.asList("status","restore","inspect","resolve","claim","retrySave","connect","disconnect").contains(command))
            throw new WorkError("不支持的配对操作");
        if("restore".equals(command)&&!auto())return new JSONObject();
        if("status".equals(command)&&process==null&&!paired())return new JSONObject().put("phase","idle");
        if("inspect".equals(command)){
            if(paired()||!pending.begin(thread,attempt))throw new WorkError("请先结束之前的配对");
            owns=true;
        }
        start();
        if("restore".equals(command))command="connect";
        if(!command.equals("status"))call(command,"inspect".equals(command)?new JSONObject().put("text",data.getString("text")):new JSONObject());
        JSONObject v=new JSONObject(snapshot.toString());
        if(!pending.visible(owns,v.optBoolean("saved"),v.has("server")||v.has("code")||v.has("fingerprint")))
            return new JSONObject().put("phase","idle");
        if(v.optBoolean("saved"))pending.clear();
        if(!v.optString("error").isEmpty())v.put("error",message(v.optString("error")));
        if(!owns || v.optBoolean("saved") || (!command.equals("status") && !command.equals("claim")))v.remove("code");
        if("disconnect".equals(command)){pending.clear();stop();}
        return v;
    }
    Object rpc(String method,JSONObject args,String id)throws Exception{
        if(!connected()||!binding().equals(id))throw new WorkError("电脑连接已变化，请重新确认");
        return call("rpc",new JSONObject().put("binding",id).put("method",method).put("args",args));
    }
    private synchronized void stop(){
        Process old=process;process=null;snapshot=new JSONObject();
        if(pipe!=null)try{pipe.close();}catch(Exception ignored){}
        pipe=null;
        if(old!=null)old.destroy();
        for(ArrayBlockingQueue<JSONObject> pending:waiting.values())pending.offer(new JSONObject());
    }
    void close(){closed=true;stop();}
}
