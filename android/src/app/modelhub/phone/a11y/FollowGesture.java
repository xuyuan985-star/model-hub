package app.modelhub.phone.a11y;

import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import app.modelhub.PhoneContracts.Action;
import app.modelhub.PhoneContracts.Box;
import app.modelhub.PhoneContracts.GestureStats;
import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static app.modelhub.phone.a11y.ContentTouch.Outcome;

/** One pointer, one foreground view, one permission, no queued actions. */
final class FollowGesture {
    // The observer never sends input. A late result cannot extend the life of an
    // old screen. A user gesture, task stop, mask or window change still revokes
    // the pointer independently on every dispatch.
    static final class Checks implements AutoCloseable {
        private final Action.Live samePage, deadlineMiss;
        private final java.util.function.LongSupplier clock;
        private final Thread worker;
        private volatile boolean closed, failed;
        private volatile long checked;
        private volatile long pendingAt=-1, maxTime;
        private volatile int completed, dropCount, gapCount, revision;
        private volatile long revisedAt=-1;
        // The IPC callback writes to a scratch measurement. Only a publication
        // before close can update the visible receipt. All timing components
        // below describe one and the same slowest completed verification.
        private GestureStats sample;
        private final GestureStats peak=new GestureStats();
        private String issue;
        private volatile boolean contact;
        private volatile boolean late;
        Checks(Action.Live samePage, java.util.function.LongSupplier clock, long proofStarted) {
            this(samePage,clock,proofStarted,()->false);
        }
        Checks(Action.Live samePage, java.util.function.LongSupplier clock, long proofStarted,Action.Live deadlineMiss) {
            this.samePage=samePage;
            this.deadlineMiss=deadlineMiss;
            this.clock=clock;
            // Constructor time is not proof. Count the original read itself.
            this.checked=proofStarted>=0 && proofStarted<=clock.getAsLong()?proofStarted:-1;
            this.worker=new Thread(this::observe,"lingda-gesture-guard");
            worker.setDaemon(true);
        }
        void start() { worker.start(); }
        private void observe() {
            try {
                while (!closed) {
                    long started=clock.getAsLong();
                    if (!verify() && revoked()) return;
                    // Space the starts of two reads. Sleeping a full interval
                    // after a slow read consumed the next proof before use.
                    Thread.sleep(nextDelay(clock.getAsLong()-started,contact));
                }
            } catch (InterruptedException stop) {
                if (!closed) failed=true;
                Thread.currentThread().interrupt();
            } catch (RuntimeException unavailable) { failed=true; }
        }
        static long nextDelay(long duration, boolean contact) {
            // Do not spend a fixed 16 ms asleep after a long window read.
            return Math.max(2L,(contact?68L:85L)-Math.max(0L,duration));
        }
        boolean verify() {
            if (closed || failed) return false;
            long started=clock.getAsLong();
            pendingAt=started;
            boolean ok=samePage.allowed();
            boolean retry=!ok && deadlineMiss.allowed();
            return publish(started,ok,retry);
        }
        // Only the short state transition is locked. No IPC while input is waiting.
        private synchronized boolean publish(long started,boolean ok,boolean retry) {
            long finished=clock.getAsLong(), took=finished-started;
            pendingAt=-1;
            if (closed || failed) return false;
            if (sample!=null) {
                issue=sample.controlCheckIssue;
                if (took>=maxTime) copyPhase(sample,peak);
            }
            maxTime=Math.max(maxTime,took);
            late=took<0 || took>=230;
            long age=finished-checked;
            boolean gap=checked>=0 && (age<0 || age>=230);
            if (ok && !late && gap) {
                gapCount++;
                revision++;
                revisedAt=finished;
            }
            if (contact && gap) {
                // A watchdog tick might miss a short gap between two reads.
                // Never publish a new proof over an expired DOWN.
                failed=late=true;
                checked=-1;
                return false;
            }
            if (!ok || late) {
                checked=-1;
                if (retry || late) {
                    dropCount++;
                    revision++;
                    revisedAt=finished;
                }
                if (contact || !retry || dropCount>3) failed=true;
                return false;
            }
            if (checked<0) revisedAt=finished;
            completed++;
            checked=started;
            return true;
        }
        synchronized boolean begin(int revision) {
            if (!fresh() || this.revision!=revision) return false;
            contact=true;
            return true;
        }
        boolean revoked() { return failed || closed; }
        long remaining() {
            long stamp=checked, age=clock.getAsLong()-stamp;
            return stamp<0 || age<0 ? 0 : Math.max(0,230-age);
        }
        long slowest() {
            long start=pendingAt;
            return start<0 ? maxTime : Math.max(maxTime,clock.getAsLong()-start);
        }
        boolean fresh() { return !revoked() && remaining()>0; }
        String dispatchProblem(Action.Live live,boolean release,long at,CompletableFuture<Boolean> reply) {
            // A blocking check can consume the rest of the proof. Read its
            // age *after* any platform queries, on the dispatching thread.
            if (!live.allowed()) return "task";
            if (reply.isDone()) return "dispatch";
            long age=clock.getAsLong()-at;
            if (!fresh()) return "proof";
            if (!release && (age<0 || age>165)) return "lateFrame";
            return null;
        }
        private static void copyPhase(GestureStats in,GestureStats out) {
            out.controlWindowsMs=in.controlWindowsMs;
            out.controlRootMs=in.controlRootMs;
            out.controlTokenMs=in.controlTokenMs;
            out.controlTreeMs=in.controlTreeMs;
            out.controlMaskMs=in.controlMaskMs;
            out.controlNodes=in.controlNodes;
            out.controlSiblingReads=in.controlSiblingReads;
            out.controlChildMs=in.controlChildMs;
        }
        synchronized void freeze(GestureStats out) {
            close();
            out.controlChecks=completed;
            out.controlDroppedChecks=dropCount;
            out.controlGaps=gapCount;
            out.controlMaxCheck=maxTime;
            long pending=pendingAt;
            if (pending>=0) out.controlPendingMs=Math.max(0,clock.getAsLong()-pending);
            out.controlCheckIssue=issue;
            copyPhase(peak,out);
        }
        @Override public synchronized void close() { closed=true;worker.interrupt(); }
    }

    private final VisionWindow v,current;
    private final Checks checks;
    private final Action.Feedback feedback;
    private final Action action;
    private final Action.Live active;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final int x,y;
    private final double unit;

    // Main thread only. The watchdog also releases a pointer if the sampling
    // worker blocks or loses the window with a contact still down.
    private View receiver;
    private long down;
    private boolean downAccepted;
    private int lastX,lastY;
    private volatile boolean ended,timedOut;
    private int revision;
    private final Runnable timeout = () -> { timedOut=true;cancel(); };
    // Do not wait for a blocked PixelCopy or an accessibility reply when the
    // owner stops, the user takes over, or the page proof expires.
    private final Runnable monitor = new Runnable() {
        public void run() {
            if (ended || receiver==null) return;
            try {
                if (checks.fresh() && active.allowed() && ContentTouch.sameView(v)==receiver &&
                        main.postDelayed(this,40)) return;
            } catch (RuntimeException unavailable) { /* cancel below */ }
            cancel();
        }
    };

    private FollowGesture(VisionWindow v,VisionWindow current,Action a,Action.Live active,int x,int y,
                          Checks checks,Action.Feedback feedback) {
        this.checks=checks;
        this.feedback=feedback;
        this.v=v;this.current=current;this.action=a;this.active=active;this.x=x;this.y=y;
        lastX=x;lastY=y;
        unit=Math.min(v.contentBounds.width(),v.contentBounds.height());
    }

    private boolean send(int type,CompletableFuture<Boolean> reply,long frameAt) {
        MotionEvent event=MotionEvent.obtain(down,SystemClock.uptimeMillis(),type,
                lastX-v.contentBounds.left,lastY-v.contentBounds.top,0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            if (type!=MotionEvent.ACTION_CANCEL) {
                String problem=checks.dispatchProblem(active,type==MotionEvent.ACTION_UP,frameAt,reply);
                if (ended || problem!=null) {
                    if (action.stats.controlInterruption==null) action.stats.controlInterruption=problem;
                    return false;
                }
                if (type==MotionEvent.ACTION_DOWN) action.stats.contactAttempted=true;
            }
            boolean sent=receiver.dispatchTouchEvent(event);
            if (!sent && type!=MotionEvent.ACTION_CANCEL) action.stats.controlInterruption="rejected";
            if (type==MotionEvent.ACTION_DOWN) downAccepted=sent;
            if (type==MotionEvent.ACTION_UP) action.stats.upAccepted=sent;
            if (downAccepted && (type==MotionEvent.ACTION_UP || type==MotionEvent.ACTION_CANCEL))
                action.stats.contactMs=Math.max(0,event.getEventTime()-down);
            return sent;
        }
        finally { event.recycle(); }
    }

    private void cancel() {
        if (ended) return;
        ended=true;
        main.removeCallbacks(timeout);
        main.removeCallbacks(monitor);
        try {
            if (action.stats.contactAttempted && receiver!=null && receiver.isAttachedToWindow()) send(MotionEvent.ACTION_CANCEL,null,0);
        } catch (RuntimeException detached) { /* No fallback to a different view. */ }
        finally { receiver=null; }
    }

    private boolean update(int tx,int ty,boolean up,long frameAt) throws InterruptedException {
        CompletableFuture<Boolean> reply=new CompletableFuture<>();
        if (!main.post(() -> {
            boolean ok=false;
            try {
                View view=ContentTouch.sameView(v);
                if (reply.isDone() || ended) return;
                if (!checks.fresh()) { action.stats.controlInterruption="proof";return; }
                if (view==null || receiver!=null && receiver!=view) { action.stats.controlInterruption="view";return; }
                if (!up && SystemClock.elapsedRealtime()-frameAt>165) { action.stats.controlInterruption="lateFrame";return; }
                if (!ContentTouch.permits(v,action,lastX,lastY,tx,ty) ||
                        current.obstruction(lastX,lastY,tx,ty)!=null ||
                        !current.window.contains(tx,ty) || !v.window.contains(tx,ty)) {
                    action.stats.controlInterruption="obstruction";
                    return;
                }
                if (up) {
                    if (receiver==null) return;
                    ok=send(MotionEvent.ACTION_UP,reply,frameAt);
                    if (!ok) return;
                    checks.close();
                    main.removeCallbacks(monitor);
                    ended=true;
                    receiver=null;
                } else {
                    if (receiver==null) {
                        if (!checks.begin(revision)) { action.stats.controlInterruption="proof";return; }
                        receiver=view;
                        down=SystemClock.uptimeMillis();
                        if (!send(MotionEvent.ACTION_DOWN,reply,frameAt)) return;
                        if (reply.isDone() || !checks.fresh()
                                || SystemClock.elapsedRealtime()-frameAt>165
                                || ContentTouch.sameView(v)!=receiver || !main.postDelayed(monitor,40)) return;
                    }
                    int oldX=lastX,oldY=lastY;
                    lastX=tx;lastY=ty;
                    ok=send(MotionEvent.ACTION_MOVE,reply,frameAt);
                    if (!ok) {lastX=oldX;lastY=oldY;}
                }
            } catch (RuntimeException unavailable) { ok=false; }
            finally {
                main.removeCallbacks(timeout);
                if (ok && !up) ok=main.postDelayed(timeout,270);
                if (!ok || !reply.complete(true)) {
                    cancel();
                    reply.complete(false);
                }
            }
        })) return false;
        try { return reply.get(200,TimeUnit.MILLISECONDS); }
        catch (java.util.concurrent.TimeoutException | java.util.concurrent.ExecutionException lost) {
            action.stats.controlInterruption="dispatch";return false;
        }
        finally { reply.cancel(false); }
    }

    static Outcome run(VisionWindow v,VisionWindow current,Action a,ContentTouch.Stroke point,
                       ContentWatch observer,Action.Live live,Action.Live samePage,Action.Feedback feedback,long proofStarted,GestureStats probe) {
        int hue=VisualFollow.hue(a.followColour);
        if ((hue<0 && !"auto".equals(a.followColour)) || v.contentToken<=0 || v.contentToken!=a.contentToken || !v.sameCapture(current)
                || point==null || a.path!=null || a.owner<=0 || !live.allowed()
                || Looper.myLooper()==Looper.getMainLooper()) return Outcome.INVALID;
        // A passive watcher may have stopped during an animation. The live
        // gesture owns its own fresh sensor, never the watcher's backlog.
        if (observer!=null) observer.close();
        Checks guard=new Checks(samePage,SystemClock::elapsedRealtime,proofStarted,
                () -> "deadline".equals(probe.controlCheckIssue) && live.allowed());
        guard.sample=probe;
        FollowGesture pointer=new FollowGesture(v,current,a,live,point.x(0),point.y(0),guard,feedback);
        long start=SystemClock.elapsedRealtime();
        try {
            guard.start();
            Outcome result=pointer.control(hue,start);
            synchronized(guard) {
                boolean revoked=guard.revoked(),fresh=guard.fresh();
                guard.freeze(a.stats);
                // A later observation cannot retroactively cancel a confirmed UP.
                if (result==Outcome.SENT && a.stats.upAccepted) return Outcome.SENT;
                if (pointer.timedOut) return Outcome.TIMEOUT;
                if (guard.late || "deadline".equals(a.stats.controlCheckIssue)
                        || "proof".equals(a.stats.controlInterruption)) return Outcome.CHECK_TIMEOUT;
                if (result==Outcome.STOPPED && !fresh)
                    return revoked?Outcome.LOST:Outcome.CHECK_TIMEOUT;
                return result;
            }
        }
        catch (InterruptedException interrupted) { Thread.currentThread().interrupt();return Outcome.STOPPED; }
        finally {
            if (!guard.closed) guard.freeze(a.stats);
            // The cancellation and the last time measurement belong to this
            // gesture, not to the following command. Never block the UI thread.
            if (!pointer.ended) {
                java.util.concurrent.CountDownLatch done=new java.util.concurrent.CountDownLatch(1);
                if (pointer.main.post(()->{try {pointer.cancel();} finally {done.countDown();}})) {
                    try { done.await(120,TimeUnit.MILLISECONDS); }
                    catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
                }
            }
        }
    }

    // Budget for one more sample, the decision and a clean release on the
    // original proof. Never use a pending window read as a renewal.
    static long releaseBudget(long sampleMs,long decisionMs) {
        return Math.max(80L,Math.min(125L,sampleMs+decisionMs+30L));
    }

    private Outcome control(int hue,long start) throws InterruptedException {
        Box b=v.contentBounds;
        GestureStats stats=action.stats;
        VisualFollow track=new VisualFollow(b.width(),b.height(),x-b.left,y-b.top,hue);
        int[] data=new int[VisualFollow.N*VisualFollow.N],previous=new int[data.length];
        long last=start,fresh=start,seen=start,firstMove=0,lastMove=0;
        int fx=x,fy=y;
        String reason="limit";
        try {
            while (SystemClock.elapsedRealtime()-start<6000) {
                // Leave time to release cleanly before the main-thread watchdog.
                if (lastMove!=0 && SystemClock.elapsedRealtime()-lastMove>=155) {
                    reason=stats.controlLast<=45?"aligned":"lost";
                    break;
                }
                if (ended || !active.allowed()) return Outcome.STOPPED;
                long wait=last+48-SystemClock.elapsedRealtime();
                if (wait>0) Thread.sleep(wait);
                if (ended || !active.allowed()) return Outcome.STOPPED;
                if (checks.revoked()) return Outcome.LOST;
                if (lastMove!=0) {
                    // Lock acquisition classifies all hues. While held, only one
                    // channel is tracked. Budget an observed single cycle, not
                    // unrelated peaks from the two different phases.
                    long reserve=releaseBudget(stats.controlHeldCycleMs,0);
                    stats.controlReserveMs=reserve;
                    if (checks.remaining()<reserve) {
                        // Keep enough time for UP on the existing proof. The
                        // observer never sends input or replays a missed frame.
                        long now=SystemClock.elapsedRealtime();
                        long until=Math.min(lastMove+142,now+Math.min(40,checks.remaining()-46));
                        while (!ended && checks.fresh() && checks.remaining()<reserve &&
                                SystemClock.elapsedRealtime()<until && active.allowed()) Thread.sleep(4);
                        if (ended || checks.revoked() || !active.allowed()) return Outcome.STOPPED;
                        if (checks.remaining()<reserve) {stats.controlReleaseMs=checks.remaining();reason="expiry";break;}
                    }
                } else if (checks.remaining()<40) {
                    if (SystemClock.elapsedRealtime()-start>3500) {reason="check";break;}
                    Thread.sleep(16);
                    continue;
                }
                long sample=SystemClock.elapsedRealtime();
                if (ended || !active.allowed()) return Outcome.STOPPED;
                if (sample-start>=6000) break;
                last=sample;
                // Bound the whole interval, including page checks and sampling,
                // so a late frame does not consume the release time.
                long room=lastMove==0?410:205-(sample-lastMove);
                if (room<35) {reason="timeout";break;}
                Bitmap bitmap=ContentTouch.capture(v,firstMove==0?410:Math.min(145,room),
                        VisualFollow.N,VisualFollow.N);
                stats.controlMaxSample=Math.max(stats.controlMaxSample,SystemClock.elapsedRealtime()-sample);
                if (bitmap==null) {
                    if (firstMove==0 && SystemClock.elapsedRealtime()-start<3500 && !checks.revoked()) continue;
                    reason="timeout";break;
                }
                try { bitmap.getPixels(data,0,VisualFollow.N,0,0,VisualFollow.N,VisualFollow.N); }
                finally { bitmap.recycle(); }
                ContentWatch.mask(data,v,VisualFollow.N);
                if (!active.allowed() || ended) return Outcome.STOPPED;
                if (checks.revoked()) return Outcome.LOST;
                if (!checks.fresh()) {
                    if (firstMove==0) continue;
                    return Outcome.CHECK_TIMEOUT;
                }
                if (firstMove!=0 && checks.remaining()<54) {
                    stats.controlReleaseMs=checks.remaining();
                    reason="expiry";break;
                }
                if (SystemClock.elapsedRealtime()-sample>150 ||
                        lastMove!=0 && SystemClock.elapsedRealtime()-lastMove>205) {
                    if (firstMove==0 && SystemClock.elapsedRealtime()-start<3500) continue;
                    reason="timeout";break;
                }
                if (revision!=checks.revision) {
                    // Do not carry velocity, votes, or a pending displacement across
                    // a verification gap. Every observation must be from the new proof.
                    if (firstMove!=0) return Outcome.CHECK_TIMEOUT;
                    revision=checks.revision;
                    track=new VisualFollow(b.width(),b.height(),x-b.left,y-b.top,hue);
                    Arrays.fill(previous,0);
                    seen=fresh=sample;
                    // If the frame *started* on the new proof it is already a
                    // valid first observation. Never count an overlapping frame.
                    if (sample<=checks.revisedAt) continue;
                }
                if (Arrays.equals(previous,data)) {
                    if (sample-fresh>(firstMove==0?950:170)) {reason="static";break;}
                    continue;
                }
                fresh=sample;
                System.arraycopy(data,0,previous,0,data.length);
                // Do not start pressing against a nearly expired proof. The
                // next iteration takes its own sample, never replaying this one.
                if (firstMove==0 && checks.remaining()<75) continue;
                long compute=SystemClock.elapsedRealtime();
                boolean target=track.sample(data,sample);
                stats.controlMaxDecision=Math.max(stats.controlMaxDecision,SystemClock.elapsedRealtime()-compute);
                if (firstMove!=0)
                    stats.controlHeldCycleMs=Math.max(stats.controlHeldCycleMs,SystemClock.elapsedRealtime()-sample);
                stats.controlFrames++;
                if (!target) {
                    if (sample-seen>(firstMove==0?2950:125)) {reason="lost";break;}
                    continue;
                }
                seen=sample;
                int tx=x+(int)Math.round(track.dx*unit),ty=y+(int)Math.round(track.dy*unit);
                if (firstMove==0 && Math.hypot(tx-x,ty-y)<0.02*unit) {
                    if (sample-start>4300) {reason="aligned";break;}
                    continue;
                }
                int error=(int)Math.round(1000*track.error);
                if (firstMove==0) stats.controlFirst=error;
                stats.controlLast=error;
                // Rest in the dead band. Do not send identical MOVE events or
                // keep the pointer pressed indefinitely if a limit is reached.
                if (tx==fx && ty==fy) {
                    if (firstMove!=0 && sample-lastMove>=115) {reason=error<=45?"aligned":"bound";break;}
                    continue;
                }
                if (SystemClock.elapsedRealtime()-start>=6000) break;
                if (lastMove!=0 && SystemClock.elapsedRealtime()-lastMove>205) {reason="timeout";break;}
                if (checks.remaining()<46) {
                    if (firstMove==0) continue;
                    stats.controlReleaseMs=checks.remaining();
                    reason="expiry";break;
                }
                if (!update(tx,ty,false,sample)) return Outcome.STOPPED;
                track.moved();
                int deltaX=tx-fx,deltaY=ty-fy;
                fx=tx;fy=ty;
                long moved=SystemClock.elapsedRealtime();
                if (firstMove==0) {firstMove=moved;stats.controlStart=moved-start;}
                else stats.controlMaxGap=Math.max(stats.controlMaxGap,moved-lastMove);
                stats.controlSpan=moved-firstMove;
                lastMove=moved;
                stats.controlMoves++;
                if (feedback!=null) feedback.accepted(action.owner,"move",stats.controlMoves,deltaX,deltaY);
            }
            stats.controlEnd=reason;
            if (firstMove==0) return Outcome.NO_TARGET;
            if (!active.allowed() || !update(fx,fy,true,last)) return Outcome.STOPPED;
            if (feedback!=null) feedback.accepted(action.owner,"release",stats.controlMoves,0,0);
            return Outcome.SENT;
        } finally {
            Arrays.fill(data,0);
            Arrays.fill(previous,0);
        }
    }
}
