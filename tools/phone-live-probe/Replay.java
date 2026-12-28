package app.modelhub.probe;

import android.graphics.Bitmap;
import android.util.Base64;
import android.util.Base64InputStream;
import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.nio.ByteBuffer;
import java.util.Arrays;
import static app.modelhub.probe.FrameGate.Decision.*;

public final class Replay {
    private static void expect(FrameGate.Decision value, FrameGate.Decision expected) {
        if (value != expected) throw new AssertionError(value+" != "+expected);
    }

    private static void selfTest() {
        Bitmap b = Bitmap.createBitmap(256, 513, Bitmap.Config.ARGB_8888);
        b.eraseColor(0xffffffff);
        FrameGate gate = new FrameGate();
        expect(gate.check(b, 0), CHANGE);
        expect(gate.check(b, 250), SKIP);
        expect(gate.check(b, 2000), HEARTBEAT);
        // Simulate a caret, a small checkbox, a horizontal bar and a rotation.
        for (int y = 32; y < 50; ++y) b.setPixel(16,y,0xff000000);
        expect(gate.check(b, 2250), SKIP);
        for (int y = 32; y < 42; ++y)
            for (int x = 20; x < 30; ++x) b.setPixel(x,y,0xff000000);
        expect(gate.check(b, 2500), CHANGE);
        expect(gate.check(b, 2750), SKIP);
        for (int x = 209; x < 256; ++x) b.setPixel(x,512,0xff000000);
        expect(gate.check(b, 3000), CHANGE);
        b.eraseColor(0xffffffff);
        expect(gate.check(b, 3250), CHANGE);
        b.recycle();
        b = Bitmap.createBitmap(513, 256, Bitmap.Config.ARGB_8888);
        b.eraseColor(0xffffffff);
        expect(gate.check(b, 3500), CHANGE);
        expect(gate.check(b, 3600), SKIP);
        b.recycle();
    }

    private static void stats(String name, int n, int changes, int beats, long[] elapsed) {
        Arrays.sort(elapsed,0,n);
        System.out.println(name+" frames="+n+" changes="+changes+" heartbeats="+beats+" skipped="+(n-changes-beats)
            +" p50_us="+elapsed[(n-1)/2]/1000+" p95_us="+elapsed[(n*95-1)/100]/1000);
    }

    // stdin is an offline RGBA stream at 4 Hz. Do not count transport or decoding as comparison time.
    public static void main(String[] args) throws Exception {
        selfTest();
        int w = Integer.parseInt(args[0]), h = Integer.parseInt(args[1]);
        if (w < 96 || h < 60 || w > 1300 || h > 1300) throw new IllegalArgumentException();
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        ByteBuffer buffer = ByteBuffer.allocate(w*h*4);
        // Decode in chunks here. Some Android shell base64 implementations write a byte at a time.
        DataInputStream in = new DataInputStream(new Base64InputStream(
                new BufferedInputStream(System.in, 65536), Base64.DEFAULT));
        FrameGate gate = new FrameGate();
        StringBuilder trace = new StringBuilder();
        long[] elapsed = new long[4096];
        int n = 0, changes = 0, beats = 0;
        while (true) {
            int first = in.read();
            if (first < 0) break;
            buffer.array()[0] = (byte)first;
            in.readFully(buffer.array(), 1, buffer.capacity()-1);
            buffer.rewind();
            b.copyPixelsFromBuffer(buffer);
            if (n == 0) {
                FrameGate still = new FrameGate();
                int moved = 0, kept = 0;
                for (int i = 0; i < 40; ++i) {
                    long t = System.nanoTime();
                    FrameGate.Decision d = still.check(b, i*250L);
                    elapsed[i] = System.nanoTime()-t;
                    if (d == CHANGE) ++moved;
                    if (d == HEARTBEAT) ++kept;
                }
                if (moved != 1 || kept != 4) throw new AssertionError();
                stats("still",40,moved,kept,elapsed);
            }
            long t = System.nanoTime();
            FrameGate.Decision d = gate.check(b, n*250L);
            elapsed[n++] = System.nanoTime()-t;
            trace.append(d == CHANGE ? 'C' : d == HEARTBEAT ? 'H' : '-');
            if (d == CHANGE) ++changes;
            if (d == HEARTBEAT) ++beats;
        }
        b.recycle();
        if (n == 0) throw new IllegalArgumentException("empty stream");
        stats("recording",n,changes,beats,elapsed);
        System.out.println(trace);
        System.out.println("OK "+w+"x"+h+" self-test passed");
    }
}
