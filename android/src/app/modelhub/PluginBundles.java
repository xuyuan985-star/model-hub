package app.modelhub;

import app.modelhub.LingdaRuntime.WorkError;
import java.net.SocketTimeoutException;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** One local engine, one activation state. Restarting the engine creates a new Peer. */
final class PluginBundles {
    interface Rpc { Object call(String method, JSONObject args) throws Exception; }
    private final Rpc rpc;
    private final Set<String> restart = new HashSet<>();
    private final Set<String> overridden = new HashSet<>();

    PluginBundles(Rpc rpc) { this.rpc = rpc; }
    boolean needsRestart(String name) { return restart.contains(name); }
    boolean blocked(String name) { return needsRestart(name) || overridden.contains(name); }

    private JSONArray list() throws Exception {
        Object value = rpc.call("pluginManager/listBundles",new JSONObject());
        if (!(value instanceof JSONArray)) throw new WorkError("无法读取插件列表，请检查本机 DSH 版本");
        JSONArray result = new JSONArray();
        JSONArray rows = (JSONArray)value;
        for (int i=0;i<rows.length();i++) {
            JSONObject row = rows.optJSONObject(i);
            // The manager also lists install-on-demand bundles. They are not installed.
            if (row==null || !row.optBoolean("installed") || row.optString("name").isEmpty()) continue;
            String name = row.getString("name");
            JSONObject error = row.optJSONObject("error");
            result.put(new JSONObject().put("name",name).put("enabled",row.optBoolean("enabled"))
                    .put("version",row.optString("version","")).put("description",row.optString("description",""))
                    .put("official",row.optBoolean("official")).put("availability",row.optString("availability","profile"))
                    .put("removable",row.optBoolean("removable")).put("readOnly",!row.isNull("readOnlyReason")
                            && !row.optString("readOnlyReason").isEmpty())
                    .put("restartRequired",needsRestart(name)).put("overridden",overridden.contains(name))
                    .put("errorCode",error==null?"":error.optString("code","unknown")));
        }
        return result;
    }

    private static JSONObject find(JSONArray rows,String name) throws Exception {
        JSONObject selected=null;
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            if(name.equals(row.getString("name"))){
                if(selected!=null)throw new WorkError("存在同名插件，无法确认操作目标");
                selected=row;
            }
        }
        return selected;
    }

    // The caller supplies only a spec. Name and version must come from the signed APK.
    private static JSONObject expected(JSONArray market,String spec) throws Exception {
        for(int i=0;market!=null&&i<market.length();i++){
            JSONObject item=market.optJSONObject(i);
            if(item==null||!spec.equals(item.optString("spec")))continue;
            String name=item.optString("name");
            if(!name.matches("(?:@[a-z0-9._-]+/)?[a-z0-9._-]+")||!spec.startsWith(name+"@"))break;
            String version=spec.substring(name.length()+1);
            if(!version.matches("[0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.+-]+)?"))break;
            return new JSONObject().put("name",name).put("version",version);
        }
        throw new WorkError("请从插件目录选择已核验的版本");
    }

    private Object install(String spec,JSONObject expected) throws Exception {
        String requestId=UUID.randomUUID().toString();
        JSONObject options=new JSONObject().put("enabled",false).put("saveExact",true)
                .put("requestId",requestId).put("expected",expected);
        try{
            return rpc.call("pluginManager/installBundle",new JSONObject().put("spec",spec).put("options",options));
        }catch(SocketTimeoutException timeout){
            // A lost response does not authorize a second installation.
            try {
                Object value=rpc.call("pluginManager/waitForInstall",new JSONObject().put("requestId",requestId));
                if(value instanceof JSONObject)return value;
            } catch(Exception unavailable) { /* The original operation can still finish. */ }
            throw new WorkError("安装结果暂未确认，请稍后刷新已安装列表，避免重复安装");
        }
    }

    JSONArray run(String operation,JSONObject data,JSONArray market) throws Exception {
        if("plugins".equals(operation))return list();
        boolean installing="install".equals(operation), removing="remove".equals(operation);
        String spec=data.optString("spec");
        JSONObject lock=installing?expected(market,spec):null;
        String name=installing?lock.getString("name"):data.optString("name");
        JSONObject current=find(list(),name);
        Object result;
        if(installing){
            if(current!=null)throw new WorkError("插件已经安装，请在已安装列表中查看");
            result=install(spec,lock);
        }else{
            if(current==null)throw new WorkError("插件不在本机已安装列表，请刷新");
            if(current.getBoolean("readOnly"))throw new WorkError("此插件由运行环境管理");
            JSONObject args=new JSONObject().put("name",name);
            if(removing){
                if(!current.getBoolean("removable"))throw new WorkError("此插件不允许卸载");
                result=rpc.call("pluginManager/removeBundle",args);
            }else if("enable".equals(operation)){
                result=rpc.call("pluginManager/setBundleEnabled",args.put("enabled",data.getBoolean("enabled")));
            }else throw new WorkError("不支持此插件操作");
        }
        // RPC's outer ok means the manager answered. ChangeResult.application
        // determines whether pnpm and the subsequent profile update succeeded.
        if(!(result instanceof JSONObject))throw new WorkError("插件没有返回操作结果，请刷新核对");
        JSONObject change=(JSONObject)result;
        String state=change.optString("application");
        if("cancelled".equals(state))throw new WorkError("插件操作已取消");
        if(!"applied".equals(state)&&!"restart-required".equals(state)&&!"overridden".equals(state))
            throw failure(change);
        if("restart-required".equals(state))restart.add(name);
        if("overridden".equals(state))overridden.add(name); else overridden.remove(name);
        JSONArray rows=list();
        JSONObject actual=find(rows,name);
        if(removing?actual!=null:actual==null)throw new WorkError("未能核对插件安装状态，请刷新已安装列表");
        if(installing&&!lock.getString("version").equals(actual.optString("version")))
            throw new WorkError("本机插件版本与目录不符，请勿启用");
        if(!removing && !blocked(name) && actual.getBoolean("enabled")!=(!installing&&data.getBoolean("enabled")))
            throw new WorkError("插件启用状态未更新，请刷新已安装列表");
        return rows;
    }

    // Never send the registry log, filesystem paths or upstream diagnostics to the WebView.
    private static WorkError failure(JSONObject change) {
        JSONObject error=change.optJSONObject("error"), run=change.optJSONObject("packageResult");
        String code=error==null?"":error.optString("code");
        String kind=run==null?"":run.optString("kind");
        JSONArray builds=change.optJSONArray("pendingBuilds");
        if(builds!=null&&builds.length()>0)return new WorkError("插件依赖额外构建脚本，未授权执行");
        if("incompatible-version".equals(code)||"incompatible".equals(kind))
            return new WorkError("插件与本机 DSH 或 Node.js 版本不兼容");
        if("registry".equals(change.optString("failedAt"))||"network".equals(kind)||run!=null&&run.optBoolean("timedOut"))
            return new WorkError("无法从插件源下载此版本，请检查网络连接后重试");
        switch(code){
            case "already-installed":return new WorkError("插件已安装，请刷新已安装列表");
            case "not-bundle":return new WorkError("此版本没有可用的 DSH 插件配置");
            case "not-found":return new WorkError("插件源未提供此版本");
            case "unexpected-package":return new WorkError("下载的包名或版本与插件目录不一致，已停止安装");
            case "bundle-in-use":case "stop-profile":return new WorkError("插件仍在使用，请先结束相关任务");
            case "not-removable":case "management-required":case "unaddressable":return new WorkError("此插件由运行环境管理，不能直接修改");
            default:return new WorkError("插件操作未完成，请刷新已安装列表核对状态");
        }
    }
}
