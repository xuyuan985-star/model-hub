package app.modelhub.llm;

import android.content.Context;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import app.modelhub.Http;
import app.modelhub.PhoneContracts;

/**
 * 端侧模型的 JS 桥：网页层通过 {@code window.NativeLlm.llm*()} 调用（9 个方法）。
 *
 * <p>这 9 个方法<b>不挂在 Native 上</b>，而是独立挂在一个叫 NativeLlm 的 JS 对象上
 * （见 PhoneContracts 的 BRIDGE NAMES 注释）：MainActivity 里加一行
 * {@code web.addJavascriptInterface(new app.modelhub.llm.LlmBridge(this), "NativeLlm");}
 * 即可，与工具层 Bridge 完全分开。</p>
 *
 * <p>实现 {@link PhoneContracts.ModelHost}：接口方法（info/models/init/generate/poll/cancel/
 * shutdown/download/downloadPoll）是宿主层 API，llm* 是给网页的壳，一一转发。</p>
 *
 * <p><b>线程</b>：@JavascriptInterface 在 WebView 的专用桥线程上跑，这里绝不做耗时活。
 * 载入 / 生成 / 下载都立刻返回一个 jobId，真正的工作在 LlmEngine / LlmDownloader 的
 * 单线程队列里；llmInit / llmShutdown 最多等 {@link LlmEngine#BRIDGE_WAIT_MS} 毫秒，
 * 没做完就带 {@code pending:true} 返回，网页层用 llmPoll(jobId) 继续看结果。</p>
 *
 * <p>任何方法都不向 JS 抛异常：出错统一返回 {@code {ok:false, error:"可读原因"}}。</p>
 */
public final class LlmBridge implements PhoneContracts.ModelHost {
    private final Context ctx;

    /** 推荐：MainActivity 传 this（内部会取 applicationContext）。 */
    public LlmBridge(Context c) {
        this.ctx = c == null ? null : c.getApplicationContext();
    }

    /** 兼容 PhoneContracts 注释里的无参写法：能查状态 / 生成，但下载会报未绑定 Context。 */
    public LlmBridge() {
        this(null);
    }

    // ================= 网页层：NativeLlm.llm* =================

    @JavascriptInterface
    public String llmInfo() {
        try {
            return info();
        } catch (Throwable t) {
            return LlmJson.fail("读取运行时信息失败：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmModels() {
        try {
            return models();
        } catch (Throwable t) {
            return LlmJson.fail("读取模型清单失败：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmInit(String modelId) {
        try {
            return init(modelId);
        } catch (Throwable t) {
            return LlmJson.fail("载入异常：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmGenerate(String modelId, String promptJson) {
        try {
            return generate(modelId, promptJson);
        } catch (Throwable t) {
            return LlmJson.fail("发起生成异常：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmPoll(String jobId) {
        try {
            return poll(jobId);
        } catch (Throwable t) {
            return LlmJson.fail("轮询异常：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmCancel(String jobId) {
        try {
            return cancel(jobId);
        } catch (Throwable t) {
            return LlmJson.fail("取消异常：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmShutdown() {
        try {
            return shutdown();
        } catch (Throwable t) {
            return LlmJson.fail("释放异常：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmDownload(String modelId, String url, long sizeMb) {
        try {
            return download(modelId, url, sizeMb);
        } catch (Throwable t) {
            return LlmJson.fail("发起下载异常：" + Http.describe(t));
        }
    }

    @JavascriptInterface
    public String llmDownloadPoll(String jobId) {
        try {
            return downloadPoll(jobId);
        } catch (Throwable t) {
            return LlmJson.fail("轮询下载异常：" + Http.describe(t));
        }
    }

    // ================= PhoneContracts.ModelHost =================

    /** {ok,text,error,dataJson}；dataJson 是 JSON 字符串，键见 LlmEngine.infoDataJson()。 */
    @Override
    public String info() {
        boolean loaded = LlmNative.isLoaded();
        String err = LlmNative.loadError();
        String text;
        if (!loaded) {
            text = "原生库未加载：" + err;
        } else if (LlmEngine.loadedModelId().isEmpty()) {
            text = "原生库已加载（" + LlmNative.abi() + "），尚未载入模型";
        } else {
            text = "已载入 " + LlmEngine.loadedModelId() + "（ctx " + LlmEngine.loadedCtx()
                    + "，threads " + LlmEngine.loadedThreads() + "）";
        }
        JSONObject o = LlmJson.base(loaded, text, loaded ? "" : err);
        LlmJson.put(o, "dataJson", LlmEngine.infoDataJson());
        return LlmJson.out(o);
    }

    /** {ok,models:[{id,name,sizeMb,quant,installed,path,...}],error} */
    @Override
    public String models() {
        if (ctx == null) return LlmJson.fail("LlmBridge 未绑定 Context（请用 new LlmBridge(this)）");
        return LlmModels.toJson(ctx);
    }

    /**
     * 载入模型。契约形状是 {ok,error,ms}；因为模型载入要几秒，桥线程最多等
     * {@link LlmEngine#BRIDGE_WAIT_MS} 毫秒，没做完就返回 {ok:true, pending:true, jobId}，
     * 网页层接着用 llmPoll(jobId) 轮询（kind="init"）。已载入的同一个模型直接秒回。
     */
    @Override
    public String init(String modelId) {
        if (ctx == null) return LlmJson.fail("LlmBridge 未绑定 Context（请用 new LlmBridge(this)）");
        if (!LlmModels.isSafeId(modelId)) {
            return LlmJson.fail("非法模型 id（只允许 [A-Za-z0-9._-]{1,64} 且不以 . 开头）");
        }
        long t0 = System.currentTimeMillis();
        LlmEngine.Job job = LlmEngine.startInit(ctx, modelId, 0, 0);
        boolean finished = job.await(LlmEngine.BRIDGE_WAIT_MS);
        long ms = finished ? job.elapsedMs() : (System.currentTimeMillis() - t0);
        JSONObject o = LlmJson.base(job.error.isEmpty(), finished ? "模型已载入" : "载入中", job.error);
        LlmJson.put(o, "ms", ms);
        LlmJson.put(o, "pending", !finished);
        LlmJson.put(o, "jobId", job.id);
        LlmJson.put(o, "modelId", modelId);
        LlmJson.put(o, "ctxSize", job.ctxSize);
        LlmJson.put(o, "threads", job.threads);
        return LlmJson.out(o);
    }

    /** {ok,jobId,error}。模型没载入时会在后台先载入再生成；promptJson={prompt,maxTokens,temperature,threads,stop}。 */
    @Override
    public String generate(String modelId, String promptJson) {
        if (ctx == null) return LlmJson.fail("LlmBridge 未绑定 Context（请用 new LlmBridge(this)）");
        if (!LlmModels.isSafeId(modelId)) {
            return LlmJson.fail("非法模型 id（只允许 [A-Za-z0-9._-]{1,64} 且不以 . 开头）");
        }
        LlmEngine.Job job = LlmEngine.startGenerate(ctx, modelId, promptJson);
        JSONObject o = LlmJson.base(true, "生成任务已创建", "");
        LlmJson.put(o, "jobId", job.id);
        LlmJson.put(o, "modelId", modelId);
        return LlmJson.out(o);
    }

    /** {ok,done,text,error,ms,tokens}（tokens 是 onDelta 次数，近似值） */
    @Override
    public String poll(String jobId) {
        return LlmEngine.pollJson(jobId);
    }

    /**
     * {ok,error}。下载任务的 jobId 也走这里：网页层没有专用的取消下载方法，是拿下载 jobId 去撞
     * llmCancel 的（暂停下载），所以先按 jobId 分流到下载器，否则下载会在后台继续跑。
     */
    @Override
    public String cancel(String jobId) {
        if (LlmDownloader.owns(jobId)) return LlmDownloader.cancelJson(jobId);
        return LlmEngine.cancelJson(jobId);
    }

    /** {ok,error}（释放可能要排队等正在跑的生成结束，慢时带 pending:true） */
    @Override
    public String shutdown() {
        return LlmEngine.shutdownJson();
    }

    /** {ok,jobId,error}。url 传空串就用清单里登记的地址。 */
    @Override
    public String download(String modelId, String url, long sizeMb) {
        if (ctx == null) return LlmJson.fail("LlmBridge 未绑定 Context（请用 new LlmBridge(this)）");
        return LlmDownloader.start(ctx, modelId, url, sizeMb);
    }

    /** {ok,done,bytes,total,error} */
    @Override
    public String downloadPoll(String jobId) {
        return LlmDownloader.pollJson(jobId);
    }
}
