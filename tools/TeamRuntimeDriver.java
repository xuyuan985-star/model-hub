package app.modelhub;
import app.modelhub.dsh.DshAgentBridge;
import app.modelhub.dsh.DshMuxClient;
import java.io.*;
import java.util.concurrent.*;
import org.json.JSONObject;
import org.json.JSONArray;

/** Allow only an isolated loopback dsh web. Android lifecycle and secret APIs stay unavailable. */
public final class TeamRuntimeDriver {
    public static void main(String[] args)throws Exception{
        BufferedReader in=new BufferedReader(new InputStreamReader(System.in,"UTF-8"));
        String base="http://127.0.0.1:"+Integer.parseInt(args[0]);
        WorkHost.Peer p=new WorkHost.Peer(base,in.readLine());
        final ConcurrentLinkedQueue<JSONArray> events=new ConcurrentLinkedQueue<>();
        DshAgentBridge bridge=new DshAgentBridge(new DshMuxClient(),new DshAgentBridge.HostAccess(){
            public JSONObject panels(String sid,JSONObject a,boolean act)throws Exception{
                return p.panels(sid,a,act);
            }
            public Object rpc(String method,JSONObject a)throws Exception{
                if(!method.equals("pluginManager/listBundles") && !method.matches("(session|agentTeams|subagents|models|events|commands|userQuestions)/[a-zA-Z0-9]+"))throw new IOException("blocked");
                return p.rpcDetailed(method,a);
            }
            public DshAgentBridge.ConnectionInfo ensureConnection()throws Exception{
                return new DshAgentBridge.ConnectionInfo(base,base.replace("http://","ws://")+"/api/remote.mux",p.cookieHeader());
            }
            public void openWebUi(){throw new UnsupportedOperationException();}
            public String resolveServiceKey(String a,String b){throw new UnsupportedOperationException();}
            public void validateServiceBase(String b){throw new UnsupportedOperationException();}
            public Object safeDelete(JSONObject args){throw new UnsupportedOperationException();}
        },events::add);
        String line;
        while((line=in.readLine())!=null){
            JSONObject q=new JSONObject(line),out=new JSONObject();
            String op=q.getString("op");
            if(op.equals("events")){
                JSONArray all=new JSONArray();
                JSONArray next;
                while((next=events.poll())!=null)for(int i=0;i<next.length();i++)all.put(next.get(i));
                out.put("value",all);
            }else{
                CountDownLatch latch=new CountDownLatch(1);
                bridge.request("w1",op,q.getJSONObject("data").toString(),(value,error)->{
                    try{
                        if(error!=null)out.put("error",error);
                        else out.put("value",value==null?JSONObject.NULL:value);
                    }catch(Exception ex){throw new RuntimeException(ex);}
                    finally{latch.countDown();}
                });
                if(!latch.await(20,TimeUnit.SECONDS))throw new IOException("timeout");
            }
            System.out.println(out);
        }
        bridge.close();
        System.exit(0);
    }
}
