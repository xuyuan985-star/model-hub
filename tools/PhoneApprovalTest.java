import app.modelhub.PhoneContracts.TargetInfo;
import app.modelhub.PhoneContracts.ScreenSnapshot;
import app.modelhub.PhoneContracts.Element;
import app.modelhub.PhoneContracts.Action;
import app.modelhub.phone.core.PhoneActionTarget;
import app.modelhub.phone.core.PhonePolicies;
import app.modelhub.phone.core.PhoneSafetyGate;
import app.modelhub.phone.core.PhoneSafetyGate.Verdict;
import app.modelhub.phone.core.PhoneSafetyGate.WriteKind;
import app.modelhub.phone.core.PhoneTasks;
import app.modelhub.phone.core.PhoneApprovalBook;

/** javac -encoding UTF-8 -sourcepath android/src -d <out> tools/PhoneApprovalTest.java */
public final class PhoneApprovalTest implements PhoneSafetyGate.Source {
    private final PhoneTasks tasks = new PhoneTasks(null);
    private final PhonePolicies policies = new PhonePolicies();
    public PhoneTasks tasks() { return tasks; }
    public PhonePolicies policies() { return policies; }
    public String ownPackage() { return "app.modelhub"; }
    public String labelOf(String pkg, String label) { return pkg; }

    private Verdict check(WriteKind kind, String label) {
        TargetInfo target = new TargetInfo();
        target.label = label;
        return PhoneSafetyGate.checkWrite(this, kind, target, "test.app", "示例", "", false, "");
    }
    private static void expect(boolean value) { if (!value) throw new AssertionError(); }
    private void targets() {
        ScreenSnapshot frame = new ScreenSnapshot();
        frame.id = "s7";
        Element button = new Element();
        button.id = 4; button.label = "1"; button.clickable = true;
        frame.elements.add(button);
        Action a = new Action();
        a.kind = "tap"; a.elementId = -1; a.targetText = "1";
        expect(PhoneActionTarget.bind(a, frame) == null && a.elementId == 4 && "s7".equals(a.screenId));
        a.targetText = "2";
        expect(PhoneActionTarget.bind(a, frame) != null);
        a.targetText = "1"; a.screenId = "s6";
        expect(PhoneActionTarget.bind(a, frame) != null);
        a.screenId = null; a.elementId = -1;
        Element other = new Element();
        other.id = 5; other.label = "1"; other.clickable = true;
        frame.elements.add(other);
        expect(PhoneActionTarget.bind(a, frame) != null);
        other.enabled = false;
        expect(PhoneActionTarget.bind(a, frame) == null && a.elementId == 4);
        a.kind = "type"; a.targetText = null; a.elementId = -1;
        expect(PhoneActionTarget.bind(a, frame) != null);
        button.editable = true; button.focused = true;
        expect(PhoneActionTarget.bind(a, frame) == null && a.elementId == 4);
    }
    private void receipts(){
        String a=PhoneApprovalBook.fingerprint("open","练习场","lab.app#1","model-A");
        String b=PhoneApprovalBook.fingerprint("open","练习场","lab.app#2","model-A");
        String c=PhoneApprovalBook.fingerprint("open","练习场","lab.app#1","model-B");
        String lookup=PhoneApprovalBook.fingerprint("apps","练习场","presence","model-A");
        String value=PhoneApprovalBook.remember("",a);
        expect(a!=null && value.length()==64 && !value.contains("练习场"));
        expect(PhoneApprovalBook.valid("cDemo")&&!PhoneApprovalBook.valid("other"));
        expect(!PhoneApprovalBook.slot("cDemo").equals(PhoneApprovalBook.slot("cOther")));
        expect(!PhoneApprovalBook.permits(false,value,a));
        expect(PhoneApprovalBook.permits(true,value,a));
        expect(!PhoneApprovalBook.permits(true,value,b));
        expect(!PhoneApprovalBook.permits(true,value,c));
        expect(!PhoneApprovalBook.permits(true,value,lookup));
        expect(PhoneApprovalBook.fingerprint("send","练习场","lab.app#1","model-A")==null);
        expect(PhoneApprovalBook.fingerprint("open","https://example.org","lab.app#1","model-A")==null);
        String persisted=PhoneApprovalBook.remember(value,lookup);
        expect(PhoneApprovalBook.permits(true,persisted,lookup));
        expect(PhoneApprovalBook.permits(true,persisted,a));
        for(int i=0;i<25;i++)persisted=PhoneApprovalBook.remember(persisted,
            PhoneApprovalBook.fingerprint("find","练习场","lab.app#1","context"+i));
        expect(persisted.split(",").length==24&&!PhoneApprovalBook.permits(true,persisted,a));
    }
    private void test() {
        receipts();
        targets();
        policies.confirmMode = PhonePolicies.ConfirmMode.ALWAYS; // old preference must not leak into new chats
        expect(tasks.begin() == null);
        long owner = tasks.taskId(), generation = tasks.lifecycle();
        expect(!tasks.needsReplan());
        expect(!tasks.steer(owner + 1, "旧窗口"));
        expect(tasks.steer(owner, "先核对"));
        expect(tasks.needsReplan());
        tasks.setPaused(true);
        expect(tasks.steer(owner, "只查看"));
        expect(tasks.takeSteer(owner).isEmpty());
        tasks.setPaused(false);
        expect(tasks.takeSteer(owner - 1).isEmpty());
        expect("先核对\n只查看".equals(tasks.takeSteer(owner)));
        expect(tasks.takeSteer(owner).isEmpty());
        expect(!tasks.needsReplan());
        expect(tasks.steer(owner, "不要带入新任务"));
        String[] written = new String[1];
        expect(tasks.attachConversation("cA", owner, false, id -> written[0] = id));
        expect(check(WriteKind.TAP, "下一页").canAllowRound());
        expect(!tasks.attachConversation("cB", owner, true));
        expect(!tasks.changeApproval("cB", owner, "full"));
        expect(!tasks.changeApproval("cA", owner, "unknown"));
        expect(!tasks.allowConversation(generation - 1) && written[0] == null);
        expect(tasks.allowConversation(generation) && "cA".equals(written[0]));
        for (String key : new String[]{"1","2","+","3","4","="}) expect(check(WriteKind.TAP, key).isAllow());
        expect(!check(WriteKind.TAP, "").canAllowRound() && check(WriteKind.TAP, "").needsConfirm());
        for (int i = 0; i < 10; i++) expect(check(WriteKind.TAP, "下一页").isAllow());
        expect(check(WriteKind.TAP, "删除").needsConfirm());
        expect(!check(WriteKind.TAP, "删除").canAllowRound());
        expect(check(WriteKind.TAP_XY, "").needsConfirm());
        expect(check(WriteKind.KEY, "").needsConfirm());
        long allowEpoch=tasks.approvalEpoch();
        expect("full".equals(tasks.stateMap().get("approval")));
        TargetInfo lang = new TargetInfo();
        lang.packageName = "com.android.settings";
        lang.viewId = app.modelhub.PhoneContracts.LOCALE_FIRST;
        lang.label = app.modelhub.PhoneContracts.LOCALE_PREFIX + "English (United States)";
        expect(PhoneSafetyGate.checkWrite(this, WriteKind.TAP, lang, lang.packageName, "", "", false, "").isRefuse());
        policies.unlocks.systemPages = true;
        Verdict change = PhoneSafetyGate.checkWrite(this, WriteKind.TAP, lang, lang.packageName, "", "", false, "");
        expect(change.needsConfirm() && !change.canAllowRound() && change.onlyOnce && change.body.equals(lang.label));
        expect(PhoneSafetyGate.checkWrite(this, WriteKind.LONG_TAP, lang, lang.packageName, "", "", false, "").isRefuse());
        policies.unlocks.systemPages = false;
        tasks.approve("test.app");
        expect(tasks.changeApproval("cA", owner, "ask"));
        expect(allowEpoch!=tasks.approvalEpoch());
        expect("ask".equals(tasks.stateMap().get("approval")));
        expect(check(WriteKind.TAP,"确认支付").needsConfirm());
        expect(check(WriteKind.TAP,"下一页").needsConfirm());
        expect(check(WriteKind.SCROLL, "").needsConfirm());
        tasks.allowRound(generation);
        expect(check(WriteKind.SCROLL, "").isAllow());
        tasks.endCall();
        tasks.finish();
        expect(tasks.approvalFor("cA") == null);
        expect(tasks.begin() == null);
        expect(tasks.takeSteer(tasks.taskId()).isEmpty());
        expect(!tasks.steer(owner, "迟到的消息"));
        expect(tasks.attachConversation("cB", tasks.taskId(), false, id -> written[0] = id));
        expect(!tasks.allowConversation(generation) && "cA".equals(written[0]));
        tasks.allowRound(generation);
        expect(!tasks.changeApproval("cA", owner, "full"));
        expect(check(WriteKind.TAP, "下一页").needsConfirm());
        tasks.endCall();
        tasks.finish();
        expect(tasks.begin() == null);
        expect(tasks.attachConversation("cA", tasks.taskId(), true));
        expect(check(WriteKind.TAP, "下一页").isAllow());
        expect(check(WriteKind.TAP,"发送").needsConfirm());
        expect(PhoneSafetyGate.checkWrite(this,WriteKind.TYPE,null,"test.app","示例","test",true,"").needsConfirm());
        expect(PhoneSafetyGate.checkWrite(this,WriteKind.TAP,null,"app.modelhub","灵搭","",false,"").isRefuse());
        expect(PhoneSafetyGate.checkWrite(this,WriteKind.TAP,null,null,"","",false,"").isRefuse());
        expect(PhoneSafetyGate.checkWrite(this,WriteKind.TAP,null,"com.android.settings","设置","",false,"").isRefuse());
        System.out.println("PASS native phone policy, scoped receipts, lifecycle, revoke, mandatory gates.");
    }
    public static void main(String[] args) { new PhoneApprovalTest().test(); }
}
