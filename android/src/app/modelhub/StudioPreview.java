package app.modelhub;

import android.content.Context;
import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.*;
import java.util.*;
import java.util.regex.*;

/** Local-only WebView preview, with a separate media directory for each lab profile. */
final class StudioPreview {
    private final Context context;
    private final File directory;
    StudioPreview(Context context,File directory){
        this.context=context;
        this.directory=directory;
    }
    File file(String name)throws Exception{
        if(!name.matches("[a-f0-9-]{36}\\.(mp4|png|jpg|webp)"))throw new IOException();
        File f=new File(directory,name);
        if(!f.isFile()||!directory.getCanonicalFile().equals(f.getCanonicalFile().getParentFile()))throw new IOException();
        return f;
    }
    String mime(String name){
        return name.endsWith("mp4")?"video/mp4":name.endsWith("jpg")?"image/jpeg":name.endsWith("webp")?"image/webp":"image/png";
    }
    // WebView loads this preview on the resource thread. A cache miss also handles pre-upgrade videos.
    private synchronized WebResourceResponse cover(File source)throws Exception{
        File dest=new File(context.getCacheDir(),source.getName()+".preview.jpg");
        if(!dest.isFile()||dest.length()==0){
            MediaMetadataRetriever decoder=new MediaMetadataRetriever();
            Bitmap frame=null;
            try{
                decoder.setDataSource(source.getAbsolutePath());
                if(android.os.Build.VERSION.SDK_INT>=27){
                    frame=decoder.getScaledFrameAtTime(250000,MediaMetadataRetriever.OPTION_CLOSEST,1024,1024);
                }else frame=decoder.getFrameAtTime(250000,MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                if(frame==null)throw new IOException();
                try(OutputStream out=new BufferedOutputStream(new FileOutputStream(dest))){
                    if(!frame.compress(Bitmap.CompressFormat.JPEG,88,out))throw new IOException();
                }
            }catch(Exception e){dest.delete();throw e;}
            finally{
                if(frame!=null)frame.recycle();
                decoder.release();
            }
        }
        return new WebResourceResponse("image/jpeg",null,new FileInputStream(dest));
    }
    WebResourceResponse serve(WebResourceRequest req){
        try{
            String name=req.getUrl().getLastPathSegment();File f=file(name);
            if(name.endsWith(".mp4") && "1".equals(req.getUrl().getQueryParameter("cover")))return cover(f);
            long size=f.length(),start=0,end=size-1;
            Map<String,String> headers=new HashMap<>();
            headers.put("Accept-Ranges","bytes");headers.put("Cache-Control","no-store");
            String range=req.getRequestHeaders().get("Range");
            boolean partial=range!=null;
            if(partial){
                Matcher m=Pattern.compile("bytes=(\\d+)-(\\d*)").matcher(range);
                if(!m.matches())throw new IOException();
                start=Long.parseLong(m.group(1));
                if(!m.group(2).isEmpty())end=Math.min(end,Long.parseLong(m.group(2)));
                if(start>end)throw new IOException();
                headers.put("Content-Range","bytes "+start+"-"+end+"/"+size);
            }
            headers.put("Content-Length",String.valueOf(end-start+1));
            FileInputStream raw=new FileInputStream(f);raw.getChannel().position(start);
            final long length=end-start+1;
            InputStream in=new FilterInputStream(raw){
                long left=length;
                public int read(byte[] b,int off,int len)throws IOException{
                    if(left==0)return -1;int n=super.read(b,off,(int)Math.min(len,left));if(n>0)left-=n;return n;
                }
                public int read()throws IOException{if(left==0)return -1;left--;return super.read();}
            };
            return new WebResourceResponse(mime(name),null,partial?206:200,partial?"Partial Content":"OK",headers,in);
        }catch(Exception e){return new WebResourceResponse("text/plain","UTF-8",null);}
    }
}
