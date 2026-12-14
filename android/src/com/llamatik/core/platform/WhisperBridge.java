package com.llamatik.core.platform;

/**
 * libllama_jni.so 里 Whisper（语音转写）相关的 JNI 绑定（4 个 static native）。
 *
 * <p>符号名 Java_com_llamatik_core_platform_WhisperBridge_<方法名>（whisper_jni.cpp:92-137）。
 * 输入只吃磁盘上的 PCM16 单声道 16kHz WAV 路径，不吃字节数组。</p>
 *
 * <p>本类不加载动态库，由 app.modelhub.llm.LlmNative 先 loadLibrary("llama_jni")。
 * 四个函数都在调用线程上阻塞，必须放工作线程。</p>
 */
public final class WhisperBridge {
    private WhisperBridge() { }

    /** 载入 Whisper GGML 模型。成功返回 true。 */
    public static native boolean initModel(String modelPath);

    /**
     * 转写一个 WAV 文件，返回整段文本（原生侧会把结果里的非法 UTF-8 清掉）。
     * language / initialPrompt 可以传 null（自动识别语言 / 不给提示词）。
     */
    public static native String transcribeWav(String wavPath, String language, String initialPrompt);

    /**
     * 转写并返回分段结果（JSON 字符串）。translate=true 时译成英文，diarize=true 时做说话人分离。
     */
    public static native String transcribeWavSegments(String wavPath, String language, String initialPrompt, boolean translate, boolean diarize);

    /** 释放 Whisper 模型。 */
    public static native void release();
}
