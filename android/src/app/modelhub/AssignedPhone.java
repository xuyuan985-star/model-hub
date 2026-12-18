package app.modelhub;

import app.modelhub.phone.core.PhoneToolCatalog;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** A foreground-only subset of the app's existing phone tools. No JS-provided schemas. */
final class AssignedPhone {
    private final JSONObject catalog = new JSONObject();
    private final JSONArray offered = new JSONArray();
    private final Set<String> names = new HashSet<>(), seen = new HashSet<>();

    private static void require(boolean ok) {
        if (!ok) throw new IllegalArgumentException();
    }

    AssignedPhone(JSONArray selected) throws Exception {
        JSONArray all = new JSONObject(PhoneToolCatalog.listJson()).getJSONArray("tools");
        for (int i=0; i<all.length(); i++) {
            JSONObject tool=all.getJSONObject(i), fn=tool.getJSONObject("function");
            String name=fn.getString("name");
            if (!name.matches("apps|open|screen|tap|type|scroll|key|handoff")) continue;
            JSONObject schema=fn.getJSONObject("parameters"), props=schema.getJSONObject("properties");
            props.remove("image");
            props.remove("background");
            if ("open".equals(name)) {
                props.remove("url");
                schema.put("required", new JSONArray().put("app"));
                fn.put("description","在前台打开用户指定的应用，参数为应用名或包名。");
            } else if ("screen".equals(name)) {
                fn.put("description","读当前前台屏幕文字和编号，编号只对这一屏有效。");
            } else if ("apps".equals(name)) {
                schema.put("required", new JSONArray().put("query"));
                fn.put("description","只查询用户点名的一个应用。");
            }
            catalog.put(name,tool);
        }
        for (int i=0; i<selected.length(); i++) {
            String name=selected.getString(i);
            require(catalog.has(name) && names.add(name));
            offered.put(catalog.get(name));
        }
    }

    private JSONObject call(JSONArray calls) throws Exception {
        require(calls.length()==1);
        JSONObject c=calls.getJSONObject(0), fn=c.getJSONObject("function");
        String name=fn.getString("name"), id=c.getString("id");
        require("function".equals(c.opt("type")) && id.matches("[A-Za-z0-9_.:-]{1,128}") &&
                seen.add(id) && catalog.has(name) && fn.opt("arguments") instanceof String);
        String raw=fn.getString("arguments");
        require(raw.length()<=8192);
        JSONObject args=new JSONObject(raw);
        JSONObject schema=catalog.getJSONObject(name).getJSONObject("function").getJSONObject("parameters");
        JSONObject props=schema.getJSONObject("properties");
        JSONArray required=schema.optJSONArray("required");
        for (int i=0; required!=null && i<required.length(); i++)
            require(!args.isNull(required.getString(i)) && !args.getString(required.getString(i)).trim().isEmpty());
        Iterator<String> keys=args.keys();
        while (keys.hasNext()) {
            String key=keys.next();
            JSONObject prop=props.getJSONObject(key);
            String type=prop.getString("type");
            Object arg=args.get(key);
            require(("string".equals(type) && arg instanceof String) ||
                    ("boolean".equals(type) && arg instanceof Boolean) ||
                    ("integer".equals(type) && arg instanceof Integer));
            if (prop.has("enum")) {
                JSONArray allowed=prop.getJSONArray("enum");
                boolean match=false;
                for (int j=0; j<allowed.length(); j++) if (allowed.get(j).equals(arg)) match=true;
                require(match);
            }
        }
        return new JSONObject().put("type","function").put("id",id).put("function",
                new JSONObject().put("name",name).put("arguments",args.toString()));
    }

    void prepare(JSONObject body, JSONArray list) throws Exception {
        require(list.length()>=2);
        String pending=null, name=null;
        for (int i=0; i<list.length(); i++) {
            JSONObject m=list.getJSONObject(i);
            require(m.opt("content") instanceof String);
            String role=m.getString("role");
            if (pending!=null) {
                require("tool".equals(role) && m.length()==4 && pending.equals(m.opt("tool_call_id")) &&
                        name.equals(m.opt("name")));
                pending=null;
            } else if (i>1 && "assistant".equals(role)) {
                require(m.length()==3 || (m.length()==4 && m.opt("reasoning_content") instanceof String));
                JSONObject c=call(m.getJSONArray("tool_calls"));
                pending=c.getString("id");
                name=c.getJSONObject("function").getString("name");
                m.put("tool_calls",new JSONArray().put(c));
            } else {
                require(m.length()==2 && (i==0?"system":"user").equals(role));
            }
        }
        require(pending==null);
        if (offered.length()>0) body.put("tools",offered);
    }

    void accept(JSONObject choice, JSONObject result) throws Exception {
        JSONObject msg=choice.getJSONObject("message");
        require("assistant".equals(msg.opt("role")) && "tool_calls".equals(choice.opt("finish_reason")) &&
                (msg.isNull("content") || msg.opt("content") instanceof String));
        JSONObject c=call(msg.getJSONArray("tool_calls"));
        require(names.contains(c.getJSONObject("function").getString("name")));
        result.put("calls",new JSONArray().put(c));
        if (msg.opt("reasoning_content") instanceof String)
            result.put("reasoning",msg.getString("reasoning_content"));
    }
}
