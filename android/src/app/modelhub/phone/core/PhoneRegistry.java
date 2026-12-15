package app.modelhub.phone.core;

import app.modelhub.PhoneContracts;

/**
 * 原生层的装配点。无障碍层（phone/a11y）在服务连上时写入，工具层（phone/core）只读。
 * 字段名与类型固定，两边都只读这份文件。
 */
public final class PhoneRegistry {
    private PhoneRegistry() {}

    /** 无障碍驱动；null 表示服务没开。 */
    public static volatile PhoneContracts.PhoneDriver driver;
    /** 悬浮确认闸；null 表示没有悬浮窗权限，退回网页确认卡。 */
    public static volatile PhoneContracts.UserGate gate;
    /** 系统动作实现。 */
    public static volatile PhoneContracts.SystemApi system;

    /**
     * R4-P1-3：悬浮确认闸是否真的能画出来（有 SYSTEM_ALERT_WINDOW 且悬浮层已挂上）。
     * 只有它为 true 时，工具层才会在写操作前直接问悬浮层；false / 未设置时一律走网页 confirmId 通道，
     * 离线冒烟与「没有悬浮窗权限」的机器上行为不变。由无障碍层在服务连上时写入。
     */
    public static volatile boolean overlayReady;

    /**
     * R3-N02：放宽策略（解开硬规则 / 把确认方式调宽松）要不要原生手势凭据。
     * 默认 false：离线冒烟与未接桥的调用保持原行为；bridge 接上后置 true，
     * 那时 setPolicies 的放宽必须带 unlockToken，或 lastTouchAtMs 落在 3 秒内。
     */
    public static volatile boolean requireUnlockCredential;

    /** R3-N02：最近一次真实触摸（SystemClock.elapsedRealtime），bridge 从 dispatchTouchEvent 写入。 */
    public static volatile long lastTouchAtMs;

    /** R3-N02：一次性解锁凭据，bridge 在用户真实手势后写入；工具层只比对，不生成。 */
    public static volatile String unlockToken;

    public static boolean available() {
        PhoneContracts.PhoneDriver d = driver;
        return d != null && d.available();
    }

    public static void clear() {
        driver = null;
        gate = null;
        system = null;
    }
}
