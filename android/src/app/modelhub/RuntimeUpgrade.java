package app.modelhub;

import java.io.*;
import java.util.UUID;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/**
 * In-place DSH engine upgrade. Keep the Ubuntu installation (including /root,
 * workspaces and user packages). Only the exact upstream engine paths may move.
 * See DSH Go v2.3.3 EngineUpgrade.kt and RuntimeUpgradeCompatibility.kt.
 */
final class RuntimeUpgrade {
    static final int MISSING=0, DIR=1, FILE=2, OTHER=3;
    interface Storage {
        int kind(File file) throws IOException; // lstat, including dangling links
        void rename(File from,File to) throws IOException;
        void syncDir(File directory) throws IOException;
    }
    private static final String[] PATHS={
        "opt/dsh","opt/node","opt/dsh-go","etc/dsh-app","etc/profile.d/dsh-app.sh",
        "usr/local/lib/node_modules/pnpm","usr/local/bin/dsh","usr/local/bin/node",
        "usr/local/bin/npm","usr/local/bin/npx","usr/local/bin/corepack",
        "usr/local/bin/pnpm","usr/local/bin/pnpx","usr/local/bin/pn","usr/local/bin/pnx"
    };
    private static final String MARKER=".lingda-ready", JOURNAL=".lingda-upgrade";
    private final File base,root,pending;
    private final JSONObject config;
    private final Storage fs;

    RuntimeUpgrade(File root,JSONObject config,Storage storage){
        this.root=root;
        this.base=root.getParentFile();
        this.pending=new File(base,"engine.pending");
        this.config=config;
        this.fs=storage;
    }
    private static void require(boolean ok) throws IOException {
        if(!ok)throw new IOException("Linux 环境与升级清单不匹配，已保留原有数据");
    }
    // Validate every parent with lstat. Many of the leaves are absolute guest symlinks.
    private File entry(File dir,String relative)throws IOException {
        require(fs.kind(dir)==DIR);
        String[] parts=relative.split("/");
        for(int i=0;i<parts.length-1;i++){
            dir=new File(dir,parts[i]);
            require(fs.kind(dir)==DIR);
        }
        return new File(dir,parts[parts.length-1]);
    }
    private String read(File file)throws IOException {
        require(fs.kind(file)==FILE && file.length()<=65536);
        byte[] bytes=new byte[(int)file.length()];
        try(DataInputStream in=new DataInputStream(new FileInputStream(file))){
            in.readFully(bytes);
            require(in.read()==-1);
        }
        return new String(bytes,UTF_8).trim();
    }
    private void writeNew(File file,String value)throws IOException{
        require(file.createNewFile());
        try(FileOutputStream out=new FileOutputStream(file)){
            out.write(value.getBytes(UTF_8));
            out.getFD().sync();
        }
    }
    private void move(File from,File to)throws IOException{
        fs.rename(from,to);
        fs.syncDir(to.getParentFile());
        if(!from.getParentFile().equals(to.getParentFile()))fs.syncDir(from.getParentFile());
    }
    interface ResolverAssets { InputStream open(String name) throws IOException; }

    // The v1 profile guard resolves every core declaration including disabled
    // providers. r17 omits one optional dependency. Add its verified manifests
    // to the engine only, including on upgrades from the same r17 build.
    synchronized void completePluginResolver(ResolverAssets assets) throws IOException {
        if(!ready() || !"r17-dsh0.3.0-rc.2-node24.22.3-ubuntu24.04.5-f14c19342b3b".equals(config.opt("version")))return;
        File dir=entry(root,"opt/dsh/node_modules/@deepseek-ai/dsh-cua-macos");
        if(fs.kind(dir)!=MISSING)return;
        File scope=dir.getParentFile(),tmp=new File(scope,".lingda-resolver-"+UUID.randomUUID());
        File lib=new File(tmp,"lib"),module=new File(lib,"index.js"),manifest=new File(tmp,"package.json");
        require(tmp.mkdir());
        try{
            require(lib.mkdir());
            for(File out:new File[]{module,manifest}){
                require(out.createNewFile());
                try(InputStream in=assets.open(out.getName());FileOutputStream file=new FileOutputStream(out)){
                    byte[] buf=new byte[8192];
                    int total=0;
                    for(int n;(n=in.read(buf))!=-1;){total+=n;require(total<=65536);file.write(buf,0,n);}
                    require(total>0);
                    file.getFD().sync();
                }
            }
            fs.syncDir(lib);fs.syncDir(tmp);
            if(fs.kind(dir)==MISSING)move(tmp,dir);
        }finally{
            if(fs.kind(tmp)==DIR){module.delete();manifest.delete();lib.delete();tmp.delete();}
        }
    }
    boolean ready(){
        try{
            return config!=null && fs.kind(pending)==MISSING && fs.kind(root)==DIR
                && config.getString("version").equals(read(new File(root,MARKER)));
        }catch(Exception ignored){return false;}
    }
    private void checkPlan(JSONObject plan)throws Exception{
        require(plan.getInt("schema")==1 && plan.getString("baseId").matches("[a-f0-9]{64}")
            && plan.getString("ubuntuVersion").equals("24.04.5"));
        JSONArray paths=plan.getJSONArray("paths");
        require(paths.length()==PATHS.length);
        for(int i=0;i<PATHS.length;i++)require(PATHS[i].equals(paths.getString(i)));
    }
    private String checkRuntime(File dir)throws Exception{
        JSONObject meta=new JSONObject(read(entry(dir,"etc/dsh-app/runtime.json")));
        JSONObject plan=meta.getJSONObject("upgrade");
        checkPlan(plan);
        require(meta.getString("abi").equals(config.getString("abi"))
            && plan.getString("baseId").equals(config.getJSONObject("upgrade").getString("baseId")));
        // /etc/os-release itself is a symlink in the bundled rootfs.
        String release="\n"+read(entry(dir,"usr/lib/os-release")).replace("\"","").replace("\r","")+"\n";
        require(release.contains("\nID=ubuntu\n") && release.contains("\nVERSION_ID=24.04\n"));
        return meta.getString("runtimeVersion");
    }
    boolean needsUpgrade()throws Exception{
        checkPlan(config.getJSONObject("upgrade"));
        require("arm64-v8a".equals(config.getString("abi")));
        if(fs.kind(root)==MISSING)return false;
        String marker=read(entry(root,MARKER));
        String installed=checkRuntime(root);
        // Builds up to r15 created a zero-byte marker.
        require(marker.isEmpty() || marker.equals(installed));
        return true;
    }
    File activate(File stage)throws Exception{
        require(stage.getParentFile().equals(base) && fs.kind(pending)==MISSING);
        boolean upgrade=needsUpgrade();
        String version=config.getString("version");
        require(!version.isEmpty() && version.equals(checkRuntime(stage)));
        int mask=0;
        for(int i=0;i<PATHS.length;i++){
            require(fs.kind(entry(stage,PATHS[i]))!=MISSING);
            if(upgrade && fs.kind(entry(root,PATHS[i]))!=MISSING)mask|=1<<i;
        }
        writeNew(new File(stage,MARKER),version);
        if(!upgrade){
            fs.syncDir(stage);
            move(stage,root);
            return null;
        }
        writeNew(new File(stage,JOURNAL),new JSONObject().put("version",version).put("original",mask).toString());
        fs.syncDir(stage);
        // Publishing the verified tree is the commit point. Normal staging cleanup
        // must never remove this directory. Resume before the engine can launch.
        move(stage,pending);
        return recover();
    }
    File recover()throws Exception{
        if(fs.kind(pending)==MISSING)return null;
        checkPlan(config.getJSONObject("upgrade"));
        JSONObject journal=new JSONObject(read(entry(pending,JOURNAL)));
        String version=journal.getString("version");
        int mask=journal.getInt("original");
        require(mask>=0 && mask<(1<<PATHS.length) && !version.isEmpty());
        File next=new File(pending,MARKER),current=entry(root,MARKER);
        require(fs.kind(current)==FILE);
        require(version.equals(read(fs.kind(next)==MISSING?current:next)));
        File metadata=fs.kind(entry(pending,"etc/dsh-app"))==MISSING?root:pending;
        require(version.equals(checkRuntime(metadata)));
        // Backups use fixed indexes, never a path taken from the writable guest.
        // Validate the entire journal before resuming any move. Each entry has
        // three valid states: untouched, parked, or switched.
        for(int i=0;i<PATHS.length;i++){
            boolean src=fs.kind(entry(pending,PATHS[i]))!=MISSING;
            boolean dst=fs.kind(entry(root,PATHS[i]))!=MISSING;
            boolean backup=fs.kind(new File(pending,".old-"+i))!=MISSING;
            boolean original=(mask&(1<<i))!=0;
            if(!src)require(dst && backup==original);
            else if(backup)require(original && !dst);
            else require(dst==original);
        }
        for(int i=0;i<PATHS.length;i++){
            File src=entry(pending,PATHS[i]),dst=entry(root,PATHS[i]),backup=new File(pending,".old-"+i);
            boolean original=(mask&(1<<i))!=0;
            if(fs.kind(src)!=MISSING){
                if(original && fs.kind(backup)==MISSING)move(dst,backup);
                require(fs.kind(dst)==MISSING && (fs.kind(backup)!=MISSING)==original);
                move(src,dst);
            }
            require(fs.kind(dst)!=MISSING && (fs.kind(backup)!=MISSING)==original);
        }
        require(version.equals(checkRuntime(root)));
        if(fs.kind(next)!=MISSING)move(next,current);
        File retired=new File(base,"unpacking-"+UUID.randomUUID());
        move(pending,retired);
        return retired;
    }
}
