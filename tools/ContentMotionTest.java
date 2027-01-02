package app.modelhub.phone.a11y;
import java.util.Arrays;
public final class ContentMotionTest {
    public static void main(String[] args) {
        ContentMotion m = new ContentMotion();
        int[] p = new int[96*96];
        m.accept(p);
        m.accept(p);
        if (m.samples()!=2 || m.changes()!=0) throw new AssertionError();
        p[10] = 0xffffff;
        m.accept(p);
        if (m.changes()!=0) throw new AssertionError("single speck");
        if (!m.quietFor(2) || m.quietFor(3)) throw new AssertionError("pre-touch sample budget");
        m.accept(p);
        if (!m.quietFor(3)) throw new AssertionError("stationary content");
        Arrays.fill(p,0,p.length/2,0xff0000);
        m.accept(p);
        if (!m.contactChanged(40,20) || m.contactChanged(40,70)) throw new AssertionError("contact vs background");
        if (m.changes()!=1 || m.moved(40,20)) throw new AssertionError("transition");
        if (m.quietFor(1)) throw new AssertionError("change resets quiet count");
        m.accept(p);
        if (m.quietFor(2)) throw new AssertionError("one frame still insufficient");
        m.accept(p);
        if (!m.quietFor(2)) throw new AssertionError("settled");
        if (!m.moved(40,20) || m.moved(40,70)) throw new AssertionError("target check");
        m.erase();
        if (m.samples()!=0 || m.quietFor(1) || m.changes()!=0 || m.moved(40,20)) throw new AssertionError("cleanup");
        System.out.println("PASS local motion, stale targets, reset");
    }
}
