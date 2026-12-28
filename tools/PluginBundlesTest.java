package app.modelhub;

import app.modelhub.LingdaRuntime.WorkError;
import java.net.SocketTimeoutException;
import java.util.Objects;
import org.json.JSONArray;
import org.json.JSONObject;

/** Local fixture for DSH 2.3.3's pluginManager ChangeResult and listBundles contracts. */
public final class PluginBundlesTest {
    private static final String NAME="@sample/text", SPEC=NAME+"@1.2.3";
    private static final String LOG="private-registry-log";

    private static void eq(Object expected,Object actual){
        if(!Objects.equals(expected,actual))throw new AssertionError(expected+" != "+actual);
    }
    private static JSONObject entry()throws Exception{
        return new JSONObject().put("name",NAME).put("version","1.2.3").put("installed",true)
                .put("enabled",false).put("removable",true);
    }
    private static JSONObject result(String state)throws Exception{
        return new JSONObject().put("application",state);
    }
    private static final class Fixture implements PluginBundles.Rpc {
        final PluginBundles bundles=new PluginBundles(this);
        final JSONArray market=new JSONArray().put(new JSONObject().put("name",NAME).put("spec",SPEC));
        final JSONObject data=new JSONObject().put("spec",SPEC).put("name",NAME).put("enabled",true)
                .put("registry","https://example.invalid").put("approvedBuilds",new JSONArray().put("untrusted"));
        JSONObject response=result("applied"), args;
        JSONArray rows=new JSONArray(), next;
        boolean timeout;
        int mutations, waits;
        String method;
        Fixture()throws Exception{}
        public Object call(String call,JSONObject params)throws Exception{
            if(call.equals("pluginManager/listBundles"))return rows;
            if(call.equals("pluginManager/waitForInstall")){
                waits++;
                eq(args.getJSONObject("options").getString("requestId"),params.getString("requestId"));
            }else{
                mutations++;
                method=call;
                args=params;
                if(timeout)throw new SocketTimeoutException();
            }
            if(next!=null)rows=next;
            return response;
        }
        JSONArray run(String op)throws Exception{return bundles.run(op,data,market);}
        void reject(String op,String fragment)throws Exception{
            try{run(op);}catch(WorkError e){
                eq(true,e.getMessage().contains(fragment));
                eq(false,e.getMessage().contains(LOG));
                return;
            }
            throw new AssertionError("Expected rejection: "+fragment);
        }
    }

    public static void main(String[] args)throws Exception{
        Fixture f=new Fixture();
        f.rows.put(entry().put("installed",false)).put(new JSONObject().put("name","missing-status"));
        eq(0,f.run("plugins").length());
        for(String spec:new String[]{NAME+"@latest",NAME+"@1.2.4","file:/tmp/test","../plugin"}){
            f.data.put("spec",spec);
            f.reject("install","已核验");
        }
        f.data.put("spec",SPEC);
        f.reject("remove","已安装列表");
        eq(0,f.mutations);
        f.next=new JSONArray().put(entry());
        f.timeout=true;
        eq(false,f.run("install").getJSONObject(0).getBoolean("enabled"));
        eq("pluginManager/installBundle",f.method);
        eq(1,f.mutations);
        eq(1,f.waits);
        eq(SPEC,f.args.getString("spec"));
        eq(2,f.args.length());
        JSONObject opts=f.args.getJSONObject("options");
        eq(4,opts.length());
        eq(false,opts.getBoolean("enabled"));
        eq(true,opts.getBoolean("saveExact"));
        eq(NAME,opts.getJSONObject("expected").getString("name"));
        eq("1.2.3",opts.getJSONObject("expected").getString("version"));
        f.reject("install","已经安装");
        eq(1,f.mutations);
        f.timeout=false;
        f.next=new JSONArray().put(entry().put("enabled",true));
        eq(true,f.run("enable").getJSONObject(0).getBoolean("enabled"));
        eq("pluginManager/setBundleEnabled",f.method);
        eq(NAME,f.args.getString("name"));
        eq(true,f.args.getBoolean("enabled"));
        f.data.put("enabled",false);
        f.reject("enable","启用状态未更新");
        f.response=result("overridden");
        eq(true,f.run("enable").getJSONObject(0).getBoolean("overridden"));
        eq(true,f.bundles.blocked(NAME));
        f.response=result("restart-required");
        eq(true,f.run("enable").getJSONObject(0).getBoolean("restartRequired"));
        eq(true,f.bundles.blocked(NAME));
        eq(false,f.bundles.blocked("@sample/other"));
        f.next=new JSONArray();
        eq(0,f.run("remove").length());
        eq("pluginManager/removeBundle",f.method);
        eq(true,f.bundles.needsRestart(NAME));

        f=new Fixture();
        f.rows.put(entry().put("readOnlyReason",LOG).put("error",new JSONObject().put("code","invalid").put("message",LOG)));
        JSONObject row=f.run("plugins").getJSONObject(0);
        eq(false,row.toString().contains(LOG));
        eq("invalid",row.getString("errorCode"));
        eq(true,row.getBoolean("readOnly"));
        f.reject("enable","运行环境");
        f.reject("remove","运行环境");
        f.rows=new JSONArray().put(entry().put("removable",false));
        f.reject("remove","不允许卸载");
        f.rows.put(entry());
        f.reject("remove","同名");
        eq(0,f.mutations);

        f=new Fixture();
        f.response=result("failed").put("packageResult",new JSONObject().put("kind","network").put("stderr",LOG));
        f.reject("install","网络连接");
        f.response=result("failed").put("pendingBuilds",new JSONArray().put("dependency"));
        f.reject("install","未授权");
        f.response=result("failed").put("error",new JSONObject().put("code","incompatible-version").put("message",LOG));
        f.reject("install","不兼容");
        f.response=result("cancelled");
        f.reject("install","已取消");
        f.response=result("unknown");
        f.reject("install","操作未完成");
        f.response=result("applied");
        f.reject("install","未能核对");
        f.next=new JSONArray().put(entry().put("version","1.2.4"));
        f.reject("install","版本与目录不符");
        f=new Fixture();
        f.timeout=true;
        f.response=null;
        f.reject("install","避免重复安装");
        eq(1,f.mutations);
        eq(1,f.waits);
        System.out.println("PASS plugin pins, status checks, read-only guards, restart, timeout and manager failures");
    }
}
