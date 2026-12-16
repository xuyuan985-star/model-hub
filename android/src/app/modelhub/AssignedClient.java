package app.modelhub;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.util.Base64;
import java.util.Iterator;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import org.json.JSONArray;
import org.json.JSONObject;

/** One use of a private account route. Only the two pinned loopback origins exist in
 * this build. No generic destination, header, secret lookup or raw reply is bridged. */
final class AssignedClient {
    static final String ACCOUNT="https://127.0.0.1:38118/v2/assigned";
    static final String PROVIDER="https://127.0.0.1:38121/v1";
    private static final String JOURNAL="assigned-jobs.json";
    private static final String CODE="[a-f0-9]{32}";
    private final Store store;
    private final SSLContext tls;
    private final X509Certificate pin;
    private final String session;
    private final Current current;
    interface Current { boolean ok(); }
    static final class Expired extends IOException { }
    static final class Inactive extends IOException { }
    private long deadline;

    AssignedClient(Store store,SSLContext tls,X509Certificate pin,String session,Current current){
        this.store=store;this.tls=tls;this.pin=pin;this.session=session;this.current=current;
    }
    private static void need(boolean ok)throws IOException{if(!ok)throw new IOException();}
    private void check() throws IOException {
        if(!current.ok() || deadline!=0 && System.nanoTime()>=deadline)throw new Inactive();
    }
    private static boolean validModel(String kind,String model){
        return "text".equals(kind)?("mock-dialogue".equals(model)||"mock-dialogue-2".equals(model)):
            "image".equals(kind)?"mock-image".equals(model):"video".equals(kind)&&"mock-video".equals(model);
    }

    private JSONObject exchange(boolean issuer,String path,JSONObject body,String auth,String request) throws Exception{
        check();
        pin.checkValidity();
        String origin=issuer?ACCOUNT:PROVIDER;
        if(issuer)need(("".equals(path)||"/resolve".equals(path))&&session.equals(auth));
        else need(path.matches("/(?:chat/completions|images/generations|videos(?:/[0-9a-f]{32})?)")&&
                  auth.matches("fixture_[a-zA-Z0-9_-]{43}"));
        HttpsURLConnection c=(HttpsURLConnection)new URL(origin+path).openConnection(Proxy.NO_PROXY);
        try{
            c.setSSLSocketFactory(tls.getSocketFactory());
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(3500);
            c.setReadTimeout(6000);
            c.setRequestProperty("Authorization","Bearer "+auth);
            c.setRequestProperty("Accept","application/json");
            c.setRequestProperty("Cache-Control","no-store");
            if(request!=null)c.setRequestProperty("Idempotency-Key",request);
            byte[] bytes=body==null?null:body.toString().getBytes(StandardCharsets.UTF_8);
            if(bytes!=null){
                need(bytes.length<=65536);
                c.setRequestMethod("POST");c.setDoOutput(true);
                c.setRequestProperty("Content-Type","application/json");
                c.setFixedLengthStreamingMode(bytes.length);
            }
            c.connect();
            need(pin.equals(c.getServerCertificates()[0]));
            check();
            if(bytes!=null)try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            if(issuer&&status==401)throw new Expired();
            if(issuer&&(status==403||status==404))throw new Inactive();
            need(status==200);
            check();
            try(InputStream in=c.getInputStream()){
                String raw=Store.readUtf8(in,issuer?8192:3*1024*1024);
                need(raw!=null&&!raw.contains(auth)&&!raw.contains(session));
                JSONObject parsed=new JSONObject(raw);
                String normalized=parsed.toString();
                need(!normalized.contains(auth)&&!normalized.contains(session));
                return parsed;
            }
        }finally{c.disconnect();}
    }
    private static void only(JSONObject x,String...keys)throws Exception{
        need(x.length()==keys.length);
        for(String key:keys)need(x.has(key)&&!x.isNull(key));
    }
    private JSONObject listing()throws Exception{
        JSONObject reply=exchange(true,"",null,session,null);
        long now=reply.getLong("now");
        if(!reply.has("route")||reply.isNull("route"))return new JSONObject().put("active",false);
        JSONObject row=reply.getJSONObject("route");
        long expires=row.getLong("expires");
        String binding=row.getString("binding");
        need(expires>now&&expires-now<=86400&&binding.matches(CODE));
        JSONObject models=row.getJSONObject("models"),safe=new JSONObject();
        Iterator<String> keys=models.keys();
        while(keys.hasNext()){
            String kind=keys.next(),model=models.getString(kind);
            need(validModel(kind,model));
            safe.put(kind,model);
        }
        check();
        need(safe.length()>0);
        return new JSONObject().put("active",true).put("binding",binding).put("models",safe)
                .put("expires",expires).put("now",now);
    }
    private String resolve(String binding,String kind,String model) throws Exception{
        JSONObject ask=new JSONObject().put("binding",binding).put("kind",kind).put("model",model);
        long start=System.nanoTime();
        JSONObject lease=exchange(true,"/resolve",ask,session,null);
        need(binding.equals(lease.getString("binding"))&&model.equals(lease.getString("model"))&&
             kind.equals(lease.getString("kind"))&&PROVIDER.equals(lease.getString("origin")));
        long span=lease.getLong("expires")-lease.getLong("now");
        need(span>0&&span<=86400);
        deadline=start+span*1_000_000_000L;
        String credential=lease.getString("credential");
        need(credential.matches("fixture_[A-Za-z0-9_-]{43}"));
        check();
        return credential; // stack only, never in Store, preferences, logs or any reply
    }

    // Same replay fence for direct text, images and video. Only a verified job id can
    // be polled after a restart. A failed POST is never automatically reissued.
    private static synchronized void journal(Store store,String stamp,String request,String job,boolean insert)throws Exception{
        String raw=store.read(JOURNAL);
        JSONArray list=raw==null?new JSONArray():new JSONArray(raw);
        for(int i=0;i<list.length();i++){
            JSONObject row=list.getJSONObject(i);
            if(!request.equals(row.getString("request")))continue;
            need(stamp.equals(row.getString("stamp"))&&!job.isEmpty());
            if(!insert){need(job.equals(row.getString("job")));return;}
            need(!row.has("job"));
            row.put("job",job);
            need(store.write(JOURNAL,list.toString()));
            return;
        }
        need(insert&&job.isEmpty());
        while(list.length()>=512)list.remove(0);
        list.put(new JSONObject().put("stamp",stamp).put("request",request));
        need(store.write(JOURNAL,list.toString()));
    }
    private JSONObject text(JSONObject p,String credential,String request,String model)throws Exception{
        only(p,"kind","binding","model","requestId","messages","tool");
        String allowed=p.getString("tool");
        need(allowed.isEmpty()||allowed.matches("generate_(?:image|video)"));
        JSONArray messages=p.getJSONArray("messages"),safe=new JSONArray();
        need(messages.length()>0&&messages.length()<=20);
        for(int i=0;i<messages.length();i++){
            JSONObject m=messages.getJSONObject(i);
            only(m,"role","content");
            need(m.get("content") instanceof String&&m.getString("role").matches("user|assistant"));
            safe.put(new JSONObject().put("role",m.getString("role")).put("content",m.getString("content")));
        }
        need("user".equals(messages.getJSONObject(messages.length()-1).getString("role")));
        JSONObject payload=new JSONObject().put("model",model).put("messages",safe).put("stream",false).put("max_tokens",512);
        if(!allowed.isEmpty()){
            JSONObject param=new JSONObject().put("type","object").put("required",new JSONArray().put("prompt"))
                .put("properties",new JSONObject().put("prompt",new JSONObject().put("type","string")))
                .put("additionalProperties",false);
            JSONObject fn=new JSONObject().put("name",allowed).put("parameters",param);
            payload.put("tools",new JSONArray().put(new JSONObject().put("type","function").put("function",fn)));
        }
        JSONObject raw=exchange(false,"/chat/completions",payload,credential,request);
        need(model.equals(raw.getString("model")));
        JSONArray choices=raw.getJSONArray("choices");
        need(choices.length()==1);
        JSONObject m=choices.getJSONObject(0).getJSONObject("message");
        need("assistant".equals(m.getString("role")));
        if(m.has("tool_calls")){
            JSONArray calls=m.getJSONArray("tool_calls");
            need(!allowed.isEmpty()&&calls.length()==1&&"function".equals(calls.getJSONObject(0).getString("type")));
            JSONObject f=calls.getJSONObject(0).getJSONObject("function");
            need(allowed.equals(f.getString("name")));
            JSONObject args=new JSONObject(f.getString("arguments"));
            only(args,"prompt");
            String prompt=args.getString("prompt");
            need(prompt.length()>0&&prompt.length()<=2400&&!prompt.contains(credential)&&!prompt.contains(session));
            return new JSONObject().put("tool",allowed).put("prompt",prompt);
        }
        need(m.get("content") instanceof String&&m.getString("content").length()<=16000);
        return new JSONObject().put("text",m.getString("content"));
    }

    private JSONObject media(JSONObject p,String kind,String binding,String model,String credential,String request)throws Exception{
        String task=p.getString("id"),prompt=p.getString("prompt");
        JSONObject reply;
        final String stamp=binding+"."+kind;
        if(task.isEmpty()){
            need(!prompt.trim().isEmpty()&&prompt.length()<=3500);
            JSONObject payload=new JSONObject().put("model",model).put("prompt",prompt);
            reply=exchange(false,kind.equals("image")?"/images/generations":"/videos",payload,credential,request);
            if(kind.equals("image")){
                JSONArray data=reply.getJSONArray("data");
                need(data.length()==1);
                return new JSONObject().put("b64_json",data.getJSONObject(0).getString("b64_json"));
            }
            task=reply.getString("id");
            need(task.matches(CODE)&&"queued".equals(reply.getString("status")));
            journal(store,stamp,request,task,true);
            return new JSONObject().put("state","queued").put("id",task);
        }
        need("video".equals(kind)&&task.matches(CODE)&&prompt.isEmpty());
        journal(store,stamp,request,task,false);
        reply=exchange(false,"/videos/"+task,null,credential,null);
        need(task.equals(reply.getString("id"))&&"completed".equals(reply.getString("status")));
        return new JSONObject().put("b64_json",reply.getString("b64_json"));
    }

    private static boolean contains(byte[] bytes,String s){
        byte[] value=s.getBytes(StandardCharsets.UTF_8);
        if(value.length==0)return true;
        scan:for(int i=0;i<=bytes.length-value.length;i++){
            for(int k=0;k<value.length;k++)if(bytes[i+k]!=value[k])continue scan;
            return true;
        }
        return false;
    }
    private JSONObject saveMedia(JSONObject reply,String kind,String credential)throws Exception{
        byte[] bytes=Base64.getDecoder().decode(reply.getString("b64_json"));
        need(bytes.length>24&&bytes.length<=2*1024*1024&&!contains(bytes,session)&&!contains(bytes,credential));
        boolean video=kind.equals("video");
        if(video)need(bytes[4]=='f'&&bytes[5]=='t'&&bytes[6]=='y'&&bytes[7]=='p');
        else need(bytes[0]==(byte)137&&bytes[1]=='P'&&bytes[2]=='N'&&bytes[3]=='G'&&bytes[4]==13&&bytes[5]==10&&bytes[6]==26&&bytes[7]==10);
        check();
        File dir=store.studioDirectory();
        need(dir.isDirectory()||dir.mkdirs());
        String name=UUID.randomUUID().toString()+(video?".mp4":".png");
        File output=new File(dir,name),tmp=File.createTempFile("media-",".part",dir);
        try{
            try(FileOutputStream out=new FileOutputStream(tmp)){out.write(bytes);out.getFD().sync();}
            check();
            need(tmp.renameTo(output));
        }finally{if(tmp.exists())tmp.delete();}
        return new JSONObject().put("name",name).put("bytes",bytes.length);
    }
    JSONObject invoke(String action,String raw)throws Exception{
        check();
        if("assignedList".equals(action)){
            need(raw.isEmpty());
            return listing();
        }
        need(raw.length()<=65536);
        JSONObject p=new JSONObject(raw);
        String kind=p.getString("kind"),model=p.getString("model"),binding=p.getString("binding"),
               request=p.getString("requestId");
        boolean chat="assignedText".equals(action);
        need((chat||"assignedMedia".equals(action))&&chat=="text".equals(kind)&&
             validModel(kind,model)&&binding.matches(CODE)&&request.matches(CODE));
        if(!chat)only(p,"kind","binding","model","requestId","prompt","id");
        else only(p,"kind","binding","model","requestId","messages","tool");
        String credential=resolve(binding,kind,model);
        check();
        if(chat||p.getString("id").isEmpty())journal(store,binding+"."+kind,request,"",true);
        JSONObject reply=chat?text(p,credential,request,model):media(p,kind,binding,model,credential,request);
        // Discard in-flight replies when the operator changed the route or the user signed out.
        JSONObject latest=listing();
        if(!binding.equals(latest.optString("binding"))||!model.equals(latest.getJSONObject("models").optString(kind)))
            throw new Inactive();
        check();
        if(!chat&&!reply.has("state"))return saveMedia(reply,kind,credential);
        return reply;
    }
}
