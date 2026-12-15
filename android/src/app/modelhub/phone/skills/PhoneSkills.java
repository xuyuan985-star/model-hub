package app.modelhub.phone.skills;

import app.modelhub.phone.a11y.ScreenMask;
import app.modelhub.phone.a11y.SensitiveWords;
import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneStore;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 技能：起草与生效分离（待确认 → 收下 → 试用 → 常用 / 停用）。照 dsh-Go 的 skills/。
 * 纯 Java 8，落盘走 PhoneStore；落盘前脱敏（控制字符、银行卡 / 身份证号）。
 */
public final class PhoneSkills {
    public static final int MAX_DRAFTS = 20;
    public static final long DRAFT_TTL_MS = 30L * 24L * 3600L * 1000L;
    public static final int MAX_MARKDOWN = 32 * 1024;
    public static final int MAX_NAME = 64;
    private static final String STORE_NAME = "phone-skills.json";
    private static final int WINDOW = 5;
    private static final int MISS_LIMIT = 3;

    public static final String STATE_TRIAL = "trial";
    public static final String STATE_ACTIVE = "active";
    public static final String STATE_SUSPENDED = "suspended";

    /** 中文五节，顺序固定。 */
    public static final String[] HEADINGS = {
            "入口", "步骤", "容易出错的地方", "怎样算办成", "什么时候停下交给你"};

    private static final Pattern NAME = Pattern.compile("phone-[a-z]+(?:-[a-z]+)*");
    private static final Pattern RESERVED = Pattern.compile("phone-task-[a-f0-9]{32}");

    public static final class Skill {
        public String name = "";
        public String display = "";
        public String description = "";
        public String whenToUse = "";
        public String body = "";
        public String state = STATE_TRIAL;
        public long updatedMs;
        public long learnedFrom;
        public final List<String> apps = new ArrayList<String>();
        /** 最近的可评价使用：true = 办成，false = 不灵。 */
        public final List<Boolean> uses = new ArrayList<Boolean>();

        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("name", name);
            m.put("display", display);
            m.put("description", description);
            m.put("whenToUse", whenToUse);
            m.put("body", body);
            m.put("state", state);
            m.put("updatedMs", Long.valueOf(updatedMs));
            m.put("learnedFrom", Long.valueOf(learnedFrom));
            m.put("apps", new ArrayList<String>(apps));
            List<Object> u = new ArrayList<Object>();
            for (int i = 0; i < uses.size(); i++) u.add(uses.get(i));
            m.put("uses", u);
            return m;
        }

        /** 网页层技能页形状。 */
        public Map<String, Object> toWire(String updated) {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("name", name);
            m.put("display", display);
            m.put("description", description);
            m.put("state", state);
            m.put("updated", updated);
            return m;
        }

        static Skill fromMap(Map<String, Object> m) {
            Skill s = new Skill();
            s.name = str(m.get("name"));
            s.display = str(m.get("display"));
            s.description = str(m.get("description"));
            s.whenToUse = str(m.get("whenToUse"));
            s.body = str(m.get("body"));
            s.state = str(m.get("state"));
            if (s.state.isEmpty()) s.state = STATE_TRIAL;
            s.updatedMs = num(m.get("updatedMs"));
            s.learnedFrom = num(m.get("learnedFrom"));
            List<Object> apps = PhoneJson.asArray(m.get("apps"));
            if (apps != null) for (int i = 0; i < apps.size(); i++) if (apps.get(i) instanceof String) s.apps.add((String) apps.get(i));
            List<Object> uses = PhoneJson.asArray(m.get("uses"));
            if (uses != null) for (int i = 0; i < uses.size(); i++) if (uses.get(i) instanceof Boolean) s.uses.add((Boolean) uses.get(i));
            return s;
        }
    }

    public static final class Draft {
        public String id = "";
        public String name = "";
        public String display = "";
        public String description = "";
        public String body = "";
        public long createdMs;

        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("id", id);
            m.put("name", name);
            m.put("display", display);
            m.put("description", description);
            m.put("body", body);
            m.put("createdMs", Long.valueOf(createdMs));
            return m;
        }

        static Draft fromMap(Map<String, Object> m) {
            Draft d = new Draft();
            d.id = str(m.get("id"));
            d.name = str(m.get("name"));
            d.display = str(m.get("display"));
            d.description = str(m.get("description"));
            d.body = str(m.get("body"));
            d.createdMs = num(m.get("createdMs"));
            return d;
        }

        /** 网页层草稿形状：{id,name,display,description,body} */
        public Map<String, Object> toWire() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("id", id);
            m.put("name", name);
            m.put("display", display);
            m.put("description", description);
            m.put("body", body);
            return m;
        }
    }

    private final PhoneStore store;
    private final List<Skill> skills = new ArrayList<Skill>();
    private final List<Draft> drafts = new ArrayList<Draft>();
    private long draftSeq = 1;

    public PhoneSkills(PhoneStore store) {
        this.store = store;
        load();
    }

    // ------------------------------------------------------------------ 读

    public synchronized List<Skill> all() { return new ArrayList<Skill>(skills); }

    public synchronized Skill find(String name) {
        if (name == null) return null;
        for (int i = 0; i < skills.size(); i++) if (skills.get(i).name.equals(name)) return skills.get(i);
        return null;
    }

    public synchronized List<Draft> draftList() { return new ArrayList<Draft>(drafts); }

    /** 技能脚本：正文里 ```json 围栏中的 {"steps":[...]}，没有则 null。 */
    public synchronized String script(String name) {
        Skill s = find(name);
        if (s == null) return null;
        String body = s.body;
        int fence = body.indexOf("```json");
        if (fence < 0) return null;
        int start = body.indexOf('\n', fence);
        if (start < 0) return null;
        int end = body.indexOf("```", start + 1);
        if (end < 0) return null;
        String json = body.substring(start + 1, end).trim();
        Map<String, Object> obj = PhoneJson.parseObject(json);
        if (obj == null || PhoneJson.asArray(obj.get("steps")) == null) return null;
        return json;
    }

    /** {skills:[{name,display,description,state,updated}], drafts:[{id,name,display,description,body}]} */
    public synchronized String json(long nowMs) {
        expire(nowMs);
        Map<String, Object> root = new LinkedHashMap<String, Object>();
        List<Object> out = new ArrayList<Object>();
        for (int i = 0; i < skills.size(); i++) out.add(skills.get(i).toWire(stamp(skills.get(i).updatedMs)));
        root.put("skills", out);
        List<Object> ds = new ArrayList<Object>();
        for (int i = 0; i < drafts.size(); i++) ds.add(drafts.get(i).toWire());
        root.put("drafts", ds);
        return PhoneJson.write(root);
    }

    // ------------------------------------------------------------------ 写

    /** 收下草稿（edited 与草稿同形状）；成功后进入试用。 */
    public synchronized String accept(String draftId, Map<String, Object> edited, long nowMs) {
        Draft d = null;
        for (int i = 0; i < drafts.size(); i++) if (drafts.get(i).id.equals(draftId)) { d = drafts.get(i); break; }
        if (d == null) return fail("草稿不存在或已过期");
        String name = edited != null && edited.get("name") instanceof String ? ((String) edited.get("name")).trim() : d.name;
        String body = edited != null && edited.get("body") instanceof String ? (String) edited.get("body") : d.body;
        String display = edited != null && edited.get("display") instanceof String ? (String) edited.get("display") : d.display;
        String description = edited != null && edited.get("description") instanceof String ? (String) edited.get("description") : d.description;
        if (!validName(name)) return fail("技能名字要形如 phone-短名（只含小写字母和连字符）");
        if (body == null || body.trim().isEmpty()) return fail("技能正文是空的");
        if (body.length() > MAX_MARKDOWN) return fail("技能正文超过 32KiB");
        Skill existing = find(name);
        if (existing != null && !existing.name.equals(d.name)) return fail("已有同名技能 " + name);
        Skill s = existing == null ? new Skill() : existing;
        String sanitized = sanitize(body);
        if (sanitized.isEmpty()) return fail("技能正文里有密码 / 验证码一类机密内容，整段没有收下；请删掉那几行再试");
        s.name = name;
        s.display = clean(display, 60);
        s.description = clean(description, 300);
        s.body = sanitized;
        s.state = STATE_TRIAL;
        s.updatedMs = nowMs;
        s.learnedFrom = d.createdMs;
        s.apps.clear();
        s.apps.addAll(appsOf(s.body));
        if (existing == null) skills.add(s);
        drafts.remove(d);
        persist();
        return ok();
    }

    public synchronized String discard(String draftId) {
        for (int i = 0; i < drafts.size(); i++) {
            if (drafts.get(i).id.equals(draftId)) { drafts.remove(i); persist(); return ok(); }
        }
        return fail("草稿不存在或已过期");
    }

    public synchronized String delete(String name) {
        for (int i = 0; i < skills.size(); i++) {
            if (skills.get(i).name.equals(name)) { skills.remove(i); persist(); return ok(); }
        }
        return fail("没有这个技能");
    }

    /** 导入 .md：frontmatter + 中文五节（顺序固定）。 */
    public synchronized String importMarkdown(String markdown, long nowMs) {
        if (markdown == null || markdown.trim().isEmpty()) return fail("文件是空的");
        if (markdown.length() > MAX_MARKDOWN) return fail("技能超过 32KiB");
        Parsed p = parse(markdown);
        if (p.error != null) return fail(p.error);
        Skill existing = find(p.name);
        Skill s = existing == null ? new Skill() : existing;
        s.name = p.name;
        s.display = clean(p.display.isEmpty() ? p.name : p.display, 60);
        s.description = clean(p.description, 300);
        s.whenToUse = clean(p.whenToUse, 300);
        String sanitized = sanitize(p.body);
        if (sanitized.isEmpty()) return fail("技能正文里有密码 / 验证码一类机密内容，整段没有导入；请删掉那几行再试");
        s.body = sanitized;
        s.state = p.state.isEmpty() ? STATE_TRIAL : p.state;
        s.updatedMs = nowMs;
        s.apps.clear();
        s.apps.addAll(p.apps.isEmpty() ? appsOf(s.body) : p.apps);
        if (existing == null) skills.add(s);
        persist();
        return ok();
    }

    /** 起草一份草稿（任务正常结束且 ≥3 步被手机接受时由工具层调用）。 */
    public synchronized Draft draft(String name, String display, String description, String body, long nowMs) {
        expire(nowMs);
        Draft d = new Draft();
        d.id = "d" + Long.toHexString(nowMs) + "-" + (draftSeq++);
        // R4-N12：正文被机密词整段丢弃时这份草稿不落盘（返回 null，调用方不用它）。
        String sanitized = sanitize(body);
        if (sanitized.isEmpty()) return null;
        d.name = name;
        d.display = clean(display, 60);
        d.description = clean(description, 300);
        d.body = sanitized;
        d.createdMs = nowMs;
        drafts.add(0, d);
        while (drafts.size() > MAX_DRAFTS) drafts.remove(drafts.size() - 1);
        persist();
        return d;
    }

    /** 记一次可评价使用：办成一次转常用；最近 5 次里 3 次不灵自动停用。 */
    public synchronized void recordUse(String name, boolean success, long nowMs) {
        Skill s = find(name);
        if (s == null) return;
        s.uses.add(Boolean.valueOf(success));
        while (s.uses.size() > WINDOW) s.uses.remove(0);
        int miss = 0;
        for (int i = 0; i < s.uses.size(); i++) if (!s.uses.get(i).booleanValue()) miss++;
        if (miss >= MISS_LIMIT) s.state = STATE_SUSPENDED;
        else if (success && STATE_TRIAL.equals(s.state)) s.state = STATE_ACTIVE;
        s.updatedMs = nowMs;
        persist();
    }

    /** 生成一个不冲突的 phone-<短名>。 */
    public synchronized String freshName(String seed) {
        String base = "flow";
        if (seed != null) {
            StringBuilder sb = new StringBuilder();
            String lower = seed.toLowerCase(java.util.Locale.ROOT);
            for (int i = 0; i < lower.length() && sb.length() < 12; i++) {
                char c = lower.charAt(i);
                if (c >= 'a' && c <= 'z') sb.append(c);
            }
            if (sb.length() >= 2) base = sb.toString();
        }
        String candidate = "phone-" + base;
        if (find(candidate) == null && !takenDraft(candidate)) return candidate;
        for (int i = 0; i < 26; i++) {
            String next = candidate + "-" + (char) ('a' + i);
            if (find(next) == null && !takenDraft(next)) return next;
        }
        return "phone-" + base + "-z";
    }

    private boolean takenDraft(String name) {
        for (int i = 0; i < drafts.size(); i++) if (drafts.get(i).name.equals(name)) return true;
        return false;
    }

    // ------------------------------------------------------------------ 文档

    public static boolean validName(String value) {
        return value != null && value.length() <= MAX_NAME && NAME.matcher(value).matches()
                && !RESERVED.matcher(value).matches();
    }

    /** 按五节标题渲染一份文档。 */
    public static String render(String name, String display, String description, String whenToUse,
                                List<String> apps, String state, String source, long learnedFrom,
                                String[] sections) {
        StringBuilder sb = new StringBuilder();
        sb.append("---\n");
        sb.append("name: ").append(name).append('\n');
        sb.append("description: ").append(PhoneJson.quote(description == null ? "" : description)).append('\n');
        sb.append("when-to-use: ").append(PhoneJson.quote(whenToUse == null ? "" : whenToUse)).append('\n');
        sb.append("display: ").append(PhoneJson.quote(display == null ? "" : display)).append('\n');
        sb.append("apps: [");
        if (apps != null) {
            for (int i = 0; i < apps.size(); i++) {
                if (i > 0) sb.append(", ");
                sb.append(PhoneJson.quote(apps.get(i)));
            }
        }
        sb.append("]\n");
        sb.append("source: ").append(source == null ? "learned" : source).append('\n');
        sb.append("state: ").append(state == null ? STATE_TRIAL : state).append('\n');
        sb.append("disable-model-invocation: true\n");
        sb.append("user-invocable: false\n");
        if (learnedFrom > 0) sb.append("learned-from: \"").append(learnedFrom).append("\"\n");
        sb.append("---\n");
        for (int i = 0; i < HEADINGS.length; i++) {
            sb.append('\n').append("## ").append(HEADINGS[i]).append('\n');
            sb.append(sections != null && i < sections.length && sections[i] != null ? sections[i].trim() : "").append('\n');
        }
        return sb.toString();
    }

    public static final class Parsed {
        public String name = "", display = "", description = "", whenToUse = "", state = "", body = "", error;
        public final List<String> apps = new ArrayList<String>();
    }

    /** 解析 frontmatter + 五节；任何不合规都返回 error，不抛异常。 */
    public static Parsed parse(String markdown) {
        Parsed p = new Parsed();
        String text = markdown.replace("\r\n", "\n").replace('\r', '\n');
        if (!text.startsWith("---\n")) { p.error = "第一行必须是 ---"; return p; }
        int end = text.indexOf("\n---", 3);
        if (end < 0) { p.error = "frontmatter 没有结束"; return p; }
        String front = text.substring(4, end + 1);
        String rest = text.substring(end + 4);
        String[] lines = front.split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            if (line.trim().isEmpty()) continue;
            int colon = line.indexOf(':');
            if (colon < 0) { p.error = "frontmatter 有无法识别的行：" + line; return p; }
            String key = line.substring(0, colon).trim();
            String value = unquote(line.substring(colon + 1).trim());
            if (key.equals("name")) p.name = value;
            else if (key.equals("display")) p.display = value;
            else if (key.equals("description")) p.description = value;
            else if (key.equals("when-to-use") || key.equals("whenToUse")) p.whenToUse = value;
            else if (key.equals("state")) p.state = value;
            else if (key.equals("apps")) {
                String inner = value.trim();
                if (inner.startsWith("[")) inner = inner.substring(1);
                if (inner.endsWith("]")) inner = inner.substring(0, inner.length() - 1);
                String[] parts = inner.split(",");
                for (int k = 0; k < parts.length; k++) {
                    String a = unquote(parts[k].trim());
                    if (!a.isEmpty()) p.apps.add(a);
                }
            }
        }
        if (!validName(p.name)) { p.error = "技能名字要形如 phone-短名（只含小写字母和连字符）"; return p; }
        if (p.state.isEmpty()) p.state = STATE_TRIAL;
        if (!p.state.equals(STATE_TRIAL) && !p.state.equals(STATE_ACTIVE) && !p.state.equals(STATE_SUSPENDED)) {
            p.error = "state 只能是 trial / active / suspended"; return p;
        }
        // 五节必须按序全中
        String[] aliases = {"前提", "流程", "容易出错的地方", "怎样算办成", "什么时候停下交给你"};
        int at = 0;
        int[] starts = new int[HEADINGS.length];
        int[] ends = new int[HEADINGS.length];
        for (int i = 0; i < HEADINGS.length; i++) {
            int found = -1;
            int from = at;
            while (from < rest.length()) {
                int line = rest.indexOf("\n## ", from);
                int head = line < 0 ? (rest.startsWith("## ") ? 0 : -1) : line + 1;
                if (head < 0) break;
                int eol = rest.indexOf('\n', head);
                String title = rest.substring(head + 3, eol < 0 ? rest.length() : eol).trim();
                if (title.equals(HEADINGS[i]) || title.equals(aliases[i])) { found = head; break; }
                from = eol < 0 ? rest.length() : eol + 1;
            }
            if (found < 0) { p.error = "缺少「## " + HEADINGS[i] + "」这一节"; return p; }
            starts[i] = found;
            int eol = rest.indexOf('\n', found);
            ends[i] = eol < 0 ? rest.length() : eol + 1;
            at = ends[i];
        }
        for (int i = 0; i < HEADINGS.length - 1; i++) {
            if (starts[i + 1] < ends[i]) { p.error = "五节顺序不对"; return p; }
        }
        if (rest.substring(0, starts[0]).trim().length() > 0) { p.error = "第一节之前不能有正文"; return p; }
        p.body = rest.trim();
        for (int i = 0; i < HEADINGS.length; i++) {
            int stop = i + 1 < HEADINGS.length ? starts[i + 1] : rest.length();
            if (rest.substring(ends[i], stop).trim().isEmpty()) { p.error = "「## " + HEADINGS[i] + "」这一节是空的"; return p; }
        }
        return p;
    }

    private static String unquote(String value) {
        String v = value.trim();
        if (v.length() >= 2 && v.charAt(0) == '"' && v.charAt(v.length() - 1) == '"') {
            Object parsed = null;
            try { parsed = PhoneJson.parse(v); } catch (RuntimeException e) { parsed = null; }
            if (parsed instanceof String) return (String) parsed;
            return v.substring(1, v.length() - 1);
        }
        if (v.length() >= 2 && v.charAt(0) == '\'' && v.charAt(v.length() - 1) == '\'') {
            return v.substring(1, v.length() - 1).replace("''", "'");
        }
        return v;
    }

    /** 落盘前脱敏：去控制字符、遮银行卡 / 身份证号、限长。 */
    public static String sanitize(String text) {
        if (text == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '\n' || c == '\t') sb.append(c);
            else if (c < 0x20 || c == 0x7f) continue;
            else sb.append(c);
        }
        // R4-N12：正文里出现密码 / 一次性口令一类机密词就整段丢弃，不落盘（遮号挡不住明文口令）。
        if (SensitiveWords.secretHit(sb.toString(), null, null) != null) return "";
        String out = ScreenMask.mask(sb.toString());
        return out.length() > MAX_MARKDOWN ? out.substring(0, MAX_MARKDOWN) : out;
    }

    public static String clean(String text, int cap) {
        String s = sanitize(text).replace('\n', ' ').trim();
        return s.length() > cap ? s.substring(0, cap) : s;
    }

    private static List<String> appsOf(String body) {
        List<String> out = new ArrayList<String>();
        if (body == null) return out;
        java.util.regex.Matcher m = Pattern.compile("[A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z0-9_]+)+").matcher(body);
        while (m.find() && out.size() < 8) {
            String pkg = m.group();
            if (pkg.startsWith("com.") || pkg.startsWith("cn.") || pkg.startsWith("org.") || pkg.startsWith("net.")) {
                if (!out.contains(pkg)) out.add(pkg);
            }
        }
        return out;
    }

    private static String stamp(long ms) {
        if (ms <= 0) return "";
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.ROOT);
        return f.format(new java.util.Date(ms));
    }

    // ------------------------------------------------------------------ 落盘

    private void expire(long nowMs) {
        for (int i = drafts.size() - 1; i >= 0; i--) {
            if (nowMs - drafts.get(i).createdMs > DRAFT_TTL_MS) drafts.remove(i);
        }
    }

    private void persist() {
        if (store == null) return;
        Map<String, Object> root = new LinkedHashMap<String, Object>();
        List<Object> ss = new ArrayList<Object>();
        for (int i = 0; i < skills.size(); i++) ss.add(skills.get(i).toMap());
        root.put("skills", ss);
        List<Object> ds = new ArrayList<Object>();
        for (int i = 0; i < drafts.size(); i++) ds.add(drafts.get(i).toMap());
        root.put("drafts", ds);
        root.put("draftSeq", Long.valueOf(draftSeq));
        store.write(STORE_NAME, PhoneJson.write(root));
    }

    private void load() {
        if (store == null) return;
        Map<String, Object> root = PhoneJson.parseObject(store.read(STORE_NAME));
        if (root == null) return;
        List<Object> ss = PhoneJson.asArray(root.get("skills"));
        if (ss != null) {
            for (int i = 0; i < ss.size(); i++) {
                Map<String, Object> m = PhoneJson.asObject(ss.get(i));
                if (m != null) skills.add(Skill.fromMap(m));
            }
        }
        List<Object> ds = PhoneJson.asArray(root.get("drafts"));
        if (ds != null) {
            for (int i = 0; i < ds.size(); i++) {
                Map<String, Object> m = PhoneJson.asObject(ds.get(i));
                if (m != null) drafts.add(Draft.fromMap(m));
            }
        }
        draftSeq = num(root.get("draftSeq"));
        if (draftSeq < 1) draftSeq = 1;
    }

    private static String str(Object v) { return v instanceof String ? (String) v : ""; }

    private static long num(Object v) {
        if (v instanceof Long) return ((Long) v).longValue();
        if (v instanceof Integer) return ((Integer) v).intValue();
        if (v instanceof Double) return (long) ((Double) v).doubleValue();
        return 0L;
    }

    private static String ok() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("ok", Boolean.TRUE);
        m.put("error", "");
        return PhoneJson.write(m);
    }

    public static String fail(String error) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("ok", Boolean.FALSE);
        m.put("error", error == null ? "失败" : error);
        return PhoneJson.write(m);
    }

}
