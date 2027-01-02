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

    // Relative activity near a contact and over the rest of the frame. A
    // moving backdrop is never proof of a successful tap. Missing/masked
    // contact data stays unknown, even when the rest of the screen changed.
    public static String feedback(int[] before,int[] after,int width,int height,int x,int y) {
        if (!usable(before) || !usable(after) || width<1 || height<1 ||
                x<0 || y<0 || x>=width || y>=height) return null;
        int cx=x*COLS/width, cy=y*ROWS/height;
        if (before[cy*COLS+cx]==0 || after[cy*COLS+cx]==0) return null;
        int seen=0, hits=0, near=0, local=0;
        for (int k=0;k<CELLS;k++) {
            if (before[k]==0 || after[k]==0) continue;
            boolean diff=changed(before[k],after[k]);
            if (Math.abs(k%COLS-cx)<=3 && Math.abs(k/COLS-cy)<=3) {
                near++;
                if (diff) local++;
            } else {
                seen++;
                if (diff) hits++;
            }
        }
        if (near<16 || seen<CELLS/4) return null;
        if (local*10<near) return hits>8?"elsewhere":"still";
        return hits*4>seen?"broad":"local";
    }

    // Find solid, contrasting rectangular regions with contrasting marks
    // inside them. These are visual landmarks, never selectable elements or
    // a source of dispatch coordinates. Work only on the already masked grid.
    public static String landmarks(int[] grid,int width,int height) {
        if (!usable(grid) || width<96 || height<96) return null;
        boolean[] used=new boolean[CELLS];
        int[] queue=new int[CELLS];
        StringBuilder result=new StringBuilder();
        int count=0;
        for(int seed=0;seed<CELLS && count<6;seed++) {
            int base=grid[seed];
            if (used[seed] || base==0) continue;
            int size=1,l=COLS,r=0,t=ROWS,b=0;
            queue[0]=seed; used[seed]=true;
            for (int i=0;i<size;i++) {
                int k=queue[i],x=k%COLS,y=k/COLS;
                l=Math.min(l,x); r=Math.max(r,x);
                t=Math.min(t,y); b=Math.max(b,y);
                for(int side=0;side<4;side++) {
                    if (side==0 && x==0 || side==1 && x==COLS-1) continue;
                    int n=k+(side==0?-1:side==1?1:side==2?-COLS:COLS);
                    if (n<0 || n>=CELLS || used[n] || grid[n]==0 || changed(base,grid[n])) continue;
                    used[n]=true;
                    queue[size++]=n;
                }
            }
            int w=r-l+1,h=b-t+1,area=w*h;
            int px=w*width/COLS,py=h*height/ROWS;
            if (l<1 || t<1 || r>=COLS-1 || b>=ROWS-1 || w<5 || h<3 ||
                    px<py || px>10*py || area>CELLS/6 || size*10<area*6 || size==area) continue;
            int border=0, ink=0;
            boolean hidden=false;
            for (int y=t-1;y<=b+1;y++) for(int x=l-1;x<=r+1;x++) {
                int code=grid[y*COLS+x];
                if (code==0) {hidden=true;continue;}
                if (!changed(base,code)) continue;
                if (x<l || x>r || y<t || y>b) border++;
                else if (x>l && x<r && y>t && y<b) ink++;
            }
            if (hidden || border*10<(w+h+2)*13 || ink<2) continue;
            if (count++>0) result.append(';');
            result.append((l+r+1)*width/(2*COLS)).append(',').append((t+b+1)*height/(2*ROWS))
                    .append('/').append(px).append('x').append(py);
        }
        return count==0 ? null : result.toString();
    }

    public static boolean targetStable(int[] before,int[] now,Box display,int px,int py) {
        if (!usable(before) || !usable(now) || display==null || !display.contains(px,py)) return false;
        int x=(px-display.left)*COLS/display.width(),y=(py-display.top)*ROWS/display.height();
        int center=y*COLS+x;
        if (before[center]==0 || now[center]==0 || changed(before[center],now[center])) return false;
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
