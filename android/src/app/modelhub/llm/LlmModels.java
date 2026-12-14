package app.modelhub.llm;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;

import app.modelhub.Http;

/**
 * 模型清单 + 模型文件路径规则。
 *
 * <p>存储口径（跟 llamatik 一致）：{@code <filesDir>/models/<id>.gguf}，下载中是 {@code <id>.gguf.part}。
 * id 走白名单，防路径穿越。</p>
 *
 * <p>清单里的 URL 都在本机实测过（Range: bytes=0-3 → 206 + 前 4 字节 "GGUF"），{@code bytes} 是实测的
 * 精确字节数，<b>{@code sizeMb} 按 1 MB = 1048576 B 算</b>（跟网页层 web/js/llm-models.js 的口径一致，
 * 网页层会拿 sizeMb * 1048576 当下载总长的初值）。</p>
 *
 * <p><b>sha256</b>：每个档位都登记了 sha256（来源见 {@link #sha256Of} 的说明），下载落盘后必须复检，
 * 对不上就删文件并让任务失败；清单里没有 sha256 的 modelId 一律拒绝下载（fail closed）。
 *
 * <p><b>随包预置（bundled）已取消（2026-12-14）</b>：{@link #BUNDLED_ID} 置空、清单里
 * 没有任何一档带 bundled=true，所以构建脚本不再往 {@code assets/models/} 里塞模型，
 * APK 回到不含端侧模型的体积；所有档位一律走运行时下载。
 * 预置机制本身（{@link #bundledMarkFile} 标记位 / {@link #bundledBadFile} 毒标记 /
 * 落盘 / 后台复检）原样保留、当前不可达：{@link #isBundled} 恒为 false。
 * 将来要恢复只需把 BUNDLED_ID 填回 id，并把对应档位的 bundled 改回 true。</p>
 *
 * <p>网页层的候选表（web/js/llm-models.js）比这里多出来的档位，下完也会被
 * {@link #appendExtras} 扫出来标成「已装」，所以两边清单不需要逐条对齐。</p>
 */
public final class LlmModels {
    /** filesDir 下放模型的子目录名。 */
    public static final String MODELS_DIR = "models";
    /** APK assets 里放预置模型的目录（对应仓库里的 android/assets/models/）。 */
    public static final String ASSETS_DIR = "models";
    /**
     * 随包预置的那一档。<b>已取消预置（2026-12-14）</b>：置空后两个构建脚本都解析不到 id
     * （build-apk.sh / build-apk-win.ps1 的正则要求引号里至少一个字符），直接跳过模型打包，
     * 不会再出现「找不到预置模型源文件」以外的任何模型段行为。
     */
    public static final String BUNDLED_ID = "";
    /** 预置已落盘标记：<filesDir>/models/<id>.gguf.bundled（内容「长度 sha256 资产长度」）。 */
    private static final String BUNDLED_MARK_SUFFIX = ".gguf.bundled";
    /** 预置毒标记：<filesDir>/models/<id>.gguf.bundled-bad（内容「清单 sha256 实际 sha256」）。 */
    private static final String BUNDLED_BAD_SUFFIX = ".gguf.bundled-bad";
    /** 预置落盘临时文件：<filesDir>/models/<id>.gguf.bundled-tmp（故意不叫 .part，避免和下载续传撞名）。 */
    private static final String BUNDLED_TMP_SUFFIX = ".gguf.bundled-tmp";
    /** id 白名单：只允许字母数字点下划线连字符，1-64 位，不以 . 开头（口径同 app.modelhub.Store）。 */
    private static final String ID_PATTERN = "[A-Za-z0-9._-]{1,64}";
    private static final String HF = "https://huggingface.co/";
    private static final String MIRROR = "https://hf-mirror.com/";

    public static final class Model {
        public final String id;
        public final String name;
        public final String quant;
        /** 1 MB = 1048576 B。 */
        public final long sizeMb;
        /** 实测的精确字节数（Content-Range 总长）。 */
        public final long bytes;
        public final String url;
        public final String fallbackUrl;
        public final String license;
        public final int ctxSize;
        public final String note;
        /** 小写 hex 的 sha256；空串表示没登记（这种 modelId 不许下载）。 */
        public final String sha256;
        /** 随包预置（装完即用，不需要下载）。<b>已取消预置</b>：当前五档全是 false。 */
        public final boolean bundled;

        Model(String id, String name, String quant, long sizeMb, long bytes, String url, String fallbackUrl,
                String license, int ctxSize, String note, String sha256) {
            this(id, name, quant, sizeMb, bytes, url, fallbackUrl, license, ctxSize, note, sha256, false);
        }

        Model(String id, String name, String quant, long sizeMb, long bytes, String url, String fallbackUrl,
                String license, int ctxSize, String note, String sha256, boolean bundled) {
            this.id = id;
            this.name = name;
            this.quant = quant;
            this.sizeMb = sizeMb;
            this.bytes = bytes;
            this.url = url;
            this.fallbackUrl = fallbackUrl;
            this.license = license;
            this.ctxSize = ctxSize;
            this.note = note;
            this.sha256 = sha256 == null ? "" : sha256;
            this.bundled = bundled;
        }
    }

    private static final Model[] CATALOG = new Model[] {
        new Model("qwen2.5-0.5b-instruct-q4_k_m", "Qwen2.5 0.5B 指令版", "Q4_K_M", 469L, 491400032L,
                MIRROR + "Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf",
                HF + "Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf",
                "Apache-2.0", 2048, "最轻的一档，2 GB 内存的机器也能跑；中文够用，速度最快。",
                "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db"),
        new Model("qwen2.5-1.5b-instruct-q3_k_m", "Qwen2.5 1.5B 指令版（省内存）", "Q3_K_M", 882L, 924455968L,
                MIRROR + "Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q3_k_m.gguf",
                HF + "Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q3_k_m.gguf",
                "Apache-2.0", 2048, "比 Q4 略糙一点，体积小四分之一；内存吃紧时选它。",
                "58cb5c05ecef48e82961f1a2be6544145ea26136f69dddda4bbbd092f0e4b993"),
        new Model("qwen2.5-1.5b-instruct-q4_k_m", "Qwen2.5 1.5B 指令版", "Q4_K_M", 1066L, 1117320736L,
                MIRROR + "Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
                HF + "Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
                "Apache-2.0", 4096, "推荐档：中文明显更好，4 GB 以上内存的机器跑得动。",
                "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e"),
        new Model("qwen2.5-3b-instruct-q4_k_m", "Qwen2.5 3B 指令版", "Q4_K_M", 2007L, 2104932768L,
                MIRROR + "Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
                HF + "Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
                "Apache-2.0", 4096, "最重的一档，6 GB 以上内存再考虑；手机上首字会慢。",
                "626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d"),
        new Model("qwen3-4b-instruct-2507-q4_k_m", "Qwen3 4B 指令版 2507", "Q4_K_M", 2382L, 2497281120L,
                MIRROR + "unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
                HF + "unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
                "Apache-2.0", 4096, "llamatik 清单里 agentSupport=Recommended；需要 8 GB 以上内存。",
                "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597"),
    };

    private LlmModels() { }

    public static Model[] catalog() {
        Model[] copy = new Model[CATALOG.length];
        System.arraycopy(CATALOG, 0, copy, 0, CATALOG.length);
        return copy;
    }

    public static Model find(String id) {
        if (id == null) return null;
        for (int i = 0; i < CATALOG.length; i++) {
            if (CATALOG[i].id.equals(id)) return CATALOG[i];
        }
        return null;
    }

    /**
     * 清单里登记的 sha256（小写 hex）。清单外的 modelId 返回空串——调用方必须按 fail closed 处理。
     *
     * <p>取值来源：huggingface.co 的仓库文件接口（{@code /api/models/<repo>/tree/main?recursive=1}）
     * 里每个 LFS 文件的 {@code lfs.oid}，它就是文件内容的 sha256；同一份接口给出的 {@code size}
     * 与这里登记的 {@code bytes} 逐档一致。其中 0.5B 一档另外做过整文件下载复算，
     * sha256 与登记值完全相同（证据见 E:/apk/.tmp/llm-native/verify/sha256-evidence.json）。</p>
     */
    static String sha256Of(String id) {
        Model m = find(id);
        return m == null || m.sha256 == null ? "" : m.sha256;
    }

    /** id 白名单校验，非法直接抛（调用方先用 isSafeId 判过）。 */
    public static void checkId(String id) {
        if (id == null || !id.matches(ID_PATTERN) || id.startsWith(".")) {
            throw new IllegalArgumentException("bad model id");
        }
    }

    public static boolean isSafeId(String id) {
        return id != null && id.matches(ID_PATTERN) && !id.startsWith(".");
    }

    /** <filesDir>/models，不存在就建。 */
    public static File modelsDir(Context c) {
        File d = new File(c.getFilesDir(), MODELS_DIR);
        if (!d.isDirectory()) d.mkdirs();
        return d;
    }

    /** 完整模型文件：<filesDir>/models/<id>.gguf */
    public static File modelFile(Context c, String id) {
        checkId(id);
        return new File(modelsDir(c), id + ".gguf");
    }

    /** 下载中的临时文件：<filesDir>/models/<id>.gguf.part（断点续传靠它） */
    public static File partFile(Context c, String id) {
        checkId(id);
        return new File(modelsDir(c), id + ".gguf.part");
    }

    // ================= 随包预置（bundled） =================

    /** 预置资产路径：assets/models/<id>.gguf。 */
    static String assetName(String id) {
        return ASSETS_DIR + "/" + id + ".gguf";
    }

    /** 预置落盘标记文件：<filesDir>/models/<id>.gguf.bundled。 */
    static File bundledMarkFile(Context c, String id) {
        checkId(id);
        return new File(modelsDir(c), id + BUNDLED_MARK_SUFFIX);
    }

    /** 预置毒标记文件：<filesDir>/models/<id>.gguf.bundled-bad。 */
    static File bundledBadFile(Context c, String id) {
        checkId(id);
        return new File(modelsDir(c), id + BUNDLED_BAD_SUFFIX);
    }

    /** 预置落盘临时文件：<filesDir>/models/<id>.gguf.bundled-tmp。 */
    static File bundledTmpFile(Context c, String id) {
        checkId(id);
        return new File(modelsDir(c), id + BUNDLED_TMP_SUFFIX);
    }

    /** 这个 id 是不是随包预置的那一档（清单里带 bundled 标记）。 */
    static boolean isBundled(String id) {
        Model m = find(id);
        return m != null && m.bundled;
    }

    /**
     * 预置资产的字节数；取不到（资产不存在 / 被压缩导致 openFd 不可用 / 不是文件）返回 -1。
     *
     * <p>只在预置档上调用。用 {@code openFd} 是因为它不读正文：491 MB 的资产如果走
     * {@code open()+available()} 既慢又不准（压缩资产读不出真实长度）。</p>
     */
    static long bundledAssetBytes(Context c, String id) {
        if (c == null || !isSafeId(id)) return -1L;
        android.content.res.AssetFileDescriptor afd = null;
        try {
            afd = c.getAssets().openFd(assetName(id));
            long len = afd.getLength();
            return len > 0 ? len : -1L;
        } catch (Throwable t) {
            return -1L;
        } finally {
            if (afd != null) {
                try {
                    afd.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    /**
     * assets 里到底有没有这份预置资产（只开流不读正文）。
     *
     * <p>资产被压缩（打包没加 noCompress）时 {@code openFd} 会抛，{@link #bundledAssetBytes}
     * 拿不到长度，所以「有没有」必须单独判一次；落盘时也会退回普通流。</p>
     */
    static boolean bundledPresent(Context c, String id) {
        if (c == null || !isSafeId(id)) return false;
        java.io.InputStream in = null;
        try {
            in = c.getAssets().open(assetName(id));
            return true;
        } catch (Throwable t) {
            return false;
        } finally {
            LlmDownloader.closeQuietly(in);
        }
    }

    /** 后台哈希复检是否已经把这一档判成「不可信」（毒标记在）。 */
    static boolean bundledPoisoned(Context c, String id) {
        return c != null && isSafeId(id) && bundledBadFile(c, id).isFile();
    }

    /**
     * 这一档能不能走预置落盘：清单带 bundled 标记、没被毒标记判过、assets 里确实有这份资产。
     *
     * <p>和 {@link #bundledReady} 的区别：这里<b>不</b>要求资产长度与清单一致——长度对不上时
     * {@link LlmEngine} 落盘会自己拒（临时文件校验不过就删），不该在门口就把「资产在」这件事
     * 否掉；长度取不到（压缩资产）也照样可用。</p>
     */
    static boolean bundledUsable(Context c, String id) {
        return c != null && isBundled(id) && !bundledPoisoned(c, id) && bundledPresent(c, id);
    }

    /** 读标记文件内容（去掉首尾空白）；不存在返回空串。 */
    private static String readMark(File f) {
        if (f == null || !f.isFile()) return "";
        java.io.InputStream in = null;
        try {
            in = new java.io.FileInputStream(f);
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream(160);
            byte[] buf = new byte[512];
            int n;
            while ((n = in.read(buf)) > 0) {
                bo.write(buf, 0, n);
                if (bo.size() > 4096) break;
            }
            return new String(bo.toByteArray(), "UTF-8").trim();
        } catch (Throwable t) {
            return "";
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private static void writeMark(File f, String content) {
        if (f == null) return;
        java.io.OutputStream out = null;
        try {
            out = new java.io.FileOutputStream(f);
            out.write(content.getBytes("UTF-8"));
            out.flush();
        } catch (Throwable ignored) {
        } finally {
            if (out != null) {
                try {
                    out.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    /**
     * 预置是否已就绪（装完即用）：清单带 bundled 标记、assets 里确实有这份资产、
     * 资产长度与清单一致（长度取不到时不判，只靠落盘后的长度校验）、且没被毒标记判过不可信。
     *
     * <p>只做「不读正文」的判断（开流 / openFd 拿长度），所以能安全地在桥线程上跑
     * （llmModels 就是这么调的）。</p>
     */
    static boolean bundledReady(Context c, String id) {
        if (c == null || !isBundled(id)) return false;
        if (bundledPoisoned(c, id)) return false;
        if (!bundledPresent(c, id)) return false;
        Model m = find(id);
        long asset = bundledAssetBytes(c, id);
        return m != null && (asset < 0 || asset == m.bytes);
    }

    /** 标记文件内容（去掉首尾空白）；没有标记 / id 非法返回空串。 */
    static String bundledMarkText(Context c, String id) {
        if (c == null || !isSafeId(id)) return "";
        return readMark(bundledMarkFile(c, id));
    }

    /** 标记前缀「清单 bytes + 清单 sha256」：清单换了版本这里就跟着变，旧标记自动失效。 */
    private static String markWant(String id) {
        Model m = find(id);
        return m == null ? "" : m.bytes + " " + m.sha256;
    }

    /**
     * 落盘标记是否已经是「sha256 复检通过」。
     *
     * <p>标记只描述「<filesDir> 里这份文件的 sha256 等于清单登记值」，不描述它是从
     * assets 落盘的还是下载来的——两者内容相同，判据也相同。清单 sha256 变了（换版本）
     * 标记就自动失效，下一次载入会重新排一次后台复检。</p>
     */
    static boolean bundledVerified(Context c, String id) {
        if (c == null || !isBundled(id)) return false;
        return (markWant(id) + " ok").equals(bundledMarkText(c, id));
    }

    /**
     * 预置落盘成功后写标记（内容「长度 sha256 new」= 已落盘、哈希还没复检）。
     *
     * <p>落盘发生在 {@link LlmEngine} 的工作线程里，复检在另一个后台线程；
     * 标记只是给下一次载入看的，不阻塞 llmInit。</p>
     */
    static void markBundled(Context c, String id) {
        if (c == null || !isBundled(id)) return;
        writeMark(bundledMarkFile(c, id), markWant(id) + " new");
    }

    /**
     * 后台哈希复检通过：把标记升级成「长度 sha256 ok」。
     *
     * <p>只有标记仍是 {@code expectedMark} 时才写——复检那几秒里下载链路可能已经
     * 把文件换掉并清了标记（{@link #clearBundledMark}），这时候必须作罢，
     * 否则会给一份来路不明的文件盖上「已复检」的章。</p>
     */
    static void markBundledVerified(Context c, String id, String expectedMark) {
        if (c == null || !isBundled(id) || expectedMark == null) return;
        if (!expectedMark.equals(bundledMarkText(c, id))) return;
        writeMark(bundledMarkFile(c, id), markWant(id) + " ok");
    }

    /**
     * 后台哈希复检不过：写毒标记并删掉标记位，之后不再自动预置这一档，
     * 网页层看到的也不再是「已内置」，用户可以走下载链路重新拿一份。
     *
     * <p>同样只在标记仍是 {@code expectedMark} 时才动手：文件要是已经被下载链路换过，
     * 这次复检说的就是旧文件，不能拿它去毒一份新文件。</p>
     */
    static void markBundledBad(Context c, String id, String expectedMark, String gotSha) {
        if (c == null || !isBundled(id) || expectedMark == null) return;
        if (!expectedMark.equals(bundledMarkText(c, id))) return;
        Model m = find(id);
        String want = m == null ? "" : m.sha256;
        writeMark(bundledBadFile(c, id), want + " " + (gotSha == null ? "" : gotSha));
        File mark = bundledMarkFile(c, id);
        if (mark.isFile() && !mark.delete()) warn("LlmModels 清不掉预置标记：" + mark.getAbsolutePath());
        // 刻意不在这里删 filesDir 里的那份模型文件：复检是跟原生载入并排跑的（落盘后立刻排队），
        // 此刻原生层可能正拿着这个路径在读，删掉会把它正在读的文件抽走，载入报出一句莫名其妙的错。
        // 「不能再拿它载入」由 LlmEngine.loadModel 开头的毒标记闸门负责；这份文件留给下载链路处理
        // （runDownload 复检不过会 clearBundledMark + 删文件重下，复检通过同样会清掉标记）。
        warn("LlmModels 预置模型 sha256 与清单不符，已停止自动预置：" + id
                + "（清单 " + want + "，实际 " + (gotSha == null || gotSha.isEmpty() ? "算不出来" : gotSha) + "）");
    }

    /** 清掉这一档的预置标记（下载链路覆盖 / 删除模型文件时必须跟着清，否则标记与文件对不上）。 */
    static void clearBundledMark(Context c, String id) {
        if (c == null || !isSafeId(id)) return;
        File[] fs = { bundledMarkFile(c, id), bundledBadFile(c, id) };
        for (int i = 0; i < fs.length; i++) {
            if (fs[i].isFile() && !fs[i].delete()) warn("LlmModels 清不掉预置标记：" + fs[i].getAbsolutePath());
        }
    }

    /** 打日志失败（极端情况）不能影响清单流程，所以吞掉。 */
    private static void warn(String message) {
        try {
            android.util.Log.w("ModelHub", message);
        } catch (Throwable ignored) {
        }
    }

    /**
     * 把 models 目录里「清单外但已经装好」的 .gguf 也列出来（网页层的候选表可能比原生清单多，
     * 下载完必须能显示成已装，否则网页永远以为没装）。文件名去掉 .gguf 后必须过 id 白名单。
     */
    private static void appendExtras(Context c, JSONArray arr) {
        File[] fs = modelsDir(c).listFiles();
        if (fs == null) return;
        for (int i = 0; i < fs.length; i++) {
            File f = fs[i];
            if (!f.isFile()) continue;
            String n = f.getName();
            if (!n.endsWith(".gguf")) continue;
            String id = n.substring(0, n.length() - 5);
            if (!isSafeId(id) || find(id) != null) continue;
            long len = f.length();
            if (len <= 0) continue;
            File p = partFile(c, id);
            long plen = p.isFile() ? p.length() : 0L;
            try {
                JSONObject o = new JSONObject();
                LlmJson.put(o, "id", id);
                LlmJson.put(o, "name", id);
                LlmJson.put(o, "sizeMb", len / 1048576L);
                LlmJson.put(o, "quant", "");
                LlmJson.put(o, "installed", true);
                LlmJson.put(o, "path", f.getAbsolutePath());
                LlmJson.put(o, "url", "");
                LlmJson.put(o, "fallbackUrl", "");
                LlmJson.put(o, "license", "");
                LlmJson.put(o, "ctxSize", 0);
                LlmJson.put(o, "bytes", len);
                LlmJson.put(o, "partial", plen > 0);
                LlmJson.put(o, "partialBytes", plen);
                LlmJson.put(o, "note", "清单外模型（本地已安装）");
                LlmJson.put(o, "extra", true);
                LlmJson.put(o, "sha256", "");
                arr.put(o);
            } catch (Throwable ignored) {
                // 单个条目构造失败不影响整张表
            }
        }
    }

    /** 网页层 llmModels() 的出参：{ok,text,error,models:[{id,name,sizeMb,quant,installed,path,...}]} */
    public static String toJson(Context c) {
        try {
            JSONArray arr = new JSONArray();
            for (int i = 0; i < CATALOG.length; i++) {
                Model m = CATALOG[i];
                File f = modelFile(c, m.id);
                File p = partFile(c, m.id);
                long len = f.isFile() ? f.length() : 0L;
                long plen = p.isFile() ? p.length() : 0L;
                // 预置档：assets 里有这份资产就算「已就绪」（装完即用，首次载入时由 LlmEngine 落盘），
                // 不需要下载。bytes 报清单值而不是 0，网页层拿它当下载总长初值时不会被 0 除。
                boolean ready = m.bundled && len <= 0 && bundledReady(c, m.id);
                JSONObject o = new JSONObject();
                LlmJson.put(o, "id", m.id);
                LlmJson.put(o, "name", m.name);
                LlmJson.put(o, "sizeMb", m.sizeMb);
                LlmJson.put(o, "quant", m.quant);
                LlmJson.put(o, "installed", len > 0 || ready);
                LlmJson.put(o, "bundled", m.bundled);
                LlmJson.put(o, "path", f.getAbsolutePath());
                LlmJson.put(o, "url", m.url);
                LlmJson.put(o, "fallbackUrl", m.fallbackUrl);
                LlmJson.put(o, "license", m.license);
                LlmJson.put(o, "ctxSize", m.ctxSize);
                LlmJson.put(o, "bytes", len > 0 ? len : (ready ? m.bytes : 0L));
                LlmJson.put(o, "partial", plen > 0);
                LlmJson.put(o, "partialBytes", plen);
                LlmJson.put(o, "note", m.note);
                LlmJson.put(o, "sha256", m.sha256);
                arr.put(o);
            }
            appendExtras(c, arr);
            JSONObject root = LlmJson.base(true, "共 " + arr.length() + " 个模型", "");
            LlmJson.put(root, "models", arr);
            return LlmJson.out(root);
        } catch (Throwable t) {
            return LlmJson.fail("读取模型清单失败：" + Http.describe(t));
        }
    }
}
