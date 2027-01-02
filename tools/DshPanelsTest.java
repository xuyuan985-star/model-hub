package app.modelhub;

import org.json.JSONArray;
import org.json.JSONObject;
import app.modelhub.LingdaRuntime.WorkError;

/** Fault injection only. The success path runs against the pinned real plugins in test-playbook.py. */
public final class DshPanelsTest {
    private static void check(boolean ok){if(!ok)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        String pkg="dsh-go-example-toolbox";
        JSONObject action=new JSONObject().put("id","mark").put("label","标记").put("ready",true);
        JSONObject plugin=new JSONObject().put("pkg",pkg).put("version","0.1.0").put("native",true).put("state","ok")
                .put("contributes",new JSONObject().put("session.actions",new JSONArray().put(action)));
        JSONObject catalog=new JSONObject().put("v",1).put("bridge","0.5.0").put("rev","a").put("bootRev","b")
                .put("plugins",new JSONArray().put(plugin));
        JSONObject row=new JSONObject().put("name",pkg).put("enabled",true).put("version","0.1.0");
        JSONArray installed=new JSONArray().put(row);
        int[] invokes={0};
        JSONObject reply=new JSONObject().put("v",1);
        DshPanels panels=new DshPanels((path,body)->{
            if(path.startsWith("contributions?")&&body==null)return catalog;
            if(!"invoke".equals(path))throw new AssertionError();
            check(body.getJSONObject("context").length()==0);
            check(body.getJSONObject("scope").getString("sessionId").equals("unit"));
            check(!body.has("value")&&!body.has("action"));
            invokes[0]++;
            return reply;
        });
        JSONObject request=new JSONObject().put("pkg",pkg).put("version","0.1.0").put("surface","session.actions")
                .put("id","mark").put("rev","b/a").put("draft","never forward");
        catalog.put("bridge","0.6.0");
        try{panels.run("unit",new JSONObject(),false,installed);throw new AssertionError();}
        catch(WorkError expected){check(expected.getMessage().contains("不兼容"));}
        catalog.put("bridge","0.5.0");
        for(int i=0;i<6;i++){
            plugin.put("pkg",i==0?"unknown":pkg).put("version",i==1?"0.1.1":"0.1.0").put("state",i==2?"error":"ok");
            row.put("enabled",i!=3).put("restartRequired",i==4).put("version",i==5?"0.2.0":"0.1.0");
            JSONObject item=panels.run("unit",new JSONObject(),false,installed).getJSONArray("plugins").getJSONObject(0);
            check(!item.getString("reason").isEmpty());
            check(!item.getJSONArray("entries").getJSONObject(0).getBoolean("usable"));
            try{panels.run("unit",request,true,installed);throw new AssertionError();}
            catch(WorkError expected){check(invokes[0]==0);}
        }
        row.put("version","0.1.0");
        for(String kind:new String[]{"command","open","insert","pending","empty"}){
            reply.put("effects","empty".equals(kind)?new JSONArray():new JSONArray().put(new JSONObject().put("type",kind).put("text","unexpected")));
            try{panels.run("unit",request,true,installed);throw new AssertionError();}
            catch(WorkError expected){check(expected.getMessage().contains("回执"));}
        }
        check(invokes[0]==5);
        System.out.println("PASS negative contracts: bridge mismatch, unknown package, changed version, failed/disabled/pending bundle, version drift; no false receipt, context leak or auto-replay");
    }
}
