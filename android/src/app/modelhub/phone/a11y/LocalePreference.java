package app.modelhub.phone.a11y;

import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import java.util.HashSet;
import java.util.List;

/** Recognizes an advertised action only. Approval and live revalidation belong to the caller. */
public final class LocalePreference {
    private static final String SETTINGS = "com.android.settings", ID = SETTINGS + ":id/";
    private LocalePreference() {}

    public static String rowTitle(AccessibilityNodeInfo node) {
        try {
            Row row = read(node);
            return row == null ? null : row.title();
        } catch (RuntimeException stale) { return null; }
    }

    public static int moveToTop(AccessibilityNodeInfo node) {
        try {
            Row row = read(node);
            if (row == null || row.title() == null || row.number < 2) return 0;
            List<AccessibilityAction> actions = node.getActionList();
            if (actions == null) return 0;
            for (AccessibilityAction action : actions) {
                if (action == null) return 0;
                row.action(action.getId(), action.getLabel());
            }
            return row.choice();
        } catch (RuntimeException stale) { return 0; }
    }

    private static boolean usable(AccessibilityNodeInfo n) {
        return n != null && SETTINGS.equals(String.valueOf(n.getPackageName()))
                && n.isEnabled() && n.isVisibleToUser();
    }

    private static Row read(AccessibilityNodeInfo node) {
        if (!usable(node)) return null;
        AccessibilityNodeInfo list = node.getParent();
        if (!usable(list) || list.getWindowId() != node.getWindowId()
                || !(ID + "dragList").equals(list.getViewIdResourceName())) return null;
        Row row = new Row();
        return children(node, row, 0) ? row : null;
    }

    // Inspect just this row, including OEM wrappers. Never follow siblings or another window.
    private static boolean children(AccessibilityNodeInfo node, Row row, int depth) {
        int count = node.getChildCount();
        if (count > row.remaining || (depth >= 5 && count != 0)) return false;
        row.remaining -= count;
        for (int i = 0; i < count; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (!usable(child) || child.getWindowId() != node.getWindowId()) return false;
            String id = child.getViewIdResourceName();
            if ((ID + "dragList").equals(id)) return false;
            if ((ID + "dragHandle").equals(id)) row.handle();
            if ((ID + "miniLabel").equals(id)) row.position(child.getText());
            if ((ID + "label").equals(id)) row.label(child.getText());
            if (!children(child, row, depth + 1)) return false;
        }
        return true;
    }

    static final class Row {
        private int remaining = 24, number, top, up;
        private boolean handle, invalid;
        private String label;
        private final HashSet<Integer> ids = new HashSet<>();

        void handle() { if (handle) invalid = true; handle = true; }
        void position(CharSequence value) {
            String s = value == null ? "" : value.toString().trim();
            if (number != 0 || !s.matches("[1-9][0-9]{0,2}")) invalid = true;
            else number = Integer.parseInt(s);
        }
        void label(CharSequence value) {
            String s = value == null ? "" : value.toString().trim();
            if (label != null || s.isEmpty() || s.length() > 120 || s.indexOf('\n') >= 0) invalid = true;
            else label = s;
        }
        String title() { return !invalid && handle && number > 0 ? label : null; }

        void action(int id, CharSequence value) {
            // Only Settings' own resource IDs. Never reinterpret a standard click or dismiss.
            if (id >>> 24 != 0x7f) return;
            if (!ids.add(id)) invalid = true;
            String s = value == null ? "" : value.toString().trim();
            if ("移至顶部".equals(s) || "移到顶部".equals(s) || "移动到顶部".equals(s) || "置顶".equals(s)
                    || "Move to top".equalsIgnoreCase(s) || "Move to the top".equalsIgnoreCase(s)) {
                if (top != 0) invalid = true;
                top = id;
            } else if (number == 2 && ("向上移动".equals(s) || "上移".equals(s) || "Move up".equalsIgnoreCase(s))) {
                if (up != 0) invalid = true;
                up = id;
            }
        }
        int choice() { return title() == null || number < 2 ? 0 : top != 0 ? top : up; }
    }
}
