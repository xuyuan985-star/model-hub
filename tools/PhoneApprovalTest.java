import app.modelhub.PhoneContracts.TargetInfo;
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
    private void test() {
        policies.confirmMode = PhonePolicies.ConfirmMode.ALWAYS; // old preference must not leak into new chats
        expect(tasks.begin() == null);
        long owner = tasks.taskId(), generation = tasks.lifecycle();
        expect(tasks.attachConversation("cA", owner, false));
        expect(check(WriteKind.TAP, "下一页").canAllowRound());
        expect(!tasks.attachConversation("cB", owner, true));
        expect(!tasks.changeApproval("cB", owner, "full"));
        expect(!tasks.changeApproval("cA", owner, "unknown"));
        expect(tasks.changeApproval("cA", owner, "full"));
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
        expect(tasks.attachConversation("cB", tasks.taskId(), false));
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
