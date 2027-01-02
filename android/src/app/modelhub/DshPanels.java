package app.modelhub;

import app.modelhub.LingdaRuntime.WorkError;
import java.net.URLEncoder;
import org.json.JSONArray;
import org.json.JSONObject;

/** Reviewed, on-device dsh-go v1 interactions. Never pass arbitrary URLs, drafts, RPCs,
 * effects or form values from a view back to the host. Revalidate the live contribution
 * and reconstruct the selected action from the current view immediately before invoking. */
final class DshPanels {
    interface Transport { JSONObject request(String path,JSONObject body)throws Exception; }
    private final Transport host;
    private static final String BOOK="dsh-agent-team-playbook", BOX="dsh-go-example-toolbox";
    private static final String CAPS="?v=1&app=2.3.3&locale=zh-CN&surfaces=panels,session.actions,plugin"
            +"&components=stack,text,callout,keyValue,actions,list,metric";
    DshPanels(Transport host){this.host=host;}

    private static WorkError stale(){return new WorkError("插件或面板已变更，请刷新后重新选择");}
    private static WorkError unsupported(){return new WorkError("当前版本无法核对这项插件操作，未执行");}
    private static WorkError uncertain(){return new WorkError("插件未返回兼容的回执，请刷新核对，勿重复操作");}
    private static JSONObject find(JSONArray a,String field,String id)throws Exception{
        for(int i=0;a!=null && i<a.length();i++){
            JSONObject row=a.getJSONObject(i);
            if(id.equals(row.optString(field)))return row;
        }
        return null;
    }

    private static boolean supports(String pkg,String surface,String id){
        if("session.actions".equals(surface))return BOX.equals(pkg)&&"mark".equals(id);
        if(!"panels".equals(surface))return false;
        return BOOK.equals(pkg)&&("playbook".equals(id)||"conflicts".equals(id))
                ||BOX.equals(pkg)&&("picker".equals(id)||"about".equals(id));
    }

    private static JSONArray entries(JSONObject catalog,JSONArray installed)throws Exception{
        JSONArray result=new JSONArray(),plugins=catalog.getJSONArray("plugins");
        for(int i=0;i<plugins.length() && result.length()<80;i++){
            JSONObject p=plugins.getJSONObject(i),c=p.optJSONObject("contributes");
            String pkg=p.getString("pkg"),version=p.optString("version","");
            JSONObject row=find(installed,"name",pkg);
            String required=BOX.equals(pkg)?"0.1.0":BOOK.equals(pkg)?"1.52.15":"";
            String reason="";
            if(required.isEmpty())reason="此插件的面板尚未适配";
            else if(!required.equals(version))reason="已核验版本为 "+required+"，当前版本暂不可操作";
            else if(row==null||!row.optBoolean("enabled"))reason="请先在插件工坊启用";
            else if(row.optBoolean("restartRequired")||row.optBoolean("overridden"))reason="请先重启本机 DSH";
            else if(!version.equals(row.optString("version"))||!row.optString("errorCode").isEmpty()
                    ||!"ok".equals(p.optString("state"))||!p.optBoolean("native"))reason="加载异常或版本不一致，请检查插件工坊";
            JSONObject item=new JSONObject().put("pkg",pkg).put("version",version).put("title",p.optString("title",pkg));
            JSONArray list=new JSONArray();
            for(String surface:new String[]{"panels","session.actions"}){
                JSONArray a=c==null?null:c.optJSONArray(surface);
                for(int j=0;a!=null && j<a.length() && list.length()<12;j++){
                    JSONObject d=a.getJSONObject(j);
                    String id=d.getString("id");
                    JSONArray needs=d.optJSONArray("requires");
                    boolean ok=supports(pkg,surface,id)&&d.optBoolean("ready")&&(needs==null||needs.length()==0);
                    list.put(new JSONObject().put("surface",surface).put("id",id)
                            .put("title",d.optString("title",d.optString("label",id)))
                            .put("usable",ok&&reason.isEmpty()));
                }
            }
            if(list.length()>0||!reason.isEmpty())result.put(item.put("reason",reason).put("entries",list));
        }
        return result;
    }

    // Only fixed (id, value) pairs found in an actual view can be used. No paths,
    // overwrite/backup, config edits, commands or links. Exclude upstream instructions
    // for writing files, which would otherwise appear next to a read-only preview.
    private static void controls(JSONObject node,String panel,JSONArray out,int depth)throws Exception{
        if(depth>8||out.length()>24)throw unsupported();
        String kind=node.getString("type");
        if("stack".equals(kind)){
            JSONArray children=node.getJSONArray("children");
            for(int i=0;i<children.length();i++)controls(children.getJSONObject(i),panel,out,depth+1);
        }else if("actions".equals(kind)||"list".equals(kind)){
            JSONArray items=node.getJSONArray("items");
            for(int i=0;i<items.length();i++){
                JSONObject it=items.getJSONObject(i),spec=it.optJSONObject("action");
                String id=spec==null?it.optString("action"):spec.optString("id");
                String choice="";
                if("picker".equals(panel)&&"use".equals(id)&&spec!=null){
                    choice=spec.getJSONObject("args").getString("id");
                    if(!"daily".equals(choice)&&!"review".equals(choice))continue;
                }else if(!("playbook".equals(panel)&&"open-conflicts".equals(id))
                        &&!("conflicts".equals(panel)&&"reload".equals(id)))continue;
                out.put(new JSONObject().put("id",id).put("choice",choice)
                        .put("title",it.optString("title",it.optString("label",id))));
            }
        }else if(!"text".equals(kind)&&!"callout".equals(kind)&&!"metric".equals(kind)&&!"keyValue".equals(kind)){
            throw new WorkError("面板使用了不支持的组件，请检查插件版本");
        }
    }

    private static JSONObject receipt(String action,JSONObject response)throws Exception{
        JSONArray effects=response.optJSONArray("effects");
        if(response.optInt("v")!=1||response.has("error")||effects==null||effects.length()==0
                ||response.has("pending")||(response.optJSONArray("issues")!=null&&response.getJSONArray("issues").length()>0))throw uncertain();
        JSONObject out=new JSONObject();
        for(int i=0;i<effects.length();i++){
            JSONObject e=effects.getJSONObject(i);
            String type=e.getString("type"),text=e.optString("text","");
            if(out.has(type))throw uncertain();
            if("toast".equals(type)&&!text.isEmpty())out.put(type,text);
            else if("open-conflicts".equals(action)&&"open".equals(type)&&"panel:conflicts".equals(e.optString("page")))out.put(type,"conflicts");
            else if("reload".equals(action)&&"refresh".equals(type)&&"conflicts".equals(e.optString("id")))out.put(type,true);
            else if("use".equals(action)&&"insert".equals(type)&&text.length()<=2000&&!text.trim().isEmpty())out.put(type,text);
            else throw uncertain();
        }
        if(!out.has("use".equals(action)?"insert":"open-conflicts".equals(action)?"open":"reload".equals(action)?"refresh":"toast"))throw uncertain();
        return out;
    }

    JSONObject run(String sid,JSONObject args,boolean act,JSONArray installed)throws Exception{
        JSONObject catalog=host.request("contributions"+CAPS,null);
        if(catalog.optInt("v")!=1||!"0.5.0".equals(catalog.optString("bridge"))||catalog.has("error")
                ||catalog.optString("rev").isEmpty()||catalog.optString("bootRev").isEmpty())
            throw new WorkError("插件桥版本不兼容，请核对 DSH Go 2.3.3 和本机服务");
        String rev=catalog.getString("bootRev")+"/"+catalog.getString("rev");
        JSONArray rows=entries(catalog,installed);
        if(!act&&!args.has("pkg"))return new JSONObject().put("rev",rev).put("bridge",catalog.getString("bridge")).put("plugins",rows);
        String pkg=args.getString("pkg"),id=args.getString("id"),surface=args.getString("surface");
        JSONObject p=find(rows,"pkg",pkg);
        if(p==null||!rev.equals(args.optString("rev"))||!p.getString("version").equals(args.optString("version")))throw stale();
        JSONObject d=find(p.getJSONArray("entries"),"id",id);
        if(d==null||!d.optBoolean("usable")||!surface.equals(d.getString("surface"))||!supports(pkg,surface,id))throw unsupported();
        String action=id;
        JSONObject req=new JSONObject().put("v",1).put("pkg",pkg).put("locale","zh-CN").put("id",id)
                .put("context",new JSONObject()).put("scope",new JSONObject().put("sessionId",sid));
        if("panels".equals(surface)){
            JSONObject page=host.request("views/"+pkg+"/"+id+CAPS+"&sessionId="+URLEncoder.encode(sid,"UTF-8"),null);
            if(page.optInt("v")!=1||!pkg.equals(page.optString("pkg"))||!id.equals(page.optString("id"))
                    ||page.has("error")||page.getJSONArray("issues").length()>0)throw stale();
            JSONArray buttons=new JSONArray();
            controls(page.getJSONObject("view"),id,buttons,0);
            if(!act)return page.put("buttons",buttons);
            action=args.getString("action");
            String choice=args.optString("choice","");
            boolean matched=false;
            for(int i=0;i<buttons.length();i++){
                JSONObject b=buttons.getJSONObject(i);
                if(action.equals(b.getString("id"))&&choice.equals(b.getString("choice")))matched=true;
            }
            if(!matched)throw unsupported();
            req.put("surface","panel").put("action",action)
                    .put("value",choice.isEmpty()?new JSONObject():new JSONObject().put("id",choice));
        }else{
            if(!act||args.has("action")||args.has("choice"))throw unsupported();
            req.put("surface","session.actions");
        }
        try{return receipt(action,host.request("invoke",req));}
        catch(Exception e){throw uncertain();} // Never retry a timed-out mutation.
    }
}
