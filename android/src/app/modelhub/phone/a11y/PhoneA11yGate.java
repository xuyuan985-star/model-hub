package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts;

/**
 * 悬浮确认闸：把契约的 UserGate 接到 ControlOverlay。
 * 没有悬浮窗权限时 ask() 返回 null，工具层退回网页确认卡。
 */
public final class PhoneA11yGate implements PhoneContracts.UserGate {
    private final ControlOverlay overlay;

    public PhoneA11yGate(ControlOverlay overlay) {
        this.overlay = overlay;
    }

    /** 悬浮层是否可用（无 SYSTEM_ALERT_WINDOW 权限时为 false）。 */
    public boolean available() {
        return overlay != null && overlay.available();
    }

    /** 是否处于暂停态（驱动在动作前可据此让路）。 */
    public boolean paused() {
        return overlay != null && overlay.paused();
    }

    @Override
    public String ask(String title, String body, String detail, long timeoutMs) {
        if (!available()) return null;
        return overlay.ask(title, body, detail, timeoutMs);
    }

    @Override
    public void say(String status, String thought) {
        if (overlay != null) overlay.say(status, thought);
    }

    @Override
    public void onTask(boolean active, String status, boolean paused) {
        if (overlay != null) overlay.onTask(active, status, paused);
    }

    @Override
    public void setPassThrough(boolean on) {
        if (overlay != null) overlay.setPassThrough(on);
    }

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
