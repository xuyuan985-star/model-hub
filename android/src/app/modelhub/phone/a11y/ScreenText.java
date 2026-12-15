package app.modelhub.phone.a11y;

import java.util.Locale;

/** 文本清洗、截断与 JSON 引号。纯 Java。 */
public final class ScreenText {
    private ScreenText() {}

    /** 零宽 / 方向控制字符（U+200B..U+200F、U+2060、U+FEFF）。 */
    private static final char[] INVISIBLE = {
            (char) 0x200B, (char) 0x200C, (char) 0x200D, (char) 0x200E, (char) 0x200F,
            (char) 0x2060, (char) 0xFEFF
    };

    /** 注意：Java 源码里不写 \\u 转义，避免编译器预处理。 */
    private static final String UNICODE_ESCAPE_FORMAT = "\\" + "u%04x";

    public static boolean isBlank(String value) {
        if (value == null || value.isEmpty()) return true;
        for (int i = 0; i < value.length(); i++) {
            if (!Character.isWhitespace(value.charAt(i))) return false;
        }
        return true;
    }

    /** 按 Unicode 空白裁剪（String.trim 只裁 <= U+0020）。 */
    public static String trimWs(String value) {
        if (value == null) return "";
        int start = 0;
        int end = value.length();
        while (start < end && Character.isWhitespace(value.charAt(start))) start++;
        while (end > start && Character.isWhitespace(value.charAt(end - 1))) end--;
        return value.substring(start, end);
    }

    private static boolean isInvisible(char c) {
        for (int i = 0; i < INVISIBLE.length; i++) {
            if (INVISIBLE[i] == c) return true;
        }
        return false;
    }

    /** 去不可见字符、空白折叠成单空格、裁剪；空则 null。 */
    public static String normalizeText(String value) {
        if (isBlank(value)) return null;
        StringBuilder sb = new StringBuilder(value.length());
        boolean previousSpace = false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (isInvisible(c)) continue;
            if (Character.isWhitespace(c)) {
                if (!previousSpace) {
                    sb.append(' ');
                    previousSpace = true;
                }
            } else {
                sb.append(c);
                previousSpace = false;
            }
        }
        String out = trimWs(sb.toString());
        return out.isEmpty() ? null : out;
    }

    /** normalizeText + 卡号 / 身份证遮罩。 */
    public static String clean(String value) {
        String normalized = normalizeText(value);
        return normalized == null ? null : ScreenMask.mask(normalized);
    }

    /** 保留 UTF-16 预算而不拆开代理对。 */
    public static String screenTextPrefix(String text, int limit) {
        if (text == null) return "";
        if (text.length() <= limit) return text;
        boolean splitsPair = limit > 0
                && Character.isHighSurrogate(text.charAt(limit - 1))
                && Character.isLowSurrogate(text.charAt(limit));
        return text.substring(0, splitsPair ? limit - 1 : limit);
    }

    public static String clip(String value, int cap) {
        if (value == null) return "";
        if (value.length() <= cap) return value;
        return screenTextPrefix(value, cap - 1) + "…";
    }

    /** viewId 尾部：com.x:id/btn_send → btn_send；空则 null。 */
    public static String idTail(String viewId) {
        if (viewId == null) return null;
        String tail = viewId;
        int colon = tail.lastIndexOf(":id/");
        if (colon >= 0) tail = tail.substring(colon + 4);
        int slash = tail.lastIndexOf('/');
        if (slash >= 0) tail = tail.substring(slash + 1);
        return tail.isEmpty() ? null : tail;
    }

    public static String jsonQuote(String value) {
        String s = value == null ? "" : value;
        StringBuilder sb = new StringBuilder(s.length() + 2);
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"') sb.append("\\\"");
            else if (c == '\\') sb.append("\\\\");
            else if (c == '\n') sb.append("\\n");
            else if (c == '\r') sb.append("\\r");
            else if (c == '\t') sb.append("\\t");
            else if (c < ' ') sb.append(String.format(Locale.ROOT, UNICODE_ESCAPE_FORMAT, Integer.valueOf(c)));
            else sb.append(c);
        }
        sb.append('"');
        return sb.toString();
    }

    /** 整数显示成整数，否则一位小数。 */
    public static String fmt(double value) {
        if (value == Math.rint(value) && !Double.isInfinite(value) && !Double.isNaN(value)) {
            return Long.toString((long) value);
        }
        return String.format(Locale.ROOT, "%.1f", Double.valueOf(value));
    }

    public static Double parseDouble(String value) {
        if (value == null) return null;
        try {
            return Double.valueOf(Double.parseDouble(value));
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
