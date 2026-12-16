package app.modelhub;

import android.content.SharedPreferences;
import app.modelhub.phone.core.PhoneApprovalBook;
import app.modelhub.phone.core.PhoneTasks;
import java.io.*;
import java.lang.reflect.Proxy;
import java.nio.file.*;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Isolated host for the approval storage and task policy used by MainActivity.
 * Package identity, the native chooser and SharedPreferences disk I/O are fixtures.
 * Never loads Android services or reads device files. The caller supplies a temp path.
 */
public final class PhoneChoiceEntryTest {
    private final PhoneTasks tasks=new PhoneTasks(null);
    private final JSONObject data;
    private final Path path;
    private final ConversationApprovals policy;
    private boolean failWrite;

    private PhoneChoiceEntryTest(Path path)throws Exception {
        this.path=path;
        data=Files.exists(path)?new JSONObject(new String(Files.readAllBytes(path),UTF_8)):new JSONObject();
        ClassLoader loader=getClass().getClassLoader();
        SharedPreferences prefs=(SharedPreferences)Proxy.newProxyInstance(loader,new Class<?>[]{SharedPreferences.class},
            (self,m,args)->{
                String key=args==null?"":(String)args[0];
                switch(m.getName()){
                    case "getBoolean":return data.optBoolean(key,(Boolean)args[1]);
                    case "getString":return data.optString(key,(String)args[1]);
                    case "contains":return data.has(key);
                    case "edit":
                        return Proxy.newProxyInstance(loader,new Class<?>[]{SharedPreferences.Editor.class},(edit,method,a)->{
                            switch(method.getName()){
                                case "putBoolean":case "putString":data.put((String)a[0],a[1]);return edit;
                                case "remove":data.remove((String)a[0]);return edit;
                                case "apply":case "commit":
                                    if(failWrite&&"commit".equals(method.getName()))return false;
                                    Files.write(path,data.toString().getBytes(UTF_8));return true;
                                default:throw new UnsupportedOperationException(method.getName());
                            }
                        });
                    default:throw new UnsupportedOperationException(m.getName());
                }
            });
        policy=new ConversationApprovals(tasks,prefs);
    }

    private static void check(boolean result){if(!result)throw new AssertionError("Incorrect task or stored mode");}

    private void unitChecks() {
        final String id="cTestOne",name="示例目标",app="lab.test.neutral#11",ctx="fixture-context";
        check(policy.mode(id).equals("ask"));
        check(!policy.choose(id,0,"task")&&!policy.choose(id,0,"future"));
        check(!policy.receipt(id,"open",name,app,ctx,true));
        check(tasks.begin()==null);
        long owner=tasks.taskId();
        check(policy.attach(id,owner));
        check(tasks.allowConversation(tasks.lifecycle()));
        check(policy.mode(id).equals("full"));
        check(policy.receipt(id,"open",name,app,ctx,true));
        check(policy.receipt(id,"open",name,app,ctx,false));
        check(!policy.receipt(id,"open",name,app+"2",ctx,false));
        check(!policy.receipt(id,"open",name,app,ctx+"2",false));
        check(!policy.receipt(id,"sensitive",name,app,ctx,true));
        check(!policy.choose(id,owner+1,"task")&&policy.mode(id).equals("full"));
        check(!policy.choose(id,owner+1,"ask")&&policy.mode(id).equals("full"));
        check(policy.choose(id,owner,"task")&&policy.mode(id).equals("task"));
        check(!policy.choose(id,owner-1,"full")&&policy.mode(id).equals("task"));
        check(!policy.receipt(id,"open",name,app,ctx,false));
        tasks.endCall();tasks.finish();
        check(policy.mode(id).equals("ask"));
        check(policy.choose(id,owner,"full")&&!policy.receipt(id,"open",name,app,ctx,false));
        failWrite=true;
        check(!policy.receipt(id,"open",name,app,ctx,true));
        check(!policy.receipt(id,"open",name,app,ctx,false));
        failWrite=false;
        check(policy.choose(id,owner,"ask"));
    }

    private Object invoke(JSONObject op)throws Exception {
        String id=op.optString("id");
        switch(op.getString("op")){
            case "mode":return policy.mode(id);
            case "choose":return policy.choose(id,op.getLong("owner"),op.getString("choice"));
            case "begin":
                check(tasks.begin()==null);tasks.endCall();return tasks.taskId();
            case "attach":return policy.attach(id,op.getLong("owner"));
            case "finish":tasks.finish();return true;
            case "count":
                String stored=data.optString(PhoneApprovalBook.slot(id),"");
                return stored.isEmpty()?0:stored.split(",").length;
            case "receipt":
                String kind=op.getString("kind");
                boolean lookup="apps".equals(kind);
                String pkg=lookup?"apps":"lab.test.neutral";
                boolean valid=policy.receipt(id,kind,op.getString("target"),lookup?"presence-only":pkg+"#1000",
                        op.getString("context"),op.getBoolean("keep"));
                return valid?pkg:"";
            default:throw new IllegalArgumentException("Unknown operation");
        }
    }

    public static void main(String[] args)throws Exception {
        PhoneChoiceEntryTest host=new PhoneChoiceEntryTest(Paths.get(args[0]));
        host.unitChecks();
        PrintWriter output=new PrintWriter(new OutputStreamWriter(System.out,UTF_8),true);
        try(BufferedReader in=new BufferedReader(new InputStreamReader(System.in,UTF_8))){
            for(String line;(line=in.readLine())!=null;){
                Object value=host.invoke(new JSONObject(line));
                output.println(new JSONObject().put("value",value));
            }
        }
        for(String key:host.data.keySet()){
            if(key.startsWith("repeat-v1:")){
                check(PhoneApprovalBook.valid(key.substring(10)));
                check(host.data.getString(key).matches("[0-9a-f]{64}(,[0-9a-f]{64}){0,23}"));
            }else check(PhoneApprovalBook.valid(key)&&host.data.getBoolean(key));
        }
    }
}
