package app.modelhub;

import java.util.List;

/** Pure desktop JVM tests for ApprovalChoiceModel (no android.* imports, no JUnit). */
public final class ApprovalChoiceModelTest {
    private static int checks = 0;

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check failed: " + what);
    }

    private static void eq(Object expected, Object actual, String what) {
        checks++;
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(what + ": expected <" + expected + "> got <" + actual + ">");
        }
    }

    public static void main(String[] args) {
        testOptionsAndDefaults();
        testSelectionRules();
        testFullAckGate();
        testWarningText();
        testDecisionsAndToasts();
        testTouchWindow();
        System.out.println("ApprovalChoiceModelTest OK (" + checks + " checks)");
    }

    private static void testOptionsAndDefaults() {
        check("ask".equals(ApprovalChoiceModel.MODE_ASK), "MODE_ASK");
        check("full".equals(ApprovalChoiceModel.MODE_FULL), "MODE_FULL");
        check("task".equals(ApprovalChoiceModel.MODE_TASK), "MODE_TASK");

        ApprovalChoiceModel active = ApprovalChoiceModel.create("c1", true, "full", false);
        List<ApprovalChoiceModel.Option> opts = active.getOptions();
        eq(3, opts.size(), "active option count");
        eq("ask", opts.get(0).mode, "opt0 mode");
        eq("每步询问", opts.get(0).label, "opt0 label");
        eq("full", opts.get(1).mode, "opt1 mode");
        eq("Full · 本会话", opts.get(1).label, "opt1 label");
        eq("task", opts.get(2).mode, "opt2 mode");
        eq("只允许本轮", opts.get(2).label, "opt2 label");
        for (int i = 0; i < opts.size(); i++) {
            check(opts.get(i).desc != null && opts.get(i).desc.length() > 0, "desc non-empty " + i);
        }
        eq("full", active.getSelectedMode(), "default selected currentMode=full");

        ApprovalChoiceModel inactive = ApprovalChoiceModel.create("c2", false, "task", false);
        eq(2, inactive.getOptions().size(), "inactive option count");
        eq("ask", inactive.getOptions().get(0).mode, "inactive opt0");
        eq("full", inactive.getOptions().get(1).mode, "inactive opt1");
        check(!inactive.containsMode("task"), "inactive never contains task");
        eq("ask", inactive.getSelectedMode(), "currentMode=task falls back to ask when inactive");

        eq("task", ApprovalChoiceModel.create("c", true, "task", false).getSelectedMode(), "active currentMode=task");
        eq("ask", ApprovalChoiceModel.create("c", true, "ask", false).getSelectedMode(), "currentMode=ask");
        eq("ask", ApprovalChoiceModel.create("c", true, null, false).getSelectedMode(), "null currentMode -> ask");
        eq("ask", ApprovalChoiceModel.create("c", true, "FULL", false).getSelectedMode(), "case-sensitive invalid -> ask");
        eq("ask", ApprovalChoiceModel.create("c", true, "auto", false).getSelectedMode(), "unknown currentMode -> ask");
        eq("ask", ApprovalChoiceModel.create("c", true, "", false).getSelectedMode(), "empty currentMode -> ask");
        check(ApprovalChoiceModel.isKnownMode("ask") && ApprovalChoiceModel.isKnownMode("full") && ApprovalChoiceModel.isKnownMode("task"), "known modes");
        check(!ApprovalChoiceModel.isKnownMode(null) && !ApprovalChoiceModel.isKnownMode("x"), "unknown modes not known");
    }

    private static void testSelectionRules() {
        ApprovalChoiceModel m = ApprovalChoiceModel.create("c1", false, "ask", false);
        m.setSelectedMode("task");
        eq("ask", m.getSelectedMode(), "task ignored when inactive");
        m.setSelectedMode("full");
        eq("full", m.getSelectedMode(), "select full");
        m.setSelectedMode("nope");
        eq("full", m.getSelectedMode(), "unknown mode ignored");
        m.setSelectedMode(null);
        eq("full", m.getSelectedMode(), "null mode ignored");
        m.setSelectedMode("ask");
        eq("ask", m.getSelectedMode(), "back to ask");

        ApprovalChoiceModel a = ApprovalChoiceModel.create("c1", true, "task", false);
        a.setSelectedMode("task");
        eq("ask", m.getSelectedMode(), "other instance unaffected");
        eq("task", a.getSelectedMode(), "active task selectable");
        boolean immutable = false;
        try { a.getOptions().add(new ApprovalChoiceModel.Option("task", "x", "x")); } catch (UnsupportedOperationException e) { immutable = true; }
        check(immutable, "options list unmodifiable");
    }

    private static void testFullAckGate() {
        String[] nonFull = { "ask", "task", null, "bogus" };
        for (int i = 0; i < nonFull.length; i++) {
            ApprovalChoiceModel m = ApprovalChoiceModel.create("c", true, nonFull[i], false);
            m.setSelectedMode("full");
            check(m.requiresFullAck(), "requiresFullAck from " + nonFull[i]);
            check(!m.isConfirmEnabled(), "confirm disabled until ack from " + nonFull[i]);
            m.setFullAcknowledged(true);
            check(m.isFullAcknowledged() && m.isConfirmEnabled(), "confirm enabled after ack");
            m.setFullAcknowledged(false);
            check(!m.isConfirmEnabled(), "unchecking disables confirm again");
            m.setSelectedMode("ask");
            check(!m.requiresFullAck() && m.isConfirmEnabled(), "ask never requires ack");
            m.setSelectedMode("task");
            check(!m.requiresFullAck() && m.isConfirmEnabled(), "task never requires ack");
            check(m.warningText().length() > 0, "task still shows warning text without ack");
        }
        ApprovalChoiceModel alreadyFull = ApprovalChoiceModel.create("c", true, "full", false);
        check(!alreadyFull.requiresFullAck() && alreadyFull.isConfirmEnabled(), "already full needs no ack");
        alreadyFull.setSelectedMode("ask");
        alreadyFull.setSelectedMode("full");
        check(!alreadyFull.requiresFullAck() && alreadyFull.isConfirmEnabled(), "re-selecting full still compares initial currentMode");
        check(ApprovalChoiceModel.create("c", false, "full", false).isConfirmEnabled(), "inactive current full enabled");
        check(ApprovalChoiceModel.create("c", false, "full", true).isFullAcknowledged(), "initial ack flag respected");
    }

    private static void testWarningText() {
        String baseline = "Full 仅对当前会话生效。单独允许过的同一应用查询、打开或本机查找和点数字可以复用。";
        eq(baseline, ApprovalChoiceModel.BASELINE_NOTE, "baseline note exact text");
        ApprovalChoiceModel m = ApprovalChoiceModel.create("c", true, "ask", false);
        String ask = m.warningText();
        check(ask.contains("每次敏感操作都会单独询问你。"), "ask warning body");
        check(ask.contains(baseline), "ask warning has baseline");
        m.setSelectedMode("full");
        String full = m.warningText();
        check(full.contains("本会话内普通步骤免确认；敏感操作、坐标点击和系统按键仍会单独确认。切回询问将清除已记住的单次允许。"), "full warning body");
        check(full.contains(baseline) && !full.equals(ask), "full warning differs and has baseline");
        m.setSelectedMode("task");
        String task = m.warningText();
        check(task.contains("仅当前这一轮任务的普通操作免确认，任务结束后自动恢复；敏感操作始终单独确认。"), "task warning body");
        check(task.contains(baseline) && !task.equals(full), "task warning differs and has baseline");
    }

    private static void testDecisionsAndToasts() {
        String hex32 = "0123456789abcdef0123456789abcdef";
        eq(hex32, ApprovalChoiceModel.computeResume(true, "full", hex32), "full active valid pending resumes");
        eq(hex32, ApprovalChoiceModel.computeResume(true, "task", hex32), "task active valid pending resumes");
        eq("", ApprovalChoiceModel.computeResume(true, "ask", hex32), "ask never resumes");
        eq("", ApprovalChoiceModel.computeResume(false, "full", hex32), "inactive never resumes");
        eq("", ApprovalChoiceModel.computeResume(false, "task", hex32), "inactive task never resumes");
        eq("", ApprovalChoiceModel.computeResume(true, "task", null), "null pending never resumes");
        eq("", ApprovalChoiceModel.computeResume(true, "task", ""), "empty pending never resumes");
        eq("", ApprovalChoiceModel.computeResume(true, "task", "0123456789abcdef0123456789abcde"), "31 hex rejected");
        eq("", ApprovalChoiceModel.computeResume(true, "task", "0123456789abcdef0123456789abcdef0"), "33 hex rejected");
        eq("", ApprovalChoiceModel.computeResume(true, "task", hex32.toUpperCase()), "uppercase hex rejected by [0-9a-f]{32}");

        eq("已恢复每步询问", ApprovalChoiceModel.toastForMode("ask"), "ask toast exact");
        eq("仅本轮普通操作免确认", ApprovalChoiceModel.toastForMode("task"), "task toast exact");
        eq("本会话已开启 Full，敏感操作仍会询问", ApprovalChoiceModel.toastForMode("full"), "full toast exact");
        eq("本轮任务已结束，审批未更改", ApprovalChoiceModel.failureToast(), "failure toast exact");
        eq("本轮任务已结束，审批未更改", ApprovalChoiceModel.FAILURE_TOAST, "FAILURE_TOAST constant exact");

        ApprovalChoiceModel m = ApprovalChoiceModel.create("c123", true, "ask", false);
        m.setSelectedMode("full");
        ApprovalChoiceModel.Decision d = m.buildDecision("c123", true, hex32);
        eq("c123", d.chatId, "decision chatId");
        eq("full", d.mode, "decision mode");
        eq(hex32, d.resumePendingId, "decision resumePendingId");
        eq("本会话已开启 Full，敏感操作仍会询问", d.toastText, "decision toastText");
        eq(d.toastText, d.successToast, "successToast matches toastText");
        eq("本轮任务已结束，审批未更改", d.failureToast, "decision failureToast field");
        check(d.refreshApproval, "decision refreshApproval true on success");

        ApprovalChoiceModel.Decision ok = ApprovalChoiceModel.forResult(true, "task", true, hex32);
        check(ok.refreshApproval, "forResult chosen=true refreshApproval");
        eq(hex32, ok.resumePendingId, "forResult chosen=true resume");
        eq("仅本轮普通操作免确认", ok.toastText, "forResult chosen=true toast");

        ApprovalChoiceModel.Decision fail = ApprovalChoiceModel.forResult(false, "task", true, hex32);
        check(!fail.refreshApproval, "forResult chosen=false no refreshApproval");
        eq("", fail.resumePendingId, "forResult chosen=false empty resume");
        eq("本轮任务已结束，审批未更改", fail.toastText, "forResult chosen=false failure toast");

        ApprovalChoiceModel.Decision unknown = ApprovalChoiceModel.forMode("weird", true, hex32);
        eq("ask", unknown.mode, "unknown mode normalized to ask in forMode");
        eq("", unknown.resumePendingId, "normalized ask does not resume");
        eq("ask", ApprovalChoiceModel.forResult(true, null, true, hex32).mode, "null mode normalized to ask");
    }

    private static void testTouchWindow() {
        check(ApprovalChoiceModel.isRecentTouch(1000L, 1000L, 3000L), "touch at now is fresh");
        check(ApprovalChoiceModel.isRecentTouch(4000L, 1000L, 3000L), "touch exactly 3000ms ago is fresh");
        check(!ApprovalChoiceModel.isRecentTouch(4001L, 1000L, 3000L), "touch >3000ms ago stale");
        check(!ApprovalChoiceModel.isRecentTouch(1000L, 0L, 3000L), "never-touched (0) not fresh");
        check(!ApprovalChoiceModel.isRecentTouch(500L, 1000L, 3000L), "clock-before-lastTouch rejected");
        check(!ApprovalChoiceModel.isRecentTouch(1000L, 1000L, -1L), "negative window rejected");
    }
}