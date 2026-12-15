package app.modelhub;

import java.io.*;
import java.net.*;
import java.nio.charset.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.regex.*;
import okhttp3.*;
import org.json.JSONObject;

/** Public news only. No app headers, cookies, account secrets or HTTP fallback. */
final class NewsHttp {
    private static final int MAX = 6 * 1024 * 1024;
    private static final Pattern CHARSET = Pattern.compile("(?i)charset\\s*=\\s*['\"]?([a-z0-9._-]+)");
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false).followSslRedirects(false)
        .connectTimeout(7,TimeUnit.SECONDS)
        .dns(host -> {
            try {
                return Arrays.asList(Http.resolvedPinned(host));
            } catch (UnknownHostException e) {throw e;}
            catch (Exception e) {throw new UnknownHostException("来源地址不可用");}
        }).build();

    static String decode(byte[] raw, String type) {
        String head = new String(raw,0,Math.min(4096, raw.length), StandardCharsets.ISO_8859_1);
        Matcher m = CHARSET.matcher(type + " " + head);
        Charset charset = StandardCharsets.UTF_8;
        if (m.find()) {
            String id=m.group(1);
            if(id.equalsIgnoreCase("gbk")||id.equalsIgnoreCase("gb2312"))id="GB18030";
            try {charset=Charset.forName(id);} catch(IllegalArgumentException ignored){}
        }
        if (raw.length >= 3 && raw[0]==(byte)239 && raw[1]==(byte)187 && raw[2]==(byte)191)
            return new String(raw,3,raw.length-3,StandardCharsets.UTF_8);
        return new String(raw,charset);
    }

    static String get(String url, int timeout) throws Exception {
        long start=System.nanoTime();
        int limit=Math.max(1000,Math.min(timeout,30000));
        Set<String> visited = new HashSet<>();
        for(int hop=0;hop<=5;hop++){
            String problem=Http.hostProblem(url,false);
            if(problem!=null)throw new IllegalArgumentException(problem);
            if(url.contains("{{secret:") || !visited.add(url))throw new IOException("来源地址无效或重复跳转");
            HttpUrl target=HttpUrl.get(url);
            if(!target.isHttps() || !target.username().isEmpty() || !target.password().isEmpty()
                    || Http.hostProblem(target.toString(),false)!=null)throw new IOException("来源地址不可用");
            Request request = new Request.Builder().url(target)
                .header("User-Agent","Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")
                .header("Accept","text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/xml,text/plain;q=0.8")
                .build();
            long left=limit-TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start);
            if(left<1)throw new SocketTimeoutException();
            Call call=CLIENT.newCall(request);
            call.timeout().timeout(left,TimeUnit.MILLISECONDS);
            try(Response response=call.execute()){
                if(response.isRedirect()){
                    String to=response.header("Location");
                    HttpUrl next=to==null?null:target.resolve(to);
                    if(next==null||!next.isHttps())throw new IOException("原站跳转到不支持的地址");
                    url=next.toString();
                    continue;
                }
                int status=response.code();
                JSONObject out=new JSONObject().put("url",url).put("status",status);
                if(!response.isSuccessful()||response.body()==null)return out.put("body","").toString();
                String type=response.header("Content-Type","");
                if(!type.isEmpty() && !type.toLowerCase(Locale.ROOT).matches("^(text/.*|application/[^;]*(?:xml|json)(?:;.*)?)$"))
                    throw new IOException("这个链接不是可阅读的网页");
                InputStream in=response.body().byteStream();
                ByteArrayOutputStream buf=new ByteArrayOutputStream(32768);
                byte[] block=new byte[16384];
                for(int n;(n=in.read(block))!=-1;){
                    if(buf.size()+n>MAX)throw new IOException("原文页面过大，请用浏览器打开");
                    buf.write(block,0,n);
                }
                return out.put("bytes",buf.size()).put("body",decode(buf.toByteArray(),type))
                    .put("ms",TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)).toString();
            }
        }
        throw new IOException("原站跳转次数过多");
    }
}
