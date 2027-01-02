package app.modelhub.phone.a11y;

import java.util.Locale;

import android.util.Log;

import app.modelhub.PhoneContracts;

/**
 * 悬浮确认闸：把契约的 UserGate 接到 ControlOverlay。
 * 无障碍窗口无法显示时 ask() 返回 null，工具层退回网页确认卡。
 */
public final class PhoneA11yGate implements PhoneContracts.UserGate, PhoneContracts.Action.Feedback {
    private final ControlOverlay overlay;

    public PhoneA11yGate(ControlOverlay overlay) {
        this.overlay = overlay;
    }

    /** 悬浮层是否可用（由已连接的无障碍服务持有）。 */
    public boolean available() {
        return overlay != null && overlay.available();
    }

    /** 是否处于暂停态（驱动在动作前可据此让路）。 */
    public boolean paused() {
        return overlay != null && overlay.paused();
    }

    /**
     * 只有普通步骤可返回本轮、会话或重新核验授权的决定。
     * null = 悬浮层不可用（无权限 / 视图没挂上 / 正为截图让路 / 卡片画不出来）→ 工具层回落网页 confirmId。
     */
    @Override
    public String ask(String title, String body, String detail, long timeoutMs) {
        return ask(title, body, detail, timeoutMs, false);
    }

    @Override public void accepted(long owner,String kind,int count,int dx,int dy) {
        if (overlay!=null) overlay.onAccepted(owner,kind,count,dx,dy);
    }

    @Override public void setWaived(boolean on) {
        if (overlay != null) overlay.setWaived(on);
    }

    @Override public String ask(String title, String body, String detail, long timeoutMs, boolean canAllowRound) {
        if (!available()) return null;
        String decision;
        try {
            decision = overlay.ask(title, body, detail, timeoutMs, canAllowRound);
        } catch (Throwable t) {
            Log.w("ModelHub", "悬浮确认卡异常：" + t);
            return null;
        }
        if (decision == null) return null;
        String d = decision.trim().toLowerCase(Locale.ROOT);
        return "once".equals(d) || (canAllowRound && ("task".equals(d) || "full".equals(d) || "approved".equals(d))) || "cancel".equals(d) ? d : null;
    }

    @Override
    public void say(String status, String thought) {
        if (overlay != null) overlay.say(status, thought);
    }

    @Override
    public void onTask(boolean active, String status, boolean paused) {
        if (overlay != null) overlay.onTask(active, status, paused);
    }

    void inputActive(boolean active) { if (overlay != null) overlay.inputActive(active); }

    boolean pathClear(int[] points) { return overlay != null && overlay.pathClear(points); }

    @Override
    public void hideForCapture(boolean hide) {
        if (overlay != null) overlay.hideForCapture(hide);
    }

    /** 任务被叫停（熄屏、用户按停止）：在等的确认卡按取消答。 */
    public void stopAll(String reason) {
        if (overlay != null) overlay.stopAll(reason);
    }

    @Override
    public void destroy() {
        if (overlay != null) overlay.destroy();
    }
}
