package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts.*;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneRegistry;
import java.util.Collections;
import java.util.Map;

/** Exercises the real native dispatcher, consent and masking with a synthetic foreground window. */
public final class PhoneVisionTest implements PhoneDriver, UserGate {
    private final PhoneCore core = new PhoneCore(null, null, "test.host");
    private String pkg = "example.app", choice = "once";
    private int reads, pictures, approvals, taps;
    private boolean keyboard, secure, switched;
    private ScreenSnapshot latest;
    private static final String PHOTO = "{\"image\":true,\"vision_host\":\"model.example\"}";

    public boolean available() { return true; }
    public boolean screenOff() { return false; }
    public ScreenSnapshot snapshot(boolean detail, boolean image) {
        ScreenSnapshot s = new ScreenSnapshot();
        s.id = "s" + (++reads);
        s.text = "示例";
        s.screenWidth = 1080;
        s.screenHeight = 2400;
        s.packageName = image && switched ? "other.app" : pkg;
        s.captureComplete = true;
        s.keyboardShown = keyboard;
        if (image) {
            pictures++;
            s.imageMime = "image/jpeg";
            s.image = new byte[]{-1, -40, -1, 1, 2, 3};
            s.secure = secure;
        }
        return latest = s;
    }
    public TargetInfo target(String id, int index) { return null; }
    public ActionResult perform(Action a) {
        check("tapXY".equals(a.kind), "unexpected action");
        taps++;
        ActionResult result = new ActionResult();
        result.ok = true;
        result.screen = snapshot(false, false);
        return result;
    }
    public CollectResult collect(String id, int n, int max, String until) { throw new AssertionError(); }
    public String ask(String title, String body, String detail, long ms) { throw new AssertionError(); }
    public String ask(String title, String body, String detail, long ms, boolean ordinary) {
        approvals++;
        check(!ordinary, "image approval was waivable");
        if (title.contains("截图")) check(body.contains("model.example") && body.contains(pkg), "missing recipient");
        return choice;
    }
    public void say(String status, String thought) {}
    public void onTask(boolean active, String status, boolean paused) {}
    public void setPassThrough(boolean on) {}
    public void hideForCapture(boolean hide) {}
    public void destroy() {}
    private static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
    private boolean photo() { return core.runTool("screen", PHOTO).contains("\"imageApproved\":true"); }
    private boolean tap(String id) {
        Map<String,Object> result = PhoneJson.parseObject(core.runTool("tap_xy",
            "{\"observation\":\"" + id + "\",\"x\":130,\"y\":230,\"target\":\"图标\"}"));
        return Boolean.TRUE.equals(result.get("ok"));
    }
    private void exercise() {
        PhoneRegistry.driver = this;
        PhoneRegistry.gate = this;
        PhoneRegistry.overlayReady = true;
        core.runTool("task", "{\"goal\":\"合成窗口\"}");
        check(core.tasks().attachConversation("cVision",core.tasks().taskId(),true,id -> {}), "attach");
        core.runTool("screen", "{\"image\":true}");
        check(approvals == 0 && pictures == 0, "unnamed recipient");
        keyboard = true;
        check(!photo() && approvals == 0, "keyboard");
        keyboard = false;
        pkg = "com.android.settings";
        check(!photo() && approvals == 0, "system app");
        pkg = "com.tencent.mm";
        check(!photo() && approvals == 0, "denied app");
        pkg = "example.app";
        PhoneRegistry.overlayReady = false;
        check(!photo() && pictures == 0, "no native overlay");
        PhoneRegistry.overlayReady = true;
        for (String denied : new String[]{"cancel", "approved", "full", "task", null}) {
            choice = denied;
            check(!photo() && pictures == 0, "accepted non-single approval");
        }
        choice = "once";
        secure = true;
        check(!photo() && !tap(latest.id), "secure flag");
        secure = false;
        switched = true;
        check(!photo() && !tap(latest.id), "package changed");
        switched = false;
        String result = core.runTool("screen", PHOTO);
        check(result.contains("/9j/AQID") && latest.image == null, "JPEG not released once");
        check(!core.traceJson().contains("/9j/AQID") && !core.taskState().contains("/9j/AQID"), "trace leak");
        String id = latest.id;
        int before = approvals;
        check(tap(id) && taps == 1 && approvals == before + 1, "single tap approval");
        check(!tap(id) && taps == 1, "click replay");
        check(photo(), "fresh photo");
        id = latest.id;
        core.runTool("screen", "{}");
        check(!tap(id) && taps == 1, "stale observation");
        check(photo(), "fresh photo");
        id = latest.id;
        choice = "cancel";
        check(!tap(id) && taps == 1, "tap refusal");
        choice = "once";
        check(!tap(id) && taps == 1, "refused observation reused");
    }
    private static void masks() {
        Capture c = new Capture();
        c.packageName = "example.app";
        c.screen = new Box(0,0,1000,2000);
        UiWindow app = new UiWindow();
        app.bounds = new Box(0,100,1000,1930);
        app.id = 7;
        app.packageName = c.packageName;
        app.root = new UiNode();
        app.root.text = "示例";
        app.root.bounds = app.bounds;
        UiNode field = new UiNode();
        field.editable = true;
        field.bounds = new Box(50,300,800,450);
        app.root.children.add(field);
        UiNode mail = new UiNode();
        mail.text = "example@example.invalid";
        mail.bounds = new Box(200,510,800,600);
        app.root.children.add(mail);
        c.windows.add(app);
        Box overlay = new Box(100,700,800,800);
        VisionWindow v = VisionWindow.from(c, Collections.singletonList(overlay), true);
        for (int y : new int[]{90, 350, 550, 730, 1960})
            check(UiTree.crossesSecretField(v.masks,400,y,400,y), "unmasked area");
        check(!UiTree.crossesSecretField(v.masks,400,1200,400,1200), "safe target blocked");
        check(!v.sameCapture(VisionWindow.from(c,Collections.emptyList(),true)), "overlay changed");
        app.root.text = "新页面";
        check(!v.samePage(VisionWindow.from(c,Collections.singletonList(overlay),true)), "page changed");
        check(VisionWindow.from(c,Collections.emptyList(),false) == null, "incomplete tree");
        c.windows.add(app);
        check(VisionWindow.from(c,Collections.emptyList(),true) == null, "second window");
    }
    public static void main(String[] args) {
        try {
            masks();
            new PhoneVisionTest().exercise();
            System.out.println("PASS single-use native screenshot and tap approvals, protected screens, masking and replay.");
        } finally {
            PhoneRegistry.gate = null;
            PhoneRegistry.driver = null;
            PhoneRegistry.overlayReady = false;
        }
    }
}
