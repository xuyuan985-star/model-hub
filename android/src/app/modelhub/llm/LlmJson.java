package app.modelhub.llm;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 端侧模型这一层的 JSON 小工具。
 * 项目没有 Gson / Jackson，android.jar 自带的 org.json 就够用。
 *
 * <p>只做三件事：安全取值、拼固定形状的出参（PhoneContracts 约定根对象含 {ok,text,error}）、
 * 吞掉理论上不会发生的 JSONException（key 固定、值都做过有限性检查）。</p>
 */
public final class LlmJson {
    private LlmJson() { }

    public static void put(JSONObject o, String key, Object value) {
        if (o == null) return;
        try {
            o.put(key, value);
        } catch (JSONException e) {
            // key 是常量、value 已检查过 NaN/Infinity，理论上到不了这里
        }
    }

    public static void put(JSONObject o, String key, long value) {
        put(o, key, Long.valueOf(value));
    }

    public static void put(JSONObject o, String key, int value) {
        put(o, key, Integer.valueOf(value));
    }

    public static void put(JSONObject o, String key, boolean value) {
        put(o, key, Boolean.valueOf(value));
    }

    public static void put(JSONObject o, String key, double value) {
        double v = value;
        if (Double.isNaN(v) || Double.isInfinite(v)) v = 0d;
        put(o, key, Double.valueOf(v));
    }

    /** 出参根对象：固定含 ok / text / error 三个键，其余键由调用方自己加。 */
    public static JSONObject base(boolean ok, String text, String error) {
        JSONObject o = new JSONObject();
        put(o, "ok", ok);
        put(o, "text", text == null ? "" : text);
        put(o, "error", error == null ? "" : error);
        return o;
    }

    public static String out(JSONObject o) {
        return o == null ? "{}" : o.toString();
    }

    public static String fail(String error) {
        return out(base(false, "", error));
    }

    public static JSONObject parse(String s) {
        if (s == null || s.trim().isEmpty()) return null;
        try {
            return new JSONObject(s);
        } catch (Throwable t) {
            return null;
        }
    }

    public static String optString(JSONObject o, String key, String def) {
        if (o == null || !o.has(key) || o.isNull(key)) return def;
        Object v = o.opt(key);
        if (v instanceof String) return (String) v;
        return String.valueOf(v);
    }

    public static int optInt(JSONObject o, String key, int def) {
        if (o == null || !o.has(key) || o.isNull(key)) return def;
        Object v = o.opt(key);
        if (v instanceof Number) return ((Number) v).intValue();
        try {
            return Integer.parseInt(String.valueOf(v).trim());
        } catch (RuntimeException e) {
            return def;
        }
    }

    public static long optLong(JSONObject o, String key, long def) {
        if (o == null || !o.has(key) || o.isNull(key)) return def;
        Object v = o.opt(key);
        if (v instanceof Number) return ((Number) v).longValue();
        try {
            return Long.parseLong(String.valueOf(v).trim());
        } catch (RuntimeException e) {
            return def;
        }
    }

    public static double optDouble(JSONObject o, String key, double def) {
        if (o == null || !o.has(key) || o.isNull(key)) return def;
        Object v = o.opt(key);
        if (v instanceof Number) return ((Number) v).doubleValue();
        try {
            return Double.parseDouble(String.valueOf(v).trim());
        } catch (RuntimeException e) {
            return def;
        }
    }

    public static boolean optBool(JSONObject o, String key, boolean def) {
        if (o == null || !o.has(key) || o.isNull(key)) return def;
        Object v = o.opt(key);
        if (v instanceof Boolean) return ((Boolean) v).booleanValue();
        String s = String.valueOf(v).trim();
        return "true".equalsIgnoreCase(s) || "1".equals(s);
    }

    /** stop 序列：既接受数组也接受单个字符串，空串直接丢掉。 */
    public static String[] optStringArray(JSONObject o, String key) {
        if (o == null || !o.has(key) || o.isNull(key)) return new String[0];
        Object v = o.opt(key);
        List<String> out = new ArrayList<String>();
        if (v instanceof JSONArray) {
            JSONArray a = (JSONArray) v;
            for (int i = 0; i < a.length(); i++) {
                Object e = a.opt(i);
                if (e == null || JSONObject.NULL.equals(e)) continue;
                String s = String.valueOf(e);
                if (!s.isEmpty()) out.add(s);
            }
        } else if (v instanceof String) {
            String s = (String) v;
            if (!s.isEmpty()) out.add(s);
        }
        return out.toArray(new String[0]);
    }

    public static int clamp(int v, int lo, int hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    public static double clamp(double v, double lo, double hi) {
        if (Double.isNaN(v)) return lo;
        return v < lo ? lo : (v > hi ? hi : v);
    }
}
