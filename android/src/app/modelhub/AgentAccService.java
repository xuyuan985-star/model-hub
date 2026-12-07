package app.modelhub;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;

/**
 * 本机 Agent 辅助服务：
 * 1) 当用户在模型行情内触发「交给外部 App 执行」时，识别目标包窗口出现，自动将预设文本填进输入框并点击发送；
 * 2) 若开启悬浮窗权限，则在屏幕侧边显示「回传模型行情」悬浮胶囊，一键把目标页面最新回复（或剪贴板）带回对话页。
 */
public class AgentAccService extends AccessibilityService {
    private static AgentAccService instance = null;
    private static String pendingPkg = "";
    private static String pendingText = "";
    private static long pendingUntil = 0L;
    private static int injectStage = 0; // 0=idle, 1=wait input, 2=sent

    private final Handler handler = new Handler(Looper.getMainLooper());
    private View overlayView = null;

    public static boolean isConnected() {
        return instance != null;
    }

    public static void scheduleDispatch(String pkg, String text) {
        pendingPkg = pkg == null ? "" : pkg;
        pendingText = text == null ? "" : text;
        pendingUntil = System.currentTimeMillis() + 20000L;
        injectStage = 1;
        if (instance != null) {
            instance.showOverlayBar(pendingPkg);
        }
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        AccessibilityServiceInfo info = getServiceInfo();
        if (info != null) {
            info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED | AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED;
            info.feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC;
            info.flags = AccessibilityServiceInfo.DEFAULT
                    | AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                    | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
            info.notificationTimeout = 150;
            setServiceInfo(info);
        }
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || injectStage != 1) return;
        if (System.currentTimeMillis() > pendingUntil) {
            injectStage = 0;
            return;
        }
        CharSequence pkgCs = event.getPackageName();
        String pkg = pkgCs == null ? "" : pkgCs.toString();
        if (pendingPkg.isEmpty() || !pendingPkg.equals(pkg)) return;

        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        try {
            AccessibilityNodeInfo edit = findEditable(root);
            if (edit != null) {
                Bundle args = new Bundle();
                args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, pendingText);
                boolean ok = edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
                if (ok) {
                    injectStage = 2;
                    handler.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            tryClickSend();
                        }
                    }, 260);
                }
            }
        } catch (Throwable ignored) {
        } finally {
            try { root.recycle(); } catch (Throwable ignored) {}
        }
    }

    private void tryClickSend() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        try {
            AccessibilityNodeInfo btn = findSendButton(root);
            if (btn != null && btn.isClickable()) {
                btn.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            }
        } catch (Throwable ignored) {
        } finally {
            try { root.recycle(); } catch (Throwable ignored) {}
        }
    }

    private AccessibilityNodeInfo findEditable(AccessibilityNodeInfo node) {
        if (node == null) return null;
        if (node.isEditable() && node.isVisibleToUser()) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo ch = node.getChild(i);
            if (ch == null) continue;
            AccessibilityNodeInfo hit = findEditable(ch);
            if (hit != null) return hit;
        }
        return null;
    }

    private AccessibilityNodeInfo findSendButton(AccessibilityNodeInfo root) {
        String[] keys = new String[] { "发送", "Send", "提交", "提问" };
        for (String k : keys) {
            List<AccessibilityNodeInfo> list = root.findAccessibilityNodeInfosByText(k);
            if (list != null) {
                for (AccessibilityNodeInfo n : list) {
                    if (n != null && n.isVisibleToUser() && (n.isClickable() || (n.getParent() != null && n.getParent().isClickable()))) {
                        return n.isClickable() ? n : n.getParent();
                    }
                }
            }
        }
        return findSendByDesc(root);
    }

    private AccessibilityNodeInfo findSendByDesc(AccessibilityNodeInfo node) {
        if (node == null) return null;
        CharSequence cd = node.getContentDescription();
        if (cd != null && node.isVisibleToUser() && node.isClickable()) {
            String s = cd.toString().toLowerCase();
            if (s.contains("send") || s.contains("发送")) return node;
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo hit = findSendByDesc(node.getChild(i));
            if (hit != null) return hit;
        }
        return null;
    }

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
                    backBtn.setText("↩ 回传模型行情");
                    backBtn.setTextColor(Color.WHITE);
                    backBtn.setTextSize(13f);
                    backBtn.setOnClickListener(new View.OnClickListener() {
                        @Override
                        public void onClick(View v) {
                            String txt = captureLastReplyText();
                            if (txt != null && !txt.isEmpty()) {
                                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Agent回复", txt));
                                MainActivity.pendingAgentReturn = txt;
                            }
                            android.content.Intent i = new android.content.Intent(AgentAccService.this, MainActivity.class);
                            i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK | android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP);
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
                    Toast.makeText(AgentAccService.this, "悬浮回传启动失败", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private String captureLastReplyText() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "";
        StringBuilder sb = new StringBuilder();
        try {
            collectLongTexts(root, sb);
        } catch (Throwable ignored) {
        } finally {
            try { root.recycle(); } catch (Throwable ignored) {}
        }
        return sb.toString().trim();
    }

    private void collectLongTexts(AccessibilityNodeInfo node, StringBuilder sb) {
        if (node == null || !node.isVisibleToUser()) return;
        CharSequence t = node.getText();
        if (t != null && !node.isEditable()) {
            String s = t.toString().trim();
            if (s.length() >= 8) {
                if (sb.length() > 0) sb.append("\n");
                sb.append(s);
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

    @Override
    public void onInterrupt() {
        removeOverlayBar();
    }

    @Override
    public void onDestroy() {
        removeOverlayBar();
        if (instance == this) instance = null;
        super.onDestroy();
    }
}
