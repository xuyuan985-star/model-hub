package app.modelhub;

import java.io.*;
import java.lang.reflect.Field;
import org.json.JSONObject;

/** The actual WorkHost/Peer against a throwaway loopback dsh web. No Android service or phone. */
public final class LivePluginDriver {
    public static void main(String[] args) throws Exception {
        BufferedReader in=new BufferedReader(new InputStreamReader(System.in,"UTF-8"));
        WorkHost host=new WorkHost(null);
        WorkHost.Peer peer=new WorkHost.Peer("http://127.0.0.1:"+Integer.parseInt(args[0]),in.readLine());
        Field local=WorkHost.class.getDeclaredField("local");
        local.setAccessible(true);
        local.set(host,peer);
        String line;
        while((line=in.readLine())!=null){
            JSONObject query=new JSONObject(line),reply=new JSONObject();
            try {
                Object value=host.handle(query.getString("op"),query.getJSONObject("data"),null);
                reply.put("value",value);
            } catch (Exception e) {
                reply.put("error",e instanceof LingdaRuntime.WorkError?e.getMessage():e.getClass().getSimpleName());
            }
            System.out.println(reply);
        }
        System.exit(0);
    }
}
