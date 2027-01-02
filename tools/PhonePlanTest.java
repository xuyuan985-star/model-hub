import app.modelhub.PhoneContracts.*;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneRegistry;

import java.util.Collections;
import java.util.List;
import java.util.Map;

/** JVM exercise of the real tool dispatcher. No Android device, network or storage. */
public final class PhonePlanTest implements SystemApi, PhoneDriver {
    private final PhoneCore core = new PhoneCore(null, null, "test.host");
    private int launches, reads, waitingForJump;
    private boolean steerOnRead;

    public List<String[]> apps() { return Collections.singletonList(new String[]{"计算器", "test.calc"}); }
    public boolean openApp(String pkg, boolean background) {
        if (!"test.calc".equals(pkg) || background) throw new AssertionError();
        launches++;
        return true;
    }
    public boolean available() { return true; }
    public boolean screenOff() { return false; }
    public ScreenSnapshot snapshot(boolean detail, boolean image) {
        if (steerOnRead) {
            steerOnRead = false;
            core.tasks().steer(core.tasks().taskId(), "只查看");
        }
        ScreenSnapshot s = new ScreenSnapshot();
        s.id = "s" + (++reads);
        s.packageName = waitingForJump > 0 ? "test.appfilter" : "test.calc";
        if (waitingForJump > 0) waitingForJump--;
        s.appLabel = "计算器";
        s.text = "屏幕 " + s.id + "·计算器";
        s.elements = Collections.singletonList(new Element());
        return s;
    }
    public boolean openUrl(String url, boolean background) { throw new AssertionError(); }
    public String intent(String kind, String args) { throw new AssertionError(); }
    public String calendarList(String from, String to) { throw new AssertionError(); }
    public boolean notify(String title, String text) { throw new AssertionError(); }
    public String clipboard(String op, String text) { throw new AssertionError(); }
    public String shell(String command, long timeout) { throw new AssertionError(); }
    public ActionResult perform(Action a) { throw new AssertionError(); }
    public TargetInfo target(String screen, int id) { throw new AssertionError(); }
    public CollectResult collect(String screen, int list, int max, String until, Action.Live live) { throw new AssertionError(); }

    private Map<String,Object> call(String name, String args, boolean ok) {
        Map<String,Object> result = PhoneJson.parseObject(core.runTool(name, args));
        if (!Boolean.valueOf(ok).equals(result.get("ok"))) throw new AssertionError(result);
        return result;
    }

    private void test() {
        // No accessibility driver and no WebView task owner for a standalone lookup.
        long lifecycle = core.tasks().lifecycle();
        call("apps", "{\"query\":\"test.calc\"}", false);
        core.setSystemFallback(this);
        Map<String,Object> found = call("apps", "{\"query\":\"test.calc\"}", true);
        if (!String.valueOf(found.get("dataJson")).contains("test.calc")) throw new AssertionError(found);
        call("apps", "{\"query\":\"missing.app\"}", true);
        call("apps", "{oops", false);
        if (core.tasks().isActive() || core.tasks().lifecycle() != lifecycle || launches != 0 || reads != 0)
            throw new AssertionError("idle lookup created or stopped a phone task");
        core.requestStop("user");
        call("apps", "{\"query\":\"test.calc\"}", false);
        if (core.tasks().isActive() || !core.tasks().isStopped()) throw new AssertionError("lookup bypassed stop");
        core.tasks().resume();
        PhoneRegistry.driver = this;
        try {
            call("task", "{\"goal\":\"打开计算器\"}", true);
            long owner = core.tasks().taskId();
            Map<String,Object> missing = call("open", "{\"app\":\"不存在\"}", false);
            if (!Boolean.TRUE.equals(missing.get("appUnresolved")) || launches != 0) throw new AssertionError();
            call("apps", "{\"query\":\"计算器\"}", true);
            if (!core.tasks().isActive() || core.tasks().taskId() != owner)
                throw new AssertionError("lookup replaced an active task");
            call("open", "{\"app\":\"计算器\"}", true);
            if (launches != 1) throw new AssertionError();
            core.pauseTask(true);
            call("apps", "{\"query\":\"计算器\"}", false);
            if (!core.tasks().isPaused() || core.tasks().taskId() != owner)
                throw new AssertionError("lookup resumed or replaced a paused task");
            call("open", "{\"app\":\"计算器\"}", false);
            core.pauseTask(false);
            steerOnRead = true;
            call("run", "{\"steps\":[{\"do\":\"read\"},{\"do\":\"open\",\"app\":\"计算器\"}]}", false);
            if (launches != 1 || !"只查看".equals(core.tasks().takeSteer(core.tasks().taskId())))
                throw new AssertionError();
            call("screen", "{}", true);
            // An OS jump prompt may outlive the former 8-poll budget. Never
            // return this intermediate window as the result or launch twice.
            waitingForJump = 10;
            int before = reads;
            call("open", "{\"app\":\"计算器\"}", true);
            if (reads - before != 11 || launches != 2) throw new AssertionError();
        } finally {
            PhoneRegistry.driver = null;
            core.tasks().finish();
        }
    }

    public static void main(String[] args) {
        new PhonePlanTest().test();
        System.out.println("Phone planning checks passed.");
    }
}
