/* Minimal JNI for the DSH Go bilingual Zipformer. All handles belong to one worker. */
#include <jni.h>
#include "c-api.h"
typedef const SherpaOnnxOnlineRecognizer Rec;
typedef const SherpaOnnxOnlineStream Stream;
#define JNI(n) JNIEXPORT JNICALL Java_app_modelhub_OfflineSpeech_##n

jlong JNI(create)(JNIEnv *env,jclass cls,jstring encoder,jstring decoder,jstring joiner,jstring tokens) {
    SherpaOnnxOnlineRecognizerConfig c={0};
    c.feat_config.sample_rate=16000;
    c.feat_config.feature_dim=80;
    c.model_config.transducer.encoder=(*env)->GetStringUTFChars(env,encoder,0);
    c.model_config.transducer.decoder=(*env)->GetStringUTFChars(env,decoder,0);
    c.model_config.transducer.joiner=(*env)->GetStringUTFChars(env,joiner,0);
    c.model_config.tokens=(*env)->GetStringUTFChars(env,tokens,0);
    c.model_config.provider="cpu";
    c.model_config.model_type="zipformer";
    c.model_config.num_threads=2;
    c.decoding_method="greedy_search";
    c.enable_endpoint=1;
    c.rule1_min_trailing_silence=8;
    c.rule2_min_trailing_silence=1;
    c.rule3_min_utterance_length=45;
    Rec *r=SherpaOnnxCreateOnlineRecognizer(&c);
    (*env)->ReleaseStringUTFChars(env,encoder,c.model_config.transducer.encoder);
    (*env)->ReleaseStringUTFChars(env,decoder,c.model_config.transducer.decoder);
    (*env)->ReleaseStringUTFChars(env,joiner,c.model_config.transducer.joiner);
    (*env)->ReleaseStringUTFChars(env,tokens,c.model_config.tokens);
    return (jlong)r;
}
jlong JNI(stream)(JNIEnv *env,jclass cls,jlong r) {
    return (jlong)SherpaOnnxCreateOnlineStream((Rec*)r);
}
jboolean JNI(push)(JNIEnv *env,jclass cls,jlong r,jlong s,jshortArray samples,jint count){
    jshort pcm[3200];
    float buf[3200]={0};
    if(count<0||count>3200)return JNI_FALSE;
    if(count) {
        (*env)->GetShortArrayRegion(env,samples,0,count,pcm);
        for(int i=0;i<count;i++)buf[i]=pcm[i]/32768.f;
        SherpaOnnxOnlineStreamAcceptWaveform((Stream*)s,16000,buf,count);
    }else{
        for(int i=0;i<3;i++)SherpaOnnxOnlineStreamAcceptWaveform((Stream*)s,16000,buf,3200);
        SherpaOnnxOnlineStreamInputFinished((Stream*)s);
    }
    while(SherpaOnnxIsOnlineStreamReady((Rec*)r,(Stream*)s))SherpaOnnxDecodeOnlineStream((Rec*)r,(Stream*)s);
    return SherpaOnnxOnlineStreamIsEndpoint((Rec*)r,(Stream*)s)?JNI_TRUE:JNI_FALSE;
}
jstring JNI(text)(JNIEnv *env,jclass cls,jlong r,jlong s){
    const SherpaOnnxOnlineRecognizerResult *out=SherpaOnnxGetOnlineStreamResult((Rec*)r,(Stream*)s);
    jstring value=(*env)->NewStringUTF(env,out&&out->text?out->text:"");
    if(out)SherpaOnnxDestroyOnlineRecognizerResult(out);
    return value;
}
void JNI(freeStream)(JNIEnv *env,jclass cls,jlong s){SherpaOnnxDestroyOnlineStream((Stream*)s);}
void JNI(release)(JNIEnv *env,jclass cls,jlong r){SherpaOnnxDestroyOnlineRecognizer((Rec*)r);}
