package app.modelhub.phone.runtime;

import java.util.ArrayList;
import java.util.List;

/**
 * run 工具的计划类型，照 dsh-Go 的 runtime/PhonePlan.kt。纯 Java 8，不碰 Android 类型。
 * 解析只做一次，执行直接用这些类型。
 */
public final class PhonePlan {
    private PhonePlan() {}

    /** 计划走的屏幕：主屏（s 号）或后台屏（b 号）。 */
    public static final class Plan {
        public final List<Step> steps = new ArrayList<Step>();
        public boolean background;
        /** 只记录入参归一化，不当作观察或回执。 */
        public final List<String> warnings = new ArrayList<String>();
        public String skill;
    }

    public static final class Step {
        public Action action;
        public Condition expect;
        public boolean optional;
        public Long timeoutMs;
    }

    /** do ∈ open|tap|type|scroll|key|wait|collect|read */
    public static final class Action {
        public String kind;
        // open
        public String app, url;
        // tap / type / scroll / collect
        public Selector on;
        public boolean longPress;
        public String text;
        public boolean submit;
        public String direction;   // up|down|left|right
        public String key;         // back|home|recents|notifications
        public Condition until;    // wait
        public int maxPages = 10;  // collect
        public String untilText;   // collect

        public String name() { return kind; }
    }

    /** 选择器：{screen,id} 编号，或 {text,desc,view_id,role,in,index} 字面合取。 */
    public static final class Selector {
        public boolean byId;
        public String screen;
        public int id;
        public String text, desc, viewId, role;
        public Selector within;
        public Integer index;
        /** 编号选择器绑出来的字面身份（只在当前这次解析里用）。 */
        public Selector bound;

        public Selector copy() {
            Selector s = new Selector();
            s.byId = byId; s.screen = screen; s.id = id;
            s.text = text; s.desc = desc; s.viewId = viewId; s.role = role;
            s.within = within == null ? null : within.copy();
            s.index = index;
            return s;
        }

        /** 给模型看的一句描述（不含屏幕文字）。 */
        public String describe() {
            if (byId) return "{" + screen + "," + id + "}";
            StringBuilder sb = new StringBuilder("{");
            if (text != null) sb.append("text=").append(text);
            if (desc != null) { if (sb.length() > 1) sb.append(","); sb.append("desc=").append(desc); }
            if (viewId != null) { if (sb.length() > 1) sb.append(","); sb.append("view_id=").append(viewId); }
            if (role != null) { if (sb.length() > 1) sb.append(","); sb.append("role=").append(role); }
            if (index != null) { if (sb.length() > 1) sb.append(","); sb.append("index=").append(index); }
            if (within != null) { if (sb.length() > 1) sb.append(","); sb.append("in=").append(within.describe()); }
            return sb.append("}").toString();
        }
    }

    /** 条件：exists|gone|app|changed|text_equals|any|all */
    public static final class Condition {
        public String kind;
        public Selector selector;
        public String packageName;
        public String text;
        public final List<Condition> children = new ArrayList<Condition>();

        public String describe() {
            if (kind == null) return "{}";
            if (kind.equals("exists") || kind.equals("gone")) return "{" + kind + ":" + (selector == null ? "?" : selector.describe()) + "}";
            if (kind.equals("app")) return "{app:" + packageName + "}";
            if (kind.equals("changed")) return "{changed:true}";
            if (kind.equals("text_equals")) return "{text_equals:" + (selector == null ? "?" : selector.describe()) + "}";
            StringBuilder sb = new StringBuilder("{" + kind + ":[");
            for (int i = 0; i < children.size(); i++) {
                if (i > 0) sb.append(",");
                sb.append(children.get(i).describe());
            }
            return sb.append("]}").toString();
        }
    }
}
