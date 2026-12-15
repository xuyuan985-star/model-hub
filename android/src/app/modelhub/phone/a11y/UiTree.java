package app.modelhub.phone.a11y;

import android.graphics.Rect;

import app.modelhub.PhoneContracts;

import java.util.ArrayList;
import java.util.List;

/**
 * 纯数据与几何：复用 PhoneContracts 的 Box / UiNode / UiWindow（不重复定义），
 * 这里只补静态几何包装与机密输入框定位。
 */
public final class UiTree {
    private UiTree() {}

    // ------------------------------------------------------------------ 几何（Box 实例方法的静态包装）

    public static boolean boxContains(PhoneContracts.Box box, int x, int y) {
        return box != null && box.contains(x, y);
    }

    public static PhoneContracts.Box boxIntersect(PhoneContracts.Box a, PhoneContracts.Box b) {
        if (a == null) return b == null ? new PhoneContracts.Box(0, 0, 0, 0) : b;
        if (b == null) return a;
        return a.intersect(b);
    }

    /** 竖直方向重叠比例（重叠高度 / 较短边），判断两行是否同一行。 */
    public static double boxRowOverlap(PhoneContracts.Box a, PhoneContracts.Box b) {
        if (a == null || b == null) return 0;
        return a.rowOverlap(b);
    }

    /** 线段 (x,y)-(x2,y2) 是否穿过矩形（Liang–Barsky）。 */
    public static boolean boxIntersectsSegment(PhoneContracts.Box box, int x, int y, int x2, int y2) {
        return box != null && box.intersectsSegment(x, y, x2, y2);
    }

    public static PhoneContracts.Box boxOf(Rect rect) {
        if (rect == null) return new PhoneContracts.Box(0, 0, 0, 0);
        return new PhoneContracts.Box(rect.left, rect.top, rect.right, rect.bottom);
    }

    public static PhoneContracts.Box boxOf(int left, int top, int right, int bottom) {
        return new PhoneContracts.Box(left, top, right, bottom);
    }

    // ------------------------------------------------------------------ 机密输入框

    /** 所有密码框 / 命中机密词的可编辑框的屏幕矩形，用于拦截坐标手势。 */
    public static List<PhoneContracts.Box> secretFieldBounds(List<PhoneContracts.UiWindow> windows) {
        List<PhoneContracts.Box> out = new ArrayList<PhoneContracts.Box>();
        if (windows == null) return out;
        for (int i = 0; i < windows.size(); i++) {
            PhoneContracts.UiWindow window = windows.get(i);
            if (window == null) continue;
            collectSecretBounds(window.root, out);
        }
        return out;
    }

    private static void collectSecretBounds(PhoneContracts.UiNode node, List<PhoneContracts.Box> out) {
        if (node == null) return;
        String hint = !ScreenText.isBlank(node.hint) ? node.hint
                : (node.showingHint && !ScreenText.isBlank(node.text) ? node.text : null);
        if (node.password || (node.editable && SensitiveWords.secretHit(hint, node.desc, node.viewId) != null)) {
            if (node.bounds != null && !node.bounds.isEmpty()) out.add(node.bounds);
        }
        for (int i = 0; i < node.children.size(); i++) collectSecretBounds(node.children.get(i), out);
    }

    /** 一段手势是否穿过任何机密输入框。 */
    public static boolean crossesSecretField(List<PhoneContracts.Box> secrets, int x, int y, int x2, int y2) {
        if (secrets == null) return false;
        for (int i = 0; i < secrets.size(); i++) {
            if (boxIntersectsSegment(secrets.get(i), x, y, x2, y2)) return true;
        }
        return false;
    }

    /** 统计有文字或描述的节点数（判断"文字很少的自绘界面"）。 */
    public static int textNodes(List<PhoneContracts.UiWindow> windows) {
        if (windows == null) return 0;
        int count = 0;
        for (int i = 0; i < windows.size(); i++) {
            PhoneContracts.UiWindow window = windows.get(i);
            if (window != null) count += textNodes(window.root);
        }
        return count;
    }

    private static int textNodes(PhoneContracts.UiNode node) {
        if (node == null) return 0;
        int count = (!ScreenText.isBlank(node.text) || !ScreenText.isBlank(node.desc)) ? 1 : 0;
        for (int i = 0; i < node.children.size(); i++) count += textNodes(node.children.get(i));
        return count;
    }
}
