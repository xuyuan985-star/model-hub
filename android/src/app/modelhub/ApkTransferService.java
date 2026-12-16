package app.modelhub;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;

/** A transfer is started by a visible update action. The service never creates a task on restart. */
public final class ApkTransferService extends Service {
    private static final int ID = 3119;
    private static final String CHANNEL = "apk_transfer", PAUSE = "app.modelhub.PAUSE_TRANSFER";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long token;
    private int lastStart;
    private boolean promoted;
    private NotificationManager manager;

    static void launch(Context app, long token) {
        Intent intent = new Intent(app, ApkTransferService.class).putExtra("job", token);
        if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(intent);
        else app.startService(intent);
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        manager = (NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "更新下载进度", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
        }
    }

    private Notification notice(ApkTransfer.Job job) {
        Notification.Builder b = new Notification.Builder(this);
        if (Build.VERSION.SDK_INT >= 26) b.setChannelId(CHANNEL);
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        Intent open = new Intent(this, MainActivity.class).setAction(ApkTransfer.OPEN_UPDATE)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        b.setSmallIcon(android.R.drawable.stat_sys_download).setOnlyAlertOnce(true).setOngoing(true)
                .setCategory(Notification.CATEGORY_PROGRESS).setShowWhen(false)
                .setContentIntent(PendingIntent.getActivity(this, ID, open, flags));
        long total = job == null ? 0 : job.expected;
        int percent = total > 0 ? (int)Math.min(100, 100 * job.downloaded / total) : 0;
        String label = job != null && job.delta ? "增量包" : "安装包";
        b.setContentTitle(job == null ? "灵搭更新" : "灵搭 " + job.version + " · " + label)
                .setProgress(100, percent, total == 0);
        if (job != null) {
            String text;
            switch (job.phase) {
                case "checkingBase": text = "核对本机版本"; break;
                case "restoring": text = "正在还原安装包"; break;
                case "verifying": text = "正在校验安装包"; break;
                case "downloading": text = "正在下载"; break;
                default: text = "准备更新";
            }
            b.setContentText((job.cancel ? "正在保存进度" : text) + (total > 0 ? " · 已下载 " + percent + "%" : ""));
            Intent pause = new Intent(this, ApkTransferService.class).setAction(PAUSE).putExtra("job", job.token);
            b.addAction(android.R.drawable.ic_media_pause, "暂停",
                    PendingIntent.getService(this, (int)job.token, pause, flags));
        }
        return b.build();
    }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        lastStart = id;
        long request = i == null ? 0 : i.getLongExtra("job", 0);
        if (i != null && PAUSE.equals(i.getAction())) {
            ApkTransfer.pause(request);
            if (!promoted) stopSelfResult(id);
            return START_NOT_STICKY;
        }
        ApkTransfer.Job job = ApkTransfer.live(request);
        try {
            Notification n = notice(job);
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(ID, n);
            promoted = true;
        } catch (RuntimeException denied) {
            ApkTransfer.blocked(request);
            stopSelfResult(id);
            return START_NOT_STICKY;
        }
        if (job != null) {
            token = request;
            ApkTransfer.runInService(job);
        }
        handler.removeCallbacks(tick);
        handler.post(tick);
        return START_NOT_STICKY;
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            ApkTransfer.Job job = ApkTransfer.live(token);
            if (job == null) {
                if (stopSelfResult(lastStart)) {
                    stopForeground(STOP_FOREGROUND_REMOVE);
                    promoted = false;
                }
                return;
            }
            try { if (manager.areNotificationsEnabled()) manager.notify(ID, notice(job)); }
            catch (RuntimeException ignored) { /* In-app progress and controls remain available. */ }
            handler.postDelayed(this, 900);
        }
    };

    @Override public void onTimeout(int id, int type) {
        ApkTransfer.pause(token);
        stopSelf();
    }
    @Override public void onDestroy() {
        handler.removeCallbacks(tick);
        ApkTransfer.pause(token);
        if (promoted) stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
