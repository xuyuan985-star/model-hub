package app.modelhub;

import app.modelhub.LingdaRuntime.WorkError;
import java.net.URLEncoder;
import java.util.Iterator;
import org.json.JSONArray;
import org.json.JSONObject;

/** DSH Go v1 plugin-config. Allow only advertised, ordinary scalar settings.
 * Never expose the full graph, config layers, credential facts or service path. */
final class PluginSettings {
    interface Bridge { JSONObject call(String path, JSONObject body) throws Exception; }
    private final Bridge bridge;
    PluginSettings(Bridge bridge) { this.bridge=bridge; }

    private JSONObject request(String path,JSONObject body) throws Exception {
        JSONObject reply=bridge.call("plugin-config"+path,body);
        if(reply.optInt("v")!=1 || reply.has("error"))throw new WorkError("插件配置协议不兼容，请检查 DSH Go 版本");
        return reply;
    }
    JSONArray entries() throws Exception {
        JSONArray rows=request("",null).getJSONArray("entries"),out=new JSONArray();
        for(int i=0;i<rows.length();i++){
            JSONObject e=rows.getJSONObject(i);
            if(!"plugin".equals(e.opt("kind")) || !e.optBoolean("configurable") ||
                    !"active".equals(e.opt("state")) || e.isNull("bundle"))continue;
            String id=e.getString("entryId");
            if(id.isEmpty() || id.length()>512 || id.equals(".") || id.equals(".."))continue;
            out.put(new JSONObject().put("id",id).put("name",e.getString("bundle"))
                    .put("writable",e.optBoolean("writable")));
        }
        return out;
    }
    private static boolean displayable(String key,Object value,String type) {
        if(!key.matches("[a-zA-Z][a-zA-Z0-9_.-]{0,90}") ||
            key.matches("(?i).*(secret|pass|token|credential|key|auth|cookie|session|command|script|exec|url|header|constructor|prototype).*"))return false;
        if("number".equals(type))return value instanceof Number;
        if("boolean".equals(type))return value instanceof Boolean;
        return "string".equals(type) && value instanceof String && ((String)value).length()<=1024 &&
                !((String)value).matches("(?is).*([Bb]earer\\s|sk-|ak-|\\{\\{secret:).*");
    }
    private JSONObject form(JSONObject raw,String id) throws Exception {
        if(!id.equals(raw.opt("entryId"))||!"plugin".equals(raw.opt("kind")))throw new WorkError("配置目标已变化");
        JSONObject schema=raw.getJSONObject("schema"),refs=schema.getJSONObject("refs");
        JSONObject root=refs.getJSONObject(String.valueOf(schema.get("uid")));
        JSONObject dict=root.optJSONObject("dict"),value=raw.getJSONObject("value"),fields=new JSONObject();
        if(dict!=null && "object".equals(root.opt("type")) && !protectedNode(root)){
            for(Iterator<String> it=dict.keys();it.hasNext()&&fields.length()<48;){
                String k=it.next();
                JSONObject n=refs.optJSONObject(String.valueOf(dict.get(k)));
                if(n==null||protectedNode(n))continue;
                Object v=value.opt(k);
                if(displayable(k,v,n.optString("type")))fields.put(k,v);
            }
        }
        return new JSONObject().put("id",id).put("fields",fields)
                .put("writable",raw.optBoolean("writable")).put("revision",raw.getString("revision"));
    }
    private static boolean protectedNode(JSONObject node) {
        JSONObject m=node.optJSONObject("meta");
        return m!=null && (m.has("role")||m.optBoolean("hidden")||m.optBoolean("disabled"));
    }
    JSONObject edit(JSONObject args,boolean write) throws Exception {
        String id=args.getString("id"),name=args.getString("name");
        JSONArray entries=entries();
        boolean found=false;
        for(int i=0;i<entries.length();i++){
            JSONObject e=entries.getJSONObject(i);
            if(name.equals(e.getString("name"))&&id.equals(e.getString("id"))&&(!write||e.getBoolean("writable")))found=true;
        }
        if(!found)throw new WorkError("该插件没有可用的配置权限");
        String path="/"+URLEncoder.encode(id,"UTF-8").replace("+","%20");
        JSONObject current=form(request(path,null),id);
        if(!write)return current;
        if(!current.optBoolean("writable") || !current.getString("revision").equals(args.opt("revision")))
            throw new WorkError("插件配置已变化，请重新读取");
        String key=args.getString("field");
        Object before=current.getJSONObject("fields").opt(key),next=args.get("value");
        if(before==null || !displayable(key,next,before instanceof String?"string":before instanceof Number?"number":"boolean"))
            throw new WorkError("此字段不可写或值类型不匹配");
        JSONArray ops=new JSONArray().put(new JSONObject().put("op","set")
                .put("path",new JSONArray().put(key)).put("value",next));
        JSONObject changed=form(request(path,new JSONObject().put("revision",current.getString("revision")).put("ops",ops)),id);
        Object actual=changed.getJSONObject("fields").opt(key);
        if(!next.equals(actual) && !(next instanceof Number && actual instanceof Number &&
              ((Number)next).doubleValue()==((Number)actual).doubleValue()))throw new WorkError("未确认配置生效，请重新读取");
        return changed;
    }
}
