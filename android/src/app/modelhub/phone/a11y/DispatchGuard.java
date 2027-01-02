package app.modelhub.phone.a11y;

import java.util.function.LongSupplier;
import app.modelhub.PhoneContracts.Action;
import app.modelhub.PhoneContracts.Box;

/** Last check at the OS call. Nothing waits for the overlay to move or disappear. */
final class DispatchGuard {
    interface Windows { boolean clear(int window, int[] path); }

    private final LongSupplier clock;
    private final Action.Live live;
    private final Windows windows;
    private final int target;
    private final long prepared;
    private boolean refused;

    DispatchGuard(LongSupplier clock, Action.Live live, Windows windows, int target) {
        this.clock = clock;
        this.live = live;
        this.windows = windows;
        this.target = target;
        this.prepared = clock.getAsLong();
    }

    boolean refused() { return refused; }

    // A negative id means the prepared target itself (physical touches / keys).
    boolean allow(int window, int... path) {
        if (refused) return false;
        boolean ok = false;
        try {
            long start = clock.getAsLong();
            if (target >= 0 && (window == -1 || window == target) && (path.length & 1) == 0
                    && start >= prepared && start - prepared <= 800 && live.allowed()
                    && windows.clear(target, path) && live.allowed()) {
                long now = clock.getAsLong();
                ok = now >= start && now - start <= 230 && now - prepared <= 800;
            }
            return ok;
        } catch (RuntimeException unavailable) {
            return false;
        } finally {
            if (!ok) refused = true;
        }
    }

    static boolean sameWindow(int originalId, long originalEpoch, int newId, long readEpoch, long currentEpoch) {
        return originalId>=0 && originalId==newId && originalEpoch==readEpoch && readEpoch==currentEpoch;
    }

    static boolean inside(Box bounds, int[] path) {
        if (bounds == null || bounds.isEmpty() || (path.length & 1) != 0) return false;
        for (int i = 0; i < path.length; i += 2)
            if (!bounds.contains(path[i], path[i+1])) return false;
        return true;
    }

    static boolean crosses(Box cover, int[] path) {
        if (cover == null || cover.isEmpty() || path.length == 0) return false;
        if (path.length == 2) return cover.contains(path[0], path[1]);
        for (int i = 2; i < path.length; i += 2)
            if (cover.intersectsSegment(path[i-2], path[i-1], path[i], path[i+1])) return true;
        return false;
    }
}
