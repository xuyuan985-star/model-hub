package app.modelhub;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import java.io.*;

/** User-started, non-sticky character window. No microphone, screen or activity access. */
public final class CompanionPet extends ContextWrapper {
    private final String stopAction;
    private final MainActivity owner;
    private CompanionPet(MainActivity activity){
        super(Build.VERSION.SDK_INT>=30?activity.createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,null):activity.getApplicationContext());
        owner=activity;
        stopAction=getPackageName()+".pet.STOP."+java.util.UUID.randomUUID();
    }
    static void layoutChanged(){
        CompanionPet pet=live;if(pet!=null){pet.interruptGesture();pet.position();}
    }
    static void end(MainActivity activity){
        CompanionPet pet=live;if(pet!=null&&pet.owner==activity)pet.dismiss();
    }
    static void clearNotice(Context c){
        try{((NotificationManager)c.getSystemService(NOTIFICATION_SERVICE)).cancel(ID);}catch(Exception ignored){}
    }
    static final String OPEN="app.modelhub.pet.OPEN";
    private static final int ID=3128;
    private static volatile CompanionPet live;
    private static volatile String problem="";
    static String problem(){return problem;}
    private static boolean fail(String text){problem=text;return false;}
    private static volatile boolean foreground;
    private final Handler main=new Handler(Looper.getMainLooper());
    private WindowManager wm;
    private WindowManager.LayoutParams pos;
    private LinearLayout view;
    private ImageView image;
    private TextView bubble;
    private boolean quiet,attached,dragging,loading,wantsFrames,winterSkin;
    private int skinGeneration;
    private PetFrames frames;
    private String current="idle";
    static final String[] REACTIONS={"wave","spin","bow","done","listening"};
    private String reaction;
    private int previous=-1,originX,originY;
    private long tapTime,frameTime;
    private float downX,downY;
    private PetFlight.Swipe swipe;
    private PetFlight flight;
    private android.animation.ObjectAnimator effect;
    private final Runnable holdPet=this::lift;
    private final Runnable endReaction=()->{stopReaction();animatePet();};
    private final Runnable nextFrame=this::step;
    private boolean motionEnabled(){
        return Build.VERSION.SDK_INT<26||android.animation.ValueAnimator.areAnimatorsEnabled();
    }
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    static boolean active(){return live!=null;}
    static void showApp(boolean visible){
        foreground=visible;
        CompanionPet s=live;if(s!=null)s.visibility();
    }
    static void mood(String signal){
        CompanionPet s=live;
        if(s!=null)s.main.post(()->s.paint(signal));
    }
    static boolean control(MainActivity app,String action,String source,double scale,boolean quiet){
        if("stop".equals(action)){app.runOnUiThread(()->end(app));return true;}
        boolean start="start".equals(action);
        if(!start&&(!"update".equals(action)||!active()))return false;
        if(start)problem="";
        if(!Settings.canDrawOverlays(app))return fail("请在系统设置允许灵搭显示悬浮窗");
        if(!foreground)return fail("请回到灵搭前台开启桌宠");
        try{
            int size=(int)(Math.max(.65,Math.min(1.6,scale))*76);
            Bitmap raw;
            BitmapFactory.Options opt=new BitmapFactory.Options();
            opt.inJustDecodeBounds=true;
            try(InputStream in=open(app,source)){BitmapFactory.decodeStream(in,null,opt);}
            if(opt.outWidth<=0||opt.outHeight<=0||opt.outWidth>8192||opt.outHeight>8192)return fail("无法显示这张形象图，请更换图片");
            opt.inJustDecodeBounds=false;opt.inSampleSize=1;
            while(Math.max(opt.outWidth,opt.outHeight)/opt.inSampleSize>480)opt.inSampleSize*=2;
            try(InputStream in=open(app,source)){raw=BitmapFactory.decodeStream(in,null,opt);}
            if(raw==null)return fail("形象图解码失败，请更换图片");
            Look look=new Look(raw,size,quiet);
            boolean whale="assets/px/ref-deepseek.png".equals(source)||"assets/pets/pet-idle.webp".equals(source);
            app.runOnUiThread(()->{
                if(!foreground||app.isFinishing()||app.isDestroyed()||!Settings.canDrawOverlays(app)){
                    fail("请回到灵搭检查悬浮窗权限");return;
                }
                try{
                    if(start&&live==null){
                        CompanionPet pet=new CompanionPet(app);
                        live=pet;pet.create();pet.notice();
                    }
                    CompanionPet pet=live;
                    if(pet!=null&&pet.owner==app){pet.apply(look,whale,"assets/pets/pet-idle.webp".equals(source));pet.visibility();}
                }catch(RuntimeException denied){
                    fail("桌宠窗口初始化失败，请检查权限后重试");
                    end(app);
                }
            });
            return true;
        }catch(IOException bad){return fail("无法读取形象图，请重新选择人格卡");}
        catch(Exception denied){return fail("系统限制了桌宠启动，请检查应用后台运行权限");}
    }
    private static InputStream open(Context app,String source)throws IOException{
        if(source!=null&&source.matches("assets/(px/ref-[a-z]+\\.png|pets/pet-idle\\.webp)"))
            return app.getAssets().open("web/"+source);
        if(source!=null&&source.length()<1500000&&source.startsWith("data:image/")&&source.indexOf(";base64,")>0)
            return new ByteArrayInputStream(android.util.Base64.decode(source.substring(source.indexOf(',')+1),android.util.Base64.DEFAULT));
        throw new IOException("Invalid pet");
    }
    private static final class Look{
        final Bitmap art;final int size;final boolean quiet;
        Look(Bitmap art,int size,boolean quiet){this.art=art;this.size=size;this.quiet=quiet;}
    }
    private Intent home(){return new Intent(this,MainActivity.class).setAction(OPEN)
        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);}
    // The window belongs to this activity session only. The notification is optional.
    private void notice(){
        try{
            NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
            if(!nm.areNotificationsEnabled())return;
            String ch="lingda_pet";
            Notification.Builder n=new Notification.Builder(this);
            if(Build.VERSION.SDK_INT>=26){
                nm.createNotificationChannel(new NotificationChannel(ch,"桌宠",NotificationManager.IMPORTANCE_LOW));
                n.setChannelId(ch);
            }
            int opts=PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE;
            n.setSmallIcon(android.R.drawable.ic_menu_myplaces).setContentTitle(AppLanguage.text("灵搭桌宠", "Lingda companion")).setContentText(AppLanguage.text("长按拎起，双击返回陪伴", "Hold to drag. Double tap to return."))
                .setContentIntent(PendingIntent.getActivity(this,ID,home(),opts)).setOngoing(true)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel,"关闭桌宠",PendingIntent.getBroadcast(this,ID,new Intent(stopAction).setPackage(getPackageName()),opts));
            nm.notify(ID,n.build());
        }catch(RuntimeException ignored){}
    }
    private void create(){
        wm=(WindowManager)getSystemService(WINDOW_SERVICE);
        pos=new WindowManager.LayoutParams(-2,-2,Build.VERSION.SDK_INT>=26?WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY:WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);
        pos.gravity=Gravity.TOP|Gravity.LEFT;
        SharedPreferences pref=getSharedPreferences("pet-position",MODE_PRIVATE);
        pos.x=pref.getInt("x",getResources().getDisplayMetrics().widthPixels-dp(104));
        pos.y=pref.getInt("y",dp(240));
        view=new LinearLayout(this);view.setGravity(Gravity.CENTER);view.setOrientation(LinearLayout.VERTICAL);
        bubble=new TextView(this);bubble.setTextSize(12);bubble.setTextColor(Color.rgb(39,56,85));bubble.setPadding(dp(8),dp(4),dp(8),dp(4));
        android.graphics.drawable.GradientDrawable bg=new android.graphics.drawable.GradientDrawable();
        bg.setColor(0xfbf7f8fb);bg.setCornerRadius(dp(12));bubble.setBackground(bg);view.addView(bubble);
        image=new ImageView(this);image.setScaleType(ImageView.ScaleType.FIT_CENTER);view.addView(image);
        image.setContentDescription("轻点互动，长按拎起，双击返回陪伴，快速甩动抛出");
        image.setOnClickListener(v->{try{startActivity(home());}catch(Exception ignored){}});
        image.setOnTouchListener(this::touch);
        IntentFilter filter=new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        filter.addAction(stopAction);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(lock,filter,Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(lock,filter);
    }
    private final BroadcastReceiver lock=new BroadcastReceiver(){
        public void onReceive(Context c,Intent i){
            if(stopAction.equals(i.getAction()))dismiss();else visibility();
        }
    };
    private void animatePet(){
        if(frames!=null)frames.show(dragging||flight!=null?"drag":reaction!=null?reaction:current,attached);
    }
    private void stopReaction(){
        main.removeCallbacks(endReaction);
        reaction=null;
        if(effect!=null){
            effect.cancel();effect=null;
            image.setScaleY(1);image.setRotation(0);image.setRotationY(0);image.setTranslationY(0);
        }
    }
    private void tap(long time){
        if(tapTime!=0&&time-tapTime<320){
            tapTime=0;image.performClick();return;
        }
        tapTime=time;
        int choice=(int)(Math.random()*(REACTIONS.length-(previous<0?0:1)));
        if(previous>=0&&choice>=previous)choice++;
        previous=choice;
        reaction="touch-"+REACTIONS[choice];
        animatePet();
        boolean animate=motionEnabled();
        int duration=frames!=null?frames.duration(reaction):animate?1000:700;
        if(frames==null&&animate){
            String property;
            float[] values;
            switch(REACTIONS[choice]){
                case "spin":property="rotationY";values=new float[]{0,360};break;
                case "done":property="translationY";values=new float[]{0,-dp(10),0,-dp(5),0};break;
                case "bow":property="scaleY";values=new float[]{1,.8f,1};break;
                case "listening":property="rotation";values=new float[]{0,12,12,0};break;
                default:property="rotation";values=new float[]{0,-13,10,-8,0};
            }
            effect=android.animation.ObjectAnimator.ofFloat(image,property,values);
            effect.setDuration(duration);effect.start();
        }
        main.postDelayed(endReaction,duration);
    }
    // Long hold and movement share one transition. A stationary finger keeps the
    // hanging cycle active until release, even while the task status changes.
    private void lift(){
        if(dragging||swipe==null||!attached)return;
        main.removeCallbacks(holdPet);
        tapTime=0;dragging=true;
        if(bubble.getVisibility()==View.VISIBLE)originY+=bubble.getHeight();
        bubble.setVisibility(View.GONE);
        pos.y=originY;position();animatePet();
    }
    private boolean touch(View v,MotionEvent e){
        int action=e.getActionMasked();
        float x=e.getRawX(),y=e.getRawY();
        long time=e.getEventTime();
        if(action==MotionEvent.ACTION_DOWN){
            boolean caught=flight!=null;
            long previousTap=tapTime;
            interruptGesture();
            tapTime=previousTap;
            downX=x;downY=y;originX=pos.x;originY=pos.y;
            swipe=new PetFlight.Swipe();swipe.add(x,y,time);
            if(caught)lift();
            else main.postDelayed(holdPet,320);
            return true;
        }
        if(swipe==null)return true;
        if(action!=MotionEvent.ACTION_MOVE&&action!=MotionEvent.ACTION_UP){
            interruptGesture();position();return true;
        }
        // The overlay moves with the finger. Local coordinates would cancel out the swipe.
        swipe.add(x,y,time);
        if(!dragging&&(Math.hypot(x-downX,y-downY)>=dp(7)||time-e.getDownTime()>=320))lift();
        if(!attached)return true;
        if(dragging){
            pos.x=originX+Math.round(x-downX);pos.y=originY+Math.round(y-downY);
            position();
            if(!attached)return true;
        }
        if(action==MotionEvent.ACTION_UP){
            main.removeCallbacks(holdPet);
            if(!dragging)tap(time);
            else{
                dragging=false;
                android.util.DisplayMetrics dm=getResources().getDisplayMetrics();
                if(motionEnabled())flight=swipe.release(pos.x,pos.y,Math.max(0,dm.widthPixels-image.getLayoutParams().width),
                    floor(),dm.heightPixels,dm.density);
                if(flight==null)settle();
                else{frameTime=SystemClock.uptimeMillis();view.postOnAnimation(nextFrame);}
            }
            swipe=null;
        }
        return true;
    }
    private void step(){
        if(flight==null||!attached)return;
        long now=SystemClock.uptimeMillis();
        boolean flying=flight.step((now-frameTime)/1000f);
        frameTime=now;
        pos.x=Math.round(flight.x);pos.y=Math.max(0,Math.round(flight.y));
        if(!flying){settle();return;}
        // Keep the window within system limits and clip the sprite above its top edge.
        // Disable input while clipped so the empty window never steals touches.
        boolean outside=flight.y<=-image.getLayoutParams().height;
        if(outside&&view.getAlpha()==0f){
            view.postOnAnimation(nextFrame);
            return;
        }
        view.setAlpha(outside?0f:1f);
        image.setTranslationY(Math.min(0,flight.y));
        image.setRotation(flight.tilt());
        if(flight.y<0)pos.flags|=WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        else pos.flags&=~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        position();
        if(attached)view.postOnAnimation(nextFrame);
    }
    private void settle(){
        interruptGesture();
        position();
        getSharedPreferences("pet-position",MODE_PRIVATE).edit().putInt("x",pos.x).putInt("y",pos.y).apply();
    }
    private void interruptGesture(){
        main.removeCallbacks(holdPet);tapTime=0;swipe=null;dragging=false;
        if(view==null)return;
        stopReaction();
        if(flight!=null){
            view.removeCallbacks(nextFrame);
            view.setAlpha(1f);
            flight=null;
            pos.flags&=~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        }
        image.animate().cancel();image.setTranslationY(0);image.setRotation(0);
        updateBubble();animatePet();
    }
    private int floor(){
        return Math.max(0,getResources().getDisplayMetrics().heightPixels-image.getLayoutParams().height-dp(84));
    }
    private void apply(Look look,boolean whale,boolean winter){
        quiet=look.quiet;
        if(wantsFrames!=whale||winterSkin!=winter){
            skinGeneration++;
            loading=false;wantsFrames=whale;winterSkin=winter;
            if(frames!=null){frames.show("idle",false);frames=null;}
        }
        if(frames==null)image.setImageBitmap(look.art);
        image.setLayoutParams(new LinearLayout.LayoutParams(dp(look.size),dp(look.size)));
        if(whale&&!loading&&frames==null){
            loading=true;
            final int generation=skinGeneration;
            new Thread(()->{
                PetFrames decoded;
                try{decoded=new PetFrames(owner.getApplicationContext(),winter);}
                catch(Exception e){main.post(()->{if(generation==skinGeneration)loading=false;});return;}
                main.post(()->{
                    if(generation!=skinGeneration)return;
                    loading=false;
                    if(live!=this||!wantsFrames||image==null)return;
                    frames=decoded;image.setImageDrawable(frames);animatePet();
                });
            },"lingda-pet-art").start();
        }
        paint(current);
    }
    private void position(){
        android.util.DisplayMetrics dm=getResources().getDisplayMetrics();
        pos.x=Math.max(0,Math.min(pos.x,dm.widthPixels-Math.max(view.getWidth(),image.getLayoutParams().width)));
        pos.y=Math.max(0,Math.min(pos.y,floor()));
        if(attached)try{wm.updateViewLayout(view,pos);}catch(Exception ignored){dismiss();}
    }
    private void updateBubble(){
        bubble.setVisibility(quiet||bubble.length()==0||dragging||flight!=null?View.GONE:View.VISIBLE);
    }
    private void paint(String state){
        if(view==null||state==null)return;
        current=state;
        String label;
        switch(state){
            case "working":label="正在处理";break;
            case "thinking":label="思考中";break;
            case "waiting":label="等你确认";break;
            case "pause":label=AppLanguage.text("已暂停", "Paused");break;
            case "done":label="完成啦";break;
            case "error":label="未完成";break;
            default:label="";
        }
        bubble.setText(label);updateBubble();
        image.setAlpha(state.equals("sleep")?.65f:1f);
        animatePet();
        if(frames==null&&attached&&swipe==null&&flight==null&&reaction==null&&motionEnabled()){
            image.animate().cancel();image.setTranslationY(dp(4));image.animate().translationY(0).setDuration(380).start();
        }
    }
    private void visibility(){
        if(view==null||live!=this)return;
        try{
            boolean show=!foreground&&!((KeyguardManager)getSystemService(KEYGUARD_SERVICE)).isKeyguardLocked()
                &&((PowerManager)getSystemService(POWER_SERVICE)).isInteractive();
            if(!Settings.canDrawOverlays(this)){fail("请重新检查悬浮窗权限");dismiss();return;}
            if(show&&!attached){position();wm.addView(view,pos);attached=true;}
            else if(!show&&attached){interruptGesture();wm.removeViewImmediate(view);attached=false;}
            animatePet();
        }catch(Exception e){fail("系统未允许显示桌宠，请检查悬浮窗权限");dismiss();}
    }
    private void dismiss(){
        if(live!=this)return;
        interruptGesture();live=null;
        if(frames!=null){frames.show("idle",false);frames=null;}
        main.removeCallbacksAndMessages(null);
        if(attached)try{wm.removeViewImmediate(view);}catch(Exception ignored){}
        try{unregisterReceiver(lock);}catch(Exception ignored){}
        clearNotice(this);
        attached=false;view=null;image=null;bubble=null;
    }
}
