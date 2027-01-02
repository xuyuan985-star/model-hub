package app.modelhub.dsh;

import org.json.JSONArray;
import org.json.JSONObject;

/** Negative fixtures for DSH host features that cannot safely be induced on a real user profile. */
public final class DshTeamsTest {
    static final class Host implements DshTeams.Rpc {
        String version="1.52.15", source=DshTeams.PLAYBOOK;
        boolean enabled=true,duplicate,ack=true,feature=true;
        int calls=0;
        public Object call(String method,JSONObject args)throws Exception{
            switch(method){
                case "session/projections":
                    JSONObject task=new JSONObject().put("subject","test").put("description","Bearer placeholder")
                        .put("metadata","omit").put("status","pending");
                    JSONObject root=new JSONObject().put("subagentCatalog",new JSONArray());
                    if(feature)root.put("agentTeam",new JSONObject().put("enabled",true).put("tasks",new JSONArray().put(task)));
                    return new JSONObject().put("kind","sequenced").put("values",root);
                case "session/list":return new JSONObject().put("items",new JSONArray());
                case "pluginManager/listBundles":
                    return new JSONArray().put(new JSONObject().put("name",DshTeams.PLAYBOOK).put("version",version)
                        .put("enabled",enabled).put("installed",true));
                case "commands/list":
                    JSONObject command=new JSONObject().put("definitionId",source).put("name","atp");
                    JSONArray rows=new JSONArray().put(command);
                    return duplicate?rows.put(command):rows;
                case "commands/execute":
                    calls++;
                    if(!args.getString("agentId").equals("root")||!args.getString("line").equals("/atp help")||
                            args.getJSONArray("submittedAttachments").length()!=0)throw new AssertionError("arbitrary command");
                    return new JSONObject().put("result",new JSONObject().put("kind",ack?"success":"error").put("text","usage"));
                default:throw new AssertionError(method);
            }
        }
    }
    static void reject(Host host,String action,String why)throws Exception{
        try{
            new DshTeams(host,"root",1).handle(new JSONObject().put("action",action),true);
            throw new AssertionError("expected rejection");
        }catch(IllegalStateException e){
            if(!e.getMessage().contains(why))throw e;
        }
    }
    public static void main(String[] args)throws Exception{
        Host h=new Host();
        h.feature=false;reject(h,"guideHelp","未提供");
        h.feature=true;h.version="1.52.14";reject(h,"guideHelp","版本");
        h.version="1.52.15";h.source="other";reject(h,"guideHelp","来源");
        h.source=DshTeams.PLAYBOOK;h.duplicate=true;reject(h,"guideHelp","未确认");
        h.duplicate=false;h.enabled=false;reject(h,"guideHelp","启用");
        h.enabled=true;reject(h,"install","不支持");
        if(h.calls!=0)throw new AssertionError("unexpected execution");
        h.ack=false;reject(h,"guideHelp","有效内容");
        if(h.calls!=1)throw new AssertionError("retry");
        h.ack=true;
        DshTeams teams=new DshTeams(h,"root",1);
        JSONObject reply=teams.handle(new JSONObject().put("action","guideHelp").put("line","ignored"),true);
        if(!reply.getString("text").equals("usage")||h.calls!=2)throw new AssertionError("ack");
        String text=teams.handle(new JSONObject().put("action","board"),false).toString();
        if(text.contains("placeholder")||text.contains("metadata"))throw new AssertionError("unexpected raw fields");
        System.out.println("PASS JVM fixtures: unsupported host, mismatched version, foreign/duplicate handler, disabled, no writes, failed receipt, no retry, task projection redaction");
    }
}
