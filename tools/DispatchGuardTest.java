package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts.Box;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

public final class DispatchGuardTest {
    private static void check(boolean ok, String failure) {
        if (!ok) throw new AssertionError(failure);
    }

    public static void main(String[] args) {
        check(DispatchGuard.sameWindow(7,1,7,1,1), "unchanged foreground");
        check(!DispatchGuard.sameWindow(7,1,9,1,1), "same application, different window");
        check(!DispatchGuard.sameWindow(7,1,7,3,3), "switch away and back");
        check(!DispatchGuard.sameWindow(7,1,7,1,3), "switch during read");
        AtomicLong clock = new AtomicLong(10);
        AtomicBoolean running = new AtomicBoolean(true);
        Box window = new Box(0,0,1080,2160);
        Box pill = new Box(400,120,750,200);
        DispatchGuard.Windows visible = (id, path) -> id == 5 && DispatchGuard.inside(window,path)
                && !DispatchGuard.crosses(pill,path);
        DispatchGuard direct = new DispatchGuard(clock::get,running::get,visible,5);
        check(direct.allow(5) && direct.allow(-1,200,900,540,400), "stable node or gesture blocked");
        check(!direct.allow(-1,540,350,540,50,200,120), "polyline crossed Stop");
        check(!direct.allow(5), "refused action revived");
        check(!new DispatchGuard(clock::get,running::get,visible,5).allow(-1,500,151), "tap on Stop");
        check(!new DispatchGuard(clock::get,running::get,visible,5).allow(4), "node from another window");
        check(!new DispatchGuard(clock::get,running::get,visible,5).allow(-1,76,1080,1080,1080), "off screen");
        DispatchGuard interrupted = new DispatchGuard(clock::get,running::get,(id,path) -> {
            running.set(false);
            return true;
        },5);
        check(!interrupted.allow(-1,120,400), "stopped while checking window");
        running.set(true);
        check(!interrupted.allow(5), "restarted after Stop");
        DispatchGuard stale = new DispatchGuard(clock::get,running::get,(id,path) -> {
            clock.addAndGet(250);return true;
        },5);
        check(!stale.allow(5), "late lookup");
        DispatchGuard prepared = new DispatchGuard(clock::get,running::get,visible,5);
        clock.addAndGet(990);
        check(!prepared.allow(5), "stale command");
        check(!new DispatchGuard(clock::get,running::get,(id,path)->false,5).allow(5), "focus lost");
        System.out.println("PASS final OS dispatch check, late reads, Stop, node identity and overlay paths");
    }
}
