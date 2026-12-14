package app.modelhub.llm;

import android.content.Context;
import android.os.StatFs;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicInteger;

import app.modelhub.Http;

/**
 * 模型下载（断点续传）。
 *
 * <p>落盘口径：下到 {@code <filesDir>/models/<id>.gguf.part}，校验通过后改名成
 * {@code <id>.gguf}。续传靠 Range 头 + .part 已有的长度，进程被杀重进后接着下。</p>
 *
 * <p>安全（三道闸，全部 fail closed）：
 * <ol>
 * <li><b>modelId 白名单</b>：{@code [A-Za-z0-9._-]{1,64}} 且不以 . 开头（口径同 app.modelhub.Store），防路径穿越。</li>
 * <li><b>地址闸</b>：只允许 <b>https</b>（明文 http 一律拒绝），主机必须在 {@link #HOST_ALLOW} 里
 * （精确或「.域名」后缀匹配），并且过 {@link app.modelhub.Http} 的私网判定——字面地址和 DNS 解析出来的
 * 地址都不能落在回环 / 私网 / 链路本地范围。{@code start()} 在桥线程上只做纯字符串部分
 * （{@link #staticProblem}，不联网、不解析 DNS，不会卡 WebView 线程）；工作线程的 {@code open()}
 * 对<b>每一跳</b>（含重定向后的地址）都重跑一遍，并补上 {@link app.modelhub.Http#preflight} 的 DNS 那道。</li>
 * <li><b>sha256</b>：见下面的「校验」。</li>
 * </ol></p>
 *
 * <p>校验：落盘后用 {@link MessageDigest} 复算 sha256，必须等于 {@link LlmModels#sha256Of(String)}
 * 登记的值；<b>对不上就删文件并让任务失败</b>。清单里没登记 sha256 的 modelId 一律拒绝下载（不降级成只警告）。
 * 已装好的旧文件在「不用重下」这条捷径上也要过同一道 sha256，不过就删掉重下。
 * 文件头必须是 "GGUF"。<b>长度以服务器给的 Content-Range / Content-Length 为权威</b>——清单里登记的字节数
 * 只用来提示偏差（超过 0.5% 给 warn），绝不拿它当「已经下完」的判据（远端重传同路径后清单会过期）。
 * 断点与服务器对不上（206 起点不一致 / 416 / 本地已不小于服务器总长）时，自动清掉 .part 从 0 重下，最多两轮。</p>
 *
 * <p>单线程下载队列：同一个模型重复请求会直接复用正在跑的 jobId，不会并发下两个 G。</p>
 */
public final class LlmDownloader {
    /**
     * 模型下载允许的主机（精确匹配，或「.域名」后缀匹配，口径同 {@code Http.KEY_HOSTS}）。
     *
     * <p>取值证据：清单里的两个下载源（{@code LlmModels.MIRROR} = hf-mirror.com、
     * {@code LlmModels.HF} = huggingface.co），加上本机实测重定向链的唯一落点
     * {@code us.aws.cdn.hf.co}（证据见 E:/apk/.tmp/llm-native/redirect-hosts.json：
     * hf-mirror.com[308] → huggingface.co[302] → us.aws.cdn.hf.co[206]）。</p>
     *
     * <p>2026-12-13 captain 收紧：原先第三项是 {@code hf.co}，它按 {@code endsWith(".hf.co")}
     * 会放行整个 {@code *.hf.co} 域（HF 全部 CDN 落点），而实测链只到 {@code us.aws.cdn.hf.co}。
     * 现改成精确落点；匹配口径见 {@link #hostAllowed}，仍是「精确或 .后缀」，
     * 所以 {@code x.us.aws.cdn.hf.co} 这类同前缀子域仍放行，其它 hf.co 域一律拒绝（fail closed）。
     * 换 CDN 落点时必须同步这里，否则下载会以「不在白名单」明确报错而不是静默放行。</p>
     */
    private static final String[] HOST_ALLOW = { "hf-mirror.com", "huggingface.co", "us.aws.cdn.hf.co" };
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 20000;
    private static final int READ_TIMEOUT_MS = 30000;
    private static final int BUFFER = 64 * 1024;
    /** 允许的清单字节数偏差（0.5%），超过只 warn。 */
    private static final double SIZE_TOLERANCE = 0.005d;
    /** 任务表里「已结束」的任务最多留几条，超了按结束时间从旧到新淘汰。 */
    private static final int MAX_FINISHED_JOBS = 8;
    /** 「已结束」的任务最多留多久（毫秒），超时的在下一次登记任务时清掉。 */
    private static final long FINISHED_KEEP_MS = 10L * 60L * 1000L;

    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "llm-download");
            t.setDaemon(true);
            return t;
        }
    });

    private static final ConcurrentHashMap<String, Job> JOBS = new ConcurrentHashMap<String, Job>();
    private static final ConcurrentHashMap<String, String> ACTIVE_BY_MODEL = new ConcurrentHashMap<String, String>();

    /** 打日志失败（极端情况）不能影响下载流程，所以吞掉。 */
    private static void warn(String message) {
        try {
            Log.w("ModelHub", message);
        } catch (Throwable ignored) {
        }
    }

    /** 主机是否在 {@link #HOST_ALLOW} 里（精确或「.域名」后缀匹配）。 */
    private static boolean hostAllowed(String host) {
        if (host == null) return false;
        String h = host.trim().toLowerCase(java.util.Locale.ROOT);
        if (h.isEmpty()) return false;
        for (int i = 0; i < HOST_ALLOW.length; i++) {
            String k = HOST_ALLOW[i];
            if (h.equals(k) || h.endsWith("." + k)) return true;
        }
        return false;
    }

    /**
     * 纯字符串地址闸（不联网、不解析 DNS，桥线程上能跑）：<b>只允许 https</b> + 主机必须在
     * {@link #HOST_ALLOW} 里。格式 / 缺主机 / 端口 / 带账号密码 / 私网字面地址这些交给
     * {@link app.modelhub.Http#hostProblem} 判（它会把格式错误说清楚），这里不重复。
     *
     * @return null 表示这一层放行
     */
    private static String schemeHostProblem(String url) {
        if (url == null || url.trim().isEmpty()) return null;
        java.net.URI u;
        try {
            u = new java.net.URI(url.trim());
        } catch (Exception e) {
            return null; // 格式错误交给 Http.hostProblem 报
        }
        String scheme = u.getScheme();
        if (scheme != null && !scheme.equalsIgnoreCase("https")) {
            return "模型下载只允许 https，已拒绝 " + scheme + " 协议";
        }
        String host = u.getHost();
        if (host == null || host.trim().isEmpty()) return null; // 缺主机交给 Http.hostProblem 报
        if (!hostAllowed(host)) {
            return "「" + host + "」不在模型下载主机白名单里（只允许 hf-mirror.com / huggingface.co 与 us.aws.cdn.hf.co）";
        }
        return null;
    }

    /** 不联网的完整地址闸：https-only + 主机白名单 + Http 的字面校验。 */
    private static String staticProblem(String url) {
        String problem = schemeHostProblem(url);
        if (problem != null) return problem;
        return Http.hostProblem(url, false);
    }

    /** 整文件 sha256（小写 hex）。算不出来返回空串，调用方按「不通过」处理。 */
    static String sha256OfFile(File f) {
        InputStream in = null;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            in = new FileInputStream(f);
            byte[] buf = new byte[BUFFER];
            int n;
            while ((n = in.read(buf)) > 0) {
                md.update(buf, 0, n);
            }
            return toHex(md.digest());
        } catch (Throwable t) {
            return "";
        } finally {
            closeQuietly(in);
        }
    }

    static String toHex(byte[] b) {
        char[] digits = "0123456789abcdef".toCharArray();
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (int i = 0; i < b.length; i++) {
            int v = b[i] & 0xff;
            sb.append(digits[v >>> 4]).append(digits[v & 0x0f]);
        }
        return sb.toString();
    }

    /**
     * 登记新任务前清一次任务表：已结束的任务只留最近 {@link #MAX_FINISHED_JOBS} 条，
     * 且不超过 {@link #FINISHED_KEEP_MS}，超出的按结束时间从旧到新淘汰。
     *
     * <p>没结束的任务（排队 / 运行中）<b>永远不淘汰</b>——淘汰了网页层轮询会拿到「未知下载任务」。
     * {@code ACTIVE_BY_MODEL} 只在下载跑完的 finally 里 remove，本身不会涨。</p>
     */
    private static void sweepJobs() {
        long now = System.currentTimeMillis();
        for (Job j : JOBS.values()) {
            if (j.done && j.finishedMs > 0 && now - j.finishedMs > FINISHED_KEEP_MS && JOBS.remove(j.id, j)) {
                warn("LlmDownloader 清理超时任务 " + j.id + "（" + j.modelId + "）");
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
                // finishedMs 还没写出来的（刚结束）当成最新的，绝不淘汰
                long af = a.finishedMs > 0 ? a.finishedMs : Long.MAX_VALUE;
                long bf = b.finishedMs > 0 ? b.finishedMs : Long.MAX_VALUE;
                return af < bf ? -1 : (af > bf ? 1 : 0);
            }
        });
        int drop = left.size() - MAX_FINISHED_JOBS;
        for (int i = 0; i < drop; i++) {
            Job j = left.get(i);
            if (JOBS.remove(j.id, j)) {
                warn("LlmDownloader 任务表超上限（" + MAX_FINISHED_JOBS + "），淘汰已结束任务 " + j.id + "（" + j.modelId + "）");
            }
        }
    }

    private LlmDownloader() { }

    public static final class Job {
        public final String id;
        public final String modelId;
        public final String url;
        public final long expected;
        public volatile long bytes;
        public volatile long total;
        public volatile boolean done;
        public volatile boolean cancelled;
        public volatile String error = "";
        public volatile String warn = "";
        public volatile long startMs;
        public volatile long finishedMs;
        public volatile String path = "";

        Job(String id, String modelId, String url, long expected) {
            this.id = id;
            this.modelId = modelId;
            this.url = url;
            this.expected = expected;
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

    /** llmDownload 的出参：{ok,jobId,error}。同一个模型已在下就复用旧 jobId。 */
    public static String start(Context c, String modelId, String url, long sizeMb) {
        if (c == null) return LlmJson.fail("LlmBridge 未绑定 Context（请用 new LlmBridge(this)）");
        if (!LlmModels.isSafeId(modelId)) return LlmJson.fail("非法模型 id（只允许 [A-Za-z0-9._-]{1,64} 且不以 . 开头）");
        String u = url == null ? "" : url.trim();
        if (u.isEmpty()) {
            LlmModels.Model m = LlmModels.find(modelId);
            if (m == null) return LlmJson.fail("url 为空，且清单里没有 " + modelId);
            u = m.url;
        }
        // 纯字符串闸（不联网、不解析 DNS），桥线程上跑不会卡 WebView；DNS 那道在工作线程的 open() 里
        String problem = staticProblem(u);
        if (problem != null) {
            warn("LlmDownloader 拒绝下载地址：" + problem + " ← " + u);
            return LlmJson.fail("下载地址被拒绝：" + problem);
        }
        // sha256 fail closed：清单里没登记哈希的 modelId 一律不许下（不降级成「只警告」）
        String wantSha = LlmModels.sha256Of(modelId);
        if (wantSha.isEmpty()) {
            warn("LlmDownloader 拒绝下载：清单里没有 " + modelId + " 的 sha256");
            return LlmJson.fail("清单里没有 " + modelId + " 的 sha256，拒绝下载（无法校验完整性）");
        }
        if (sizeMb < 0 || sizeMb > 1024L * 1024L) return LlmJson.fail("sizeMb 不合法");
        String active = ACTIVE_BY_MODEL.get(modelId);
        if (active != null) {
            Job old = JOBS.get(active);
            if (old != null && !old.done) {
                JSONObject o = LlmJson.base(true, "该模型正在下载，复用已有任务", "");
                LlmJson.put(o, "jobId", old.id);
                return LlmJson.out(o);
            }
        }
        long expected = 0L;
        LlmModels.Model m = LlmModels.find(modelId);
        if (m != null) expected = m.bytes;
        // 网页层传的 sizeMb 按 1 MB = 1048576 B 算（和 web/js/llm.js 的 total 初值一致）
        if (expected <= 0 && sizeMb > 0) expected = sizeMb * 1048576L;
        final Job job = new Job(LlmEngine.nextJobId(), modelId, u, expected);
        JOBS.put(job.id, job);
        ACTIVE_BY_MODEL.put(modelId, job.id);
        sweepJobs();
        final Context ctx = c;
        EXEC.execute(new Runnable() {
            @Override
            public void run() {
                job.startMs = System.currentTimeMillis();
                try {
                    runDownload(ctx, job);
                } catch (Throwable t) {
                    job.error = "下载失败：" + Http.describe(t);
                } finally {
                    job.done = true;
                    job.finishedMs = System.currentTimeMillis();
                    ACTIVE_BY_MODEL.remove(job.modelId, job.id);
                }
            }
        });
        JSONObject o = LlmJson.base(true, "下载任务已创建", "");
        LlmJson.put(o, "jobId", job.id);
        LlmJson.put(o, "expected", expected);
        return LlmJson.out(o);
    }

    /** llmDownloadPoll 的出参：{ok,done,bytes,total,error} + {state,path,warn,cancelled,ms}。 */
    public static String pollJson(String jobId) {
        Job j = jobId == null ? null : JOBS.get(jobId);
        if (j == null) return LlmJson.fail("未知下载任务 " + (jobId == null ? "" : jobId));
        JSONObject o = LlmJson.base(j.error.isEmpty(), j.state(), j.error);
        LlmJson.put(o, "done", j.done);
        LlmJson.put(o, "bytes", j.bytes);
        LlmJson.put(o, "total", j.total);
        LlmJson.put(o, "state", j.state());
        LlmJson.put(o, "cancelled", j.cancelled);
        LlmJson.put(o, "warn", j.warn);
        LlmJson.put(o, "path", j.path);
        LlmJson.put(o, "ms", j.elapsedMs());
        LlmJson.put(o, "modelId", j.modelId);
        return LlmJson.out(o);
    }

    /** 这个 jobId 是不是下载任务（llmCancel 要先分流，网页层拿下载 jobId 去撞 llmCancel）。 */
    static boolean owns(String jobId) {
        return jobId != null && JOBS.containsKey(jobId);
    }

    /**
     * 这个 modelId 是不是有下载任务在跑（排队或传输中）。
     *
     * <p>预置落盘 / 后台哈希复检都要先问一句：下载链路正在接管这个模型时，
     * 不能往同一份文件上盖预置标记，也不能拿旧文件的哈希结论去毒新文件。</p>
     */
    static boolean isActive(String modelId) {
        if (modelId == null) return false;
        String id = ACTIVE_BY_MODEL.get(modelId);
        if (id == null) return false;
        Job j = JOBS.get(id);
        return j != null && !j.done;
    }

    /** 取消：置位后下一次读缓冲就退出，已下的 .part 保留，下次续传。 */
    static String cancelJson(String jobId) {
        Job j = jobId == null ? null : JOBS.get(jobId);
        if (j == null) return LlmJson.fail("未知下载任务 " + (jobId == null ? "" : jobId));
        j.cancelled = true;
        return LlmJson.out(LlmJson.base(true, "已请求取消（已下的部分保留，下次续传）", ""));
    }

    // ================= 下载主体（工作线程） =================

    private static void runDownload(Context c, Job job) throws Exception {
        File target = LlmModels.modelFile(c, job.modelId);
        File part = LlmModels.partFile(c, job.modelId);
        job.path = target.getAbsolutePath();

        if (target.isFile() && target.length() > 0) {
            long len = target.length();
            String want = LlmModels.sha256Of(job.modelId);
            if (want.isEmpty()) {
                // 清单里没有哈希就无从校验：宁可报错，也不动用户已经装好的文件
                job.error = "清单里没有 " + job.modelId + " 的 sha256，无法校验已安装的文件，拒绝继续";
                return;
            }
            if ((job.expected <= 0 || len == job.expected) && "GGUF".equals(readMagic(target))) {
                // 大小和文件头都对也不能直接放行：已装好的文件同样要过 sha256，否则被改过的文件会被原样载入
                String got = sha256OfFile(target);
                if (want.equalsIgnoreCase(got)) {
                    // 这份文件的内容是对的，但它可能是预置落盘的那份（标记还在，甚至带毒标记）：
                    // 预置标记描述的是「assets 那份的哈希结论」，跟这份已校验的文件对不上，一律清掉。
                    LlmModels.clearBundledMark(c, job.modelId);
                    job.bytes = len;
                    job.total = len;
                    return;
                }
                warn("LlmDownloader 已装文件 sha256 不符，删掉重下：" + job.modelId
                        + "（清单 " + want + "，实际 " + (got.isEmpty() ? "算不出来" : got) + "）");
            }
            // 旧文件大小对不上、根本不是 GGUF、或者 sha256 对不上：删掉重下
            LlmModels.clearBundledMark(c, job.modelId);
            if (!target.delete()) {
                job.error = "无法删除损坏的旧模型文件：" + target.getAbsolutePath();
                return;
            }
        }

        long existing = part.isFile() ? part.length() : 0L;
        for (int attempt = 0; attempt < 2; attempt++) {
            job.bytes = existing;
            job.total = job.expected > 0 ? job.expected : 0L;
            if (transfer(c, job, part, target, existing) == 0) return;
            // 断点和服务器对不上：清掉重下
            part.delete();
            existing = 0L;
        }
        job.error = "断点续传两次都和服务器对不上，已清掉断点，请重新下载";
    }

    /** 传一轮。返回 0 = 结束（结果已写进 job），1 = 断点对不上，清掉重下。 */
    private static int transfer(Context c, Job job, File part, File target, long existing) throws Exception {
        HttpURLConnection conn = open(job.url, existing > 0 ? "bytes=" + existing + "-" : null);
        int code;
        try {
            code = conn.getResponseCode();
        } catch (Throwable t) {
            conn.disconnect();
            throw t;
        }

        if (code == 416) {
            conn.disconnect();
            if (existing <= 0) {
                job.error = "服务器拒绝下载（HTTP 416）";
                return 0;
            }
            long total = probeTotal(job.url);
            if (total > 0 && total == existing) {
                // 服务器确认：本地 .part 已经完整
                finish(c, job, part, target);
                return 0;
            }
            return 1;
        }
        if (code != 200 && code != 206) {
            String msg = safeMessage(conn);
            conn.disconnect();
            job.error = "下载失败：HTTP " + code + " " + msg;
            return 0;
        }

        boolean append = code == 206 && existing > 0;
        long total;
        if (code == 206) {
            String cr = conn.getHeaderField("Content-Range");
            long start = rangeStart(cr);
            total = rangeTotal(cr);
            if (start >= 0 && start != existing) {
                // 服务器给的起点和我们的断点对不上
                conn.disconnect();
                return 1;
            }
            if (total <= 0) total = existing + conn.getContentLength();
            if (total > 0 && existing >= total) {
                // 本地 .part 已经不小于服务器总长（脏文件）
                conn.disconnect();
                return 1;
            }
        } else {
            // 服务器忽略了 Range（整文件重发），必须从 0 重写
            append = false;
            existing = 0L;
            long len = conn.getContentLength();
            total = len > 0 ? len : 0L;
        }
        job.total = total;
        job.bytes = existing;

        long need = total > 0 ? total - existing : 0L;
        if (need > 0) {
            long avail = availableBytes(part.getParentFile());
            if (avail > 0 && avail < need) {
                conn.disconnect();
                job.error = "存储空间不足：还差 " + (need / 1048576L) + " MB，可用 " + (avail / 1048576L) + " MB";
                return 0;
            }
        }

        RandomAccessFile raf = null;
        InputStream in = null;
        long written = existing;
        try {
            raf = new RandomAccessFile(part, "rw");
            if (append) raf.seek(existing);
            else raf.setLength(0L);
            in = conn.getInputStream();
            byte[] buf = new byte[BUFFER];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (job.cancelled) {
                    raf.getFD().sync();
                    job.error = "已取消（已下的部分保留，下次续传）";
                    return 0;
                }
                raf.write(buf, 0, n);
                written += n;
                job.bytes = written;
                if (total > 0 && written > total) {
                    job.error = "下载超出服务器声明的长度（" + written + " > " + total + "），已中止";
                    return 0;
                }
            }
            raf.getFD().sync();
        } finally {
            closeQuietly(in);
            closeQuietly(raf);
            conn.disconnect();
        }

        if (total > 0 && written != total) {
            job.error = "下载不完整：" + written + " / " + total + " 字节（网络中断，重试会续传）";
            return 0;
        }
        finish(c, job, part, target);
        return 0;
    }

    /** 校验 + 改名。 */
    private static void finish(Context c, Job job, File part, File target) throws Exception {
        long len = part.isFile() ? part.length() : 0L;
        if (len <= 0) {
            job.error = "下载文件为空";
            return;
        }
        String magic = readMagic(part);
        if (!"GGUF".equals(magic)) {
            part.delete();
            job.error = "下载到的不是 GGUF 文件（文件头 " + (magic.isEmpty() ? "读不出来" : magic) + "），已删除";
            return;
        }
        // sha256 复检：不过就删文件 + 任务失败（fail closed，不降级成只警告）
        String want = LlmModels.sha256Of(job.modelId);
        if (want.isEmpty()) {
            part.delete();
            job.error = "清单里没有 " + job.modelId + " 的 sha256，已删除下载的文件";
            return;
        }
        String got = sha256OfFile(part);
        if (!want.equalsIgnoreCase(got)) {
            part.delete();
            warn("LlmDownloader sha256 不符：" + job.modelId + "（清单 " + want + "，实际 " + (got.isEmpty() ? "算不出来" : got) + "）");
            job.error = "sha256 校验失败（清单 " + want + "，实际 " + (got.isEmpty() ? "算不出来" : got) + "），已删除，请换网络后重试";
            return;
        }
        if (job.expected > 0) {
            long diff = Math.abs(len - job.expected);
            if (diff > (long) (job.expected * SIZE_TOLERANCE)) {
                job.warn = "大小与清单登记值不一致（清单 " + job.expected + "，实际 " + len + "），以实际为准";
            }
        }
        if (target.exists() && !target.delete()) {
            job.error = "无法替换旧模型文件：" + target.getAbsolutePath();
            return;
        }
        if (!part.renameTo(target)) {
            job.error = "改名失败：" + part.getAbsolutePath() + " -> " + target.getAbsolutePath();
            return;
        }
        // 预置标记指着的是被这次下载换掉的那份旧内容，必须一起清掉（否则标记与文件对不上）
        LlmModels.clearBundledMark(c, job.modelId);
        job.path = target.getAbsolutePath();
        job.bytes = len;
        job.total = len;
    }

    // ================= 连接 =================

    /**
     * 打开连接并手动跟随重定向（Range 头原样带上）。
     *
     * <p>每一跳都重跑 {@link #staticProblem}（<b>https-only</b> + 主机白名单 + Http 的字面校验）
     * 和 {@link app.modelhub.Http#preflight}（字面地址 + DNS 解析出来的地址都不能落在回环 / 私网 /
     * 链路本地范围）。keyed 传 false——模型站不在 Http 的密钥白名单里，密钥也不会发过去。</p>
     */
    private static HttpURLConnection open(String url, String range) throws Exception {
        String cur = url;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            String problem = staticProblem(cur);
            if (problem == null) problem = Http.preflight(cur, false);
            if (problem != null) {
                warn("LlmDownloader 拒绝下载地址（第 " + hop + " 跳）：" + problem + " ← " + cur);
                throw new IllegalArgumentException("下载地址被拒绝：" + problem);
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(cur).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setUseCaches(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.setRequestProperty("User-Agent", "model-hub-llm/1");
            if (range != null && !range.isEmpty()) conn.setRequestProperty("Range", range);
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.trim().isEmpty()) throw new IllegalStateException("重定向缺 Location 头");
                cur = new URL(new URL(cur), loc).toString();
                continue;
            }
            return conn;
        }
        throw new IllegalStateException("重定向次数过多（>" + MAX_REDIRECTS + "）");
    }

    /** 用 Range: bytes=0-0 问服务器总长（不读正文）。拿不到返回 0。 */
    private static long probeTotal(String url) {
        HttpURLConnection conn = null;
        try {
            conn = open(url, "bytes=0-0");
            int code = conn.getResponseCode();
            if (code != 206 && code != 200) return 0L;
            long t = rangeTotal(conn.getHeaderField("Content-Range"));
            if (t <= 0) t = conn.getContentLength();
            return t > 0 ? t : 0L;
        } catch (Throwable t) {
            return 0L;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static long rangeStart(String contentRange) {
        // "bytes 0-3/491400032"
        if (contentRange == null) return -1L;
        int sp = contentRange.indexOf(' ');
        int dash = contentRange.indexOf('-');
        if (sp < 0 || dash < 0 || dash < sp) return -1L;
        try {
            return Long.parseLong(contentRange.substring(sp + 1, dash).trim());
        } catch (RuntimeException e) {
            return -1L;
        }
    }

    private static long rangeTotal(String contentRange) {
        if (contentRange == null) return 0L;
        int slash = contentRange.lastIndexOf('/');
        if (slash < 0) return 0L;
        String t = contentRange.substring(slash + 1).trim();
        if (t.isEmpty() || "*".equals(t)) return 0L;
        try {
            return Long.parseLong(t);
        } catch (RuntimeException e) {
            return 0L;
        }
    }

    private static String safeMessage(HttpURLConnection conn) {
        try {
            String m = conn.getResponseMessage();
            return m == null ? "" : m;
        } catch (Throwable t) {
            return "";
        }
    }

    static long availableBytes(File dir) {
        try {
            StatFs ss = new StatFs(dir.getAbsolutePath());
            return ss.getAvailableBytes();
        } catch (Throwable t) {
            return 0L;
        }
    }

    static String readMagic(File f) {
        RandomAccessFile raf = null;
        try {
            raf = new RandomAccessFile(f, "r");
            byte[] b = new byte[4];
            raf.readFully(b);
            return new String(b, StandardCharsets.ISO_8859_1);
        } catch (Throwable t) {
            return "";
        } finally {
            closeQuietly(raf);
        }
    }

    static void closeQuietly(java.io.Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Throwable ignored) {
        }
    }

    /** 留个计数口子，方便以后做「同时几个下载」的诊断。 */
    static int activeCount() {
        AtomicInteger n = new AtomicInteger(0);
        for (Job j : JOBS.values()) {
            if (!j.done) n.incrementAndGet();
        }
        return n.get();
    }
}
