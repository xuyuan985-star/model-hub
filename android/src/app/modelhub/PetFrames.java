package app.modelhub;

import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.SystemClock;
import org.json.*;
import java.io.*;
import java.util.*;

/** The same ordered cells, exposure times and intro/loop points as the WebView. */
final class PetFrames extends Drawable implements Runnable {
    private static final int CELL=160;
    private final Bitmap sheet;
    private final Paint paint=new Paint(Paint.FILTER_BITMAP_FLAG);
    private final Rect source=new Rect();
    private final Map<String,Track> tracks=new HashMap<>();
    private final int fps;
    private Track track;
    private long start;
    private boolean playing,interaction;
    private int frame=-1;

    private static final class Track {
        final int[] frames;
        final int loop;
        Track(JSONObject clips,JSONArray parts) throws JSONException {
            ArrayList<Integer> seq=new ArrayList<>();
            int repeat=0;
            for(int i=1;i<parts.length();i++){
                if(i==parts.getInt(0)+1)repeat=seq.size();
                JSONArray clip=clips.getJSONArray(parts.getString(i));
                for(int j=0;j<clip.length();j+=2){
                    int cell=clip.getInt(j),ticks=clip.getInt(j+1);
                    if(cell<0||cell>=120||ticks<1||ticks>240)throw new JSONException("Bad frame");
                    for(int k=0;k<ticks;k++)seq.add(cell);
                }
            }
            if(seq.isEmpty())throw new JSONException("Empty clip");
            loop=repeat;frames=new int[seq.size()];
            for(int i=0;i<seq.size();i++)frames[i]=seq.get(i);
        }
    }
    PetFrames(Context app,boolean winter) throws IOException, JSONException {
        try(InputStream in=app.getAssets().open("web/seed/whale-motion.json")){
            JSONObject spec=new JSONObject(Store.readUtf8(in,65536)),clips=spec.getJSONObject("clips"),all=spec.getJSONObject("tracks");
            fps=spec.getInt("fps");
            if(fps<1||fps>60)throw new JSONException("Bad FPS");
            for(String name:CompanionPet.REACTIONS){
                tracks.put("touch-"+name,new Track(clips,new JSONArray().put(0).put(name)));
            }
            for(Iterator<String> it=all.keys();it.hasNext();){
                String key=it.next();tracks.put(key,new Track(clips,all.getJSONArray(key)));
            }
        }
        try(InputStream in=app.getAssets().open(winter?"web/assets/pets/whale-snow.webp":"web/assets/pets/whale-motion.webp")){
            sheet=BitmapFactory.decodeStream(in);
        }
        if(sheet==null||sheet.getWidth()!=8*CELL||sheet.getHeight()!=15*CELL)throw new IOException("Invalid sheet");
        select(0);
    }
    int duration(String signal){
        return (tracks.get(signal).frames.length*1000+fps-1)/fps;
    }
    void show(String signal,boolean visible){
        Track next=tracks.get(signal);
        if(next==null)next=tracks.get("idle");
        if(track==next&&visible==playing)return;
        unscheduleSelf(this);
        track=next;playing=visible;interaction=signal.startsWith("touch-");
        if(!visible)return;
        start=SystemClock.uptimeMillis();run();
    }
    public void run(){
        if(!playing||track==null)return;
        int[] frames=track.frames;
        if(Build.VERSION.SDK_INT>=26&&!android.animation.ValueAnimator.areAnimatorsEnabled()){
            select(track==tracks.get("drag")?frames[track.loop]:interaction?frames[frames.length/2]:0);return;
        }
        long tick=(SystemClock.uptimeMillis()-start)*fps/1000;
        if(interaction&&tick>=frames.length)return;
        int i=tick<frames.length?(int)tick:track.loop+(int)((tick-track.loop)%(frames.length-track.loop));
        select(frames[i]);
        int end=i+1;
        while(end<frames.length&&frames[end]==frame)end++;
        scheduleSelf(this,start+((tick+end-i)*1000+fps-1)/fps);
    }
    private void select(int cell){
        if(cell==frame)return;
        frame=cell;
        int x=(cell%8)*CELL,y=(cell/8)*CELL;
        source.set(x,y,x+CELL,y+CELL);invalidateSelf();
    }
    public int getIntrinsicWidth(){return CELL;}
    public int getIntrinsicHeight(){return CELL;}
    public void draw(Canvas canvas){canvas.drawBitmap(sheet,source,getBounds(),paint);}
    public void setAlpha(int alpha){paint.setAlpha(alpha);invalidateSelf();}
    public void setColorFilter(ColorFilter filter){paint.setColorFilter(filter);invalidateSelf();}
    public int getOpacity(){return PixelFormat.TRANSLUCENT;}
}
