package app.modelhub.phone.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 工具层自带的最小 JSON：对象解析成 LinkedHashMap（保序），数组成 List，能放进 long 的整数成 Long，
 * 其余数字成 Double。不用 org.json —— android.jar 里的 org.json 在纯 JVM 上是抛 Stub! 的桩，
 * 工具层要能脱离设备跑冒烟；线上行为与 dsh-Go 的 Json.kt 一致。
 * 纯 Java 8，无 Android 类型。
 */
public final class PhoneJson {
    private PhoneJson() {}

    public static final class JsonException extends RuntimeException {
        public JsonException(String message) { super(message); }
    }

    private static final int MAX_DEPTH = 64;

    public static Object parse(String text) {
        if (text == null) throw new JsonException("null");
        Parser p = new Parser(text);
        p.ws();
        Object v = p.value(0);
        p.ws();
        if (p.i != text.length()) throw new JsonException("trailing data at " + p.i);
        return v;
    }

    /** 解析成对象；不是对象或解析失败都返回 null。 */
    public static Map<String, Object> parseObject(String text) {
        try {
            Object v = parse(text);
            return asObject(v);
        } catch (RuntimeException e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> asObject(Object v) {
        return v instanceof Map ? (Map<String, Object>) v : null;
    }

    @SuppressWarnings("unchecked")
    public static List<Object> asArray(Object v) {
        return v instanceof List ? (List<Object>) v : null;
    }

    public static String write(Object value) {
        StringBuilder sb = new StringBuilder();
        write(sb, value);
        return sb.toString();
    }

    private static void write(StringBuilder out, Object value) {
        if (value == null) {
            out.append("null");
        } else if (value instanceof String) {
            quote(out, (String) value);
        } else if (value instanceof Boolean) {
            out.append(((Boolean) value).booleanValue() ? "true" : "false");
        } else if (value instanceof Integer || value instanceof Long || value instanceof Short
                || value instanceof Byte) {
            out.append(value.toString());
        } else if (value instanceof Double || value instanceof Float) {
            number(out, ((Number) value).doubleValue());
        } else if (value instanceof Number) {
            out.append(value.toString());
        } else if (value instanceof Map) {
            out.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> e : ((Map<?, ?>) value).entrySet()) {
                if (!first) out.append(',');
                first = false;
                quote(out, String.valueOf(e.getKey()));
                out.append(':');
                write(out, e.getValue());
            }
            out.append('}');
        } else if (value instanceof Iterable) {
            out.append('[');
            boolean first = true;
            for (Object item : (Iterable<?>) value) {
                if (!first) out.append(',');
                first = false;
                write(out, item);
            }
            out.append(']');
        } else if (value instanceof Object[]) {
            out.append('[');
            Object[] arr = (Object[]) value;
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) out.append(',');
                write(out, arr[i]);
            }
            out.append(']');
        } else {
            quote(out, value.toString());
        }
    }

    private static void number(StringBuilder out, double d) {
        if (Double.isNaN(d) || Double.isInfinite(d)) {
            out.append("null");
        } else if (d == Math.rint(d) && Math.abs(d) < 1e15) {
            out.append((long) d);
        } else {
            out.append(Double.toString(d));
        }
    }

    public static String quote(String s) {
        StringBuilder sb = new StringBuilder(s == null ? 2 : s.length() + 2);
        quote(sb, s == null ? "" : s);
        return sb.toString();
    }

    private static void quote(StringBuilder out, String s) {
        out.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"') out.append("\\\"");
            else if (c == '\\') out.append("\\\\");
            else if (c == '\n') out.append("\\n");
            else if (c == '\r') out.append("\\r");
            else if (c == '\t') out.append("\\t");
            else if (c < ' ' || c == '\u2028' || c == '\u2029') {
                out.append(String.format(java.util.Locale.ROOT, "\\u%04x", Integer.valueOf(c)));
            } else out.append(c);
        }
        out.append('"');
    }

    private static final class Parser {
        final String s;
        int i;

        Parser(String s) { this.s = s; }

        void ws() {
            while (i < s.length()) {
                char c = s.charAt(i);
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') i++;
                else break;
            }
        }

        Object value(int depth) {
            if (depth > MAX_DEPTH) throw new JsonException("nested too deep");
            if (i >= s.length()) throw new JsonException("unexpected end");
            char c = s.charAt(i);
            switch (c) {
                case '{': return obj(depth);
                case '[': return arr(depth);
                case '"': return str();
                case 't': return lit("true", Boolean.TRUE);
                case 'f': return lit("false", Boolean.FALSE);
                case 'n': return lit("null", null);
                default:
                    if (c == '-' || (c >= '0' && c <= '9')) return num();
                    throw new JsonException("unexpected '" + c + "' at " + i);
            }
        }

        Object lit(String word, Object v) {
            if (!s.startsWith(word, i)) throw new JsonException("bad literal at " + i);
            i += word.length();
            return v;
        }

        Object obj(int depth) {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            i++;
            ws();
            if (i < s.length() && s.charAt(i) == '}') { i++; return m; }
            while (true) {
                ws();
                if (i >= s.length() || s.charAt(i) != '"') throw new JsonException("expected key at " + i);
                String k = str();
                ws();
                if (i >= s.length() || s.charAt(i) != ':') throw new JsonException("expected ':' at " + i);
                i++;
                ws();
                m.put(k, value(depth + 1));
                ws();
                if (i >= s.length()) throw new JsonException("unexpected end");
                char c = s.charAt(i);
                if (c == ',') { i++; continue; }
                if (c == '}') { i++; return m; }
                throw new JsonException("expected ',' or '}' at " + i);
            }
        }

        Object arr(int depth) {
            List<Object> l = new ArrayList<Object>();
            i++;
            ws();
            if (i < s.length() && s.charAt(i) == ']') { i++; return l; }
            while (true) {
                ws();
                l.add(value(depth + 1));
                ws();
                if (i >= s.length()) throw new JsonException("unexpected end");
                char c = s.charAt(i);
                if (c == ',') { i++; continue; }
                if (c == ']') { i++; return l; }
                throw new JsonException("expected ',' or ']' at " + i);
            }
        }

        String str() {
            StringBuilder b = new StringBuilder();
            i++;
            while (true) {
                if (i >= s.length()) throw new JsonException("unterminated string");
                char c = s.charAt(i++);
                if (c == '"') return b.toString();
                if (c == '\\') {
                    if (i >= s.length()) throw new JsonException("bad escape");
                    char e = s.charAt(i++);
                    switch (e) {
                        case '"': b.append('"'); break;
                        case '\\': b.append('\\'); break;
                        case '/': b.append('/'); break;
                        case 'b': b.append('\b'); break;
                        case 'f': b.append('\f'); break;
                        case 'n': b.append('\n'); break;
                        case 'r': b.append('\r'); break;
                        case 't': b.append('\t'); break;
                        case 'u':
                            if (i + 4 > s.length()) throw new JsonException("bad \\u escape");
                            String hex = s.substring(i, i + 4);
                            try {
                                b.append((char) Integer.parseInt(hex, 16));
                            } catch (NumberFormatException ex) {
                                throw new JsonException("bad \\u escape");
                            }
                            i += 4;
                            break;
                        default: throw new JsonException("bad escape \\" + e);
                    }
                } else if (c < ' ') {
                    throw new JsonException("control character in string");
                } else {
                    b.append(c);
                }
            }
        }

        Object num() {
            int start = i;
            if (s.charAt(i) == '-') i++;
            while (i < s.length() && s.charAt(i) >= '0' && s.charAt(i) <= '9') i++;
            boolean integral = true;
            if (i < s.length() && s.charAt(i) == '.') {
                integral = false;
                i++;
                while (i < s.length() && s.charAt(i) >= '0' && s.charAt(i) <= '9') i++;
            }
            if (i < s.length() && (s.charAt(i) == 'e' || s.charAt(i) == 'E')) {
                integral = false;
                i++;
                if (i < s.length() && (s.charAt(i) == '+' || s.charAt(i) == '-')) i++;
                while (i < s.length() && s.charAt(i) >= '0' && s.charAt(i) <= '9') i++;
            }
            String t = s.substring(start, i);
            if (t.isEmpty() || "-".equals(t)) throw new JsonException("bad number at " + start);
            if (integral) {
                try {
                    return Long.valueOf(Long.parseLong(t));
                } catch (NumberFormatException ignored) {
                    // 超出 long 的整数按 double 走
                }
            }
            try {
                double d = Double.parseDouble(t);
                if (Double.isNaN(d) || Double.isInfinite(d)) throw new JsonException("non-finite number");
                return Double.valueOf(d);
            } catch (NumberFormatException e) {
                throw new JsonException("bad number at " + start);
            }
        }
    }
}
