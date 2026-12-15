package app.modelhub;

import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Offline by default. Optionally supply public HTTPS news article URLs as arguments. */
public final class NewsReaderTest {
    public static void main(String[] args) throws Exception {
        String file="news-usage.json";
        if(!WebFiles.readable(file)||!WebFiles.writable(file))throw new AssertionError("translation usage cannot persist");
        String sample="<meta charset=gb2312><p>快讯正文</p>";
        if(!sample.equals(NewsHttp.decode(sample.getBytes("GB18030"),"text/html")))throw new AssertionError("charset");
        String utf8="\ufeff模型新闻";
        if(!"模型新闻".equals(NewsHttp.decode(utf8.getBytes(StandardCharsets.UTF_8),"text/html")))throw new AssertionError("BOM");
        System.out.println("Translation usage and news encoding OK");
        for(String url:args){
            JSONObject data=new JSONObject(NewsHttp.get(url,22000));
            int status=data.getInt("status");
            if(status!=200||data.optInt("bytes")<=0)throw new AssertionError("HTTP "+status);
            System.out.println(new java.net.URI(url).getHost()+" "+status+" "+data.optInt("bytes")+" bytes");
        }
    }
}
