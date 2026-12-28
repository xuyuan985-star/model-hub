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
    private static ScreenFormat.Indexed longRow(String name,int x){
        PhoneContracts.UiWindow w=new PhoneContracts.UiWindow();
        w.id=9;
        w.packageName="local.test";
        w.root=new PhoneContracts.UiNode();
        w.root.className="android.widget.Button";
        w.root.clickable=true;
        w.root.viewId="row";
        w.root.text=name;
        w.root.bounds=new PhoneContracts.Box(x,50,x+140,90);
        return ScreenFormat.index(Collections.singletonList(w)).get(0);
    }
    private static void checkTruncatedLabels(){
        StringBuilder prefix=new StringBuilder();
        while(prefix.length()<=ScreenFormat.LABEL_CAP)prefix.append("同一系列的文章标题");
        ScreenFormat.Indexed first=longRow(prefix+"甲",0);
        ScreenFormat.Indexed moved=longRow(prefix+"甲",150);
        ScreenFormat.Indexed other=longRow(prefix+"乙",0);
        if(!first.element.label.equals(other.element.label)||first.fingerprint.equals(other.fingerprint))
            throw new AssertionError("fixture must have identical clipped labels only");
        DispatchTargetMatch.Identity id=DispatchTargetMatch.identityOf(first);
        if(DispatchTargetMatch.resolve(id,first.fingerprint,first.bounds,1,true,true,
                Collections.singletonList(other)).target!=null)throw new AssertionError("different hidden suffix");
        if(DispatchTargetMatch.resolve(id,first.fingerprint,first.bounds,1,true,true,
                Collections.singletonList(moved)).target!=moved)throw new AssertionError("same full label moved");
        if(DispatchTargetMatch.resolve(id,first.fingerprint,first.bounds,1,true,true,
                Arrays.asList(moved,other)).kind!=DispatchTargetMatch.AMBIGUOUS)
            throw new AssertionError("indistinguishable displayed labels remain ambiguous");
    }
    private static void checkRecheck(){
        PhoneContracts.ScreenSnapshot s=new PhoneContracts.ScreenSnapshot();
        s.packageName="local.test";
        if(!ActionFeedback.needsRecheck(null,12,false)||!ActionFeedback.needsRecheck(s,12,false))
            throw new AssertionError("transient blank");
        s.elements.add(row("练习",0,"first").element);
        long surface=ActionFeedback.surface(s);
        if(!ActionFeedback.needsRecheck(s,surface,false))throw new AssertionError("unchanged");
        s.elements.get(0).selected=true;
        if(ActionFeedback.needsRecheck(s,surface,false)||!ActionFeedback.needsRecheck(s,surface,true))
            throw new AssertionError("changed or waiting for digits");
        s.secure=true;
        if(ActionFeedback.needsRecheck(s,surface,true))throw new AssertionError("secure");
        s.secure=false;s.hidden=true;
        if(ActionFeedback.needsRecheck(s,surface,true))throw new AssertionError("hidden");
        s.hidden=false;s.unreadable=true;
        if(ActionFeedback.needsRecheck(s,surface,true))throw new AssertionError("unreadable");
    }
    public static void main(String[] args){
        checkTruncatedLabels();
        checkRecheck();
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
        a.direction=null;
        if(ActionFeedback.target(a,null)!=scroll)throw new AssertionError("default direction");
        a.direction="up";
        int up=ActionFeedback.target(a,null);
        feedback.hold(13,surface,scroll);
        feedback.hold(13,surface,op);
        if(!feedback.blocked(13,surface,scroll)||!feedback.blocked(13,surface,op)
                ||feedback.blocked(13,surface,up))throw new AssertionError("interleaved uncertain actions");
        if(feedback.blocked(14,surface,scroll)||feedback.blocked(14,surface,op))
            throw new AssertionError("task-scoped");
        s.numericDisplay="算式[12+] 结果[]";
        long prefix=ActionFeedback.surface(s);
        s.id="m3";
        if(prefix!=ActionFeedback.surface(s))throw new AssertionError("same readout, new ID");
        s.numericDisplay="算式[12+3] 结果[15]";
        if(prefix==ActionFeedback.surface(s))throw new AssertionError("self-drawn display update");
        s.hidden=true;
        if(ActionFeedback.readable(s))throw new AssertionError("hidden");
        System.out.println("Phone action feedback OK: relayout, clipped labels, duplicates, replaced/partial, transient reads, protected pages, interleaved actions, scroll, different task");
    }
}
