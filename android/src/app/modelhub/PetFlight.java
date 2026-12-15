package app.modelhub;

import java.util.ArrayDeque;

/** Raw screen pixels and seconds, with the same launch and impact constants as pet-gesture.js. */
final class PetFlight {
    private static final class Sample {
        final float x,y;
        final long time;
        Sample(float x,float y,long time){this.x=x;this.y=y;this.time=time;}
    }
    static final class Swipe {
        private final ArrayDeque<Sample> recent=new ArrayDeque<>();
        void add(float x,float y,long time){
            while(!recent.isEmpty()&&time-recent.peekFirst().time>105)recent.removeFirst();
            recent.addLast(new Sample(x,y,time));
        }
        PetFlight release(float x,float y,int width,int floor,int height,float density){
            Sample start=recent.peekFirst(),end=recent.peekLast();
            if(start==null)return null;
            float dt=Math.max(20,end.time-start.time)/1000f;
            float dx=end.x-start.x,dy=end.y-start.y;
            double distance=Math.hypot(dx,dy);
            if(distance<16*density||distance/dt<500*density)return null;
            return new PetFlight(x,y,dx/dt,dy/dt,width,floor,height);
        }
    }
    float x,y;
    private float vx,vy;
    private final int right,floor,height;
    private int impacts;
    private PetFlight(float x,float y,float vx,float vy,int right,int floor,int height){
        this.x=x;this.y=y;this.right=right;this.floor=floor;this.height=height;
        this.vx=limit(vx*1.16f,3f*height);
        this.vy=limit(vy*1.16f,3.8f*height);
        if(Math.abs(this.vy)<Math.abs(this.vx)*.25f)this.vy=-Math.abs(this.vx)*.28f;
    }
    private static float limit(float value,float cap){return Math.max(-cap,Math.min(cap,value));}
    float tilt(){return limit(vx/height*9,22);}
    boolean step(float elapsed){
        // Match the WebView after release. The measured swipe and peak stay unchanged.
        elapsed*=.88f;
        float gravity=4.2f*height;
        while(elapsed>0){
            float dt=Math.min(elapsed,1f/120);
            elapsed-=dt;
            x+=vx*dt;
            // Free flight above the screen. Peak height is vy² / (2g).
            y+=vy*dt+gravity*dt*dt/2;
            vy+=gravity*dt;
            if(x<0||x>right){x=Math.max(0,Math.min(right,x));vx*=-.65f;}
            if(y>=floor&&vy>0){
                y=floor;
                if(impacts==2||vy<.7f*height)return false;
                vy*=-.28f;vx*=.55f;impacts++;
            }
        }
        return true;
    }
}
