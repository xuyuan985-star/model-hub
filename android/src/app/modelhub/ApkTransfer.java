package app.modelhub;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.*;
import android.os.Build;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.regex.*;

/** One process-wide job. Survives Activity recreation; only a matching SHA may resume a partial file. */
final class ApkTransfer {
    private ApkTransfer(){}
    private static final long MAX=900L*1024*1024;
    private static final int NOTICE=3118;
    private static final ExecutorService worker=Executors.newSingleThreadExecutor();
    private static volatile Job current;
    static volatile boolean foreground;
    static Network wifi(Context c){
        try{
            ConnectivityManager cm=(ConnectivityManager)c.getSystemService(Context.CONNECTIVITY_SERVICE);
            Network n=cm.getActiveNetwork();
            NetworkCapabilities caps=n==null?null:cm.getNetworkCapabilities(n);
            return caps!=null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                && !caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)?n:null;
        }catch(Exception ignored){return null;}
    }
    static String status(){
        Job j=current;
        if(j==null)return "{}";
        try{
            return new JSONObject().put("sha",j.sha).put("state",j.phase).put("got",j.got).put("total",j.total)
                .put("line",j.line).put("auto",j.auto).put("message",j.error).toString();
        }catch(Exception ignored){return "{}";}
    }
    static synchronized boolean start(Context app,String args){
        if(!"app.modelhub".equals(app.getPackageName()))return false;
        try{
            Job j=new Job(app.getApplicationContext(),new JSONObject(args));
            Job old=current;
            if(old!=null&&old.busy())return j.sha.equals(old.sha);
            if(old!=null&&old.sha.equals(j.sha)&&old.validCache())return true;
            current=j;worker.execute(j);return true;
        }catch(Exception e){return false;}
    }
    static synchronized void pause(){
        Job j=current;if(j!=null&&j.busy())j.cancel=true;
    }
    static boolean ready(String sha){
        Job j=current;return j!=null&&j.sha.equals(sha)&&j.validCache();
    }
    static void dismissed(Context app){
        try{((NotificationManager)app.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(NOTICE);}catch(Exception ignored){}
    }
    static void clearOld(Context app){
        worker.execute(()->{
            if(current!=null)return;
            SharedPreferences p=app.getSharedPreferences("apk_transfer",Context.MODE_PRIVATE);
            try{
                int code=app.getPackageManager().getPackageInfo(app.getPackageName(),0).versionCode;
                if(p.getInt("installed",-1)!=code){
                    new File(app.getCacheDir(),"update.apk").delete();
                    new File(app.getCacheDir(),"update.part.apk").delete();
                    p.edit().clear().putInt("installed",code).commit();
                    dismissed(app);
                }
            }catch(Exception ignored){}
        });
    }
    static String verify(Context app,File file,String sha,String version) throws Exception{
        String bad=ApkGuard.verifyFile(file,sha);
        if(bad!=null)return bad;
        PackageManager pm=app.getPackageManager();
        PackageInfo here=pm.getPackageInfo(app.getPackageName(),PackageManager.GET_SIGNATURES);
        PackageInfo next=pm.getPackageArchiveInfo(file.getAbsolutePath(),PackageManager.GET_SIGNATURES);
        if(next==null||!here.packageName.equals(next.packageName)||next.versionCode<=here.versionCode||
           (version!=null&&!version.equals(next.versionName))||here.signatures==null||here.signatures.length==0||
           !Arrays.equals(here.signatures,next.signatures)){
            file.delete();return "安装包的包名、版本或签名不符，已取消更新";
        }
        return null;
    }
    private static final class Stop extends IOException {
        final String state;
        Stop(String state,String detail){super(detail);this.state=state;}
    }
    private static final class Job implements Runnable {
        final Context app;
        final String sha,version;
        final JSONArray urls;
        final SharedPreferences prefs;
        final File part,dst;
        final boolean auto,wifiOnly,cacheOnly;
        final long expected;
        volatile boolean cancel;
        volatile long got,total,stamp;
        volatile int line;
        volatile String phase="pending",error="";
        Job(Context c,JSONObject j)throws Exception{
            app=c;sha=j.getString("sha");version=j.getString("tag");expected=j.optLong("size");
            urls=j.getJSONArray("urls");auto=j.optBoolean("auto");wifiOnly=auto||j.optBoolean("wifiOnly");cacheOnly=j.optBoolean("cacheOnly");
            if(!ApkGuard.shaOk(sha)||!version.matches("[0-9]+(\\.[0-9]+){1,3}")||urls.length()>12
                ||(!cacheOnly&&urls.length()==0)||expected<0||expected>MAX)throw new IOException();
            prefs=c.getSharedPreferences("apk_transfer",Context.MODE_PRIVATE);
            part=new File(c.getCacheDir(),"update.part.apk");dst=new File(c.getCacheDir(),"update.apk");
            total=expected;
        }
        boolean busy(){return "pending".equals(phase)||"downloading".equals(phase)||"verifying".equals(phase);}
        boolean validCache(){return "ready".equals(phase)&&dst.isFile()&&dst.length()==got&&stamp==dst.lastModified();}
        private void control(Network n)throws Stop{
            if(cancel)throw new Stop("paused","已暂停，进度保存在本机");
            if(wifiOnly&&(n==null||!n.equals(wifi(app))))throw new Stop("wifi","等待 Wi-Fi 后继续下载");
        }
        public void run(){
            try{
                if(sha.equals(prefs.getString("sha",""))&&dst.isFile()){
                    phase="verifying";
                    if(verify(app,dst,sha,version)==null){finish(false);return;}
                }
                if(cacheOnly){phase="missing";return;}
                if(!sha.equals(prefs.getString("sha",""))){
                    part.delete();dst.delete();dismissed(app);
                    int installed=app.getPackageManager().getPackageInfo(app.getPackageName(),0).versionCode;
                    if(!prefs.edit().putString("sha",sha).putInt("installed",installed).commit())
                        throw new Stop("failed","无法保存下载记录");
                }
                if(part.length()>MAX||(expected>0&&part.length()>expected))part.delete();
                got=part.length();
                if(expected>0&&got==expected&&validate())return;
                long need=(expected>0?expected:32L*1024*1024)-part.length()+16L*1024*1024;
                if(app.getCacheDir().getUsableSpace()<need)throw new Stop("failed","存储空间不足，请腾出空间后重试");
                for(line=0;line<urls.length();line++){
                    Network n=wifiOnly?wifi(app):null;
                    control(n);
                    try{
                        phase="downloading";
                        fetch(urls.getString(line),n);
                        if(validate())return;
                    }catch(Stop e){throw e;}
                    catch(Exception e){control(n);error="下载线路暂时不可用，可稍后继续";}
                }
                if(error.isEmpty())error="未能取得有效安装包，请稍后重试";
                phase="failed";
            }catch(Stop e){error=e.getMessage();phase=e.state;}
            catch(Exception e){error="无法完成下载，请稍后重试";phase="failed";}
        }
        private boolean validate()throws Exception{
            if(cancel)throw new Stop("paused","已暂停");
            phase="verifying";
            String bad=verify(app,part,sha,version);
            if(bad!=null){error=bad;part.delete();got=0;return false;}
            if(cancel)throw new Stop("paused","已暂停");
            if(!part.renameTo(dst))throw new Stop("failed","安装包保存失败");
            finish(true);return true;
        }
        private void finish(boolean downloaded){
            got=total=dst.length();stamp=dst.lastModified();error="";phase="ready";
            if(!downloaded||foreground)return;
            try{
                NotificationManager nm=(NotificationManager)app.getSystemService(Context.NOTIFICATION_SERVICE);
                if(!nm.areNotificationsEnabled())return;
                Notification.Builder b=new Notification.Builder(app);
                if(Build.VERSION.SDK_INT>=26){
                    nm.createNotificationChannel(new NotificationChannel("apk_ready","版本更新",NotificationManager.IMPORTANCE_DEFAULT));
                    b.setChannelId("apk_ready");
                }
                Intent i=new Intent(app,MainActivity.class).setAction("app.modelhub.UPDATE_READY")
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
                nm.notify(NOTICE,b.setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle("灵搭 "+version+" 已下载完成").setContentText("校验通过，点按返回灵搭确认安装")
                    .setContentIntent(PendingIntent.getActivity(app,NOTICE,i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT))
                    .setAutoCancel(true).build());
            }catch(Exception ignored){}
        }
        private void fetch(String target,Network n)throws Exception{
            long offset=part.length();
            for(int hop=0;hop<=5;hop++){
                control(n);
                if(ApkGuard.urlProblem(target)!=null||ApkGuard.resolvedProblem(target)!=null)throw new IOException();
                URL url=new URL(target);
                HttpURLConnection c=(HttpURLConnection)(wifiOnly?n.openConnection(url):url.openConnection());
                try{
                    c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(30000);
                    c.setRequestProperty("User-Agent","ModelHub-Android");
                    c.setRequestProperty("Accept-Encoding","identity");
                    if(offset>0)c.setRequestProperty("Range","bytes="+offset+"-");
                    int code=c.getResponseCode();
                    if(code>=300&&code<400){target=new URI(target).resolve(c.getHeaderField("Location")).toString();continue;}
                    if(code==416&&offset>0){part.delete();offset=0;continue;}
                    long size=c.getContentLengthLong();
                    if(code==206){
                        Matcher range=Pattern.compile("bytes (\\d+)-(\\d+)/(\\d+)").matcher(String.valueOf(c.getHeaderField("Content-Range")));
                        if(!range.matches()||Long.parseLong(range.group(1))!=offset)throw new IOException();
                        size=Long.parseLong(range.group(3));
                        if(Long.parseLong(range.group(2))!=size-1)throw new IOException();
                    }else if(code==200){offset=0;}
                    else throw new IOException();
                    if(size>MAX||(expected>0&&size>0&&expected!=size))throw new IOException();
                    total=size>0?size:expected;got=offset;
                    try(InputStream in=new BufferedInputStream(c.getInputStream(),65536)){
                        if(offset==0){
                            in.mark(4);if(in.read()!='P'||in.read()!='K')throw new IOException();in.reset();
                        }
                        try(OutputStream out=new BufferedOutputStream(new FileOutputStream(part,offset>0),65536)){
                            byte[] bytes=new byte[65536];int count;
                            long check=0;
                            while((count=in.read(bytes))!=-1){
                                long now=android.os.SystemClock.elapsedRealtime();
                                if(cancel||now>=check){control(n);check=now+750;}
                                if(got+count>MAX||(total>0&&got+count>total))throw new IOException();
                                out.write(bytes,0,count);got+=count;
                            }
                        }
                    }
                    if(got<4096||(total>0&&got!=total))throw new IOException();
                    return;
                }finally{c.disconnect();}
            }
            throw new IOException();
        }
    }
}
