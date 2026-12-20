package app.modelhub;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.os.Build;
import android.os.IBinder;
import android.net.Uri;
import android.provider.Settings;
import java.io.*;
import java.lang.ref.WeakReference;
import java.security.MessageDigest;
import java.util.UUID;

/**
 * A decision belongs to one verified update of this package on this installation.
 * Only a real foreground click can arm it. A background transition never consumes it.
 * The system installer decides whether confirmation is required.
 */
public final class UpdateInstall extends Service {
    private static final String STORE="verified_install", CHANNEL="apk_install";
    private static final int WORK=3120, REVIEW=3121;
    private static WeakReference<MainActivity> user=new WeakReference<>(null);
    private static volatile boolean staging;
    private static Intent pendingAction;
    private static String pendingId;
    private static final String DEFERRED="exit", PREPARING="preparing", SENT="submitted",
        MANUAL="manual", CONFIRM="confirm", OPENED="opened", PERMISSION="permission";

    private static SharedPreferences record(Context c){return c.getSharedPreferences(STORE,MODE_PRIVATE);}
    private static NotificationManager notices(Context c){
        return (NotificationManager)c.getSystemService(NOTIFICATION_SERVICE);
    }
    static void visible(MainActivity a,boolean shown){
        if(shown)user=new WeakReference<>(a);
        else if(user.get()==a)user.clear();
    }
    private static MainActivity visible(){
        MainActivity a=user.get();
        return a!=null && !a.isFinishing() && !a.isDestroyed() && a.hasWindowFocus() && ApkTransfer.foreground?a:null;
    }
    private static boolean same(SharedPreferences s,ApkTransfer.Job j){
        return j!=null && j.sha.equals(s.getString("sha","")) && j.versionCode==s.getInt("target",-1)
            && j.installedCode==s.getInt("base",-1) && j.version.equals(s.getString("tag",""))
            && j.app.getPackageName().equals(s.getString("package",""));
    }
    static String status(ApkTransfer.Job j){
        SharedPreferences s=record(j.app);
        return same(s,j)?s.getString("phase",""):"";
    }
    static String failure(ApkTransfer.Job j){
        SharedPreferences s=record(j.app);
        return same(s,j)&&MANUAL.equals(s.getString("phase",""))?s.getString("failure",""):"";
    }
    static boolean submitted(ApkTransfer.Job j){
        String phase=status(j);
        return PREPARING.equals(phase)||SENT.equals(phase);
    }
    private static boolean write(ApkTransfer.Job j,String phase,boolean exit){
        return record(j.app).edit().clear().putString("sha",j.sha).putString("package",j.app.getPackageName())
            .putInt("target",j.versionCode).putInt("base",j.installedCode).putString("tag",j.version)
            .putBoolean("exit",exit).putString("phase",phase).commit();
    }
    private static void releaseWaiting(Context c){
        pendingAction=null;pendingId=null;
        SharedPreferences s=record(c);
        if(CONFIRM.equals(s.getString("phase","")))abandon(c,s.getInt("session",-1));
    }
    static synchronized void forget(ApkTransfer.Job j){
        if(!same(record(j.app),j)||submitted(j))return;
        releaseWaiting(j.app);
        record(j.app).edit().clear().commit();
        notices(j.app).cancel(REVIEW);
    }
    static synchronized boolean setExit(String sha,boolean enable){
        ApkTransfer.Job j=ApkTransfer.prepared(sha);
        if(j==null || !j.delta || !ApkTransfer.foreground || submitted(j))return false;
        String phase=status(j);
        if(!enable){
            if(!DEFERRED.equals(phase))return false;
            return record(j.app).edit().clear().commit();
        }
        if(!phase.isEmpty() && !DEFERRED.equals(phase))return false;
        if(!write(j,DEFERRED,true))return false;
        ApkTransfer.dismissed(j.app);
        return true;
    }
    static boolean armed(Context c){return DEFERRED.equals(record(c).getString("phase",""));}
    private static boolean allowed(Context c){
        try{return Build.VERSION.SDK_INT<26||c.getPackageManager().canRequestPackageInstalls();}
        catch(RuntimeException denied){return false;}
    }
    private static void abandon(Context c,int session){
        if(session<0)return;
        try{c.getPackageManager().getPackageInstaller().abandonSession(session);}catch(Exception ignored){}
    }

    // Called only when the main activity receives its explicit second Back, after saving.
    static synchronized void onExplicitExit(MainActivity a){
        if(!armed(a)||!ApkTransfer.foreground)return;
        ApkTransfer.Job j=ApkTransfer.prepared(record(a).getString("sha",""));
        if(j==null || !j.delta || !DEFERRED.equals(status(j)))return;
        if(!allowed(a) || Build.VERSION.SDK_INT<31){
            review(a,allowed(a)?MANUAL:PERMISSION);
            return;
        }
        begin(j,true);
    }

    // Invoked after an explicitly requested foreground installation has been reverified.
    static synchronized void now(MainActivity a,String sha){
        ApkTransfer.Job j=ApkTransfer.prepared(sha);
        if(j==null || a!=visible() || submitted(j)){
            a.installFeedback("later","请回到版本更新，核对安装状态再继续");return;
        }
        String phase=status(j);
        try{
            if(!allowed(a)){
                if(!write(j,PERMISSION,false))throw new IOException();
                a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+a.getPackageName())));
                a.installFeedback("permission","请按系统提示操作，返回后点「继续安装」");
                return;
            }
            SharedPreferences s=record(a);
            if(CONFIRM.equals(phase) && pendingAction!=null && s.getString("id","").equals(pendingId)){
                open(a,pendingAction);
                return;
            }
            // A lost confirmation cannot be reconstructed from disk. Re-use the verified
            // self APK only on this new user gesture and ask the system UI explicitly.
            if(!j.delta||Build.VERSION.SDK_INT<31||CONFIRM.equals(phase)||MANUAL.equals(phase)||OPENED.equals(phase)){
                if(CONFIRM.equals(phase))releaseWaiting(a);
                if(!write(j,MANUAL,false))throw new IOException();
                Intent view=new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(Uri.parse("content://"+a.getPackageName()+".files/update.apk"),
                                    "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                open(a,view);
                return;
            }
            begin(j,false);
        }catch(Exception failure){
            a.installFeedback("later","系统安装界面未打开，已保留安装包");
        }
    }

    private static void open(MainActivity a,Intent confirm){
        if(a!=visible())throw new IllegalStateException();
        a.startActivity(confirm);
        pendingAction=null;pendingId=null;
        record(a).edit().putString("phase",OPENED).putBoolean("exit",false).apply();
        notices(a).cancel(REVIEW);
        ApkTransfer.dismissed(a);
        a.installFeedback("opened","请在系统界面确认安装");
    }

    private static void begin(ApkTransfer.Job j,boolean exit){
        Context c=j.app;
        try{
            if(!j.delta||j.versionCode<=j.installedCode||!j.validCache()||!write(j,PREPARING,exit))
                throw new IOException();
            staging=true;
            c.startForegroundService(new Intent(c,UpdateInstall.class).putExtra("sha",j.sha));
            ApkTransfer.dismissed(c);
        }catch(Exception failure){
            staging=false;
            if(same(record(c),j))review(c,MANUAL);
            else if(!exit && user.get()!=null)user.get().installFeedback("later","更新状态未保存，请重试");
        }
    }

    @Override public IBinder onBind(Intent intent){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int id){
        String sha=intent==null?null:intent.getStringExtra("sha");
        ApkTransfer.Job j=ApkTransfer.prepared(sha);
        try{
            if(j==null || !PREPARING.equals(status(j)) || !staging)throw new IOException();
            startForeground(WORK,notice(this,"灵搭 "+j.version,"正在核验并提交系统安装",true),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            new Thread(()->stage(j,id),"lingda-self-update").start();
        }catch(Exception denied){
            staging=false;
            if(PREPARING.equals(record(this).getString("phase","")))review(this,MANUAL);
            stopSelfResult(id);
        }
        return START_NOT_STICKY;
    }

    private void stage(ApkTransfer.Job j,int startId){
        PackageInstaller installer=getPackageManager().getPackageInstaller();
        int sid=-1;
        boolean committed=false;
        try{
            if(Build.VERSION.SDK_INT<31||!allowed(this)||!j.delta||j.targetSize!=j.dst.length()||
                    ApkTransfer.verifyReady(this,j.sha)!=null)throw new IOException();
            PackageInstaller.SessionParams options=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            options.setAppPackageName(getPackageName());
            options.setSize(j.targetSize);
            options.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            sid=installer.createSession(options);
            String action=getPackageName()+".UPDATE."+UUID.randomUUID();
            SharedPreferences store=record(this);
            if(!same(store,j)||!store.edit().putString("id",action).putInt("session",sid).commit())
                throw new IOException();
            try(PackageInstaller.Session session=installer.openSession(sid)){
                MessageDigest hash=MessageDigest.getInstance("SHA-256");
                long count=0;
                try(InputStream in=new FileInputStream(j.dst);
                    OutputStream out=session.openWrite("base.apk",0,j.targetSize)){
                    byte[] buf=new byte[128*1024];
                    for(int n;(n=in.read(buf))!=-1;){
                        count+=n;
                        if(count>j.targetSize)throw new IOException();
                        hash.update(buf,0,n);
                        out.write(buf,0,n);
                    }
                    session.fsync(out);
                }
                if(count!=j.targetSize||!j.sha.equalsIgnoreCase(ApkGuard.hex(hash.digest()))||
                        !j.validCache()||!allowed(this)||!same(store,j)||
                        getPackageManager().getPackageInfo(getPackageName(),0).versionCode!=j.installedCode)
                    throw new IOException();
                // The system must add status extras. Bind the mutable callback to a
                // non-exported component, a random action and this exact session.
                Intent callback=new Intent(this,Result.class).setAction(action);
                PendingIntent result=PendingIntent.getBroadcast(this,sid,callback,
                    PendingIntent.FLAG_MUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
                if(!store.edit().putString("phase",SENT).commit())throw new IOException();
                session.commit(result.getIntentSender());
                committed=true;
            }
        }catch(Exception failure){
            if(!committed){
                abandon(this,sid);
                if(same(record(this),j))review(this,MANUAL);
            }
        }finally{
            staging=false;
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelfResult(startId);
        }
    }

    private static Notification notice(Context c,String title,String text,boolean ongoing){
        NotificationManager manager=notices(c);
        Notification.Builder b=new Notification.Builder(c);
        if(Build.VERSION.SDK_INT>=26){
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,"安装更新",NotificationManager.IMPORTANCE_LOW));
            b.setChannelId(CHANNEL);
        }
        Intent i=new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if(ongoing||record(c).contains("sha"))i.setAction(ApkTransfer.OPEN_UPDATE);
        return b.setContentTitle(title).setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setOnlyAlertOnce(true).setOngoing(ongoing).setAutoCancel(!ongoing)
            .setContentIntent(PendingIntent.getActivity(c,REVIEW,i,
                PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT)).build();
    }

    private static void post(Context c,String title,String message){
        try{
            if(notices(c).areNotificationsEnabled())notices(c).notify(REVIEW,notice(c,title,message,false));
        }catch(RuntimeException denied){/* A single foreground reminder remains available. */}
    }
    private static String classify(int code){
        switch(code){
            case PackageInstaller.STATUS_FAILURE_STORAGE: return "storage";
            case PackageInstaller.STATUS_FAILURE_CONFLICT: return "conflict";
            case PackageInstaller.STATUS_FAILURE_BLOCKED: return "blocked";
            case PackageInstaller.STATUS_FAILURE_INVALID: return "invalid";
            case PackageInstaller.STATUS_FAILURE_ABORTED: return "aborted";
            case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE: return "incompatible";
            default: return "other";
        }
    }

    private static synchronized void review(Context c,String phase){
        review(c,phase,"");
    }
    private static synchronized void review(Context c,String phase,String failure){
        SharedPreferences prefs=record(c);
        if(!prefs.contains("sha"))return;
        prefs.edit().putString("phase",phase).putString("failure",failure).commit();
        String detail=PERMISSION.equals(phase)?"需要系统安装授权，点按回到更新页":
            CONFIRM.equals(phase)?"等待系统确认，点按回到更新页":"安装未完成，已保留安装包";
        MainActivity a=visible();
        if(a!=null && !prefs.getBoolean("exit",false))a.installFeedback("later",detail);
        else post(c,"灵搭 "+prefs.getString("tag","")+" 待安装",detail);
    }

    // Never treat a commit, a callback or an opened installer as the installed version.
    private static boolean confirmVersion(Context c){
        SharedPreferences p=record(c);
        if(!p.contains("sha"))return false;
        try{
            PackageInfo now=c.getPackageManager().getPackageInfo(c.getPackageName(),0);
            if(p.getInt("base",-1)==now.versionCode)return false;
            boolean installed=now.versionCode==p.getInt("target",-1)&&
                c.getPackageName().equals(p.getString("package",""))&&now.versionName.equals(p.getString("tag",""));
            boolean notify=installed&&!p.getBoolean("exit",false);
            pendingAction=null;pendingId=null;
            p.edit().clear().commit();
            ApkTransfer.dismissed(c);notices(c).cancel(REVIEW);
            if(notify&&!ApkTransfer.foreground)post(c,"灵搭已更新至 "+now.versionName,"点按打开新版");
            return true;
        }catch(Exception unavailable){return false;}
    }

    static synchronized void recover(Context c){
        if(confirmVersion(c)||staging)return;
        SharedPreferences p=record(c);
        String state=p.getString("phase","");
        int sid=p.getInt("session",-1);
        if(PREPARING.equals(state)){
            abandon(c,sid);
            review(c,MANUAL);
        }else if(SENT.equals(state)){
            try{
                if(sid<0||c.getPackageManager().getPackageInstaller().getSessionInfo(sid)==null)review(c,MANUAL);
            }catch(Exception ignored){/* Recheck the actual package on the next foreground transition. */}
        }
    }

    public static final class Result extends BroadcastReceiver {
        @Override public void onReceive(Context c,Intent result){
            synchronized(UpdateInstall.class){
                if(Intent.ACTION_MY_PACKAGE_REPLACED.equals(result.getAction())){
                    confirmVersion(c);return;
                }
                SharedPreferences p=record(c);
                if(!p.contains("id")||!p.getString("id","").equals(result.getAction())||
                        p.getInt("session",-1)!=result.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-2)||
                        !c.getPackageName().equals(p.getString("package","")))return;
                int code=result.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
                if(confirmVersion(c))return;
                if(code==PackageInstaller.STATUS_PENDING_USER_ACTION){
                    if(!SENT.equals(p.getString("phase","")))return;
                    Intent confirm=result.getParcelableExtra(Intent.EXTRA_INTENT);
                    if(confirm==null){abandon(c,p.getInt("session",-1));review(c,MANUAL);return;}
                    MainActivity a=visible();
                    if(!p.getBoolean("exit",false)&&a!=null){
                        try{open(a,confirm);return;}catch(RuntimeException unavailable){/* Wait for user action. */}
                    }
                    pendingAction=confirm;pendingId=result.getAction();
                    review(c,CONFIRM);
                }else if(code!=PackageInstaller.STATUS_SUCCESS){
                    pendingAction=null;pendingId=null;
                    review(c,MANUAL,classify(code));
                }
            }
        }
    }
}
