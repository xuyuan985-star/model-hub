package app.modelhub;

import android.system.Os;
import android.system.OsConstants;
import android.system.ErrnoException;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.GZIPInputStream;
import java.security.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Runs the bundled distribution behind typed AI Work tools. No shell supplied by WebView. */
final class LingdaRuntime {
    private final MainActivity app;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final File base,root,tmp;
    private final JSONObject config;
    private final RuntimeUpgrade engine;
    private static final RuntimeUpgrade.Storage STORAGE=new RuntimeUpgrade.Storage(){
        public int kind(File file)throws IOException{
            try {
                int mode=Os.lstat(file.getPath()).st_mode;
                return OsConstants.S_ISDIR(mode)?RuntimeUpgrade.DIR:
                    OsConstants.S_ISREG(mode)?RuntimeUpgrade.FILE:RuntimeUpgrade.OTHER;
            }catch(ErrnoException e){
                if(e.errno==OsConstants.ENOENT)return RuntimeUpgrade.MISSING;
                throw new IOException(e);
            }
        }
        public void rename(File from,File to)throws IOException{
            try{Os.rename(from.getPath(),to.getPath());}
            catch(ErrnoException e){throw new IOException(e);}
        }
        public void syncDir(File dir)throws IOException{
            try {
                FileDescriptor fd=Os.open(dir.getPath(),OsConstants.O_RDONLY|OsConstants.O_NOFOLLOW,0);
                try{Os.fsync(fd);}finally{Os.close(fd);}
            }catch(ErrnoException e){throw new IOException(e);}
        }
    };
    private static boolean stagingChecked;
    private volatile String phase="";
    private volatile boolean closed;
    private final Object installLock=new Object();
    private boolean installing;          // guarded by installLock
    private Exception installError;      // guarded by installLock
    private long installSeq;             // guarded by installLock
    private volatile int installPercent=-1;
    private volatile String installPhase="";
    private final WorkHost host;
    private final DshRuntimeBridge dshBridge;
    private final boolean remoteBundled;
    private final WorkVoice voice;
    LingdaRuntime(MainActivity a) {
        app=a;
        host=new WorkHost(new RemoteLink(a,this));
        dshBridge=new DshRuntimeBridge(this,a,host);
        boolean included=false;
        try(InputStream test=a.getAssets().open("runtime/lingda-remote")){included=true;}catch(IOException ignored){}
        remoteBundled=included;
        voice=new WorkVoice(a);
        base=new File(a.getFilesDir(),"lingda");
        root=new File(base,"linux-r15"); // Stable installation path, including the user's /root.
        tmp=new File(a.getCacheDir(),"work-tmp");
        JSONObject info=null;
        try (InputStream in=a.getAssets().open("runtime/lingda.json")) {
            info=new JSONObject(read(in,65536));
        } catch(Exception ignored) {}
        config=info;
        engine=new RuntimeUpgrade(root,config,STORAGE);
        worker.execute(this::cleanOldFiles);
    }
    // Remove only obsolete app-owned ASR data and interrupted staging files. Never touch DSH workspaces.
    private void cleanOldFiles(){
        synchronized(LingdaRuntime.class){
            if(stagingChecked)return;
            purgeParts(app.getCacheDir(),"dsh--?[0-9]+[.]ldx[.]gz",false);
            File oldVoice=new File(app.getFilesDir(),"speech-zh-en-1");
            purgeParts(oldVoice,"(encoder|decoder|joiner)[.]onnx|tokens[.]txt|(?:import-|zipformer)-?[0-9]+[.]part",false);
            oldVoice.delete(); // Only succeeds when empty.
            purgeParts(base,"unpacking-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}",true);
            stagingChecked=true;
        }
    }
    private void purgeParts(File folder,String pattern,boolean directories){
        try{
            if(!android.system.OsConstants.S_ISDIR(Os.lstat(folder.getPath()).st_mode))return;
            java.util.regex.Pattern allowed=java.util.regex.Pattern.compile(pattern);
            File[] parts=folder.listFiles((dir,name)->allowed.matcher(name).matches());
            if(parts==null)return;
            for(File part:parts){
                if(directories)removeStage(part);
                else part.delete();
            }
        }catch(Exception ignored){}
    }
    static String read(InputStream in,int limit) throws IOException {
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        byte[] buf=new byte[8192];
        for(int n;(n=in.read(buf))!=-1;) {
            if(out.size()+n>limit) throw new IOException("响应超出大小限制");
            out.write(buf,0,n);
        }
        return new String(out.toByteArray(),UTF_8);
    }
    String state() {
        try {
            return new JSONObject().put("bundled",isBundled()).put("ready",ready())
                .put("phase",phase).put("remote",host.remote()).put("pairing",host.connection()).put("plugins",host.active())
                .put("relayReady",remoteBundled).put("relaySaved",host.link.paired()).put("relayAuto",host.link.auto())
                .put("voice",voice.available()).toString();
        } catch(Exception ignored) {return "{}";}
    }
    boolean ready(){return engine.ready();}
    boolean isBundled(){return config!=null;}
    int installPercent(){return installPercent;}
    String installPhase(){return installPhase;}
    /** Engine spawn started: feeds dsh_state.installPhase while pairing. */
    void markEngineStarting(){
        if(installPercent>=0)return;
        phase="正在启动本机 DSH 引擎";
        installPhase="正在启动本机 DSH 引擎";
    }
    void markEngineIdle(){
        if("正在启动本机 DSH 引擎".equals(installPhase))installPhase="";
        if("正在启动本机 DSH 引擎".equals(phase))phase="";
    }
    void pause(){voice.pause();}
    void close() { closed=true; if(dshBridge!=null)dshBridge.close(); worker.shutdownNow(); voice.close(); host.close(); }
    WorkHost host() { return host; }
    void openDshWeb() { dshBridge.openDshWeb(); }
    void request(String id,String op,String args) {
        if (closed || id==null || op==null || args==null) return;
        if (op.startsWith("dsh_")) {
            if (!id.matches("(?:w|wd)[0-9]+") || args.length()>2097152) return;
            dshBridge.request(id,op,args); return;
        }
        if (!id.matches("w[0-9]+") || args.length()>65536) return;
        if ("voice".equals(op)) {app.runOnUiThread(()->voice.run(id,args,this));return;}
        worker.execute(()->{
            try {
                JSONObject data=new JSONObject(args);
                Object value;
                switch(op){
                    case "relay":
                        if(!remoteBundled)throw new WorkError("此安装包未包含 DSH Remote");
                        if(!ready()&&"inspect".equals(data.optString("action")))ensureInstalled();
                        value=host.relay(data);break;
                    case "setup":
                        if(!ready()) ensureInstalled();
                        value=run("version",""); break;
                    case "linux_text": value=run(data.getString("mode"),data.optString("text")); break;
                    case "textPlugin": value=installBundled(false);break;
                    case "toolboxPlugin": value=installBundled(true);break;
                    case "pluginsStart": value=host.start(this);break;
                    case "pluginsStop": host.stop();value="已停止";break;
                    default: value=host.handle(op,data,app);
                }
                reply(id,value,null);
            } catch(Exception e) {
                String err=e instanceof WorkError?e.getMessage():
                        ("toolboxPlugin".equals(op)||"textPlugin".equals(op))?"无法准备内置插件（"+e.getClass().getSimpleName()+"）":
                        "操作未完成，请检查工作环境或连接";
                android.util.Log.w("Lingda",op+" "+e.getClass().getSimpleName()+" "+e.getStackTrace()[0]);
                reply(id,null,err);
            } finally {phase="";}
        });
    }
    void reply(String id,Object value,String error) {
        if(closed)return;
        try {
            JSONObject res=new JSONObject().put("value",value).put("error",error);
            app.js("window.__workResult && window.__workResult("+JSONObject.quote(id)+","+res+");");
        } catch(Exception ignored) {}
    }
    static final class WorkError extends IOException {WorkError(String s){super(s);}}
    private static String string(DataInputStream in,int size) throws IOException {
        if(size>4096) throw new IOException();
        byte[] b=new byte[size];in.readFully(b);return new String(b,UTF_8);
    }
    /** Unpacks the bundled rootfs once. Concurrent callers wait for the same attempt and reuse its result or failure. */
    void ensureInstalled() throws Exception {
        if(ready())return;
        if(config==null)throw new WorkError("当前版本没有打包 Linux 环境");
        synchronized(installLock){
            if(ready())return;
            if(installing){
                long seq=installSeq;
                boolean interrupted=false;
                while(installing&&installSeq==seq){
                    try{installLock.wait();}catch(InterruptedException e){interrupted=true;}
                }
                if(interrupted)Thread.currentThread().interrupt();
                if(ready())return;
                Exception err=installError;
                if(err!=null)throw err;
                throw new WorkError("Linux 运行环境未就绪，请重试");
            }
            if(closed)throw new WorkError("本机服务已关闭");
            installing=true;
            installSeq++;
            installError=null;
        }
        Exception failure=null;
        try {
            synchronized(LingdaRuntime.class){
                if(!ready()){
                    cleanOldFiles();
                    if(closed)throw new WorkError("本机服务已关闭");
                    File old=engine.recover();
                    if(old!=null)removeStage(old);
                    if(!ready())doInstall();
                }
            }
        } catch(Exception e){
            failure=e;
            throw e;
        } finally {
            synchronized(installLock){
                installError=failure;
                installing=false;
                installPercent=-1;
                installPhase="";
                phase="";
                installLock.notifyAll();
            }
        }
    }
    /** Counts compressed bytes read from the packed asset so the UI can show unpack progress. */
    private static final class CountingInputStream extends FilterInputStream {
        private final long total;
        private long count;
        CountingInputStream(InputStream in,long total){super(in);this.total=total;}
        @Override public int read() throws IOException {
            int b=super.read();
            if(b>=0)count++;
            return b;
        }
        @Override public int read(byte[] b,int off,int len) throws IOException {
            int n=super.read(b,off,len);
            if(n>0)count+=n;
            return n;
        }
        @Override public long skip(long n) throws IOException {
            long s=super.skip(n);
            if(s>0)count+=s;
            return s;
        }
        int percent(){
            if(total<=0)return 0;
            long p=count*100L/total;
            if(p<0)p=0;
            if(p>99)p=99;
            return (int)p;
        }
    }
    private void reportInstallProgress(CountingInputStream counted){
        int pct=counted.percent();
        if(pct!=installPercent){
            installPercent=pct;
            phase=installPhase+" "+pct+"%";
        }
    }
    private void doInstall() throws Exception {
        boolean upgrade;
        try{upgrade=engine.needsUpgrade();}
        catch(Exception e){throw new WorkError("Linux 环境与本次升级不兼容，已保留原有数据");}
        if(app.getFilesDir().getUsableSpace()<1600L*1024*1024) throw new WorkError("请预留至少 1.6 GB 空间");
        base.mkdirs();
        File stage=new File(base,"unpacking-"+UUID.randomUUID());
        if(!stage.mkdir()) throw new IOException("无法创建解压目录");
        installPhase=upgrade?"正在更新本机 DSH 引擎":"正在展开 Linux 运行环境";
        installPercent=0;
        phase=installPhase;
        Map<File,String> links=new LinkedHashMap<>();
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        long packedBytes=config.getLong("bytes");
        try {
            try (CountingInputStream counted=new CountingInputStream(app.getAssets().open("runtime/linux.ldx.gz"),packedBytes);
                 DigestInputStream packed=new DigestInputStream(counted,hash);
                 DataInputStream in=new DataInputStream(new BufferedInputStream(new GZIPInputStream(packed,131072),131072))) {
                if(in.readInt()!=0x4c445831) throw new IOException("Linux 资源格式错误");
                byte[] buf=new byte[65536];
                long total=0;
                for(int type;(type=in.readUnsignedByte())!=0;){
                    if(closed)throw new InterruptedIOException("本机服务已关闭");
                    int mode=in.readUnsignedShort(),len=in.readUnsignedShort(),linkLen=in.readUnsignedShort(),n=in.readInt();
                    String name=string(in,len),target=string(in,linkLen);
                    if(name.isEmpty()||name.startsWith("/")||("/"+name+"/").contains("/../")||n<0)throw new IOException("Linux 资源条目无效");
                    File file=new File(stage,name);
                    if(type==1) { file.mkdirs();continue;}
                    file.getParentFile().mkdirs();
                    if(type==2){ links.put(file,target); continue; }
                    if(type!=3)throw new IOException("Linux 资源类型无效");
                    total+=n;
                    try(OutputStream out=new FileOutputStream(file)){
                        while(n>0){
                            if(closed)throw new InterruptedIOException("本机服务已关闭");
                            int k=Math.min(n,buf.length);in.readFully(buf,0,k);out.write(buf,0,k);n-=k;
                            reportInstallProgress(counted);
                        }
                    }
                    Os.chmod(file.getPath(),0600|(mode&0100));
                    reportInstallProgress(counted);
                }
                if(in.read()!=-1) throw new IOException("Linux 资源末尾格式错误");
            }
            StringBuilder hex=new StringBuilder();
            for(byte b:hash.digest())hex.append(Integer.toHexString(256+(b&255)).substring(1));
            if(!config.getString("sha256").equals(hex.toString()))throw new WorkError("Linux 资源校验失败");
            for(String name:new String[]{"root/.l2s","root/workspace","var/lib/dsh-app/empty","var/lib/dsh-app/shm","tmp"})
                new File(stage,name).mkdirs();
            for(Map.Entry<File,String> e:links.entrySet()) Os.symlink(e.getValue(),e.getKey().getPath());
            if(closed)throw new InterruptedIOException("本机服务已关闭");
            if(upgrade)refreshBundledPlugin();
            File old=engine.activate(stage);
            if(old!=null)removeStage(old);
            android.util.Log.i("Lingda","Linux "+(upgrade?"upgraded ":"installed ")+config.getString("version"));
            installPercent=100;
        } finally { if(stage.exists()) removeStage(stage); }
    }
    private void removeStage(File f) {
        try {
            if(android.system.OsConstants.S_ISDIR(Os.lstat(f.getPath()).st_mode)){
                File[] files=f.listFiles();
                if(files!=null)for(File c:files) removeStage(c);
            }
            f.delete();
        }catch(Exception ignored){}
    }
    private String expand(String s,int port){
        return s.replace("{NATIVE_LIB_DIR}",app.getApplicationInfo().nativeLibraryDir)
            .replace("{ROOTFS}",root.getPath()).replace("{TMP}",tmp.getPath()).replace("{PORT}",""+port);
    }
    Process startRemote()throws Exception{
        if(!ready())throw new WorkError("请先准备本机 Linux");
        File target=new File(root,"tmp/lingda-remote");
        File bin=File.createTempFile("remote-",".tmp",root);
        try{
            try(InputStream in=app.getAssets().open("runtime/lingda-remote");OutputStream out=new FileOutputStream(bin)){
                byte[] buffer=new byte[65536];
                for(int n;(n=in.read(buffer))!=-1;)out.write(buffer,0,n);
            }
            Os.chmod(bin.getPath(),0500);
            Os.rename(bin.getPath(),target.getPath());
            return spawn(0,"/tmp/lingda-remote");
        }finally{bin.delete();}
    }
    File guestRecord(){return new File(root,"tmp/dsh-web.pid");}
    Process spawn(int port,String... command)throws Exception {
        if(!ready())throw new WorkError("请先在工具中准备 Linux");
        if(port>0)try{
            engine.completePluginResolver(name->app.getAssets().open("runtime/resolver/"+name));
        }catch(IOException ignored){android.util.Log.w("Lingda","Plugin configuration unavailable");}
        tmp.mkdirs();
        JSONArray argv=config.getJSONArray("argv");
        List<String> args=new ArrayList<>();
        for(int i=0;i<argv.length();i++){
            String a=argv.getString(i);
            if("{GUEST_ENV}".equals(a)){ if(port==0) break; continue; }
            // PRoot l2s links die when the materialization temp alias is removed: the engine cannot reopen its session log (append gets ENOENT, events stall). Native hard links work here; without them the engine falls back to rename.
            if(port>0 && "--link2symlink".equals(a)) continue;
            args.add(expand(a,port));
        }
        Collections.addAll(args,command);
        ProcessBuilder pb=new ProcessBuilder(args).directory(root);
        Map<String,String> env=pb.environment();
        env.clear();
        JSONObject entries=config.getJSONObject("env");
        for(Iterator<String> it=entries.keys();it.hasNext();){
            String k=it.next();env.put(k,expand(entries.getString(k),port));
        }
        pb.redirectErrorStream(true);
        return pb.start();
    }
    // Update the engine range only on our unmodified v1.0.0 manifest. A user's
    // own plugins and edited copies must remain untouched, even behind links.
    private void refreshBundledPlugin(){
        try{
            File dir=root;
            for(String part:"root/.dsh/dsh-go/plugins/local-lingda-text".split("/")){
                dir=new File(dir,part);
                if(STORAGE.kind(dir)!=RuntimeUpgrade.DIR)return;
            }
            File pkg=new File(dir,"package.json");
            if(STORAGE.kind(pkg)!=RuntimeUpgrade.FILE || pkg.length()>32768)return;
            String text;
            try(InputStream in=new FileInputStream(pkg)){text=read(in,32768).replace("\r\n","\n");}
            StringBuilder digest=new StringBuilder();
            for(byte b:MessageDigest.getInstance("SHA-256").digest(text.getBytes(UTF_8)))
                digest.append(Integer.toHexString(256+(b&255)).substring(1));
            if(!"fd83bd0df3ff17494aadca5d07f0606cf1cfef9e65cf981283e8e43718d219d0".equals(digest.toString()))return;
            File temp=File.createTempFile("manifest-",".tmp",dir);
            try{
                try(InputStream in=app.getAssets().open("web/seed/local-lingda-text/package.json");
                    FileOutputStream out=new FileOutputStream(temp)){
                    out.write(read(in,32768).getBytes(UTF_8));
                    out.getFD().sync();
                }
                Os.rename(temp.getPath(),pkg.getPath());
            }finally{temp.delete();}
        }catch(Exception ignored){android.util.Log.w("Lingda","Skipped optional text plugin update");}
    }
    // Offline sources are fixed in this signed APK. Never accept a path, a
    // package manifest or arbitrary code from a web request. Install through
    // the same web profile as the plugin manager and verify its live inventory.
    private Object installBundled(boolean toolbox)throws Exception{
        if(!ready() || android.os.Build.VERSION.SDK_INT<26)throw new WorkError("请先准备 Linux");
        String name=toolbox?"dsh-go-example-toolbox":"local-lingda-text";
        String title=toolbox?"会话工具箱":"灵搭文本";
        String guest="/root/.dsh/dsh-go/plugins/"+name;
        File dir=root;
        for(String segment:guest.substring(1).split("/"))dir=pluginDir(dir,segment);
        String[] files=toolbox?new String[]{"lib/index.js","LICENSE","package.json","cordis.patch.yml"}:
                new String[]{"index.js","package.json","cordis.patch.yml"};
        // Never overwrite an edited file, or follow a symlink in a user profile.
        Map<File,byte[]> missing=new LinkedHashMap<>();
        for(String file:files){
            File parent=file.startsWith("lib/")?pluginDir(dir,"lib"):dir;
            File dst=new File(parent,new File(file).getName());
            String src;
            try(InputStream in=app.getAssets().open("web/seed/"+name+"/"+file)){src=read(in,65536);}
            int type=STORAGE.kind(dst);
            if(type==RuntimeUpgrade.MISSING)missing.put(dst,src.getBytes(UTF_8));
            else {
                if(type!=RuntimeUpgrade.FILE||dst.length()>65536)throw new WorkError("插件目录存在同名文件，已保留");
                try(InputStream in=new FileInputStream(dst)){
                    if(!src.replace("\r\n","\n").equals(read(in,65536).replace("\r\n","\n")))
                        throw new WorkError("同名插件已被修改，已保留原文件，未安装");
                }
            }
        }
        boolean running=host.active();
        try{
            phase="正在准备"+title;
            // Create the signed files directly with CREATE_NEW instead of
            // requiring link(2). Existing files were compared above.
            for(Map.Entry<File,byte[]> e:missing.entrySet()){
                java.nio.file.Files.write(e.getKey().toPath(),e.getValue(),
                        java.nio.file.StandardOpenOption.CREATE_NEW,java.nio.file.StandardOpenOption.WRITE);
            }
            if(running){phase="正在切换插件服务";host.stop();}
            phase="正在注册"+title;
            Process proc=spawn(0,"/usr/local/bin/dsh","plugin","--profile","web","add",guest);
            try{proc.getOutputStream().close();}catch(IOException ignored){}
            // Drain process output without exposing package logs or blocking the child.
            Thread drain=new Thread(()->{
                try(InputStream in=proc.getInputStream()){
                    byte[] buffer=new byte[2048];
                    while(in.read(buffer)!=-1){}
                }catch(IOException ignored){}
            },"PluginInstallOutput");
            drain.setDaemon(true);drain.start();
            if(!proc.waitFor(75,TimeUnit.SECONDS)){
                proc.destroyForcibly();
                throw new WorkError("插件安装超时，请检查插件列表");
            }
            if(proc.exitValue()!=0)throw new WorkError(title+"注册失败（"+proc.exitValue()+"），请刷新查看");
            phase="正在启动插件服务";
            return host.start(this);
        }catch(Exception e){
            String message=e instanceof WorkError?e.getMessage():phase+"失败（"+e.getClass().getSimpleName()+"）";
            if(running&&!host.active())try{host.start(this);}catch(Exception ignored){
                message+="。服务未恢复，请在管理中重新启动";
            }
            throw new WorkError(message);
        }
    }
    private static File pluginDir(File parent,String child)throws Exception{
        File dir=new File(parent,child);
        if(STORAGE.kind(dir)==RuntimeUpgrade.MISSING&&!dir.mkdir())throw new WorkError("无法创建插件目录");
        if(STORAGE.kind(dir)!=RuntimeUpgrade.DIR)throw new WorkError("插件目录无效");
        return dir;
    }
    private String run(String mode,String input)throws Exception {
        if(input.length()>8192) throw new WorkError("每次最多处理 8192 字");
        String[] command;
        switch(mode){
            case "version":command=new String[]{"/usr/local/bin/node","--version"};break;
            case "count":command=new String[]{"/usr/bin/wc","-lwmc"};break;
            case "unique":command=new String[]{"/usr/bin/sort","-u"};break;
            case "sha256":command=new String[]{"/usr/bin/sha256sum"};break;
            default:throw new WorkError("不支持此工具");
        }
        Process proc=spawn(0,command);
        ScheduledExecutorService timer=Executors.newSingleThreadScheduledExecutor();
        timer.schedule(()->{if(android.os.Build.VERSION.SDK_INT>=26 && proc.isAlive())proc.destroyForcibly();},15,TimeUnit.SECONDS);
        try{
            try(OutputStream out=proc.getOutputStream()){out.write(input.getBytes(UTF_8));}
            String result=read(proc.getInputStream(),65536);
            if(proc.waitFor()!=0||result.isEmpty()) {
                android.util.Log.w("Lingda","runtime exit "+proc.exitValue()+" "+result.substring(0,Math.min(260,result.length())));
                throw new WorkError("Linux 启动失败，请检查系统兼容性");
            }
            if(mode.equals("version")) return "Linux · Node.js "+result.trim();
            if(mode.equals("count"))return "换行 / 单词 / 字符 / 字节\n"+result.trim();
            return result.replaceFirst("\\n$","");
        } finally {timer.shutdownNow();}
    }
}
