package app.modelhub.phone.a11y;

import java.util.ArrayList;
import java.util.List;

import app.modelhub.PhoneContracts;

/**
 * 动作前复核目标：上一屏的编号在新屏里还对不对得上。
 * 语义照抄 dsh-Go 的 DispatchTargetMatch.kt —— 对不上就明说没执行，让模型看新屏再选，不猜。
 */
public final class DispatchTargetMatch {
    private DispatchTargetMatch() {}

    /** 目标的身份：位置之外还要看角色、标签和勾选状态。 */
    public static final class Identity {
        public final int windowId;
        public final String kind;
        public final String role;
        public final String viewId;
        public final String label;
        // Keep grouping duplicates by the visible label, but verify the uncut, masked name before dispatch.
        private final String fullLabel;
        public final Boolean checked;
        public final String listClassName;
        /** R3-N06：目标所在的包，跨 App 的同位置同标签控件不算「还是它」。 */
        public final String packageName;

        public Identity(int windowId, String kind, String role, String viewId, String label,
                        Boolean checked, String listClassName, String packageName) {
            this(windowId, kind, role, viewId, label, checked, listClassName, packageName, label);
        }

        private Identity(int windowId, String kind, String role, String viewId, String label,
                         Boolean checked, String listClassName, String packageName, String fullLabel) {
            this.windowId = windowId;
            this.kind = kind;
            this.role = role;
            this.viewId = viewId;
            this.label = label;
            this.fullLabel = fullLabel;
            this.checked = checked;
            this.listClassName = listClassName;
            this.packageName = packageName;
        }

        @Override public boolean equals(Object o) {
            if (this == o) return true;
            if (!(o instanceof Identity)) return false;
            Identity other = (Identity) o;
            return windowId == other.windowId
                    && eq(kind, other.kind) && eq(role, other.role) && eq(viewId, other.viewId)
                    && eq(label, other.label) && eq(checked, other.checked)
                    && eq(listClassName, other.listClassName)
                    && eq(packageName, other.packageName);
        }

        @Override public int hashCode() {
            int h = windowId;
            h = 31 * h + (kind == null ? 0 : kind.hashCode());
            h = 31 * h + (role == null ? 0 : role.hashCode());
            h = 31 * h + (viewId == null ? 0 : viewId.hashCode());
            h = 31 * h + (label == null ? 0 : label.hashCode());
            h = 31 * h + (checked == null ? 0 : checked.hashCode());
            h = 31 * h + (listClassName == null ? 0 : listClassName.hashCode());
            h = 31 * h + (packageName == null ? 0 : packageName.hashCode());
            return h;
        }

        private static boolean eq(Object a, Object b) {
            return a == null ? b == null : a.equals(b);
        }
    }

    public static final int FOUND = 0;
    public static final int MISSING = 1;
    public static final int AMBIGUOUS = 2;
    public static final int REPLACED = 3;

    public static final class Result {
        public final int kind;
        public final ScreenFormat.Indexed target;
        public final int count;
        public final Integer previousCount;
        public final boolean incomplete;
        public final String replacedLabel;

        Result(int kind, ScreenFormat.Indexed target, int count, Integer previousCount,
               boolean incomplete, String replacedLabel) {
            this.kind = kind;
            this.target = target;
            this.count = count;
            this.previousCount = previousCount;
            this.incomplete = incomplete;
            this.replacedLabel = replacedLabel;
        }
    }

    public static Identity identityOf(ScreenFormat.Indexed indexed) {
        if (indexed == null || indexed.element == null) return null;
        PhoneContracts.Element e = indexed.element;
        String listClass = indexed.item == null || indexed.item.node == null
                ? null : indexed.item.node.className;
        if (!ScreenFormat.KIND_LIST.equals(e.kind)) listClass = null;
        return new Identity(e.windowId, e.kind, e.role, e.viewId, e.label,
                Boolean.valueOf(e.checked), listClass, e.packageName, fullLabel(indexed));
    }

    private static String fullLabel(ScreenFormat.Indexed target) {
        // Item.label is the name only, never an input's value or its child text.
        return target.item == null ? target.element.label : target.item.label;
    }

    /**
     * @param previousFingerprint 上一屏该编号的指纹（精确匹配用）
     * @param previousBounds      上一屏该编号的位置
     */
    public static Result resolve(Identity expected, String previousFingerprint,
                                 PhoneContracts.Box previousBounds, int previousMatchCount,
                                 boolean previousComplete, boolean currentComplete,
                                 List<ScreenFormat.Indexed> candidates) {
        List<ScreenFormat.Indexed> exact = new ArrayList<ScreenFormat.Indexed>();
        for (int i = 0; i < candidates.size(); i++) {
            ScreenFormat.Indexed c = candidates.get(i);
            if (previousFingerprint != null && previousFingerprint.equals(c.fingerprint)) exact.add(c);
        }
        if (exact.size() == 1) {
            // R3-N06：指纹恰好一个也还要是同一个包，身份缺失时按对不上算（宁拒勿点）。
            ScreenFormat.Indexed hit = exact.get(0);
            String hitPkg = hit.element == null ? null : hit.element.packageName;
            if (expected == null || !eq(expected.packageName, hitPkg) || !expected.equals(identityOf(hit))
                    || !eq(expected.fullLabel, fullLabel(hit))) {
                return new Result(MISSING, null, 0, null, false, null);
            }
            // A new row may occupy a previous position while the original moves. Coordinates
            // alone cannot decide between duplicates that just appeared during an approval.
            if(previousMatchCount==1){
                for(ScreenFormat.Indexed candidate:candidates){
                    if(candidate!=hit && expected.equals(identityOf(candidate)))
                        return new Result(AMBIGUOUS,null,2,Integer.valueOf(1),false,null);
                }
            }
            return new Result(FOUND, hit, 1, null, false, null);
        }
        if (exact.size() > 1) return new Result(AMBIGUOUS, null, exact.size(), null, false, null);

        List<ScreenFormat.Indexed> matches = new ArrayList<ScreenFormat.Indexed>();
        for (int i = 0; i < candidates.size(); i++) {
            Identity id = identityOf(candidates.get(i));
            if (expected != null && expected.equals(id)) matches.add(candidates.get(i));
        }

        if (!previousComplete || !currentComplete) {
            return new Result(AMBIGUOUS, null, matches.size(), null, true, null);
        }
        if (expected == null) return new Result(MISSING, null, 0, null, false, null);

        for (int i = 0; i < candidates.size(); i++) {
            ScreenFormat.Indexed c = candidates.get(i);
            PhoneContracts.Element e = c.element;
            if (e.windowId != expected.windowId || c.bounds == null || previousBounds == null) continue;
            if (sameBounds(c.bounds, previousBounds) && !eq(e.label, expected.label)) {
                return new Result(REPLACED, null, 0, null, false, e.label);
            }
        }

        if (!matches.isEmpty() && previousMatchCount > 1) {
            return new Result(AMBIGUOUS, null, matches.size(), Integer.valueOf(previousMatchCount), false, null);
        }
        if (matches.isEmpty()) return new Result(MISSING, null, 0, null, false, null);
        if (matches.size() == 1) {
            return previousMatchCount == 1 && eq(expected.fullLabel, fullLabel(matches.get(0)))
                    ? new Result(FOUND, matches.get(0), 1, null, false, null)
                    : new Result(MISSING, null, 0, null, false, null);
        }
        return new Result(AMBIGUOUS, null, matches.size(), null, false, null);
    }

    private static boolean sameBounds(PhoneContracts.Box a, PhoneContracts.Box b) {
        return a.left == b.left && a.top == b.top && a.right == b.right && a.bottom == b.bottom;
    }

    private static boolean eq(Object a, Object b) {
        return a == null ? b == null : a.equals(b);
    }

    /** 没执行的原因，直接给模型看。 */
    public static String refusal(Result result, String label) {
        String what = ScreenText.clip(label == null ? "" : label, 30);
        switch (result.kind) {
            case MISSING:
                return "目标「" + what + "」已不在当前屏幕，没有执行；看新屏幕再选。";
            case REPLACED:
                return "原位置现在是「" + ScreenText.clip(result.replacedLabel == null ? "" : result.replacedLabel, 30)
                        + "」，没有执行；看新屏幕再选。";
            case AMBIGUOUS:
                if (result.incomplete) {
                    return "当前屏幕不完整，无法确定目标，没有执行；看新屏幕再选。";
                }
                if (result.previousCount != null) {
                    return "原屏有 " + result.previousCount + " 个相同的「" + what
                            + "」，当前没有精确匹配，无法确定原目标，没有执行；看新屏幕再选。";
                }
                return "当前有 " + result.count + " 个相同的「" + what
                        + "」，位置已变化，无法确定原目标，没有执行；看新屏幕再选。";
            default:
                return null;
        }
    }
}
