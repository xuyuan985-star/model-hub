package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts.*;
import java.util.Collections;

/** Synthetic display geometry. No Android window, screenshot, application, or real input. */
public final class PhoneContentWindowTest {
    static final Box DISPLAY = new Box(0,0,1000,2000);
    static final Box CONTENT = new Box(55,105,945,1870);
    static final Box OVERLAY = new Box(500,450,680,550);

    static void check(boolean pass, String why) { if (!pass) throw new AssertionError(why); }
    static Capture canvas() {
        Capture c = new Capture();
        c.packageName = "example.host";
        c.screen = DISPLAY;
        c.ownAppInFront = true;
        UiWindow win = new UiWindow();
        win.id = 24;
        win.packageName = c.packageName;
        win.bounds = DISPLAY;
        win.root = new UiNode();
        win.root.bounds = CONTENT;
        c.windows.add(win);
        return c;
    }
    static VisionWindow visual(Capture c, long token) {
        return VisionWindow.from(c, Collections.singletonList(OVERLAY),true,token);
    }
    private static void paths(VisionWindow original, Capture c, Action a) {
        a.gesture="swipe";
        a.x=200; a.y=250; a.x2=370; a.y2=250;
        a.path=new int[]{200,160,370,160};
        VisionWindow live=visual(c,41);
        ContentTouch.Stroke path=ContentTouch.Stroke.prepare(original,live,a,500,1000);
        check(path != null && path.segments==3 && !path.crosses(OVERLAY), "valid detour around mask");
        check(path.at(0,0,0,600)==400 && path.at(0,1,0,600)==500, "scaled start");
        check(path.at(0,1,100,600)==410 && path.at(0,1,240,600)==320, "interpolation and late corner");
        check(path.at(1,0,300,600)==570 && path.at(1,1,300,600)==320, "middle segment");
        check(path.until(2,601)==601 && path.at(2,1,601,601)==500, "total duration and endpoint");
        a.path[0]=0;
        check(path.at(0,0,200,600)==400, "mutable external path");
        a.path=new int[]{200,160,370,160};
        Box cover=new Box(470,300,500,340);
        check(path.crosses(cover), "overlay moved onto middle segment");
        live.masks.add(cover);
        check(ContentTouch.Stroke.prepare(original,live,a,500,1000)==null, "live mask");
        live=visual(c,41);
        check(ContentTouch.Stroke.prepare(original,visual(c,42),a,500,1000)==null, "switched window");
        for (int[] bad : new int[][]{null,{}, {150}, new int[18], {-1,250},{500,250},{150,1000},
                {10,300},{200,460},{200,300,370,300,370,240,200,240}}) {
            a.path=bad;
            check(ContentTouch.Stroke.prepare(original,live,a,500,1000)==null, "unsafe or malformed stroke");
        }
        a.path=null;
        a.y2=a.y=160;
        check(ContentTouch.Stroke.prepare(original,live,a,500,1000)!=null,"ordinary straight swipe");
        a.gesture="tap";
        a.path=new int[]{200,160};
        check(ContentTouch.Stroke.prepare(original,live,a,500,1000)==null, "tap with path");
        a.path=null;
    }
    private static void externalPaths() {
        Box portrait=new Box(0,0,1080,2408),landscape=new Box(0,0,2408,1080);
        check("0,0,402,896".equals(ContentTouch.frameBox(portrait,portrait).toString()),"portrait pixels");
        check("0,0,896,402".equals(ContentTouch.frameBox(landscape,landscape).toString()),"landscape pixels");
        Box reduced=ContentTouch.frameBox(portrait,new Box(0,100,1080,2408));
        check(reduced.left==0 && reduced.top==37 && reduced.right==402 && reduced.bottom==896,"view padding");
        check("10,10,70,90".equals(ContentTouch.frameBox(new Box(0,0,400,800),new Box(10,10,70,90)).toString()),"no upscaling");
        Capture c=canvas();
        c.ownAppInFront=false;
        VisionWindow first=visual(c,0),live=visual(c,0);
        Action action=new Action();
        action.owner=8;action.x=200;action.y=250;action.x2=370;action.y2=250;action.gesture="swipe";
        String[] issue=new String[1];
        check(ContentTouch.Stroke.prepare(first,live,action,500,1000,issue)==null &&
                "第 1 段遇到原图悬浮遮挡".equals(issue[0]),"straight segment through mask");
        action.path=new int[]{200,160,370,160};
        ContentTouch.Stroke path=ContentTouch.Stroke.prepare(first,live,action,500,1000);
        check(path!=null && path.segments==3 && path.x(1)==400 && path.y(1)==320
                && path.x(3)==740 && path.y(3)==500,"actual external path");
        live=VisionWindow.from(c,java.util.Arrays.asList(OVERLAY,new Box(517,313,550,340)),true);
        check(ContentTouch.Stroke.prepare(first,live,action,500,1000,issue)==null &&
                "第 2 段遇到当前悬浮遮挡".equals(issue[0]),"new mid-path overlay");
        check(ContentTouch.Stroke.prepare(first,visual(c,0),action,500,1000)!=null,"removed overlay");
        action.contentToken=41;
        check(ContentTouch.Stroke.prepare(first,visual(c,0),action,500,1000)==null,"wrong origin");
        action.contentToken=0;
        action.owner=0;
        check(ContentTouch.Stroke.prepare(first,visual(c,0),action,500,1000)==null,"missing owner");
    }
    public static void main(String[] args) {
        Capture checked=canvas();
        VisionWindow.MaskIndex matched=new VisionWindow.MaskIndex(41);
        java.util.List<Box> overlays=Collections.singletonList(OVERLAY);
        UiNode node=checked.windows.get(0).root;
        node.text="Status";
        VisionWindow before=VisionWindow.from(checked,overlays,true,41,matched);
        check(before!=null && before.sameCapture(visual(checked,41)),"initial page equivalence");
        node.password=true;
        check(!before.sameCapture(VisionWindow.from(checked,overlays,true,41,matched)),"password flag invalidates");
        node.password=false;node.editable=true;
        check(!before.sameCapture(VisionWindow.from(checked,overlays,true,41,matched)),"editable flag invalidates");
        node.editable=false;node.text="确认支付";
        check(!before.sameCapture(VisionWindow.from(checked,overlays,true,41,matched)),"new sensitive action");
        node.text="Status";node.hint="密码";
        check(!before.sameCapture(VisionWindow.from(checked,overlays,true,41,matched)),"new sensitive hint");
        node.hint=null;
        check(before.sameCapture(VisionWindow.from(checked,overlays,true,41,matched)),"original text reread");
        check(!before.sameCapture(VisionWindow.from(checked,Collections.emptyList(),true,41,matched)),"overlay gone");
        check(VisionWindow.from(checked,overlays,false,41,matched)==null,"partial fresh capture");

        Capture c = canvas();
        externalPaths();
        UiWindow win = c.windows.get(0);
        VisionWindow v = visual(c, 41);
        check(v != null, "empty canvas refused");
        check(visual(c,0)==null && VisionWindow.from(c,Collections.emptyList(),true)==null, "implicit own app");
        c.ownAppInFront = false;
        check(visual(c,41)==null, "token on external app");
        c.ownAppInFront = true;
        win.title = "Trusted content";
        check(visual(c,0)==null, "title treated as trust");
        win.title = null;
        check(!v.samePage(visual(c,42)), "expired token");
        win.id++;
        check(!v.samePage(visual(c,41)), "new window");
        win.id--;
        c.screen = new Box(0,0,2000,1000);
        check(!v.samePage(visual(c,41)), "rotation");
        c.screen = DISPLAY;
        c.windows.add(win);
        check(visual(c,41)==null, "dialog");
        c.windows.remove(1);
        c.keyboardShown = true;
        check(visual(c,41)==null,"keyboard");
        c.keyboardShown = false;
        check(VisionWindow.from(c,Collections.emptyList(),false,41)==null, "incomplete");
        check(VisionWindow.from(c,Collections.singletonList(DISPLAY),true,41)==null, "full overlay");
        win.root.text = "17";
        check(v.samePage(visual(c,41)), "passive animation");
        win.root.clickable = true;
        check(!v.samePage(visual(c,41)), "new control");
        win.root.clickable = false;
        UiNode input = new UiNode();
        input.editable = true;
        input.bounds = new Box(100,700,700,800);
        win.root.children.add(input);
        VisionWindow next = visual(c,41);
        check(!v.sameCapture(next), "changed mask");
        Action a = new Action();
        a.owner=11;
        a.contentToken=41;
        check(!ContentTouch.permits(next,a,400,500,400,500), "no copied region");
        next.contentBounds = CONTENT;
        check(ContentTouch.permits(next,a,400,500,400,500), "valid target");
        check(!ContentTouch.permits(next,a,50,500,400,500), "cutout");
        check(!ContentTouch.permits(next,a,400,500,600,500), "overlay");
        check(!ContentTouch.permits(next,a,400,600,400,900), "crossed input field");
        check(!ContentTouch.permits(next,a,400,600,400,1900), "system area");
        paths(next,c,a);
        System.out.println("PASS continuous swipe geometry, every segment, live masks, scaling and duration");
        a.contentToken=42;
        check(!ContentTouch.permits(next,a,400,500,400,500), "mismatched token");
        a.contentToken=41;
        a.owner=0;
        check(!ContentTouch.permits(next,a,400,500,400,500), "missing task");
        System.out.println("PASS registered canvas, owner, overlays, dialog, IME, masks, rotation and live target");
    }
}
