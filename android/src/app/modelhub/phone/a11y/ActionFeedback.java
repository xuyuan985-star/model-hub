package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts;
import java.util.Objects;

/** Only in memory. Compare content, never the consecutive snapshot IDs or a rendered timestamp.
 * A dispatched action with an uncertain effect cannot be sent again on the same surface. */
final class ActionFeedback {
    private long owner, scene;
    private int operation;
    private boolean held;

    static boolean readable(PhoneContracts.ScreenSnapshot s) {
        return s != null && !s.hidden && !s.secure && !s.unreadable && s.packageName != null
                && s.elements != null && !s.elements.isEmpty();
    }

    static long surface(PhoneContracts.ScreenSnapshot s) {
        if (!readable(s)) return 0;
        long hash = Objects.hash(s.packageName, s.keyboardShown, s.screenWidth, s.screenHeight, s.numericDisplay);
        for (PhoneContracts.Element e : s.elements) {
            if (e == null || e.secret || e.password) continue;
            hash = hash * 1000003 + Objects.hash(e.role, e.viewId, e.label, e.checked, e.selected,
                    e.focused, e.enabled, e.editable ? null : e.value);
            // Account for a list moving by less than one row. Ignore small layout jitter.
            if (e.bounds != null) hash = hash * 1000003 + Objects.hash(e.bounds.left/12, e.bounds.top/12);
        }
        return hash;
    }
    static int target(PhoneContracts.Action a, PhoneContracts.Element element) {
        return Objects.hash(a.kind, a.longPress, a.direction, element == null ? null : element.viewId,
                element == null ? null : element.label, element == null ? null : element.role);
    }
    synchronized boolean blocked(long task, long screen, int action) {
        if (task != owner || screen != scene) held = false;
        return held && operation == action;
    }
    synchronized void hold(long task, long screen, int action) {
        owner = task; scene = screen; operation = action; held = true;
    }
}
