package app.modelhub.phone.a11y;

import android.graphics.Bitmap;
import android.os.SystemClock;
import app.modelhub.PhoneContracts.Action;
import app.modelhub.PhoneContracts.Box;
import static app.modelhub.phone.a11y.ContentMotion.EDGE;

/** One observer for one approved image while the model decides. The preview
 * never reaches the web bridge, media storage, or the network. */
final class ContentWatch implements Runnable {
    private final VisionWindow window;
    private final Action.Live allowed;
    private final ContentMotion motion = new ContentMotion();
    private final long until = SystemClock.elapsedRealtime()+30000;
    private volatile boolean stopped, feedback;

    ContentWatch(VisionWindow w, Action.Live permit) {
        window = w;
        allowed = permit;
    }

    synchronized void close() {
        stopped = true;
        motion.erase();
        notifyAll();
    }

    public void run() {
        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
        int[] pixels = new int[EDGE*EDGE];
        try {
            while (!stopped && SystemClock.elapsedRealtime() < until && allowed.allowed()) {
                long start = SystemClock.elapsedRealtime();
                Bitmap sample = ContentTouch.capture(window, 440, true);
                if (sample == null) return;
                try { sample.getPixels(pixels,0,EDGE,0,0,EDGE,EDGE); }
                finally { sample.recycle(); }
                if (stopped || !allowed.allowed()) return;
                mask(pixels, window, EDGE);
                synchronized (this) {
                    if (stopped) return;
                    motion.accept(pixels);
                    notifyAll();
                    // Sample faster during motion, then back off on static pages.
                    long cadence = feedback ? 33L : motion.quietFor(3) ? 175L : 90L;
                    long pause = cadence-(SystemClock.elapsedRealtime()-start);
                    if (pause > 0) wait(pause);
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException unavailable) {
            // Lost surface. Normal capture and pre-input checks remain mandatory.
        } finally {
            java.util.Arrays.fill(pixels,0);
            close();
        }
    }

    static void mask(int[] pixels, VisionWindow window, int edge) {
        Box area=window.contentBounds;
        for (Box hidden : window.masks) {
            Box b = hidden.intersect(area);
            if (b.isEmpty()) continue;
            int left = Math.max(0,(b.left-area.left)*edge/area.width()-1);
            int right = Math.min(edge,(b.right-area.left)*edge/area.width()+2);
            int top = Math.max(0,(b.top-area.top)*edge/area.height()-1);
            int bottom = Math.min(edge,(b.bottom-area.top)*edge/area.height()+2);
            for (int i=top; i<bottom; i++) java.util.Arrays.fill(pixels,i*edge+left,i*edge+right,0);
        }
    }

    synchronized boolean moved(VisionWindow expected, int sx, int sy) {
        if (window != expected || stopped) return false;
        Box area = window.contentBounds;
        return motion.moved((sx-area.left)*EDGE/area.width(),(sy-area.top)*EDGE/area.height());
    }

    private int contactX=-1, contactY=-1;
    synchronized void markContact(VisionWindow expected,int sx,int sy) {
        if (stopped || expected!=window) return;
        Box b=window.contentBounds;
        int x=(sx-b.left)*EDGE/b.width(),y=(sy-b.top)*EDGE/b.height();
        if (!motion.contactChanged(x,y)) {
            contactX=x;contactY=y;
        }
    }

    synchronized int[] after(long budgetMs) {
        if (stopped) return null;
        long end = SystemClock.elapsedRealtime() + budgetMs;
        int from = motion.changes(), initial = motion.samples();
        // A static UI can pass through multiple transition frames after a tap.
        // Continuous motion and drag feedback keep the original short deadline.
        boolean settleTap = budgetMs >= 250 && motion.quietFor(3);
        final long settleEnd = end + 410L;
        boolean waitForContact=contactX>=0 && budgetMs>=250L;
        if (waitForContact) end=settleEnd;
        feedback=true;
        notifyAll();
        // One frame may still be in flight at ACTION_UP. Let the receiver
        // present the next view before feeding another decision.
        while (!stopped) {
            if (waitForContact) {
                // A banner or an animated background must not end the wait.
                // Once the touched region changes, give transitions one more
                // short interval before the next approved capture.
                if (motion.contactChanged(contactX,contactY)) {
                    end=Math.min(end,SystemClock.elapsedRealtime()+145L);
                    if (motion.samples()>=initial+3 && motion.quietFor(2)) break;
                }
            } else if (motion.changes()!=from && motion.samples() >= initial+(settleTap ? 3 : 2)
                    && (!settleTap || motion.quietFor(2))) break;
            if (!waitForContact && settleTap && motion.changes()!=from && end < settleEnd) end=settleEnd;
            long left = end - SystemClock.elapsedRealtime();
            if (left <= 0) break;
            try { wait(left); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
        }
        return stopped ? null : new int[]{motion.samples()-initial,motion.changes()-from};
    }
}
