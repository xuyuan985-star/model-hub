package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts;
import java.util.HashSet;
import java.util.Objects;
import java.util.Set;

/** Only in memory. Compare content, never the consecutive snapshot IDs or a rendered timestamp.
 * A dispatched action with an uncertain effect cannot be sent again on the same surface. */
final class ActionFeedback {
    private long owner, scene;
    private final Set<Integer> held = new HashSet<Integer>();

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
        boolean scroll = "scroll".equals(a.kind);
        String direction = scroll ? (a.direction == null ? "down" : a.direction) : null;
        return Objects.hash(a.kind, !scroll && a.longPress, direction, element == null ? null : element.viewId,
                element == null ? null : element.label, element == null ? null : element.role);
    }
    static boolean needsRecheck(PhoneContracts.ScreenSnapshot s, long previous, boolean missingDigits) {
        if (s != null && (s.hidden || s.secure || s.unreadable)) return false;
        return missingDigits || !readable(s) || (previous != 0 && previous == surface(s));
    }

    private void selectScene(long task, long screen) {
        // An intervening uncertain action must not unlock the earlier one on this page.
        if (task != owner || screen != scene) {
            held.clear();
            owner = task;
            scene = screen;
        }
    }
    synchronized boolean blocked(long task, long screen, int action) {
        selectScene(task, screen);
        return held.contains(action);
    }
    synchronized void hold(long task, long screen, int action) {
        selectScene(task, screen);
        held.add(action);
    }
}
