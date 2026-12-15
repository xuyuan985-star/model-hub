package app.modelhub;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import app.modelhub.phone.core.PhoneCore;

/** Java adaptation of DSH Go DshService's task-scoped notification actions.
 * Only an explicit cross-app run owns this service. A lookup never starts it. */
public final class PhoneTaskService extends BroadcastReceiver {
    private static PhoneTaskService active;
    private final AgentAccService service;
    private final String action;
    private boolean paused;
    private int step, stage;
    private static final String[] STAGES = {"准备执行", "分析结果", "执行操作", "等待确认"};
    private PhoneTaskService(AgentAccService service, String id) {
        this.service = service;
        action = service.getPackageName() + ".PHONE_TASK." + id;
    }
    private static final int ID = 3021;
    private static final String CHANNEL = "phone_tasks";
    private static volatile String owner;
    static volatile boolean cancelled;

    static synchronized boolean begin(Context context) {
        AgentAccService service = AgentAccService.connected();
        if (service == null) return false;
        end(context);
        String id = java.util.UUID.randomUUID().toString();
        PhoneTaskService task = new PhoneTaskService(service, id);
        owner = id;
        cancelled = false;
        active = task;
        try {
            // DSH Go NotificationGate: a fresh receiver and random action for this task only.
            IntentFilter filter = new IntentFilter(task.action);
            if (Build.VERSION.SDK_INT >= 33)
                service.registerReceiver(task, filter, Context.RECEIVER_NOT_EXPORTED);
            else service.registerReceiver(task, filter);
            task.present(false);
            return true;
        } catch (RuntimeException e) {
            android.util.Log.w("ModelHub", "Phone task notification: " + e.getClass().getSimpleName());
            end(context);
            return false;
        }
    }

    static synchronized void end(Context context) {
        if (active == null) return;
        PhoneTaskService task = active;
        active = null;
        owner = null;
        try { task.service.unregisterReceiver(task); } catch (IllegalArgumentException ignored) {}
        task.service.stopForeground(Service.STOP_FOREGROUND_REMOVE);
    }

    static synchronized void cancel(Context context) {
        cancelled = true;
        end(context);
    }

    static boolean owns(Intent intent) {
        String id = owner;
        return id != null && intent != null && intent.getData() != null
                && "phone-task".equals(intent.getData().getScheme())
                && id.equals(intent.getData().getSchemeSpecificPart());
    }

    private PendingIntent button(String choice) {
        Intent i = new Intent(action).setPackage(service.getPackageName()).putExtra("choice", choice);
        return PendingIntent.getBroadcast(service, choice.hashCode(), i,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification notification(String id, boolean paused) {
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = service.getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "手机助手", NotificationManager.IMPORTANCE_LOW));
            b = new Notification.Builder(service, CHANNEL);
        } else b = new Notification.Builder(service);
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.setSmallIcon(android.R.drawable.ic_dialog_info).setOngoing(true).setOnlyAlertOnce(true)
                .setContentTitle(paused ? "手机助手已暂停" : "手机助手正在执行任务")
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setShowWhen(false)
                .setContentText((step > 0 ? "第 " + step + " 步 · " : "")
                        + (paused ? "已暂停" : STAGES[stage]) + " · 点按返回 AI 工作")
                .setContentIntent(PendingIntent.getActivity(service, 0, new Intent(service, MainActivity.class)
                        .setData(Uri.fromParts("phone-task", id, null)).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE))
                .addAction(0, paused ? "继续" : "暂停", button(paused ? "resume" : "pause"))
                .addAction(0, "停止", button("stop")).build();
    }

    private void present(boolean paused) {
        this.paused = paused;
        service.startForeground(ID, notification(owner, paused));
    }

    static synchronized boolean visible(Context context) {
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm == null || !nm.areNotificationsEnabled()) return false;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = nm.getNotificationChannel(CHANNEL);
                if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
            }
            return true;
        } catch (RuntimeException ignored) { return false; }
    }

    // Coarse status only. The lock screen must never receive app names or screen text.
    static synchronized void progress(int step, int stage) {
        if (active == null || stage < 0 || stage >= STAGES.length || step < 0 || step > 9999) return;
        if (active.step == step && active.stage == stage) return;
        active.step = step;
        active.stage = stage;
        sync(active.paused);
    }

    static synchronized void sync(boolean paused) {
        if (active == null) return;
        active.paused = paused;
        if (!visible(active.service)) return;
        try {
            active.service.getSystemService(NotificationManager.class).notify(ID, active.notification(owner, paused));
        } catch (RuntimeException ignored) { /* In-chat controls remain available. */ }
    }

    @Override public void onReceive(Context context, Intent intent) {
        synchronized (PhoneTaskService.class) {
            if (active != this || !action.equals(intent.getAction())) return;
            String choice = intent.getStringExtra("choice");
            PhoneCore core = PhoneCore.instance(service);
            if ("stop".equals(choice)) {
                cancel(service);
                core.requestStop("user");
            } else if ("pause".equals(choice) || "resume".equals(choice)) {
                boolean paused = "pause".equals(choice);
                core.pauseTask(paused);
                sync(paused);
            }
        }
    }
}
