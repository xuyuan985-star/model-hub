package app.modelhub;
import java.io.IOException;

public final class ApkResumeTest {
    private static void reject(int status,long size,String range,String tag,String encoding) throws IOException {
        try { ApkResume.length(status,100,300,size,range,encoding,"\"stable\"",tag); }
        catch(ApkResume.Mismatch expected){return;}
        throw new AssertionError("accepted unsafe range: "+status+" "+range);
    }
    public static void main(String[] args) throws Exception {
        String tag="\"stable\"", ok="bytes 100-299/300";
        if(ApkResume.length(206,100,300,200,ok,"identity",tag,tag)!=300||
           ApkResume.length(200,0,300,-1,null,null,"",null)!=300||
           ApkResume.length(206,100,300,-1,ok,null,"",null)!=300||
           !ApkResume.strongTag("W/\"weak\"").isEmpty())throw new AssertionError();
        reject(200,300,null,tag,null);
        reject(416,-1,null,tag,null);
        reject(206,200,"bytes 99-299/300",tag,null);
        reject(206,200,"bytes 100-300/301",tag,null);
        reject(206,199,ok,tag,null);
        reject(206,200,"bytes 100-298/300",tag,null);
        reject(206,200,ok,"\"changed\"",null);
        reject(206,200,ok,null,null);
        reject(206,200,ok,tag,"gzip");
        reject(206,200,null,tag,null);
        System.out.println("HTTP resume OK: 200, 206, 416, offset, end, total, body, validators, encoding and missing range");
    }
}
