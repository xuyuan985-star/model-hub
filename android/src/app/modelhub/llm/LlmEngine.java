package app.modelhub.llm;

import android.content.Context;
import android.util.Log;

import com.llamatik.core.platform.LlamaBridge;

import org.json.JSONObject;

import java.io.File;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import app.modelhub.Http;

/**
 * 端侧模型的载入 / 生成 / 取消 / 释放。
 *
 * <p><b>线程模型</b>：所有会碰原生状态的调用都丢到一个<b>单线程</b> Executor 上排队
 * （原生侧 gen_model / gen_ctx 是进程级单例，并发调用会互相踩），桥线程只做
 * 「建 job → 立即返回 jobId → 最多等 {@link #BRIDGE_WAIT_MS} 毫秒」。</p>
 *
 * <p><b>jobId</b>：全局自增 long 的十进制字符串（生成 / 载入 / 下载共用一个计数器，
 * 所以 id 全局唯一，网页层把 id 喂给错的轮询接口会立刻拿到「未知任务」而不是别人的结果）。</p>
 *
 * <p><b>stop 序列</b>：原生侧没有 stop 参数（llama_embed.cpp 的 llama_generate 只吃
 * temperature / maxTokens / topP / topK / repeatPenalty），所以 stop 在 Java 侧用流式回调实现：
 * 拼够一个 stop 串就把输出截断、置位并调 nativeCancelGenerate() 让原生循环退出
 * （被取消时原生走 onComplete，不走 onError）。</p>
 *
 * <p><b>tokens</b>：取 onDelta 的回调次数。原生 emit_tok 每出一个 token 回调一次
 * （llama_embed.cpp:968-992），所以这是<b>近似值</b>，不是精确 token 数。</p>
 *
 * <p><b>threads</b>：promptJson 里的 threads 只在<b>首次载入</b>该模型时生效
 * （contextLength / numThreads / batchSize / mmap / flashAttention / gpuLayers 都是建 ctx 时读的，
 * 生成时再改是空写），已载入的模型要换线程数得先 llmShutdown 再 llmInit。</p>
 */
public final class LlmEngine {
    /** 桥线程最多等多久（毫秒）。超过就返回 pending=true，任务继续在后台跑。 */
    public static final long BRIDGE_WAIT_MS = 100L;

    /** 原生默认值（ANALYSIS.md / llamatik README.md:492-508）。 */
    private static final float DEF_TEMPERATURE = 0.7f;
    private static final int DEF_MAX_TOKENS = 256;
    private static final float DEF_TOP_P = 0.95f;
    private static final int DEF_TOP_K = 40;
    private static final float DEF_REPEAT_PENALTY = 1.1f;
    private static final int DEF_CTX = 4096;
    private static final int DEF_THREADS = 4;
    private static final int DEF_BATCH = 512;

    /** prompt token 估算：CJK / 全角 / emoji 按 0.5 token/字，其余（ASCII 为主）按 0.25 token/字。 */
    private static final double TOKEN_PER_CJK_CHAR = 0.5d;
    private static final double TOKEN_PER_OTHER_CHAR = 0.25d;
    /** 聊天模板包装（<|im_start|>user … <|im_end|> …）固定占的 token，取宽一点。 */
    private static final int PROMPT_OVERHEAD_TOKENS = 64;
    /** 原生 truncate_to_ctx(gen_ctx, tokens, n_ctx, 8) 的尾部保留：超过 n_ctx - 8 就一定被截断。 */
    private static final int NATIVE_RESERVE_TAIL = 8;
    /** 原生 remaining_ctx = n_ctx - cur_pos - safety（llama_embed.cpp:947 safety=16）：再扣这一段才出得了字。 */
    private static final int NATIVE_SAFETY = 16;

    /** 任务表里「已结束」的任务最多留几条，超了按结束时间从旧到新淘汰（Job 里带着整段模型输出，不能无限攒）。 */
    private static final int MAX_FINISHED_JOBS = 16;
    /** 「已结束」的任务最多留多久（毫秒），超时的在下一次登记任务时清掉。 */
    private static final long FINISHED_KEEP_MS = 10L * 60L * 1000L;

    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "llm-native");
            t.setDaemon(true);
            t.setPriority(Thread.NORM_PRIORITY - 1);
            return t;
        }
    });

    private static final ConcurrentHashMap<String, Job> JOBS = new ConcurrentHashMap<String, Job>();
    private static final AtomicLong SEQ = new AtomicLong(0L);

    /** 打日志失败（极端情况）不能影响任务流程，所以吞掉。 */
    private static void warn(String message) {
        try {
            Log.w("ModelHub", message);
        } catch (Throwable ignored) {
        }
    }

    /**
     * 生成侧日志用独立 tag。原生侧那条 "LlamaEmbed" 是 llama_embed.cpp:32-34 里写死的
     * （libllama_jni.so 里只有这一个 tag 字符串），Java 侧改不了，只能自己补一条 tag 正确的。
     */
    private static void info(String message) {
        try {
            Log.i("LlamaGenerate", message);
        } catch (Throwable ignored) {
        }
    }

    /**
     * 登记新任务前清一次任务表：已结束的任务只留最近 {@link #MAX_FINISHED_JOBS} 条，
     * 且不超过 {@link #FINISHED_KEEP_MS}，超出的按结束时间从旧到新淘汰。
     *
     * <p>没结束的任务（排队 / 运行中）<b>永远不淘汰</b>——淘汰了网页层轮询会拿到「未知生成任务」。
     * 任务表只在登记新任务时增长，所以每次 put 之后扫一遍就能把总量钉死。</p>
     */
    private static void sweepJobs() {
        long now = System.currentTimeMillis();
        for (Job j : JOBS.values()) {
            if (j.done && j.finishedMs > 0 && now - j.finishedMs > FINISHED_KEEP_MS && JOBS.remove(j.id, j)) {
                warn("LlmEngine 清理超时任务 " + j.id + "（" + j.kind + "）");
            }
        }
        List<Job> left = new ArrayList<Job>();
        for (Job j : JOBS.values()) {
            if (j.done) left.add(j);
        }
        if (left.size() <= MAX_FINISHED_JOBS) return;
        Collections.sort(left, new Comparator<Job>() {
            @Override
            public int compare(Job a, Job b) {
                // finishedMs 还没写出来的（刚 finish）当成最新的，绝不淘汰
                long af = a.finishedMs > 0 ? a.finishedMs : Long.MAX_VALUE;
                long bf = b.finishedMs > 0 ? b.finishedMs : Long.MAX_VALUE;
                return af < bf ? -1 : (af > bf ? 1 : 0);
            }
        });
        int drop = left.size() - MAX_FINISHED_JOBS;
        for (int i = 0; i < drop; i++) {
            Job j = left.get(i);
            if (JOBS.remove(j.id, j)) {
                warn("LlmEngine 任务表超上限（" + MAX_FINISHED_JOBS + "），淘汰已结束任务 " + j.id + "（" + j.kind + "）");
            }
        }
    }

    private static volatile Job running;
    private static volatile String loadedModelId = "";
    private static volatile String loadedPath = "";
    private static volatile int loadedCtx;
    private static volatile int loadedThreads;

    private LlmEngine() { }

    /** 全局唯一 jobId（生成 / 载入 / 下载共用）。 */
    static String nextJobId() {
        return Long.toString(SEQ.incrementAndGet());
    }

    public static final class Job {
        public final String id;
        /** "init" 或 "generate"。 */
        public final String kind;
        public final String modelId;
        public volatile int ctxSize;
        public volatile int threads;
        public volatile boolean done;
        public volatile boolean cancelled;
        public volatile boolean stopHit;
        public volatile String hitStop = "";
        public volatile String error = "";
        public volatile int tokens;
        public volatile long startMs;
        public volatile long finishedMs;
        /** 本次 prompt 的字符数（只用于日志与空答兜底文案）。 */
        public volatile int promptChars;
        /** 本次 prompt 的 token 估算值（只用于日志与空答兜底文案）。 */
        public volatile int promptEst;

        private final StringBuilder text = new StringBuilder();
        private final CountDownLatch latch = new CountDownLatch(1);
        private volatile boolean truncated;

        Job(String id, String kind, String modelId) {
            this.id = id;
            this.kind = kind;
            this.modelId = modelId;
        }

        void append(String delta, String[] stops) {
            if (delta == null || delta.isEmpty()) return;
            boolean hit = false;
            synchronized (this) {
                if (truncated) return;
                int base = text.length();
                text.append(delta);
                tokens++;
                if (stops != null) {
                    for (int i = 0; i < stops.length; i++) {
                        String s = stops[i];
                        if (s == null || s.isEmpty()) continue;
                        int from = base - s.length() + 1;
                        if (from < 0) from = 0;
                        int at = text.indexOf(s, from);
                        if (at >= 0) {
                            text.setLength(at);
                            truncated = true;
                            stopHit = true;
                            hitStop = s;
                            hit = true;
                            break;
                        }
                    }
                }
            }
            if (hit) {
                // 让原生生成循环在下一个 token 处退出（走 onComplete，不会 onError）
                try {
                    LlamaBridge.nativeCancelGenerate();
                } catch (Throwable ignored) {
                }
            }
        }

        synchronized String textSnapshot() {
            return text.toString();
        }

        void fail(String message) {
            error = message == null || message.isEmpty() ? "未知错误" : message;
            finish();
        }

        void finish() {
            if (done) return;
            synchronized (this) {
                if (done) return;
                // 空答兜底：原生侧超 n_ctx 时把 prompt 静默截断到 n_ctx-8，remaining_ctx 直接归零，
                // 生成循环一次都不跑 —— onDelta / onError 都不触发，这里照样正常收尾。
                // 结果就是「done + 空文本 + 0 token」的静默空答，网页层永远停在「思考中…」。
                // 所以收尾前补一次判定：生成任务一个 token 都没吐、也没有任何报错，就按超上下文处理。
                if (error.isEmpty() && !cancelled && !stopHit
                        && "generate".equals(kind) && tokens == 0 && text.length() == 0) {
                    error = emptyOutputError();
                    warn("LlmEngine 生成任务 " + id + " 没有任何输出（prompt " + promptChars
                            + " 字 / 估 " + promptEst + " token，n_ctx=" + ctxSize + "）");
                }
                done = true;
                finishedMs = System.currentTimeMillis();
            }
            latch.countDown();
        }

        /**
         * 空答兜底文案：按实际生效的 n_ctx 拼，没读到 ctx 时只说「超出上下文上限」。
         *
         * <p>只有 prompt 估算真的顶到上限时才说「超过上下文上限」；估算明显没超却一个 token 都没吐的
         * （例如模型第一手就吐了结束符），说成超上下文是误导，那条按「没有产生输出」报。</p>
         */
        private String emptyOutputError() {
            int ctx = ctxSize > 0 ? ctxSize : loadedCtx;
            boolean over = promptEst > 0 && ctx > 0
                    && promptEst > ctx - NATIVE_RESERVE_TAIL - NATIVE_SAFETY;
            if (over) {
                return "输入超过上下文上限（" + ctx + "），请缩短后重试";
            }
            return "模型没有产生任何输出，请重试";
        }

        boolean await(long ms) {
            try {
                return latch.await(ms, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return done;
            }
        }

        String state() {
            if (!done) return startMs > 0 ? "running" : "queued";
            if (cancelled) return "cancelled";
            return error.isEmpty() ? "done" : "error";
        }

        long elapsedMs() {
            if (startMs <= 0) return 0L;
            long end = done ? finishedMs : System.currentTimeMillis();
            long d = end - startMs;
            return d < 0 ? 0L : d;
        }
    }

    /**
     * 估算 prompt 的 token 数（只做上界，宁可估高）。
     *
     * <p>实测（Qwen2.5-0.5B-Q4_K_M，n_ctx=2048）：3915 字中文正常出字，4215 字中文被原生截断成空答，
     * 折合约 2 字/token；ASCII 文本在 BPE 下约 4 字符/token。估高了只会让用户早一点看到
     * 「请缩短后重试」，估低了还有 {@link Job#finish()} 的空答兜底接着，两头都不漏。</p>
     */
    private static int estimateTokens(String prompt) {
        int cjk = 0, other = 0;
        int n = prompt.length();
        for (int i = 0; i < n; i++) {
            // 0x2E80 往上是 CJK 部首 / 汉字 / 假名 / 全角标点 / emoji；以下按 ASCII 估
            if (prompt.charAt(i) >= 0x2E80) cjk++;
            else other++;
        }
        double t = cjk * TOKEN_PER_CJK_CHAR + other * TOKEN_PER_OTHER_CHAR + PROMPT_OVERHEAD_TOKENS;
        return (int) Math.ceil(t);
    }

    // ================= 状态查询 =================

    public static boolean isLoaded(String modelId) {
        return modelId != null && modelId.equals(loadedModelId) && !loadedPath.isEmpty();
    }

    public static boolean isBusy() {
        return running != null;
    }

    public static String loadedModelId() {
        return loadedModelId;
    }

    public static String loadedPath() {
        return loadedPath;
    }

    public static int loadedCtx() {
        return loadedCtx;
    }

    public static int loadedThreads() {
        return loadedThreads;
    }

    /** llmInfo() 的 dataJson：{libLoaded,abi,threads,modelId,modelPath,ctxSize,busy} + 诊断键。 */
    public static String infoDataJson() {
        JSONObject d = new JSONObject();
        LlmJson.put(d, "libLoaded", LlmNative.isLoaded());
        LlmJson.put(d, "abi", LlmNative.abi());
        LlmJson.put(d, "libError", LlmNative.loadError());
        LlmJson.put(d, "threads", loadedThreads);
        LlmJson.put(d, "modelId", loadedModelId);
        LlmJson.put(d, "modelPath", loadedPath);
        LlmJson.put(d, "ctxSize", loadedCtx);
        LlmJson.put(d, "busy", running != null);
        Job r = running;
        LlmJson.put(d, "runningJob", r == null ? "" : r.id);
        LlmJson.put(d, "runningKind", r == null ? "" : r.kind);
        boolean loading = r != null && "init".equals(r.kind) && !r.done;
        LlmJson.put(d, "loading", loading);
        LlmJson.put(d, "loadingModelId", loading ? r.modelId : "");
        LlmJson.put(d, "libName", LlmNative.LIB_NAME);
        return d.toString();
    }

    // ================= 载入 =================

    /**
     * 异步载入模型，立即返回 job。ctxSize / threads 传 0 表示用默认值（ctx 取清单里的值）。
     * 同一个模型已经载入时直接返回一个已完成的 job（不重复 initGenerateModel，省内存也省时间）。
     */
    public static Job startInit(final Context c, final String modelId, int ctxSize, int threads) {
        final Job job = new Job(nextJobId(), "init", modelId);
        job.ctxSize = ctxSize;
        job.threads = threads;
        JOBS.put(job.id, job);
        sweepJobs();
        if (isLoaded(modelId)) {
            job.ctxSize = loadedCtx;
            job.threads = loadedThreads;
            job.finish();
            return job;
        }
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                running = job;
                job.startMs = System.currentTimeMillis();
                try {
                    if (job.cancelled) {
                        job.finish();
                        return;
                    }
                    String err = loadModel(c, modelId, job.ctxSize, job.threads, job);
                    if (err != null) job.fail(err);
                    else job.finish();
                } catch (Throwable t) {
                    job.fail("载入异常：" + Http.describe(t));
                } finally {
                    running = null;
                }
            }
        });
        return job;
    }

    /**
     * 真正的载入；成功返回 null，失败返回可读原因。只能在工作线程上调用。
     *
     * <p>预置档（{@link LlmModels#isBundled}）多一步：文件不在 filesDir 里时先从 assets 落盘
     * （见 {@link #materializeBundled}）。原生侧只有 {@code initGenerateModel(String modelPath)}，
     * 没有 fd / offset 变体，所以必须给它一个真实可读的文件路径——openFd 直接 mmap 这条路在
     * Java 侧走不通（不是「压缩资产不可用」的问题，是原生入口根本不收 fd）。</p>
     */
    private static String loadModel(Context c, String modelId, int ctxSize, int threads, Job job) {
        if (!LlmNative.ensure()) return LlmNative.loadError();
        if (!LlmModels.isSafeId(modelId)) return "非法模型 id：" + modelId;
        LlmModels.Model m = LlmModels.find(modelId);
        File f = LlmModels.modelFile(c, modelId);
        boolean bundled = LlmModels.isBundled(modelId);
        if (bundled) {
            // 后台复检已经判过这一档不可信：不再自动预置，也不许拿 filesDir 里那份去载入
            // （它的长度 / GGUF 头是过得去的，只有 sha256 不过）。交给下载链路重新拿一份。
            if (LlmModels.bundledPoisoned(c, modelId)) {
                return "预置模型校验未通过（sha256 与清单不符），已停止自动预置：" + modelId
                        + "（先调 llmDownload 重新下载）";
            }
            boolean missing = !f.isFile() || f.length() <= 0;
            boolean stale = !missing && m != null && m.bytes > 0 && f.length() != m.bytes;
            // 预置档自愈：filesDir 里没有、或只有一份长度对不上的残file 时，直接从 assets 重新落盘。
            // 落盘先写临时文件、长度 / GGUF 头校验通过才替换，失败不会动用户已有的文件；
            // 资产不可用（没打包 / 被毒标记判过）或下载链路正在接管时不动手，交给下面原有的报错。
            if ((missing || stale) && LlmModels.bundledUsable(c, modelId) && !LlmDownloader.isActive(modelId)) {
                String err = materializeBundled(c, modelId, f);
                if (err != null) return err;
            }
        }
        if (!f.isFile() || f.length() <= 0) {
            return "模型文件不存在：" + f.getAbsolutePath()
                    + (bundled ? "（随包预置资产不可用，先调 llmDownload 下载）" : "（先调 llmDownload 下载）");
        }
        // 清单内模型才做长度校验：截断 / 被别的文件覆盖时立刻拒载，不用等原生层报「文件损坏」。
        // m == null（清单外 extra 模型）必须保持现状只过 GGUF magic，否则用户升级前已装的模型会突然载不进去。
        // 刻意不加 sha256 强制校验：2.5 GB 文件每次载入读一遍代价不合理，且同样会误伤 extra 模型。
        if (m != null && m.bytes > 0 && f.length() != m.bytes) {
            return "模型文件大小与清单不符（应为 " + m.bytes + " B，实际 " + f.length() + " B），请删掉重新下载";
        }
        String magic = readMagic(f);
        if (!"GGUF".equals(magic)) {
            return "不是 GGUF 文件（文件头 " + (magic.isEmpty() ? "读不出来" : magic) + "），请删掉重新下载";
        }
        if (LlmModels.isBundled(modelId)) scheduleBundledVerify(c, modelId, f);
        int ctx = ctxSize > 0 ? ctxSize : (m != null ? m.ctxSize : DEF_CTX);
        ctx = LlmJson.clamp(ctx, 256, 8192);
        int th = threads > 0 ? threads : DEF_THREADS;
        th = LlmJson.clamp(th, 1, 8);
        // 采样 / 上下文参数必须在 initGenerateModel 之前设（contextLength / threads 只在建 ctx 时读）
        LlamaBridge.nativeUpdateGenerationParams(DEF_TEMPERATURE, DEF_MAX_TOKENS, DEF_TOP_P, DEF_TOP_K,
                DEF_REPEAT_PENALTY, ctx, th, true, false, DEF_BATCH, 0);
        boolean ok;
        try {
            ok = LlamaBridge.initGenerateModel(f.getAbsolutePath());
        } catch (Throwable t) {
            return "载入原生调用异常：" + Http.describe(t);
        }
        if (!ok) {
            return "模型载入失败（内存不足 / 文件损坏 / 缺 libggml-cpu-android_armv*.so 变体库）";
        }
        loadedModelId = modelId;
        loadedPath = f.getAbsolutePath();
        loadedCtx = ctx;
        loadedThreads = th;
        if (job != null) {
            job.ctxSize = ctx;
            job.threads = th;
        }
        return null;
    }

    // ================= 随包预置（bundled） =================

    /** 落盘缓冲；1 MB 一次写，491 MB 大约几百次系统调用。 */
    private static final int BUNDLED_BUF = 1024 * 1024;

    /** 后台哈希复检线程：单线程、守护、低优先级，llmInit 不会被它堵住。 */
    private static final ExecutorService VERIFY_EXEC = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "llm-bundled-verify");
            t.setDaemon(true);
            t.setPriority(Thread.MIN_PRIORITY);
            return t;
        }
    });

    /** 正在复检 / 已排队的预置档，重复载入同一个模型时不会排两次。 */
    private static final ConcurrentHashMap<String, String> VERIFYING = new ConcurrentHashMap<String, String>();

    /**
     * 把预置资产从 assets 落盘到 {@code <filesDir>/models/<id>.gguf}。成功返回 null，失败返回可读原因。
     *
     * <p>只在工作线程上调用。流程：空间闸 → 删残留临时文件 → 流式拷到
     * {@code <id>.gguf.bundled-tmp}（故意不叫 {@code .part}，避免和下载续传撞名）→
     * 长度 / GGUF 头校验 → 原子改名 → 写标记 → 排后台哈希复检。</p>
     *
     * <p>打包没加 noCompress 时资产是压缩的，{@code openFd} 拿不到长度、也拿不到可直接 mmap 的 fd，
     * 这时 {@code AssetManager.open()} 照样能读——所以这里走普通流，不依赖 openFd。</p>
     */
    private static String materializeBundled(Context c, String modelId, File target) {
        if (c == null) return "预置模型落盘失败：Context 为空";
        if (LlmModels.bundledPoisoned(c, modelId)) {
            return "预置模型校验未通过（sha256 与清单不符），已停止自动预置：" + modelId + "（先调 llmDownload 重新下载）";
        }
        if (LlmDownloader.isActive(modelId)) {
            return "模型正在下载：" + modelId + "（下载完再载入）";
        }
        if (!LlmModels.bundledPresent(c, modelId)) {
            return "模型文件不存在：" + target.getAbsolutePath() + "（随包预置资产缺失，先调 llmDownload 下载）";
        }
        long asset = LlmModels.bundledAssetBytes(c, modelId);
        LlmModels.Model m = LlmModels.find(modelId);
        long want = m == null ? 0L : m.bytes;
        long need = (asset > 0 ? asset : want) + BUNDLED_BUF;
        long free = LlmDownloader.availableBytes(LlmModels.modelsDir(c));
        if (free > 0 && free < need) {
            return "存储空间不足，预置模型落盘需要 " + need + " B，可用 " + free + " B（先清理空间）";
        }
        File tmp = LlmModels.bundledTmpFile(c, modelId);
        if (tmp.isFile() && !tmp.delete()) {
            warn("LlmEngine 清不掉预置落盘残留：" + tmp.getAbsolutePath());
        }
        long copied = 0L;
        long t0 = System.currentTimeMillis();
        java.io.InputStream in = null;
        java.io.FileOutputStream out = null;
        try {
            in = c.getAssets().open(LlmModels.assetName(modelId));
            out = new java.io.FileOutputStream(tmp);
            byte[] buf = new byte[BUNDLED_BUF];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                copied += n;
            }
            out.flush();
            try {
                // 落盘 491 MB 必须落到底：改名之后才发现没写完，只能靠长度校验重拷一遍
                out.getFD().sync();
            } catch (Throwable ignored) {
            }
        } catch (Throwable t) {
            deleteQuietly(tmp);
            return "预置模型落盘失败：" + Http.describe(t);
        } finally {
            LlmDownloader.closeQuietly(in);
            LlmDownloader.closeQuietly(out);
        }
        long len = tmp.isFile() ? tmp.length() : 0L;
        if (len <= 0) {
            deleteQuietly(tmp);
            return "预置模型落盘失败：资产读出来是空的";
        }
        if (asset > 0 && len != asset) {
            deleteQuietly(tmp);
            return "预置模型落盘失败：拷贝长度 " + len + " B 与资产长度 " + asset + " B 不一致";
        }
        if (want > 0 && len != want) {
            deleteQuietly(tmp);
            return "预置模型大小与清单不符（应为 " + want + " B，实际 " + len + " B），预置资产与清单不一致";
        }
        if (!"GGUF".equals(readMagic(tmp))) {
            deleteQuietly(tmp);
            return "预置模型不是 GGUF 文件（文件头读不出来），预置资产已损坏";
        }
        // 拷贝这几秒里下载链路可能已经接手：它自己会校验并落盘，让它赢，别把它的文件顶掉
        if (LlmDownloader.isActive(modelId)) {
            deleteQuietly(tmp);
            return "模型正在下载：" + modelId + "（下载完再载入）";
        }
        // 先直接改名（Linux 的 rename(2) 本来就能原子覆盖），这样旧文件不会先被删掉再改名失败弄丢；
        // 覆盖不了才退到「删旧文件再改名」。
        if (!tmp.renameTo(target)) {
            if (!(target.exists() && target.delete() && tmp.renameTo(target))) {
                deleteQuietly(tmp);
                return "预置模型落盘失败：改名失败 " + tmp.getAbsolutePath() + " -> " + target.getAbsolutePath();
            }
        }
        LlmModels.markBundled(c, modelId);
        warn("LlmEngine 预置模型已落盘：" + modelId + "（" + len + " B，" + (System.currentTimeMillis() - t0) + " ms）");
        return null;
    }

    private static void deleteQuietly(File f) {
        if (f != null && f.isFile() && !f.delete()) warn("LlmEngine 删不掉临时文件：" + f.getAbsolutePath());
    }

    /**
     * 预置档的 sha256 复检丢到后台线程做（491 MB 要几秒，绝不能卡 llmInit）。
     *
     * <p>不阻塞载入：载入前只做长度 + GGUF 头校验；哈希结论只影响下一次。
     * 复检通过把标记升级成「已复检」，不符则写毒标记（{@link LlmModels#markBundledBad}），
     * 之后不再自动预置这一档，交给下载链路。</p>
     */
    private static void scheduleBundledVerify(final Context c, final String modelId, final File f) {
        if (c == null || f == null) return;
        final LlmModels.Model m = LlmModels.find(modelId);
        if (m == null || m.sha256 == null || m.sha256.isEmpty()) return;
        // 已经复检过 / 已经被判过不可信：不重复读 491 MB
        if (LlmModels.bundledVerified(c, modelId) || LlmModels.bundledPoisoned(c, modelId)) return;
        if (LlmDownloader.isActive(modelId)) return;
        final String mark = LlmModels.bundledMarkText(c, modelId);
        // 只复检「从 assets 落盘、还没验过」的那一份（标记以 " new" 结尾）。
        // 下载链路落盘的文件自己已经过了一遍 sha256，标记是空的，不该再白读 491 MB。
        if (!mark.endsWith(" new")) return;
        final long len = f.length();
        final long mtime = f.lastModified();
        final String path = f.getAbsolutePath();
        if (VERIFYING.putIfAbsent(modelId, path) != null) return;
        try {
            VERIFY_EXEC.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (LlmDownloader.isActive(modelId)) return;
                        if (len != f.length() || mtime != f.lastModified()) return;
                        String got = LlmDownloader.sha256OfFile(f);
                        // 复检这几秒里文件可能被下载链路整个换掉（改名 + 清标记）：
                        // 长度 / mtime 变了就说明手上这份已经不是当初那份，结论作废，不写任何标记。
                        if (len != f.length() || mtime != f.lastModified()) return;
                        if (m.sha256.equalsIgnoreCase(got)) {
                            LlmModels.markBundledVerified(c, modelId, mark);
                            warn("LlmEngine 预置模型 sha256 复检通过：" + modelId);
                        } else {
                            LlmModels.markBundledBad(c, modelId, mark, got);
                        }
                    } catch (Throwable t) {
                        warn("LlmEngine 预置模型 sha256 复检异常：" + Http.describe(t));
                    } finally {
                        VERIFYING.remove(modelId, path);
                    }
                }
            });
        } catch (Throwable t) {
            VERIFYING.remove(modelId, path);
            warn("LlmEngine 排不上预置复检线程：" + Http.describe(t));
        }
    }

    // ================= 生成 =================

    /**
     * 发起一次生成，立即返回 job。promptJson={prompt,maxTokens,temperature,threads,stop}。
     * 模型没载入时会在工作线程里先载入（顺带把 threads 用上）。
     */
    public static Job startGenerate(Context c, String modelId, String promptJson) {
        final Job job = new Job(nextJobId(), "generate", modelId);
        JSONObject p = LlmJson.parse(promptJson);
        final String prompt = LlmJson.optString(p, "prompt", "").trim();
        final int maxTokens = LlmJson.clamp(LlmJson.optInt(p, "maxTokens", DEF_MAX_TOKENS), 1, 4096);
        final double temperature = LlmJson.clamp(LlmJson.optDouble(p, "temperature", DEF_TEMPERATURE), 0d, 2d);
        final int threads = LlmJson.clamp(LlmJson.optInt(p, "threads", DEF_THREADS), 1, 8);
        final String[] stops = LlmJson.optStringArray(p, "stop");
        final Context ctx = c;
        JOBS.put(job.id, job);
        sweepJobs();
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                running = job;
                job.startMs = System.currentTimeMillis();
                try {
                    if (job.cancelled) {
                        job.finish();
                        return;
                    }
                    if (prompt.isEmpty()) {
                        job.fail("prompt 为空");
                        return;
                    }
                    if (!LlmNative.ensure()) {
                        job.fail(LlmNative.loadError());
                        return;
                    }
                    // 前置拒绝：原生侧超 n_ctx 是「静默截断 + 剩余上下文归零」，用户白等几十秒才拿到空答
                    // （实测 4215 字要等 47 秒）。估算只做上界，命中就直接拒，不进原生；
                    // 估漏了的还有 finish() 的空答兜底接着，两头都不漏。
                    // 估算放在 loadModel 之前：超长 prompt 没必要先把模型载入进来再拒
                    // （没载入时 loadModel 会白跑一遍文件 / GGUF 头校验）。
                    int est = estimateTokens(prompt);
                    if (!isLoaded(job.modelId)) {
                        // 还没载入时 loadedCtx 还是 0，不能拿它当上限：改用清单里这一档的 ctxSize 估
                        // （清单外模型退到 DEF_CTX），超长直接拒，载入后再用真实 n_ctx 复核一次。
                        LlmModels.Model m = LlmModels.find(job.modelId);
                        int guess = m != null && m.ctxSize > 0 ? m.ctxSize : DEF_CTX;
                        int guessRoom = guess - NATIVE_RESERVE_TAIL - NATIVE_SAFETY;
                        if (guessRoom > 0 && est > guessRoom) {
                            warn("LlmEngine 拒载超长 prompt：约 " + prompt.length() + " 字 / 估 " + est
                                    + " token，n_ctx=" + guess + " 可用 " + guessRoom);
                            job.fail("输入超过上下文上限（" + guess + "），请缩短后重试");
                            return;
                        }
                        String err = loadModel(ctx, job.modelId, 0, threads, job);
                        if (err != null) {
                            job.fail(err);
                            return;
                        }
                    }
                    job.ctxSize = loadedCtx;
                    job.threads = loadedThreads;
                    job.promptChars = prompt.length();
                    job.promptEst = est;
                    // 载入后用真实 n_ctx 复核（ctx 是 clamp 过的，跟清单值可能不同）
                    int ctxRoom = loadedCtx - NATIVE_RESERVE_TAIL - NATIVE_SAFETY;
                    if (ctxRoom > 0 && est > ctxRoom) {
                        warn("LlmEngine 拒载超长 prompt：约 " + prompt.length() + " 字 / 估 " + est
                                + " token，n_ctx=" + loadedCtx + " 可用 " + ctxRoom);
                        job.fail("输入超过上下文上限（" + loadedCtx + "），请缩短后重试");
                        return;
                    }
                    info("generate: n_ctx=" + loadedCtx + " threads=" + loadedThreads
                            + " promptChars=" + prompt.length() + " estTokens=" + est);
                    // temperature / maxTokens 每次生成现读；ctx / threads 传已载入的值，避免误以为能改
                    LlamaBridge.nativeUpdateGenerationParams((float) temperature, maxTokens, DEF_TOP_P, DEF_TOP_K,
                            DEF_REPEAT_PENALTY, loadedCtx, loadedThreads, true, false, DEF_BATCH, 0);
                    LlamaBridge.nativeGenerateStream(prompt, new LlamaBridge.GenStream() {
                        @Override
                        public void onDelta(String text) {
                            job.append(text, stops);
                        }

                        @Override
                        public void onComplete() {
                        }

                        @Override
                        public void onError(String message) {
                            job.error = message == null || message.isEmpty() ? "生成失败" : message;
                        }
                    });
                    job.finish();
                } catch (Throwable t) {
                    job.fail("生成异常：" + Http.describe(t));
                } finally {
                    running = null;
                }
            }
        });
        return job;
    }

    /** llmPoll 的出参：{ok,done,text,error,ms,tokens} + {state,cancelled,stopHit,kind,modelId}。 */
    public static String pollJson(String jobId) {
        Job j = jobId == null ? null : JOBS.get(jobId);
        if (j == null) return LlmJson.fail("未知生成任务 " + (jobId == null ? "" : jobId));
        JSONObject o = LlmJson.base(j.error.isEmpty(), j.textSnapshot(), j.error);
        LlmJson.put(o, "done", j.done);
        LlmJson.put(o, "ms", j.elapsedMs());
        LlmJson.put(o, "tokens", j.tokens);
        LlmJson.put(o, "state", j.state());
        LlmJson.put(o, "cancelled", j.cancelled);
        LlmJson.put(o, "stopHit", j.stopHit);
        LlmJson.put(o, "kind", j.kind);
        LlmJson.put(o, "modelId", j.modelId);
        return LlmJson.out(o);
    }

    /** llmCancel 的出参：{ok,error}。排队中的任务只置位，运行中的才调原生取消。 */
    public static String cancelJson(String jobId) {
        Job j = jobId == null ? null : JOBS.get(jobId);
        if (j == null) return LlmJson.fail("未知生成任务 " + (jobId == null ? "" : jobId));
        if (j.done) return LlmJson.out(LlmJson.base(true, "任务已结束", ""));
        j.cancelled = true;
        if (running == j) {
            try {
                LlamaBridge.nativeCancelGenerate();
            } catch (Throwable t) {
                return LlmJson.fail("取消失败：" + Http.describe(t));
            }
        }
        return LlmJson.out(LlmJson.base(true, "已请求取消", ""));
    }

    /** llmShutdown 的出参：{ok,error} + pending。释放动作排在单线程队列里，桥线程最多等 BRIDGE_WAIT_MS。 */
    public static String shutdownJson() {
        if (!LlmNative.isLoaded()) {
            loadedModelId = "";
            loadedPath = "";
            loadedCtx = 0;
            loadedThreads = 0;
            return LlmJson.out(LlmJson.base(true, "原生库未加载，无需释放", ""));
        }
        Job r = running;
        if (r != null && !r.done) {
            r.cancelled = true;
            try {
                LlamaBridge.nativeCancelGenerate();
            } catch (Throwable ignored) {
            }
        }
        final String[] err = new String[1];
        final CountDownLatch latch = new CountDownLatch(1);
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    LlamaBridge.shutdown();
                } catch (Throwable t) {
                    err[0] = "释放失败：" + Http.describe(t);
                } finally {
                    loadedModelId = "";
                    loadedPath = "";
                    loadedCtx = 0;
                    loadedThreads = 0;
                    latch.countDown();
                }
            }
        });
        boolean finished;
        try {
            finished = latch.await(BRIDGE_WAIT_MS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            finished = false;
        }
        String e = err[0];
        JSONObject o = LlmJson.base(e == null || e.isEmpty(), finished ? "模型已释放" : "释放中", e == null ? "" : e);
        LlmJson.put(o, "pending", !finished);
        return LlmJson.out(o);
    }

    // ================= 小工具 =================

    private static String readMagic(File f) {
        RandomAccessFile raf = null;
        try {
            raf = new RandomAccessFile(f, "r");
            byte[] b = new byte[4];
            raf.readFully(b);
            return new String(b, StandardCharsets.ISO_8859_1);
        } catch (Throwable t) {
            return "";
        } finally {
            if (raf != null) {
                try {
                    raf.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }
}
