package app.modelhub;

import android.content.Intent;
import android.os.Bundle;
import android.speech.*;
import android.speech.tts.TextToSpeech;
import org.json.JSONObject;
import java.util.*;

/** Microphone input is user-initiated. Reading uses an installed, offline Chinese voice. */
final class WorkVoice {
    private final MainActivity app;
    private SpeechRecognizer recognizer;
    private TextToSpeech speaker;
    private boolean initialized,closed;
    private String speaking;
    private int generation;
    WorkVoice(MainActivity app){ this.app=app; }
    private boolean onDevice(){
        return android.os.Build.VERSION.SDK_INT>=31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(app);
    }
    void pause(){
        generation++;
        if(speaker!=null)speaker.stop();
        if(recognizer!=null)recognizer.cancel();
        speaking=null;
    }
    boolean available(){
        try{return onDevice()||SpeechRecognizer.isRecognitionAvailable(app);}
        catch(RuntimeException unavailable){return false;}
    }
    void close(){
        closed=true;
        if(recognizer!=null){recognizer.destroy();recognizer=null;}
        if(speaker!=null){speaker.stop();speaker.shutdown();speaker=null;}
    }
    void run(String id,String args,LingdaRuntime runtime){
        try{
            JSONObject data=new JSONObject(args);
            String action=data.getString("action");
            if(action.equals("stop")){
                pause();
                runtime.reply(id,true,null);return;
            }
            if(!app.hasWindowFocus()){runtime.reply(id,null,"请在前台使用语音");return;}
            int ticket=++generation;
            if(action.equals("speak")){
                String text=data.getString("text");
                if(speaker==null){
                    speaker=new TextToSpeech(app,code->app.runOnUiThread(()->{
                        if(closed)return;
                        initialized=code==TextToSpeech.SUCCESS;
                        if(ticket!=generation){runtime.reply(id,null,"已停止朗读");return;}
                        speak(id,text,runtime,data);
                    }));
                }else speak(id,text,runtime,data);
                return;
            }
            if(!action.equals("listen")||!available()){runtime.reply(id,null,"系统没有可用的语音识别服务");return;}
            if(speaker!=null)speaker.stop();
            boolean local=onDevice();
            android.content.SharedPreferences prefs=app.getSharedPreferences("speech-input",0);
            if(!local && !prefs.getBoolean("use-system-service",false)){
                new LingdaChoiceDialog.Builder(app).setTitle("使用系统语音识别")
                    .setMessage("设备没有可用的本机识别服务。系统语音服务可能联网处理录音。也可以改用输入法语音输入。")
                    .setCancelable(false)
                    .setNegativeButton("取消",()->runtime.reply(id,null,"已取消语音输入"))
                    .setPositiveButton("使用系统服务",()->{
                        if(closed || ticket!=generation){runtime.reply(id,null,"已停止语音输入");return;}
                        prefs.edit().putBoolean("use-system-service",true).apply();
                        listen(id,ticket,runtime,false);
                    }).show();
                return;
            }
            listen(id,ticket,runtime,local);
        }catch(Exception e){runtime.reply(id,null,"无法启动系统语音服务");}
    }
    private void listen(String id,int ticket,LingdaRuntime runtime,boolean local){
        try{
            if(recognizer!=null)recognizer.destroy();
            recognizer=local?SpeechRecognizer.createOnDeviceSpeechRecognizer(app):SpeechRecognizer.createSpeechRecognizer(app);
            recognizer.setRecognitionListener(new RecognitionListener(){
                public void onError(int e){runtime.reply(id,null,"本次未识别到语音，请检查系统语音服务");}
                public void onResults(Bundle b){
                    ArrayList<String> rows=b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if(rows==null||rows.isEmpty())onError(0);else runtime.reply(id,rows.get(0),null);
                }
                public void onReadyForSpeech(Bundle b){
                    if(ticket==generation)app.js("window.__speechLive&&window.__speechLive()");
                }
                public void onBeginningOfSpeech(){}
                public void onRmsChanged(float v){} public void onBufferReceived(byte[] b){}
                public void onEndOfSpeech(){} public void onPartialResults(Bundle b){
                    if(ticket!=generation||b==null)return;
                    ArrayList<String> rows=b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if(rows!=null&&!rows.isEmpty())app.js("window.__speechPartial&&window.__speechPartial("+JSONObject.quote(rows.get(0))+")");
                }
                public void onEvent(int e,Bundle b){}
            });
            Intent i=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE,"zh-CN")
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS,true)
                .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE,true);
            recognizer.startListening(i);
        }catch(Exception e){runtime.reply(id,null,"无法启动系统语音服务");}
    }
    private void speak(String id,String text,LingdaRuntime runtime,JSONObject data){
        try{
            if(initialized && speaker.setLanguage(Locale.SIMPLIFIED_CHINESE)>=0){
                for(android.speech.tts.Voice v:speaker.getVoices()){
                    if(!v.isNetworkConnectionRequired()&&v.getLocale().getLanguage().equals("zh")
                            && speaker.setVoice(v)==TextToSpeech.SUCCESS){
                        speaker.setSpeechRate((float)Math.max(.65,Math.min(1.5,data.optDouble("rate",1))));
                        speaker.setPitch((float)Math.max(.75,Math.min(1.35,data.optDouble("pitch",1))));
                        speaking=id;
                        speaker.setOnUtteranceProgressListener(new android.speech.tts.UtteranceProgressListener(){
                            public void onStart(String utterance){}
                            public void onDone(String utterance){ended(utterance,true);}
                            public void onError(String utterance){ended(utterance,false);}
                            private void ended(String utterance,boolean success){
                                app.runOnUiThread(()->{
                                    if(closed||!id.equals(utterance)||!id.equals(speaking))return;
                                    speaking=null;
                                    app.js("window.__speechEnd && window.__speechEnd("+success+")");
                                });
                            }
                        });
                        if(speaker.speak(text,TextToSpeech.QUEUE_FLUSH,null,id)==TextToSpeech.SUCCESS){
                            runtime.reply(id,true,null);return;
                        }
                    }
                }
            }
        }catch(Exception ignored){}
        runtime.reply(id,null,"未找到离线中文语音包，请检查系统朗读设置");
    }
}
