package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts.*;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneRegistry;

/** Real tool routing with a synthetic reader that tries to return a page even after cancellation. */
public final class CollectStopTest implements PhoneDriver {
    private final PhoneCore core = new PhoneCore(null, () -> 1000000L, "host.app");
    private static final String PKG = "example.list";
    private int interruption, pages, scrolls;

    public boolean available() { return true; }
    public boolean screenOff() { return false; }
    public ScreenSnapshot snapshot(boolean detail, boolean image) {
        ScreenSnapshot s = new ScreenSnapshot();
        s.id="s1"; s.packageName=PKG; s.text="示例列表"; s.captureComplete=true;
        Element e=new Element();
        e.id=3; e.packageName=PKG; e.role=e.kind="list"; e.label=e.fullText="列表";
        e.windowId=42; e.bounds=new Box(0,0,800,1200);
        s.elements.add(e);
        return s;
    }
    public ActionResult perform(Action a) { throw new AssertionError("unexpected write"); }
    public TargetInfo target(String id,int list) {
        TargetInfo t = new TargetInfo();
        t.screenId=id; t.elementId=list; t.packageName=PKG; t.role="list"; t.label="列表";
        return t;
    }
    public CollectResult collect(String id,int list,int max,String until,Action.Live valid) {
        if (!valid.allowed() || list!=3) throw new AssertionError("never started");
        pages++;
        if (interruption==1) core.requestStop("user");
        if (interruption==2) core.tasks().setPaused(true);
        if (interruption==3) core.tasks().steer(core.tasks().taskId(),"停止翻页");
        if (interruption==4) PhoneRegistry.driver=null;
        if (interruption==5) { core.pauseTask(true); core.pauseTask(false); }
        if (valid.allowed()) scrolls++;
        CollectResult out=new CollectResult();
        out.ok=true;out.complete=true;out.pages=pages;
        out.screen=snapshot(false,false);
        out.items.add("PRIVATE_FIRST_PAGE");
        return out;
    }
    private void test(boolean nested,int mode) {
        PhoneRegistry.driver=this;
        interruption=mode;
        core.runTool("task","{\"goal\":\"整理界面列表\"}");
        core.tasks().attachConversation("collect",core.tasks().taskId(),true,id -> {});
        core.runTool("screen","{}");
        String answer=nested
            ? core.runTool("run","{\"steps\":[{\"do\":\"collect\",\"on\":{\"screen\":\"s1\",\"id\":3},\"max_pages\":2}]}")
            : core.runTool("collect","{\"screen\":\"s1\",\"list\":3,\"max_pages\":2}");
        if (pages!=1 || scrolls!=(mode==0?1:0) || mode!=0 && answer.contains("PRIVATE_FIRST_PAGE")
                || mode==0 && !answer.contains("\"ok\":true"))
            throw new AssertionError("nested="+nested+" interruption="+mode+" pages="+pages+" scrolls="+scrolls+" "+answer);
    }
    public static void main(String[] args) {
        try {
            for (int mode=0;mode<6;mode++) for (boolean nested : new boolean[]{false,true})
                new CollectStopTest().test(nested,mode);
        } finally { PhoneRegistry.driver=null; }
        System.out.println("PASS collect and run->collect stop, pause, steer, disconnect and discarded return data");
    }
}
