package app.modelhub.phone.a11y;

import java.awt.image.BufferedImage;
import java.io.File;
import javax.imageio.ImageIO;

/** Offline JVM checks. Optionally pass a directory containing four cropped, synthetic calculator examples. */
public final class NumberReadoutTest {
    private static void expect(String wanted, int[] pixels, int w, int h, String name) {
        for (int theme : new int[]{0, 0xffffff}) {
            int[] buf = pixels.clone();
            for (int i = 0; i < buf.length; ++i) buf[i] ^= theme;
            String got = NumberReadout.recognize(buf,w,h);
            if (!java.util.Objects.equals(wanted,got)) throw new AssertionError(name + " readout mismatch");
        }
    }
    private static void sample(BufferedImage input, int x, int y, int w, int h, String expected, String name) {
        expect(expected,input.getRGB(x,y,w,h,null,0,w),w,h,name);
    }
    private static void bar(int[] buf,int x,int y,int w,int h) {
        for (int row = y; row < y+h; ++row)
            java.util.Arrays.fill(buf,row*300+x,row*300+x+w,0xfefefe);
    }
    public static void main(String[] args) throws Exception {
        app.modelhub.PhoneContracts.ScreenSnapshot s=new app.modelhub.PhoneContracts.ScreenSnapshot();
        s.packageName="calculator";s.captureComplete=true;s.screenWidth=1080;s.screenHeight=2400;
        s.visionWindowId=42;s.visionWindowEpoch=3;
        java.util.concurrent.atomic.AtomicLong input=new java.util.concurrent.atomic.AtomicLong(1);
        NumberReadout.Grant before=new NumberReadout.Grant(s,()->true);
        if (before.permits(s,5) || before.permits(s,3)) throw new AssertionError("switch during confirmation");
        NumberReadout.Grant live=new NumberReadout.Grant(s,()->true);
        if (!live.permits(s,3) || live.permits(s,5) || live.permits(s,3)) throw new AssertionError("switch during capture");
        NumberReadout.Grant paused=new NumberReadout.Grant(s,()->input.get()==1);
        if (!paused.permits(s,3)) throw new AssertionError("valid authorization");
        input.addAndGet(2);
        if (paused.permits(s,3)) throw new AssertionError("pause then resume");
        NumberReadout.Grant different=new NumberReadout.Grant(s,()->true);
        s.visionWindowId++;
        if (different.permits(s,3)) throw new AssertionError("same app, different window");
        int[] pixels = new int[300 * 128];
        expect("",pixels,300,128,"blank");
        bar(pixels,34,15,12,96);
        for (int i=0; i<26; ++i) bar(pixels,8+i,30-i*3/5,1,13);
        expect("1",pixels,300,128,"standalone one");
        bar(pixels,78,15,40,12);
        bar(pixels,67,26,12,19);
        bar(pixels,119,25,12,26);
        for (int i=0; i<48; ++i) bar(pixels,117-i,51+i,14,1);
        bar(pixels,66,99,65,12);
        expect("12",pixels,300,128,"input two digits");
        bar(pixels,154,57,74,12);
        expect("12-",pixels,300,128,"pending minus");
        bar(pixels,185,26,12,74);
        expect("12+",pixels,300,128,"pending plus");
        java.util.Arrays.fill(pixels,0);
        for (int x : new int[]{8,192}) {
            bar(pixels,x,15,65,12);
            for (int i=0; i<84; ++i) bar(pixels,x+53-i/2,27+i,12,1);
        }
        bar(pixels,96,42,66,10);
        bar(pixels,96,68,66,10);
        expect("7=7",pixels,300,128,"equals");
        bar(pixels,99,22,56,60);
        expect(null,pixels,300,128,"unrecognized blob");
        if (args.length != 0) {
            String[] expected = {"10+712","12+34","567,890",null};
            String[] result = {"722","46","","-2.4"};
            for (int i=0; i<expected.length; ++i) {
                BufferedImage img = ImageIO.read(new File(args[0],"num"+(i+1)+".png"));
                sample(img,72,60,936,210,expected[i],"formula "+i);
                sample(img,72,270,936,120,result[i],"result "+i);
                if (i == 1) {
                    sample(img,72,60,575,210,"1","first digit");
                    sample(img,72,60,664,210,"12","second digit");
                    sample(img,72,60,758,210,"12+","pending plus");
                }
                if (i == 3) {
                    sample(img,740,60,268,210,"3*4","multiply");
                    sample(img,740,60,174,210,"3*","pending multiply");
                }
                img.flush();
            }
        }
        System.out.println("PASS calculator numeric readout, both contrasts, blank and unknown glyphs.");
    }
}
