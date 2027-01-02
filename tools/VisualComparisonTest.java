package app.modelhub.phone.a11y;
import app.modelhub.phone.core.VisualComparison;
import app.modelhub.PhoneContracts.Box;
import java.util.Arrays;
import java.util.Collections;

public final class VisualComparisonTest {
    static void check(boolean value, String message) {if(!value)throw new AssertionError(message);}
    public static void main(String[] args) {
        int w=VisualComparison.COLS*2,h=VisualComparison.ROWS*2;
        Box display=new Box(0,0,w,h);
        int[] pixels=new int[w*h];
        Arrays.fill(pixels,0xff282828);
        int[] before=VisualComparison.measure(pixels,display,Collections.emptyList());
        check("same".equals(VisualComparison.effect(before,before)), "stable screen");
        check(VisualComparison.effect(null,before)==null,"unavailable frame");
        Box area=new Box(60,80,86,115);
        for(int x=area.left;x<area.right;x++)for(int y=area.top;y<area.bottom;y++)pixels[y*w+x]=0xffdd2424;
        int[] after=VisualComparison.measure(pixels,display,Collections.emptyList());
        check("changed".equals(VisualComparison.effect(before,after)), "missed local change");
        check(!VisualComparison.targetStable(before,after,display,76,97),"target moved");
        int[] icon=before.clone();
        icon[48*VisualComparison.COLS+38]=511;
        check(!VisualComparison.targetStable(before,icon,display,76,97),"small center change ignored");
        icon[48*VisualComparison.COLS+38]=0;
        check(!VisualComparison.targetStable(before,icon,display,76,97),"masked center accepted");
        check(VisualComparison.targetStable(before,after,display,33,24),"unrelated motion");
        int[] masked=VisualComparison.measure(pixels,display,Collections.singletonList(area));
        check(!VisualComparison.targetStable(before,masked,display,73,94),"hidden target");
        check("same".equals(VisualComparison.effect(before,masked)), "mask treated as outcome");
        check("elsewhere".equals(VisualComparison.feedback(before,after,w,h,33,24)), "background is not a tap");
        check("local".equals(VisualComparison.feedback(before,after,w,h,76,97)), "missed contact change");
        check(VisualComparison.feedback(before,masked,w,h,76,97)==null,"covered contact");
        check("still".equals(VisualComparison.feedback(before,before,w,h,32,23)),"unchanged contact");
        int[] panel=before.clone();
        for(int y=24;y<31;y++)for(int x=20;x<49;x++)panel[y*VisualComparison.COLS+x]=511;
        panel[27*VisualComparison.COLS+28]=1;panel[27*VisualComparison.COLS+31]=1;
        check("69,55/58x14".equals(VisualComparison.landmarks(panel,w,h)), "missing flat region");
        panel[27*VisualComparison.COLS+32]=0;
        check(VisualComparison.landmarks(panel,w,h)==null,"masked region emitted");
        check(VisualComparison.landmarks(before,w,h)==null,"empty image");
        check(VisualComparison.effect(before,VisualComparison.measure(pixels,display,Collections.singletonList(display)))==null,
                "covered frame");
        check(!VisualComparison.targetStable(before,after,display,-1,1), "out of bounds");
        System.out.println("PASS local change evidence, target motion, unrelated updates and redaction.");
    }
}
