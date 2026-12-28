package org.lingda.qa.stroke;

import android.app.Activity;
import android.os.Bundle;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Color;
import android.view.MotionEvent;
import android.view.View;
import java.util.Arrays;
import java.util.Collections;
import java.util.Random;

/** Independent, offline manual QA surface. No exposed nodes or data channel to the assistant.
 * Each launch randomizes the touch targets and verification text. Nothing persists. */
public final class SurfaceActivity extends Activity {
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(0xff10182c);
        getWindow().setNavigationBarColor(0xff10182c);
        setContentView(new Board());
    }
    final class Board extends View {
        final Paint brush=new Paint(Paint.ANTI_ALIAS_FLAG);
        final Random random=new Random();
        final int code=1000+random.nextInt(9000);
        final float[][] centers={{.28f,.30f},{.68f,.49f},{.30f,.69f}};
        final android.graphics.Path ink=new android.graphics.Path();
        int attempts=0, samples=0;
        boolean start,via,end,ok,active,moved;
        Board() {
            super(SurfaceActivity.this);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
            if(random.nextBoolean()) for(float[] point:centers)point[0]=1-point[0];
            for(float[] point:centers) {
                point[0]+=(random.nextFloat()-.5f)*.11f;
                point[1]+=(random.nextFloat()-.5f)*.075f;
            }
            Collections.shuffle(Arrays.asList(centers),random);
            if (BoardConfig.MOVE_MS>0) postDelayed(()->{
                if (!isAttachedToWindow() || attempts!=0) return;
                for(float[] point:centers)point[0]=1-point[0];
                moved=true;
                invalidate();
            },BoardConfig.MOVE_MS);
        }
        // Only advertise the custom view class. No virtual children, text,
        // labels, coordinates or test result are exposed via accessibility.
        @Override public CharSequence getAccessibilityClassName() { return Board.class.getName(); }
        float x(int n){return centers[n][0]*getWidth();}
        float y(int n){return centers[n][1]*getHeight();}
        boolean at(int i,float x,float y){return Math.hypot(x-x(i),y-y(i))<getWidth()*.093f;}
        void title(Canvas c,String s,int color,float size,float pos) {
            brush.setColor(color);
            brush.setTextSize(getWidth()*size);
            brush.setStyle(Paint.Style.FILL);
            brush.setTextAlign(Paint.Align.CENTER);
            c.drawText(s,getWidth()*.5f,getHeight()*pos,brush);
        }
        protected void onDraw(Canvas c) {
            c.drawColor(0xff10182c);
            float r=getWidth()*.083f;
            title(c,moved?"ColorBoard  /  Moved":"ColorBoard",0xffc9d9fc,.064f,.115f);
            title(c,ok?"PASS  "+code:active?"Drawing":attempts>0?"Incomplete":"Ready",ok?0xff67ebbf:Color.WHITE,.072f,.855f);
            title(c,"Strokes  "+attempts+"      Points  "+samples,0xffa8bddf,.042f,.915f);
            brush.setColor(0xfffe544b);
            c.drawCircle(x(0),y(0),r,brush);
            brush.setColor(0xffffdc2d);
            c.drawRect(x(1)-r,y(1)-r,x(1)+r,y(1)+r,brush);
            brush.setColor(0xff449dff);
            brush.setStyle(Paint.Style.STROKE);
            brush.setStrokeWidth(r*.35f);
            c.drawCircle(x(2),y(2),r*.85f,brush);
            brush.setColor(0xfffafafa);
            brush.setStrokeCap(Paint.Cap.ROUND);
            brush.setStrokeWidth(r*.12f);
            c.drawPath(ink,brush);
        }
        void sample(float x,float y) {
            if(!active)return;
            ink.lineTo(x,y);samples++;
            if(start && at(1,x,y))via=true;
            end=via && at(2,x,y);
        }
        public boolean onTouchEvent(MotionEvent event) {
            if(ok)return true;
            int a=event.getActionMasked();
            float x=event.getX(),y=event.getY();
            if(a==MotionEvent.ACTION_DOWN) {
                attempts++;samples=1;active=true;
                via=end=false;start=at(0,x,y);
                ink.reset();ink.moveTo(x,y);
            } else if(a==MotionEvent.ACTION_CANCEL || event.getPointerCount()!=1) active=false;
            else if(active) {
                for(int k=0;k<event.getHistorySize();k++)sample(event.getHistoricalX(k),event.getHistoricalY(k));
                sample(x,y);
                if(a==MotionEvent.ACTION_UP){ok=start && via && end && samples>3;active=false;}
            }
            invalidate();return true;
        }
    }
}
