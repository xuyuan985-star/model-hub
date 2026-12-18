import app.modelhub.PhoneContracts.*;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneRegistry;
import java.util.Map;

/** Real tool dispatcher, pending confirmations and live approval changes, with a synthetic screen. */
public final class PhoneApprovalFlowTest implements PhoneDriver, UserGate {
    private final PhoneCore core=new PhoneCore(null,null,"test.host");
    private int writes, dialogs, reads;
    private boolean saved;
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
        s.packageName="example.demo";
        s.text=label;
        Element next=new Element();
        next.id=1; next.clickable=true; next.label=label; next.packageName=s.packageName;
        s.elements.add(next);
        return s;
    }
    public TargetInfo target(String screen,int id){
        TargetInfo t=new TargetInfo();
        t.label=label; t.packageName="example.demo"; t.appLabel="示例";
        return t;
    }
    public ActionResult perform(Action act){
        check(act.owner==core.tasks().taskId() && act.live.allowed(),"stale write");
        writes++;
        if("LAB_BUTTON_READY".equals(label))label="LAB_BUTTON_DONE";
        ActionResult r=new ActionResult();r.ok=true;r.screen=snapshot(false,false);
        return r;
    }
    public CollectResult collect(String s,int list,int max,String until){throw new AssertionError();}
    public String ask(String title,String body,String detail,long timeout){throw new AssertionError();}
    public String ask(String title,String body,String detail,long timeout,boolean ordinary){
        dialogs++;
        check(ordinary,"unexpected overlay");
        if("approved".equals(overlayReply))change("full");
        return overlayReply;
    }
    public void say(String s,String t){}
    public void onTask(boolean active,String status,boolean paused){}
    public void setPassThrough(boolean on){}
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
    private void exercise(){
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
        check(confirm(pending,"approved") && writes==19,"run did not continue all ordinary steps");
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
        check(confirm(pending,"once") && writes==20,"single allowed click");
        check(!confirm(pending,"once") && writes==20,"duplicate click");
        check(PhoneJson.write(call("screen","{}")).contains("LAB_BUTTON_DONE"),"missing result");
        System.out.println("PASS synthetic local button, text selector, refusal, one approval, read-back and replay guard.");
    }
    public static void main(String[] args){
        try{new PhoneApprovalFlowTest().exercise();}
        finally{PhoneRegistry.gate=null;PhoneRegistry.driver=null;PhoneRegistry.overlayReady=false;}
    }
}
