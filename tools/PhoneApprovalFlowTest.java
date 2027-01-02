import app.modelhub.PhoneContracts.*;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneRegistry;
import java.util.Map;
import app.modelhub.phone.runtime.PhonePlan;
import app.modelhub.phone.runtime.PhoneSelector;
import app.modelhub.phone.runtime.RuntimeConditions;

/** Real tool dispatcher, pending confirmations and live approval changes, with a synthetic screen. */
public final class PhoneApprovalFlowTest implements PhoneDriver, UserGate {
    private final PhoneCore core=new PhoneCore(null,null,"test.host");
    private int writes, dialogs, reads;
    private boolean saved,simulateTransition,delayedTransition;
    private String destinationId,display="84";
    private boolean transientGap,switchPanel,newKey;
    private long windowVersion=76;
    private String overlayReply;
    private String label="下一页";
    private static final String ID="cFlow";
    private static final String TAP="{\"id\":1}";
    private static final String DOWN="{\"direction\":\"down\"}";

    public boolean available(){return true;}
    public boolean screenOff(){return false;}
    public ScreenSnapshot snapshot(boolean detail,boolean image){
        ScreenSnapshot s=new ScreenSnapshot();
        s.id="s"+(++reads);
        s.appLabel="示例";
        s.captureComplete=!"LOADING".equals(label);
        s.visionWindowId=271;
        s.visionWindowEpoch=windowVersion;
        if ("DIGITS".equals(label)) s.numericDisplay=display;
        s.packageName="example.demo";
        s.text=label;
        if ("READY_B".equals(label)) destinationId=s.id;
        Element next=new Element();
        next.id=1; next.clickable=true; next.label=label; next.packageName=s.packageName;
        s.elements.add(next);
        if ("LOADING".equals(label)) label=transientGap?"ORIGINAL":"READY_B";
        return s;
    }
    public TargetInfo target(String screen,int id){
        TargetInfo t=new TargetInfo();
        t.label=label; t.packageName="example.demo"; t.appLabel="示例";
        return t;
    }
    public ActionResult perform(Action act){
        check(act.owner==core.tasks().taskId() && act.live.allowed(),"stale write");
        if (simulateTransition) {
            if ("START_A".equals(label)) label=delayedTransition?"LOADING":"READY_B";
            else check("READY_B".equals(label) && act.screenId.equals(destinationId),
                    "selector used stale action response instead of the screen that met expect");
        }
        if (switchPanel) {
            windowVersion++;
            if (newKey) label="NEW_KEY";
        }
        if ("DIGITS".equals(label)) display="8";
        if (transientGap) label="LOADING";
        writes++;
        act.stats.accepted=true;
        if("LAB_BUTTON_READY".equals(label))label="LAB_BUTTON_DONE";
        ActionResult r=new ActionResult();r.ok=true;r.screen=snapshot(false,false);
        return r;
    }
    public CollectResult collect(String s,int list,int max,String until, Action.Live live){throw new AssertionError();}
    public String ask(String title,String body,String detail,long timeout){throw new AssertionError();}
    public String ask(String title,String body,String detail,long timeout,boolean ordinary){
        dialogs++;
        check(ordinary,"unexpected overlay");
        if("approved".equals(overlayReply))change("full");
        return overlayReply;
    }
    public void say(String s,String t){}
    public void onTask(boolean active,String status,boolean paused){}
    public void hideForCapture(boolean hide){}
    public void destroy(){}

    private static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
    private Map<String,Object> call(String name,String args){
        Map<String,Object> out=PhoneJson.parseObject(core.runTool(name,args));
        check(Boolean.TRUE.equals(out.get("ok")),name+" failed: "+out.get("error"));
        return out;
    }
    private void begin(String thread,boolean full){
        call("task","{\"goal\":\"浏览列表\"}");
        check(core.tasks().attachConversation(thread,core.tasks().taskId(),full,id->saved=ID.equals(id)),"attach");
        call("screen","{}");
    }
    private void change(String mode){
        check(core.tasks().changeApproval(ID,core.tasks().taskId(),mode),"change");
        core.refreshApproval();
    }
    private boolean confirm(String token,String decision){
        return Boolean.TRUE.equals(PhoneJson.parseObject(core.confirm(token,decision)).get("ok"));
    }
    private void verifyTransition(boolean ask,boolean delayed) {
        core.stopTask("done");
        label="START_A";simulateTransition=true;delayedTransition=delayed;
        begin(ID,!ask);
        int base=writes;
        String expect=delayed?"{\"exists\":{\"text\":\"READY_B\"}}":"{\"changed\":true}";
        String steps="{\"steps\":[{\"do\":\"scroll\",\"dir\":\"down\",\"timeout_ms\":700,\"expect\":"+expect+"},"
                +"{\"do\":\"tap\",\"on\":{\"text\":\"READY_B\"}}]}";
        Map<String,Object> reply=call("run",steps);
        String result=PhoneJson.write(reply);
        if (ask) {
            check(writes==base,"confirmed step dispatched too soon");
            result=core.confirm((String)reply.get("confirmId"),"task");
        }
        check(writes==base+2 && result.contains("\"ok\":true") && result.contains("READY_B")
                && !result.contains("LOADING"),"stale result after expect "+ask+"/"+delayed+": "+result);
        simulateTransition=false;
    }
    private void changedStates() {
        ScreenSnapshot before=snapshot(false,false), after=snapshot(false,false);
        Element first=before.elements.get(0), second=after.elements.get(0);
        first.checkable=second.checkable=true;
        PhonePlan.Condition changed=new PhonePlan.Condition();
        changed.kind="changed";
        RuntimeConditions.State state=new RuntimeConditions.State();
        state.before=before;
        state.beforeKeys=RuntimeConditions.keys(before);
        state.frame=new PhoneSelector.Frame();
        state.frame.snapshot=state.frame.reference=after;
        state.nowKeys=RuntimeConditions.keys(after);
        check(RuntimeConditions.evaluate(changed,state).isPending(),"same label and state");
        second.checked=true;
        state.nowKeys=RuntimeConditions.keys(after);
        check(RuntimeConditions.evaluate(changed,state).isMet(),"switch with unchanged label");
        second.checked=false;second.selected=true;
        state.nowKeys=RuntimeConditions.keys(after);
        check(RuntimeConditions.evaluate(changed,state).isMet(),"selected only");
        second.selected=false;second.enabled=false;
        state.nowKeys=RuntimeConditions.keys(after);
        check(RuntimeConditions.evaluate(changed,state).isMet(),"enabled only");
        second.enabled=true;
        Element ignored=new Element();ignored.secret=true;ignored.value="other";
        after.elements.add(ignored);state.nowKeys=RuntimeConditions.keys(after);
        check(RuntimeConditions.evaluate(changed,state).isPending(),"secret field is not evidence");
        ignored.secret=false;ignored.label="other label";state.nowKeys=RuntimeConditions.keys(after);
        check(RuntimeConditions.evaluate(changed,state).isMet() && !second.checked,
                "page-level difference cannot imply switch state");
    }

    private void exercise(){
        changedStates();
        PhoneRegistry.driver=this;
        PhoneRegistry.gate=this;
        PhoneRegistry.overlayReady=true;
        begin(ID,false);
        overlayReply="full";
        for(int i=0;i<5;i++){
            call("tap",TAP);
            call("scroll",DOWN);
        }
        check(saved && dialogs==1 && writes==10,"Full should suppress all subsequent ordinary prompts");
        core.stopTask("done");
        PhoneRegistry.overlayReady=false;
        begin("cOther",false);
        String old=(String)call("scroll",DOWN).get("confirmId");
        check(old!=null && !old.isEmpty() && writes==10,"other chat inherited Full");
        core.stopTask("done");
        begin(ID,saved);
        check(!confirm(old,"once"),"stale approval");
        call("tap",TAP);
        call("scroll",DOWN);
        check(writes==12,"saved Full lost");
        change("ask");
        String pending=(String)call("scroll",DOWN).get("confirmId");
        check(writes==12 && !pending.isEmpty(),"ask did not take effect");
        change("full");
        check(confirm(pending,"approved") && writes==13,"pending ordinary scroll still requires a second approval");
        check(!confirm(pending,"approved") && writes==13,"duplicate dispatch");
        change("ask");
        pending=(String)call("tap",TAP).get("confirmId");
        change("task");
        change("ask");
        check(!confirm(pending,"approved") && writes==13,"picker raced with revocation");
        PhoneRegistry.overlayReady=true;
        overlayReply="approved";
        call("tap",TAP);
        call("scroll",DOWN);
        check(dialogs==2 && writes==15,"native ordinary prompt survived approval change");
        PhoneRegistry.overlayReady=false;
        for(String sensitive:new String[]{"发送","删除","确认支付",""}){
            label=sensitive;
            call("screen","{}");
            Map<String,Object> result=call("tap",TAP);
            check(Boolean.FALSE.equals(result.get("confirmRound")),"sensitive action offered task access");
            check(!confirm((String)result.get("confirmId"),"approved") && writes==15,"sensitive action auto-approved");
            check(!confirm((String)call("tap",TAP).get("confirmId"),"task") && writes==15,"task override for sensitive action");
        }
        check(confirm((String)call("tap",TAP).get("confirmId"),"once") && writes==16,"explicit once");
        label="下一页";
        call("screen","{}");
        change("ask");
        String plan="{\"steps\":[{\"do\":\"scroll\",\"dir\":\"down\"},"+
                "{\"do\":\"tap\",\"on\":{\"text\":\"下一页\"}},{\"do\":\"scroll\",\"dir\":\"down\"}]}";
        pending=(String)call("run",plan).get("confirmId");
        check(writes==16 && !pending.isEmpty(),"run ignored ask");
        change("task");
        String acknowledged=core.confirm(pending,"approved");
        check(acknowledged.contains("\"ok\":true") && writes==19,"run did not continue all ordinary steps");
        check(acknowledged.contains("\"acceptedTaps\":1") && acknowledged.contains("\"acceptedScrolls\":2"),
                "missing aggregate input receipts after approval");
        core.stopTask("done");
        begin(ID,false);
        check(!((String)call("tap",TAP).get("confirmId")).isEmpty() && writes==19,"task grant leaked");
        check(dialogs==2,"unexpected overlay");
        System.out.println("PASS Full, repeated taps and scrolls, live picker, task turnover and mandatory confirmations.");
        core.stopTask("done");
        label="LAB_BUTTON_READY";
        begin("cButton",false);
        String tap="{\"text\":\"LAB_BUTTON_READY\"}";
        pending=(String)call("tap",tap).get("confirmId");
        check(!pending.isEmpty() && writes==19,"button acted before confirmation");
        check(!confirm(pending,"cancel") && writes==19,"button acted after refusal");
        core.stopTask("done");
        begin("cButton",false);
        pending=(String)call("tap",tap).get("confirmId");
        long epoch=core.tasks().inputEpoch(), user=core.tasks().taskId();
        core.pauseTask(true);
        core.pauseTask(false);
        check(!confirm(pending,"task") && writes==19 && !core.tasks().allowOrdinaryWrites(),
                "a stale confirmation granted access after pause");
        String delayed="{\"_ld_task\":"+user+",\"_ld_input\":"+epoch+",\"text\":\"LAB_BUTTON_READY\"}";
        check(!Boolean.TRUE.equals(PhoneJson.parseObject(core.runTool("tap",delayed)).get("ok")) && writes==19,
                "worker accepted a queued pre-pause proposal");
        check(!Boolean.TRUE.equals(PhoneJson.parseObject(core.runTool("screen","{\"expected_app\":\"other.page\"}")).get("ok")),
                "unexpected page observation after resume");
        call("screen","{}");
        pending=(String)call("tap",tap).get("confirmId");
        check(confirm(pending,"once") && writes==20,"single allowed click");
        check(!confirm(pending,"once") && writes==20,"duplicate click");
        check(PhoneJson.write(call("screen","{}")).contains("LAB_BUTTON_DONE"),"missing result");
        core.stopTask("done");
        begin(ID,false);
        String guarded="{\"steps\":[{\"do\":\"scroll\",\"dir\":\"down\",\"timeout_ms\":15,"
                +"\"expect\":{\"app\":\"other.example\"}},{\"do\":\"scroll\",\"dir\":\"down\"}]}";
        pending=(String)call("run",guarded).get("confirmId");
        String failure=core.confirm(pending,"task");
        check(writes==21 && failure.contains("\"ok\":false") && failure.contains("\"acceptedScrolls\":1"),
                "approved plan ignored failed expectation or forgot a dispatched scroll");
        for(boolean ask:new boolean[]{false,true}) for(boolean slow:new boolean[]{false,true})
            verifyTransition(ask,slow);
        core.stopTask("done");begin(ID,true);
        int base=writes;
        String read=core.runTool("run","{\"steps\":[{\"do\":\"read\",\"timeout_ms\":20,"
                +"\"expect\":{\"app\":\"other.example\"}},{\"do\":\"scroll\",\"dir\":\"down\"}]}");
        check(read.contains("\"ok\":false") && writes==base,"read ignored expect");
        core.stopTask("done");label="ORIGINAL";transientGap=true;begin(ID,true);
        String delta="{\"steps\":[{\"do\":\"scroll\",\"dir\":\"down\",\"timeout_ms\":270,"
                +"\"expect\":{\"changed\":true}},{\"do\":\"scroll\",\"dir\":\"down\"}]}";
        String same=core.runTool("run",delta);
        check(writes==base+1 && same.contains("\"ok\":false"),"incomplete screen released a later action");
        core.stopTask("done");label="DIGITS";transientGap=false;begin(ID,true);
        String digits=core.runTool("run",delta);
        check(writes==base+3 && digits.contains("\"ok\":true"),"authorized readout change ignored");
        String batch="{\"steps\":[{\"do\":\"tap\",\"on\":{\"text\":\"SAME_KEY\"}},"
                +"{\"do\":\"tap\",\"on\":{\"text\":\"SAME_KEY\"}}]}";
        core.stopTask("done");label="SAME_KEY";begin(ID,true);
        switchPanel=true;
        String different=core.runTool("run",batch);
        check(different.contains("\"ok\":false") && writes==base+4,"tapped a new window using an old label");
        core.stopTask("done");switchPanel=false;begin(ID,true);
        String stable=core.runTool("run",batch);
        check(stable.contains("\"ok\":true") && writes==base+6,"re-resolved controls in one window");
        core.stopTask("done");begin(ID,true);
        String optional=guarded.replace("\"timeout_ms\":15","\"optional\":true,\"timeout_ms\":15");
        String unmet=core.runTool("run",optional);
        check(unmet.contains("\"ok\":false") && writes==base+7,"optional skipped a post-action verification failure");
        String readStep="{\"do\":\"read\"}";
        String sameTap="{\"do\":\"tap\",\"on\":{\"text\":\"SAME_KEY\"}}";
        for (boolean ask:new boolean[]{true,false}) {
            for (String[] segment:new String[][]{
                    {readStep,sameTap,sameTap},{sameTap,sameTap,readStep},{sameTap,readStep,sameTap},
                    {sameTap,readStep,sameTap.replace("SAME_KEY","NEW_KEY")}}) {
                core.stopTask("done");label="SAME_KEY";switchPanel=true;begin(ID,!ask);
                newKey=segment[segment.length-1].contains("NEW_KEY");
                int initial=writes;
                String out=core.runTool("run","{\"steps\":["+String.join(",",segment)+"]}");
                if (ask) out=core.confirm((String)PhoneJson.parseObject(out).get("confirmId"),"task");
                check(writes==initial+1 && out.contains("\"ok\":false") && out.contains("\"acceptedTaps\":1")
                        && out.contains("原窗口"),"read or newly appearing control escaped window guard: "+out);
            }
        }
        System.out.println("PASS synthetic local button, text selector, refusal, one approval, read-back and replay guard.");
    }
    public static void main(String[] args){
        try{new PhoneApprovalFlowTest().exercise();}
        finally{PhoneRegistry.gate=null;PhoneRegistry.driver=null;PhoneRegistry.overlayReady=false;}
    }
}
