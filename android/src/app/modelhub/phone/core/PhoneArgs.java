package app.modelhub.phone.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** 工具入参的宽松取值：模型给的 JSON 什么都可能是。照 dsh-Go 的 Args。纯 Java 8。 */
public final class PhoneArgs {
    private PhoneArgs() {}

    public static Map<String, Object> obj(String json) {
        if (json == null) return null;
        return PhoneJson.parseObject(json);
    }

    public static boolean provided(Map<String, Object> a, String key) {
        return a != null && a.containsKey(key) && a.get(key) != null;
    }

    /** 去空白后非空才返回，否则 null。 */
    public static String str(Map<String, Object> a, String key) {
        if (a == null) return null;
        Object v = a.get(key);
        if (v == null) return null;
        String s = v instanceof String ? (String) v : String.valueOf(v);
        s = s.trim();
        return s.isEmpty() ? null : s;
    }

    /** 原样返回（允许空串）。 */
    public static String text(Map<String, Object> a, String key) {
        if (a == null) return null;
        Object v = a.get(key);
        if (v == null) return null;
        return v instanceof String ? (String) v : String.valueOf(v);
    }

    public static Integer integer(Map<String, Object> a, String key) {
        if (a == null) return null;
        Object v = a.get(key);
        if (v instanceof Long) return Integer.valueOf((int) (long) (Long) v);
        if (v instanceof Integer) return (Integer) v;
        if (v instanceof Double) {
            double d = (Double) v;
            if (d == Math.rint(d) && !Double.isInfinite(d)) return Integer.valueOf((int) d);
            return null;
        }
        if (v instanceof String) {
            try { return Integer.valueOf(Integer.parseInt(((String) v).trim())); } catch (RuntimeException e) { return null; }
        }
        return null;
    }

    public static int intOr(Map<String, Object> a, String key, int fallback) {
        Integer v = integer(a, key);
        return v == null ? fallback : v.intValue();
    }

    public static Double dbl(Map<String, Object> a, String key) {
        if (a == null) return null;
        Object v = a.get(key);
        if (v instanceof Long) return Double.valueOf((double) (Long) v);
        if (v instanceof Integer) return Double.valueOf((double) (Integer) v);
        if (v instanceof Double) return (Double) v;
        if (v instanceof String) {
            try { return Double.valueOf(Double.parseDouble(((String) v).trim())); } catch (RuntimeException e) { return null; }
        }
        return null;
    }

    public static boolean bool(Map<String, Object> a, String key, boolean fallback) {
        if (a == null) return fallback;
        Object v = a.get(key);
        if (v == null) return fallback;
        if (v instanceof Boolean) return (Boolean) v;
        if (v instanceof Long) return ((Long) v).longValue() != 0L;
        if (v instanceof Integer) return ((Integer) v).intValue() != 0;
        if (v instanceof Double) return ((Double) v).doubleValue() != 0d;
        if (v instanceof String) {
            String s = ((String) v).trim().toLowerCase(java.util.Locale.ROOT);
            if (s.equals("true") || s.equals("1") || s.equals("yes")) return true;
            if (s.equals("false") || s.equals("0") || s.equals("no")) return false;
        }
        return fallback;
    }

    public static List<Object> list(Map<String, Object> a, String key) {
        if (a == null) return null;
        List<Object> out = PhoneJson.asArray(a.get(key));
        return out == null ? null : out;
    }

    public static List<Integer> intList(Map<String, Object> a, String key) {
        List<Object> raw = list(a, key);
        if (raw == null) return null;
        List<Integer> out = new ArrayList<Integer>();
        for (int i = 0; i < raw.size(); i++) {
            Object v = raw.get(i);
            if (v instanceof Long) out.add(Integer.valueOf((int) (long) (Long) v));
            else if (v instanceof Integer) out.add((Integer) v);
            else if (v instanceof Double && ((Double) v).doubleValue() == Math.rint(((Double) v).doubleValue())) out.add(Integer.valueOf((int) (double) (Double) v));
            else if (v instanceof String) {
                try { out.add(Integer.valueOf(Integer.parseInt(((String) v).trim()))); } catch (RuntimeException e) { return null; }
            } else return null;
        }
        return out;
    }

    /** 枚举取值；不在白名单里返回 null。 */
    public static String enumOr(Map<String, Object> a, String key, List<String> allowed) {
        String v = str(a, key);
        if (v == null) return null;
        for (int i = 0; i < allowed.size(); i++) if (allowed.get(i).equals(v)) return v;
        return null;
    }

    /** 只允许白名单键；出现别的键返回那个键名。 */
    public static String strayKey(Map<String, Object> a, String... allowed) {
        if (a == null) return null;
        for (Map.Entry<String, Object> e : a.entrySet()) {
            boolean ok = false;
            for (int i = 0; i < allowed.length; i++) if (allowed[i].equals(e.getKey())) { ok = true; break; }
            if (!ok) return e.getKey();
        }
        return null;
    }

    public static int clamp(int value, int lo, int hi) {
        return value < lo ? lo : (value > hi ? hi : value);
    }
}
