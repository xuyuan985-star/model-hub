package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts;
import java.util.Arrays;
import java.util.Collections;

/** Real resolver and feedback state, synthetic UI only. */
public final class PhoneFeedbackTest {
    private static ScreenFormat.Indexed row(String text,int x,String fingerprint){
        ScreenFormat.Indexed ix=new ScreenFormat.Indexed();
        ix.element=new PhoneContracts.Element();
        ix.element.label=text;
        ix.element.viewId="item";
        ix.element.packageName="local.test";
        ix.element.role="button";
        ix.element.kind="item";
        ix.element.windowId=9;
        ix.element.bounds=ix.bounds=new PhoneContracts.Box(x,50,x+140,90);
        ix.fingerprint=fingerprint;
        return ix;
    }
    public static void main(String[] args){
        ScreenFormat.Indexed source=row("练习",0,"original");
        ScreenFormat.Indexed shifted=row("练习",150,"new");
        DispatchTargetMatch.Identity id=DispatchTargetMatch.identityOf(source);
        if(DispatchTargetMatch.resolve(id,"original",source.bounds,1,true,true,
                Collections.singletonList(shifted)).target!=shifted)throw new AssertionError("unique move");
        if(DispatchTargetMatch.resolve(id,"original",source.bounds,1,true,true,
                Arrays.asList(source,shifted)).kind!=DispatchTargetMatch.AMBIGUOUS)throw new AssertionError("new duplicate");
        if(DispatchTargetMatch.resolve(id,"original",source.bounds,1,true,true,
                Arrays.asList(row("其他",0,"other"),shifted)).kind!=DispatchTargetMatch.REPLACED)throw new AssertionError("old spot replaced");
        if(DispatchTargetMatch.resolve(id,"original",source.bounds,1,true,false,
                Collections.singletonList(shifted)).target!=null)throw new AssertionError("partial screen");
        PhoneContracts.ScreenSnapshot s=new PhoneContracts.ScreenSnapshot();
        s.packageName="local.test";s.elements.add(source.element);
        PhoneContracts.Action a=new PhoneContracts.Action();a.kind="tap";
        int op=ActionFeedback.target(a,source.element);
        ActionFeedback feedback=new ActionFeedback();
        long surface=ActionFeedback.surface(s);
        feedback.hold(13,surface,op);
        s.id="m2";s.takenAt=365;
        if(!feedback.blocked(13,ActionFeedback.surface(s),op))throw new AssertionError("fresh ID cannot bypass");
        source.element.checked=true;
        if(feedback.blocked(13,ActionFeedback.surface(s),op))throw new AssertionError("real change");
        a.kind="scroll";a.direction="down";
        int scroll=ActionFeedback.target(a,null);
        feedback.hold(13,surface,scroll);
        if(!feedback.blocked(13,surface,scroll)||feedback.blocked(14,surface,scroll))
            throw new AssertionError("task-scoped");
        s.numericDisplay="算式[12+] 结果[]";
        long prefix=ActionFeedback.surface(s);
        s.id="m3";
        if(prefix!=ActionFeedback.surface(s))throw new AssertionError("same readout, new ID");
        s.numericDisplay="算式[12+3] 结果[15]";
        if(prefix==ActionFeedback.surface(s))throw new AssertionError("self-drawn display update");
        s.hidden=true;
        if(ActionFeedback.readable(s))throw new AssertionError("hidden");
        System.out.println("Phone action feedback OK: relayout, duplicate, replaced/partial, unchanged screen, scroll, different task, hidden");
    }
}
