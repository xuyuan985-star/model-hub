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
    private void test() {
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
        expect(tasks.changeApproval("cA", owner, "ask"));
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
        System.out.println("Conversation approval checks passed.");
    }
    public static void main(String[] args) { new PhoneApprovalTest().test(); }
}
