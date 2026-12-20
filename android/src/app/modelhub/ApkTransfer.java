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
import java.util.concurrent.atomic.AtomicLong;

/** One writer. A started service owns active work, the checkpoint owns recovery, the UI only observes. */
final class ApkTransfer {
    private ApkTransfer(){}
    private static final long MAX=ApkDelta.LIMIT;
    private static final int NOTICE=3118;
    static final String OPEN_UPDATE="app.modelhub.UPDATE_READY";
    private static final ExecutorService worker=Executors.newSingleThreadExecutor();
    private static final AtomicLong sequence=new AtomicLong(android.os.SystemClock.elapsedRealtimeNanos());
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
            return new JSONObject().put("sha",j.sha).put("state",j.discard?"discarding":j.phase)
                .put("got",j.got).put("total",j.total).put("downloaded",j.downloaded)
                .put("wifiOnly",j.wifiOnly).put("stopping",j.cancel && j.busy())
                .put("notifications",j.notifications).put("needSource",j.trial&&!TrialUpdates.hasSource(j.sha))
                .put("canRetry",!j.mustDiscard).put("recoverable",j.recoverable)
                .put("install",UpdateInstall.status(j)).put("installFailure",UpdateInstall.failure(j))
                .put("delta",j.delta).put("downloadSize",j.expected).put("targetSize",j.targetSize)
                .put("line",j.line).put("auto",j.auto).put("message",j.error).toString();
        }catch(Exception ignored){return "{}";}
    }
    static synchronized boolean start(Context app,String args){
        try{
            boolean trial=TrialUpdates.PACKAGE.equals(app.getPackageName());
            if(!trial&&!"app.modelhub".equals(app.getPackageName()))return false;
            JSONObject request=new JSONObject(args);
            TrialUpdates privateSource=trial&&!request.optBoolean("cacheOnly")?TrialUpdates.checked(request):null;
            if(privateSource!=null)request=privateSource.request(request);
            Job j=new Job(app.getApplicationContext(),request,privateSource==null?null:privateSource.transport);
            Job old=current;
            if(old!=null){
                if(UpdateInstall.submitted(old))return j.sha.equals(old.sha);
                if(old.busy()||old.discard)return j.sha.equals(old.sha);
                if(old.sha.equals(j.sha)&&(old.validCache()||(j.cacheOnly&&old.retained())))return true;
                if(!j.cacheOnly&&old.retained()&&old.downloaded>0&&
                        (!j.sha.equals(old.sha)||j.delta!=old.delta))return false;
            }
            current=j;
            if(j.cacheOnly)worker.execute(j);
            else {
                try {
                    if(!foreground)throw new IllegalStateException();
                    ApkTransferService.launch(j.app,j.token);
                } catch(RuntimeException denied){blocked(j.token);}
            }
            return true;
        }catch(Exception e){return false;}
    }
    static synchronized Job live(long token){
        Job j=current;
        return j!=null&&j.token==token&&!j.cacheOnly&&j.busy()?j:null;
    }
    static synchronized void runInService(Job j){
        if(j==live(j.token)&&!j.started){j.started=true;worker.execute(j);}
    }
    static synchronized void blocked(long token){
        Job j=live(token);
        if(j==null||j.started)return;
        j.error="系统未允许启动后台下载，请回到应用后继续";
        j.phase="paused";
    }
    static synchronized void pause(long token){
        Job j=live(token);if(j!=null)j.interrupt();
    }
    static synchronized void pause(){
        Job j=current;if(j!=null&&j.busy())j.interrupt();
    }
    static synchronized boolean discard(String sha){
        Job j=current;
        if(j==null||!j.sha.equals(sha)||j.discard||UpdateInstall.submitted(j))return false;
        UpdateInstall.forget(j);
        j.discard=true;
        j.interrupt();
        worker.execute(()->{
            synchronized(ApkTransfer.class){
                if(current!=j)return;
                if(sha.equals(j.prefs.getString("sha",""))){
                    clearFiles(j.app);
                    j.prefs.edit().clear().putInt("installed",j.installedCode).commit();
                }
                dismissed(j.app);
                j.downloaded=j.got=0;j.error="";j.phase="discarded";j.discard=false;
            }
        });
        return true;
    }
    static Job prepared(String sha){
        Job j=current;
        return j!=null && j.sha.equals(sha) && j.validCache()?j:null;
    }
    static boolean ready(String sha){
        Job j=current;return j!=null&&j.sha.equals(sha)&&j.validCache();
    }
    static void dismissed(Context app){
        try{((NotificationManager)app.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(NOTICE);}catch(Exception ignored){}
    }
    private static File staging(Context app,boolean delta){
        return new File(app.getNoBackupFilesDir(),delta?"update.delta.part":"update.part.apk");
    }
    private static void clearFiles(Context app){
        staging(app,true).delete();
        staging(app,false).delete();
        for(String name:new String[]{"update.apk","update.part.apk","update.delta.part","update.rebuild.apk"})
            new File(app.getCacheDir(),name).delete();
    }
    static void clearOld(Context app){
        worker.execute(()->{
            if(current!=null)return;
            SharedPreferences p=app.getSharedPreferences("apk_transfer",Context.MODE_PRIVATE);
            try{
                int code=app.getPackageManager().getPackageInfo(app.getPackageName(),0).versionCode;
                if(p.getInt("installed",-1)!=code){
                    clearFiles(app);
                    p.edit().clear().putInt("installed",code).commit();
                    dismissed(app);
                }
            }catch(Exception ignored){}
        });
    }
    static String signer(Context app)throws Exception {
        PackageInfo here=app.getPackageManager().getPackageInfo(app.getPackageName(),PackageManager.GET_SIGNATURES);
        if(here.signatures==null||here.signatures.length!=1)throw new IOException();
        return ApkGuard.hex(java.security.MessageDigest.getInstance("SHA-256").digest(here.signatures[0].toByteArray()));
    }
    static String verifyReady(Context app,String sha) throws Exception{
        Job j=current;
        if(j==null||!j.sha.equals(sha)||!j.validCache())return "安装包已失效，请重新检查";
        return verify(app,j.dst,sha,j.version,j.versionCode);
    }
    private static String verify(Context app,File file,String sha,String version,int versionCode) throws Exception{
        String bad=ApkGuard.verifyFile(file,sha);
        if(bad!=null)return bad;
        return verifyIdentity(app,file,version,versionCode);
    }
    private static String verifyIdentity(Context app,File file,String version,int versionCode) throws Exception{
        PackageManager pm=app.getPackageManager();
        PackageInfo here=pm.getPackageInfo(app.getPackageName(),PackageManager.GET_SIGNATURES);
        PackageInfo next=pm.getPackageArchiveInfo(file.getAbsolutePath(),PackageManager.GET_SIGNATURES);
        if(next==null||!here.packageName.equals(next.packageName)||next.versionCode<=here.versionCode||
           (versionCode>0&&next.versionCode!=versionCode)||!version.equals(next.versionName)||
           here.signatures==null||here.signatures.length==0||
           !Arrays.equals(here.signatures,next.signatures)){
            file.delete();return "安装包的包名、版本或签名不符，已取消更新";
        }
        return null;
    }
    private static final class Stop extends IOException {
        final String state;
        Stop(String state,String detail){super(detail);this.state=state;}
    }
    static final class Job implements Runnable {
        final long token=sequence.incrementAndGet();
        final Context app;
        final String sha,version;
        final JSONArray patches;
        JSONArray urls;
        final SharedPreferences prefs;
        final File part,dst,rebuild;
        final boolean auto,wifiOnly,cacheOnly,delta,trial,notifications;
        final TrialUpdates.Transport transport;
        final long targetSize;
        final int versionCode,installedCode;
        volatile long expected;
        String patchSha="",etag="";
        ApkDelta.Source base;
        boolean started;
        volatile boolean cancel,discard,mustDiscard,recoverable;
        volatile HttpURLConnection connection;
        volatile InputStream stream;
        volatile long got,total,stamp,downloaded;
        long lastSave;
        volatile int line;
        volatile String phase="pending",error="";
        Job(Context c,JSONObject j,TrialUpdates.Transport transport)throws Exception{
            app=c;sha=j.getString("sha");version=j.getString("tag");targetSize=j.optLong("size");
            trial=TrialUpdates.PACKAGE.equals(c.getPackageName());
            this.transport=transport;
            installedCode=c.getPackageManager().getPackageInfo(c.getPackageName(),0).versionCode;
            notifications=((NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).areNotificationsEnabled();
            versionCode=j.optInt("versionCode");
            urls=j.optJSONArray("urls");patches=j.optJSONArray("patches");
            prefs=c.getSharedPreferences("apk_transfer",Context.MODE_PRIVATE);
            cacheOnly=j.optBoolean("cacheOnly");
            boolean found=matchesRecord();
            auto=cacheOnly&&found?prefs.getBoolean("auto",false):j.optBoolean("auto");
            delta=cacheOnly&&found?prefs.getBoolean("delta",prefs.contains("patch")):"delta".equals(j.optString("mode"));
            // A delta may cross networks. A manually selected full file keeps the chosen restriction.
            wifiOnly=!delta && (cacheOnly&&found?prefs.getBoolean("wifi",false):j.optBoolean("wifiOnly"));
            if(!ApkGuard.shaOk(sha)||!version.matches("[0-9]+(\\.[0-9]+){1,3}")||
                targetSize<0||targetSize>MAX||versionCode<0)throw new IOException();
            if(!cacheOnly){
                if(delta){
                    if(versionCode<=installedCode || !app.getPackageName().equals(j.optString("packageName")) ||
                            !ApkGuard.shaOk(j.optString("signerSha256")) ||
                            !signer(app).equalsIgnoreCase(j.getString("signerSha256"))) throw new IOException();
                    if(targetSize<=0||versionCode<=0||patches==null||patches.length()<1||patches.length()>12)
                        throw new IOException();
                }else if((trial&&transport==null)||auto||!"full".equals(j.optString("mode"))||!j.optBoolean("confirmedFull")
                         ||urls==null||urls.length()==0||urls.length()>12)throw new IOException();
            }
            part=staging(c,delta);
            dst=new File(c.getCacheDir(),"update.apk");
            rebuild=new File(c.getCacheDir(),"update.rebuild.apk");
            expected=delta?0:targetSize;
            if(delta&&patches!=null)for(int i=0;i<patches.length();i++){
                JSONObject p=patches.optJSONObject(i);
                if(p!=null&&p.optInt("fromVersionCode")==installedCode)expected=Math.max(expected,p.optLong("size"));
            }
            if(found&&delta==prefs.getBoolean("delta",prefs.contains("patch"))){
                expected=prefs.getLong("expected",expected);
                downloaded=part.length();
                patchSha=prefs.getString("patch","");
                etag=ApkResume.strongTag(prefs.getString("etag",""));
            }
            total=expected;
        }
        private boolean matchesRecord(){
            return sha.equals(prefs.getString("sha",""))&&prefs.getInt("installed",-1)==installedCode&&
                version.equals(prefs.getString("version",version))&&prefs.getInt("code",versionCode)==versionCode&&
                prefs.getLong("target",targetSize)==targetSize;
        }
        boolean retained(){return "paused".equals(phase)||"failed".equals(phase)||"wifi".equals(phase);}
        boolean busy(){return "pending".equals(phase)||"checkingBase".equals(phase)||"downloading".equals(phase)
            ||"restoring".equals(phase)||"verifying".equals(phase);}
        boolean validCache(){return !discard&&"ready".equals(phase)&&dst.isFile()&&dst.length()==got&&stamp==dst.lastModified();}
        void interrupt(){
            cancel=true;
            HttpURLConnection c=connection;
            InputStream in=stream;
            if(c!=null||in!=null)new Thread(()->{
                try{if(c!=null)c.disconnect();}catch(Exception ignored){}
                try{if(in!=null)in.close();}catch(Exception ignored){}
            },"apk-close").start();
        }
        /** Do not write invitation links or query parameters. The actual file length wins after a crash. */
        private void save(boolean synchronous)throws Stop{
            SharedPreferences.Editor record=prefs.edit().putInt("installed",installedCode)
                .putString("sha",sha).putString("version",version).putInt("code",versionCode)
                .putLong("target",targetSize).putBoolean("delta",delta).putString("patch",patchSha)
                .putString("etag",etag).putLong("expected",expected).putLong("downloaded",downloaded)
                .putBoolean("auto",auto).putBoolean("wifi",wifiOnly).putString("state",phase)
                .putBoolean("mustDiscard",mustDiscard).putBoolean("recoverable",recoverable).putString("message",error);
            if(base!=null)record.putString("base",base.sha);
            if(!synchronous)record.apply();
            else if(!record.commit())throw new Stop("failed","无法保存更新记录，请检查存储空间");
            lastSave=android.os.SystemClock.elapsedRealtime();
        }
        private void reconnect()throws Stop{
            if(!matchesRecord()){phase="missing";return;}
            downloaded=got=part.length();total=expected;
            mustDiscard=prefs.getBoolean("mustDiscard",false);
            String previous=prefs.getString("state","");
            if("ready".equals(previous)&&!part.exists()){
                error="系统已清理安装缓存，请重新下载";phase="failed";return;
            }
            if(expected>0&&downloaded>expected){
                mustDiscard=true;error="本机临时文件大小不匹配，请取消下载后重试";phase="failed";return;
            }
            recoverable=delta&&!mustDiscard&&!"paused".equals(previous)&&
                    (!"failed".equals(previous)||prefs.getBoolean("recoverable",false));
            if("failed".equals(previous)||"wifi".equals(previous)||mustDiscard){
                error=prefs.getString("message","上次传输已中断，检查来源后继续");
                phase=mustDiscard?"failed":previous;
            }else{
                error="paused".equals(previous)?"已暂停，进度保存在本机":"上次下载中断，点继续会复用本机文件";
                phase="paused";
            }
        }
        private void control(Network n)throws Stop{
            if(cancel)throw new Stop("paused","已暂停，进度保存在本机");
            if(wifiOnly&&(n==null||!n.equals(wifi(app))))throw new Stop("wifi","等待 Wi-Fi 后继续下载");
        }
        private void progress(long done)throws Stop{
            if(cancel)throw new Stop("paused","已暂停，继续时会复用已下载的数据");
            got=done;
        }
        private void selectPatch(PackageInfo installed)throws Exception{
            if(versionCode<=installed.versionCode)throw new Stop("failed","只能增量升级到更高版本");
            File source=new File(app.getApplicationInfo().sourceDir);
            total=source.length();got=0;phase="checkingBase";
            base=ApkDelta.inspect(source,this::progress);
            for(int i=0;i<patches.length();i++){
                JSONObject p=patches.getJSONObject(i);
                if(!ApkDelta.FORMAT.equals(p.optString("format"))||
                        installed.versionCode!=p.optInt("fromVersionCode")||
                        !installed.versionName.equals(p.optString("fromVersion"))||
                        base.size!=p.optLong("fromSize")||!base.sha.equalsIgnoreCase(p.optString("fromSha256")))continue;
                expected=p.getLong("size");patchSha=p.getString("sha256");urls=p.getJSONArray("urls");
                if(!ApkGuard.shaOk(patchSha)||expected<96||expected>=targetSize||urls.length()==0||urls.length()>12)
                    throw new Stop("failed","增量清单无效，请重新检查");
                total=expected;
                return;
            }
            throw new Stop("failed","当前安装包与增量基线不匹配，已保留原版本，未下载完整包");
        }
        public void run(){
            boolean checkpoint=false;
            try{
                boolean found=matchesRecord();
                if(found&&dst.isFile()){
                    phase="verifying";total=dst.length();
                    if((targetSize==0||dst.length()==targetSize)&&verify(app,dst,sha,version,versionCode)==null){
                        finish(false);return;
                    }
                    dst.delete();
                }
                if(found&&!part.exists()){
                    File legacy=new File(app.getCacheDir(),delta?"update.delta.part":"update.part.apk");
                    if(legacy.isFile()&&!legacy.renameTo(part))throw new Stop("failed","旧版下载文件迁移失败，请稍后再试");
                }
                if(cacheOnly){reconnect();return;}
                PackageInfo installed=app.getPackageManager().getPackageInfo(app.getPackageName(),0);
                if(!found||delta!=prefs.getBoolean("delta",prefs.contains("patch"))){
                    if(prefs.getInt("installed",-1)==installedCode&&
                        (staging(app,true).length()>0||staging(app,false).length()>0)){
                        mustDiscard=true;
                        throw new Stop("failed","已有其他下载进度，请先取消原任务");
                    }
                    clearFiles(app);dismissed(app);
                    if(!prefs.edit().clear().putInt("installed",installedCode).commit())throw new Stop("failed","无法保存下载记录");
                    patchSha=etag="";
                }
                rebuild.delete();
                downloaded=part.length();
                checkpoint=true;
                save(true);
                if(delta){
                    String previous=patchSha;
                    long oldLength=expected;
                    selectPatch(installed);
                    if(downloaded>0&&(!patchSha.equals(previous)||(oldLength>0&&oldLength!=expected)||
                            !base.sha.equals(prefs.getString("base",base.sha)))){
                        patchSha=previous;expected=oldLength;mustDiscard=true;
                        throw new Stop("failed","增量基线或补丁已变化，为避免混用请先取消旧下载");
                    }
                }
                if(downloaded>MAX||(expected>0&&downloaded>expected)){
                    mustDiscard=true;throw new Stop("failed","本机临时文件异常，请先取消下载");
                }
                got=downloaded;total=expected;
                save(true);
                long need=(expected>0?expected:32L*1024*1024)-downloaded+(delta?targetSize:0)+16L*1024*1024;
                if(app.getCacheDir().getUsableSpace()<need)throw new Stop("failed","存储空间不足，请腾出空间后重试");
                if(expected>0&&downloaded==expected){validate();return;}
                for(line=0;line<urls.length();line++){
                    Network n=wifiOnly?wifi(app):null;
                    control(n);
                    try{
                        phase="downloading";error="";save(false);
                        String url=urls.getString(line);
                        if(trial&&delta&&TrialUpdates.USB.equals(url)&&transport==null)fetchUsb();
                        else fetch(url,n);
                    }catch(Stop e){throw e;}
                    catch(ApkResume.Mismatch bad){throw new Stop("failed",bad.getMessage());}
                    catch(Exception e){
                        control(n);
                        error=delta?"增量下载中断，请检查连接后继续。未下载完整包":"下载中断，请检查连接后继续";
                        continue;
                    }finally{stream=null;connection=null;}
                    validate();return;
                }
                recoverable=delta;
                if(error.isEmpty())error="未能取得有效安装包，请稍后重试";
                phase="failed";
            }catch(Stop e){error=e.getMessage();phase=e.state;}
            catch(ApkDelta.Invalid e){if("restoring".equals(phase))part.delete();error=e.getMessage();phase="failed";}
            catch(Exception e){error=delta?"无法完成增量更新，请检查空间和增量清单后重试":"无法完成下载，请稍后重试";phase="failed";}
            finally{
                rebuild.delete();
                if(checkpoint&&!discard){
                    if(!"ready".equals(phase))downloaded=part.length();
                    if(downloaded==0)etag="";
                    try{save(true);}catch(Stop failed){error=failed.getMessage();phase="failed";}
                }
            }
        }
        private void validate()throws Exception{
            if(cancel)throw new Stop("paused","已暂停");
            File candidate=part;
            downloaded=part.length();
            if(delta){
                got=0;total=targetSize;phase="restoring";save(false);
                ApkDelta.restore(base,part,patchSha,rebuild,sha,targetSize,this::progress);
                candidate=rebuild;
            }
            phase="verifying";save(false);
            if(!delta){
                got=0;
                if(!ApkDelta.inspect(part,this::progress).sha.equalsIgnoreCase(sha)){
                    part.delete();throw new Stop("failed","完整包 SHA-256 校验失败，已删除损坏文件");
                }
            }
            String bad=verifyIdentity(app,candidate,version,versionCode);
            if(bad!=null){part.delete();throw new Stop("failed",bad);}
            if(cancel)throw new Stop("paused","已暂停");
            if(!candidate.renameTo(dst))throw new Stop("failed","安装包保存失败");
            if(delta)part.delete();
            finish(true);
        }
        private void finish(boolean downloaded){
            this.downloaded=expected>0?expected:dst.length();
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
                Intent i=new Intent(app,MainActivity.class).setAction(OPEN_UPDATE)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
                nm.notify(NOTICE,b.setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle("灵搭 "+version+" 已下载完成").setContentText("校验通过，点按返回灵搭确认安装")
                    .setContentIntent(PendingIntent.getActivity(app,NOTICE,i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT))
                    .setAutoCancel(true).build());
            }catch(Exception ignored){}
        }
        private void fetchUsb()throws Exception{
            long offset=part.length();
            try(DataInputStream in=TrialUpdates.usb(patchSha,offset)){
                stream=in;
                if(in.readLong()!=expected)throw new IOException("unexpected trial patch length");
                receive(in,offset,expected,null);
            }
        }
        private void receive(InputStream in,long offset,long size,Network n)throws Exception{
            total=size>0?size:expected;downloaded=got=offset;
            stream=in;
            if(part.length()!=offset)throw new Stop("failed","本机临时文件已变动，请重新检查");
            control(n);
            if(offset==0){
                in.mark(4);
                if(in.read()!=(delta?'L':'P')||in.read()!=(delta?'D':'K'))throw new IOException();
                in.reset();
            }
            try(FileOutputStream out=new FileOutputStream(part,offset>0)){
                byte[] bytes=new byte[65536];int count;
                long check=0;
                while((count=in.read(bytes))!=-1){
                    long now=android.os.SystemClock.elapsedRealtime();
                    if(cancel||now>=check){control(n);check=now+750;}
                    if(got+count>MAX||(total>0&&got+count>total))throw new IOException();
                    out.write(bytes,0,count);got+=count;downloaded=got;
                    if(now-lastSave>=1200)save(false);
                }
                out.getFD().sync();
            }
            if(got<(delta?96:4096)||(total>0&&got!=total))throw new IOException();
        }
        private void fetch(String target,Network n)throws Exception{
            long offset=part.length();
            for(int hop=0;hop<=5;hop++){
                control(n);
                HttpURLConnection c;
                if(transport!=null){
                    if(!trial||!TrialUpdates.USB.equals(target)||hop!=0)throw new IOException();
                    c=transport.open(delta?patchSha:sha);
                }else{
                    if(ApkGuard.urlProblem(target)!=null||ApkGuard.resolvedProblem(target)!=null)throw new IOException();
                    URL url=new URL(target);
                    c=(HttpURLConnection)(wifiOnly?n.openConnection(url):url.openConnection());
                }
                connection=c;
                try{
                    control(n);
                    c.setUseCaches(false);
                    c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(30000);
                    c.setRequestProperty("User-Agent","ModelHub-Android");
                    c.setRequestProperty("Accept-Encoding","identity");
                    if(offset>0){
                        c.setRequestProperty("Range","bytes="+offset+"-");
                        if(!etag.isEmpty())c.setRequestProperty("If-Range",etag);
                    }
                    int code=c.getResponseCode();
                    if(code>=300&&code<400&&transport==null){
                        target=new URI(target).resolve(c.getHeaderField("Location")).toString();continue;
                    }
                    String tag=c.getHeaderField("ETag");
                    long size=ApkResume.length(code,offset,expected,c.getContentLengthLong(),
                            c.getHeaderField("Content-Range"),c.getContentEncoding(),etag,tag);
                    expected=size;
                    etag=ApkResume.strongTag(tag);
                    save(true);
                    try(InputStream in=new BufferedInputStream(c.getInputStream(),65536)){
                        receive(in,offset,size,n);
                    }
                    return;
                }finally{connection=null;c.disconnect();}
            }
            throw new IOException();
        }
    }
}
