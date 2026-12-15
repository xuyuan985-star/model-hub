package com.llamatik.core.platform;

/**
 * libllama_jni.so 里多模态（图像理解）相关的 JNI 绑定（5 个 static native）。
 *
 * <p>符号名 Java_com_llamatik_core_platform_MultimodalBridge_<方法名>（multimodal_jni.cpp:244-397）。
 * 多模态有自己的一套模型 / 上下文 / mtmd 单例（mm_model / mm_ctx / mm_mtmd），与生成模型互不相干。</p>
 *
 * <p>回调对象按方法名 + 描述符解析（multimodal_jni.cpp:77-84），
 * 要求 onDelta(Ljava/lang/String;)V / onComplete()V / onError(Ljava/lang/String;)V，
 * 所以直接复用 {@link LlamaBridge.GenStream}。</p>
 *
 * <p>本类不加载动态库，由 app.modelhub.llm.LlmNative 先 loadLibrary("llama_jni")。</p>
 */
public final class MultimodalBridge {
    private MultimodalBridge() { }

    /** 载入主模型 + mmproj（视觉投影器）两个文件，缺一不可。成功返回 true。 */
    public static native boolean initModel(String modelPath, String mmprojPath);

    /** 看图说话：imageBytes 是图片原始字节（PNG/JPEG 等），在调用线程上同步流式回调。 */
    public static native void nativeAnalyzeImageBytesStream(byte[] imageBytes, String prompt, LlamaBridge.GenStream cb);

    /** 能力位掩码（mtmd_helper_get_capabilities）；模型没载入返回 0。 */
    public static native int nativeGetCapabilities();

    /** 置位取消标志，正在进行的看图分析会在下一个 token 处退出。 */
    public static native void cancelAnalysis();

    /** 释放 mmproj / 上下文 / 模型。 */
    public static native void release();
}
