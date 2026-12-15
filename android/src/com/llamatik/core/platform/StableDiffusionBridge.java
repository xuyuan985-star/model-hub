package com.llamatik.core.platform;

/**
 * libllama_jni.so 里 stable-diffusion.cpp（文生图 / 图生图 / 文生视频 / ControlNet）
 * 相关的 JNI 绑定（11 个 static native）。
 *
 * <p>符号名 Java_com_llamatik_core_platform_StableDiffusionBridge_<方法名>
 * （stable_diffusion_jni.cpp:69-590）。上下文是进程级单例 g_sd_ctx。</p>
 *
 * <p>注意返回的是 <b>RGBA 裸字节</b>（width*height*4），不是 PNG / JPEG，网页层要自己编码。</p>
 *
 * <p>本类不加载动态库，由 app.modelhub.llm.LlmNative 先 loadLibrary("llama_jni")。
 * 所有生成函数都在调用线程上阻塞（一步扩散就是几十秒），必须放工作线程。</p>
 */
public final class StableDiffusionBridge {
    private StableDiffusionBridge() { }

    /**
     * 进度回调基类。原生侧在调用线程上按方法名 + 描述符找
     * onNative(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;IJJ)V（stable_diffusion_jni.cpp:79-80），
     * 所以子类必须<b>原样</b>声明这个签名（参数类型不能变），要接进度就继承它再重写。
     * 传 null 给 setProgressCallbackNative 表示取消监听。
     */
    public static final class NativeProgressAdapter {
        public void onNative(String stage, String detail, String unit, int samplePass, long completed, long total) { }
    }

    /** 注册进度监听（内部存 GlobalRef，可随时换）。 */
    public static native void setProgressCallbackNative(NativeProgressAdapter adapter);

    /**
     * 载入模型。vaePath / t5xxlPath / clipVisionPath 传空串表示不带伴随文件（完整 checkpoint）；
     * 带伴随文件时原生侧走 diffusion_model_path（DiT-only 模型：Wan / LTX-Video / HunyuanVideo）。
     * 四个路径全与上次相同时直接返回 true（不重复载入，避免堆碎片）。
     */
    public static native boolean initModelNative(String modelPath, int threads, String vaePath, String t5xxlPath, String clipVisionPath);

    /** 文生图，返回 RGBA 裸字节（width*height*4）；没载入模型或 prompt 为空返回长度 0 的数组。 */
    public static native byte[] txt2img(String prompt, String negativePrompt, int width, int height, int steps, float cfgScale, long seed);

    /** 图生图。initImageRgba 是 RGBA 裸字节（initImageW*initImageH*4），strength ∈ (0,1]。 */
    public static native byte[] img2img(byte[] initImageRgba, int initImageW, int initImageH, String prompt, String negativePrompt,
            int width, int height, int steps, float cfgScale, float strength, long seed);

    /** 释放上下文。 */
    public static native void release();

    /** 当前模型是否支持文生视频。 */
    public static native boolean supportsVideoGeneration();

    /** 文生视频，返回 RGBA 裸字节（width*height*videoFrames*4）。 */
    public static native byte[] txt2video(String prompt, String negativePrompt, int width, int height, int videoFrames, int fps, float cfgScale, long seed);

    /** 载入 ControlNet 模型。 */
    public static native boolean loadControlNet(String path);

    /** 卸载 ControlNet。 */
    public static native boolean unloadControlNet();

    /** 是否已载入 ControlNet。 */
    public static native boolean hasControlNet();

    /** ControlNet 引导生成。controlImageRgba 是 RGBA 裸字节；controlType 越界返回空数组。 */
    public static native byte[] generateWithControlNative(byte[] controlImageRgba, int controlImageW, int controlImageH, int controlType,
            String prompt, String negativePrompt, int width, int height, int steps, float cfgScale, float controlStrength, long seed);
}
