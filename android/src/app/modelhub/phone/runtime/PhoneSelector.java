package app.modelhub.phone.runtime;

import app.modelhub.PhoneContracts.Element;
import app.modelhub.PhoneContracts.ScreenSnapshot;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 选择器解析，照 dsh-Go 的 runtime/PhoneSelector.kt。纯 Java 8。
 * 编号选择器只在 referenceId 那一屏有效：先在参考屏按 id 取元素，绑成字面属性，再到当前屏按字面匹配。
 */
public final class PhoneSelector {
    private PhoneSelector() {}

    public static final int FOUND = 0;
    public static final int NOT_FOUND = 1;
    public static final int AMBIGUOUS = 2;

    /** 一次解析结果：命中的元素，或歧义候选。 */
    public static final class Resolved {
        public final int state;
        public final Element element;
        /** scope=true 表示父级或序号无法确定，歧义不能当成立。 */
        public final boolean scope;
        public final List<Element> candidates;

        private Resolved(int state, Element element, boolean scope, List<Element> candidates) {
            this.state = state;
            this.element = element;
            this.scope = scope;
            this.candidates = candidates;
        }

        public static Resolved found(Element e) { return new Resolved(FOUND, e, false, null); }
        public static Resolved notFound() { return new Resolved(NOT_FOUND, null, false, null); }
        public static Resolved ambiguous(boolean scope, List<Element> candidates) {
            return new Resolved(AMBIGUOUS, null, scope, candidates);
        }

        public boolean isFound() { return state == FOUND; }
        public boolean isNotFound() { return state == NOT_FOUND; }
        public boolean isAmbiguous() { return state == AMBIGUOUS; }
    }

    /** 当前屏 + 参考屏（编号选择器绑字面用）。 */
    public static final class Frame {
        public ScreenSnapshot snapshot;
        public ScreenSnapshot reference;
        public boolean background;
    }

    /**
     * 解析一个选择器。
     * @param literal 已经绑好字面的选择器（byId=false）
     */
    public static Resolved resolve(PhonePlan.Selector selector, Frame frame) {
        // R4-RT-8：frame 为空（调用方没给现场）时直接算「没找到」，别在 frame.reference 上空指针。
        if (selector == null || frame == null) return Resolved.notFound();
        if (selector.byId) {
            PhonePlan.Selector bound = bind(selector, frame);
            if (bound == null) return Resolved.notFound();
            return resolveLiteral(bound, frame, 0);
        }
        return resolveLiteral(selector, frame, 0);
    }

    /** 把 {screen,id} 绑成字面选择器；参考屏缺元素或 id 不存在返回 null。 */
    public static PhonePlan.Selector bind(PhonePlan.Selector numbered, Frame frame) {
        if (numbered == null || !numbered.byId) return numbered;
        ScreenSnapshot ref = frame.reference;
        if (ref == null || ref.elements == null) return null;
        if (numbered.screen != null && ref.id != null && !numbered.screen.equals(ref.id)) {
            // 编号只属于 referenceId 那一屏；参考屏换了就认不出来
            return null;
        }
        Element target = null;
        for (int i = 0; i < ref.elements.size(); i++) {
            Element e = ref.elements.get(i);
            if (e != null && e.id == numbered.id) { target = e; break; }
        }
        if (target == null) return null;
        PhonePlan.Selector bound = new PhonePlan.Selector();
        bound.byId = false;
        String label = firstNonBlank(target.label, target.fullText, target.value);
        if (label != null) bound.text = label;
        if (!isBlank(target.viewId)) bound.viewId = target.viewId;
        String role = roleOf(target);
        if (role != null) bound.role = role;
        // 字面绑定可能与同屏多个元素重名：绑父级收窄，仍不唯一再由调用方按 index 消歧
        if (target.parentId != null && ref.elements != null) {
            Element parent = null;
            for (int i = 0; i < ref.elements.size(); i++) {
                Element e = ref.elements.get(i);
                if (e != null && e.id == target.parentId.intValue()) { parent = e; break; }
            }
            if (parent != null) {
                PhonePlan.Selector within = new PhonePlan.Selector();
                String pl = firstNonBlank(parent.label, parent.fullText, parent.viewId);
                if (pl != null) within.text = pl;
                if (!isBlank(parent.viewId)) within.viewId = parent.viewId;
                if (within.text != null || within.viewId != null) bound.within = within;
            }
        }
        bound.bound = bound;
        return bound;
    }

    private static Resolved resolveLiteral(PhonePlan.Selector sel, Frame frame, int depth) {
        if (depth > PhonePlanParser.MAX_DEPTH) return Resolved.notFound();
        ScreenSnapshot snap = frame.snapshot;
        if (snap == null || snap.elements == null) return Resolved.notFound();

        // 先定作用域（in），再在作用域里按字面属性筛
        List<Element> scope = null;
        if (sel.within != null) {
            Resolved inner = resolveLiteral(sel.within, frame, depth + 1);
            if (!inner.isFound()) return inner.state == AMBIGUOUS ? inner : Resolved.notFound();
            scope = childrenOf(snap, inner.element);
        }

        // R4-RT-6：没有任何字面条件的「选择器」（只有解析器能造出来）不能当成匹配全部，
        // 否则整屏元素都进候选，报成「目标不唯一」而不是「没找到」。
        if (sel.text == null && sel.desc == null && sel.viewId == null && sel.role == null) {
            return Resolved.notFound();
        }
        List<Element> hits = new ArrayList<Element>();
        List<Element> pool = scope != null ? scope : snap.elements;
        for (int i = 0; i < pool.size(); i++) {
            Element e = pool.get(i);
            if (e == null) continue;
            if (!matches(sel, e)) continue;
            hits.add(e);
        }
        if (hits.isEmpty()) return Resolved.notFound();
        if (sel.index != null) {
            int idx = sel.index.intValue();
            if (idx >= hits.size()) return Resolved.notFound();
            // 序号只在当前屏完整时才可信
            if (!snap.captureComplete) return Resolved.ambiguous(true, hits);
            return Resolved.found(hits.get(idx));
        }
        if (hits.size() == 1) return Resolved.found(hits.get(0));
        return Resolved.ambiguous(false, hits);
    }

    /** 取某元素的直接子集（parentId 指向它的元素）。 */
    private static List<Element> childrenOf(ScreenSnapshot snap, Element parent) {
        List<Element> out = new ArrayList<Element>();
        if (snap.elements == null || parent == null) return out;
        for (int i = 0; i < snap.elements.size(); i++) {
            Element e = snap.elements.get(i);
            if (e != null && e.parentId != null && e.parentId.intValue() == parent.id) out.add(e);
        }
        return out;
    }

    private static boolean matches(PhonePlan.Selector sel, Element e) {
        // R4-RT-7：编号选择器绑字面时会把 value 算进身份（bind），这里必须也认 value，
        // 否则标签和全文都空、只有值的输入框绑出来永远匹配不上。
        if (sel.text != null && !equalsText(sel.text, firstNonBlank(e.label, e.fullText, e.value))) return false;
        if (sel.desc != null && !equalsText(sel.desc, e.fullText)) return false;
        if (sel.viewId != null) {
            String id = e.viewId == null ? "" : e.viewId;
            String tail = id.contains("/") ? id.substring(id.lastIndexOf('/') + 1) : id;
            if (!id.equals(sel.viewId) && !tail.equals(sel.viewId)) return false;
        }
        if (sel.role != null) {
            String role = roleOf(e);
            if (role == null || !role.equalsIgnoreCase(sel.role)) return false;
        }
        return true;
    }

    private static boolean equalsText(String want, String have) {
        if (have == null) return false;
        return want.trim().equals(have.trim());
    }

    /** role 归一：input / list / item 及其别名词。 */
    public static String roleOf(Element e) {
        if (e == null) return null;
        String role = e.role == null ? "" : e.role.trim();
        if (role.isEmpty()) return "item";
        if (role.equals("input") || role.equals("list")) return role;
        if (role.equals("item")) {
            String label = firstNonBlank(e.label, e.fullText);
            if (label == null) return "item";
            if (label.contains("按钮")) return "button";
            if (label.contains("标签")) return "tab";
            if (label.contains("文本")) return "text";
            if (label.contains("图片")) return "image";
            if (label.contains("标题")) return "heading";
            if (label.contains("开关")) return "switch";
            if (label.contains("勾选框")) return "checkbox";
            if (label.contains("单选")) return "radio";
            if (label.contains("滑块")) return "slider";
            if (label.contains("下拉框")) return "combobox";
            if (label.contains("链接")) return "link";
            return "item";
        }
        return role.toLowerCase(Locale.ROOT);
    }

    private static String firstNonBlank(String... values) {
        for (int i = 0; i < values.length; i++) {
            if (values[i] != null && !values[i].trim().isEmpty()) return values[i];
        }
        return null;
    }

    private static boolean isBlank(String s) { return s == null || s.trim().isEmpty(); }
}
