# ============================================================================
# android/proguard-rules.pro —— model-hub 原生层混淆规则（R4-P2-20 / R3-P2-20）
#
# 背景：全仓此前没有任何混淆规则文件（grep proguard|R8|minifyEnabled|shrinkResources = 0 命中）。
# 一旦给构建开 minify / R8，下面四类会立刻崩：
#   1) libllama_jni.so 用 C 符号名找 Java 方法：Java_com_llamatik_core_platform_<类>_<方法>
#      （已从 android/lib/arm64-v8a/libllama_jni.so 的字符串表逐条核对，53 个符号，5 个类），
#      cpp 侧没有 FindClass / RegisterNatives → 类名、方法名一个字母都不能改。
#   2) 流式 / 进度回调：原生侧 GetObjectClass + GetMethodID 按名字 + 描述符找
#      onDelta(Ljava/lang/String;)V / onComplete()V / onError(Ljava/lang/String;)V
#      与 onNative(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;IJJ)V
#      （这两个描述符字符串同样在 .so 里核对到）。
#   3) AgentAccService 用 PhoneCore.class.getDeclaredField("tasks") 反射取任务态。
#   4) WebView 的 @JavascriptInterface 方法名就是网页里的 window.Native.xxx / window.NativeLlm.xxx。
#
# 接线（已接好，本文件是出包的必经一环）：tools/build-apk.sh:113-116 与
# tools/build-apk-win.ps1:153-157 在 javac 之后**直接跑 R8 替代 D8**（不再是裸 d8），
# --pg-conf 指向本文件（路径由 $ROOT 拼，不写死绝对路径），并输出 mapping.txt：
#   "$JDK/java.exe" -cp "$BT/lib/d8.jar" com.android.tools.r8.R8 --release --min-api 24 \
#     --lib "$AJAR" --pg-conf "$ROOT/android/proguard-rules.pro" \
#     --pg-map-output "$B/mapping.txt" --output "$B" "$B/classes.jar"
# 规则文件缺失时 R8 直接 Compilation failed（实测 status=1），不会静默出成一个没保留 JNI 符号的包；
# build-apk-win.ps1:157 还会 `throw "R8 failed"`。
# 也就是说：本文件改错 = 出包失败，或线上直接崩（FindClass / GetMethodID / getDeclaredField 对不上）。
# ============================================================================

# ----------------------------------------------------------------------------
# 0. 通用：注解 / 泛型签名 / 内部类关系必须留着
#    - *Annotation*  : @JavascriptInterface 是运行期注解，被它标的方法必须保留到运行时。
#    - Signature     : 泛型签名（PhoneContracts 里的 List<Element> 等）被反射 / 桥层读取。
#    - InnerClasses / EnclosingMethod : 匿名回调类（new LlamaBridge.GenStream(){...}）要能定位回宿主。
#    - SourceFile / LineNumberTable   : 崩了要能看栈，不影响体积大方向。
# ----------------------------------------------------------------------------
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, SourceFile, LineNumberTable

# ----------------------------------------------------------------------------
# 1. AndroidManifest 里按名字登记的组件（aapt2 生成的 aapt_rules 通常已经 keep，
#    这里显式再钉一遍，避免换构建链时漏掉）。类名被改会让系统找不到组件。
# ----------------------------------------------------------------------------
-keep class app.modelhub.MainActivity { *; }
-keep class app.modelhub.AgentWebActivity { *; }
-keep class app.modelhub.WebGameActivity { *; }
-keep class app.modelhub.DshWebActivity { *; }
# GeckoView loads the child services and JNI callbacks by name. The library
# consumer rules cover the other JNI entry points.
-keep class org.mozilla.gecko.process.GeckoChildProcessServices$* { *; }
-keep class org.mozilla.gecko.process.ZygotePreload { *; }
-keep class org.mozilla.gecko.media.MediaManager { *; }
-keep class org.mozilla.gecko.crashhelper.CrashHelper { *; }
-keep class org.mozilla.gecko.GeckoClipboardContentProvider { *; }
-keep class androidx.startup.InitializationProvider { *; }
-keep class androidx.lifecycle.ProcessLifecycleInitializer { *; }
-keep class app.modelhub.AgentAccService { *; }
-keep class app.modelhub.UpdateInstall { *; }
-keep class app.modelhub.UpdateInstall$Result { *; }
-keep class app.modelhub.ApkTransferService { *; }
-keep class app.modelhub.ApkProvider { *; }

# ----------------------------------------------------------------------------
# 2. JNI：com.llamatik.core.platform.**（5 个类 / 53 个 public static native）
#    LlamaBridge 29 / MultimodalBridge 5 / StableDiffusionBridge 11 /
#    VideoUpscalerBridge 4 / WhisperBridge 4，全部无重载。
#    整包 keep（{ *; }）是因为除了 native 方法本身，
#      - LlamaBridge$GenStream 的三个方法名 + 描述符被 GetMethodID 按名字查；
#      - StableDiffusionBridge$NativeProgressAdapter.onNative 同理；
#    而且这 5 个类一共才几十个方法，keep 全部的体积代价可以忽略。
# ----------------------------------------------------------------------------
-keep class com.llamatik.core.platform.** { *; }

# 回调实现类：原生侧拿到的是「实现类对象」再 GetObjectClass + GetMethodID，
# 实现类的类名无所谓（可以混淆），但这三个方法名 + 描述符必须原样保留。
# 目前只有 app.modelhub.llm.LlmEngine:614 的匿名类 new LlamaBridge.GenStream(){...}；
# 规则写成通配，将来在别处新加实现也不会漏。
-keepclassmembers class * implements com.llamatik.core.platform.LlamaBridge$GenStream {
    public void onDelta(java.lang.String);
    public void onComplete();
    public void onError(java.lang.String);
}
# 注意：不能写成 `class * extends ...NativeProgressAdapter` —— 现在还没有任何子类，
# R8 会报 "Proguard configuration rule does not match anything"。改成按签名匹配，
# 既盖住基类本身，将来在别的包里继承它再重写 onNative 也照样保住方法名与描述符。
-keepclassmembers class * {
    public void onNative(java.lang.String, java.lang.String, java.lang.String, int, long, long);
}

# 兜底：任何类里的 native 方法都按名字保留（含描述符里出现的类）。
# 上面的整包 keep 已经覆盖 com.llamatik.**，这条是给将来新加的 native 绑定兜底。
-keepclasseswithmembernames,includedescriptorclasses class * {
    native <methods>;
}

# ----------------------------------------------------------------------------
# 3. 反射：AgentAccService.java:163
#      java.lang.reflect.Field field = PhoneCore.class.getDeclaredField("tasks");
#      field.setAccessible(true); field.get(core);
#    字段名 "tasks" 与字段类型 PhoneTasks 必须原样。
#    注意：这里刻意不加 allowobfuscation —— 字段名被改，getDeclaredField 直接 NoSuchFieldException。
# ----------------------------------------------------------------------------
-keep class app.modelhub.phone.core.PhoneCore {
    app.modelhub.phone.core.PhoneTasks tasks;
}
-keep class app.modelhub.phone.core.PhoneTasks { *; }
-keep class app.modelhub.phone.core.PhoneTasks$* { *; }

# ----------------------------------------------------------------------------
# 4. WebView 桥：@JavascriptInterface 方法名 = 网页里的调用名（不许改形状）
#    源码里「行首就是 @JavascriptInterface」的真注解一共 57 个：
#    - app.modelhub.MainActivity$Bridge      : 48 个（挂 window.Native）
#    - app.modelhub.llm.LlmBridge            :  9 个（挂 window.NativeLlm）
#    注意：`grep -c @JavascriptInterface android/src -r` 会得到 59，多出的 2 处不是注解，
#    只是注释里提到了这个词 —— llm/LlmBridge.java:22（「线程：@JavascriptInterface 在 WebView 的
#    专用桥线程上跑」）与 PhoneContracts.java:305（「Bridge 必须原样提供下列 @JavascriptInterface」）。
#    以后核对这个数请按「行首去空白后以 @JavascriptInterface 开头」来数，别直接信 grep 计数。
#    通用规则兜住将来任何新桥类。
# ----------------------------------------------------------------------------
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class app.modelhub.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class app.modelhub.llm.LlmBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# ----------------------------------------------------------------------------
# 5. 跨包契约：PhoneContracts 的 5 个接口 + 数据类，
#    由 phone/a11y 实现、phone/core 消费，中间经 PhoneRegistry 的静态字段传递。
#    实现类与调用点分布在不同包，混淆时只要有一边被改就会 ClassCastException /
#    NoSuchMethodError；接口方法名同时是 tools 冒烟与网页层约定的形状。
# ----------------------------------------------------------------------------
-keep class app.modelhub.PhoneContracts { *; }
-keep class app.modelhub.PhoneContracts$* { *; }
-keep class app.modelhub.phone.core.PhoneRegistry { *; }

# ----------------------------------------------------------------------------
# 6. 枚举：values() / valueOf() 由 R8 特殊处理，但 ConfirmMode 的 wire 字段与
#    fromWire() 是策略 JSON 的线上格式（"ask" / "task" / "always"），必须保留。
# ----------------------------------------------------------------------------
-keepclassmembers enum * {
    public static **[] values();
    public static ** valueOf(java.lang.String);
}
-keep class app.modelhub.phone.core.PhonePolicies$ConfirmMode { *; }
-keep class app.modelhub.phone.core.PhoneSafetyGate$WriteKind { *; }
-keep class app.modelhub.phone.core.PhoneTasks$StopSource { *; }

# ----------------------------------------------------------------------------
# 7. 动态库加载器：LlmNative.LIB_NAME = "llama_jni"，:84 System.loadLibrary(LIB_NAME)。
#    常量字符串本身混淆不了，但类与字段一起 keep，避免被内联/裁剪后加载路径变得不可读。
# ----------------------------------------------------------------------------
-keep class app.modelhub.llm.LlmNative { *; }

# ----------------------------------------------------------------------------
# 8. 纯 Java 的地址闸：Http / ApkGuard 的 public static 方法是宿主层与冒烟按名字调用的
#    （LlmDownloader.java:145 Http.hostProblem(url, false)、:577 Http.preflight(cur, false)）。
#    正常引用链上它们不会被改名，这里显式 keep 是为了出包后仍能用 javap / 崩溃栈对上号。
# ----------------------------------------------------------------------------
-keep class app.modelhub.Http {
    public static <methods>;
}
-keep class app.modelhub.ApkGuard {
    public static <methods>;
}

# ----------------------------------------------------------------------------
# 9. 不需要 keep 的（写清楚，免得以后有人「顺手加固」加错规则）
#    - Http.java:54 / ApkGuard.java:25 的 Class.forName("android.util.Log")：android.* 来自
#      android.jar，不在混淆范围内。
#    - org.json.*：同样来自 android.jar。
#    - web/ 里的资源与 JS：aapt2 产物，资源名默认保留，混淆不碰。
#    - android/src 下没有任何 Serializable / Parcelable / Gson 反射序列化（已全仓 grep 确认 0 命中）。
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------------
# 10. 兜底告警：没有第三方依赖，正常不该有 warning；真出现时不要静默吞掉，先查清楚。
#     确需忽略时在下面逐条加 -dontwarn <具体包名>，不要用 -dontwarn **。
# ----------------------------------------------------------------------------
-dontnote

# OkHttp platform probes for optional JVM TLS providers. Android uses its system provider.
-dontwarn org.bouncycastle.jsse.**
-dontwarn org.bouncycastle.jce.**
-dontwarn org.bouncycastle.asn1.**
-dontwarn org.bouncycastle.crypto.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase
-keepattributes Signature,InnerClasses,EnclosingMethod
