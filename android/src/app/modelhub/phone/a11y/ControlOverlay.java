package app.modelhub.phone.a11y;

import app.modelhub.AppLanguage;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Path;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.view.inputmethod.InputMethodManager;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import app.modelhub.MainActivity;

/**
 * 悬浮控制岛：胶囊 ↔ 卡片 ↔ 小球三态，外加确认卡和屏幕边缘光带。
 * 任务由无障碍服务托管。确认卡挂载失败时交给应用内确认。
 */
public final class ControlOverlay {

    /** 控制岛上的用户动作往外送（工具层 / 网页层注册）。 */
    public interface Listener {
        void onStop();
        void onPause(boolean paused);
        boolean onSteer(long owner, String text);
    }

    private static final int CAPSULE_H_DP = 56;
    private static final int KEY_DP = 48;
    private static final int DISC_DP = 40;
    private static final int EDGE_DP = 12;
    private static final int GAP_DP = 12;
    private static final int BALL_DP = 48;
    private static final int SHADOW_DP = 10;
    private static final int CARD_W_DP = 304;
    private static final int CONFIRM_W_DP = 472;
    private static final int STEP_CAPACITY = 3;

    private static final long CARD_IDLE_MS = 8000L;
    private static final long ARM_MS = 600L;
    private static final long TICK_MS = 1000L;
    private static final long SHOW_WAIT_MS = 1500L;
    private static final long DEFAULT_CONFIRM_MS = 30000L;
    private static final long FOLD_TICK_MS = 500L;

    private static final String PREFS = "modelhub_phone_overlay";
    private static final String KEY_SIDE = "ball_side";
    private static final String KEY_FRACTION = "ball_fraction";

    private static final int SURFACE = 0xFC152126;
    private static final int INSET = 0xFF243439;
    private static final int MUTED = 0xFFADC0C3;
    private static final int TEXT = 0xFFF4FBF9;
    private static final int DANGER = 0xFFFF9B91;
    private static final int ACCENT = 0xFF85E5CB;
    private static final int AMBER = 0xFFFFCD86;

    private enum Form { CAPSULE, CARD, BALL }

    private final AccessibilityService service;
    private final Context context;
    private final WindowManager wm;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final float density;
    private long taskOwner;
    private String actionText = "";
    private TextView modeView, historyView;
    private final EdgeBeam beam;
    private final SharedPreferences prefs;

    private volatile Listener listener;
    private volatile boolean destroyed;
    private volatile boolean paused;
    private volatile boolean editing;
    private volatile boolean captureHidden;
    private volatile boolean active;
    private volatile boolean waived;
    private volatile String statusText = "";
    private boolean pausedForEdit;
    private volatile String subText = "";
    private volatile int imeTop = -1;
    private volatile int confirmTop = -1;

    private final List<String> steps = new ArrayList<String>();

    private Form form = Form.CAPSULE;
    private long lastTouchAt;
    // Moving a control creates real window events. Never let the idle timer
    // move Stop during input or just as the action receipt is shown.
    private volatile boolean inputActive;
    private volatile long inputFinished;
    void inputActive(boolean active) {
        if (!active) inputFinished = SystemClock.uptimeMillis();
        inputActive = active;
    }
    private boolean stopped;

    private LinearLayout capsule;
    private WindowManager.LayoutParams capsuleParams;
    private Glyph capsuleIcon;
    private TextView statusView;
    private TextView subView;
    private String receipt;
    private long receiptAt;
    private final Runnable clearReceipt = () -> {
        receipt=null;
        if (active && !destroyed && !paused && this.pendingConfirm==null && subView!=null)
            subView.setText(secondaryLine());
    };
    private Glyph pauseKey;
    private Glyph stopKey;

    private LinearLayout card;
    private WindowManager.LayoutParams cardParams;
    private EditText steerInput;

    private Glyph ball;
    private WindowManager.LayoutParams ballParams;
    private boolean ballTucked;
    private final BallDock ballDock = new BallDock();

    private FrameLayout confirmRoot;
    private WindowManager.LayoutParams confirmParams;
    private volatile Pending pendingConfirm;
    private Runnable confirmTick;

    private final Runnable foldTick = new Runnable() {
        @Override public void run() {
            if (destroyed || !active) return;
            long now = SystemClock.uptimeMillis();
            if (inputActive || now - inputFinished < 1500L) {
                main.postDelayed(this, FOLD_TICK_MS);
                return;
            }
            // Keep the Stop button and the last receipt visible even while
            // the model takes a long time. Only a user gesture tucks the pill.
            if (form == Form.CARD && !editing && pendingConfirm == null
                    && now - lastTouchAt >= CARD_IDLE_MS) {
                collapseToCapsule();
            }
            main.postDelayed(this, FOLD_TICK_MS);
        }
    };

    public ControlOverlay(AccessibilityService service) {
        this.service = service;
        this.context = service;
        this.wm = (WindowManager) service.getSystemService(Context.WINDOW_SERVICE);
        this.density = service.getResources().getDisplayMetrics().density;
        this.prefs = service.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        this.beam = new EdgeBeam(service, wm);
    }

    // ------------------------------------------------------------------ 状态

    public void setListener(Listener listener) {
        this.listener = listener;
    }

    public boolean paused() {
        return paused;
    }

    public boolean editing() {
        return editing;
    }

    public boolean available() {
        // DSH Go ControlOverlay.kt: this service owns TYPE_ACCESSIBILITY_OVERLAY.
        // addView still has to succeed; a failed presentation falls back to the app.
        return !destroyed && wm != null;
    }

    /** 只显示动作名称和步骤数，不展示用户的输入内容。 */
    public void setProgress(long owner, int step, int stage, String action, boolean calculator) {
        if (destroyed || !active) return;
        ballDock.setCalculator(calculator);
        if (owner!=taskOwner || stage==3) {
            main.removeCallbacks(clearReceipt);
            receipt=null;
            receiptAt=0;
        }
        taskOwner = owner;
        subText = step > 0 ? "灵搭  ·  第 " + step + AppLanguage.text(" 步", "") : AppLanguage.text("灵搭  ·  手机助手", "Lingda  ·  Phone assistant");
        if (stage == 2 && action != null && !action.isEmpty()) {
            actionText = "正在" + action;
            steps.add(String.format(java.util.Locale.ROOT, "%02d    %s", step, action));
            while (steps.size() > STEP_CAPACITY) steps.remove(0);
        } else if (stage == 1) actionText = step > 0 ? AppLanguage.text("核对操作结果", "Checking result") : AppLanguage.text("规划下一步", "Planning next step");
        else if (stage == 3) actionText = AppLanguage.text("等待你确认", "Awaiting approval");
        renderCapsule();
    }

    // Only accepted OS or view events reach this line. Keep the existing
    // non-capturing text slot and never move the overlay during a gesture.
    void onAccepted(long owner,String kind,int count,int dx,int dy) {
        if (owner<=0 || count<=0) return;
        final long at=SystemClock.uptimeMillis();
        final boolean move="move".equals(kind);
        final String arrow=Math.abs(dx)>=Math.abs(dy)?(dx>0?"→":"←"):(dy>0?"↓":"↑");
        post(() -> {
            if (destroyed || !active || owner!=taskOwner || paused || stopped || pendingConfirm!=null ||
                    SystemClock.uptimeMillis()-at>350 || subView==null || at<receiptAt) return;
            String text=move?AppLanguage.text("已移动 ","Moves ")+count+" · "+arrow:
                    "release".equals(kind)?AppLanguage.text("已松开 · 移动 "+count+" 次","Released · "+count+" moves"):
                    "scroll".equals(kind)?AppLanguage.text("已提交滚动","Scroll sent"):
                    "swipe".equals(kind)?AppLanguage.text("已派发滑动","Swipe sent"):
                    "long".equals(kind)?AppLanguage.text("已派发长按","Long press sent"):
                    AppLanguage.text("已提交点按","Tap sent");
            receiptAt=at;
            receipt=text;
            subView.setText(text);
            main.removeCallbacks(clearReceipt);
            main.postDelayed(clearReceipt,1250);
        });
    }

    private String secondaryLine() {
        if (paused) return AppLanguage.text("继续后再核对界面", "Resume to check the screen");
        if (receipt!=null && pendingConfirm==null) return receipt;
        return subText.isEmpty() ? AppLanguage.text("点左侧收起 · 点文字看详情", "Tap left to collapse or tap for details") : subText;
    }

    /** 免确认状态（卡片头部显示）。 */
    public void setWaived(boolean waived) {
        if (this.waived == waived) return;
        this.waived = waived;
        Pending pending = pendingConfirm;
        if (waived && !paused && pending != null && pending.ordinary && pending.resolve("approved")) {
            post(() -> closeConfirm(pending));
        }
        post(this::renderCapsule);
    }

    // ------------------------------------------------------------------ UserGate 面

    /** "approved" 仅请求重新核验刚刚修改的普通步骤授权。无法显示悬浮卡时返回 null。 */
    public String ask(String title, String body, String detail, long timeoutMs, boolean canAllowRound) {
        // 截图期间不在已采集的窗口遮罩之外新增确认卡。
        if (paused) return "cancel";
        if (captureHidden) return null;
        if (!available()) return null;
        if (Looper.myLooper() == Looper.getMainLooper()) return null;

        final Pending pending = new Pending(canAllowRound);
        Pending previous = pendingConfirm;
        pendingConfirm = pending;
        if (previous != null) previous.resolve("cancel");

        long wait = timeoutMs > 0 ? timeoutMs : DEFAULT_CONFIRM_MS;
        boolean shown = onMain(SHOW_WAIT_MS, new Runnable() {
            @Override public void run() {
                showConfirm(title, body, detail, pending, wait, canAllowRound);
            }
        });
        if (!shown) {
            pending.resolve(null);
            post(() -> closeConfirm(pending));
            return null;
        }
        String decision;
        try {
            decision = pending.await(wait + SHOW_WAIT_MS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            pending.resolve("cancel");
            decision = "cancel";
        }
        // R4-P1-3：只有窗口真的挂上了（pending.shown）才代表用户的选择。
        // 没人答复时两者要分开：挂上过 = 超时 → "cancel"；根本没挂上（add 失败，resolve(null)）= 悬浮层不可用
        // → null，让工具层回落网页 confirmId，不能当成用户取消。
        // 已经带回来的真实答复（按钮 / stopAll / destroy / 被新卡顶掉）一律原样尊重。
        if (decision == null) decision = pending.shown ? "cancel" : null;
        main.post(new Runnable() {
            @Override public void run() {
                closeConfirm(pending);
            }
        });
        if (pending.bounds!=null && !"cancel".equals(decision)) awaitDismissed(pending.bounds);
        return decision;
    }

    // A click resolves the pending approval before WindowManager has removed
    // its overlay from the accessibility window list. Wait only for the old
    // rectangle to leave. The normal mask check still decides whether to act.
    private void awaitDismissed(Rect old) {
        long deadline=SystemClock.uptimeMillis()+500L;
        while (!destroyed && SystemClock.uptimeMillis()<deadline) {
            List<AccessibilityWindowInfo> windows=null;
            boolean present=false;
            try {
                windows=service.getWindows();
                if (windows==null) return;
                Rect r=new Rect();
                for (AccessibilityWindowInfo w:windows) {
                    if (w.getType()!=AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY) continue;
                    w.getBoundsInScreen(r);
                    if (r.intersect(old) && (long)r.width()*r.height()>(long)old.width()*old.height()*3/4) {
                        present=true;
                        break;
                    }
                }
            } catch (RuntimeException unavailable) { return; }
            finally {
                if (windows!=null && Build.VERSION.SDK_INT<33)
                    for (AccessibilityWindowInfo w:windows) w.recycle();
            }
            if (!present) return;
            SystemClock.sleep(32L);
        }
    }

    public void say(final String status, final String thought) {
        if (destroyed) return;
        post(new Runnable() {
            @Override public void run() {
                if (status == null) {
                    statusText = "";
                    steps.clear();
                    actionText = "";
                    if (!active) hideIsland();
                    return;
                }
                String line = status.trim();
                statusText = line;

                if (!line.isEmpty() && (steps.isEmpty() || !steps.get(steps.size() - 1).equals(line))) {
                    steps.add(line);
                    while (steps.size() > STEP_CAPACITY) steps.remove(0);
                }
                lastTouchAt = SystemClock.uptimeMillis();
                renderCapsule();
            }
        });
    }

    public void onTask(final boolean taskActive, final String status, final boolean taskPaused) {
        if (destroyed) return;
        post(new Runnable() {
            @Override public void run() {
                boolean starting = taskActive && !active;
                active = taskActive;
                paused = taskPaused;
                if (status != null) statusText = status;
                if (!taskActive || starting) {
                    ballDock.setCalculator(false);
                    ballDock.touching = false;
                    taskOwner = 0;
                    main.removeCallbacks(clearReceipt);
                    receipt=null;
                    receiptAt=0;
                    steps.clear();
                    actionText = subText = "";
                }
                if (!taskActive || taskPaused) invalidateConfirmation();
                if (!taskActive) {
                    main.removeCallbacks(foldTick);
                    hideIsland();
                    beam.set(false, false);
                    return;
                }
                stopped = false;
                if (starting || taskPaused) {
                    lastTouchAt = SystemClock.uptimeMillis();
                    if (form == Form.BALL) unfold();
                }
                renderCapsule();
                syncBeam();
                main.removeCallbacks(foldTick);
                main.postDelayed(foldTick, FOLD_TICK_MS);
            }
        });
    }

    // OEM window lists can lag a dragged or newly attached capsule.
    // Query the actual touchable roots as well as the system window list.
    boolean pathClear(int[] points) {
        final boolean[] clear = {false};
        boolean ran = onMain(115L, () -> {
            if (destroyed || pendingConfirm != null) return;
            int[] location = new int[2];
            for (View v : new View[]{capsule, card, ball, confirmRoot}) {
                if (v == null || !v.isAttachedToWindow() || !v.isShown()) continue;
                if (v.getWidth() <= 0 || v.getHeight() <= 0 || v.isLayoutRequested()) return;
                v.getLocationOnScreen(location);
                if (DispatchGuard.crosses(new app.modelhub.PhoneContracts.Box(
                        location[0]-2, location[1]-2, location[0]+v.getWidth()+2,
                        location[1]+v.getHeight()+2), points)) return;
            }
            clear[0] = !destroyed;
        });
        return ran && clear[0];
    }

    public void hideForCapture(final boolean hide) {
        if (destroyed) return;
        // Stop stays visible and masked. The flag gates prompts synchronously.
        // No overlay is moved here, so waiting for a layout pass just ages the frame.
        captureHidden = hide;
        if (beam.root() != null) beam.setHidden(hide);
    }

    /** 任务被叫停（屏幕关闭、用户按停止）：在等的确认卡按取消答。 */
    public void stopAll(final String reason) {
        post(new Runnable() {
            @Override public void run() {
                Pending pending = pendingConfirm;
                pendingConfirm = null;
                if (pending != null) pending.resolve("cancel");
                dismissConfirm();
                stopped = true;
                paused = false;
                editing = false;
                if (reason != null) statusText = reason;
                renderCapsule();
                syncBeam();
            }
        });
    }

    public void destroy() {
        destroyed = true;
        active = false;
        Pending pending = pendingConfirm;
        pendingConfirm = null;
        if (pending != null) pending.resolve("cancel");
        main.removeCallbacks(foldTick);
        main.post(new Runnable() {
            @Override public void run() {
                dismissConfirm();
                remove(capsule);
                remove(card);
                remove(ball);
                capsule = null;
                card = null;
                ball = null;
                capsuleParams = null;
                cardParams = null;
                ballParams = null;
                beam.detach(false);
            }
        });
    }

    /** 键盘弹出 / 收起时重新避让。 */
    public void onWindowsChanged() {
        if (destroyed) return;
        int top = -1;
        try {
            List<AccessibilityWindowInfo> windows = service.getWindows();
            if (windows != null) {
                Rect rect = new Rect();
                for (int i = 0; i < windows.size(); i++) {
                    AccessibilityWindowInfo w = windows.get(i);
                    if (w.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD) {
                        w.getBoundsInScreen(rect);
                        top = rect.top;
                    }
                    if (Build.VERSION.SDK_INT < 33) {
                        try {
                            w.recycle();
                        } catch (Throwable ignored) {
                            // 已回收。
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            top = -1;
        }
        imeTop = top;
        post(new Runnable() {
            @Override public void run() {
                placeCapsule();
                placeCard();
                placeConfirm();
            }
        });
    }

    // ------------------------------------------------------------------ 胶囊

    private void renderCapsule() {
        if (destroyed || !active) return;
        if (form == Form.BALL) {
            ensureBall();
            ball.invalidate();
            placeBall();
            return;
        }
        if (capsule == null) buildCapsule();
        if (statusView == null) return;
        String title = paused ? AppLanguage.text("已暂停", "Paused") : pendingConfirm != null ? AppLanguage.text("等待你确认", "Awaiting approval")
                : !actionText.isEmpty() ? actionText : statusText.isEmpty() ? AppLanguage.text("正在准备", "Preparing") : statusText;
        statusView.setText(title);
        subView.setText(secondaryLine());
        pauseKey.setContentDescription(paused ? AppLanguage.text("继续操作", "Resume") : AppLanguage.text("暂停操作", "Pause"));
        pauseKey.invalidate();
        capsuleIcon.invalidate();
        placeCapsule();
        if (card != null) refreshCard();
    }

    private void buildCapsule() {
        capsule = new LinearLayout(context);
        capsule.setOrientation(LinearLayout.HORIZONTAL);
        capsule.setGravity(Gravity.CENTER_VERTICAL);
        capsule.setBackground(panel(28));
        capsule.setPadding(dp(8), 0, dp(4), 0);
        capsule.setElevation(dp(SHADOW_DP));

        capsuleIcon = new Glyph(Glyph.MARK, AppLanguage.text("收起为可拖动的浮球", "Collapse to a floating button"));
        capsuleIcon.setOnClickListener(v -> {
            if (pendingConfirm == null && !editing && !paused) foldToBall();
            else expand();
        });
        capsule.addView(capsuleIcon, dp(DISC_DP), dp(DISC_DP));

        LinearLayout textBox = new LinearLayout(context);
        textBox.setOrientation(LinearLayout.VERTICAL);
        textBox.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        textParams.leftMargin = dp(10);
        textParams.rightMargin = dp(2);

        statusView = label("", 15, TEXT, true);
        statusView.setSingleLine(true);
        statusView.setEllipsize(TextUtils.TruncateAt.END);
        textBox.addView(statusView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        subView = label("", 11, MUTED, false);
        subView.setSingleLine(true);
        subView.setEllipsize(TextUtils.TruncateAt.END);
        textBox.addView(subView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        textParams.height = dp(48);
        textBox.setContentDescription(AppLanguage.text("展开任务详情", "Show task details"));
        textBox.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                lastTouchAt = SystemClock.uptimeMillis();
                expand();
            }
        });
        capsule.addView(textBox, textParams);

        pauseKey = new Glyph(Glyph.PAUSE, AppLanguage.text("暂停操作", "Pause"));
        pauseKey.setOnClickListener(v -> togglePause());
        stopKey = new Glyph(Glyph.STOP, AppLanguage.text("停止任务", "Stop task"));
        stopKey.setOnClickListener(v -> {
            Listener l = listener;
            if (l != null) l.onStop();
        });
        capsule.addView(pauseKey, dp(KEY_DP), dp(KEY_DP));
        capsule.addView(stopKey, dp(KEY_DP), dp(KEY_DP));

        capsuleParams = params(dp(CARD_W_DP), dp(CAPSULE_H_DP), false);
        capsuleParams.flags |= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        add(capsule, capsuleParams);
    }

    private void placeCapsule() {
        if (capsule == null || capsuleParams == null) return;
        Area area = safeArea();
        int width = Math.min(dp(CARD_W_DP), area.width - 2 * dp(EDGE_DP));
        int height = dp(CAPSULE_H_DP);
        int y = area.top + dp(GAP_DP);
        int obstacle = obstacleTop();
        if (obstacle > 0 && y + height + dp(GAP_DP) > obstacle) {
            y = Math.max(area.top + dp(GAP_DP), obstacle - dp(GAP_DP) - height);
        }
        capsuleParams.width = width;
        capsuleParams.height = height;
        capsuleParams.x = area.left + (area.width - width) / 2;
        capsuleParams.y = y;
        update(capsule, capsuleParams);
    }

    private void invalidateConfirmation() {
        Pending pending=pendingConfirm;
        if (pending!=null) {
            pending.resolve("cancel");
            closeConfirm(pending);
        }
    }

    private void togglePause() {
        lastTouchAt = SystemClock.uptimeMillis();
        if (editing && paused) endEditing();
        pausedForEdit = false;
        paused = !paused;
        renderCapsule();
        syncBeam();
        Listener l = listener;
        if (l != null) l.onPause(paused);
        // The task epoch has changed. Never leave an old approval actionable.
        if (paused) invalidateConfirmation();
    }

    private void backToApp() {
        if (active && !paused) togglePause();
        try {
            Intent intent = new Intent(context, MainActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            context.startActivity(intent);
        } catch (Throwable ignored) {
            // 回到应用失败不影响当前任务。
        }
    }

    // ------------------------------------------------------------------ 卡片

    private void expand() {
        if (pendingConfirm != null) return;
        if (form == Form.CARD) { collapseToCapsule(); return; }
        lastTouchAt = SystemClock.uptimeMillis();
        form = Form.CARD;
        buildCard();
    }

    private void collapseToCapsule() {
        if (form != Form.CARD) return;
        form = Form.CAPSULE;
        endEditing();
        pausedForEdit = false;
        steerInput = null;
        modeView = historyView = null;
        remove(card);
        card = null;
        cardParams = null;
        renderCapsule();
    }

    private void refreshCard() {
        modeView.setText(waived ? AppLanguage.text("敏感操作仍需确认", "Sensitive actions need approval") : AppLanguage.text("逐步确认", "Ask each time"));
        String lines = steps.isEmpty() ? AppLanguage.text("正在准备第一步", "Preparing first step") : TextUtils.join("\n",steps);
        historyView.setText(lines);
        placeCard();
    }

    private void buildCard() {
        card = new LinearLayout(context);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(panel(22));
        card.setElevation(dp(SHADOW_DP));
        card.setPadding(dp(16),dp(4),dp(16),dp(6));

        LinearLayout head = new LinearLayout(context);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.addView(label(AppLanguage.text("操作记录", "History"),15,TEXT,true));
        modeView = label("",12,ACCENT,false);
        modeView.setGravity(Gravity.END);
        head.addView(modeView,new LinearLayout.LayoutParams(0,-2,1));
        card.addView(head,-1,dp(42));

        historyView = label("",13,MUTED,false);
        historyView.setLineSpacing(dp(5),1f);
        historyView.setMaxLines(STEP_CAPACITY);
        historyView.setEllipsize(TextUtils.TruncateAt.END);
        historyView.setPadding(0,0,0,dp(14));
        card.addView(historyView,-1,-2);

        LinearLayout steer = new LinearLayout(context);
        steer.setGravity(Gravity.CENTER_VERTICAL);
        steer.setBackground(rounded(INSET,15));
        steerInput = new EditText(context);
        steerInput.setHint(AppLanguage.text("补充要求，输入时暂停", "Add instructions. Typing pauses the task."));
        steerInput.setTextSize(TypedValue.COMPLEX_UNIT_SP,14);
        steerInput.setTextColor(TEXT);
        steerInput.setHintTextColor(MUTED);
        steerInput.setSingleLine(true);
        steerInput.setBackground(null);
        steerInput.setPadding(dp(12),0,0,0);
        steerInput.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEND);
        steerInput.setOnEditorActionListener((v,action,event) -> {
            if (action != android.view.inputmethod.EditorInfo.IME_ACTION_SEND) return false;
            sendSteer();
            return true;
        });
        steerInput.setOnClickListener(v -> startEditing());
        steer.addView(steerInput,new LinearLayout.LayoutParams(0,dp(48),1));
        TextView send = label(AppLanguage.text("发送", "Send"),14,ACCENT,true);
        send.setGravity(Gravity.CENTER);
        send.setOnClickListener(v -> sendSteer());
        steer.addView(send,dp(56),dp(48));
        card.addView(steer,-1,-2);

        LinearLayout actions = new LinearLayout(context);
        TextView back = label(AppLanguage.text("返回灵搭", "Back to Lingda"),13,TEXT,true);
        back.setGravity(Gravity.CENTER);
        back.setOnClickListener(v -> { collapseToCapsule(); backToApp(); });
        actions.addView(back,new LinearLayout.LayoutParams(0,dp(48),1));
        TextView fold = label(AppLanguage.text("收起", "Collapse"),13,MUTED,true);
        fold.setGravity(Gravity.CENTER);
        fold.setOnClickListener(v -> collapseToCapsule());
        actions.addView(fold,new LinearLayout.LayoutParams(0,dp(48),1));
        card.addView(actions,-1,-2);

        cardParams = params(dp(CARD_W_DP),-2,false);
        cardParams.flags |= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        card.setFocusableInTouchMode(true);
        card.requestFocus();
        refreshCard();
        if (!add(card,cardParams)) { collapseToCapsule(); return; }
        card.setAlpha(0f);
        card.setTranslationY(-dp(6));
        card.animate().alpha(1f).translationY(0f).setDuration(170).start();
    }

    private void placeCard() {
        if (card == null || cardParams == null || capsuleParams == null) return;
        Area area = safeArea();
        int width = capsuleParams.width;
        int top = capsuleParams.y + capsuleParams.height + dp(6);
        int bottom = imeTop > 0 ? Math.min(area.bottom,imeTop) : area.bottom;
        historyView.setVisibility(bottom - top < dp(236) ? View.GONE : View.VISIBLE);
        card.measure(View.MeasureSpec.makeMeasureSpec(width,View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0,View.MeasureSpec.UNSPECIFIED));
        cardParams.width = width;
        cardParams.height = card.getMeasuredHeight();
        cardParams.x = capsuleParams.x;
        cardParams.y = Math.max(area.top,Math.min(top,bottom - cardParams.height - dp(6)));
        if (card.isAttachedToWindow()) update(card,cardParams);
    }

    private void startEditing() {
        if (editing || card == null || pendingConfirm != null || !active || taskOwner == 0L) return;
        if (!paused) {
            togglePause();
            pausedForEdit = true;
        }
        editing = true;
        applyFocusable(card,cardParams,true);
        steerInput.requestFocus();
        steerInput.postDelayed(() -> {
            if (editing && steerInput != null) {
                InputMethodManager input = context.getSystemService(InputMethodManager.class);
                if (input != null) input.showSoftInput(steerInput,0);
            }
        },100L);
    }

    private void endEditing() {
        if (!editing) return;
        editing = false;
        InputMethodManager input = context.getSystemService(InputMethodManager.class);
        if (input != null && steerInput != null) input.hideSoftInputFromWindow(steerInput.getWindowToken(),0);
        applyFocusable(card,cardParams,false);
    }

    private void sendSteer() {
        if (steerInput == null) return;
        String text = steerInput.getText().toString().trim();
        if (text.isEmpty()) return;
        Listener l = listener;
        if (pendingConfirm != null || l == null || !l.onSteer(taskOwner,text)) {
            steerInput.setError(AppLanguage.text("未发送，请检查任务状态或缩短内容", "Not sent. Check task status or shorten your message."));
            return;
        }
        boolean resume = pausedForEdit && paused;
        actionText = AppLanguage.text("已收到补充", "Instructions received");
        collapseToCapsule();
        if (resume) togglePause();
    }

    // ------------------------------------------------------------------ 小球

    private void foldToBall() {
        if (form == Form.BALL) return;
        form = Form.BALL;
        remove(card);
        card = null;
        cardParams = null;
        remove(capsule);
        capsule = null;
        capsuleParams = null;
        capsuleIcon = null;
        statusView = null;
        subView = null;
        pauseKey = null;
        stopKey = null;
        ensureBall();
        ballTucked = true;
        placeBall();
    }

    private void unfold() {
        if (form != Form.BALL) return;
        ballDock.touching = false;
        form = Form.CAPSULE;
        remove(ball);
        ball = null;
        ballParams = null;
        renderCapsule();
    }

    private void ensureBall() {
        if (ball != null) return;
        ball = new Glyph(Glyph.MARK, AppLanguage.text("展开灵搭手机助手", "Open phone assistant"));
        ball.setBackground(panel(BALL_DP / 2));
        ball.setOnClickListener(v -> unfold());
        ball.setElevation(dp(SHADOW_DP));
        ballParams = params(dp(BALL_DP), dp(BALL_DP), false);
        ballParams.flags |= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        final int[] start = new int[4];
        final boolean[] moved = new boolean[1];
        final int slop = ViewConfiguration.get(context).getScaledTouchSlop();
        ball.setOnTouchListener(new View.OnTouchListener() {
            @Override public boolean onTouch(View v, MotionEvent event) {
                if (ballParams == null) return false;
                lastTouchAt = SystemClock.uptimeMillis();
                switch (event.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        start[0] = ballParams.x;
                        start[1] = ballParams.y;
                        start[2] = (int) event.getRawX();
                        start[3] = (int) event.getRawY();
                        moved[0] = false;
                        ballTucked = false;
                        placeBall();
                        ballDock.touching = true;
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        int dx = (int) event.getRawX() - start[2];
                        int dy = (int) event.getRawY() - start[3];
                        if (Math.abs(dx) + Math.abs(dy) > slop) moved[0] = true;
                        ballParams.x = start[0] + dx;
                        ballParams.y = start[1] + dy;
                        update(ball, ballParams);
                        return true;
                    }
                    case MotionEvent.ACTION_UP: {
                        ballDock.touching = false;
                        if (moved[0]) {
                            ballDock.manual = true;
                            snapBall();
                        } else {
                            v.performClick();
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_CANCEL:
                        ballDock.touching = false;
                        ballTucked = true;
                        placeBall();
                        return true;
                    default:
                        return false;
                }
            }
        });
        add(ball, ballParams);
    }

    private void snapBall() {
        Area area = safeArea();
        int d = dp(BALL_DP);
        int centre = ballParams.x + d / 2;
        int side = centre * 2 < area.left + area.right ? -1 : 1;
        float fraction = (float) (ballParams.y + d / 2) / (float) Math.max(area.height, 1);
        if (fraction < 0.08f) fraction = 0.08f;
        if (fraction > 0.9f) fraction = 0.9f;
        prefs.edit().putInt(KEY_SIDE, side).putFloat(KEY_FRACTION, fraction).apply();
        ballTucked = true;
        placeBall();
    }

    // vivo's right-aligned readout ends above the history row. Use the opposite edge
    // in that gap for this visit only. Only an explicit drag changes the saved dock.
    static final class BallDock {
        private boolean calculator;
        boolean manual, touching;

        void setCalculator(boolean value) {
            if (calculator != value) manual = false;
            calculator = value;
        }

        int side(int preferred) {
            return calculator && !manual ? -1 : preferred;
        }

        int centerY(int top, int bottom, int height, float fraction) {
            return calculator && !manual ? top + Math.round((bottom - top) * 0.32f)
                    : Math.round(fraction * height);
        }
    }

    private void placeBall() {
        if (ball == null || ballParams == null || ballDock.touching) return;
        Area area = safeArea();
        int d = dp(BALL_DP);
        int side = ballDock.side(prefs.getInt(KEY_SIDE, 1));
        float fraction = prefs.getFloat(KEY_FRACTION, 0.3f);
        int hidden = ballTucked ? dp(5) : 0;
        int x = side > 0 ? area.right - d + hidden : area.left - hidden;
        int y = ballDock.centerY(area.top, area.bottom, area.height, fraction) - d / 2;
        int minY = area.top + dp(4);
        int maxY = Math.max(minY, area.bottom - d - dp(4));
        if (y < minY) y = minY;
        if (y > maxY) y = maxY;
        ballParams.x = x;
        ballParams.y = y;
        ballParams.width = d;
        ballParams.height = d;
        update(ball, ballParams);
    }

    // ------------------------------------------------------------------ 确认卡

    private void showConfirm(String title, String body, String detail, final Pending pending, long timeoutMs, boolean canAllowRound) {
        if (pending != pendingConfirm || pending.resolved || destroyed) return;
        if (!active || stopped || paused) {
            pending.resolve("cancel");
            return;
        }
        if (canAllowRound && waived) {
            pending.resolve("approved");
            return;
        }
        if (form == Form.CARD && !editing) collapseToCapsule();
        dismissConfirm();
        renderCapsule();
        Area area = safeArea();
        int width = Math.min(area.width - dp(EDGE_DP), dp(CONFIRM_W_DP));

        confirmRoot = new FrameLayout(context);
        confirmRoot.setPadding(dp(6), dp(8), dp(6), dp(6));

        LinearLayout box = new LinearLayout(context);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackground(panel(24));
        box.setElevation(dp(8));
        box.setPadding(dp(18), dp(16), dp(18), dp(14));

        final TextView head = label(headText(timeoutMs), 12, AMBER, true);
        box.addView(head);

        TextView titleView = label(title == null || title.isEmpty() ? AppLanguage.text("需要你确认", "Approval needed") : title, 16, TEXT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        titleParams.topMargin = dp(6);
        box.addView(titleView, titleParams);

        String text = body == null ? "" : body;
        if (detail != null && !detail.isEmpty()) text = text + (text.isEmpty() ? "" : "\n") + detail;
        ScrollView scroller = new ScrollView(context);
        scroller.setVerticalScrollBarEnabled(true);
        TextView bodyView = label(text, 15, TEXT, false);
        bodyView.setLineSpacing(dp(3), 1f);
        bodyView.measure(View.MeasureSpec.makeMeasureSpec(Math.max(dp(80), width - dp(48)), View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        scroller.addView(bodyView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams bodyParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, Math.min(bodyView.getMeasuredHeight(), Math.min(dp(150), area.height / 4)));
        bodyParams.topMargin = dp(8);
        if (!text.isEmpty()) box.addView(scroller, bodyParams);

        final long armedAt = SystemClock.uptimeMillis() + ARM_MS;
        final long deadline = SystemClock.uptimeMillis() + timeoutMs;

        LinearLayout row = new LinearLayout(context);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        rowParams.topMargin = dp(12);
        row.addView(confirmButton(AppLanguage.text("取消", "Cancel"), MUTED, armedAt, pending, "cancel"));
        if (canAllowRound) {
            final android.widget.CheckBox full = new android.widget.CheckBox(context);
            full.setText(AppLanguage.text("Full · 记住本会话的选择", "Full · Remember in this chat"));
            full.setTextColor(TEXT);
            full.setTextSize(15);
            full.setMinHeight(dp(44));
            full.setButtonTintList(android.content.res.ColorStateList.valueOf(ACCENT));
            full.setFilterTouchesWhenObscured(true);
            box.addView(full);
            box.addView(label(AppLanguage.text("普通操作免确认，敏感操作仍会询问", "Allow routine steps. Sensitive actions still need approval."), 12, MUTED, false));
            final TextView round = confirmButton(AppLanguage.text("本轮允许", "Allow this task"), ACCENT, armedAt, pending, "task");
            final TextView once = confirmButton(AppLanguage.text("允许一次", "Allow once"), TEXT, armedAt, pending, "once");
            final TextView apply = confirmButton(AppLanguage.text("允许并开启 Full", "Allow and enable Full"), ACCENT, armedAt, pending, "full");
            apply.setVisibility(View.GONE);
            full.setOnCheckedChangeListener((button, checked) -> {
                round.setVisibility(checked ? View.GONE : View.VISIBLE);
                once.setVisibility(checked ? View.GONE : View.VISIBLE);
                apply.setVisibility(checked ? View.VISIBLE : View.GONE);
            });
            row.addView(round);
            row.addView(once);
            row.addView(apply);
        } else {
            row.addView(confirmButton(AppLanguage.text("允许一次", "Allow once"), TEXT, armedAt, pending, "once"));
        }
        box.addView(row, rowParams);

        confirmRoot.addView(box, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));

        confirmRoot.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
        int height = confirmRoot.getMeasuredHeight();

        confirmParams = params(width, height, false);
        confirmParams.flags |= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        confirmParams.x = area.left + (area.width - width) / 2;
        confirmParams.y = Math.max(area.top + dp(GAP_DP), area.bottom - dp(GAP_DP) - height);
        confirmTop = confirmParams.y;
        if (!add(confirmRoot, confirmParams)) {
            confirmRoot = null;
            confirmParams = null;
            confirmTop = -1;
            pending.resolve(null); // 画不出来：交网页确认
            return;
        }
        pending.shown = true; // R4-P1-3：窗口挂上了，之后的答复才代表用户真实选择。

        confirmTick = new Runnable() {
            @Override public void run() {
                long left = deadline - SystemClock.uptimeMillis();
                if (left <= 0) {
                    pending.resolve("cancel"); // 30 秒不选按取消
                    closeConfirm(pending);
                    return;
                }
                head.setText(headText(left));
                main.postDelayed(this, TICK_MS);
            }
        };
        main.postDelayed(confirmTick, TICK_MS);
        placeCapsule();
    }

    private String headText(long ms) {
        long seconds = Math.max(0L, (ms + 999L) / 1000L);
        return AppLanguage.text("手机助手 · 等待确认 · ", "Phone assistant · Awaiting approval · ") + seconds + AppLanguage.text(" 秒后自动取消", "s until canceled");
    }

    private TextView confirmButton(String text, int color, final long armedAt,
                                   final Pending pending, final String decision) {
        boolean primary = "once".equals(decision);
        TextView button = label(text, 14, primary ? SURFACE : color, true);
        button.setPadding(dp(8), dp(9), dp(8), dp(9));
        button.setGravity(Gravity.CENTER);
        button.setMinHeight(dp(48));
        button.setBackground(rounded(primary ? ACCENT : INSET, 14));
        LinearLayout.LayoutParams sizes = new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, "cancel".equals(decision) ? 0.75f : 1.1f);
        sizes.leftMargin = dp(3);
        button.setLayoutParams(sizes);
        button.setFilterTouchesWhenObscured(true);
        button.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (pending!=pendingConfirm || pending.resolved || paused || stopped || !active) return;
                if (SystemClock.uptimeMillis() < armedAt) return; // 防误触：刚弹出时点到
                if (confirmRoot!=null && confirmRoot.isAttachedToWindow()) {
                    int[] p=new int[2];
                    confirmRoot.getLocationOnScreen(p);
                    pending.bounds=new Rect(p[0],p[1],p[0]+confirmRoot.getWidth(),p[1]+confirmRoot.getHeight());
                }
                pending.resolve(decision);
                closeConfirm(pending);
            }
        });
        return button;
    }

    private void closeConfirm(Pending pending) {
        if (pendingConfirm != pending) return;
        pendingConfirm = null;
        dismissConfirm();
        lastTouchAt = SystemClock.uptimeMillis();
        renderCapsule();
    }

    private void dismissConfirm() {
        if (confirmTick != null) {
            main.removeCallbacks(confirmTick);
            confirmTick = null;
        }
        remove(confirmRoot);
        confirmRoot = null;
        confirmParams = null;
        confirmTop = -1;
        placeCapsule();
    }

    private void placeConfirm() {
        if (confirmRoot == null || confirmParams == null) return;
        Area area = safeArea();
        confirmParams.y = Math.max(area.top + dp(GAP_DP), area.bottom - dp(GAP_DP) - confirmParams.height);
        confirmTop = confirmParams.y;
        update(confirmRoot, confirmParams);
        placeCapsule();
    }

    // ------------------------------------------------------------------ 窗口

    private int obstacleTop() {
        int top = -1;
        int ime = imeTop;
        if (ime > 0) top = ime;
        int confirm = confirmTop;
        if (confirm > 0 && (top < 0 || confirm < top)) top = confirm;
        return top;
    }

    private void applyFocusable(View view, WindowManager.LayoutParams lp, boolean focusable) {
        if (view == null || lp == null) return;
        if (focusable) lp.flags &= ~WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
        else lp.flags |= WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
        update(view, lp);
    }

    private void syncBeam() {
        beam.set(active && !stopped, paused);
        beam.setHidden(captureHidden);
    }

    private void hideIsland() {
        remove(capsule);
        remove(card);
        remove(ball);
        capsule = null;
        card = null;
        ball = null;
        capsuleParams = null;
        cardParams = null;
        ballParams = null;
        capsuleIcon = null;
        statusView = null;
        subView = null;
        pauseKey = null;
        stopKey = null;
        steerInput = null;
        form = Form.CAPSULE;
        modeView = historyView = null;
        pausedForEdit = editing = false;
    }

    private WindowManager.LayoutParams params(int width, int height, boolean focusable) {
        int flags = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
        if (!focusable) flags |= WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(width, height,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, flags, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.LEFT;
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING;
        if (Build.VERSION.SDK_INT >= 30) lp.setFitInsetsTypes(0);
        return lp;
    }

    private boolean add(View view, WindowManager.LayoutParams lp) {
        if (view == null || lp == null || wm == null) return false;
        try {
            wm.addView(view, lp);
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    private void update(View view, WindowManager.LayoutParams lp) {
        if (view == null || lp == null || wm == null) return;
        try {
            wm.updateViewLayout(view, lp);
        } catch (Throwable ignored) {
            // 窗口已被移除。
        }
    }

    private void remove(View view) {
        if (view == null || wm == null) return;
        try {
            wm.removeView(view);
        } catch (Throwable ignored) {
            // 已移除。
        }
    }

    // ------------------------------------------------------------------ 工具

    private static final class Area {
        int width;
        int height;
        int left;
        int top;
        int right;
        int bottom;
    }

    private Area safeArea() {
        Area area = new Area();
        if (Build.VERSION.SDK_INT >= 30) {
            android.view.WindowMetrics metrics = wm.getCurrentWindowMetrics();
            Rect bounds = metrics.getBounds();
            Insets insets = metrics.getWindowInsets().getInsetsIgnoringVisibility(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            area.width = bounds.width();
            area.height = bounds.height();
            area.left = insets.left;
            area.top = insets.top;
            area.right = bounds.width() - insets.right;
            area.bottom = bounds.height() - insets.bottom;
            return area;
        }
        DisplayMetrics dm = new DisplayMetrics();
        wm.getDefaultDisplay().getRealMetrics(dm);
        area.width = dm.widthPixels;
        area.height = dm.heightPixels;
        int status = systemDimen("status_bar_height");
        int nav = systemDimen("navigation_bar_height");
        int rotation = wm.getDefaultDisplay().getRotation();
        if (rotation == 1) {
            area.left = nav;
            area.right = area.width;
            area.top = 0;
            area.bottom = area.height;
        } else if (rotation == 3) {
            area.left = 0;
            area.right = area.width - nav;
            area.top = 0;
            area.bottom = area.height;
        } else {
            area.left = 0;
            area.right = area.width;
            area.top = status;
            area.bottom = area.height - nav;
        }
        return area;
    }

    private static int systemDimen(String name) {
        try {
            android.content.res.Resources res = android.content.res.Resources.getSystem();
            int id = res.getIdentifier(name, "dimen", "android");
            return id > 0 ? res.getDimensionPixelSize(id) : 0;
        } catch (Throwable e) {
            return 0;
        }
    }

    private int dp(int value) {
        return Math.round(value * density);
    }

    private TextView label(String text, int sp, int color, boolean bold) {
        TextView view = new TextView(context);
        view.setText(text);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTextColor(color);
        if (bold) view.setTypeface(Typeface.DEFAULT_BOLD);
        return view;
    }

    private GradientDrawable panel(int radius) {
        GradientDrawable surface = rounded(SURFACE, radius);
        surface.setStroke(Math.max(1,dp(1)), 0x24FFFFFF);
        return surface;
    }

    /** Vector controls, drawn in a 40-unit square independently of the touch target. */
    private final class Glyph extends View {
        static final int MARK = 0, PAUSE = 1, STOP = 2;
        final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        final Path path = new Path();
        final int kind;

        Glyph(int kind, String label) {
            super(ControlOverlay.this.context);
            this.kind = kind;
            setContentDescription(label);
            setFocusable(true);
            setBackground(new RippleDrawable(android.content.res.ColorStateList.valueOf(0x28FFFFFF),
                    null, rounded(TEXT, 32)));
            if (kind == MARK) {
                path.moveTo(19, 8);
                path.cubicTo(20.8f,16,22,17.5f,30,20.5f);
                path.cubicTo(22,22.5f,21,24,19,33);
                path.cubicTo(17,24,15.5f,22,8,20.5f);
                path.cubicTo(15.5f,18.5f,17,16,19,8);
            } else {
                path.moveTo(15, 10);
                path.lineTo(30, 20);
                path.lineTo(15, 30);
            }
            path.close();
        }

        @Override public CharSequence getAccessibilityClassName() { return "android.widget.Button"; }

        @Override protected void onDraw(Canvas canvas) {
            float scale = Math.min(getWidth(), getHeight()) / 40f;
            canvas.save();
            canvas.translate(getWidth()/2f, getHeight()/2f);
            canvas.scale(scale,scale);
            canvas.translate(-20,-20);
            if (kind == MARK) {
                boolean waiting = paused || pendingConfirm != null;
                paint.setColor(waiting ? 0xFF41372A : 0xFF203E3C);
                canvas.drawCircle(20,20,19,paint);
                paint.setColor(waiting ? AMBER : ACCENT);
                canvas.drawPath(path,paint);
                canvas.drawCircle(28,11,2.5f,paint);
            } else if (kind == PAUSE) {
                paint.setColor(INSET);
                canvas.drawCircle(20,20,15,paint);
                paint.setColor(paused ? ACCENT : TEXT);
                if (paused) canvas.drawPath(path,paint);
                else {
                    canvas.drawRoundRect(14.5f,13,18,27,1.6f,1.6f,paint);
                    canvas.drawRoundRect(22,13,25.5f,27,1.6f,1.6f,paint);
                }
            } else {
                paint.setColor(0xFF422F31);
                canvas.drawCircle(20,20,15,paint);
                paint.setColor(DANGER);
                canvas.drawRoundRect(14,14,26,26,2.5f,2.5f,paint);
            }
            canvas.restore();
        }
    }

    private GradientDrawable rounded(int color, int radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radiusDp));
        return drawable;
    }

    private void post(Runnable runnable) {
        main.post(runnable);
    }

    /** 在主线程跑并等它跑完；超时返回 false。 */
    private boolean onMain(long timeoutMs, Runnable runnable) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            runnable.run();
            return true;
        }
        final CountDownLatch latch = new CountDownLatch(1);
        final boolean[] ok = new boolean[1];
        main.post(new Runnable() {
            @Override public void run() {
                try {
                    runnable.run();
                    ok[0] = true;
                } catch (Throwable ignored) {
                    ok[0] = false;
                }
                latch.countDown();
            }
        });
        try {
            latch.await(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        return ok[0];
    }

    private static final class Pending {
        final boolean ordinary;
        Pending(boolean ordinary) { this.ordinary = ordinary; }
        private final CountDownLatch latch = new CountDownLatch(1);
        private volatile String value;
        private volatile boolean resolved;
        /** R4-P1-3：确认卡窗口真的挂上了没有；false 表示画不出来（回落网页 confirmId）。 */
        volatile boolean shown;
        volatile Rect bounds;

        boolean resolve(String v) {
            synchronized (this) {
                if (resolved) return false;
                resolved = true;
                value = v;
            }
            latch.countDown();
            return true;
        }

        String await(long ms) throws InterruptedException {
            if (!latch.await(ms, TimeUnit.MILLISECONDS)) return null;
            return value;
        }
    }
}
