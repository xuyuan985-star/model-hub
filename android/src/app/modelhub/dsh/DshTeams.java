package app.modelhub.dsh;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** DSH Go 2.3.3 / dsh 0.3.0-rc.2. Teams belong to a root session, not to pluginManager. */
final class DshTeams {
    interface Rpc { Object call(String method, JSONObject args) throws Exception; }
    private final Rpc rpc;
    private final String lead;
    private final Map<String,JSONObject> rows=new HashMap<>(), members=new HashMap<>();
    private final JSONArray roster=new JSONArray();
    private final JSONObject team;
    private final int generation;
    private static Exception problem(String message){ return new IllegalStateException(message); }

    private JSONObject call(String method,JSONObject args)throws Exception{
        Object r=rpc.call(method,args);
        if(!(r instanceof JSONObject))throw problem("团队服务没有有效回执，请刷新");
        return (JSONObject)r;
    }
    private JSONObject board()throws Exception{
        JSONObject res=call("session/projections",new JSONObject().put("request",new JSONObject().put("sessionId",lead)));
        if(!"sequenced".equals(res.opt("kind")))throw problem("无法核对当前对话版本，请重连");
        JSONObject values=res.getJSONObject("values");
        if(!values.isNull("subagent"))throw problem("请从负责人对话管理团队");
        JSONObject mode=values.optJSONObject("agentTeam");
        if(mode==null || !(mode.opt("enabled") instanceof Boolean) || mode.optJSONArray("tasks")==null ||
            values.optJSONArray("subagentCatalog")==null)throw problem("此主机未提供智能体团队，请检查引擎版本");
        return values;
    }
    private static JSONObject values(JSONObject item){
        JSONObject base=item==null?null:item.optJSONObject("projections");
        return base==null?null:base.optJSONObject("values");
    }
    DshTeams(Rpc rpc,String lead,int generation)throws Exception{
        this.rpc=rpc;this.lead=lead;this.generation=generation;
        JSONObject root=board();
        team=root.getJSONObject("agentTeam");
        JSONArray list=call("session/list",new JSONObject().put("_request",new JSONObject())).getJSONArray("items");
        for(int i=0;i<list.length();i++){
            JSONObject row=list.getJSONObject(i);
            String id=row.getString("sessionId");
            if(id.equals(lead) ? row.isNull("parentSessionId") : lead.equals(row.opt("parentSessionId")))rows.put(id,row);
        }
        JSONArray catalog=root.getJSONArray("subagentCatalog");
        for(int i=0;i<catalog.length();i++){
            JSONObject c=catalog.getJSONObject(i);
            if(!"continuable".equals(c.opt("mode")))continue;
            String id=c.getString("id");
            if(lead.equals(id)||id.isEmpty()||members.containsKey(id))continue;
            JSONObject v=values(rows.get(id)), sub=v==null?null:v.optJSONObject("subagent");
            boolean verified=sub!=null&&"continuable".equals(sub.opt("mode"));
            JSONObject member=new JSONObject().put("id",id).put("name",text(c.optString("name",c.optString("label","队友")),96))
                .put("label",text(c.optString("label",""),240)).put("available",verified);
            if(verified){
                if(rows.get(id).opt("running") instanceof Boolean)member.put("running",rows.get(id).getBoolean("running"));
                JSONObject model=selection(id);
                if(model!=null)member.put("model",text(model.optString("model",""),160));
                members.put(id,member);
            }
            roster.put(member);
        }
    }
    private JSONObject selection(String id){
        JSONObject v=values(rows.get(id));
        JSONObject s=v==null?null:v.optJSONObject("modelSelection");
        return s==null?null:s.optJSONObject("next");
    }
    private static String text(String s,int limit){
        String part=s.substring(0,Math.min(s.length(),limit));
        return part.replaceAll("(?i)(?:bearer\\s+|(?:sk|ak)-|\\{\\{secret:)[^\\s,]+","[已隐藏]")+(s.length()>limit?"…":"");
    }
    // Project only display fields. Keep free-form plugin metadata out of WebView callbacks.
    private JSONArray tasks()throws Exception{
        JSONArray out=new JSONArray(),all=team.getJSONArray("tasks");
        for(int i=0;i<all.length();i++){
            JSONObject x=all.getJSONObject(i),item=new JSONObject();
            if("deleted".equals(x.opt("status")))continue;
            for(String key:new String[]{"id","subject","description","ownerName","ownerId","status"}){
                if(x.opt(key) instanceof String)item.put(key,text(x.getString(key),"description".equals(key)?2000:240));
            }
            for(String key:new String[]{"blockedBy","writeScopes","writeScopeWarnings"}){
                JSONArray fields=x.optJSONArray(key),clean=new JSONArray();
                for(int j=0;fields!=null&&j<fields.length();j++){
                    if(fields.opt(j) instanceof String)clean.put(text(fields.getString(j),240));
                }
                if(clean.length()>0)item.put(key,clean);
            }
            if(x.opt("revision") instanceof Number)item.put("revision",x.getInt("revision"));
            if(x.opt("ready") instanceof Boolean)item.put("ready",x.getBoolean("ready"));
            out.put(item);
        }
        return out;
    }
    private JSONObject snapshot()throws Exception{
        JSONObject res=new JSONObject().put("lead",lead).put("generation",generation).put("enabled",team.getBoolean("enabled"))
            .put("members",roster).put("tasks",tasks()).put("damaged",!team.isNull("failure"));
        if(rows.containsKey(lead)&&rows.get(lead).opt("running") instanceof Boolean)res.put("running",rows.get(lead).getBoolean("running"));
        return res;
    }
    private JSONObject log(String id)throws Exception{
        JSONObject address=lead.equals(id)?new JSONObject().put("kind","session").put("sessionId",lead):
            new JSONObject().put("kind","subagent").put("parentSessionId",lead).put("childSessionId",id).put("mode","continuable");
        JSONObject page=call("session/page",new JSONObject().put("request",new JSONObject().put("address",address).put("maxMessages",32)));
        JSONArray records=page.getJSONArray("records"),out=new JSONArray();
        // Forward recent user-visible text only. Never export images, tool IO, private reasoning or raw event data.
        for(int i=records.length()-1;i>=0&&out.length()<40;i--){
            JSONObject e=records.getJSONObject(i).optJSONObject("event");
            if(e==null)continue;
            String type=e.getString("type");
            JSONObject d=e.optJSONObject("data");
            if(d==null)continue;
            if("agent/inbox/spliced".equals(type)){
                JSONArray inserted=d.optJSONArray("inserted");
                for(int j=inserted==null?-1:inserted.length()-1;j>=0&&out.length()<40;j--){
                    JSONObject m=inserted.getJSONObject(j),src=m.optJSONObject("source");
                    if(src==null)continue;
                    String kind=src.optString("kind");
                    if("agent-message".equals(kind)||"subagent-settled".equals(kind)||"user".equals(kind)){
                        String sender=src.optString("senderSessionId","");
                        String who=lead.equals(sender)?"负责人":members.containsKey(sender)?members.get(sender).getString("name"):"队友";
                        boolean notice="subagent-settled".equals(kind);
                        String body=notice?src.optString("stopReason",""):plain(m.optJSONArray("content"),"agent-message".equals(kind));
                        add(out,e,"user".equals(kind)?"我":notice?who+" · 回执":who,body);
                    }
                }
            }else if("assistant/message".equals(type)){
                JSONObject msg=d.optJSONObject("message");
                if(msg!=null)add(out,e,lead.equals(id)?"负责人":members.get(id).getString("name"),plain(msg.optJSONArray("content"),false));
            }else if("turn/end".equals(type)){
                JSONObject reason=d.optJSONObject("reason");
                if(reason!=null)add(out,e,"本轮状态",reason.optString("kind",""));
            }else if("team/mode".equals(type))add(out,e,"团队模式",d.optBoolean("enabled")?"已开启":"已关闭");
        }
        return new JSONObject().put("rows",out).put("more",page.optBoolean("hasMore")||out.length()>=40);
    }
    private static void add(JSONArray a,JSONObject e,String who,String content)throws Exception{
        if(!content.trim().isEmpty())a.put(new JSONObject().put("who",who).put("text",text(content,1600)).put("time",e.optLong("time")));
    }
    private static String plain(JSONArray blocks,boolean relay){
        StringBuilder out=new StringBuilder();
        for(int i=0;blocks!=null&&i<blocks.length()&&out.length()<1600;i++){
            JSONObject b=blocks.optJSONObject(i);
            if(b==null||!"text".equals(b.opt("type")))continue;
            String t=b.optString("text","");
            if(relay && (i==0&&t.startsWith("Agent ")&&t.endsWith("sent a message: ") ||
                i>0&&t.startsWith("Your final answer is delivered automatically")))continue;
            out.append(t);
        }
        return out.toString();
    }
    static final String PLAYBOOK="dsh-agent-team-playbook";
    private static final String PLAYBOOK_VERSION="1.52.15";
    private JSONObject guideStatus()throws Exception{
        Object list=rpc.call("pluginManager/listBundles",new JSONObject());
        if(!(list instanceof JSONArray))throw problem("无法核对协作规程的安装状态");
        JSONArray bundles=(JSONArray)list;
        JSONObject installed=null,info=new JSONObject().put("installed",false).put("ready",false);
        for(int i=0;i<bundles.length();i++){
            JSONObject x=bundles.getJSONObject(i);
            if(!PLAYBOOK.equals(x.opt("name"))||!x.optBoolean("installed"))continue;
            if(installed!=null)throw problem("插件记录冲突，请先在工坊核对");
            installed=x;
        }
        if(installed==null)return info;
        String version=installed.optString("version","");
        info.put("installed",true).put("version",text(version,48)).put("enabled",installed.optBoolean("enabled"));
        if(!PLAYBOOK_VERSION.equals(version))return info.put("issue","插件版本不匹配，暂不调用");
        if(!installed.optBoolean("enabled"))return info.put("issue","请先在插件工坊启用协作规程");
        if(!installed.isNull("error"))return info.put("issue","插件加载失败，请在工坊核对");
        Object methods=rpc.call("commands/list",new JSONObject().put("agentId",lead));
        if(!(methods instanceof JSONArray))throw problem("无法核对协作规程命令");
        JSONArray available=(JSONArray)methods;
        int matches=0;
        for(int i=0;i<available.length();i++){
            JSONObject x=available.getJSONObject(i);
            if(!"atp".equals(x.opt("name")))continue;
            if(!PLAYBOOK.equals(x.opt("definitionId")))return info.put("issue","命令来源不符，已阻止调用");
            matches++;
        }
        return matches==1?info.put("ready",true):info.put("issue","主机未确认命令，请刷新插件状态");
    }
    private JSONObject guide(String action)throws Exception{
        JSONObject status=guideStatus();
        if(!status.getBoolean("ready"))throw problem(status.optString("issue","未安装协作规程"));
        // Exact, read-only subcommands. No user line, attachments or workspace installation.
        String line="guideHelp".equals(action)?"/atp help":"/atp summary";
        JSONObject reply=call("commands/execute",new JSONObject().put("agentId",lead)
            .put("line",line).put("submittedAttachments",new JSONArray())).optJSONObject("result");
        if(reply==null||!"success".equals(reply.opt("kind"))||!(reply.opt("text") instanceof String)
                ||reply.getString("text").trim().isEmpty())throw problem("插件没有返回有效内容，未自动重试");
        return status.put("text",text(reply.getString("text"),6000));
    }
    JSONObject handle(JSONObject args,boolean write)throws Exception{
        String action=args.getString("action");
        if(!write && "board".equals(action))return snapshot();
        String id=args.optString("child",lead);
        if(!id.equals(lead)&&!members.containsKey(id))throw problem("成员已变更，已取消操作，请刷新");
        if(!write && "log".equals(action))return log(id);
        if(id.equals(lead)){
            if(!write&&"guide".equals(action))return guideStatus();
            if(write&&("guideHelp".equals(action)||"guideSummary".equals(action)))return guide(action);
        }
        if(!write)throw problem("操作需要确认");
        if("interrupt".equals(action)&&!id.equals(lead)){
            if(!rows.get(id).optBoolean("running"))throw problem("该队友已停止，请刷新状态");
            JSONObject result=call("subagents/interruptByUser",new JSONObject().put("childSessionId",id));
            if(!Boolean.TRUE.equals(result.opt("accepted")))throw problem("停止请求未被确认，请刷新");
            return new JSONObject().put("accepted",true);
        }
        if(!team.isNull("failure"))throw problem("团队记录异常，只能查看最近的有效状态");
        if("mode".equals(action)&&id.equals(lead)&&args.opt("enabled") instanceof Boolean){
            boolean target=args.getBoolean("enabled");
            if(team.getBoolean("enabled")!=target)
                rpc.call("agentTeams/setEnabled",new JSONObject().put("agentId",lead).put("enabled",target));
            if(board().getJSONObject("agentTeam").getBoolean("enabled")!=target)throw problem("主机未确认团队模式，请刷新");
            return new JSONObject().put("enabled",target);
        }
        if("message".equals(action)&&!lead.equals(id)&&team.getBoolean("enabled")){
            String message=args.getString("text").trim();
            if(message.isEmpty() || message.length()>2000 || message.contains("{{secret:"))throw problem("请检查发给队友的内容");
            JSONObject child=selection(id),root=selection(lead);
            if(child==null||root==null||!child.getString("provider").equals(root.opt("provider")) ||
               !child.getString("model").equals(root.opt("model"))||!child.getString("model").equals(args.opt("model")) ||
               !child.getString("provider").equals(args.opt("provider")))throw problem("队友和当前接口或模型不一致，未发送");
            JSONObject req=new JSONObject().put("requestId",UUID.randomUUID().toString()).put("childSessionId",id)
                .put("delivery","queue").put("content",new JSONArray().put(new JSONObject().put("type","text").put("text",message)));
            JSONObject ack=call("subagents/prompt",new JSONObject().put("request",req));
            if(!(ack.opt("messageId") instanceof String)||ack.getString("messageId").trim().isEmpty())
                throw problem("没有消息回执，请先刷新，勿重复发送");
            return new JSONObject().put("received",true);
        }
        throw problem("当前团队不支持此操作");
    }
}
