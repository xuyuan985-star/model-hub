package app.modelhub.phone.a11y;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 安全词表：确认闸（工具层问）与读屏标记（⚠）共用同一份，避免两边漂移。
 * 纯 Java，无 Android 类型，可脱离设备单测。语义照抄 dsh-Go 的 SensitiveWords.kt。
 */
public final class SensitiveWords {
    private SensitiveWords() {}

    /**
     * SEC-16：没有文字、词表和 viewId 都判不出意图的图标按钮，统一按这个理由走确认。
     * 它不是词表里的词，只用来让「这个按钮看不出会做什么」的动作停下来问一句。
     */
    public static final String ICON_BUTTON_REASON = "icon-button";

    /** 敏感动作：标签或 viewId 命中就需要确认。 */
    public static final List<String> CONFIRM = Arrays.asList(
            "发送", "发布", "提交", "支付", "付款", "购买", "下单", "转账", "发红包", "塞钱进红包",
            "删除", "清空", "卸载", "注销", "退出登录", "授权", "拨打",
            // R3-N20：资金出入、签约授权与兜底确认词；缺了它们这些按钮会被当普通控件静默点下去。
            "提现", "充值", "还款", "借款", "开通", "签约", "解绑", "转出", "捐赠", "投票",
            "同意", "确认", "确定");

    /** 金钱 / 删除词在短控件标签里也算（"确认删除照片"），除非后面接名词（"支付明细"）。 */
    private static final List<String> IRREVERSIBLE = Arrays.asList(
            "支付", "付款", "购买", "下单", "转账", "删除", "清空", "卸载", "注销");
    private static final List<String> NOUN_AFTER = Arrays.asList(
            "宝", "记录", "明细", "历史", "详情", "方式", "设置", "管理", "搜索");
    private static final int SHORT_CONTROL = 12;
    private static final int SHORT_ENGLISH_CONTROL = 32;

    /** 同样的意图出现在 viewId 里（btn_send / payButton），按整词匹配。 */
    public static final Set<String> CONFIRM_ID_WORDS = setOf(
            "send", "publish", "submit", "pay", "payment", "checkout", "purchase", "buy",
            "transfer", "delete", "uninstall", "logout", "signout",
            "unregister", "authorize", "dial");

    /** 英文控件标签用词边界："buy" 不能匹配 "buyer"。 */
    private static final WordPattern[] CONFIRM_ENGLISH = wordPatterns(join(CONFIRM_ID_WORDS,
            Arrays.asList("post", "call", "log out", "sign out", "place order")));

    /**
     * 自动点击没有模型判断也没有用户提问，保留原来更宽的规则。
     * R3-N20 边界：CONFIRM 已补齐资金 / 授权 / 兜底确认词，这份自动点击名单不再跟着扩——
     * 新增词只进 CONFIRM（走确认闸），不悄悄放宽自动点击。
     */
    private static final List<String> AUTO_CONFIRM = Arrays.asList(
            "发送", "发布", "提交", "支付", "付款", "购买", "下单", "转账", "红包",
            "删除", "清空", "卸载", "注销", "退出登录", "授权", "同意", "拨打");
    private static final Set<String> AUTO_CONFIRM_ID_WORDS = setOf(
            "send", "publish", "submit", "pay", "payment", "checkout", "purchase", "buy",
            "transfer", "redpacket", "hongbao", "delete", "uninstall", "logout", "signout",
            "unregister", "authorize", "agree", "clear", "dial");
    private static final Pattern[] AUTO_CONFIRM_ENGLISH = plainPatterns(join(AUTO_CONFIRM_ID_WORDS,
            Arrays.asList("post", "call", "log out", "sign out", "place order", "red packet")));

    /** 导航、本地历史、收验证码 / 收红包都不是对外动作。 */
    private static final Set<String> NON_ACTION_LABELS = setOf(
            "支付宝", "购买记录", "订单记录", "发送验证码", "获取验证码",
            "清空搜索历史", "搜索历史", "删除搜索记录", "领红包", "拆红包");

    /** 动作词前后的价格 / 数量 / 箭头（"确认支付 ¥23.50"、"发送(3)"、"去付款 >"）不算标签边缘。 */
    private static final Pattern EDGE_NOISE = Pattern.compile(
            "^(?:[\u00A5\uFFE5$\u20AC\u00A3]\\s*)?\\d[\\d,.]*\\s*(?:\u5143|\u5757)?\\s+"
                    + "|[\\s:\uFF1A]*[(\uFF08\\[\u3010]?\\s*(?:[\u00A5\uFFE5$\u20AC\u00A3]\\s*)?\\d[\\d,.]*\\s*(?:\u5143|\u5757|\u4EF6|\u4E2A)?\\s*[)\uFF09\\]\u3011]?$"
                    + "|[\\s>\u203A\u00BB\u2192\u00B7\u2022\u2026!\uFF01\u3002,\uFF0C:\uFF1A]+$");

    private static final Pattern OTP_HINT = wholeWords("otp");
    private static final Pattern ONE_TIME_HINT = wholeWords("one-time");
    /**
     * R3-N20：PIN 码提示按整词匹配，避免 "shopping" / "typing" 里的 "pin" 被当成机密。
     * 边界只认 ASCII 字母数字下划线：中文界面里「请输入PIN码」的 PIN 紧贴汉字，
     * 用 wholeWords 的 \p{L} 边界会被汉字挡掉。
     */
    private static final Pattern PIN_HINT =
            Pattern.compile("(?<![A-Za-z0-9_])pin(?![A-Za-z0-9_])", Pattern.CASE_INSENSITIVE);

    /**
     * 机密输入：即使允许输入，内容也保持遮罩。
     * 只放子串匹配不会误伤的词；"PIN" 走 PIN_HINT 的词边界，不进这张 contains 表。
     */
    public static final List<String> SECRET = Arrays.asList(
            "支付密码", "密码", "验证码", "校验码", "动态码", "安全码", "cvv", "cvc",
            "password", "passcode", "verification code",
            // R3-N20：口令 / 取款密码 / 交易密码 / 密保。
            "口令", "取款密码", "交易密码", "密保");

    /** 机密输入框的 viewId 词（et_pwd / smsCode / et_pin / et_token）。 */
    public static final Set<String> SECRET_ID_WORDS = setOf(
            "password", "passwd", "pwd", "passcode", "otp", "cvv", "cvc", "smscode", "verifycode", "authcode",
            "pin", "secret", "token");

    private static final WordPattern[] IRREVERSIBLE_ENGLISH = irreversiblePatterns(Arrays.asList(
            "pay", "payment", "purchase", "buy", "checkout", "transfer", "delete", "uninstall",
            "clear all", "place order"));

    // ------------------------------------------------------------------ 工具

    private static final class WordPattern {
        final String word;
        final Pattern pattern;

        WordPattern(String word, Pattern pattern) { this.word = word; this.pattern = pattern; }
    }

    private static Set<String> setOf(String... values) {
        Set<String> out = new LinkedHashSet<String>();
        for (int i = 0; i < values.length; i++) out.add(values[i]);
        return out;
    }

    private static List<String> join(Set<String> base, List<String> extra) {
        List<String> out = new ArrayList<String>(base);
        out.addAll(extra);
        return out;
    }

    private static Pattern wholeWords(String word) {
        String[] parts = word.split(" ");
        StringBuilder sb = new StringBuilder();
        sb.append("(?<![\\p{L}\\p{N}_])");
        for (int i = 0; i < parts.length; i++) {
            if (i > 0) sb.append("\\s+");
            sb.append(regexEscape(parts[i]));
        }
        sb.append("(?![\\p{L}\\p{N}_])");
        return Pattern.compile(sb.toString(), Pattern.CASE_INSENSITIVE);
    }

    private static String regexEscape(String value) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if ("\\.[]{}()*+-?^$|".indexOf(c) >= 0) sb.append('\\');
            sb.append(c);
        }
        return sb.toString();
    }

    private static WordPattern[] wordPatterns(List<String> words) {
        WordPattern[] out = new WordPattern[words.size()];
        for (int i = 0; i < words.size(); i++) out[i] = new WordPattern(words.get(i), wholeWords(words.get(i)));
        return out;
    }

    private static Pattern[] plainPatterns(List<String> words) {
        Pattern[] out = new Pattern[words.size()];
        for (int i = 0; i < words.size(); i++) out[i] = wholeWords(words.get(i));
        return out;
    }

    private static WordPattern[] irreversiblePatterns(List<String> words) {
        WordPattern[] out = new WordPattern[words.size()];
        for (int i = 0; i < words.size(); i++) {
            String word = words.get(i);
            Pattern base = wholeWords(word);
            out[i] = new WordPattern(word, Pattern.compile(
                    base.pattern() + "(?!\\s+(?:history|details|method|settings))", Pattern.CASE_INSENSITIVE));
        }
        return out;
    }

    private static String actionText(String label) {
        String text = label;
        while (true) {
            Matcher matcher = EDGE_NOISE.matcher(text);
            String next = matcher.replaceAll("").trim();
            if (next.equals(text) || next.isEmpty()) return text;
            text = next;
        }
    }

    // ------------------------------------------------------------------ 判定

    /** 自动点击是否被拦（更宽的规则）。 */
    public static boolean autoTapBlocked(String label, String viewId) {
        String text = label == null ? "" : label.trim();
        if (!text.isEmpty()) {
            for (int i = 0; i < AUTO_CONFIRM.size(); i++) {
                String word = AUTO_CONFIRM.get(i);
                if (text.contains(word)
                        && (text.length() <= 24 || text.startsWith(word) || text.endsWith(word))) return true;
            }
            for (int i = 0; i < AUTO_CONFIRM_ENGLISH.length; i++) {
                Matcher matcher = AUTO_CONFIRM_ENGLISH[i].matcher(text);
                while (matcher.find()) {
                    if (text.length() <= 24 || matcher.start() == 0 || matcher.end() == text.length()) return true;
                }
            }
        }
        List<String> ids = idWords(viewId);
        for (int i = 0; i < ids.size(); i++) {
            if (AUTO_CONFIRM_ID_WORDS.contains(ids.get(i))) return true;
        }
        return false;
    }

    /**
     * 让点击这个目标变敏感的那个词，没有则 null。
     * label 是渲染后的控件文字（text → contentDescription → hint），viewId 是资源 id。
     * 动作词必须出现在标签开头或结尾，短标签里出现也算。
     */
    public static String confirmHit(String label, String viewId) {
        String text = actionText(label == null ? "" : label.trim());
        if (NON_ACTION_LABELS.contains(text)) return null;
        if (!text.isEmpty()) {
            for (int i = 0; i < CONFIRM.size(); i++) {
                String word = CONFIRM.get(i);
                if (text.startsWith(word) || text.endsWith(word)) return word;
            }
            for (int i = 0; i < CONFIRM_ENGLISH.length; i++) {
                WordPattern wp = CONFIRM_ENGLISH[i];
                Matcher matcher = wp.pattern.matcher(text);
                while (matcher.find()) {
                    if (matcher.start() == 0 || matcher.end() == text.length()) return wp.word;
                }
            }
            if (text.length() <= SHORT_CONTROL) {
                for (int i = 0; i < IRREVERSIBLE.size(); i++) {
                    String word = IRREVERSIBLE.get(i);
                    int at = text.indexOf(word);
                    while (at >= 0) {
                        String rest = text.substring(at + word.length());
                        boolean noun = false;
                        for (int k = 0; k < NOUN_AFTER.size(); k++) {
                            if (rest.startsWith(NOUN_AFTER.get(k))) { noun = true; break; }
                        }
                        if (!noun) return word;
                        at = text.indexOf(word, at + 1);
                    }
                }
            }
            if (text.length() <= SHORT_ENGLISH_CONTROL) {
                for (int i = 0; i < IRREVERSIBLE_ENGLISH.length; i++) {
                    if (IRREVERSIBLE_ENGLISH[i].pattern.matcher(text).find()) return IRREVERSIBLE_ENGLISH[i].word;
                }
            }
        }
        List<String> ids = idWords(viewId);
        for (int i = 0; i < ids.size(); i++) {
            if (CONFIRM_ID_WORDS.contains(ids.get(i))) return ids.get(i);
        }
        // SEC-16：无文字的图标按钮（只有图片、没有任何标签）看不出它会做什么，
        // 词表和 viewId 都判不出来时不能当普通控件放过去，按「需要确认」兜底。
        if (text.isEmpty()) return ICON_BUTTON_REASON;
        return null;
    }

    /** 让这个输入框变成机密（密码 / 验证码）框的那个词，没有则 null。 */
    public static String secretHit(String hint, String description, String viewId) {
        String[] values = new String[] { hint, description };
        for (int v = 0; v < values.length; v++) {
            String value = values[v];
            if (value == null) continue;
            String text = value.toLowerCase(Locale.ROOT);
            for (int i = 0; i < SECRET.size(); i++) {
                String word = SECRET.get(i);
                if (text.contains(word)) return word;
            }
            // 保留 OTP / one-time 提示，但不匹配 "hotpot"。
            if (OTP_HINT.matcher(text).find()) return "otp";
            if (ONE_TIME_HINT.matcher(text).find()) return "one-time";
            if (PIN_HINT.matcher(text).find()) return "pin";
        }
        List<String> ids = idWords(viewId);
        for (int i = 0; i < ids.size(); i++) {
            if (SECRET_ID_WORDS.contains(ids.get(i))) return ids.get(i);
        }
        return null;
    }

    /**
     * com.tencent.mm:id/btn_sendMsg → [btn, send, msg, btnsend, sendmsg]：
     * 取 id 尾部，按分隔符与 camelCase 切词并小写，再补上相邻两词拼接（verify_code 也能得到 verifycode）。
     */
    public static List<String> idWords(String viewId) {
        List<String> words = new ArrayList<String>();
        if (viewId == null || ScreenText.isBlank(viewId)) return words;
        String tail = viewId;
        int colon = tail.lastIndexOf(":id/");
        if (colon >= 0) tail = tail.substring(colon + 4);
        int slash = tail.lastIndexOf('/');
        if (slash >= 0) tail = tail.substring(slash + 1);

        List<String> base = new ArrayList<String>();
        StringBuilder current = new StringBuilder();
        for (int index = 0; index < tail.length(); index++) {
            char c = tail.charAt(index);
            if (!Character.isLetterOrDigit(c)) {
                flush(current, base);
            } else if (Character.isUpperCase(c) && index > 0 && Character.isLowerCase(tail.charAt(index - 1))) {
                flush(current, base);
                current.append(c);
            } else {
                current.append(c);
            }
        }
        flush(current, base);

        words.addAll(base);
        for (int i = 0; i + 1 < base.size(); i++) words.add(base.get(i) + base.get(i + 1));
        return words;
    }

    private static void flush(StringBuilder current, List<String> out) {
        if (current.length() > 0) {
            out.add(current.toString().toLowerCase(Locale.ROOT));
            current.setLength(0);
        }
    }

    /** 便于单测：确认词集合快照。 */
    public static Set<String> confirmWords() {
        return new HashSet<String>(CONFIRM);
    }
}
