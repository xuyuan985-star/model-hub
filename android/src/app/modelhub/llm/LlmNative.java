package app.modelhub.llm;

import android.os.Build;
import android.util.Log;

/**
 * 动态库加载器。
 *
 * <p>只加载一个库：{@code System.loadLibrary("llama_jni")}。实测 libllama_jni.so 的 DT_NEEDED 是
 * [libwhisper.so, liblog.so, libllama-common.so, libllama.so, libggml.so, libggml-base.so, libm, libdl, libc]，
 * 其中 libggml-base.so 又 NEED libomp.so，所以一次 loadLibrary 就把 7 个主库全拉进来。</p>
 *
 * <p>另外 7 个 libggml-cpu-android_armv*.so <b>不在</b> DT_NEEDED 里：libllama_jni.so 的 JNI_OnLoad 会调
 * llamatik_load_android_cpu_backend()，按库名逐个 dlopen + dlsym("ggml_backend_score") 挑最高分。
 * 它们必须和 libllama_jni.so 在同一个 native lib 目录里，否则 CPU 推理不可用
 * （logcat: no supported ggml CPU backend variant; CPU inference is unavailable）。</p>
 *
 * <p>加载失败不抛异常：结果用 {@link #isLoaded()} / {@link #loadError()} 取，原因是
 * 抛 UnsatisfiedLinkError 会被类初始化吞成 ExceptionInInitializerError，看不出真因。</p>
 */
public final class LlmNative {
    /** System.loadLibrary 的名字，对应 libllama_jni.so。 */
    public static final String LIB_NAME = "llama_jni";

    private static final Object LOCK = new Object();
    private static boolean tried;
    private static boolean loaded;
    private static String error = "";

    private LlmNative() { }

    /** 打日志失败（极端情况）不能把「加载失败」变成「加载崩溃」，所以吞掉。 */
    private static void warn(String message) {
        try {
            Log.w("ModelHub", message);
        } catch (Throwable ignored) {
        }
    }

    /** 幂等：第一次调用真正加载，之后直接返回缓存结果。 */
    public static boolean ensure() {
        synchronized (LOCK) {
            if (!tried) {
                tried = true;
                loaded = load();
            }
            return loaded;
        }
    }

    public static boolean isLoaded() {
        ensure();
        synchronized (LOCK) {
            return loaded;
        }
    }

    /** 加载失败的可读原因；成功时为空串。 */
    public static String loadError() {
        ensure();
        synchronized (LOCK) {
            return error;
        }
    }

    /** 设备首选 ABI（Build.SUPPORTED_ABIS[0]），拿不到返回空串。 */
    public static String abi() {
        try {
            String[] abis = Build.SUPPORTED_ABIS;
            if (abis != null && abis.length > 0 && abis[0] != null) return abis[0];
        } catch (Throwable ignored) {
        }
        return "";
    }

    private static boolean load() {
        String abi = abi();
        if (!abi.isEmpty() && !abi.startsWith("arm64")) {
            error = "当前设备 ABI 是 " + abi + "，本包只带 arm64-v8a 原生库";
            warn("LlmNative 加载失败：" + error);
            return false;
        }
        try {
            System.loadLibrary(LIB_NAME);
            return true;
        } catch (UnsatisfiedLinkError e) {
            error = explain(e);
            warn("LlmNative 加载失败：" + error);
            return false;
        } catch (Throwable t) {
            error = "加载 lib" + LIB_NAME + ".so 失败：" + msg(t);
            warn("LlmNative 加载失败：" + error);
            return false;
        }
    }

    private static String explain(UnsatisfiedLinkError e) {
        String m = msg(e);
        String lower = m.toLowerCase();
        if (lower.contains("couldn't find dso") || lower.contains("not found") || lower.contains("no such file")) {
            return "APK 里缺 lib/arm64-v8a/lib" + LIB_NAME + ".so（打包漏了 aapt add base.apk lib/arm64-v8a/*.so）";
        }
        if (lower.contains("cannot locate symbol") || lower.contains("undefined symbol") || lower.contains("is not accessible")) {
            return "原生库与 Java 声明不匹配（符号缺失）：" + m;
        }
        if (lower.contains("wrong elf class") || lower.contains("elf") || lower.contains("64-bit")) {
            return "原生库架构不匹配（只带 arm64-v8a）：" + m;
        }
        return "加载 lib" + LIB_NAME + ".so 失败：" + m;
    }

    private static String msg(Throwable t) {
        String m = t.getMessage();
        if (m == null || m.isEmpty()) return t.getClass().getSimpleName();
        return m;
    }
}
