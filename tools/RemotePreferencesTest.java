package app.modelhub;

import android.content.SharedPreferences;
import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.Map;

/** Imitate commit() changing the in-memory values before reporting a write failure. */
public final class RemotePreferencesTest {
    final Map<String,Object> state=new HashMap<>();
    int commits;
    boolean failNext, throwNext;

    SharedPreferences.Editor editor() {
        Map<String,Object> changes=new HashMap<>();
        boolean[] clear={false};
        Class<?> editor=SharedPreferences.Editor.class;
        return (SharedPreferences.Editor)Proxy.newProxyInstance(editor.getClassLoader(),new Class<?>[]{editor},(self,method,args)->{
            switch(method.getName()){
                case "putString":case "putBoolean": changes.put((String)args[0],args[1]);return self;
                case "clear":clear[0]=true;return self;
                case "remove":changes.put((String)args[0],null);return self;
                case "commit":
                    commits++;
                    if(clear[0])state.clear();
                    changes.forEach((key,value)->{if(value==null)state.remove(key);else state.put(key,value);});
                    if(throwNext){throwNext=false;throw new IllegalStateException("write");}
                    if(failNext){failNext=false;return false;}
                    return true;
                default:throw new AssertionError(method.getName());
            }
        });
    }

    void check(boolean value){if(!value)throw new AssertionError();}
    void run(){
        Class<?> cls=SharedPreferences.class;
        SharedPreferences prefs=(SharedPreferences)Proxy.newProxyInstance(cls.getClassLoader(),new Class<?>[]{cls},(self,method,args)->{
            switch(method.getName()){
                case "edit":return editor();
                case "getString":case "getBoolean":return state.getOrDefault(args[0],args[1]);
                case "contains":return state.containsKey(args[0]);
                default:throw new AssertionError(method.getName());
            }
        });
        failNext=true;
        check(!RemoteLink.persist(prefs,editor().putBoolean("auto",true).putBoolean("paired",true).putString("vault","one")));
        check(state.isEmpty()&&commits==2);
        check(RemoteLink.persist(prefs,editor().putBoolean("auto",false).putBoolean("paired",true)
                .putString("vault","one").putString("jobs","local")));
        Map<String,Object> prior=new HashMap<>(state);
        failNext=true;
        check(!RemoteLink.persist(prefs,editor().putBoolean("auto",true).putString("vault","new").remove("jobs")));
        check(state.equals(prior));
        throwNext=true;
        try {RemoteLink.persist(prefs,editor().clear());throw new AssertionError();}
        catch(IllegalStateException expected){check(state.equals(prior));}
        check(RemoteLink.persist(prefs,editor().putBoolean("auto",true).putString("vault","two")));
        check("local".equals(state.get("jobs"))&&Boolean.TRUE.equals(state.get("auto")));
        System.out.println("PASS simulated Android preferences, failed commit rollback, jobs and retry");
    }
    public static void main(String[] args){new RemotePreferencesTest().run();}
}
