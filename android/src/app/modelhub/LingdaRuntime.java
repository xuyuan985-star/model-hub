package app.modelhub;

import android.system.Os;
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
    private volatile String phase="";
    private volatile boolean closed;
    private final WorkHost host;
    private final boolean remoteBundled;
    private final WorkVoice voice;
    LingdaRuntime(MainActivity a) {
        app=a;
        host=new WorkHost(new RemoteLink(a,this));
        boolean included=false;
        try(InputStream test=a.getAssets().open("runtime/lingda-remote")){included=true;}catch(IOException ignored){}
        remoteBundled=included;
        voice=new WorkVoice(a);
        base=new File(a.getFilesDir(),"lingda");
        root=new File(base,"linux-r15");
        tmp=new File(a.getCacheDir(),"work-tmp");
        JSONObject info=null;
        try (InputStream in=a.getAssets().open("runtime/lingda.json")) {
            info=new JSONObject(read(in,65536));
        } catch(Exception ignored) {}
        config=info;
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
            return new JSONObject().put("bundled",config!=null).put("ready",ready())
                .put("phase",phase).put("remote",host.remote()).put("pairing",host.connection()).put("plugins",host.active())
                .put("relayReady",remoteBundled).put("relaySaved",host.link.paired()).put("relayAuto",host.link.auto())
                .put("offlineVoice",voice.offline.bundled).put("voice",voice.available()).toString();
        } catch(Exception ignored) {return "{}";}
    }
    private boolean ready(){return config!=null && new File(root,".lingda-ready").isFile();}
    void pause(){voice.pause();}
    void close() { closed=true; worker.shutdownNow(); voice.close(); host.close(); }
    void request(String id,String op,String args) {
        if (closed || id==null || !id.matches("w[0-9]+") || op==null || args==null || args.length()>65536) return;
        if ("voice".equals(op)) {app.runOnUiThread(()->voice.run(id,args,this));return;}
        worker.execute(()->{
            try {
                JSONObject data=new JSONObject(args);
                Object value;
                switch(op){
                    case "relay":
                        if(!remoteBundled)throw new WorkError("此安装包未包含 DSH Remote");
                        if(!ready()&&"inspect".equals(data.optString("action")))install();
                        value=host.relay(data);break;
                    case "setup":
                        if(!ready()) install();
                        value=run("version",""); break;
                    case "linux_text": value=run(data.getString("mode"),data.optString("text")); break;
                    case "textPlugin": value=installTextPlugin();break;
                    case "pluginsStart": value=host.start(this);break;
                    case "pluginsStop": host.stop();value="已停止";break;
                    default: value=host.handle(op,data,app);
                }
                reply(id,value,null);
            } catch(Exception e) {
                String err=e instanceof WorkError?e.getMessage():"操作未完成，请检查工作环境或连接";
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
    private void install() throws Exception {
        if(config==null) throw new WorkError("当前版本没有打包 Linux 环境");
        if(app.getFilesDir().getUsableSpace()<1600L*1024*1024) throw new WorkError("请预留至少 1.6 GB 空间");
        base.mkdirs();
        File stage=new File(base,"unpacking-"+UUID.randomUUID());
        if(!stage.mkdir()) throw new IOException();
        phase="正在准备 Linux";
        Map<File,String> links=new LinkedHashMap<>();
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try {
            try (DigestInputStream packed=new DigestInputStream(app.getAssets().open("runtime/linux.ldx.gz"),hash);
                 DataInputStream in=new DataInputStream(new BufferedInputStream(new GZIPInputStream(packed,131072),131072))) {
                if(in.readInt()!=0x4c445831) throw new IOException();
                byte[] buf=new byte[65536];
                long total=0;
                for(int type;(type=in.readUnsignedByte())!=0;){
                    if(closed)throw new InterruptedIOException();
                    int mode=in.readUnsignedShort(),len=in.readUnsignedShort(),linkLen=in.readUnsignedShort(),n=in.readInt();
                    String name=string(in,len),target=string(in,linkLen);
                    if(name.isEmpty()||name.startsWith("/")||("/"+name+"/").contains("/../")||n<0)throw new IOException();
                    File file=new File(stage,name);
                    if(type==1) { file.mkdirs();continue;}
                    file.getParentFile().mkdirs();
                    if(type==2){ links.put(file,target); continue; }
                    if(type!=3)throw new IOException();
                    total+=n;
                    try(OutputStream out=new FileOutputStream(file)){
                        while(n>0){int k=Math.min(n,buf.length);in.readFully(buf,0,k);out.write(buf,0,k);n-=k;}
                    }
                    Os.chmod(file.getPath(),0600|(mode&0100));
                    phase="已展开 "+(total>>20)+" MB";
                }
                if(in.read()!=-1) throw new IOException();
            }
            StringBuilder hex=new StringBuilder();
            for(byte b:hash.digest())hex.append(Integer.toHexString(256+(b&255)).substring(1));
            if(!config.getString("sha256").equals(hex.toString()))throw new WorkError("Linux 资源校验失败");
            for(String name:new String[]{"root/.l2s","root/workspace","var/lib/dsh-app/empty","var/lib/dsh-app/shm","tmp"})
                new File(stage,name).mkdirs();
            for(Map.Entry<File,String> e:links.entrySet()) Os.symlink(e.getValue(),e.getKey().getPath());
            if(!new File(stage,".lingda-ready").createNewFile()||!stage.renameTo(root)) throw new IOException();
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
        tmp.mkdirs();
        JSONArray argv=config.getJSONArray("argv");
        List<String> args=new ArrayList<>();
        for(int i=0;i<argv.length();i++){
            String a=argv.getString(i);
            if("{GUEST_ENV}".equals(a)){ if(port==0) break; continue; }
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
    /** Only the bundled, fixed-name plugin can be installed from an offline directory. */
    private Object installTextPlugin()throws Exception{
        if(!ready() || android.os.Build.VERSION.SDK_INT<26)throw new WorkError("请先准备 Linux");
        if(host.active())host.stop();
        String guest="/root/.dsh/dsh-go/plugins/local-lingda-text";
        File dir=root;
        for(String segment:guest.substring(1).split("/")){
            dir=new File(dir,segment);
            if(!dir.exists()&&!dir.mkdir())throw new WorkError("无法创建插件目录");
            if(!android.system.OsConstants.S_ISDIR(Os.lstat(dir.getPath()).st_mode))throw new WorkError("插件目录无效");
        }
        for(String file:new String[]{"index.js","package.json","cordis.patch.yml"}){
            File temp=File.createTempFile("asset",".tmp",dir);
            try(InputStream in=app.getAssets().open("web/seed/local-lingda-text/"+file);
                OutputStream out=new FileOutputStream(temp)){
                out.write(read(in,32768).getBytes(UTF_8));
            }
            Os.rename(temp.getPath(),new File(dir,file).getPath());
        }
        phase="正在安装灵搭文本插件";
        Process proc=spawn(0,"/usr/local/bin/dsh","plugin","--profile","web","add",guest);
        proc.getOutputStream().close();
        if(!proc.waitFor(75,TimeUnit.SECONDS)){
            proc.destroyForcibly();
            throw new WorkError("插件安装超时，请检查插件列表");
        }
        if(proc.exitValue()!=0)throw new WorkError("灵搭文本安装失败，请检查已安装插件");
        phase="正在启动插件服务";
        return host.start(this);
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
