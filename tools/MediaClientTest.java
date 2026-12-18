package app.modelhub;

import java.io.*;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.*;
import okio.Buffer;
import org.json.*;

/** In-process interception only. No DNS, device, real secrets, network, billing or Android permissions. */
public final class MediaClientTest {
    static final String ROOT="https://api.openai.com/v1",OTHER="https://api.moonshot.cn/v1";
    static final String KEY="opaque-test-value", SID="svc_bound_demo";
    static final String RECORD="{\"base\":\""+ROOT+"\",\"key\":\""+KEY+"\"}";
    static final List<Request> requests=Collections.synchronizedList(new ArrayList<>());
    static final class Journal implements MediaClient.Records {
        String value="[]";
        boolean full;
        public String read(){return value;}
        public boolean write(String s){if(full)return false;value=s;return true;}
    }
    static String scenario="sync";
    static final Journal records=new Journal();
    static int check=0;
    static void ok(boolean yes) { check++; if(!yes)throw new AssertionError("case "+check); }
    interface Run {void go()throws Exception;}
    static void reject(Run f)throws Exception {
        try {f.go();throw new AssertionError("accepted forbidden operation "+check);}
        catch(Exception e){ok(!String.valueOf(e.getMessage()).contains(KEY));}
    }
    static JSONObject args(boolean video,int n)throws Exception{
        String model=video?"film-1":"paint-1";
        JSONObject route=new JSONObject().put("kind",video?"video":"image").put("model",model)
            .put("id",SID).put("base",ROOT).put("format","standard");
        return new JSONObject().put("route",route).put("model",model).put("requestId",String.format(Locale.ROOT,"%032x",n))
            .put("prompt","synthetic scene").put("ratio","1:1");
    }
    static Response mock(Interceptor.Chain chain)throws IOException {
        Request r=chain.request();
        requests.add(r);
        String path=r.url().encodedPath();
        String url=r.url().toString();
        if(r.url().host().equals("assets.example.org")){
            if(r.header("Authorization")!=null)throw new AssertionError("credentials on CDN");
        }else if(!("Bearer "+KEY).equals(r.header("Authorization")))throw new AssertionError("wrong origin auth");
        if(r.method().equals("POST")){
            if(!r.body().isOneShot()||r.header("Idempotency-Key")==null)throw new AssertionError("not one shot");
            Buffer buf=new Buffer();r.body().writeTo(buf);
            if(buf.readUtf8().contains(KEY))throw new AssertionError("credential in body");
        }
        int code=200;
        String value="";
        Response.Builder b=new Response.Builder().request(r).protocol(Protocol.HTTP_1_1);
        if(scenario.equals("limit")){code=402;value=KEY;}
        else if(scenario.equals("outage"))throw new IOException("interrupted");
        else if(scenario.equals("redirect")){
            code=307;b.header("Location","https://assets.example.org/evil");}
        else if(scenario.equals("invalid"))value="{\"id\":\"../other\"}";
        else if(scenario.equals("wrong"))value="{\"id\":\"other\",\"status\":\"completed\"}";
        else if(scenario.equals("terminal"))value="{\"id\":\"v1\",\"status\":\"failed\"}";
        else if(scenario.equals("b64"))value="{\"data\":[{\"b64_json\":\"c3ludGhldGlj\"}]}";
        else if(scenario.equals("private"))value="{\"data\":[{\"url\":\"https://127.0.0.1/bad\"}]}";
        else if(path.endsWith("/videos")||path.endsWith("/videos/tasks"))
            value="{\"id\":\"v1\",\"status\":\"queued\",\"progress\":26}";
        else if(path.endsWith("/v1"))value="{\"id\":\"v1\",\"status\":\"completed\"}";
        else if(path.endsWith("/content")){code=302;b.header("Location","https://assets.example.org/ok.mp4");}
        else if(path.endsWith("/images/generations"))value="{\"data\":[{\"url\":\"https://assets.example.org/a.png\"}]}";
        else if(url.startsWith("https://assets.example.org/"))value="synthetic";
        else throw new AssertionError("unexpected URL "+path);
        return b.code(code).message("simulated").body(ResponseBody.create(value,MediaType.get("application/json"))).build();
    }
    static MediaClient client(){
        return new MediaClient(records,(id,base)->{
            if(id.equals("builtin"))return KEY;
            if(!SID.equals(id))throw new IOException();
            return Http.serviceKey(RECORD,base);
        },(in,video,size,transfer)->{
            String data=LingdaRuntime.read(in,4096);
            if(!data.equals("synthetic"))throw new AssertionError("incorrect stream");
            return new JSONObject().put("name",video?"test.mp4":"test.png");
        },MediaClient.CLIENT.newBuilder().addInterceptor(MediaClientTest::mock).build());
    }
    static JSONObject run(JSONObject args)throws Exception {
        return client().run(args,n->{},new MediaClient.Cancel());
    }
    static String header(String url,String method,String name,String raw){
        return Http.serviceHeader(SID,RECORD,url,method,name,raw);
    }
    static void cancelDuringCreation()throws Exception{
        CountDownLatch reached=new CountDownLatch(1);
        AtomicInteger posts=new AtomicInteger();
        MediaClient.Cancel cancel=new MediaClient.Cancel();
        MediaClient stalled=new MediaClient(records,(id,base)->KEY,
                (in,video,size,transfer)->{throw new AssertionError("saved a cancelled job");},
                MediaClient.CLIENT.newBuilder().addInterceptor(chain->{
                    posts.incrementAndGet();
                    reached.countDown();
                    long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
                    while(!chain.call().isCanceled()&&System.nanoTime()<until){
                        try {Thread.sleep(10);}catch(InterruptedException e){Thread.currentThread().interrupt();throw new IOException();}
                    }
                    if(!chain.call().isCanceled())throw new AssertionError("cancellation not delivered");
                    throw new IOException("cancelled");
                }).build());
        ExecutorService executor=Executors.newSingleThreadExecutor();
        try{
            Future<Boolean> running=executor.submit(()->{
                try{stalled.run(args(true,72),p->{},cancel);return false;}
                catch(IOException e){return cancel.stopped;}
            });
            ok(reached.await(5,TimeUnit.SECONDS));
            cancel.stop();
            ok(running.get(6,TimeUnit.SECONDS));
            reject(()->stalled.run(args(true,72),p->{},new MediaClient.Cancel()));
            ok(posts.get()==1);
        }finally{executor.shutdownNow();}
    }
    static void partialFiles()throws Exception{
        File folder=Files.createTempDirectory("work-media-").toFile();
        try{
            byte[] img=new byte[]{(byte)137,80,78,71,13,10,26,10,0,0,0,13};
            reject(()->TrialStudio.store(folder,new ByteArrayInputStream(img),true,img.length,n->{}));
            reject(()->TrialStudio.store(folder,new ByteArrayInputStream(img),false,img.length+1,n->{}));
            reject(()->TrialStudio.store(folder,new ByteArrayInputStream(new byte[16]),false,16,n->{}));
            reject(()->TrialStudio.store(folder,new ByteArrayInputStream(new byte[3]),false,3,n->{}));
            ok(Objects.requireNonNull(folder.list()).length==0);
        }finally{Files.delete(folder.toPath());}
    }
    public static void main(String[] ignored)throws Exception {
        String h="Bearer {{secret:"+SID+"}}";
        ok(header(ROOT+"/models","GET","Authorization",h).equals("Bearer "+KEY));
        ok(header(ROOT+"/chat/completions","POST","authorization",h).equals("Bearer "+KEY));
        reject(()->header(OTHER+"/models","GET","Authorization",h));
        reject(()->header(ROOT+"/models","POST","Authorization",h));
        reject(()->header(ROOT+"/chat/completions","POST","",h));
        reject(()->header(ROOT+"/models","GET","Authorization",h+"!"));
        ok(Http.serviceProblem("https://127.0.0.1")!=null);
        ok(Http.serviceProblem(ROOT+"?key=secret")!=null);
        ok(Http.serviceProblem("https://example.org")!=null);
        JSONArray old=new JSONArray("[{\"id\":\"a1\",\"providerId\":\"moonshot\"}]");
        ok(Http.legacyMatch(old,"a1",OTHER,false));
        ok(!Http.legacyMatch(old,"a1",ROOT,false));
        ok(Http.legacyMatch(new JSONArray("[{\"id\":\"chat_api\",\"base\":\""+ROOT+"\"}]"),"chat_api",ROOT,true));
        Http direct=new Http(null); // The refusal must happen before key lookup and before any network.
        reject(()->direct.run(new JSONObject().put("method","POST").put("url",ROOT+"/chat/completions")
                .put("body","{{secret:chat_api}}").put("headers",new JSONObject().put("authorization",h))));
        ok(!Http.legacyMatch(old,"a1",OTHER+"/v1",false));
        ok(!Http.legacyMatch(old,"a2",OTHER,false));
        JSONObject sync=args(false,1);
        ok(run(sync).getString("name").equals("test.png")&&requests.size()==2);
        ok(requests.get(0).header("Idempotency-Key").equals(sync.getString("requestId")));
        reject(()->run(sync));
        ok(requests.size()==2);
        scenario="b64";
        ok(run(args(false,2)).getString("name").endsWith("png"));
        scenario="async";
        JSONObject film=args(true,3);
        JSONObject r=run(film);
        ok(r.getString("id").equals("v1")&&r.getInt("percent")==26);
        JSONObject poll=new JSONObject(film.toString()).put("prompt","").put("id","v1");
        ok(run(poll).getString("name").endsWith("mp4"));
        int n=requests.size();
        ok(requests.get(n-3).url().encodedPath().equals("/v1/videos/v1"));
        ok(requests.get(n-2).url().encodedPath().equals("/v1/videos/v1/content"));
        ok(requests.get(n-1).header("Authorization")==null);
        reject(()->run(new JSONObject(poll.toString()).put("id","other")));
        reject(()->run(args(false,3).put("id","v1")));
        reject(()->run(args(true,5).put("id","v1")));
        JSONObject other=args(false,4);
        other.getJSONObject("route").put("base",OTHER);
        reject(()->run(other));
        reject(()->run(args(false,6).put("model","different")));
        reject(()->run(args(false,6).put("prompt","{{secret:chat_api}}")));
        ok(requests.size()==n);
        scenario="wrong";reject(()->run(poll));
        scenario="terminal";ok(run(poll).getBoolean("terminal"));
        int seq=10;
        for(String test:new String[]{"invalid","limit","redirect","outage","private"}){
            scenario=test;
            int before=requests.size();
            JSONObject arg=args(false,seq++);
            reject(()->run(arg));reject(()->run(arg));
            ok(requests.size()==before+1);
        }
        scenario="async";
        JSONObject bundled=args(true,31).put("model","magi-2");
        bundled.remove("route");
        ok(run(bundled).optString("id").equals("v1"));
        ok(requests.get(requests.size()-1).url().toString().equals("https://amr-link.open-design.ai/api/v1/media/videos/tasks"));
        bundled.remove("requestId");
        reject(()->run(bundled));
        ok(run(bundled.put("id","v1")).has("name"));
        MediaClient.Cancel token=new MediaClient.Cancel();
        token.stop();
        int before=requests.size();
        reject(()->client().run(args(true,32),p->{},token));
        records.full=true; reject(()->run(args(false,33)));records.full=false;
        ok(requests.size()==before);
        AtomicInteger accepted=new AtomicInteger();
        ExecutorService workers=Executors.newFixedThreadPool(6);
        List<Future<?>> futures=new ArrayList<>();
        for(int i=0;i<12;i++)futures.add(workers.submit(()->{
            try {if(run(args(true,42)).has("id"))accepted.incrementAndGet();}
            catch(MediaClient.Failure e){if(!e.getMessage().contains("已经提交"))throw new AssertionError(e);}
            catch(Exception e){throw new AssertionError(e);}
        }));
        workers.shutdown();
        for(Future<?> f:futures)f.get();
        ok(accepted.get()==1&&requests.size()==before+1);
        cancelDuringCreation();
        partialFiles();
        ok(!records.value.contains(KEY)&&!records.value.contains("synthetic scene"));
        System.out.println("PASS MediaClient native requests "+check+" checks, including concurrent 12 -> 1 POST, fixed-origin binding, CDN, legacy, resume, quota, in-flight cancellation, partial files");
    }
}
