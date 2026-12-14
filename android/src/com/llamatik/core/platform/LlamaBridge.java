package com.llamatik.core.platform;

/**
 * libllama_jni.so 里 LLM / 嵌入 / 采样参数 / KV 会话相关的 JNI 绑定（29 个 static native）。
 *
 * <p>包名、类名、方法名一个字母都不能改：原生符号名是
 * {@code Java_com_llamatik_core_platform_LlamaBridge_<方法名>}（llama_jni.cpp），
 * cpp 侧没有 FindClass / RegisterNatives，Java 侧只能靠 static native 一一对应；
 * 第 2 个 JNI 参数是匿名未使用的 jobject，所以 static 声明与实例声明都能链接上。</p>
 *
 * <p>本类不加载动态库：加载由宿主层（app.modelhub.llm.LlmNative）先
 * {@code System.loadLibrary("llama_jni")} 完成，避免类初始化时抛
 * ExceptionInInitializerError 把真实原因盖掉。</p>
 *
 * <p>线程约定：除 nativeCancelGenerate / nativeSessionCancel / nativeUpdateGenerationParams
 * 这类只写原子量的函数外，其余函数都在<b>调用线程</b>上阻塞到跑完（4 个流式函数也一样，
 * 流式回调是在调用线程里同步触发的），必须在工作线程里调用，绝不能在 UI / 桥线程上直接调。</p>
 *
 * <p>原生全局状态：进程级单例 gen_model / gen_ctx。重复 initGenerateModel 会顶掉上一套
 * （先成功的模型会保留，失败时保留旧模型）；shutdown() 会把嵌入模型和生成模型一起释放。</p>
 *
 * <p>采样参数（temperature / maxTokens / contextLength / numThreads / batchSize / mmap /
 * flashAttention / gpuLayers）只有在 <b>initGenerateModel 之前</b> 调
 * nativeUpdateGenerationParams 才生效；temperature / maxTokens / topP / topK / repeatPenalty
 * 是每次生成时现读的全局量，可以在每次生成前重设。</p>
 */
public final class LlamaBridge {
    private LlamaBridge() { }

    /**
     * 流式回调。原生侧用 GetObjectClass + GetMethodID 按方法名和描述符找
     * onDelta(Ljava/lang/String;)V / onComplete()V / onError(Ljava/lang/String;)V
     * （llama_jni.cpp:79-87），不要求实现类名，但实现类必须真的声明这三个 public 方法，
     * 所以不要用 lambda，用匿名类或具名类。
     * 回调全部在发起生成的线程上同步触发。
     */
    public interface GenStream {
        /** 一段增量文本（UTF-8 完整前缀，原生侧会自己缓冲半个多字节字符）。 */
        void onDelta(String text);
        /** 正常结束（生成跑满 maxTokens、遇到 EOG，或被 nativeCancelGenerate 打断都会走到这里）。 */
        void onComplete();
        /** 出错：tokenize failed / decode failed / generator not ready 等。 */
        void onError(String message);
    }

    // ================= 嵌入 =================

    /** 载入嵌入模型（独立于生成模型的另一套单例）。成功返回 true。 */
    public static native boolean initEmbedModel(String modelPath);

    /** 算一条文本的向量；模型没载入或失败返回长度 0 的数组（不是 null）。 */
    public static native float[] embed(String input);

    // ================= MTP（多 token 预测，草稿模型） =================

    /** 载入 MTP 草稿模型；draftLen 是草稿长度。 */
    public static native boolean nativeInitMtp(String modelPath, int draftLen);

    /** 释放 MTP 草稿模型。 */
    public static native void nativeShutdownMtp();

    // ================= 文本生成（阻塞） =================

    /** 载入生成模型并建好上下文（n_ctx / n_threads / batch / flashAttention 取自当前全局参数）。 */
    public static native boolean initGenerateModel(String modelPath);

    /** 单轮生成：模型没载入或失败返回空串。原生侧会自动套 chat template，套不上就用 Question/Answer 兜底。 */
    public static native String generate(String prompt);

    /** 带 system + context 的单轮生成（原生侧拼成一次 chat）。 */
    public static native String generateWithContext(String systemPrompt, String contextBlock, String userPrompt);

    /** 带 JSON Schema 约束的生成（原生侧把 schema 编成 GBNF 语法喂给采样器）。 */
    public static native String generateJson(String prompt, String jsonSchema);

    /** 带 system + context + JSON Schema 的生成。 */
    public static native String generateJsonWithContext(String systemPrompt, String contextBlock, String userPrompt, String jsonSchema);

    // ================= 流式生成（在调用线程上跑完） =================

    public static native void nativeGenerateStream(String prompt, GenStream cb);

    public static native void nativeGenerateWithContextStream(String systemPrompt, String contextBlock, String userPrompt, GenStream cb);

    public static native void nativeGenerateJsonStream(String prompt, String jsonSchema, GenStream cb);

    public static native void nativeGenerateJsonWithContextStream(String systemPrompt, String contextBlock, String userPrompt, String jsonSchema, GenStream cb);

    /** 置位全局取消标志（原子量，任意线程可调）；生成循环每出一个 token 都会检查它。 */
    public static native void nativeCancelGenerate();

    /**
     * 写全局采样/上下文参数。只改原子量，任意线程可调。
     * contextLength / numThreads / batchSize / useMmap / flashAttention / gpuLayers 要在
     * initGenerateModel 之前设才生效（上下文是按它们建的）。
     */
    public static native void nativeUpdateGenerationParams(float temperature, int maxTokens, float topP, int topK,
            float repeatPenalty, int contextLength, int numThreads, boolean useMmap, boolean flashAttention,
            int batchSize, int gpuLayers);

    // ================= 全局会话（KV 缓存存盘 / 续写） =================

    /** 清空全局会话状态并重建上下文；没载入模型返回 false。 */
    public static native boolean nativeSessionReset();

    /** 把全局会话的 KV 状态存盘。 */
    public static native boolean nativeSessionSave(String path);

    /** 从盘上恢复全局会话的 KV 状态。 */
    public static native boolean nativeSessionLoad(String path);

    /** 在全局会话上续写（不清 KV）。 */
    public static native String nativeGenerateContinue(String prompt);

    public static native void nativeGenerateContinueStream(String prompt, GenStream cb);

    // ================= 独立会话（多路 KV，互不干扰） =================

    /** 新建一路独立会话，返回句柄（long，0 表示失败）。 */
    public static native long nativeCreateSession();

    public static native void nativeCloseSession(long handle);

    public static native void nativeSessionStream(long handle, String prompt, GenStream cb);

    /** 清空这一路会话的 KV（等价 llama_session_reset）。 */
    public static native void nativeSessionClearKv(long handle);

    /** 只取消这一路会话的生成。 */
    public static native void nativeSessionCancel(long handle);

    // ================= 模型元信息 =================

    /** 模型自带 chat template；没有返回 null。 */
    public static native String getModelChatTemplate();

    /** 模型微调类型（chat / instruct 等）；没有返回 null。 */
    public static native String getModelFinetuneType();

    /**
     * 手工套 chat template。roles / contents 等长，addAssistantPrefix=true 时末尾补 assistant 起始标记。
     * template 参数原生侧并不用（模板在 C API 里查），传 null 即可。
     */
    public static native String nativeApplyChatTemplate(String template, String[] roles, String[] contents, boolean addAssistantPrefix);

    // ================= 释放 =================

    /** 释放嵌入模型 + 生成模型（llama_embed_free + llama_generate_free）。正在生成时调会崩，先取消再调。 */
    public static native void shutdown();
}
