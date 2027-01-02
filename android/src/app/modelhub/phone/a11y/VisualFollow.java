package app.modelhub.phone.a11y;


/**
 * A short-lived, closed-loop drag towards a visible colour region.
 * Inputs are masked samples of the approved surface. No package, UI labels,
 * pre-recorded paths, or access to the contents of a WebView.
 */
final class VisualFollow {
    static final int N = 144;
    private static final int[] ANGLES = {0,30,60,90,120,150,180,210,240,270,300,330};
    private static final String[] NAMES = {"red","orange","yellow","lime","green","mint",
            "cyan","azure","blue","violet","magenta","pink"};
    static int hue(String colour) {
        for (int i=0;i<NAMES.length;i++) if (NAMES[i].equals(colour)) return ANGLES[i];
        return -1;
    }

    // Track candidates across *different* samples before choosing an unnamed
    // marker. A large static colour patch can be brighter than every target.
    // Keep geometry only, with bounded storage and no retained image.
    private static final class MotionCandidates {
        private static final int LIMIT=48;
        private static final class Region {
            int hue, age,prev,children;
            double dx,dy,ds;
            boolean ambiguous;
            double x,y,size,ox,oy,base,aspect;
        }
        final Region[] a=new Region[LIMIT], b=new Region[LIMIT];
        Region[] prior=a, frame=b;
        long stamp=-1;
        int used,count;

        MotionCandidates() {
            for (int i=0;i<LIMIT;i++) {a[i]=new Region(); b[i]=new Region();}
        }
        void start(long now) {
            Region[] swap=prior; prior=frame; frame=swap;
            count=stamp>=0 && now>stamp && now-stamp<=230 ? used : 0;
            for (int j=0;j<count;j++) prior[j].children=0;
            used=0;
            stamp=now;
        }
        double motion(int hue,double x,double y,double width,double height) {
            if (used==LIMIT) return 0;
            double size=Math.sqrt(width*height), aspect=width/height;
            Region best=null;
            double distance=0.12, runner=Double.POSITIVE_INFINITY;
            int match=-1;
            for (int j=0;j<count;j++) {
                Region p=prior[j];
                if (p.hue!=hue || size>p.size*1.9 || p.size>size*1.9
                        || aspect>p.aspect*1.8 || p.aspect>aspect*1.8) continue;
                double d=Math.hypot(x-p.x,y-p.y)+0.08*Math.abs(size-p.size)/Math.max(size,p.size);
                if (d<distance) {runner=distance; distance=d; best=p; match=j;}
                else if (d<runner) runner=d;
            }
            Region r=frame[used++];
            r.hue=hue;r.x=x;r.y=y;r.size=size;r.aspect=aspect;
            r.prev=match;r.ambiguous=runner-distance<0.014;
            r.dx=r.dy=r.ds=0;
            if (best==null) {
                r.age=1;r.ox=x;r.oy=y;r.base=size;
                return 0;
            }
            best.children++;
            r.dx=x-best.x;r.dy=y-best.y;r.ds=(size-best.size)/Math.max(size,best.size);
            r.age=best.age+1;
            r.ox=best.ox;r.oy=best.oy;r.base=best.base;
            double shift=Math.hypot(x-r.ox,y-r.oy);
            double scale=Math.abs(size-r.base)/Math.max(size,r.base);
            double change=Math.max(shift-0.010, 0.22*Math.max(0,scale-0.105));
            // A gradual change accumulates across a short trail. Do not let
            // movement long ago qualify a region that has stopped now.
            if (r.age>=5) { r.ox=best.x; r.oy=best.y; r.base=best.size; r.age=2; }
            // A single jump cannot qualify repeatedly while only a distant
            // badge changes. Separate incremental motion votes are required.
            if (Math.hypot(r.dx,r.dy)<0.004 && Math.abs(r.ds)<0.052) return 0;
            return Math.min(1,change*28);
        }
        boolean consistent(int i,int priorVote) {
            if (i<0 || i>=used) return false;
            Region r=frame[i];
            if (r.prev<0 || r.ambiguous) return false;
            Region p=prior[r.prev];
            if (p.children!=1) return false;
            if (priorVote>=0 && (r.prev!=priorVote || (r.dx*p.dx+r.dy*p.dy<0 && r.ds*p.ds<=0))) return false;
            // Screen-wide translation is not evidence of a moving foreground object.
            int agree=0;
            for(int k=0;k<used;k++) {
                Region other=frame[k];
                if (other.prev<0 || Math.hypot(other.x-r.x,other.y-r.y)<0.09) continue;
                if (Math.hypot(other.dx-r.dx,other.dy-r.dy)<0.007 && Math.abs(other.ds-r.ds)<0.05) agree++;
            }
            return agree<2;
        }
    }
    private final MotionCandidates candidates = new MotionCandidates();

    private final byte[] single = new byte[N*N];
    private byte[][] groups;
    private final int[] queue = new int[N*N];
    private final double cx,cy,sx,sy;
    private int hue;
    private final boolean auto;
    private int pendingHue=-1, votes, priorVote=-1;
    private double pendingX,pendingY,lockWidth,lockHeight;
    // Coordinates in units of the shorter side, relative to the alignment point.
    private double lastX,lastY,velocityX,velocityY,offsetX,offsetY;
    private long lastAt = -1;
    private int consecutive;
    double dx,dy,error;
    boolean locked;
    private boolean engaged,dispatched;
    private long voteAt=-1;
    // A selected component is not its identity. After acquisition, reject
    // replacement by a stationary patch of the same colour. Keep one suspect
    // observation to verify genuine turns, without feeding it to the controller.
    private double trailX,trailY,possibleX,possibleY;
    private long possibleAt=-1;
    private boolean continues(double bx,double by,double width,double height,long ms) {
        double mx=bx-lastX,my=by-lastY,shift=Math.hypot(mx,my);
        double scale=Math.abs(Math.sqrt((width/lockWidth)*(height/lockHeight))-1);
        if (shift<0.004 && scale<0.052) return false;
        double old=Math.hypot(trailX,trailY);
        boolean reversed=old>=0.004 && shift>0.011 && mx*trailX+my*trailY< -0.45*shift*old;
        boolean jumped=shift>Math.max(0.045,old*2.25+0.009);
        if (reversed || jumped || possibleAt>=0) {
            double tx=bx-possibleX,ty=by-possibleY;
            double d=Math.hypot(tx,ty);
            boolean confirmed=possibleAt>=0 && ms>possibleAt && ms-possibleAt<=125 &&
                    d>=0.004 && d<=Math.max(0.045,old*2.25+0.009) &&
                    tx*(possibleX-lastX)+ty*(possibleY-lastY)>0;
            if (!confirmed) {
                possibleAt=ms;possibleX=bx;possibleY=by;
                return false;
            }
            mx=tx;my=ty;
        }
        possibleAt=-1;
        trailX=mx;trailY=my;
        return true;
    }

    // Integrating a sub-threshold error is not a delivered pointer event.
    void moved() { dispatched=true; }

    VisualFollow(int width,int height,int x,int y,int hue) {
        if (width<=0 || height<=0 || x<0 || y<0 || x>=width || y>=height || hue< -1 || hue>=360)
            throw new IllegalArgumentException();
        double unit=Math.min(width,height);
        sx=width/(unit*N);
        sy=height/(unit*N);
        cx=x/unit;
        cy=y/unit;
        this.hue=hue;
        auto=hue<0;
    }

    // HSV hue on a circle. Weight both colour purity and brightness, allow
    // light antialiased edges and reject shadows and nearly neutral pixels.
    private int weight(int pixel) {
        int r=pixel>>16&255,g=pixel>>8&255,b=pixel&255;
        int high=Math.max(r,Math.max(g,b)),c=high-Math.min(r,Math.min(g,b));
        if (high<112 || c<34) return 0;
        int angle=high==r ? 60*(g-b)/c : high==g ? 120+60*(b-r)/c : 240+60*(r-g)/c;
        int d=Math.abs(hue-(angle+360)%360);
        d=Math.min(d,360-d);
        if (d>27) return 0;
        return 1+((28-d)*(high-80)*(64+c))/15000;
    }

    // In auto mode a sample can contribute to at most the two neighbouring
    // 30-degree bins. Compute its hue, brightness and saturation only once.
    // Flood-fill consumes all non-zero weights before reuse.
    private void classify(int[] pixels) {
        if (groups==null) groups=new byte[ANGLES.length][N*N];
        for (int k=0;k<N*N;k++) {
            int pixel=pixels[k],r=pixel>>16&255,g=pixel>>8&255,b=pixel&255;
            int high=Math.max(r,Math.max(g,b)),c=high-Math.min(r,Math.min(g,b));
            if (high<112 || c<34) continue;
            int angle=high==r ? 60*(g-b)/c : high==g ? 120+60*(b-r)/c : 240+60*(r-g)/c;
            angle=(angle+360)%360;
            int index=angle/30,d=angle-index*30,factor=(high-80)*(64+c);
            if (d<28) groups[index][k]=(byte)(1+(28-d)*factor/15000);
            if (d>2) groups[(index+1)%12][k]=(byte)(1+(d-2)*factor/15000);
        }
    }

    // Queue a whole horizontal span. The original radius-two pixel flood
    // can bridge one empty cell. Every neighbouring row needs just one scan
    // from left-2 to right+2, irrespective of how many pixels the span holds.
    static int span(byte[] weights,int seed) {
        int lo=seed-seed%N,hi=lo+N-1,left=seed,right=seed;
        while (left>lo) {
            if (weights[left-1]>0) left--;
            else if (left>lo+1 && weights[left-2]>0) left-=2;
            else break;
        }
        while (right<hi) {
            if (weights[right+1]>0) right++;
            else if (right+1<hi && weights[right+2]>0) right+=2;
            else break;
        }
        for (int j=left;j<=right;j++) weights[j]=(byte)-weights[j];
        // N*N fits in 16 bits. Both ends are absolute indices.
        return (left<<16)|right;
    }

    /** Find one coherent region. A split or a competing region of similar
     * confidence is not a reason to jump across the view. */
    boolean sample(int[] pixels,long ms) {
        if (pixels.length!=N*N || ms<0 || lastAt>=ms) return false;
        double dt=lastAt<0 ? 0 : Math.min(0.16,(ms-lastAt)*0.001);
        boolean known=lastAt>=0 && ms-lastAt<=230;
        if (!known && lastAt>=0) {
            // An active finger must stop on loss. Before DOWN, throw away
            // every pending correction and require a fresh acquisition.
            if (dispatched) return false;
            lastAt=-1;locked=false;consecutive=0;engaged=false;
            dx=dy=offsetX=offsetY=velocityX=velocityY=error=0;
            if (auto) {hue=-1;votes=0;pendingHue=priorVote=-1;possibleAt=voteAt=-1;}
        }
        double px=known ? lastX+velocityX*dt : 0, py=known ? lastY+velocityY*dt : 0;
        double radius=known ? Math.min(0.32,0.115+1.35*dt) : 0.48;
        double best=0,runner=0,bx=0,by=0,bw=0,bh=0;
        int pick=-1,selected=-1;
        int requested=hue;
        int first=hue<0?0:hue,end=hue<0?360:hue+1;
        if (requested<0) { candidates.start(ms); classify(pixels); }
        else for (int k=0;k<N*N;k++) single[k]=(byte)weight(pixels[k]);
        for (int channel=first;channel<end;channel+=30) {
            hue=channel;
            byte[] weights=requested<0?groups[channel/30]:single;
            for (int k=0;k<N*N;k++) {
                if (weights[k]==0) continue;
                int head=0,pending=1,tail=0,minX=N,minY=N,maxX=0,maxY=0,mass=0;
                double mx=0,my=0;
                queue[0]=span(weights,k);
                while (head<pending) {
                    int packed=queue[head];
                    queue[head++]=0;
                    int left=packed>>>16,right=packed&65535,y=left/N;
                    int x0=left-y*N,x1=right-y*N;
                    minX=Math.min(minX,x0);maxX=Math.max(maxX,x1);
                    minY=Math.min(minY,y);maxY=Math.max(maxY,y);
                    for (int i=left;i<=right;i++) {
                        int w=-weights[i];
                        if (w==0) continue;
                        tail++;
                        weights[i]=0;
                        mass+=w;mx+=w*(i-y*N+0.5);my+=w*(y+0.5);
                    }
                    int lo=Math.max(0,x0-2),hi=Math.min(N-1,x1+2);
                    for (int yy=Math.max(0,y-2);yy<=Math.min(N-1,y+2);yy++) {
                        if (yy==y) continue;
                        int endOfRow=yy*N+hi;
                        for (int j=yy*N+lo;j<=endOfRow;j++) {
                            if (weights[j]<=0) continue;
                            int next=span(weights,j);
                            queue[pending++]=next;
                            j=next&65535;
                        }
                    }
                }
                double width=(maxX+1-minX)*sx,height=(maxY+1-minY)*sy;
                if (tail<6 || mass<34 || Math.max(width,height)>0.86 || Math.min(width,height)<0.026
                        || Math.max(width,height)>5*Math.min(width,height)) continue;
                double x=(0.6*(minX+maxX+1)*0.5+0.4*mx/mass)*sx-cx;
                double y=(0.6*(minY+maxY+1)*0.5+0.4*my/mass)*sy-cy;
                double distance=Math.hypot(x-px,y-py);
                if (distance>radius || Math.hypot(x,y)>0.5) continue;
                double quality=Math.sqrt(mass)*Math.sqrt(Math.min(width,height)/Math.max(width,height))
                        /(1+3*distance/radius);
                if (auto) {
                    // Reject large, noisy backgrounds. A marker should stand out
                    // from its immediate surroundings on multiple sides.
                    if (Math.max(width,height)>0.62 || Math.min(width,height)<0.048) continue;
                    if (locked && known) {
                        double dw=Math.abs(Math.log(width/lockWidth)),dh=Math.abs(Math.log(height/lockHeight));
                        if (Math.max(dw,dh)>0.67 || distance>Math.min(radius,0.07+dt)) continue;
                        quality/=1.0+2.5*(dw+dh);
                    }
                    int surround=0,coloured=0;
                    for (int yy=Math.max(0,minY-3);yy<=Math.min(N-1,maxY+3);yy++) {
                        for (int xx=Math.max(0,minX-3);xx<=Math.min(N-1,maxX+3);xx++) {
                            if (xx>=minX && xx<=maxX && yy>=minY && yy<=maxY) continue;
                            surround++;
                            if (weight(pixels[yy*N+xx])>0) coloured++;
                        }
                    }
                    quality*=Math.sqrt(Math.min(width,height))/(1.0+18.0*coloured/Math.max(1,surround));
                    if (requested<0) {
                        double motion=candidates.motion(hue,x,y,width,height);
                        if (motion==0) continue;
                        double purity=(double)mass/tail;
                        quality*=motion*Math.min(1.0,purity/18.0)/Math.max(1.0,Math.sqrt(width*height)/0.18);
                    }
                }
                boolean neighbour=pick>=0 && Math.hypot(x-bx,y-by)<0.05;
                if (quality>best) {
                    if (!neighbour) runner=best;
                    best=quality;bx=x;by=y;bw=width;bh=height;pick=hue;
                    if(requested<0) selected=candidates.used-1;
                } else if (!neighbour && quality>runner) runner=quality;
            }
        }
        hue=requested;
        if (best==0 || best<runner*1.17) {
            votes=0;
            consecutive=0;
            return false;
        }
        if (auto && known && locked && !continues(bx,by,bw,bh,ms)) return false;
        if (hue<0) {
            // An unnamed marker needs spatial agreement across samples. Once
            // chosen, do not silently switch to a different colour.
            if (!candidates.consistent(selected,-1)) { votes=0;priorVote=-1;return false; }
            votes=votes>0 && candidates.consistent(selected,priorVote) && pendingHue>=0 && ms>voteAt && ms-voteAt<=230 && Math.hypot(pendingX-bx,pendingY-by)<0.10
                    && Math.min(Math.abs(pick-pendingHue),360-Math.abs(pick-pendingHue))<=30 ? votes+1:1;
            priorVote=selected;pendingHue=pick;pendingX=bx;pendingY=by;voteAt=ms;
            if (votes<2) return false;
            // A motion match plus two votes is already three distinct frames.
            trailX=candidates.frame[selected].dx;
            trailY=candidates.frame[selected].dy;
            locked=true;
            if (dt<=0) dt=0.048;
            hue=pick;
        }
        consecutive=known?consecutive+1:1;
        velocityX=known?0.55*velocityX+0.45*(bx-lastX)/Math.max(0.025,dt):0;
        velocityY=known?0.55*velocityY+0.45*(by-lastY)/Math.max(0.025,dt):0;
        lastX=bx;lastY=by;lastAt=ms;lockWidth=bw;lockHeight=bh;
        error=Math.hypot(bx,by);
        if (consecutive<2 && !locked) return false;
        locked=true;
        // A damped velocity controller. Every update is recomputed from a
        // different frame. Never extrapolate into a missing observation.
        // Hysteresis prevents a moving outline or small hand jitter from
        // dragging an already aligned target away from the reference.
        if (error<(engaged?0.044:0.080)) return true;
        engaged=true;
        // A rapidly shrinking error is already being corrected on screen.
        // Ease off before reaching the reference, instead of integrating past it.
        double ux=bx+0.040*velocityX,uy=by+0.040*velocityY;
        double rate=(bx*velocityX+by*velocityY)/Math.max(error,0.01);
        double step=Math.min(0.045,0.88*Math.min(0.08,dt))*Math.min(1.0,(error-0.032)*6.0);
        double gain=step*Math.max(0.18,Math.min(1,1+rate*0.72))/Math.max(0.01,Math.hypot(ux,uy));
        offsetX+=gain*ux;offsetY+=gain*uy;
        double clamp=Math.max(1.0,Math.hypot(offsetX,offsetY)/0.415);
        offsetX/=clamp;offsetY/=clamp;
        dx=offsetX;dy=offsetY;
        return true;
    }
}
