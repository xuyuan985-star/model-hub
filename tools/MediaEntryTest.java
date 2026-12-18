package app.modelhub;

import java.io.*;
import java.nio.file.Files;
import java.util.HashSet;
import java.util.Set;
import okhttp3.*;
import okio.Buffer;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Companion of test-work-services.py. All OkHttp requests terminate inside this fixture. */
public final class MediaEntryTest {
    private final File dir;
    private final Set<String> attempts = new HashSet<>();
    private final byte[] image, video;
    private final MediaClient media;
    private int polls, downloads;
    private boolean limit;

    private static void check(boolean ok) { if(!ok)throw new AssertionError("Unexpected synthetic media request"); }

    private MediaEntryTest(File assets,File dir)throws Exception {
        this.dir=dir;
        image=Files.readAllBytes(new File(assets,"icon.png").toPath());
        video=Files.readAllBytes(new File(assets,"fx/idle-shimmer.mp4").toPath());
        media=new MediaClient(new MediaClient.Records(){
            private String rows="[]";
            public String read(){return rows;}
            public boolean write(String data){rows=data;return true;}
        },(id,base)->{
            check(id.startsWith("svc_"));
            check(base.equals("https://api.openai.com/v1")||base.equals("https://api.moonshot.cn/v1"));
            String key=base.contains("openai")?"opaque-image":"opaque-video";
            return Http.serviceKey(new JSONObject().put("base",base).put("key",key).toString(),base);
        },(in,film,size,transfer)->TrialStudio.store(dir,in,film,size,transfer),
           MediaClient.CLIENT.newBuilder().addInterceptor(this::answer).build());
    }

    private Response answer(Interceptor.Chain chain)throws IOException {
        Request r=chain.request();
        String url=r.url().toString();
        String method=r.method();
        Response.Builder b=new Response.Builder().request(r).protocol(Protocol.HTTP_1_1).message("fixture");
        int code=200;
        byte[] raw;
        if(url.startsWith("https://assets.example.org/")){
            check(r.header("Authorization")==null && method.equals("GET"));
            check(url.endsWith("image.png")||url.endsWith("film.mp4"));
            raw=url.endsWith(".mp4")?video:image;
            downloads++;
        }else{
            boolean paint=url.startsWith("https://api.openai.com/v1/");
            check(paint||url.startsWith("https://api.moonshot.cn/v1/"));
            check(("Bearer opaque-"+(paint?"image":"video")).equals(r.header("Authorization")));
            if(method.equals("POST")){
                check(r.body().isOneShot()&&attempts.add(r.header("Idempotency-Key")));
                check(url.endsWith(paint?"/v1/images/generations":"/v1/videos"));
                Buffer buf=new Buffer();r.body().writeTo(buf);
                String text=buf.readUtf8();
                check(text.contains(paint?"paint-1":"film-1")&&text.contains("海上日出"));
                check(!text.contains("opaque-")&&!text.contains("svc_")&&!text.contains("messages"));
                if(limit){
                    code=402;raw="opaque-image".getBytes(UTF_8);
                }else{
                    raw=(paint?"{\"data\":[{\"url\":\"https://assets.example.org/image.png\"}]}":
                         "{\"id\":\"job-831\",\"status\":\"in_progress\",\"progress\":\"43%\"}").getBytes(UTF_8);
                }
            }else if(method.equals("GET")&&url.endsWith("/videos/job-831")){
                polls++;
                raw="{\"id\":\"job-831\",\"status\":\"completed\"}".getBytes(UTF_8);
            }else if(method.equals("GET")&&url.endsWith("/videos/job-831/content")){
                code=302;b.header("Location","https://assets.example.org/film.mp4");raw=new byte[0];
            }else throw new AssertionError("Unknown media path");
        }
        return b.code(code).body(ResponseBody.create(raw,MediaType.get("application/octet-stream"))).build();
    }

    private JSONObject run(JSONObject envelope)throws Exception {
        limit=envelope.getBoolean("limit");
        try{
            JSONObject result=media.run(envelope.getJSONObject("job"),n->{},new MediaClient.Cancel());
            check(!limit);
            return result;
        }catch(MediaClient.Failure denied){
            check(limit&&denied.getMessage().contains("402"));
            return new JSONObject().put("error",denied.getMessage());
        }
    }

    public static void main(String[] args)throws Exception {
        MediaEntryTest test=new MediaEntryTest(new File(args[0]),new File(args[1]));
        PrintWriter output=new PrintWriter(new OutputStreamWriter(System.out,UTF_8),true);
        try(BufferedReader input=new BufferedReader(new InputStreamReader(System.in,UTF_8))){
            for(String line;(line=input.readLine())!=null;){
                String value=test.run(new JSONObject(line)).toString();
                check(!value.contains("opaque-")&&!value.contains("://"));
                output.println(value);
            }
        }
        check(test.attempts.size()==3&&test.polls==1&&test.downloads==2);
    }
}
