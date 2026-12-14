package app.modelhub.phone.core;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 策略模型 + 硬规则名单，照 dsh-Go 的 SafetyGate.kt。纯 Java 8。
 * 写入口接受部分更新：没提到的键保留 base 的值。
 */
public final class PhonePolicies {
    public PhonePolicies() {}

    public static final String MASK = "••••";

    // ------------------------------------------------------------------ 名单

    /** 系统设置 / 权限 / 安装器：写操作默认拦，读可以。 */
    public static final List<String> SYSTEM_PACKAGES = Collections.unmodifiableList(Arrays.asList(
            "com.android.settings", "com.android.systemui",
            "com.android.permissioncontroller", "com.google.android.permissioncontroller",
            "com.android.packageinstaller", "com.google.android.packageinstaller", "com.miui.packageinstaller",
            "com.android.settings.intelligence",
            "com.miui.securitycenter", "com.miui.securityadd", "com.miui.securitycore",
            "com.coloros.safecenter", "com.oplus.safecenter",
            "com.coloros.securitypermission", "com.oplus.securitypermission",
            "com.vivo.permissionmanager", "com.iqoo.secure",
            "com.huawei.systemmanager", "com.hihonor.systemmanager",
            "com.huawei.security", "com.hihonor.security",
            "com.samsung.android.lool", "com.samsung.android.sm", "com.samsung.accessibility",
            "com.google.android.marvin.talkback",
            "com.android.keychain", "com.android.vpndialogs", "com.android.certinstaller"));

    /** 支付 / 银行 / 券商：默认不碰。 */
    public static final List<String> DEFAULT_DENY = Collections.unmodifiableList(Arrays.asList(
            "com.eg.android.AlipayGphone", "com.unionpay", "com.chinatelecom.bestpayclient",
            "com.jd.jrapp", "cn.gov.pbc.dcep", "com.paypal.android.p2pmobile",
            "com.mybank.android.phone", "com.webank.wemoney",
            "com.icbc", "com.chinamworld.main", "com.android.bankabc", "com.chinamworld.bocmbci",
            "com.bankcomm.Bankcomm", "cmb.pb", "com.cmbchina.ccd.pluto.cmbActivity",
            "com.yitong.mbank.psbc", "cn.com.spdb.mobilebank.per", "cn.com.cmbc.newmbank",
            "com.ecitic.bank.mobile", "com.cebbank.mobile.cemb", "com.pingan.paces.ccms",
            "com.cgbchina.xpt", "com.bankofbeijing.mobilebanking",
            "com.hexin.plat.android", "com.eastmoney.android.berlin", "com.lphtsccft",
            "com.xueqiu.android", "cn.futu.trader", "com.tigerbrokers.stock",
            // 微信（含微信支付）与支付宝渠道包：默认不碰（SEC-16）
            "com.tencent.mm", "com.alipay.android.msp",
            // R3-N19：设备实测（V1981A pm list packages）存在的系统钱包与快捷支付
            "com.vivo.wallet", "com.vivo.quickpay",
            // R4-N19：加密钱包与券商（全是合法包名，过 validPackage；不带通配符）
            "com.wallet.crypto.trustapp", "io.metamask", "com.coinbase.android",
            "com.binance.dev", "com.okex.client", "com.htsc.android.stock",
            // R4c-N19：再补 4 家券商（华泰 com.htsc.android.stock 已在上一行）。
            // 包名按各家官方 Android 客户端填，未在真机 pm list packages 核过，候选与口径见 core-r4c.md。
            "com.gtja.jhphone",      // 国泰君安 · 君弘
            "com.csc108",            // 中信建投 · 蜻蜓点金
            "com.cmschina.stock",    // 招商证券 · 智远一户通
            "com.galaxy.stock"));    // 中国银河证券 · 玖乐

    /** 默认每一步都确认：微信。 */
    public static final List<String> DEFAULT_CONFIRM_EVERY_WRITE =
            Collections.unmodifiableList(Arrays.asList("com.tencent.mm"));

    public static boolean isSystemPackage(String pkg) {
        return matches(SYSTEM_PACKAGES, pkg);
    }

    /** 默认不碰名单命中（精确 + 前缀 + 通配）。 */
    public static boolean isDenied(String pkg) {
        return matches(DEFAULT_DENY, pkg);
    }

    /** 用户当前的不碰名单命中（精确 + 前缀 + 通配）。 */
    public static boolean denied(List<String> deny, String pkg) {
        return matches(deny, pkg);
    }

    /**
     * R4c-N04：当前生效的不碰名单。PhoneCore 在构造 / setPolicies / loadPolicies 三处同步。
     * 口径分工（注释必须与实现一致，别再写没做到的事）：
     *  - 读闸（screen）走 core 的 PhoneSafetyGate.checkRead，只按 policies.denyPackages 判；
     *  - collect 走 PhoneSafetyGate：入口屏 + 这次要翻的列表 pick（driver().target() 拿到的包）过 checkCollect
     *    （checkRead + deniedNow，拿不到包名按最严拒）；收尾屏过 checkCollectTail（deniedNow 命中就整轮丢弃，
     *    停在本应用自己的界面则放行）；
     *  - 驱动层的 live 复核共 3 处，都调 deniedNow（驱动层拿不到 policies.denyPackages，所以只查内置 DEFAULT_DENY +
     *    当前生效名单；用户「不碰」名单仍靠上面 core 的入口屏 checkCollect 与收尾屏 checkCollectTail 拦）：
     *      1) doKey（PhoneA11yDriver.doKey，R5 行号 :619）—— 按键前按当前真实屏幕复核；
     *      2) doTapXY（PhoneA11yDriver.doTapXY，R5 行号 :667）—— 坐标是按缓存那一屏算的，live 复核过名单且前台还得是同一个包；
     *      3) collect 逐页（PhoneA11yDriver.collectPageRefusal，R5/t68 新增，声明 :273-280，调用点 :189-196）——
     *         每页 followList 之后、readPage 之前过闸，两个包都查：c.packageName（这一屏真实前台）+
     *         hit.element.packageName（这一页列表所在窗口）；任一 null / 空 / 空白 → fail closed（SEC-15，不猜）；
     *         任一命中 deniedNow → 命中页连读都不读，并把这一轮（已读页 + 这一页）整轮丢弃，一条都不给模型
     *         （与 core 的 checkCollectTail 同口径）。
     *    （方法名是准绳，行号会随改动漂移；别再写「还没做」这种与实现不符的话。）
     * 初始值是 DEFAULT_DENY（fail closed：没人同步过也按最严算）。
     */
    private static volatile List<String> ACTIVE_DENY = DEFAULT_DENY;

    public static void setActiveDeny(List<String> deny) {
        ACTIVE_DENY = deny == null ? DEFAULT_DENY : new ArrayList<String>(deny);
    }

    public static List<String> activeDeny() {
        List<String> deny = ACTIVE_DENY;
        return deny == null ? DEFAULT_DENY : deny;
    }

    /** 内置名单或用户名单任一命中即为不碰。 */
    public static boolean deniedNow(String pkg) {
        return isDenied(pkg) || denied(ACTIVE_DENY, pkg);
    }

    /**
     * 包名匹配：精确相等、或是名单项的子包（前缀 + "."），名单项里写 * 当通配。
     * 前缀匹配是为了挡住 com.eg.android.AlipayGphone.* / com.icbc.* 这类同族包（SEC-16）。
     */
    public static boolean matches(List<String> list, String pkg) {
        if (list == null || pkg == null || pkg.isEmpty()) return false;
        for (int i = 0; i < list.size(); i++) {
            String entry = list.get(i);
            if (entry == null || entry.isEmpty()) continue;
            if (entry.indexOf('*') >= 0) {
                if (glob(entry, pkg)) return true;
                continue;
            }
            if (pkg.equals(entry)) return true;
            if (pkg.startsWith(entry + ".")) return true;
        }
        return false;
    }

    private static boolean glob(String pattern, String pkg) {
        StringBuilder re = new StringBuilder();
        for (int i = 0; i < pattern.length(); i++) {
            char c = pattern.charAt(i);
            if (c == '*') re.append(".*");
            else re.append(java.util.regex.Pattern.quote(String.valueOf(c)));
        }
        try {
            return pkg.matches(re.toString());
        } catch (RuntimeException e) {
            return false;
        }
    }

    /**
     * R4c-N19：名单项必须是合法包名；星号只当通配符用，且只能出现在包名字符集里
     * （字母 / 数字 / 下划线 / 星号；第一段必须字母开头、至少两段）。
     * 仍然拒：空串、只有星号、前导点、连续点、结尾点、路径分隔符、空白、非 ASCII。
     * 之前这条正则不收星号，matches() 已经支持的 glob 写进名单就会被 readPackages 悄悄丢掉。
     */
    private static boolean validPackage(String value) {
        return value != null && value.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_*]+)+");
    }

    /** 换行变空格、trim、超长截断加省略号。 */
    public static String quoteText(String text, int max) {
        if (text == null) return "";
        String flat = text.replace('\n', ' ').replace('\r', ' ').trim();
        if (flat.length() <= max) return flat;
        return flat.substring(0, Math.max(0, max - 1)) + "…";
    }

    // ------------------------------------------------------------------ 模型

    public enum ConfirmMode {
        ASK("ask"), TASK("task"), ALWAYS("always");
        public final String wire;
        ConfirmMode(String wire) { this.wire = wire; }
        public static ConfirmMode fromWire(String value) {
            for (ConfirmMode m : values()) if (m.wire.equals(value)) return m;
            return null;
        }
    }

    /** ask=0 < task=1 < always=2。 */
    public static int modeRank(ConfirmMode mode) {
        if (mode == ConfirmMode.TASK) return 1;
        if (mode == ConfirmMode.ALWAYS) return 2;
        return 0;
    }

    /**
     * R3-N02：这次更新是否在「放宽」——解开任何一道硬规则，或把确认方式调得更宽松。
     * 放宽必须带原生手势凭据（一次性 unlock token，或 bridge 从 dispatchTouchEvent 算出的 touchRecent）。
     */
    public static boolean loosens(PhonePolicies next, PhonePolicies base) {
        if (next == null) return false;
        PhonePolicies before = base == null ? new PhonePolicies() : base;
        if (next.unlocks != null && next.unlocks.lifts(before.unlocks)) return true;
        return modeRank(next.confirmMode) > modeRank(before.confirmMode);
    }

    public static final class Unlocks {
        public boolean systemPages, secretFields, ownApp;

        public Unlocks copy() {
            Unlocks u = new Unlocks();
            u.systemPages = systemPages; u.secretFields = secretFields; u.ownApp = ownApp;
            return u;
        }

        /** 任何一项由 false 变 true。 */
        public boolean lifts(Unlocks before) {
            if (before == null) return any();
            return (systemPages && !before.systemPages) || (secretFields && !before.secretFields) || (ownApp && !before.ownApp);
        }

        /** 解锁硬规则（系统页 / 密码框 / 本应用）。 */
        public boolean lifts() { return lifts(null); }

        public boolean any() { return systemPages || secretFields || ownApp; }

        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("systemPages", Boolean.valueOf(systemPages));
            m.put("secretFields", Boolean.valueOf(secretFields));
            m.put("ownApp", Boolean.valueOf(ownApp));
            return m;
        }
    }

    public List<String> denyPackages = new ArrayList<String>(DEFAULT_DENY);
    public List<String> confirmEveryWritePackages = new ArrayList<String>(DEFAULT_CONFIRM_EVERY_WRITE);
    public ConfirmMode confirmMode = ConfirmMode.ASK;
    public Unlocks unlocks = new Unlocks();
    public boolean alwaysAllowEnabled;
    public List<String> alwaysAllowPackages = new ArrayList<String>();
    public boolean autoDismissEnabled = true;

    public PhonePolicies copy() {
        PhonePolicies p = new PhonePolicies();
        p.denyPackages = new ArrayList<String>(denyPackages);
        p.confirmEveryWritePackages = new ArrayList<String>(confirmEveryWritePackages);
        p.confirmMode = confirmMode;
        p.unlocks = unlocks == null ? new Unlocks() : unlocks.copy();
        p.alwaysAllowEnabled = alwaysAllowEnabled;
        p.alwaysAllowPackages = new ArrayList<String>(alwaysAllowPackages);
        p.autoDismissEnabled = autoDismissEnabled;
        return p;
    }

    public Map<String, Object> toMap() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("denyPackages", new ArrayList<String>(denyPackages));
        m.put("confirmEveryWritePackages", new ArrayList<String>(confirmEveryWritePackages));
        m.put("confirmMode", confirmMode.wire);
        m.put("unlocks", unlocks.toMap());
        m.put("alwaysAllowEnabled", Boolean.valueOf(alwaysAllowEnabled));
        m.put("alwaysAllowPackages", new ArrayList<String>(alwaysAllowPackages));
        m.put("autoDismissEnabled", Boolean.valueOf(autoDismissEnabled));
        return m;
    }

    private static List<String> readPackages(Object value, List<String> base) {
        List<Object> raw = PhoneJson.asArray(value);
        if (raw == null) return base;
        Set<String> out = new LinkedHashSet<String>();
        for (int i = 0; i < raw.size(); i++) {
            Object v = raw.get(i);
            if (!(v instanceof String)) continue;
            String s = ((String) v).trim();
            if (validPackage(s)) out.add(s);
        }
        return new ArrayList<String>(out);
    }

    private static boolean readFlag(Object value, boolean base) {
        return value instanceof Boolean ? ((Boolean) value).booleanValue() : base;
    }

    /** 缺键保留 base；非布尔 / 非法的包名保留 base。 */
    public static PhonePolicies fromMap(Map<String, Object> map, PhonePolicies base) {
        PhonePolicies p = base == null ? new PhonePolicies() : base.copy();
        if (map == null) return p;
        if (map.containsKey("denyPackages")) p.denyPackages = readPackages(map.get("denyPackages"), p.denyPackages);
        if (map.containsKey("confirmEveryWritePackages")) p.confirmEveryWritePackages = readPackages(map.get("confirmEveryWritePackages"), p.confirmEveryWritePackages);
        if (map.containsKey("alwaysAllowPackages")) p.alwaysAllowPackages = readPackages(map.get("alwaysAllowPackages"), p.alwaysAllowPackages);
        if (map.get("confirmMode") instanceof String) {
            ConfirmMode mode = ConfirmMode.fromWire((String) map.get("confirmMode"));
            if (mode != null) p.confirmMode = mode;
        }
        if (map.get("unlocks") instanceof Map) {
            Map<String, Object> u = PhoneJson.asObject(map.get("unlocks"));
            if (u != null) {
                p.unlocks.systemPages = readFlag(u.get("systemPages"), p.unlocks.systemPages);
                p.unlocks.secretFields = readFlag(u.get("secretFields"), p.unlocks.secretFields);
                p.unlocks.ownApp = readFlag(u.get("ownApp"), p.unlocks.ownApp);
            }
        }
        p.alwaysAllowEnabled = readFlag(map.get("alwaysAllowEnabled"), p.alwaysAllowEnabled);
        p.autoDismissEnabled = readFlag(map.get("autoDismissEnabled"), p.autoDismissEnabled);
        return p;
    }

    /**
     * 这次更新为什么被拒（null = 可以改）。任务进行中策略整体冻结（SEC-05）：
     * 不碰名单、确认方式、免确认名单、硬规则开关一律不许在任务中途动。
     */
    public static String updateProblem(Map<String, Object> map, PhonePolicies base, boolean busy) {
        if (map == null) return "策略不是 JSON 对象。";
        if (busy) {
            return "任务进行中，策略已冻结：确认方式、不碰名单、免确认名单和硬规则开关都要等这轮结束再改。";
        }
        if (map.containsKey("denyPackages")) {
            Object raw = map.get("denyPackages");
            if (PhoneJson.asArray(raw) != null) {
                // 按写进去之后的实际结果判：传 ["不是包名"] 也会把名单清空，同样要拦
                List<String> next = readPackages(raw, base == null ? new ArrayList<String>() : base.denyPackages);
                if (next.isEmpty()) {
                    return "「不碰」名单不能清空（每一项都得是合法包名）。要放开某个应用，请只移除那一项。";
                }
            }
        }
        if (map.containsKey("confirmMode")) {
            // R5-F4：非法枚举值 fail closed，不静默。
            // 以前只有 fromMap 里 fromWire 返回 null 就跳过这条，实测
            // setPolicies('{"confirmMode":"bogus"}') 返回 ok:true，可策略一个字节都没变 ——
            // 调用方以为改成了「别的模式」，实际停在旧模式上，比直接报错更危险。
            // 只拦写路径：loadPolicies() 读盘仍走 fromMap 的宽松语义（PhoneCore.java:1962），
            // 否则一份旧的 / 损坏的策略文件会让启动直接崩。
            // 放在 busy 判定之后：任务进行中仍先报「冻结」，口径不变。
            Object rawMode = map.get("confirmMode");
            if (!(rawMode instanceof String) || ConfirmMode.fromWire((String) rawMode) == null) {
                return "确认方式只能是 ask / task / always（现在传的是"
                        + (rawMode instanceof String ? "「" + quoteText((String) rawMode, 24) + "」" : "非字符串")
                        + "），策略没有改动。";
            }
        }
        return null;
    }

    /** 部分更新；被 updateProblem 拒掉时返回 null（调用方回 {ok:false,error}）。 */
    public static PhonePolicies update(Map<String, Object> map, PhonePolicies base, boolean busy) {
        if (updateProblem(map, base, busy) != null) return null;
        return fromMap(map, base);
    }
}
