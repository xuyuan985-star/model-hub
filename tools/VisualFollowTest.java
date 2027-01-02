package app.modelhub.phone.a11y;

import java.util.Arrays;
public final class VisualFollowTest {
    private static final int N=VisualFollow.N;
    private static void check(boolean ok,String why) { if (!ok) throw new AssertionError(why); }
    private static void paint(int[] data,int ux,int uy,int rgb) {
        int x=ux*N/96,y=uy*N/96;
        for (int k=y-4;k<=y+4;k++)
            for (int i=x-4;i<=x+4;i++) data[k*N+i]=rgb;
    }
    private static VisualFollow tracker(String colour) {
        return new VisualFollow(1080,1920,540,960,VisualFollow.hue(colour));
    }
    private static void siblingChecks() throws Exception {
        java.util.concurrent.atomic.AtomicInteger parents=new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicInteger released=new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.CountDownLatch entered=new java.util.concurrent.CountDownLatch(2);
        java.util.concurrent.CountDownLatch ready=new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch disposed=new java.util.concurrent.CountDownLatch(2);
        java.util.function.Supplier<Integer> read=()->{
            entered.countDown();
            try {ready.await(3,java.util.concurrent.TimeUnit.SECONDS);}
            catch (InterruptedException interrupted) {Thread.currentThread().interrupt();}
            return 7;
        };
        java.util.function.Consumer<Integer> recycle=i->{released.addAndGet(i);disposed.countDown();};
        try (SiblingRead<Integer> one=SiblingRead.start(read,parents::incrementAndGet,recycle);
             SiblingRead<Integer> two=SiblingRead.start(read,parents::incrementAndGet,recycle)) {
            check(one!=null && two!=null && entered.await(2,java.util.concurrent.TimeUnit.SECONDS),"parallel window reads");
            check(SiblingRead.start(()->9,parents::incrementAndGet,recycle)==null,"no backlog on saturation");
            check(one.take(3)==null && two.take(0)==null,"timeout never supplies stale node");
        } finally {ready.countDown();}
        check(disposed.await(2,java.util.concurrent.TimeUnit.SECONDS) && released.get()==14 && parents.get()==3,
                "late child and parent copies disposed exactly once");
        SiblingRead<Integer> fetch=null;
        for (int k=0;k<10 && fetch==null;k++) {
            Thread.sleep(5);
            fetch=SiblingRead.start(()->42,parents::incrementAndGet,recycle);
        }
        check(fetch!=null && fetch.take(500)==42 && fetch.take(50)==null,"in-order single consumer");
        fetch.close();
        check(released.get()==14,"ownership transferred, not recycled twice");
    }
    private static void pageChecks() throws Exception {
        java.util.concurrent.atomic.AtomicLong now=new java.util.concurrent.atomic.AtomicLong(1);
        check(FollowGesture.Checks.nextDelay(0,false)==85 && FollowGesture.Checks.nextDelay(45,false)==40 &&
                FollowGesture.Checks.nextDelay(110,true)==2,"read time counts against the verification interval");
        check(FollowGesture.Checks.nextDelay(40,true)==28 && FollowGesture.releaseBudget(5,10)==80 &&
                FollowGesture.releaseBudget(52,16)==98 && FollowGesture.releaseBudget(307,13)==125,
                "reserve for a clean release without authorizing extra time");
        FollowGesture.Checks page=new FollowGesture.Checks(()->true,now::get,-1);
        check(!page.fresh(),"no first proof");
        check(page.verify() && page.fresh(),"only an actual first read authorizes");
        for (boolean up:new boolean[]{false,true}) {
            now.set(201);
            FollowGesture.Checks dispatch=new FollowGesture.Checks(()->true,now::get,1);
            java.util.concurrent.CompletableFuture<Boolean> ack=new java.util.concurrent.CompletableFuture<>();
            check(dispatch.dispatchProblem(()->true,up,200,ack)==null,"in time");
            String refusal=dispatch.dispatchProblem(()->{now.addAndGet(40);return true;},up,200,ack);
            check("proof".equals(refusal),"expiry during main-thread validation must block MOVE and UP");
            dispatch.close();
        }
        now.set(220);
        FollowGesture.Checks prior=new FollowGesture.Checks(()->true,now::get,1);
        check(prior.remaining()==11,"construction cannot extend prior proof");
        prior.close();
        now.set(231);
        check(!page.fresh(),"expired screen does not authorize motion");
        check(page.verify() && page.fresh(),"renew only from successful read");
        page.close();
        check(!page.verify() && !page.fresh(),"closed owner");
        FollowGesture.Checks late=new FollowGesture.Checks(()->{now.addAndGet(260);return true;},now::get,-1);
        check(!late.verify() && late.slowest()==260 && !late.fresh(),"slow reply cannot make an old screen current");
        late.close();
        java.util.concurrent.atomic.AtomicBoolean slow=new java.util.concurrent.atomic.AtomicBoolean(true);
        FollowGesture.Checks retry=new FollowGesture.Checks(()->!slow.get(),now::get,now.get(),slow::get);
        check(!retry.verify() && !retry.fresh() && !retry.revoked(),"drop slow proof before touch");
        slow.set(false);
        check(retry.verify() && retry.begin(1),"fresh independent observation");
        slow.set(true);
        check(!retry.verify() && retry.revoked() && !retry.fresh(),"never retry verification during touch");
        retry.close();
        now.set(100);
        FollowGesture.Checks gap=new FollowGesture.Checks(()->{now.set(243);return true;},now::get,1);
        check(gap.begin(0),"prior still fresh");
        check(!gap.verify() && gap.revoked() && !gap.fresh(),"no renewal after 12ms gap during contact");
        gap.close();
        now.set(100);
        FollowGesture.Checks clean=new FollowGesture.Checks(()->{now.set(243);return true;},now::get,1);
        check(clean.verify() && clean.fresh() && !clean.begin(0) && clean.begin(1),"no stale velocity across gap");
        app.modelhub.PhoneContracts.GestureStats audit=new app.modelhub.PhoneContracts.GestureStats();
        clean.freeze(audit);
        check(audit.controlGaps==1 && audit.controlDroppedChecks==0,"separate new good proof from deadline drop");
        now.set(10);
        FollowGesture.Checks tight=new FollowGesture.Checks(()->{now.addAndGet(110);return true;},now::get,10);
        check(tight.verify() && tight.begin(0),"first slow but usable proof");
        now.addAndGet(FollowGesture.Checks.nextDelay(110,true));
        check(tight.verify() && tight.fresh(),"two 110ms checks with continuous authorization");
        tight.close();
        FollowGesture.Checks denied=new FollowGesture.Checks(()->false,now::get,-1);
        check(!denied.verify() && denied.revoked() && !denied.fresh(),"failed observation revokes");
        denied.close();
        java.util.concurrent.CountDownLatch entered=new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch blocked=new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch returned=new java.util.concurrent.CountDownLatch(1);
        FollowGesture.Checks pending=new FollowGesture.Checks(()->{
            entered.countDown();
            try { blocked.await(2,java.util.concurrent.TimeUnit.SECONDS); }
            catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            finally {returned.countDown();}
            return true;
        },now::get,-1);
        pending.start();
        try {
            check(entered.await(2,java.util.concurrent.TimeUnit.SECONDS),"async check started");
            check(!pending.fresh(),"waiting is not a successful proof");
            now.addAndGet(231);
            check(!pending.fresh(),"missing verification freezes input");
            pending.freeze(audit);
            check(audit.controlPendingMs==231 && audit.controlMaxCheck==0 && audit.controlChecks==0,
                    "report unfinished read separately from completed observations");
        } finally { pending.close();blocked.countDown(); }
        check(returned.await(2,java.util.concurrent.TimeUnit.SECONDS) && !pending.fresh(),"late response after stop");
        System.out.println("PASS window expiry, background verification, stop and no revival");
    }
    public static void main(String[] args) throws Exception {
        siblingChecks();
        pageChecks();
        check(VisualFollow.hue("custom")==-1,"unknown colour");
        int[] frame=new int[N*N];
        int[] palette={0xff0000,0xff7f00,0xffff00,0x7fff00,0x00ff00,0x00ff7f,
                0x00ffff,0x007fff,0x0000ff,0x7f00ff,0xff00ff,0xff007f};
        String[] names={"red","orange","yellow","lime","green","mint","cyan","azure","blue","violet","magenta","pink"};
        for (int i=0;i<palette.length;i++) {
            VisualFollow f=tracker(names[i]);
            Arrays.fill(frame,0x777777);
            paint(frame,61,40,palette[i]);
            paint(frame,30,46,palette[(i+6)%12]);
            check(!f.sample(frame,100),"never move on first sighting");
            Arrays.fill(frame,0x777777);
            paint(frame,62,41,palette[i]);
            paint(frame,29,46,palette[(i+6)%12]);
            check(f.sample(frame,151) && f.dx>0 && f.dy<0,"follow distinct target "+names[i]);
            double x=f.dx,y=f.dy;
            check(!f.sample(frame,151) && x==f.dx && y==f.dy,"old frame");
            Arrays.fill(frame,0x999999);
            check(!f.sample(frame,202) && x==f.dx && y==f.dy,"no prediction after loss");
            paint(frame,19,45,palette[i]);
            check(!f.sample(frame,252),"no teleport");
        }
        VisualFollow f=tracker("blue");
        Arrays.fill(frame,0);
        paint(frame,34,47,0x0000ff);paint(frame,61,47,0x0000ff);
        check(!f.sample(frame,1) && !f.sample(frame,80),"equally likely candidates");
        Arrays.fill(frame,0x0000ff);
        check(!f.sample(frame,150),"no lock onto background");
        VisualFollow automatic=new VisualFollow(1080,1920,540,960,-1);
        Arrays.fill(frame,0);
        paint(frame,63,51,0xff0000);
        check(!automatic.sample(frame,1),"wait for first observation");
        Arrays.fill(frame,0); paint(frame,62,50,0xff0000);
        check(!automatic.sample(frame,55),"wait for auto confirmation");
        Arrays.fill(frame,0); paint(frame,61,49,0xff0000);
        check(automatic.sample(frame,110) && automatic.dx>0,"auto lock");
        Arrays.fill(frame,0);
        paint(frame,62,51,0x00ff00);
        check(!automatic.sample(frame,164),"do not switch colour");
        VisualFollow pending=tracker("red");
        Arrays.fill(frame,0);
        paint(frame,57,48,0xff0000);
        check(!pending.sample(frame,100) && pending.sample(frame,140) &&
                pending.dx>0 && pending.dx<0.02,"sub-threshold adjustment");
        check(!pending.sample(frame,500) && pending.dx==0 && !pending.locked,"discard pending on gap");
        check(pending.sample(frame,556) && pending.dx>0,"reacquire before first touch");
        pending.moved();
        check(!pending.sample(frame,1000) && !pending.sample(frame,1056),"no reacquisition during drag");
        VisualFollow gap=tracker("auto");
        check(!gap.sample(frame,100) && !gap.sample(frame,550) && !gap.sample(frame,600)
                && !gap.sample(frame,650),"static marker never locks without motion");
        Arrays.fill(frame,0); paint(frame,59,48,0xff0000);
        check(!gap.sample(frame,700),"stale votes cannot trigger auto lock");
        Arrays.fill(frame,0); paint(frame,61,48,0xff0000);
        check(gap.sample(frame,750),"new motion re-arms tracking");
        VisualFollow jump=tracker("auto"), pan=tracker("auto"), split=tracker("auto");
        for(int i=0;i<5;i++) {
            Arrays.fill(frame,0);paint(frame,i==0?58:62,49,0xffff00);
            frame[8+i]=0xff00ff;
            check(!jump.sample(frame,10+50*i),"one change cannot count twice");
            Arrays.fill(frame,0);
            paint(frame,48+i*2,48,0xff0000);
            paint(frame,32+i*2,42,0x00ff00);
            paint(frame,51+i*2,36,0x0000ff);
            check(!pan.sample(frame,10+50*i),"background scroll is not object motion");
            Arrays.fill(frame,0);
            if (i==0) paint(frame,55,48,0xff0000);
            else { paint(frame,49-i,48,0xff0000); paint(frame,61+i,48,0xff0000); }
            boolean matched=split.sample(frame,10+50*i);
            if(i<3)check(!matched,"two children cannot inherit one motion history");
        }
        for (int destination:new int[]{59,62,70}) {
            VisualFollow stable=tracker("auto");
            for (int i=0;i<3;i++) {
                Arrays.fill(frame,0);
                paint(frame,58+i*2,49,0xff0000);
                check(stable.sample(frame,10+i*50)==(i==2),"initial moving component");
            }
            stable.moved();
            double dx=stable.dx,dy=stable.dy;
            for (int i=0;i<3;i++) {
                Arrays.fill(frame,0);
                paint(frame,destination,49,0xff0000);
                frame[20+i]=0x00ff00;
                check(!stable.sample(frame,160+i*50) && dx==stable.dx && dy==stable.dy,
                        "identical stationary replacement cannot move a held pointer");
            }
        }
        VisualFollow turn=tracker("auto");
        int[] course={58,60,62,63,61,59};
        for (int i=0;i<course.length;i++) {
            Arrays.fill(frame,0);paint(frame,course[i],49,0xff0000);
            boolean ok=turn.sample(frame,10+i*50);
            check(ok==(i==2 || i==3 || i==5),"continue deceleration and reconfirm a real reversal "+i);
            if (ok) turn.moved();
        }
        VisualFollow moving=tracker("auto");
        for(int i=0;i<6;i++) {
            Arrays.fill(frame,0);
            paint(frame,41,48,0xff0000);
            paint(frame,58+2*i,49,0xff0000);
            frame[5+i]=0x0000ff;
            boolean ok=moving.sample(frame,10+i*50);
            if(i>=2) check(ok && moving.dx>0,"static foreground distractor");
        }
        Arrays.fill(frame,0);
        for (int k=N/2-14;k<=N/2+14;k++)
            for (int i=N*69/96-15;i<=N*69/96+15;i++) frame[k*N+i]=0xff0000;
        check(!moving.sample(frame,310),"reject abrupt size mismatch");
        double peak=0;
        for (int k=0;k<36;k++) {
            Arrays.fill(frame,0);
            paint(frame,k<12?59:Math.max(36,59-3*(k-12)),47,0x0000ff);
            f.sample(frame,200+k*50);
            peak=Math.max(peak,f.dx);
            check(Math.hypot(f.dx,f.dy)<0.416,"bounded displacement");
        }
        check(peak>0.20 && f.dx<peak-0.1,"direction follows new feedback");
        System.out.println("PASS local visual feedback across 12 hues, distractors, loss, rejection, reversal and displacement bound");
    }
}
