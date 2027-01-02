package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts.*;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneRegistry;
import java.util.Collections;
import java.util.Map;

/** Exercises the real native dispatcher, consent and masking with a synthetic foreground window. */
public final class PhoneVisionTest implements PhoneDriver, UserGate {
    private long now = 1_000_000L, token;
    private final PhoneCore core = new PhoneCore(null, () -> now, "test.host");
    private String pkg = "example.app", choice = "once", recipient = "model.example";
    private int reads, pictures, approvals, taps;
    private boolean keyboard, secure, switched, changedDuringCapture, waiting, moved;
    private int top=42;
    private boolean interruptedDrag, returnDuringShot, returnedShot, onlyDown;
    private long generation=7;
    public ScreenSnapshot snapshotApp(ScreenSnapshot expected,boolean image) {
        if (!pkg.equals(expected.packageName) || top!=expected.visionWindowId
                || generation!=expected.visionWindowEpoch) return null;
        if (returnDuringShot && image) { returnedShot=true;generation+=2;return null; }
        return snapshot(true,image);
    }
    private ScreenSnapshot latest;
    private Action lastAction;
    private static final String PHOTO = "{\"image\":true,\"vision_host\":\"model.example\"}";

    public boolean available() { return true; }
    public boolean screenOff() { return false; }
    public ScreenSnapshot snapshotLocalContent(long granted) {
        check(granted==token && granted>0,"unbound local request");
        ScreenSnapshot s=snapshot(true,false);
        s.localFollowOnly=true;
        s.takenAt=now;
        s.imageWidth=403;s.imageHeight=896;
        s.visualCells=new int[72*96];
        return s;
    }
    public ScreenSnapshot snapshotContent(long granted, boolean image) {
        check(granted > 0, "missing native grant");
        return snapshot(true, image);
    }
    public ScreenSnapshot snapshot(boolean detail, boolean image) {
        ScreenSnapshot s = new ScreenSnapshot();
        s.id = "s" + (++reads);
        s.text = "示例";
        s.screenWidth = 1080;
        s.screenHeight = 2400;
        s.packageName = image && switched ? "other.app" : pkg;
        s.contentToken = image && changedDuringCapture ? token + 1 : token;
        s.visionWindowId=top; s.visionWindowEpoch=generation;
        s.captureComplete = true;
        s.keyboardShown = keyboard;
        if (waiting) {
            check(!image && approvals == 0, "requested consent or image before reaching content");
            s.text = "INTERIM_SCREEN_ONLY";
            waiting = false;
            pkg = "test.host";
            token = 671289453L;
        }
        if (image) {
            pictures++;
            if (s.contentToken>0) { s.imageWidth=403; s.imageHeight=896; }
            else { s.imageWidth=585; s.imageHeight=1300; }
            s.imageMime = "image/jpeg";
            s.image = new byte[]{-1, -40, -1, 1, 2, 3};
            s.secure = secure;
        }
        return latest = s;
    }
    public TargetInfo target(String id, int index) { return null; }
    public ActionResult perform(Action a) {
        check("tapXY".equals(a.kind), "unexpected action");
        check(a.contentToken == token && a.live != null && a.live.allowed(), "wrong window or expired action");
        lastAction = a;
        if (moved) {
            ActionResult stale = new ActionResult();
            stale.contentChanged = true;
            return stale;
        }
        taps++;
        ActionResult result = new ActionResult();
        if (interruptedDrag && a.followColour!=null) {
            a.stats.contactAttempted=true;
            a.stats.controlMoves=onlyDown?0:4;
            a.stats.controlFrames=9;
            a.stats.controlEnd="cancel";
            result.ok=false;
            result.message="触摸已中断";
            return result;
        }
        result.ok = true;
        result.screen = snapshot(false, false);
        return result;
    }
    public CollectResult collect(String id, int n, int max, String until, Action.Live live) { throw new AssertionError(); }
    public String ask(String title, String body, String detail, long ms) { throw new AssertionError(); }
    public String ask(String title, String body, String detail, long ms, boolean ordinary) {
        approvals++;
        check(!ordinary, "image approval was waivable");
        if (title.contains("截图")) check(body.contains("model.example") && body.contains(pkg), "missing recipient");
        if (title.contains("连续看屏")) check(body.contains(recipient) && body.contains("90") &&
                body.contains("12") && body.contains(pkg) && detail.contains("单独确认"), "external grant scope");
        if (token > 0) check(body.contains(recipient) && body.contains("32") && body.contains("4"),
                "missing content recipient or grant limits");
        return choice;
    }
    public void say(String status, String thought) {}
    public void onTask(boolean active, String status, boolean paused) {}
    public void hideForCapture(boolean hide) {}
    public void destroy() {}
    private static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
    private boolean photo() { return core.runTool("screen", PHOTO).contains("\"imageApproved\":true"); }
    private boolean tap(String id) {
        Map<String,Object> result = PhoneJson.parseObject(core.runTool("tap_xy",
            "{\"observation\":\"" + id + "\",\"x\":130,\"y\":230,\"target\":\"图标\"}"));
        return Boolean.TRUE.equals(result.get("ok"));
    }
    private void begin() {
        PhoneRegistry.driver = this;
        PhoneRegistry.gate = this;
        PhoneRegistry.overlayReady = true;
        core.runTool("task", "{\"goal\":\"合成窗口\"}");
        check(core.tasks().attachConversation("cVision",core.tasks().taskId(),true,id -> {}), "attach");
    }
    private void exercise() {
        begin();
        core.runTool("screen", "{\"image\":true}");
        check(approvals == 0 && pictures == 0, "unnamed recipient");
        keyboard = true;
        check(!photo() && approvals == 0, "keyboard");
        keyboard = false;
        pkg = "com.android.settings";
        check(!photo() && approvals == 0, "system app");
        pkg = "com.tencent.mm";
        check(!photo() && approvals == 0, "denied app");
        pkg = "example.app";
        PhoneRegistry.overlayReady = false;
        check(!photo() && pictures == 0, "no native overlay");
        PhoneRegistry.overlayReady = true;
        for (String denied : new String[]{"cancel", "approved", "full", "task", null}) {
            choice = denied;
            check(!photo() && pictures == 0, "accepted non-single approval");
        }
        choice = "once";
        secure = true;
        check(!photo() && !tap(latest.id), "secure flag");
        secure = false;
        switched = true;
        check(!photo() && !tap(latest.id), "package changed");
        switched = false;
        String result = core.runTool("screen", PHOTO);
        check(result.contains("/9j/AQID") && latest.image == null, "JPEG not released once");
        check(!core.traceJson().contains("/9j/AQID") && !core.taskState().contains("/9j/AQID"), "trace leak");
        String id = latest.id;
        int before = approvals;
        check(tap(id) && taps == 1 && approvals == before + 1, "single tap approval");
        check(!tap(id) && taps == 1, "click replay");
        check(photo(), "fresh photo");
        id = latest.id;
        core.runTool("screen", "{}");
        check(!tap(id) && taps == 1, "stale observation");
        check(photo(), "fresh photo");
        id = latest.id;
        choice = "cancel";
        check(!tap(id) && taps == 1, "tap refusal");
        choice = "once";
        check(!tap(id) && taps == 1, "refused observation reused");
    }
    private String contentTap(String id, String host, String target) {
        return core.runTool("tap_xy", "{\"observation\":\"" + id +
                "\",\"x\":130,\"y\":230,\"target\":\"" + target + "\",\"vision_host\":\"" + host + "\"}");
    }
    private void checkFrame(String result) {
        check(result.contains("\"imageApproved\":true") && result.contains("\"contentVision\":true")
                && result.contains("/9j/AQID") && latest.image == null, "missing content feedback");
        check(!result.contains("contentToken") && !result.contains(Long.toString(token)), "exposed native token");
        check(!core.traceJson().contains("/9j/AQID") && !core.taskState().contains("/9j/AQID"), "stored content JPEG");
    }
    private String swipe(String id, String path) {
        return core.runTool("tap_xy", "{\"observation\":\"" + id + "\",\"x\":130,\"y\":230,"
                + "\"action\":\"swipe\",\"x2\":360,\"y2\":330,\"duration_ms\":640,"
                + "\"target\":\"画布\",\"vision_host\":\"model.example\",\"path\":" + path + "}");
    }
    private void followContent(boolean allow) {
        begin();
        pkg="test.host";token=671289453L;
        String request=allow?PHOTO.replace("{","{\"allow_follow\":true,\"after_tap\":true,"):PHOTO;
        String first=core.runTool("screen",request);
        checkFrame(first);
        check(first.contains("\"followAllowed\":true")==allow,"follow consent");
        String action="{\"observation\":\"ID\",\"action\":\"follow\",\"x\":140,\"y\":352,"
                +"\"colour\":\"auto\",\"target\":\"可见标记\",\"vision_host\":\"model.example\"}";
        check(!core.runTool("tap_xy",action.replace("ID",latest.id)).contains("\"ok\":true"),
                "auto before approved contact");
        String next=contentTap(latest.id,recipient,"启动");
        checkFrame(next);
        check(next.contains("\"afterTap\":true")==allow,"scope post-tap");
        String current=action.replace("ID",latest.id);
        check(!core.runTool("tap_xy",current.replace("auto","arbitrary")).contains("\"ok\":true"),
                "unknown hue");
        String response=core.runTool("tap_xy",current);
        check(response.contains("\"ok\":true")==allow && taps==(allow?2:1),"scope follow");
        if (allow) {
            checkFrame(response);
            check("auto".equals(lastAction.followColour) && lastAction.x2==lastAction.x && lastAction.path==null,
                    "wrong follow action");
            check(!response.contains("\"afterTap\":true"),"reused post-tap permission");
            check(!core.runTool("tap_xy",current).contains("\"ok\":true") && taps==2,"follow replay");
        }
        check(approvals==1,"unexpected prompt");
    }

    private void localFollow(boolean late) {
        begin();pkg="test.host";token=853721L;
        String request=PHOTO.replace("{","{\"allow_follow\":true,\"after_tap\":true,\"local_follow_only\":true,");
        checkFrame(core.runTool("screen",request));
        int before=pictures;
        String held=core.runTool("tap_xy","{\"observation\":\""+latest.id+"\",\"x\":130,\"y\":230,"
                +"\"target\":\"启动\",\"vision_host\":\""+recipient+"\",\"local_follow_only\":true}");
        check(held.contains("\"localFollowOnly\":true") && !held.contains("\"imageApproved\":true") &&
                !held.contains("visualCells") && held.contains("\"image\":null") && pictures==before,
                "local-only post-tap feedback should not serialize or encode a picture");
        String action="{\"observation\":\""+latest.id+"\",\"action\":\"follow\",\"x\":201,\"y\":448,"
                +"\"colour\":\"auto\",\"_ld_move\":42,\"target\":\"可见标记\",\"vision_host\":\"model.example\"}";
        check(!core.runTool("tap_xy",action.replace(":201,",":240,")).contains("\"ok\":true") && taps==1,"noncenter");
        if(late) now+=351;
        String result=core.runTool("tap_xy",action);
        check(late?!result.contains("\"ok\":true") && taps==1:result.contains("\"ok\":true") && taps==2,"350ms local limit");
        check(!core.runTool("tap_xy",action).contains("\"ok\":true"),"replay local feedback");
    }

    private void localTransition() {
        begin();pkg="test.host";token=853721L;
        checkFrame(core.runTool("screen",PHOTO.replace("{","{\"allow_follow\":true,\"after_tap\":true,")));
        int before=pictures;
        String first=core.runTool("tap_xy","{\"observation\":\""+latest.id+"\",\"x\":130,\"y\":230,"
                +"\"target\":\"启动\",\"vision_host\":\""+recipient+"\",\"local_follow_only\":true}");
        check(first.contains("\"localFollowOnly\":true"),"local follow did not arm");
        moved=true;
        String action="{\"observation\":\"ID\",\"action\":\"follow\",\"x\":201,\"y\":448,"
                +"\"colour\":\"auto\",\"target\":\"可见标记\",\"vision_host\":\"model.example\"}";
        String old=latest.id;
        String refresh=core.runTool("tap_xy",action.replace("ID",old));
        check(refresh.contains("\"localFollowOnly\":true") && refresh.contains("\"afterTap\":true") &&
                refresh.contains("\"image\":null") && !old.equals(latest.id) && pictures==before && taps==1,
                "pre-touch transition requires a new local observation only: "+refresh);
        String twice=core.runTool("tap_xy",action.replace("ID",latest.id));
        check(!twice.contains("\"localFollowOnly\":true") && !twice.contains("\"afterTap\":true")
                && taps==1 && approvals==1,"second transition cannot rearm local control");
    }

    private void partialFollow(boolean downOnly) {
        onlyDown=downOnly;
        begin();
        pkg="test.host";token=671289453L;
        checkFrame(core.runTool("screen",PHOTO.replace("{","{\"allow_follow\":true,")));
        interruptedDrag=true;
        String args="{\"observation\":\""+latest.id+"\",\"action\":\"follow\",\"x\":120,\"y\":370,"
                +"\"colour\":\"green\",\"target\":\"标记\",\"vision_host\":\"model.example\"}";
        args=args.replace("{","{\"_ld_move\":44,");
        java.util.Map<String,Object> out=PhoneJson.parseObject(core.runTool("tap_xy",args));
        java.util.Map<String,Object> details=PhoneJson.parseObject(String.valueOf(out.get("dataJson")));
        check(!Boolean.TRUE.equals(out.get("ok")) && Boolean.TRUE.equals(details.get("dispatched")) &&
              Boolean.TRUE.equals(details.get("partial")) && Boolean.TRUE.equals(details.get("contactAttempted")) &&
              (downOnly?"0":"4").equals(String.valueOf(details.get("controlMoves"))),
              "lost interrupted move evidence");
        core.pauseTask(true);core.pauseTask(false);
        String receipt=core.taskState();
        check(receipt.contains("\"ticket\":44") && receipt.contains("\"controlMoves\":"+(downOnly?"0":"4")),
                "interrupted task state dropped live counts");
        core.stopTask("user");
        check(core.taskState().contains("\"ticket\":44"),"state may stop before the callback");
        check(!core.runTool("tap_xy",args).contains("\"ok\":true") && taps==1,"replayed interrupted gesture");
    }

    private void refreshContent() {
        begin();
        pkg = "test.host";
        token = 671289453L;
        check(photo(), "initial content frame");
        String id=latest.id;
        String request="{\"image\":true,\"vision_host\":\"model.example\",\"continue_observation\":\""+id+"\"}";
        checkFrame(core.runTool("screen", request));
        check(approvals==1 && pictures==2, "refresh approval");
        check(!core.runTool("screen",request).contains("\"ok\":true"), "refresh replay");
        request=request.replace(id,latest.id);
        check(!core.runTool("screen",request.replace("model.example","other.example")).contains("\"ok\":true"), "changed host");
        token++;
        check(!core.runTool("screen",request).contains("\"ok\":true") && approvals==1, "refresh followed changed window");
    }
    private void paths() {
        begin();
        String point = "{\"x\":155,\"y\":267}";
        String path = "[" + String.join(",",Collections.nCopies(8,point)) + "]";
        pkg = "test.host";
        token = 671289453L;
        check(photo(), "content screenshot");
        String id = latest.id;
        for (String bad : new String[]{"null","[]","0","{}","[null]","[0,1]","[{\"x\":1}]",
                "[{\"x\":0,\"y\":-1}]","[{\"x\":0.5,\"y\":1}]","[{\"x\":\"1\",\"y\":2}]",
                "[{\"x\":4294967296,\"y\":1}]","[{\"x\":1,\"y\":2,\"action\":\"tap\"}]",
                "[" + String.join(",",Collections.nCopies(9,point)) + "]"})
            check(!swipe(id,bad).contains("\"ok\":true") && taps == 0,"malformed path executed: "+bad);
        check(!core.runTool("tap_xy", "{\"observation\":\""+id+"\",\"x\":130,\"y\":230,"
                + "\"target\":\"画布\",\"vision_host\":\"model.example\",\"path\":"+path+"}")
                .contains("\"ok\":true") && taps == 0, "tap with a path");
        checkFrame(swipe(id,path));
        check(taps == 1 && approvals == 1 && lastAction.durationMs == 640 && lastAction.x2 == 360
                && lastAction.path.length == 16 && lastAction.path[0] == 155 && lastAction.path[15] == 267,
                "path points, duration, consent or dispatch count changed");
        check(!swipe(id,path).contains("\"ok\":true") && taps == 1, "replayed path");
        now += 240_001L;
        check(!lastAction.live.allowed(), "expired grant still live during swipe");
    }
    private void appFrames() {
        begin();
        String live="{\"image\":true,\"vision_host\":\"model.example\",\"live\":true}";
        String path="[{\"x\":211,\"y\":411},{\"x\":280,\"y\":288}]";
        check(photo(), "external screenshot");
        String once=swipe(latest.id,path);
        check(once.contains("\"ok\":true") && !once.contains("\"appVision\":true")
                && taps==1 && approvals==2 && lastAction.path.length==4,"ordinary path and single approval");
        choice="full";
        check(!core.runTool("screen",live).contains("\"appVision\":true") && pictures==1, "Full waived live approval");
        choice="once";
        String first=core.runTool("screen",live);
        check(first.contains("\"appVision\":true") && first.contains("\"remainingFrames\":11") && !first.contains("visionWindow")
                && !first.contains("visualCells") && latest.image==null, "missing or leaked app frame");
        int before=approvals;
        String id=latest.id;
        String response=swipe(id,path);
        check(response.contains("\"appVision\":true") && approvals==before+1 && taps==2
                && lastAction.appVision && latest.image==null,"app gesture or automatic feedback");
        check(!swipe(id,path).contains("\"ok\":true") && taps==2,"replayed path");
        check(!contentTap(latest.id,"new.example","画布").contains("\"ok\":true") && taps==2,"changed host");
        check(core.runTool("screen",live).contains("\"appVision\":true"), "grant to end");
        String old=latest.id;
        check(core.runTool("screen","{\"end_live\":true}").contains("\"ok\":true"),"return to ordinary task");
        check(!swipe(old,path).contains("\"ok\":true") && taps==2,"touch after close");
        check(!core.runTool("screen","{\"end_live\":true}").contains("\"ok\":true"),"stale close");
        for(int mode=0;mode<8;mode++) {
            check(core.runTool("screen",live).contains("\"appVision\":true"), "acquire app grant "+mode);
            String req="{\"image\":true,\"vision_host\":\"model.example\",\"continue_observation\":\""+latest.id+"\"}";
            int count=pictures, prompts=approvals;
            switch(mode) {
                case 0: top++;break;
                case 1: generation++;break;
                case 2: pkg="another.test";break;
                case 3: keyboard=true;break;
                case 4: secure=true;break;
                case 5: switched=true;break;
                case 6: req=req.replace("model.example","other.example");break;
                default: now+=90001L;
            }
            String after=core.runTool("screen",req);
            check(!after.contains("/9j/") && !after.contains("\"appVision\":true")
                    && approvals==prompts && taps==2,"continued scoped image on invalid window "+mode);
            if(mode!=4 && mode!=5) check(pictures==count,"captured after revocation "+mode);
            pkg="example.app";keyboard=secure=switched=false;
        }
        check(core.runTool("screen",live).contains("\"appVision\":true"),"last grant");
        int count=pictures, prompts=approvals;
        for(int i=1;i<=12;i++){
            String req="{\"image\":true,\"vision_host\":\"model.example\",\"continue_observation\":\""+latest.id+"\"}";
            String frame=core.runTool("screen",req);
            check(frame.contains("\"appVision\":true")== (i<12),"app frame cap "+i);
            if (i<12) check(frame.contains("\"remainingFrames\":"+(11-i)),"app frame count "+i);
        }
        check(pictures==count+11 && approvals==prompts && taps==2, "unexpected image or gesture");
        check(!core.traceJson().contains("/9j/AQID") && !core.taskState().contains("/9j/AQID"), "external JPEG leak");
        System.out.println("PASS app-scoped live feedback, single-shot paths, reapproval, window switches and limits.");
    }
    private void registeredContent() {
        begin();
        pkg = "test.host";
        check(!photo() && pictures == 0 && approvals == 0, "unregistered app UI");
        token = 671289453L;
        pkg = "example.app";
        check(!photo() && pictures == 0 && approvals == 0, "external window with content token");
        pkg = "test.host";
        choice = "full";
        check(!photo() && pictures == 0 && approvals == 1, "Full substituted for content consent");
        choice = "once";
        changedDuringCapture = true;
        check(!photo() && latest.image == null && !tap(latest.id), "window changed during approval");
        changedDuringCapture = false;
        int before = approvals;
        checkFrame(core.runTool("screen", PHOTO));
        check(approvals == before + 1, "changed window kept approval");
        String id = latest.id;
        checkFrame(contentTap(id, "model.example", "图标"));
        check(!id.equals(latest.id) && taps == 1 && approvals == before + 1, "expected one tap and fresh feedback");
        check(!contentTap(id, "model.example", "图标").contains("\"ok\":true") && taps == 1, "old frame reused");
        checkFrame(core.runTool("screen", PHOTO));
        id = latest.id;
        check(!contentTap(id, "other.example", "图标").contains("\"ok\":true") && taps == 1, "recipient changed");
        check(!contentTap(id, "model.example", "图标").contains("\"ok\":true") && taps == 1, "reused rejected frame");
        checkFrame(core.runTool("screen", PHOTO));
        check(!contentTap(latest.id, "model.example", "支付").contains("\"ok\":true") && taps == 1, "sensitive action");
        check(approvals == before + 1, "unnecessary prompt for same recipient and window");
        checkFrame(core.runTool("screen", PHOTO));
        changedDuringCapture = true;
        String failed = contentTap(latest.id, "model.example", "图标");
        check(failed.contains("不要重试") && !failed.contains("/9j/AQID") && latest.image == null && taps == 2,
                "dispatched gesture without valid feedback");
        changedDuringCapture = false;
        checkFrame(core.runTool("screen", PHOTO));
        check(approvals == before + 2, "missing renewed approval after feedback loss");
        ++token;
        checkFrame(core.runTool("screen", PHOTO));
        check(approvals == before + 3, "new window reused prior grant");
        check(core.tasks().changeApproval("cVision",core.tasks().taskId(),"ask"), "revoke Full");
        check(!contentTap(latest.id, "model.example", "图标").contains("\"ok\":true") && taps == 2, "revoked approval");
        choice = "cancel";
        check(!photo() && approvals == before + 4, "revocation did not reprompt");
    }
    private void limits() {
        begin();
        pkg = "test.host";
        token = 671289453L;
        checkFrame(core.runTool("screen", PHOTO));
        checkFrame(contentTap(latest.id, "model.example", "图标"));
        for (int i = 2; i < 32; i++) check(photo(), "frame limit reached too early");
        check(latest.remainingFrames==0, "final content frame");
        check(approvals == 1 && pictures == 32, "unexpected consent count");
        choice = "cancel";
        check(!photo() && pictures == 32 && approvals == 2, "frame limit ignored");
        choice = "once";
        check(photo(), "new frame grant");
        now += 120_000L;
        check(photo() && approvals == 3, "grant expired early");
        now += 120_000L;
        choice = "cancel";
        check(!photo() && approvals == 4 && pictures == 34, "time limit ignored");
    }
    private void endObservation() {
        begin();
        check(photo(),"single frame");
        String id=latest.id;
        int n=reads;
        String close="{\"end_observation\":\""+id+"\"}";
        check(!core.runTool("screen","{\"end_observation\":\"s000\"}").contains("\"ok\":true"),
                "wrong observation accepted");
        String reply=core.runTool("screen",close);
        check(reply.contains("\"ok\":true") && !reply.contains("/9j/") && !tap(id)
                && !core.runTool("screen",close).contains("\"ok\":true"),"single use and release");
        check(reads==n && taps==0 && approvals==1 && pictures==1,"release triggered a read, request or touch");
        System.out.println("PASS single picture handback, no reread, no replay");
    }
    private void temporarySwitch() {
        begin();
        returnDuringShot=true;
        String result=core.runTool("screen",PHOTO);
        check(returnedShot && !result.contains("/9j/") && !result.contains("\"imageApproved\":true")
                && pictures==0 && approvals==1 && taps==0, "unscoped one-shot read");
        check(!tap(latest.id) && taps==0, "a failed read still allowed a touch");
        System.out.println("PASS transient active-window switch during single observation, no image and no input");
    }

    private void externalMotion() {
        begin();
        String live="{\"image\":true,\"vision_host\":\"model.example\",\"live\":true}";
        String path="[{\"x\":188,\"y\":398}]";
        check(core.runTool("screen",live).contains("\"appVision\":true"), "initial app observation");
        String original=latest.id;
        moved=true;
        String result=swipe(original,path);
        check(result.contains("\"appVision\":true") && result.contains("未派发手势")
                && result.contains("dispatched\\\":false") && !latest.id.equals(original)
                && taps==0 && pictures==2 && approvals==2,"failed to return a fresh picture after movement");
        String corrected=latest.id;
        check(!swipe(original,path).contains("\"ok\":true") && taps==0 && approvals==2,"old image triggered touch");
        moved=false;
        result=swipe(corrected,"[{\"x\":290,\"y\":407}]");
        check(result.contains("\"appVision\":true") && taps==1 && pictures==3 && approvals==3,
                "corrected path requires a new confirmation");
        System.out.println("PASS stale external targets, zero old touches, re-observation and re-confirmation");
    }
    private void reobserveOnly() {
        begin();
        pkg = "test.host";
        token = 671289453L;
        check(photo(), "missing initial observation");
        moved = true;
        for(int n=0;n<3;n++){
            String id = latest.id;
            String r = contentTap(id,"model.example","图标");
            checkFrame(r);
            check(r.contains("旧手势未执行") && !latest.id.equals(id) && taps == 0, "replayed stale action");
        }
        check(!contentTap(latest.id,"model.example","图标").contains("imageApproved") && taps == 0, "refresh budget");
    }
    private void waitForContent() {
        begin();
        waiting = true;
        String result = core.runTool("screen", "{\"image\":true,\"wait_content\":true,\"vision_host\":\"model.example\"}");
        checkFrame(result);
        check(!result.contains("INTERIM_SCREEN_ONLY") && pictures == 1 && approvals == 1, "interim screen exposed");
        choice = "cancel";
        recipient = "other.example";
        String other = core.runTool("screen", PHOTO.replace("model.example", recipient));
        check(!other.contains("/9j/AQID") && pictures == 1 && approvals == 2, "changed recipient reused consent");
    }
    private static void masks() {
        Capture c = new Capture();
        c.packageName = "example.app";
        c.screen = new Box(0,0,1000,2000);
        UiWindow app = new UiWindow();
        app.bounds = new Box(0,100,1000,1930);
        app.id = 7;
        app.packageName = c.packageName;
        app.root = new UiNode();
        app.root.text = "示例";
        app.root.bounds = app.bounds;
        UiNode field = new UiNode();
        field.editable = true;
        field.bounds = new Box(50,300,800,450);
        app.root.children.add(field);
        UiNode mail = new UiNode();
        mail.text = "example@example.invalid";
        mail.bounds = new Box(200,510,800,600);
        app.root.children.add(mail);
        c.windows.add(app);
        Box overlay = new Box(100,700,800,800);
        VisionWindow v = VisionWindow.from(c, Collections.singletonList(overlay), true);
        for (int y : new int[]{90, 350, 550, 730, 1960})
            check(UiTree.crossesSecretField(v.masks,400,y,400,y), "unmasked area");
        check(!UiTree.crossesSecretField(v.masks,400,1200,400,1200), "safe target blocked");
        check(!v.sameCapture(VisionWindow.from(c,Collections.emptyList(),true)), "overlay changed");
        app.root.text = "新页面";
        check(!v.samePage(VisionWindow.from(c,Collections.singletonList(overlay),true)), "page changed");
        check(VisionWindow.from(c,Collections.emptyList(),false) == null, "incomplete tree");
        check(VisionWindow.from(c,Collections.emptyList(),true,71) == null, "external content token");
        c.ownAppInFront = true;
        check(VisionWindow.from(c,Collections.emptyList(),true) == null, "unregistered internal view");
        VisionWindow content = VisionWindow.from(c,Collections.emptyList(),true,71);
        check(content != null && !content.samePage(VisionWindow.from(c,Collections.emptyList(),true,72)), "generation changed");
        app.root.text = "新画面";
        check(content.sameCapture(VisionWindow.from(c,Collections.emptyList(),true,71)), "animation rejected");
        app.root.clickable = true;
        check(!content.samePage(VisionWindow.from(c,Collections.emptyList(),true,71)), "new action target ignored");
        c.ownAppInFront = false;
        c.windows.add(app);
        check(VisionWindow.from(c,Collections.emptyList(),true) == null, "second window");
    }
    public static void main(String[] args) {
        try {
            masks();
            new PhoneVisionTest().exercise();
            new PhoneVisionTest().registeredContent();
            new PhoneVisionTest().refreshContent();
            new PhoneVisionTest().followContent(false);
            new PhoneVisionTest().followContent(true);
            new PhoneVisionTest().localFollow(false);
            new PhoneVisionTest().localFollow(true);
            new PhoneVisionTest().localTransition();
            new PhoneVisionTest().partialFollow(false);
            new PhoneVisionTest().partialFollow(true);
            new PhoneVisionTest().appFrames();
            new PhoneVisionTest().paths();
            System.out.println("PASS single-use content paths, invalid coordinates, approval and expiry.");
            new PhoneVisionTest().limits();
            new PhoneVisionTest().waitForContent();
            new PhoneVisionTest().reobserveOnly();
            new PhoneVisionTest().externalMotion();
            new PhoneVisionTest().temporarySwitch();
            new PhoneVisionTest().endObservation();
            System.out.println("PASS single-use native screenshot and tap approvals, protected screens, masking and replay.");
            System.out.println("PASS registered content consent, window binding, feedback, recipient, expiry and frame limits.");
        } finally {
            PhoneRegistry.gate = null;
            PhoneRegistry.driver = null;
            PhoneRegistry.overlayReady = false;
        }
    }
}
