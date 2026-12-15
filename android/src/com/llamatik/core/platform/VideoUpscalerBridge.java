package com.llamatik.core.platform;

/**
 * libllama_jni.so 里视频超分（stable-diffusion.cpp 的 video upscaler）相关的 JNI 绑定（4 个 static native）。
 *
 * <p>符号名 Java_com_llamatik_core_platform_VideoUpscalerBridge_<方法名>
 * （stable_diffusion_jni.cpp:591-640）。上下文是进程级单例 g_vu_ctx。</p>
 *
 * <p>本类不加载动态库，由 app.modelhub.llm.LlmNative 先 loadLibrary("llama_jni")。</p>
 */
public final class VideoUpscalerBridge {
    private VideoUpscalerBridge() { }

    /** 载入扩散模型 + VAE，upscaleFactor 是放大倍数，threads 是线程数。 */
    public static native boolean initModelNative(String diffusionModelPath, String vaePath, int upscaleFactor, int threads);

    /** 是否已载入。 */
    public static native boolean isLoaded();

    /** 释放上下文。 */
    public static native void release();

    /**
     * 超分一段打包好的帧（RGBA 裸字节），返回放大后的 RGBA 裸字节；
     * 没载入或入参为 null 返回长度 0 的数组。windowSize / temporalChunkSize 控制显存/内存峰值。
     */
    public static native byte[] upscale(byte[] packedFrames, long seed, int windowSize, int temporalChunkSize);
}
