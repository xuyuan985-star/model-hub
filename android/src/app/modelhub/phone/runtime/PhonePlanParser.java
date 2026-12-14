package app.modelhub.phone.runtime;

import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneToolCatalog;
import app.modelhub.phone.runtime.PhonePlan.Action;
import app.modelhub.phone.runtime.PhonePlan.Condition;
import app.modelhub.phone.runtime.PhonePlan.Plan;
import app.modelhub.phone.runtime.PhonePlan.Selector;
import app.modelhub.phone.runtime.PhonePlan.Step;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * run 工具的计划解析，照 dsh-Go 的 runtime/PhonePlanParser.kt。纯 Java 8。
 * 解析失败抛 PlanException，文案直接给模型看。
 */
public final class PhonePlanParser {
    private PhonePlanParser() {}

    public static final int MAX_STEPS = 30;
    public static final int MAX_TEXT_CHARS = 2000;
    public static final int MAX_BACKGROUND_TEXT_CHARS = 500;
    public static final int MAX_SELECTOR_CHARS = 300;
    public static final int MAX_TOTAL_TEXT_CHARS = 65536;
    public static final int MAX_DEPTH = 8;
    public static final int MAX_CONDITION_ITEMS = 30;
    public static final int MAX_CONDITIONS = 256;
    public static final int MAX_TIMEOUT_MS = 60000;
    /** R4-RT-4：{app:包名} 条件里的包名上限；包名以前不计入文字总量。 */
    public static final int MAX_PACKAGE_CHARS = 255;

    private static final Pattern SCREEN_ID = Pattern.compile("[sb][1-9][0-9]*");
    private static final Set<String> STEP_COMMON = new HashSet<String>(Arrays.asList("do", "expect", "optional", "timeout_ms"));
    private static final Set<String> SELECTOR_KEYS = new HashSet<String>(
            Arrays.asList("screen", "id", "text", "desc", "view_id", "role", "in", "index"));
    private static final Set<String> LITERAL_KEYS = new HashSet<String>(
            Arrays.asList("text", "desc", "view_id", "role", "in", "index"));
    private static final Set<String> NUMBERED_KEYS = new HashSet<String>(Arrays.asList("screen", "id"));
    private static final Set<String> CONDITION_KEYS = new HashSet<String>(
            Arrays.asList("exists", "gone", "app", "changed", "text_equals", "any", "all"));

    public static final class PlanException extends RuntimeException {
        public PlanException(String message) { super(message); }
    }

    private static final class Ctx {
        boolean background;
        int textChars;
        int conditions;
    }

    /** steps + screen → Plan；skill 由上层换成脚本后再走同一份解析。 */
    public static Plan parse(Map<String, Object> args, String skillName) {
        Plan plan = new Plan();
        plan.skill = skillName;
        Ctx ctx = new Ctx();
        String screen = str(args, "screen");
        if (screen == null) screen = "main";
        if (!screen.equals("main") && !screen.equals("background")) {
            throw new PlanException("run 的 screen 只能是 main 或 background。");
        }
        plan.background = screen.equals("background");
        ctx.background = plan.background;

        List<Object> steps = PhoneJson.asArray(args.get("steps"));
        if (steps == null || steps.isEmpty()) throw new PlanException("run 需要 steps（非空数组）或 skill。");
        if (steps.size() > MAX_STEPS) throw new PlanException("run 最多 " + MAX_STEPS + " 步。");
        for (int i = 0; i < steps.size(); i++) {
            Map<String, Object> raw = PhoneJson.asObject(steps.get(i));
            if (raw == null) throw new PlanException("第 " + (i + 1) + " 步不是对象。");
            plan.steps.add(step(raw, ctx, i + 1));
        }
        if (ctx.textChars > MAX_TOTAL_TEXT_CHARS) throw new PlanException("run 的文字总量超过上限。");
        return plan;
    }

    /** 把技能脚本（{"steps":[...]}）解析成同一份计划。 */
    public static Plan parseScript(String scriptJson, boolean background, String skillName) {
        Map<String, Object> root = PhoneJson.parseObject(scriptJson);
        if (root == null) throw new PlanException("技能脚本不是 JSON 对象。");
        Map<String, Object> args = new java.util.LinkedHashMap<String, Object>();
        args.put("steps", root.get("steps"));
        args.put("screen", background ? "background" : "main");
        return parse(args, skillName);
    }

    // ------------------------------------------------------------------ 步骤

    private static Step step(Map<String, Object> raw, Ctx ctx, int index) {
        String doName = str(raw, "do");
        if (doName == null) throw new PlanException("第 " + index + " 步缺少 do。");
        Set<String> allowed = new HashSet<String>(STEP_COMMON);
        Action a = new Action();
        a.kind = doName;
        if (doName.equals("open")) {
            allowed.addAll(Arrays.asList("app", "url"));
            a.app = str(raw, "app");
            a.url = str(raw, "url");
            boolean hasApp = a.app != null, hasUrl = a.url != null;
            if (hasApp == hasUrl) throw new PlanException("第 " + index + " 步 open 需要 app 与 url 恰有一个。");
            text(ctx, hasApp ? a.app : a.url);
        } else if (doName.equals("tap")) {
            allowed.addAll(Arrays.asList("on", "long"));
            Map<String, Object> on = obj(raw, "on");
            if (on == null) throw new PlanException("第 " + index + " 步 tap 需要 on 选择器。");
            a.on = selector(on, ctx, MAX_DEPTH);
            a.longPress = bool(raw, "long");
        } else if (doName.equals("type")) {
            allowed.addAll(Arrays.asList("on", "text", "submit"));
            a.text = strictText(raw, "text");
            if (a.text == null) throw new PlanException("第 " + index + " 步 type 需要 text 字符串。");
            text(ctx, a.text);
            Map<String, Object> on = obj(raw, "on");
            if (on != null) a.on = selector(on, ctx, MAX_DEPTH);
            a.submit = bool(raw, "submit");
        } else if (doName.equals("scroll")) {
            allowed.addAll(Arrays.asList("on", "dir", "direction"));
            a.direction = str(raw, "dir");
            if (a.direction == null) a.direction = str(raw, "direction");
            if (a.direction == null) a.direction = "down";
            a.direction = a.direction.toLowerCase(java.util.Locale.ROOT);
            if (!PhoneToolCatalog.DIRECTIONS.contains(a.direction)) {
                throw new PlanException("第 " + index + " 步 scroll 的 dir 只能是 up / down / left / right。");
            }
            Map<String, Object> on = obj(raw, "on");
            if (on != null) a.on = selector(on, ctx, MAX_DEPTH);
        } else if (doName.equals("key")) {
            allowed.add("key");
            a.key = str(raw, "key");
            if (a.key == null) a.key = "back";
            a.key = a.key.toLowerCase(java.util.Locale.ROOT);
            if (!PhoneToolCatalog.KEYS.contains(a.key)) {
                throw new PlanException("第 " + index + " 步 key 只能是 back / home / recents / notifications。");
            }
        } else if (doName.equals("wait")) {
            allowed.add("until");
            Map<String, Object> until = obj(raw, "until");
            if (until == null) throw new PlanException("第 " + index + " 步 wait 需要 until 条件。");
            a.until = condition(until, ctx, 0);
        } else if (doName.equals("collect")) {
            allowed.addAll(Arrays.asList("on", "max_pages", "until"));
            Map<String, Object> on = obj(raw, "on");
            if (on == null) throw new PlanException("第 " + index + " 步 collect 需要 on 选择器。");
            a.on = selector(on, ctx, MAX_DEPTH);
            a.maxPages = clampInt(raw, "max_pages", 10, 1, 30);
            String until = str(raw, "until");
            if (until != null) { a.untilText = until; text(ctx, until); }
        } else if (doName.equals("read")) {
            // 没有专属字段
        } else {
            throw new PlanException("第 " + index + " 步的 do 不认识：" + doName
                    + "（可用 open / tap / type / scroll / key / wait / collect / read）。");
        }

        for (Map.Entry<String, Object> e : raw.entrySet()) {
            if (!allowed.contains(e.getKey())) {
                throw new PlanException("第 " + index + " 步有未知字段 " + e.getKey() + "。");
            }
        }

        Step s = new Step();
        s.action = a;
        Map<String, Object> expect = obj(raw, "expect");
        if (expect != null) s.expect = condition(expect, ctx, 0);
        s.optional = bool(raw, "optional");
        if (raw.containsKey("timeout_ms") && raw.get("timeout_ms") != null) {
            s.timeoutMs = Long.valueOf(clampInt(raw, "timeout_ms", MAX_TIMEOUT_MS, 1, MAX_TIMEOUT_MS));
        }
        return s;
    }

    // ------------------------------------------------------------------ 选择器

    private static Selector selector(Map<String, Object> raw, Ctx ctx, int depth) {
        if (depth < 1) throw new PlanException("选择器嵌套太深。");
        Selector s = new Selector();
        boolean numbered = raw.containsKey("screen") || raw.containsKey("id");
        boolean literal = false;
        for (String key : LITERAL_KEYS) if (raw.containsKey(key)) { literal = true; break; }
        if (numbered && literal) throw new PlanException("选择器不能同时用 {screen,id} 和字面字段。");
        for (Map.Entry<String, Object> e : raw.entrySet()) {
            if (!SELECTOR_KEYS.contains(e.getKey())) throw new PlanException("选择器有未知字段 " + e.getKey() + "。");
        }
        if (numbered) {
            String screen = str(raw, "screen");
            if (screen == null || raw.get("id") == null) throw new PlanException("编号选择器需要 screen 与 id。");
            Integer id = intOf(raw.get("id"));
            // R4-RT-2：编号从 1 起；0 / 负数 / 超出 int 范围的大数都直接报错，
            // 别让模型拿到一句「没找到目标」却不知道是编号写错了。
            if (id == null || id.intValue() < 1) {
                throw new PlanException("选择器的 id 要是正整数（本屏编号从 1 起）。");
            }
            if (!SCREEN_ID.matcher(screen).matches()) throw new PlanException("screen 要形如 s7（主屏）或 b3（后台屏）。");
            char want = ctx.background ? 'b' : 's';
            if (screen.charAt(0) != want) {
                throw new PlanException("这个计划的屏幕是 " + (ctx.background ? "background" : "main")
                        + "，选择器只能用 " + want + " 开头的屏幕号。");
            }
            s.byId = true;
            s.screen = screen;
            s.id = id.intValue();
            return s;
        }
        if (!literal) throw new PlanException("选择器至少要有一个 text / desc / view_id / role，或 {screen,id}。");
        s.text = selectorText(raw, "text", ctx);
        s.desc = selectorText(raw, "desc", ctx);
        s.viewId = selectorText(raw, "view_id", ctx);
        s.role = selectorText(raw, "role", ctx);
        Map<String, Object> within = obj(raw, "in");
        if (within != null) s.within = selector(within, ctx, depth - 1);
        if (raw.containsKey("index") && raw.get("index") != null) {
            Integer index = intOf(raw.get("index"));
            if (index == null || index.intValue() < 0) throw new PlanException("选择器的 index 要是非负整数。");
            s.index = index;
        }
        if (s.text == null && s.desc == null && s.viewId == null && s.role == null) {
            throw new PlanException("选择器至少要有一个 text / desc / view_id / role。");
        }
        return s;
    }

    private static String selectorText(Map<String, Object> raw, String key, Ctx ctx) {
        String v = str(raw, key);
        if (v == null) return null;
        if (v.length() > MAX_SELECTOR_CHARS) throw new PlanException("选择器的 " + key + " 太长（最多 " + MAX_SELECTOR_CHARS + " 字）。");
        ctx.textChars += v.length();
        return v;
    }

    // ------------------------------------------------------------------ 条件

    private static Condition condition(Map<String, Object> raw, Ctx ctx, int depth) {
        if (depth > MAX_DEPTH) throw new PlanException("条件嵌套太深。");
        if (++ctx.conditions > MAX_CONDITIONS) throw new PlanException("计划里的条件太多。");
        List<String> ops = new ArrayList<String>();
        for (Map.Entry<String, Object> e : raw.entrySet()) {
            if (!CONDITION_KEYS.contains(e.getKey())) throw new PlanException("条件有未知操作符 " + e.getKey() + "。");
            ops.add(e.getKey());
        }
        if (ops.size() != 1) throw new PlanException("条件必须恰有一个操作符（exists / gone / app / changed / text_equals / any / all）。");
        String op = ops.get(0);
        Condition c = new Condition();
        c.kind = op;
        Object value = raw.get(op);
        if (op.equals("exists") || op.equals("gone")) {
            Map<String, Object> sel = PhoneJson.asObject(value);
            if (sel == null) throw new PlanException(op + " 的值要是选择器对象。");
            c.selector = selector(sel, ctx, MAX_DEPTH);
        } else if (op.equals("app")) {
            String pkg = value instanceof String ? ((String) value).trim() : null;
            if (pkg == null || pkg.isEmpty()) throw new PlanException("app 的值要是包名字符串。");
            // R4-RT-4：包名按上限收口并计入文字总量，超长字符串不再白占内存。
            if (pkg.length() > MAX_PACKAGE_CHARS) {
                throw new PlanException("app 的包名太长（最多 " + MAX_PACKAGE_CHARS + " 字）。");
            }
            ctx.textChars += pkg.length();
            c.packageName = pkg;
        } else if (op.equals("changed")) {
            if (!Boolean.TRUE.equals(value)) throw new PlanException("changed 只接受 true。");
        } else if (op.equals("text_equals")) {
            Map<String, Object> m = PhoneJson.asObject(value);
            if (m == null) throw new PlanException("text_equals 的值要是 {on, text}。");
            Map<String, Object> sel = obj(m, "on");
            if (sel == null) throw new PlanException("text_equals 需要 on 选择器。");
            c.selector = selector(sel, ctx, MAX_DEPTH);
            String t = strictText(m, "text");
            if (t == null) throw new PlanException("text_equals 需要 text 字符串。");
            c.text = t;
            text(ctx, t);
        } else {
            List<Object> items = PhoneJson.asArray(value);
            if (items == null || items.isEmpty()) throw new PlanException(op + " 的值要是非空条件数组。");
            if (items.size() > MAX_CONDITION_ITEMS) throw new PlanException(op + " 最多 " + MAX_CONDITION_ITEMS + " 个子条件。");
            for (int i = 0; i < items.size(); i++) {
                Map<String, Object> child = PhoneJson.asObject(items.get(i));
                if (child == null) throw new PlanException(op + " 的第 " + (i + 1) + " 项不是条件对象。");
                c.children.add(condition(child, ctx, depth + 1));
            }
        }
        return c;
    }

    // ------------------------------------------------------------------ 取值

    private static void text(Ctx ctx, String value) {
        if (value == null) return;
        int cap = ctx.background ? MAX_BACKGROUND_TEXT_CHARS : MAX_TEXT_CHARS;
        if (value.length() > cap) {
            throw new PlanException("计划的文字超过上限（" + cap + " 字）。");
        }
        ctx.textChars += value.length();
    }

    private static int clampInt(Map<String, Object> raw, String key, int fallback, int lo, int hi) {
        Object v = raw.get(key);
        if (v == null) return fallback;
        Integer n = intOf(v);
        if (n != null) {
            int value = n.intValue();
            return value < lo ? lo : (value > hi ? hi : value);
        }
        // R4-RT-3：确实是整数但超出 int 范围：按正负夹到边界，不让它绕回成负数；非整数照旧报错。
        if (v instanceof Long) return ((Long) v).longValue() > 0L ? hi : lo;
        if (v instanceof Double) {
            double d = ((Double) v).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d) || d != Math.rint(d)) {
                throw new PlanException(key + " 要是整数。");
            }
            return d > 0d ? hi : lo;
        }
        throw new PlanException(key + " 要是整数。");
    }

    private static Map<String, Object> obj(Map<String, Object> raw, String key) {
        return raw == null ? null : PhoneJson.asObject(raw.get(key));
    }

    private static String str(Map<String, Object> raw, String key) {
        if (raw == null) return null;
        Object v = raw.get(key);
        if (!(v instanceof String)) return null;
        String s = ((String) v).trim();
        return s.isEmpty() ? null : s;
    }

    /** 字符串原样（允许空串）。 */
    private static String strictText(Map<String, Object> raw, String key) {
        if (raw == null) return null;
        Object v = raw.get(key);
        return v instanceof String ? (String) v : null;
    }

    private static boolean bool(Map<String, Object> raw, String key) {
        return raw != null && Boolean.TRUE.equals(raw.get(key));
    }

    /** R4-RT-3：超 int 范围的值不能静默截断（9223372036854775807 会绕成 -1），返回 null 让调用方报错。 */
    private static Integer intOf(Object v) {
        if (v instanceof Long) {
            long l = ((Long) v).longValue();
            if (l < Integer.MIN_VALUE || l > Integer.MAX_VALUE) return null;
            return Integer.valueOf((int) l);
        }
        if (v instanceof Integer) return (Integer) v;
        if (v instanceof Double) {
            double d = ((Double) v).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) return null;
            if (d != Math.rint(d)) return null;
            if (d < Integer.MIN_VALUE || d > Integer.MAX_VALUE) return null;
            return Integer.valueOf((int) d);
        }
        return null;
    }
}
