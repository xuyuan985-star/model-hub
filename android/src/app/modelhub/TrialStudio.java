package app.modelhub;

import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.*;
import javax.crypto.Cipher;
import javax.crypto.spec.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Local works in both variants. Built-in models and the bundled credential remain trial-only. */
final class TrialStudio {
    private static final String ORIGIN="https://amr-link.open-design.ai";
    private static final int MB=1024*1024;
    private final Context context;
    private final File directory;
    final boolean trial;
    private final MediaClient media;
    private final StudioPreview preview;
    private final java.util.concurrent.ConcurrentMap<String,MediaClient.Cancel> inFlight=new java.util.concurrent.ConcurrentHashMap<>();
    TrialStudio(Context app,Store store){
        context=app.getApplicationContext();
        directory=store.studioDirectory();
        preview=new StudioPreview(context,directory);
        trial="app.modelhub.trial".equals(app.getPackageName());
        SharedPreferences prefs=context.getSharedPreferences("work-media-v1",Context.MODE_PRIVATE);
        media=new MediaClient(new MediaClient.Records(){
            public String read(){return prefs.getString("jobs","[]");}
            public boolean write(String rows){return prefs.edit().putString("jobs",rows).commit();}
        },(id,base)->{
            if(id.equals("builtin"))return key(); // key() also verifies the product variant.
            if(id.startsWith("svc_"))return Http.serviceKey(store.getSecret(id),base);
            return Http.legacyKey(store,id,base);
        },(in,video,length,progress)->store(directory,in,video,length,progress),MediaClient.CLIENT);
    }
    MediaClient.Cancel begin(String id){
        MediaClient.Cancel token=new MediaClient.Cancel();
        return inFlight.putIfAbsent(id,token)==null?token:null;
    }
    void cancel(String id){
        MediaClient.Cancel token=id==null?null:inFlight.get(id);
        if(token!=null)token.stop();
    }
    // The APK is intentionally shareable. The signing certificate is public, not a secret.
    private String key()throws Exception{
        if(!trial)throw new IOException();
        byte[] packed=new byte[512];
        int len=0,n;
        try(InputStream in=context.getAssets().open("trial.bin")){
            while(len<packed.length&&(n=in.read(packed,len,packed.length-len))>0)len+=n;
        }
        byte[] cert=context.getPackageManager().getPackageInfo(context.getPackageName(),PackageManager.GET_SIGNATURES).signatures[0].toByteArray();
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,new SecretKeySpec(MessageDigest.getInstance("SHA-256").digest(cert),"AES"),new GCMParameterSpec(128,packed,0,12));
        cipher.updateAAD(context.getPackageName().getBytes(UTF_8));
        return new String(cipher.doFinal(packed,12,len-12),UTF_8);
    }
    private HttpURLConnection open(String path,JSONObject body,int timeout,String token)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(ORIGIN+path).openConnection();
        c.setInstanceFollowRedirects(false); c.setUseCaches(false);
        c.setConnectTimeout(20000);c.setReadTimeout(timeout);
        c.setRequestProperty("Authorization","Bearer "+token);
        c.setRequestProperty("Accept","application/json");
        if(body!=null){
            byte[] bytes=body.toString().getBytes(UTF_8);
            c.setRequestMethod("POST");c.setDoOutput(true);
            c.setRequestProperty("Content-Type","application/json");
            c.setRequestProperty("Idempotency-Key",UUID.randomUUID().toString());
            c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
        }
        return c;
    }
    private String read(HttpURLConnection c,int max)throws Exception{
        int status=c.getResponseCode();
        if(status>=300&&status<400)throw new IOException();
        InputStream in=status>=400?c.getErrorStream():c.getInputStream();
        if(in==null)return "{}";
        try(InputStream stream=in){return LingdaRuntime.read(stream,max);}
    }
    String chat(String request)throws Exception{
        JSONObject r=new JSONObject(request);
        if(!"POST".equals(r.optString("method"))||!(ORIGIN+"/v1/chat/completions").equals(r.optString("url")))throw new IOException();
        JSONObject body=new JSONObject(r.getString("body"));
        if(!body.optString("model").matches("minimax-m4|deepseek-v4\\.1-flash-(1214|eco)|glm-5\\.4|muse-ember-1\\.1")
                ||body.optBoolean("stream")||body.toString().contains("{{secret:"))throw new IOException();
        String token=key();
        if(!Http.usableKey(token))throw new IOException();
        HttpURLConnection c=open("/v1/chat/completions",body,120000,token);
        try{
            String raw=read(c,8*MB).replace(token,"[redacted]");
            return new JSONObject().put("status",c.getResponseCode()).put("body",raw).toString();
        }finally{c.disconnect();}
    }
    private static final class Failure extends Exception{Failure(String msg){super(msg);}}
    interface Transfer { void receiving(int percent); }

    // Expose only the public status and explicit progress, never asset URLs or other job fields.
    static JSONObject progress(JSONObject job,String id)throws JSONException{
        String state=job.optString("status",job.optString("state","")).trim().toLowerCase(Locale.ROOT);
        if(!state.matches("[a-z_-]{1,32}"))state="";
        if(state.matches("failed|cancelled|canceled|expired|error|rejected"))
            return new JSONObject().put("id",id).put("terminal",true).put("error",
                state.startsWith("cancel")?"生成任务已取消":state.equals("expired")?"生成任务已过期":
                state.equals("rejected")?"请求被拒绝，请调整描述后再试":"生成失败，请检查描述后再试");
        JSONObject result=new JSONObject().put("id",id).put("state",state);
        for(String key:new String[]{"progress_percent","progress_pct","progress","percent"}){
            String value=job.optString(key,"").trim();
            if(!value.matches("[0-9]{1,3}(\\.[0-9]+)?%?"))continue;
            double pct=Double.parseDouble(value.replace("%",""));
            if(pct>100)continue;
            // A decimal without units below 1 is ambiguous (ratio or percentage).
            if(key.equals("progress")&&pct>0&&pct<1&&!value.endsWith("%"))continue;
            result.put("percent",(int)pct);
            break;
        }
        return result;
    }

    String handle(String bridgeId,String payload,Transfer transfer,MediaClient.Cancel cancel){
        try{
            cancel.check();
            JSONObject args=new JSONObject(payload);
            if(args.optString("action").equals("save"))return save(args.getString("name")).toString();
            return media.run(args,transfer,cancel).toString();
        }catch(Exception e){
            String msg=cancel.stopped?"已停止等待，请核对原任务":e instanceof Failure||e instanceof MediaClient.Failure?e.getMessage():
                    e instanceof SocketTimeoutException?"请求超时，请先核对任务状态":"请求或文件读取失败，未自动重发";
            return "{\"error\":"+JSONObject.quote(msg)+"}";
        }finally{inFlight.remove(bridgeId,cancel);}
    }
    static long copy(InputStream in,OutputStream out,int limit,int length,Transfer transfer)throws Exception{
        byte[] buf=new byte[65536];long total=0,last=0;int previous=-1;
        for(int n;(n=in.read(buf))!=-1;){
            total+=n;if(total>limit)throw new Failure("作品文件过大");
            out.write(buf,0,n);
            if(transfer!=null&&length>0&&total<length){
                long now=System.nanoTime();
                int pct=(int)(100L*total/length);
                if(pct>previous&&(previous<0||now-last>=250000000L)){
                    transfer.receiving(pct);previous=pct;last=now;
                }
            }
        }
        if(length>0&&total!=length)throw new Failure("作品下载不完整，请查询原任务");
        return total;
    }
    static JSONObject store(File directory,InputStream src,boolean video,int length,Transfer transfer)throws Exception{
        directory.mkdirs();
        BufferedInputStream in=new BufferedInputStream(src);
        in.mark(32);
        byte[] magic=new byte[12];new DataInputStream(in).readFully(magic);in.reset();
        String h=new String(magic,"ISO-8859-1");
        String ext=h.startsWith("ftyp",4)?"mp4":h.startsWith("\u0089PNG")?"png":h.startsWith("\u00ff\u00d8")?"jpg":h.startsWith("WEBP",8)?"webp":"";
        if(ext.isEmpty()||video!=ext.equals("mp4"))throw new Failure("作品文件格式不支持");
        String name=UUID.randomUUID()+"."+ext;
        File dest=new File(directory,name);
        try{
            long count;
            try(OutputStream out=new FileOutputStream(dest)){count=copy(in,out,video?256*MB:24*MB,length,transfer);}
            return new JSONObject().put("name",name).put("bytes",count);
        }catch(Exception e){dest.delete();throw e;}
    }
    WebResourceResponse serve(WebResourceRequest req){ return preview.serve(req); }
    private JSONObject save(String name)throws Exception{
        File src=preview.file(name);
        if(android.os.Build.VERSION.SDK_INT<29)throw new Failure("保存作品需要 Android 10 或以上");
        boolean video=name.endsWith(".mp4");
        ContentResolver r=context.getContentResolver();
        ContentValues v=new ContentValues();
        v.put("mime_type",preview.mime(name));v.put("_display_name","Lingda-"+name);
        v.put("relative_path",video?"Movies/灵搭":"Pictures/灵搭");v.put("is_pending",1);
        Uri u=r.insert(video?MediaStore.Video.Media.EXTERNAL_CONTENT_URI:MediaStore.Images.Media.EXTERNAL_CONTENT_URI,v);
        if(u==null)throw new IOException();
        try{
            try(InputStream in=new FileInputStream(src);OutputStream out=r.openOutputStream(u)){copy(in,out,256*MB,-1,null);}
            v.clear();v.put("is_pending",0);if(r.update(u,v,null,null)!=1)throw new IOException();
            return new JSONObject().put("saved",true);
        }catch(Exception e){r.delete(u,null,null);throw e;}
    }
}
