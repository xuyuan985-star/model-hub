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
        Arrays.fill(p,0,p.length/2,0xff0000);
        m.accept(p);
        if (m.changes()!=1 || m.moved(40,20)) throw new AssertionError("transition");
        m.accept(p); m.accept(p);
        if (!m.moved(40,20) || m.moved(40,70)) throw new AssertionError("target check");
        m.erase();
        if (m.samples()!=0 || m.changes()!=0 || m.moved(40,20)) throw new AssertionError("cleanup");
        System.out.println("PASS local motion, stale targets, reset");
    }
}
