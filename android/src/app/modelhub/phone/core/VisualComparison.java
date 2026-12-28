package app.modelhub.phone.core;

import app.modelhub.PhoneContracts.Box;
import java.util.List;
import java.util.Arrays;

/** Ephemeral change evidence only. No text recognition, object classes or app rules.
 * Each cell stores a change code for a small patch. Masked cells are ignored. */
public final class VisualComparison {
    public static final int COLS=72, ROWS=96;
    private static final int CELLS=COLS*ROWS;

    private VisualComparison() {}

    // Pool neighbouring pixels before quantizing. Only the resulting coarse
    // change codes survive a capture, never the full frame or an encoded crop.
    public static int[] measure(int[] pixels,Box display,List<Box> masks) {
        if (pixels==null || pixels.length!=CELLS*4 || display==null || display.isEmpty()) return null;
        int[] grid=new int[CELLS];
        for (int y=0;y<ROWS;y++) for (int x=0;x<COLS;x++) {
            int k=y*4*COLS+x*2;
            int a=pixels[k],b=pixels[k+1],c=pixels[k+2*COLS],d=pixels[k+2*COLS+1];
            int code=0;
            for (int n=0;n<=16;n+=8) {
                int value=((a>>>n)&255)+((b>>>n)&255)+((c>>>n)&255)+((d>>>n)&255);
                code=(code<<3)|(value>>>7);
            }
            grid[y*COLS+x]=1+code;
        }
        for(Box box:masks) {
            Box cut=box.intersect(display);
            if (cut.isEmpty()) continue;
            int left=Math.max(0,(cut.left-display.left)*COLS/display.width()-1);
            int right=Math.min(COLS,(cut.right-display.left)*COLS/display.width()+2);
            int top=Math.max(0,(cut.top-display.top)*ROWS/display.height()-1);
            int bottom=Math.min(ROWS,(cut.bottom-display.top)*ROWS/display.height()+2);
            for (int y=top;y<bottom;y++) Arrays.fill(grid,y*COLS+left,y*COLS+right,0);
        }
        return grid;
    }

    private static boolean usable(int[] cells) { return cells!=null && cells.length==CELLS; }

    private static boolean changed(int a,int b) {
        a--; b--;
        int delta=0;
        for (int i=0;i<9;i+=3) delta+=Math.abs(((a>>i)&7)-((b>>i)&7));
        return delta>=3;
    }

    public static String effect(int[] before,int[] after) {
        if (!usable(before) || !usable(after)) return null;
        int seen=0,hits=0;
        for(int i=0;i<CELLS;i++) {
            if (before[i]==0 || after[i]==0) continue;
            seen++;
            if (changed(before[i],after[i])) hits++;
        }
        return seen<CELLS/4 ? null : hits>=Math.max(5,seen/800) ? "changed" : "same";
    }

    public static boolean targetStable(int[] before,int[] now,Box display,int px,int py) {
        if (!usable(before) || !usable(now) || display==null || !display.contains(px,py)) return false;
        int x=(px-display.left)*COLS/display.width(),y=(py-display.top)*ROWS/display.height();
        int seen=0,hits=0;
        for(int j=Math.max(0,y-2); j<=Math.min(ROWS-1,y+2); j++)
            for(int i=Math.max(0,x-3); i<=Math.min(COLS-1,x+3); i++) {
                int k=j*COLS+i;
                if (before[k]==0 || now[k]==0) continue;
                seen++;
                if (changed(before[k],now[k])) hits++;
            }
        return seen>=10 && hits*5<=seen;
    }
}
