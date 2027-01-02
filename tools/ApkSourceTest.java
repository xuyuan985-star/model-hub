package app.modelhub;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Plain JVM loopback. Production never permits HTTP or a private update host. */
public final class ApkSourceTest {
    private static final String TAG="\"same\"";
    private static void require(boolean value) { if (!value) throw new AssertionError(); }

    public static void main(String[] args) throws Exception {
        ApkResume.Sources cold=new ApkResume.Sources(2,false);
        require(cold.next()==0);
        cold.failed(0,false,new SocketTimeoutException());
        require(cold.next()==1);
        cold.failed(1,false,new ApkResume.Mismatch("invalid"));
        require(cold.next()==0);
        cold.failed(0,false,new SocketTimeoutException());
        require(cold.next()==-1 && cold.recoverable());
        ApkResume.Sources trial=new ApkResume.Sources(1,true);
        require(trial.next()==0);
        trial.failed(0,true,new EOFException());
        require(trial.next()==-1);
        ApkResume.Sources rejected=new ApkResume.Sources(2,false);
        for (int i=0;i<2;i++) {
            require(rejected.next()==i);
            try {
                ApkResume.length(i==0?429:416,5,50,-1,null,null,TAG,TAG);
                throw new AssertionError();
            } catch(ApkResume.Mismatch expected) { rejected.failed(i,false,expected); }
        }
        require(rejected.next()==-1 && !rejected.recoverable() && rejected.failure(true).contains("保留"));
        System.out.println("PASS cold timeout yields, one public GET retry, private channel isolation, 429/416 stop");

        byte[] data=new byte[12288];
        new Random(37).nextBytes(data);
        int split=4096;
        List<String> paths=Collections.synchronizedList(new ArrayList<String>());
        AtomicInteger attempts=new AtomicInteger();
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/", exchange -> {
            try {
                String path=exchange.getRequestURI().getPath();
                paths.add(path);
                boolean first=attempts.getAndIncrement()==0;
                String range=exchange.getRequestHeaders().getFirst("Range");
                String validator=exchange.getRequestHeaders().getFirst("If-Range");
                if (!"identity".equals(exchange.getRequestHeaders().getFirst("Accept-Encoding")) ||
                        (first ? range!=null || validator!=null : !("bytes="+split+"-").equals(range) || !TAG.equals(validator))) {
                    exchange.sendResponseHeaders(400,-1);
                    return;
                }
                int offset=first || path.equals("/ignored") ? 0 : split;
                exchange.getResponseHeaders().set("ETag",path.equals("/other")?"\"different\"":TAG);
                if (offset>0) exchange.getResponseHeaders().set("Content-Range",
                        "bytes "+offset+"-"+(data.length-1)+"/"+data.length);
                exchange.sendResponseHeaders(offset==0?200:206,data.length-offset);
                exchange.getResponseBody().write(data,offset,first?split:data.length-offset);
            } finally { exchange.close(); }
        });
        server.start();
        try {
            String[] names={"ignored","other","working"};
            ApkResume.Sources sources=new ApkResume.Sources(names.length,false);
            ByteArrayOutputStream partial=new ByteArrayOutputStream();
            String saved="";
            for(int line;(line=sources.next())>=0;) {
                int before=partial.size();
                HttpURLConnection c=(HttpURLConnection)new URL("http://127.0.0.1:"+server.getAddress().getPort()+"/"+names[line]).openConnection(Proxy.NO_PROXY);
                try {
                    ApkResume.configure(c,before,saved);
                    require(!c.getInstanceFollowRedirects() && c.getConnectTimeout()==8000 && c.getReadTimeout()==15000);
                    c.setReadTimeout(1000);
                    int status=c.getResponseCode();
                    String etag=c.getHeaderField("ETag");
                    ApkResume.length(status,before,data.length,c.getContentLengthLong(),
                            c.getHeaderField("Content-Range"),c.getContentEncoding(),saved,etag);
                    saved=ApkResume.strongTag(etag);
                    try (InputStream stream=c.getInputStream()) {
                        byte[] buf=new byte[1024];
                        for(int n;(n=stream.read(buf))!=-1;)partial.write(buf,0,n);
                    }
                    if(partial.size()!=data.length)throw new EOFException();
                    break;
                } catch(IOException e) {
                    sources.failed(line,partial.size()>before,e);
                } finally { c.disconnect(); }
            }
            require(paths.equals(Arrays.asList("/ignored","/ignored","/other","/working")));
            require(Arrays.equals(partial.toByteArray(),data));
            System.out.println("PASS loopback interrupted at 4096, Range + If-Range, rejected HTTP 200 and changed ETag, valid 206 byte-identical");
        } finally { server.stop(0); }
    }
}
