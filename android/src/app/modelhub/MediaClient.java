package app.modelhub;

import java.io.*;
import java.net.Proxy;
import java.net.URI;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import okhttp3.*;
import okio.BufferedSink;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** One provider, one creation attempt. Only GET may be resumed. All response text stays native. */
final class MediaClient {
    static final class Failure extends IOException { Failure(String message){ super(message); } }
    interface Sink { JSONObject save(InputStream in, boolean video, int size, TrialStudio.Transfer transfer) throws Exception; }
    interface Records { String read(); boolean write(String rows); }
    interface Keys { String get(String id, String base) throws Exception; }
    static final class Cancel {
        private volatile Call running;
        volatile boolean stopped;
        void stop() { stopped=true; Call c=running; if(c!=null)c.cancel(); }
        void check() throws IOException { if(stopped)throw new IOException(); }
        Response execute(Call call) throws IOException {
            running=call;
            if(stopped){call.cancel();throw new IOException();}
            return call.execute();
        }
    }

    // No cookies, cookies from WebView, system proxy, retries or credential-bearing redirects.
    static final OkHttpClient CLIENT=new OkHttpClient.Builder()
            .proxy(Proxy.NO_PROXY).dns(Http::lookup).retryOnConnectionFailure(false)
            .followRedirects(false).followSslRedirects(false)
            .connectTimeout(18,TimeUnit.SECONDS).readTimeout(360,TimeUnit.SECONDS)
            .callTimeout(380,TimeUnit.SECONDS).build();
    private static final String AMR="https://amr-link.open-design.ai";
    private static final Pattern MODEL=Pattern.compile("[A-Za-z0-9_\\u3400-\\u9fff][A-Za-z0-9_\\u3400-\\u9fff./:+@-]{0,159}");
    private final Keys keys;
    private final Records records;
    private final Call.Factory calls;
    private final Sink sink;

    MediaClient(Records records, Keys keys, Sink sink, Call.Factory calls) {
        this.records=records;this.keys=keys;this.sink=sink;this.calls=calls;
    }
    private static Failure mismatch(){return new Failure("任务或服务信息不匹配，已停止请求");}

    /** All activities and worker threads serialize the read/check/commit. No prompts or credentials. */
    private static synchronized void record(Records records,String rid,String binding,String id,boolean created)throws Exception {
        JSONArray rows=new JSONArray(records.read());
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            if(!rid.equals(row.getString("r")))continue;
            if(id.isEmpty())throw new Failure("这个生成请求已经提交过，请查询原任务");
            if(!binding.equals(row.getString("b")))throw mismatch();
            if(!created){
                if(!id.equals(row.getString("i")))throw mismatch();
                return;
            }
            if(row.has("i"))throw mismatch();
            row.put("i",id);
            if(!records.write(rows.toString()))throw new Failure("任务编号未保存，未自动重发");
            return;
        }
        if(!id.isEmpty())throw mismatch();
        // Bounded replay window on device. Old conversations never auto-submit missing job ids.
        while(rows.length()>=512)rows.remove(0);
        rows.put(new JSONObject().put("r",rid).put("b",binding));
        if(!records.write(rows.toString()))throw new Failure("无法保存任务编号，未提交生成");
    }

    static boolean validModel(String model){
        return MODEL.matcher(model).matches()&&!model.matches("(?i)^(?:sk-|ak-|bearer).*")&&
                !model.contains("..")&&!model.contains("://");
    }
    JSONObject run(JSONObject args,TrialStudio.Transfer transfer,Cancel cancel)throws Exception {
        String model=args.getString("model"),id=args.optString("id"),rid=args.optString("requestId");
        String ratio=args.optString("ratio","1:1");
        if(!validModel(model)||!ratio.matches("1:1|16:9|9:16"))throw mismatch();
        boolean builtin=!args.has("route");
        JSONObject route=builtin?null:args.getJSONObject("route");
        String service=builtin?"builtin":route.getString("id"),base=builtin?AMR+"/v1":route.getString("base");
        boolean amr=base.equals(AMR+"/v1");
        boolean image;
        if(builtin) {
            image=model.matches("nano-banana-3|seedream-5\\.[05]");
            if(!image&&!model.equals("magi-2"))throw new Failure("创作模型不可用");
        } else {
            if(!service.matches("[A-Za-z0-9_-]{1,64}")||service.matches("builtin|lingda_trial")||
                    Http.serviceProblem(base)!=null||!model.equals(route.getString("model"))||
                    !(amr?"amr":"standard").equals(route.getString("format"))||
                    !route.getString("kind").matches("image|video"))throw mismatch();
            image="image".equals(route.getString("kind"));
        }
        boolean create=id.isEmpty();
        if(!create&&!validId(id))throw mismatch();
        boolean legacy=builtin&&!create&&rid.isEmpty(); // Only status queries for pre-upgrade trial jobs.
        if(!legacy&&!rid.matches("[0-9a-f]{32}"))throw mismatch();
        String target=amr?AMR+"/api/v1/media":base;
        String path=image?"/images/generations":amr?"/videos/tasks":"/videos";
        String status=image&&amr?"/images/tasks":path;
        String binding=service+"|"+base+"|"+model+"|"+(image?"I":"V");
        JSONObject request=null;
        if(create) {
            String prompt=args.optString("prompt").trim();
            if(prompt.isEmpty()||prompt.length()>3500||prompt.contains("{{secret:")||
                    Pattern.compile("(?i)\\b(?:sk-|bearer\\s+)[a-z0-9_-]{8,}").matcher(prompt).find())
                throw new Failure("请使用 1 至 3500 字、不含密钥的描述");
            request=new JSONObject().put("model",model).put("prompt",prompt);
            if(amr&&image)request.put("output",new JSONObject().put("aspect_ratio",ratio).put("resolution","2K"));
            else if(amr){
                if(args.has("duration")&&args.optDouble("duration")!=5)throw new Failure("此接口仅支持 5 秒视频");
                request.put("resolution","1080p").put("ratio",ratio).put("duration",5);
            }else if(image)request.put("n",1);
        }
        cancel.check();
        String key=keys.get(service,base);
        if(!Http.usableKey(key))throw new Failure("服务密钥不可用，请重新选择或导入");
        if(!legacy)record(records,rid,binding,id,false);
        cancel.check();
        JSONObject job=json(target+(create?path:status+"/"+id),request,key,rid,cancel);
        if(job.optJSONObject("data")!=null&&!job.has("id")&&!job.has("status"))job=job.getJSONObject("data");
        String returned=field(job,"id","task_id");
        if(!create&&!returned.isEmpty()&&!id.equals(returned))throw mismatch();
        if(create&&validId(returned)&&!returned.equals(key))id=returned;
        JSONObject current=TrialStudio.progress(job,id);
        if(current.optBoolean("terminal"))return current;
        String state=current.getString("state");
        boolean done=state.matches("success|succeeded|completed|done|finished");
        // Persist a job before downloading. A failed download retries only its status/content.
        if(create&&!id.isEmpty()){
            record(records,rid,binding,id,true);
            if(amr||(!done&&!state.isEmpty())||fileField(job,"url","video_url","image_url","b64_json").isEmpty())return current;
        }
        if(!done&&!state.isEmpty()&&!id.isEmpty())return current;
        String url=fileField(job,"url",image?"image_url":"video_url");
        String b64=image?fileField(job,"b64_json"):"";
        if(!url.isEmpty()||!b64.isEmpty()||done&&!image&&!id.isEmpty()){
            transfer.receiving(-1);
            cancel.check();
            try {
                if(!b64.isEmpty()) {
                    if(b64.length()>32*1024*1024)throw new Failure("作品文件过大");
                    okio.ByteString raw=okio.ByteString.decodeBase64(b64);
                    if(raw==null)throw new Failure("图片数据无效");
                    return sink.save(new ByteArrayInputStream(raw.toByteArray()),false,raw.size(),transfer);
                }
                // The only authenticated content request is constructed here, never read from model or CDN.
                String content=!image&&!id.isEmpty()?target+status+"/"+id+"/content":"";
                boolean ownContent=!content.isEmpty()&&(url.isEmpty()||content.equals(url));
                return download(ownContent?content:url,!image,ownContent?key:null,key,transfer,cancel);
            }catch(Exception e){
                if(id.isEmpty())throw e;
                return current.put("error","作品下载失败，可查询原任务，不会重新生成");
            }
        }
        if(done)throw new Failure("任务已完成，未获取到作品地址");
        if(id.isEmpty())throw new Failure("未获得作品或有效任务编号，未自动重发");
        return current;
    }
    private static boolean validId(String s){return s.matches("[a-zA-Z0-9_-]{1,180}");}
    private static String field(JSONObject obj,String... names){
        for(String n:names)if(obj.opt(n) instanceof String&&!obj.optString(n).isEmpty())return obj.optString(n);
        return "";
    }
    private static String fileField(JSONObject job,String... names){
        for(String key:new String[]{"data","assets","output","result"}){
            JSONArray list=job.optJSONArray(key);
            JSONObject row=list!=null?list.optJSONObject(0):job.optJSONObject(key);
            if(row!=null&&!field(row,names).isEmpty())return field(row,names);
        }
        return field(job,names);
    }

    private JSONObject json(String url,JSONObject data,String key,String rid,Cancel cancel)throws Exception{
        if(Http.hostProblem(url,true)!=null)throw mismatch();
        Request.Builder req=new Request.Builder().url(url).header("Authorization","Bearer "+key).header("Accept","application/json");
        if(data!=null) {
            byte[] buf=data.toString().getBytes(UTF_8);
            req.header("Idempotency-Key",rid).post(new RequestBody(){
                public MediaType contentType(){return MediaType.get("application/json; charset=utf-8");}
                public long contentLength(){return buf.length;}
                public boolean isOneShot(){return true;}
                public void writeTo(BufferedSink out)throws IOException {out.write(buf);}
            });
        }
        try(Response response=cancel.execute(calls.newCall(req.build()))){
            int code=response.code();
            if(!response.isSuccessful()){
                String message=code==401?"密钥验证失败":code==403?"服务未授权":code==402?"额度不足":
                        code==429?"服务限流或额度不足":code>=300&&code<400?"已拒绝携带密钥跳转":
                        code==404?"请核对服务地址与协议":"生成接口请求失败";
                throw new Failure(message+" · HTTP "+code+"，未切换服务或重发");
            }
            if(response.body()==null)throw mismatch();
            return new JSONObject(LingdaRuntime.read(response.body().byteStream(),32*1024*1024));
        }
    }

    private JSONObject download(String url,boolean video,String auth,String key,TrialStudio.Transfer transfer,Cancel cancel)throws Exception{
        for(int hop=0;hop<4;hop++){
            URI uri=new URI(url);
            if(uri.getUserInfo()!=null||uri.getFragment()!=null||url.length()>8192||
                    (key.length()>=8&&url.contains(key))||Http.hostProblem(url,auth!=null)!=null)throw mismatch();
            Request.Builder req=new Request.Builder().url(url);
            if(auth!=null)req.header("Authorization","Bearer "+auth);
            try(Response res=cancel.execute(calls.newCall(req.build()))){
                if(res.isRedirect()){
                    if(res.header("Location")==null)throw mismatch();
                    url=uri.resolve(res.header("Location")).toString();
                    auth=null;
                    continue;
                }
                if(res.code()!=200||res.body()==null)throw new Failure("作品下载失败 · HTTP "+res.code());
                long count=res.body().contentLength();
                if(count>(video?256:24)*1024*1024)throw new Failure("作品文件过大");
                return sink.save(res.body().byteStream(),video,(int)count,transfer);
            }
        }
        throw new Failure("作品地址跳转过多");
    }
}
