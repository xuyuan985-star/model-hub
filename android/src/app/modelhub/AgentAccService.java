package app.modelhub;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import app.modelhub.phone.a11y.ControlOverlay;
import app.modelhub.phone.a11y.PhoneA11yDriver;
import app.modelhub.phone.a11y.PhoneA11yGate;
import app.modelhub.phone.a11y.PhoneA11ySystem;
import app.modelhub.phone.a11y.ScreenMask;
import app.modelhub.phone.a11y.SensitiveWords;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneRegistry;
import app.modelhub.phone.core.PhoneTasks;

/**
 * 本机 Agent 辅助服务：
 * 1) 手机操控的原生入口：服务连上时装配无障碍驱动、悬浮确认闸、系统动作，写进 PhoneRegistry；
 * 2) 熄屏时停掉正在跑的任务；
 * 3) 保留「回传灵搭」悬浮条：用户点它才读屏并把回复带回对话页。
 * 不再替任何 App 填字或点发送——写操作只走工具层的安全闸（PhoneSafetyGate）。
 */
public class AgentAccService extends AccessibilityService {
    private static volatile AgentAccService instance = null;

    static AgentAccService connected() { return instance; }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private View overlayView = null;

    private ControlOverlay control = null;
    private PhoneA11yGate gate = null;
    private PhoneA11yDriver driver = null;
    private boolean receiverRegistered = false;

    private final BroadcastReceiver screenOffReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            stopForScreenOff();
        }
    };

    static void showProgress(long owner, int step, int stage, String action) {
        AgentAccService service = instance;
        if (service == null) return;
        service.handler.post(() -> {
            PhoneTasks tasks = tasksOf(PhoneCore.instance(service));
            if (service == instance && service.control != null && tasks != null
                    && tasks.isActive() && owner == tasks.taskId()) {
                service.control.setProgress(owner, step, stage, action,
                        "com.android.bbkcalculator".equals(tasks.app()));
            }
        });
    }

    public static boolean isConnected() {
        return instance != null;
    }

    /**
     * 旧入口：只显示「回传灵搭」悬浮条，不再往目标 App 里填字或点发送。
     * 保留这个签名是为了让 MainActivity 的调用点继续编译。
     */
    public static void scheduleDispatch(String pkg, String text) {
        if (instance != null) {
            instance.showOverlayBar(pkg);
        }
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        if(driver!=null)disconnectTask();
        instance = this;
        configureServiceInfo();
        teardown();

        final ControlOverlay overlay = new ControlOverlay(this);
        final PhoneA11yGate newGate = new PhoneA11yGate(overlay);
        final PhoneA11yDriver newDriver = new PhoneA11yDriver(this, newGate, getPackageName());
        overlay.setListener(new ControlOverlay.Listener() {
            @Override
            public void onStop() {
                // R4-P0-1：停止键在主线程被点，不能等 PhoneCore 的锁；改调 core 新增的无锁 requestStop。
                PhoneTaskService.cancel(AgentAccService.this);
                PhoneCore.instance(AgentAccService.this).requestStop("user");
            }

            @Override
            public void onPause(boolean paused) {
                PhoneCore core = PhoneCore.instance(AgentAccService.this);
                PhoneTasks tasks = tasksOf(core);
                if (tasks == null || !tasks.isActive()) return;
                core.pauseTask(paused);
                PhoneTaskService.sync(paused);
            }

            @Override
            public boolean onSteer(long owner, String text) {
                PhoneTasks tasks = tasksOf(PhoneCore.instance(AgentAccService.this));
                return tasks != null && tasks.steer(owner, text);
            }
        });

        control = overlay;
        gate = newGate;
        driver = newDriver;
        PhoneRegistry.driver = newDriver;
        PhoneRegistry.gate = newGate;
        PhoneRegistry.system = new PhoneA11ySystem(this);
        // R4-P1-3：告诉工具层悬浮确认卡能不能画出来；没有悬浮窗权限时它继续走网页 confirmId 通道。
        PhoneRegistry.overlayReady = overlay.available();

        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(screenOffReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(screenOffReceiver, filter);
        }
        receiverRegistered = true;
    }

    private void configureServiceInfo() {
        AccessibilityServiceInfo info = getServiceInfo();
        if (info == null) return;
        info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                | AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
                | AccessibilityEvent.TYPE_WINDOWS_CHANGED
                | AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED
                | AccessibilityEvent.TYPE_VIEW_TEXT_SELECTION_CHANGED
                | AccessibilityEvent.TYPE_VIEW_SCROLLED;
        info.feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC;
        // R3-P2-12：只加不覆盖——canPerformGestures / canTakeScreenshot / flagInputMethodEditor 由 XML 提供，
        // 整体赋值会把它们抹掉。
        info.flags |= AccessibilityServiceInfo.DEFAULT
                | AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        info.notificationTimeout = 0;
        setServiceInfo(info);
    }

    /** 熄屏：停任务、收悬浮层。 */
    private void stopForScreenOff() {
        PhoneTaskService.cancel(this);
        String reason = "屏幕关闭了";
        try {
            PhoneTasks tasks = tasksOf(PhoneCore.instance(this));
            if (tasks != null) tasks.stop(reason, PhoneTasks.StopSource.SCREEN_OFF);
        } catch (Throwable t) {
            // 工具层没起来时也要把悬浮层收掉。
            // R4-P3-12：熄屏停任务失败要留痕，不能静默吞掉。
            Log.w("ModelHub", "熄屏停任务失败：" + t);
        }
        if (gate != null) {
            gate.stopAll(reason);
            gate.onTask(false, reason, false);
        }
    }

    /**
     * R4-P1-4：取任务状态机。core 已补 public PhoneTasks tasks() 访问器，
     * 这里不再反射读私有字段（一开混淆，暂停 / 插话 / 熄屏停任务会全部静默失效）。
     */
    private static PhoneTasks tasksOf(PhoneCore core) {
        if (core == null) return null;
        try {
            return core.tasks();
        } catch (Throwable t) {
            // 取任务态失败要留痕。
            Log.w("ModelHub", "tasksOf 失败：" + t);
            return null;
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        if (driver != null && event.getPackageName() != null) {
            boolean own=getPackageName().contentEquals(event.getPackageName());
            if (!own) driver.onUiChange();
            // A return to a real Lingda Activity breaks an external observation,
            // even if Android restores the same external window ID a moment later.
            // Our accessibility approval cards and progress bubble do not.
            if (event.getEventType()==AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
                    (!own || (event.getClassName()!=null && event.getClassName().toString().endsWith("Activity"))))
                driver.onForegroundEvent(event.getPackageName().toString(),event.getWindowId());
        }
        if (event.getEventType() == AccessibilityEvent.TYPE_WINDOWS_CHANGED && driver != null) driver.onWindowsChange();
        if (event.getEventType() == AccessibilityEvent.TYPE_WINDOWS_CHANGED && control != null) {
            control.onWindowsChanged();
            // 窗口状态变化时同步确认卡可用性。
            PhoneRegistry.overlayReady = control.available();
        }
    }

    @Override
    public void onInterrupt() {
        // 系统要求打断反馈，不等于停任务。
    }

    @Override
    public boolean onUnbind(Intent intent) {
        disconnectTask();
        teardown();
        return super.onUnbind(intent);
    }

    /** End the original task before releasing the driver. Reconnecting never revives queued writes. */
    private void disconnectTask() {
        if(instance!=this)return;
        instance=null;
        PhoneTaskService.cancel(this);
        PhoneTasks tasks=tasksOf(PhoneCore.instance(this));
        if(tasks!=null && tasks.isActive())
            tasks.stop("无障碍服务已断开，已停止本轮操作。请重新开启后发起新任务。", PhoneTasks.StopSource.ENVIRONMENT);
        if(gate!=null)gate.stopAll("无障碍服务已断开");
    }

    @Override
    public void onDestroy() {
        disconnectTask();
        teardown();
        removeOverlayBar();
        super.onDestroy();
    }

    /** 幂等：服务重连、解绑、销毁都会走一遍。 */
    private void teardown() {
        if (receiverRegistered) {
            try {
                unregisterReceiver(screenOffReceiver);
            } catch (Throwable t) {
                // 已经注销过。
                // R3-P3-12：注销失败留痕。
                Log.w("ModelHub", "注销熄屏广播失败：" + t);
            }
            receiverRegistered = false;
        }
        // R3-P2-13：先收悬浮层（它的视图清理是 post 到主线程的），再清主线程队列。
        if (gate != null) {
            gate.destroy();
            gate = null;
        }
        handler.removeCallbacksAndMessages(null);
        // R4-P1-3：悬浮层已收，工具层必须退回网页 confirmId 通道（PhoneRegistry.clear() 不动这个字段）。
        if(PhoneRegistry.driver==driver){
            PhoneRegistry.overlayReady = false;
            PhoneRegistry.clear();
        }
        if (driver != null) {
            driver.close();
            driver = null;
        }
        control = null;
    }

    // ------------------------------------------------------------------ 回传悬浮条

    private void showOverlayBar(String targetPkg) {
        if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this)) return;
        handler.post(new Runnable() {
            @Override
            public void run() {
                try {
                    removeOverlayBar();
                    WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
                    if (wm == null) return;
                    LinearLayout box = new LinearLayout(AgentAccService.this);
                    box.setOrientation(LinearLayout.HORIZONTAL);
                    box.setBackgroundColor(Color.parseColor("#E6191F2B"));
                    int pad = (int) (10 * getResources().getDisplayMetrics().density);
                    box.setPadding(pad * 2, pad, pad * 2, pad);

                    TextView backBtn = new TextView(AgentAccService.this);
                    backBtn.setText(AppLanguage.text("↩ 回传灵搭", "↩ Send to Lingda"));
                    backBtn.setTextColor(Color.WHITE);
                    backBtn.setTextSize(13f);
                    backBtn.setOnClickListener(new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            // SEC-02：MainActivity.onResume 的闸要「来源包名 + 网页里授权过」两个条件同时成立才注入，
                            // 这里以前只写 pendingAgentReturn、没写包名，白名单会 100% 拦下所有回传。
                            String srcPkg = (targetPkg == null || targetPkg.isEmpty()) ? currentPackage() : targetPkg;
                            if (srcPkg == null || srcPkg.isEmpty() || !MainActivity.isAgentReturnAllowed(srcPkg)) {
                                Toast.makeText(AgentAccService.this, AppLanguage.text("这段屏幕文字来自没在网页里授权过的应用，已放弃回传", "This app is not authorized. Nothing was sent."), Toast.LENGTH_SHORT).show();
                                return;
                            }
                            String txt = captureLastReplyText(srcPkg);
                            if (txt != null && !txt.isEmpty()) {
                                // R3-N18：不再写系统剪贴板（别的 App 都读得到），只走 MainActivity 的包名白名单 + 脱敏注入。
                                MainActivity.pendingAgentReturnPackage = srcPkg;
                                MainActivity.pendingAgentReturn = txt;
                            } else {
                                Toast.makeText(AgentAccService.this, AppLanguage.text("没读到可回传的正文（屏幕上全是密码 / 验证码类文字，或还没回复）", "No message to return. Passwords and verification codes are excluded."), Toast.LENGTH_SHORT).show();
                                return;
                            }
                            Intent i = new Intent(AgentAccService.this, MainActivity.class);
                            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                            startActivity(i);
                            removeOverlayBar();
                        }
                    });

                    TextView closeBtn = new TextView(AgentAccService.this);
                    closeBtn.setText("  ✕");
                    closeBtn.setTextColor(Color.parseColor("#98A2B3"));
                    closeBtn.setTextSize(14f);
                    closeBtn.setOnClickListener(new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            removeOverlayBar();
                        }
                    });

                    box.addView(backBtn);
                    box.addView(closeBtn);

                    int type = Build.VERSION.SDK_INT >= 26
                            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                            : WindowManager.LayoutParams.TYPE_PHONE;
                    WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                            WindowManager.LayoutParams.WRAP_CONTENT,
                            WindowManager.LayoutParams.WRAP_CONTENT,
                            type,
                            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                            PixelFormat.TRANSLUCENT);
                    lp.gravity = Gravity.TOP | Gravity.END;
                    lp.x = 24;
                    lp.y = 220;
                    wm.addView(box, lp);
                    overlayView = box;
                } catch (Throwable t) {
                    Toast.makeText(AgentAccService.this, AppLanguage.text("悬浮回传启动失败", "Unable to show the floating button"), Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    /** 当前前台窗口的包名；拿不到返回空串（调用方按「没授权」处理）。 */
    private String currentPackage() {
        try {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null) return "";
            String p = "";
            try { CharSequence c = root.getPackageName(); if (c != null) p = c.toString(); } catch (Throwable ignored) {}
            try { root.recycle(); } catch (Throwable ignored) {}
            return p;
        } catch (Throwable ignored) {
            return "";
        }
    }

    /**
     * 抓当前窗口里够长的正文。
     * 只抓 expectPkg 这个包（授权过的是那个应用，不是后来切过去的任意应用）；
     * 密码框、输入框一律跳过，命中密码 / 验证码词的整行直接丢，身份证 / 银行卡先遮罩。
     * MainActivity.sanitizeAgentReturn 还会再过一遍同样的闸，这里是前置双保险。
     */
    private String captureLastReplyText(String expectPkg) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "";
        StringBuilder sb = new StringBuilder();
        try {
            CharSequence pk = root.getPackageName();
            String got = pk == null ? "" : pk.toString();
            if (expectPkg != null && !expectPkg.isEmpty() && !expectPkg.equals(got)) return "";
            collectLongTexts(root, sb);
        } catch (Throwable ignored) {
        } finally {
            try { root.recycle(); } catch (Throwable ignored) {}
        }
        return sb.toString().trim();
    }

    private void collectLongTexts(AccessibilityNodeInfo node, StringBuilder sb) {
        if (node == null || !node.isVisibleToUser()) return;
        if (sb.length() >= 4000) return;
        CharSequence t = node.getText();
        if (t != null && !node.isEditable() && !node.isPassword()) {
            String s = t.toString().trim();
            if (s.length() >= 8) {
                try {
                    if (SensitiveWords.secretHit(s, null, null) == null) {
                        if (sb.length() > 0) sb.append("\n");
                        sb.append(ScreenMask.mask(s));
                    }
                } catch (Throwable ignored) {
                }
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            collectLongTexts(node.getChild(i), sb);
        }
    }

    private void removeOverlayBar() {
        if (overlayView == null) return;
        try {
            WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
            if (wm != null) wm.removeView(overlayView);
        } catch (Throwable ignored) {
        }
        overlayView = null;
    }
}
