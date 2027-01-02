package app.modelhub.phone.runtime;

import app.modelhub.PhoneContracts.Element;
import app.modelhub.PhoneContracts.ScreenSnapshot;
import app.modelhub.phone.runtime.PhonePlan.Condition;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 条件求值，照 dsh-Go 的 runtime/RuntimeConditions.kt。纯 Java 8。
 * 三态：Met / Pending / Ambiguous。Pending 表示「现在还不能判定」，继续等。
 */
public final class RuntimeConditions {
    private RuntimeConditions() {}

    public static final int MET = 0;
    public static final int PENDING = 1;
    public static final int AMBIGUOUS = 2;

    public static final class Check {
        public final int state;
        public final List<Element> candidates;

        private Check(int state, List<Element> candidates) {
            this.state = state;
            this.candidates = candidates;
        }

        public static Check met() { return new Check(MET, null); }
        public static Check pending() { return new Check(PENDING, null); }
        public static Check ambiguous(List<Element> candidates) { return new Check(AMBIGUOUS, candidates); }

        public boolean isMet() { return state == MET; }
        public boolean isPending() { return state == PENDING; }
        public boolean isAmbiguous() { return state == AMBIGUOUS; }

        /** 给模型的一句中文说明。 */
        public String describe(Condition condition) {
            if (isMet()) return "条件已满足：" + condition.describe();
            if (isPending()) return "条件还没满足：" + condition.describe();
            StringBuilder sb = new StringBuilder("条件目标不唯一（").append(condition.describe()).append("）：");
            if (candidates != null) {
                int n = Math.min(candidates.size(), 6);
                for (int i = 0; i < n; i++) {
                    Element e = candidates.get(i);
                    if (e == null) continue;
                    if (i > 0) sb.append("；");
                    sb.append("[").append(e.id).append("] ");
                    String label = e.label != null ? e.label : e.fullText;
                    sb.append(label == null ? "(无文字)" : label);
                }
            }
            return sb.append("。请读屏后用编号或更精确的选择器重试。").toString();
        }
    }

    /** 一次求值需要的现场：当前屏、参考屏（绑编号用）、动作前的屏与观察键。 */
    public static final class State {
        public PhoneSelector.Frame frame;
        public ScreenSnapshot before;
        public Set<String> beforeKeys;
        public Set<String> nowKeys;
    }

    private static boolean comparable(ScreenSnapshot s) {
        return s!=null && s.captureComplete && !s.hidden && !s.unreadable && !s.secure &&
                s.packageName!=null && !s.packageName.isEmpty();
    }

    public static Check evaluate(Condition c, State state) {
        if (c == null) return Check.met();
        if (c.kind == null) return Check.met();
        if (c.kind.equals("exists")) {
            PhoneSelector.Resolved r = PhoneSelector.resolve(c.selector, state.frame);
            if (r.isFound()) return Check.met();
            if (r.isAmbiguous()) return r.scope ? Check.ambiguous(r.candidates) : Check.met();
            return Check.pending();
        }
        if (c.kind.equals("gone")) {
            PhoneSelector.Resolved r = PhoneSelector.resolve(c.selector, state.frame);
            if (r.isFound()) return Check.pending();
            if (r.isAmbiguous()) return Check.pending();
            ScreenSnapshot snap = state.frame == null ? null : state.frame.snapshot;
            boolean complete = snap != null && snap.captureComplete && !snap.hidden && !snap.unreadable;
            return complete ? Check.met() : Check.pending();
        }
        if (c.kind.equals("app")) {
            ScreenSnapshot snap = state.frame == null ? null : state.frame.snapshot;
            String pkg = snap == null ? null : snap.packageName;
            return pkg != null && pkg.equals(c.packageName) ? Check.met() : Check.pending();
        }
        if (c.kind.equals("changed")) {
            ScreenSnapshot before=state.before;
            ScreenSnapshot now=state.frame==null?null:state.frame.snapshot;
            if (!comparable(before) || !comparable(now)) return Check.pending();
            if (!before.packageName.equals(now.packageName)) return Check.met();
            // A missing authorization or a temporarily unreadable display is
            // not proof of a change. Compare actual readings only in scope.
            if (before.numericDisplay!=null || now.numericDisplay!=null) {
                if (before.numericDisplay==null || now.numericDisplay==null || before.visionWindowId<0 ||
                        before.visionWindowId!=now.visionWindowId || before.visionWindowEpoch!=now.visionWindowEpoch)
                    return Check.pending();
                if (!before.numericDisplay.equals(now.numericDisplay)) return Check.met();
            }
            if (state.beforeKeys == null || state.nowKeys == null) return Check.pending();
            return state.beforeKeys.equals(state.nowKeys) ? Check.pending() : Check.met();
        }
        if (c.kind.equals("text_equals")) {
            PhoneSelector.Resolved r = PhoneSelector.resolve(c.selector, state.frame);
            if (r.isNotFound()) return Check.pending();
            if (r.isAmbiguous()) return Check.ambiguous(r.candidates);
            Element e = r.element;
            String role = PhoneSelector.roleOf(e);
            String have = "input".equals(role) ? (e.value != null ? e.value : e.label) : e.label;
            if (have == null) have = e.fullText;
            return (have != null && have.trim().equals(c.text == null ? "" : c.text.trim())) ? Check.met() : Check.pending();
        }
        if (c.kind.equals("any")) {
            Check firstAmbiguous = null;
            for (int i = 0; i < c.children.size(); i++) {
                Check sub = evaluate(c.children.get(i), state);
                if (sub.isMet()) return Check.met();
                if (sub.isAmbiguous() && firstAmbiguous == null) firstAmbiguous = sub;
            }
            return firstAmbiguous != null ? firstAmbiguous : Check.pending();
        }
        if (c.kind.equals("all")) {
            boolean all = true;
            for (int i = 0; i < c.children.size(); i++) {
                Check sub = evaluate(c.children.get(i), state);
                if (sub.isAmbiguous()) return sub;
                if (!sub.isMet()) all = false;
            }
            return all ? Check.met() : Check.pending();
        }
        return Check.pending();
    }

    /** 观察键：用于 changed 判定（不含坐标与内部编号）。 */
    public static Set<String> keys(ScreenSnapshot snap) {
        Set<String> out = new LinkedHashSet<String>();
        if (snap == null || snap.elements == null) return out;
        for (int i = 0; i < snap.elements.size(); i++) {
            Element e = snap.elements.get(i);
            if (e == null || e.secret || e.password) continue;
            StringBuilder sb = new StringBuilder();
            sb.append(e.kind == null ? "" : e.kind).append('|');
            sb.append(PhoneSelector.roleOf(e)).append('|');
            sb.append(e.viewId == null ? "" : e.viewId).append('|');
            sb.append(e.label == null ? "" : e.label).append('|');
            sb.append(e.editable || e.value == null ? "" : e.value).append('|');
            sb.append(e.checkable).append('|').append(e.checked).append('|').append(e.selected)
                    .append('|').append(e.enabled).append('|').append(e.focused);
            out.add(sb.toString());
        }
        return out;
    }

    /** 候选列表（给歧义说明用）。 */
    public static List<Element> candidatesOf(PhoneSelector.Resolved r) {
        List<Element> out = new ArrayList<Element>();
        if (r != null && r.candidates != null) out.addAll(r.candidates);
        return out;
    }
}
