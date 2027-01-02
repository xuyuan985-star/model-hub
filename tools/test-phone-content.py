"""Exercise the production content-input classes on a JVM, without a phone or API key.

Supply the Android app's pre-R8 classes directory and SDK android.jar. A deterministic
clock exercises all polyline corners, approval revocation and navigation.
The fake receiver lives only on the test classpath. No APK or screenshots are used.
"""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


HERE = Path(__file__).resolve().parent
PKG = "app.modelhub.phone.a11y."
BASE = {
    "Build.java": r"""package android.os;
public class Build { public static class VERSION { public static int SDK_INT = 29; } }""",
    "Looper.java": r"""package android.os;
public class Looper { static final Looper main = new Looper(); public static Looper myLooper(){return null;} public static Looper getMainLooper(){return main;} }""",
    "Matrix.java": r"""package android.graphics;
public class Matrix { public boolean isIdentity(){return true;} }""",
    "MotionEvent.java": r"""package android.view;
public class MotionEvent {
 public long down,now; public int type; public float x,y;
 public static MotionEvent obtain(long d,long n,int t,float x,float y,int m){MotionEvent e=new MotionEvent();e.x=x;e.y=y;e.type=t;e.down=d;e.now=n;return e;}
 public void setSource(int s){} public void recycle(){}
}""",
    "PhoneContentSurface.java": r"""package app.modelhub;
import android.view.*; public class PhoneContentSurface {
 public static Window win=new Window(); public static boolean active=true;
 public static View view(long token){return token==41&&active?win.view:null;} public static Window window(long token){return win;}
}""",
    "View.java": r"""package android.view;
public class View {
 public boolean isAttachedToWindow(){return true;} public boolean hasWindowFocus(){return true;}
 public boolean isShown(){return true;} public boolean isEnabled(){return true;}
 public float getAlpha(){return 1;} public android.graphics.Matrix getMatrix(){return new android.graphics.Matrix();}
 public View getRootView(){return this;} public WindowInsets getRootWindowInsets(){return null;}
 public void getLocationInWindow(int[] p){} public int getWidth(){return 890;} public int getHeight(){return 1765;}
 public void getLocationOnScreen(int[] xy){xy[0]=55;xy[1]=105;}
 public java.util.List<MotionEvent> history=new java.util.ArrayList<>();
 public boolean dispatchTouchEvent(MotionEvent e){history.add(e);return true;}
}""",
    "Window.java": r"""package android.view;
public class Window {
 public View view=new View(); public View getDecorView(){return view;}
 public WindowManager.LayoutParams getAttributes(){return new WindowManager.LayoutParams();}
}""",
    "WindowManager.java": r"""package android.view;
public interface WindowManager { public static class LayoutParams { public int flags; } }""",
}

STROKE = {
    "Handler.java": r"""package android.os;
public class Handler {
 public static long delay;
 public Handler(Looper main){}
 public boolean post(Runnable r){r.run();return true;}
 public boolean postAtTime(Runnable r,long time){SystemClock.now=Math.max(time,SystemClock.now)+delay;delay=0;r.run();return true;}
}""",
    "StrokeSim.java": r"""package app.modelhub.phone.a11y;
import java.util.*; import android.os.*;import android.view.*; import app.modelhub.PhoneContracts.*; import app.modelhub.PhoneContentSurface;
public class StrokeSim {
 private static void check(boolean yes,String what){if(!yes)throw new AssertionError(what);}
 static final View receiver=PhoneContentSurface.win.view;
 static void test(int mode){
  SystemClock.now=1000; PhoneContentSurface.active=true; receiver.history.clear();
  Handler.delay=mode==1?70:mode==4?230:0;
  Capture c=PhoneContentWindowTest.canvas();
  VisionWindow v=PhoneContentWindowTest.visual(c,41); v.contentBounds=PhoneContentWindowTest.CONTENT;
  Action a=new Action();a.contentToken=41;a.owner=1;a.gesture="swipe";a.durationMs=100;
  a.x=200;a.y=250;a.x2=370;a.y2=250;
  a.path=new int[]{200,160,210,160,240,160,250,160,265,160,315,160,337,160,370,160};
  ContentTouch.Stroke stroke=ContentTouch.Stroke.prepare(v,v,a,500,1000);
  boolean ok=ContentTouch.dispatch(v,a,stroke,()->{
   if(mode==3 && receiver.history.size()>=1)PhoneContentSurface.active=false;
   if(mode==5 && receiver.history.size()>1)throw new IllegalStateException();
   return mode!=2 || receiver.history.size()<2;
  })==ContentTouch.Outcome.SENT;
  List<MotionEvent> h=receiver.history;
  check(ok==(mode<=1),"status mode "+mode);
  check(h.size()>=2&&h.get(0).type==0&&h.get(h.size()-1).type==(ok?1:3),"terminal state "+mode);
  int dst=0;
  for(int i=0;i<h.size();i++){
    MotionEvent e=h.get(i);
    if(i>0&&i<h.size()-1)check(e.type==2,"one down only");
    check(e.down==1000,"single continuous pointer");
    if(dst<a.path.length&&e.x==a.path[dst]*2-55&&e.y==a.path[dst+1]*2-105)dst+=2;
  }
  if(ok)check(h.get(h.size()-2).type==2&&h.get(h.size()-2).x==685,"missing final MOVE");
  if(ok)check(dst==a.path.length&&h.get(h.size()-1).now==1100&&h.get(h.size()-1).x==685,"corners and total time");
  System.out.println("PASS mode "+mode+" events="+h.size()+" end="+h.get(h.size()-1).type);
 }
 public static void main(String[] args){for(int mode=0;mode<=5;mode++)test(mode);}
}""",
    "SystemClock.java": r"""package android.os;
public class SystemClock { public static long now; public static long uptimeMillis(){return now;} }""",
}

def run(classes, sdk):
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)

        def suite(folder, sources, names):
            folder.mkdir(exist_ok=True)
            cp = os.pathsep.join(map(str, (folder, out, classes, sdk)))
            subprocess.run(["javac", "--release", "8", "-Xlint:-options", "-encoding", "UTF-8",
                            "-cp", cp, "-d", folder, *sources], check=True)
            for name in names:
                subprocess.run(["java", "-Djava.awt.headless=true", "-cp", cp, PKG + name],
                               check=True, timeout=45)

        tests = ["PhoneVisionTest", "PhoneContentWindowTest", "ContentMotionTest", "VisualComparisonTest", "VisualFollowTest", "DispatchGuardTest", "CollectStopTest"]
        suite(out, [HERE / (name + ".java") for name in tests], tests)
        folder = out / "StrokeSim"
        folder.mkdir()
        for filename, source in {**BASE, **STROKE}.items():
            (folder / filename).write_text(source + "\n", encoding="utf-8")
        suite(folder, sorted(folder.glob("*.java")), ["StrokeSim"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--classes", required=True, type=Path)
    parser.add_argument("--android-jar", required=True, type=Path)
    args = parser.parse_args()
    run(args.classes, args.android_jar)
