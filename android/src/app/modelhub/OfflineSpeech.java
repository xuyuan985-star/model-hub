package app.modelhub;

import android.media.*;
import java.io.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;

/** StreamingPcm + streaming_asr.dart protocol, pinned DSH Go bilingual int8 recognizer. */
final class OfflineSpeech {
    private static native long create(String encoder,String decoder,String joiner,String tokens);
    private static native long stream(long recognizer);
    private static native boolean push(long recognizer,long stream,short[] pcm,int count);
    private static native String text(long recognizer,long stream);
    private static native void freeStream(long stream);
    private static native void release(long recognizer);
    private final MainActivity app;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final AtomicLong epoch=new AtomicLong();
    private long engine;
    final boolean bundled;
    OfflineSpeech(MainActivity a){
        app=a;
        bundled=new File(a.getApplicationInfo().nativeLibraryDir,"liblingda_asr.so").isFile();
    }
    private String model(String name)throws IOException{
        File folder=new File(app.getFilesDir(),"speech-zh-en-1");
        folder.mkdirs();
        File f=new File(folder,name);
        if(!f.isFile()){
            File part=File.createTempFile("zipformer",".part",folder);
            try(InputStream in=app.getAssets().open("speech/"+name);
                OutputStream out=new FileOutputStream(part)){
                byte[] buf=new byte[131072];
                for(int n;(n=in.read(buf))!=-1;)out.write(buf,0,n);
            }catch(Exception e){part.delete();throw e;}
            if(!part.renameTo(f)){part.delete();if(!f.isFile())throw new IOException();}
        }
        return f.getPath();
    }
    private void init()throws IOException{
        if(engine!=0)return;
        System.loadLibrary("lingda_asr");
        engine=create(model("encoder.onnx"),model("decoder.onnx"),model("joiner.onnx"),model("tokens.txt"));
        if(engine==0)throw new IOException();
    }
    void listen(String id,LingdaRuntime owner,boolean test){
        long run=epoch.incrementAndGet();
        worker.execute(()->{
            long s=0;AudioRecord audio=null;InputStream sample=null;
            String answer=null,error=null;
            try{
                init();
                s=stream(engine);
                if(s==0)throw new IOException();
                if(test) sample=app.getAssets().open("speech/check.pcm");
                else if(epoch.get()==run){
                    int min=AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
                    if(min<0)throw new IOException();
                    audio=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(min*2,32768));
                    audio.startRecording();
                    if(audio.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IOException();
                    app.js("window.__speechLive && window.__speechLive()");
                }
                short[] pcm=new short[1600];byte[] bytes=new byte[3200];
                for(int frame=0;frame<450 && epoch.get()==run;frame++){
                    int n;
                    if(sample==null)n=audio.read(pcm,0,pcm.length);
                    else{
                        n=sample.read(bytes);if(n<0)break;n/=2;
                        for(int i=0;i<n;i++)pcm[i]=(short)((bytes[i*2]&255)|(bytes[i*2+1]<<8));
                    }
                    if(n<=0)throw new IOException();
                    if(push(engine,s,pcm,n))break;
                    if(sample==null && frame%4==3 && epoch.get()==run){
                        String part=text(engine,s).trim();
                        if(!part.isEmpty())app.js("window.__speechPartial&&window.__speechPartial("+org.json.JSONObject.quote(part)+")");
                    }
                }
                if(epoch.get()==run){
                    push(engine,s,pcm,0);
                    answer=text(engine,s).trim();
                    if(answer.isEmpty())error="没有听清，请再试一次";
                }
            }catch(Exception|LinkageError e){error="离线识别无法启动，请检查麦克风权限和可用空间";}
            finally{
                if(audio!=null)audio.release();
                if(sample!=null)try{sample.close();}catch(Exception ignored){}
                if(s!=0)freeStream(s);
                if(epoch.get()!=run)error="已结束语音输入";
                owner.reply(id,answer,error);
            }
        });
    }
    void stop(){epoch.incrementAndGet();}
    void close(){
        stop();worker.execute(()->{if(engine!=0){release(engine);engine=0;}});worker.shutdown();
    }
}
