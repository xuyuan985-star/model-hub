package app.modelhub;

import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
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

/** Private build only. Model, path and destination are checked here, independent of the UI. */
final class TrialStudio {
    private static final String ORIGIN="https://amr-link.open-design.ai";
    private static final String MEDIA="/api/v1/media/";
    private static final String IMAGE=MEDIA+"images/generations";
    private static final String IMAGE_TASK=MEDIA+"images/tasks";
    private static final String VIDEO_TASK=MEDIA+"videos/tasks";
    private static final int MB=1024*1024;
    private final Context context;
    private final File directory;
    final boolean trial;
    TrialStudio(Context app){
        context=app.getApplicationContext();
        directory=new File(app.getFilesDir(),"studio");
        trial="app.modelhub.trial".equals(app.getPackageName());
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
    private HttpURLConnection open(String path,JSONObject body,int timeout)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(ORIGIN+path).openConnection();
        c.setInstanceFollowRedirects(false); c.setUseCaches(false);
        c.setConnectTimeout(20000);c.setReadTimeout(timeout);
        c.setRequestProperty("Authorization","Bearer "+key());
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
        HttpURLConnection c=open("/v1/chat/completions",body,120000);
        try{
            String raw=read(c,8*MB);
            return new JSONObject().put("status",c.getResponseCode()).put("body",raw).toString();
        }finally{c.disconnect();}
    }
    private static final class Failure extends Exception{Failure(String msg){super(msg);}}
    private JSONObject json(String path,JSONObject body)throws Exception{
        HttpURLConnection c=open(path,body,path.equals(IMAGE)?360000:90000);
        try{
            int code=c.getResponseCode();
            if(code>=400){
                String desc=code==401?"内测密钥失效":code==403?"当前套餐未授权":code==429?"请求过于频繁":code==402?"套餐额度不足":"接口拒绝了请求";
                String details="";
                try {
                    JSONObject problem=new JSONObject(read(c,32768));
                    JSONArray issues=problem.optJSONArray("issues");
                    if(issues!=null && issues.length()>0)details=issues.getJSONObject(0).optString("message");
                    else if(problem.opt("error") instanceof String)details=problem.optString("error");
                }catch(Exception ignored){}
                if(details.contains("duration exceeds"))desc="活动限制了时长，请选 5 秒";
                else if(details.matches("[a-zA-Z0-9 _.-]{1,96}")&&!details.contains("sk-"))desc+=" · "+details;
                throw new Failure(desc+" · HTTP "+code);
            }
            return new JSONObject(read(c,32*MB));
        }finally{c.disconnect();}
    }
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

    String handle(String payload, Transfer transfer){
        try{
            JSONObject args=new JSONObject(payload);
            if(!trial)throw new IOException();
            if(args.optString("action").equals("save"))return save(args.getString("name")).toString();
            String model=args.getString("model"),prompt=args.optString("prompt").trim();
            String ratio=args.optString("ratio","1:1");
            if(!ratio.matches("1:1|16:9|9:16"))throw new IOException();
            boolean image=model.matches("nano-banana-3|seedream-5\\.[05]");
            if(!image&&!model.equals("magi-2"))throw new Failure("创作模型不可用");
            String path=image?IMAGE_TASK:VIDEO_TASK;
            String id=args.optString("id");
            if(id.isEmpty()){
                if(prompt.isEmpty()||prompt.length()>3500)throw new Failure("请输入 1 至 3500 字的描述");
                JSONObject req=new JSONObject().put("model",model).put("prompt",prompt);
                if(image){
                    req.put("output",new JSONObject().put("aspect_ratio",ratio).put("resolution","2K"));
                }else{
                    if(args.has("duration")&&args.optDouble("duration")!=5)throw new Failure("Magi-2 仅支持 5 秒视频");
                    req.put("resolution","1080p").put("ratio",ratio).put("duration",5);
                }
                JSONObject job=json(image?IMAGE:path,req);
                id=job.optString("id",job.optString("task_id"));
                checkId(id);
                return progress(job,id).toString();
            }
            checkId(id);
            JSONObject job=json(path+"/"+id,null);
            JSONObject current=progress(job,id);
            if(current.optBoolean("terminal"))return current.toString();
            String status=current.getString("state");
            if(!status.matches("success|succeeded|completed|done"))
                return current.toString();
            transfer.receiving(-1);
            if(image){
                JSONArray assets=job.optJSONArray("assets");
                if(assets==null || assets.length()==0)throw new Failure("任务已完成，未获取到图片地址");
                return download(assets.getJSONObject(0).getString("url"),false,transfer).toString();
            }
            return download(ORIGIN+path+"/"+id+"/content",true,transfer).toString();
        }catch(Exception e){
            String msg=e instanceof Failure?e.getMessage():e instanceof SocketTimeoutException?"请求超时，请先核对任务状态":"请求或文件读取失败，未自动重发";
            return "{\"error\":"+JSONObject.quote(msg)+",\"terminal\":"+(e instanceof Failure && msg.startsWith("生成任务"))+"}";
        }
    }
    private void checkId(String id)throws Exception{
        if(!id.matches("[a-zA-Z0-9_-]{1,180}"))throw new Failure("没有获得有效生成任务编号");
    }
    private JSONObject download(String url,boolean video,Transfer transfer)throws Exception{
        for(int hop=0;hop<4;hop++){
            if(Http.preflight(url,false)!=null)throw new IOException();
            URI u=new URI(url);
            if(u.getUserInfo()!=null||u.getFragment()!=null)throw new IOException();
            boolean signed=url.startsWith(ORIGIN+"/")&&u.getPath().matches("/api/v1/media/videos/tasks/[a-zA-Z0-9_-]+/content");
            HttpURLConnection c=signed?open(url.substring(ORIGIN.length()),null,180000): (HttpURLConnection)u.toURL().openConnection();
            try{
                c.setInstanceFollowRedirects(false);c.setReadTimeout(180000);c.setConnectTimeout(15000);
                int code=c.getResponseCode();
                if(code>=300&&code<400){url=u.resolve(c.getHeaderField("Location")).toString();continue;}
                if(code!=200)throw new Failure("作品下载失败 · HTTP "+code);
                int bytes=c.getContentEncoding()==null?c.getContentLength():-1;
                try(InputStream in=c.getInputStream()){return store(in,video,bytes,transfer);}
            }finally{c.disconnect();}
        }
        throw new IOException();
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
    private JSONObject store(InputStream src,boolean video,int length,Transfer transfer)throws Exception{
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
    private File file(String name)throws Exception{
        if(!trial||!name.matches("[a-f0-9-]{36}\\.(mp4|png|jpg|webp)"))throw new IOException();
        File f=new File(directory,name);
        if(!f.isFile())throw new IOException();
        return f;
    }
    private String mime(String name){
        return name.endsWith("mp4")?"video/mp4":name.endsWith("jpg")?"image/jpeg":name.endsWith("webp")?"image/webp":"image/png";
    }
    // WebView loads this preview on the resource thread. A cache miss also handles pre-upgrade videos.
    private synchronized WebResourceResponse cover(File source)throws Exception{
        File dest=new File(context.getCacheDir(),source.getName()+".preview.jpg");
        if(!dest.isFile()||dest.length()==0){
            MediaMetadataRetriever decoder=new MediaMetadataRetriever();
            Bitmap frame=null;
            try{
                decoder.setDataSource(source.getAbsolutePath());
                if(android.os.Build.VERSION.SDK_INT>=27){
                    frame=decoder.getScaledFrameAtTime(250000,MediaMetadataRetriever.OPTION_CLOSEST,1024,1024);
                }else frame=decoder.getFrameAtTime(250000,MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                if(frame==null)throw new IOException();
                try(OutputStream out=new BufferedOutputStream(new FileOutputStream(dest))){
                    if(!frame.compress(Bitmap.CompressFormat.JPEG,88,out))throw new IOException();
                }
            }catch(Exception e){dest.delete();throw e;}
            finally{
                if(frame!=null)frame.recycle();
                decoder.release();
            }
        }
        return new WebResourceResponse("image/jpeg",null,new FileInputStream(dest));
    }
    WebResourceResponse serve(WebResourceRequest req){
        try{
            String name=req.getUrl().getLastPathSegment();File f=file(name);
            if(name.endsWith(".mp4") && "1".equals(req.getUrl().getQueryParameter("cover")))return cover(f);
            long size=f.length(),start=0,end=size-1;
            Map<String,String> headers=new HashMap<>();
            headers.put("Accept-Ranges","bytes");headers.put("Cache-Control","no-store");
            String range=req.getRequestHeaders().get("Range");
            boolean partial=range!=null;
            if(partial){
                Matcher m=Pattern.compile("bytes=(\\d+)-(\\d*)").matcher(range);
                if(!m.matches())throw new IOException();
                start=Long.parseLong(m.group(1));
                if(!m.group(2).isEmpty())end=Math.min(end,Long.parseLong(m.group(2)));
                if(start>end)throw new IOException();
                headers.put("Content-Range","bytes "+start+"-"+end+"/"+size);
            }
            headers.put("Content-Length",String.valueOf(end-start+1));
            FileInputStream raw=new FileInputStream(f);raw.getChannel().position(start);
            final long length=end-start+1;
            InputStream in=new FilterInputStream(raw){
                long left=length;
                public int read(byte[] b,int off,int len)throws IOException{
                    if(left==0)return -1;int n=super.read(b,off,(int)Math.min(len,left));if(n>0)left-=n;return n;
                }
                public int read()throws IOException{if(left==0)return -1;left--;return super.read();}
            };
            return new WebResourceResponse(mime(name),null,partial?206:200,partial?"Partial Content":"OK",headers,in);
        }catch(Exception e){return new WebResourceResponse("text/plain","UTF-8",null);}
    }
    private JSONObject save(String name)throws Exception{
        File src=file(name);
        if(android.os.Build.VERSION.SDK_INT<29)throw new Failure("保存作品需要 Android 10 或以上");
        boolean video=name.endsWith(".mp4");
        ContentResolver r=context.getContentResolver();
        ContentValues v=new ContentValues();
        v.put("mime_type",mime(name));v.put("_display_name","Lingda-"+name);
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
