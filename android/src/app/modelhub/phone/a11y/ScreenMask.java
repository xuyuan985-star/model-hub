package app.modelhub.phone.a11y;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 屏幕文字离开手机前的遮罩：银行卡号、身份证号、手机号、邮箱、验证码、收货地址 / 姓名。
 * 需要完整号码的任务正是要拒绝的那类。纯 Java。
 */
public final class ScreenMask {
    private ScreenMask() {}

    /** 18 位身份证：地区、出生日期、顺序码、校验位。 */
    private static final Pattern ID_NUMBER = Pattern.compile(
            "(?<![0-9A-Za-z])[1-9][0-9]{5}(?:19|20)[0-9]{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])[0-9]{3}[0-9Xx](?![0-9A-Za-z])");

    /** 15–19 位数字，可用单空格或连字符分组（6222 0212 3456 7890）。 */
    private static final Pattern CARD_NUMBER = Pattern.compile(
            "(?<![0-9A-Za-z])[0-9](?:[ -]?[0-9]){14,18}(?![0-9A-Za-z])");

    /** 紧跟这些词的数字串是订单 / 运单 / 序列号，不是卡号。 */
    private static final String[] NOT_CARD_CONTEXT = {
            "订单", "单号", "运单", "物流", "快递", "编号", "流水", "交易号", "条码", "序列号", "No.", "NO."
    };

    /** 中国大陆手机号：11 位，1 开头，第二位 3–9。 */
    private static final Pattern PHONE_NUMBER = Pattern.compile(
            "(?<![0-9A-Za-z])1[3-9][0-9]{9}(?![0-9A-Za-z])");

    private static final Pattern EMAIL = Pattern.compile(
            "[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}");

    /** 连续 4–8 位数字；只有上下文带验证码类词才当验证码遮（短信页最常见）。 */
    private static final Pattern OTP_DIGITS = Pattern.compile(
            "(?<![0-9A-Za-z])[0-9]{4,8}(?![0-9A-Za-z])");
    private static final String[] OTP_CONTEXT = { "验证码", "校验码", "动态码", "安全码", "otp" };

    /** 「地址：xxx」「收件人：xxx」这类标签后面的值整段遮掉。 */
    private static final Pattern LABELED_PRIVATE = Pattern.compile(
            "(地址|收货人|收件人|姓名|联系人)([：:]\\s*)([^\\s,，。;；、|]{1,40})");

    public static String mask(String text) {
        if (text == null) return null;
        if (text.length() < 4) return text;
        return replaceLabeled(replaceOtp(replaceEmail(replacePhone(replaceCard(replaceId(text))))));
    }

    private static String replaceId(String text) {
        Matcher matcher = ID_NUMBER.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String value = matcher.group();
            String replacement = idChecksumOk(value)
                    ? "«身份证 ****" + value.substring(value.length() - 4).toUpperCase() + "»"
                    : value;
            matcher.appendReplacement(buffer, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    private static String replaceCard(String text) {
        Matcher matcher = CARD_NUMBER.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String value = matcher.group();
            String digits = digitsOnly(value);
            int start = matcher.start();
            String before = text.substring(Math.max(0, start - 8), start);
            boolean context = false;
            for (int i = 0; i < NOT_CARD_CONTEXT.length; i++) {
                if (before.contains(NOT_CARD_CONTEXT[i])) { context = true; break; }
            }
            String replacement = (digits.length() >= 15 && digits.length() <= 19 && luhnOk(digits) && !context)
                    ? "«银行卡 ****" + digits.substring(digits.length() - 4) + "»"
                    : value;
            matcher.appendReplacement(buffer, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    private static String replacePhone(String text) {
        Matcher matcher = PHONE_NUMBER.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String value = matcher.group();
            matcher.appendReplacement(buffer,
                    Matcher.quoteReplacement("«手机号 ****" + value.substring(value.length() - 4) + "»"));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    private static String replaceEmail(String text) {
        Matcher matcher = EMAIL.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            matcher.appendReplacement(buffer, Matcher.quoteReplacement("«邮箱 ****»"));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    private static String replaceOtp(String text) {
        Matcher matcher = OTP_DIGITS.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            int start = matcher.start();
            int end = matcher.end();
            String before = text.substring(Math.max(0, start - 12), start);
            String after = text.substring(end, Math.min(text.length(), end + 8));
            // 前面紧挨 **** 的是本类刚写下的掩码尾号，不要二次遮。
            boolean hit = !before.endsWith("****") && (hasOtpContext(before) || hasOtpContext(after));
            matcher.appendReplacement(buffer,
                    Matcher.quoteReplacement(hit ? "«验证码 ****»" : matcher.group()));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    private static boolean hasOtpContext(String window) {
        String lower = window.toLowerCase(java.util.Locale.ROOT);
        for (int i = 0; i < OTP_CONTEXT.length; i++) {
            if (lower.contains(OTP_CONTEXT[i])) return true;
        }
        return false;
    }

    private static String replaceLabeled(String text) {
        Matcher matcher = LABELED_PRIVATE.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String label = matcher.group(1);
            String replacement = label + matcher.group(2) + "«" + label + " ****»";
            matcher.appendReplacement(buffer, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    public static boolean luhnOk(String digits) {
        int sum = 0;
        for (int i = 0; i < digits.length(); i++) {
            char c = digits.charAt(digits.length() - 1 - i);
            int d = c - '0';
            if (i % 2 == 1) {
                d *= 2;
                if (d > 9) d -= 9;
            }
            sum += d;
        }
        return sum % 10 == 0;
    }

    /** GB 11643 / ISO 7064 MOD 11-2 校验位。 */
    public static boolean idChecksumOk(String id) {
        if (id == null || id.length() != 18) return false;
        int[] weights = { 7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2 };
        int sum = 0;
        for (int i = 0; i < 17; i++) sum += (id.charAt(i) - '0') * weights[i];
        char check = "10X98765432".charAt(sum % 11);
        return Character.toUpperCase(id.charAt(17)) == check;
    }

    private static String digitsOnly(String text) {
        StringBuilder sb = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (Character.isDigit(c)) sb.append(c);
        }
        return sb.toString();
    }
}
