package app.modelhub;

/** Standalone trajectory tests. No Android runtime required. */
public final class PetFlightTest {
    private static void check(boolean ok,String reason){
        if(!ok)throw new AssertionError(reason);
    }
    private static PetFlight swipe(int dx,int dy,int pause){
        PetFlight.Swipe gesture=new PetFlight.Swipe();
        gesture.add(100,600,0);
        gesture.add(100+dx,600+dy,80);
        gesture.add(100+dx,600+dy,80+pause);
        return gesture.release(160,420,320,680,800,1);
    }
    private static float peak(PetFlight f,int fps){
        float min=Float.MAX_VALUE;
        boolean rising=true,bounced=false;
        for(int i=0;i<4*fps;i++){
            float before=f.y;
            boolean running=f.step(1f/fps);
            check(f.x>=0&&f.x<=320&&f.y<=680,"out of bounds");
            if(f.y>before)rising=false;
            if(!rising&&f.y<before)bounced=true;
            min=Math.min(min,f.y);
            if(!running){
                check(bounced&&f.y==680,"must bounce and stop on floor");
                return min;
            }
        }
        throw new AssertionError("never settled");
    }
    public static void main(String[] args){
        check(swipe(0,-8,0)==null,"short jitter");
        check(swipe(0,-35,0)==null,"slow drag");
        check(swipe(0,-240,125)==null,"hold after drag");
        float low=peak(swipe(0,-60,0),60);
        float high=peak(swipe(0,-140,0),60);
        float outside=peak(swipe(-120,-220,0),60);
        check(low>high&&high>outside&&low>0&&outside<-80,"upward launch power");
        check(Math.abs(low-(420-870f*870/(2*4.2f*800)))<1,"gravity");
        check(Math.abs(peak(swipe(-120,-220,0),120)-outside)<1,"refresh rate");
        peak(swipe(-240,0,0),30);
        peak(swipe(0,180,0),60);
        System.out.println("Pet flight checks passed");
    }
}
