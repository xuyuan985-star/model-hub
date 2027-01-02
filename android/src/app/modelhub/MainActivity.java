package app.modelhub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.View;
import android.view.Window;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import app.modelhub.phone.a11y.ScreenMask;
import app.modelhub.phone.a11y.SensitiveWords;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneApprovalBook;
import app.modelhub.phone.core.PhonePolicies;
import app.modelhub.phone.core.PhoneRegistry;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    public static volatile String pendingAgentReturn = null;
    /**
     * SEC-02：这段回传文字是从哪个前台 App 抓来的。
     * AgentAccService 侧写 pendingAgentReturn 时必须同时写它；没写就一律不注入网页。
     */
    public static volatile String pendingAgentReturnPackage = null;

    /**
     * SEC-02：只有用户在网页里明确点过「发给它」的应用，回传文字才允许进网页。
     * launchAgent(pkg, …) 是用户显式授权的那个动作，从这里记。
     */
    private static final Set<String> agentReturnAllowed = Collections.synchronizedSet(new LinkedHashSet<String>());

    /**
     * 网页层逐个应用开关回传授权。
     *
     * P2-16：授权只在 launchAgent 过了包名闸 + 用户真实触摸之后才加上；
     * 回传消费一次、任务结束（phoneStop）、熄屏、离页、Activity 销毁一律清空
     * （clearAgentReturnAllowed）。网页层目前零引用 agentReturnAllow —— 撤销入口要 captain 转 btnfix。
     */
    public static void setAgentReturnAllowed(String pkg, boolean on) {
        if (pkg == null || pkg.isEmpty()) return;
        if (on) agentReturnAllowed.add(pkg); else agentReturnAllowed.remove(pkg);
    }

    /** P2-16：收回全部回传授权（任务结束 / 熄屏 / 离页 / Activity 销毁时调）。 */
    public static void clearAgentReturnAllowed() {
        agentReturnAllowed.clear();
        pendingAgentReturn = null;
        pendingAgentReturnPackage = null;
    }

    public static boolean isAgentReturnAllowed(String pkg) {
        return pkg != null && !pkg.isEmpty() && agentReturnAllowed.contains(pkg);
    }

    /** SEC-02：回灌进网页前的净化。上限 4000 字，身份证 / 银行卡遮罩，密码 / 验证码行整行丢掉。 */
    private static String sanitizeAgentReturn(String raw) {
        return clipSafe(raw, 4000);
    }

    /**
     * P3-12：失败点留痕（原来 catch 里静默吞掉）。
     * 整段 try/catch 包住：桌面冒烟里 android.util.Log 是抛 "Stub!" 的桩，绝不能影响判定结果。
     */
    private static void warn(String message) {
        try {
            android.util.Log.w("ModelHub", message);
        } catch (Throwable ignored) {
        }
    }

    private volatile boolean petRequested;
    private volatile boolean updateRequested;
    private WebView web;
    private Store store;
    private CardSaveNative cardSave;
    private volatile AccountClient accountClient;
    private volatile boolean accountForeground;
    private final java.util.concurrent.atomic.AtomicBoolean accountBusy = new java.util.concurrent.atomic.AtomicBoolean();

    private AccountClient accountService() {
        if (cardSave != null || !"app.modelhub".equals(getPackageName())) return null;
        try (java.io.BufferedReader file = new java.io.BufferedReader(new java.io.InputStreamReader(
                getAssets().open("account-origin.txt"), java.nio.charset.StandardCharsets.US_ASCII))) {
            String origin = file.readLine();
            if (file.readLine() != null) return null;
            return new AccountClient(origin, new AccountClient.Session() {
                public String read() { return store.loadAccountSession(); }
                public boolean write(String value) { return store.saveAccountSession(value); }
                public boolean canWrite() { return store.canSaveAccountSession(); }
                public boolean hasSession() { return store.hasAccountSession(); }
                public String localRewards() { return store.read("app-rewards.json"); }
                public boolean copyPoolValue(String field, String value) {
                    if (!accountForeground || webDead || isFinishing()) return false;
                    try {
                        ClipboardManager cm=(ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm==null) return false;
                        // Only the authenticated account client can supply this exact value.
                        // Never pass the key through JS, text filters or diagnostic messages.
                        ClipData clip=ClipData.newPlainText("灵搭公益 API",value);
                        if ("key".equals(field) && Build.VERSION.SDK_INT>=24) {
                            android.os.PersistableBundle extras=new android.os.PersistableBundle();
                            extras.putBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE,true);
                            clip.getDescription().setExtras(extras);
                        }
                        cm.setPrimaryClip(clip);
                        return true;
                    } catch (RuntimeException ignored) { return false; }
                }
            });
        } catch (java.io.IOException | IllegalArgumentException missing) {
            return null;
        }
    }
    private Http http;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private long lastBack = 0;
    private ValueCallback<Uri[]> filePathCallback = null;
    private String pendingPermissionName = null;
    private static final int REQ_PERM = 1001;
    private static final int REQ_FILE = 1002;
    private static final int REQ_OVERLAY = 1003;
    private static final int REQ_NOTIFY = 1004;
    private static final int REQ_WORK_CREDENTIAL = 1005;
    private boolean verifyingWorkCredential;
    // Decide before Store or the WebView can create files on the first launch.
    // Upgrades and restored data keep their existing onboarding choices.
    private android.content.SharedPreferences setup;
    private void initSetup() {
        setup=getSharedPreferences("first-run",MODE_PRIVATE);
        if (setup.contains("step")) return;
        String step="done";
        try {
            android.content.pm.PackageInfo app=getPackageManager().getPackageInfo(getPackageName(),0);
            if (app.firstInstallTime>0 && app.firstInstallTime==app.lastUpdateTime &&
                    !new java.io.File(getFilesDir(),"data").exists()) step="account";
        } catch (Exception ignored) {}
        setup.edit().putString("step",step).commit();
    }
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        initSetup();
        CompanionPet.clearNotice(this);
        petRequested = b == null && CompanionPet.OPEN.equals(getIntent().getAction());
        updateRequested = b == null && ApkTransfer.OPEN_UPDATE.equals(getIntent().getAction());
        ApkTransfer.clearOld(getApplicationContext());
        runtime = new LingdaRuntime(this);
        store = new Store(this);
        AppLanguage.sync(store.read("settings.json"));
        http = new Http(store);
        studio = new TrialStudio(this,store);
        web = new WebView(this);
        setContentView(web);
        applySystemBars(isNight());

        // debug 包才开启 WebView 远程调试（chrome://inspect / adb forward 后可用 CDP 驱动页面）
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "Native");
        cardSave = CardSaveNative.attach(this, web, store);
        accountClient = accountService();
        web.addJavascriptInterface(new app.modelhub.llm.LlmBridge(this), "NativeLlm");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                android.util.Log.d("ModelHubJS", m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                // SEC-10：不再无条件 grant。origin 必须是本应用自己的 file:// 页面，
                // 只放行摄像头 / 麦克风，并且要用户亲眼点「允许」。
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (request == null) return;
                        Uri origin = request.getOrigin();
                        String scheme = origin == null ? null : origin.getScheme();
                        if (!"file".equals(scheme)) { safeDenyOnce(request, new boolean[1]); return; }
                        final String[] wanted = request.getResources();
                        final List<String> allowed = new ArrayList<String>();
                        if (wanted != null) {
                            for (int i = 0; i < wanted.length; i++) {
                                String r = wanted[i];
                                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)
                                        || PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) allowed.add(r);
                            }
                        }
                        if (allowed.isEmpty()) { safeDenyOnce(request, new boolean[1]); return; }
                        final boolean wantsVideo = allowed.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
                        final boolean wantsAudio = allowed.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
                        String what = wantsVideo && wantsAudio ? AppLanguage.text("相机和麦克风", "camera and microphone")
                                : (wantsVideo ? AppLanguage.text("相机", "camera") : AppLanguage.text("麦克风", "microphone"));
                        final String[] grantResources = allowed.toArray(new String[0]);
                        final boolean[] done = {false};
                        try {
                            LingdaChoiceDialog dlg = new LingdaChoiceDialog.Builder(MainActivity.this)
                                    .setDark(isNight())
                                    .setTitle(AppLanguage.text("灵搭想要使用", "Allow Lingda to use your ") + what)
                                    .setMessage(AppLanguage.text("当前本机页面请求调用" + what + "，仅用于当前网页正在使用的功能。\n只有点「允许」才会放行；点「取消」或关闭弹窗将拒绝访问。",
                                            "This local page wants to use your " + what + " for the current feature. Cancel or dismiss to deny access."))
                                    .setPositiveButton(AppLanguage.text("允许", "Allow"), new Runnable() {
                                        @Override
                                        public void run() {
                                            if (done[0]) return;
                                            done[0] = true;
                                            try {
                                                if (grantResources.length > 0) request.grant(grantResources);
                                                else request.deny();
                                            } catch (Throwable t) {
                                                warn("MainActivity permission grant: " + t);
                                            }
                                        }
                                    })
                                    .setNegativeButton(AppLanguage.text("取消", "Cancel"), new Runnable() {
                                        @Override
                                        public void run() {
                                            safeDenyOnce(request, done);
                                        }
                                    })
                                    .setCancelable(true)
                                    .setOnDismiss(new Runnable() {
                                        @Override
                                        public void run() {
                                            safeDenyOnce(request, done);
                                        }
                                    })
                                    .show();
                            if (dlg == null || !dlg.isShowing()) safeDenyOnce(request, done);
                        } catch (Throwable t) {
                            warn("MainActivity onPermissionRequest: " + t);
                            safeDenyOnce(request, done);
                        }
                    }
                });
            }

            private void safeDenyOnce(PermissionRequest req, boolean[] done) {
                if (req == null || done == null || done[0]) return;
                done[0] = true;
                try { req.deny(); } catch (Throwable t) { warn("MainActivity permission deny: " + t); }
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = callback;
                String[] types = params == null ? null : params.getAcceptTypes();
                boolean photos = types != null && types.length == 1 && "image/*".equals(types[0]);
                try {
                    if (photos) {
                        // Prefer Android's selectable-media picker, including supported backports.
                        Intent picker = new Intent("android.provider.action.PICK_IMAGES").setType("image/*");
                        try {
                            startActivityForResult(picker, REQ_FILE);
                        } catch (android.content.ActivityNotFoundException unavailable) {
                            // Older devices can still use their gallery picker, never the document picker.
                            Intent gallery = new Intent(Intent.ACTION_PICK,
                                    android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
                            startActivityForResult(gallery, REQ_FILE);
                        }
                    } else {
                        Intent document = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                                .addCategory(Intent.CATEGORY_OPENABLE);
                        startActivityForResult(document, REQ_FILE);
                    }
                } catch (Exception e) {
                    warn("MainActivity onShowFileChooser: " + e);
                    MainActivity.this.filePathCallback = null;
                    Toast.makeText(MainActivity.this, AppLanguage.text("打不开文件选择器", "Unable to open the file picker"), Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                if ("studio.lingda.invalid".equals(req.getUrl().getHost())) return studio.serve(req);
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("file".equals(u.getScheme())) return false;
                openExternal(u.toString());
                return true;
            }
        });
        web.loadUrl("file:///android_asset/web/index.html");
    }

    private boolean isNight() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private void applySystemBars(boolean dark) {
        Window w = getWindow();
        int bg = dark ? Color.parseColor("#14171E") : Color.parseColor("#F3F4F6");
        w.setStatusBarColor(bg);
        w.setNavigationBarColor(bg);
        int f = w.getDecorView().getSystemUiVisibility();
        f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        if (Build.VERSION.SDK_INT >= 26) {
            f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        w.getDecorView().setSystemUiVisibility(f);
        if (web != null) web.setBackgroundColor(bg);
    }

    private void openExternal(String url) {
        try {
            Uri u = Uri.parse(url);
            String sc = u.getScheme();
            // R3-N24：只把 https 链接交给系统浏览器。明文 http 一律不拉起
            // （Manifest 已 usesCleartextTraffic="false"，拉起来也只会白屏）。
            if (!"https".equals(sc)) {
                if ("http".equals(sc)) {
                    try {
                        Toast.makeText(this, AppLanguage.text("明文 http 链接已停用", "Insecure HTTP links are disabled"), Toast.LENGTH_SHORT).show();
                    } catch (Throwable ignored) {
                        warn("MainActivity openExternal: " + ignored);
                    }
                }
                return;
            }
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (Exception ignored) {
            warn("MainActivity openExternal: " + ignored);
        }
    }

    /**
     * P2-14：后台线程的回调（下载进度、http 结果、Agent 回传）都可能晚于 Activity 销毁。
     * 销毁 / 正在结束 / WebView 已 destroy 时一律不再 evaluateJavascript。
     */
    private volatile boolean webDead = false;

    private boolean webAlive() {
        return web != null && !webDead && !isFinishing() && !isDestroyed();
    }

    private TrialStudio studio;
    private LingdaRuntime runtime;
    void js(final String code) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (!webAlive()) return;
                try {
                    web.evaluateJavascript(code, null);
                } catch (Throwable ignored) {
                    warn("MainActivity run: " + ignored);
                    /* WebView 正在销毁：丢掉这次回调 */
                }
            }
        });
    }

    /**
     * R3-N02：最近一次真实触摸的时间戳。unlockToken 的「用户在场」判定只认这个，
     * 网页层伪造不了。
     */
    private volatile long lastTouchAt = 0L;

    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent ev) {
        if (ev != null && ev.getActionMasked() == android.view.MotionEvent.ACTION_DOWN) {
            lastTouchAt = System.currentTimeMillis();
        }
        return super.dispatchTouchEvent(ev);
    }

    /** R3-N02：ms 毫秒内有没有真实触摸过。 */
    private boolean touchWithin(long ms) {
        long t = lastTouchAt;
        return t > 0L && System.currentTimeMillis() - t <= ms;
    }

    /** R3-N01 / P2-11：clearData 的确认令牌，网页层必须原样传回来。 */
    private static final String CLEAR_CONFIRM = "清空全部数据";

    /**
     * R3-N18：写系统剪贴板前的过滤，与回传净化同一套策略
     * （身份证 / 银行卡 / 手机号遮罩 + 密码 / 验证码行整行丢掉 + 4000 字上限）。
     * 系统剪贴板任何 App 都读得到，所以往里写的东西必须先过这一道。
     */
    private static String clipSafe(String raw) {
        return clipSafe(raw, 4000);
    }

    /**
     * R3-N18：clipSafe 的带上限版本。
     * launchAgent 走 4000（模型输出无界）；网页显式「复制」走 100000 —— 那是用户点名要复制的
     * 链接 / 导出配置，截断会把内容改坏（网页按「没抛错即成功」处理，不会发现）。
     */
    private static String clipSafe(String raw, int max) {
        if (raw == null) return "";
        String masked = ScreenMask.mask(raw);
        StringBuilder out = new StringBuilder();
        String[] lines = masked.split("\n");
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            if (line == null || line.trim().isEmpty()) continue;
            if (SensitiveWords.secretHit(line, null, null) != null) continue;
            if (out.length() > 0) out.append('\n');
            out.append(line);
            if (out.length() >= max) break;
        }
        if (out.length() > max) out.setLength(max);
        return out.toString();
    }

    /**
     * R3-N17：把文本交给某个本机 App 之前，这个包名必须过一遍闸。
     * 非法包名 / 灵搭自己 / 系统设置与安装器 / 支付银行券商 / 根本没装 —— 一律不放行。
     * （与 AgentWebActivity.agentPackageProblem 同口径；两个 Activity 各留一份。）
     */
    private String agentPackageProblem(String pkg) {
        if (pkg == null || pkg.isEmpty()) return "打不开这个应用";
        if (!pkg.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+")) return "应用包名不合法";
        if (pkg.equals(getPackageName())) return "不能把内容发给灵搭自己";
        if (PhonePolicies.isSystemPackage(pkg)) return "系统设置 / 权限 / 安装器类应用不碰";
        if (PhonePolicies.deniedNow(pkg)) return "支付 / 银行 / 券商类应用默认不碰";
        try {
            if (getPackageManager().getApplicationInfo(pkg, 0) == null) return "这台手机没装这个应用";
        } catch (Throwable t) {
            warn("MainActivity agentPackageProblem: " + t);
            return "这台手机没装这个应用";
        }
        return null;
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (!isChangingConfigurations()) CompanionPet.showApp(false);
    }

    @Override
    protected void onPause() {
        accountForeground = false;
        if (accountClient != null) accountClient.foreground(false);
        if (cardSave != null) cardSave.foreground(false);
        super.onPause();
        UpdateInstall.visible(this,false);
        ApkTransfer.foreground = false;
        if (webAlive()) js("window.LingdaPlayer&&window.LingdaPlayer.pause(document)");
        if(runtime!=null){
            js("window.__voiceBackground&&window.__voiceBackground()");
            runtime.pause();
        }
        // P2-16：熄屏（不可交互）时收回全部回传授权。切到目标 App 是正常流程，不能在这里清。
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) clearAgentReturnAllowed();
        } catch (Throwable ignored) {
            warn("MainActivity onPause: " + ignored);
        }
    }

    void installFeedback(String state,String text){
        js("window.__installResult&&window.__installResult("+JSONObject.quote(state)+","+JSONObject.quote(text)+")");
    }

    private boolean savingForExit;
    private void exitAfterSaving(){
        if(!UpdateInstall.armed(this)){finish();return;}
        if(savingForExit)return;
        savingForExit=true;
        web.evaluateJavascript("(function(){try{return !!(window.__prepareUpdate&&window.__prepareUpdate())}catch(e){return false}})()", result->{
            savingForExit=false;
            // Ignore a lost foreground or a busy workspace. Preserve the explicit choice.
            if(!ApkTransfer.foreground||!hasWindowFocus()||isFinishing()||isDestroyed())return;
            if(!"true".equals(result)){
                Toast.makeText(this,AppLanguage.text("仍有任务或未保存内容，已暂缓更新", "Update postponed while tasks or unsaved changes remain"),Toast.LENGTH_SHORT).show();
                return;
            }
            UpdateInstall.onExplicitExit(this);
            finish();
        });
    }

    @Override
    public void onBackPressed() {
        // 先让网页处理（关闭弹层、返回上一页）；网页不处理才退出，且需连按两次。
        if (!webAlive()) { finish(); return; }
        web.evaluateJavascript("(function(){try{return window.__onBack?window.__onBack():false}catch(e){return false}})()", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String v) {
                if ("true".equals(v)) return;
                long now = System.currentTimeMillis();
                if (lastBack>0 && now - lastBack < 2000) { lastBack=0; exitAfterSaving(); }
                else {
                    lastBack = now;
                    Toast.makeText(MainActivity.this, AppLanguage.text("再按一次退出", "Press back again to exit"), Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        CompanionPet.layoutChanged();
        js("window.__onSystemTheme&&window.__onSystemTheme(" + isNight() + ")");
    }

    // The OS owns the credential UI. A result only requests a new read of the
    // same bound secret. It must never authorize a send or supply a PIN to JS.
    private void finishWorkCredential(boolean verified) {
        verifyingWorkCredential = false;
        js("window.__ldWorkCredentialResult && window.__ldWorkCredentialResult(" + verified + ")");
    }

    @SuppressWarnings("deprecation")
    private void requestWorkCredential() {
        if (verifyingWorkCredential) return;
        if (!webAlive() || !accountForeground || !hasWindowFocus() || !touchWithin(3500)) {
            finishWorkCredential(false);
            return;
        }
        String title = AppLanguage.text("验证身份以使用 API 密钥", "Verify to use your API key");
        String description = AppLanguage.text("验证后不会自动发送消息", "No messages will be sent automatically");
        try {
            android.app.KeyguardManager manager = (android.app.KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            if (manager == null || !manager.isDeviceSecure()) { finishWorkCredential(false); return; }
            // Only a device credential is useful for this Keystore failure on
            // affected Android 12 devices. This path needs no biometric permission.
            Intent intent = manager.createConfirmDeviceCredentialIntent(title, description);
            if (intent == null) { finishWorkCredential(false); return; }
            verifyingWorkCredential = true;
            startActivityForResult(intent, REQ_WORK_CREDENTIAL);
        } catch (RuntimeException unavailable) { finishWorkCredential(false); }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_WORK_CREDENTIAL) {
            if (verifyingWorkCredential) finishWorkCredential(resultCode == RESULT_OK);
            return;
        }
        if (requestCode == REQ_OVERLAY) {
            boolean granted = Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(this);
            pendingPermissionName = null;
            js("window.__permResult && window.__permResult(\"overlay\"," + granted + ")");
            return;
        }
        if (requestCode != REQ_FILE) return;
        ValueCallback<Uri[]> cb = filePathCallback;
        filePathCallback = null;
        if (cb == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null && data.getData() != null) {
            result = new Uri[] { data.getData() };
        }
        cb.onReceiveValue(result);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIFY) {
            boolean ok = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            js("window.__permResult && window.__permResult(\"notifications\"," + ok + ")");
            return;
        }
        if (requestCode != REQ_PERM) return;
        boolean granted = grantResults != null && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        String name = pendingPermissionName == null ? "" : pendingPermissionName;
        pendingPermissionName = null;
        js("window.__permResult && window.__permResult(" + JSONObject.quote(name) + "," + granted + ")");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (CompanionPet.OPEN.equals(intent.getAction())) js("window.__petOpen && window.__petOpen()");
        if (ApkTransfer.OPEN_UPDATE.equals(intent.getAction())) {
            updateRequested = true;
            js("window.__updateOpen && window.__updateOpen()");
        }
        if (PhoneTaskService.owns(intent)) {
            PhoneCore.instance(this).pauseTask(true);
            PhoneTaskService.sync(true);
            js("window.PhoneAgent && PhoneAgent.open({tab:'run'})");
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        accountForeground = true;
        if (web != null) js("window.__ldCheckWorkKey && window.__ldCheckWorkKey()");
        if (accountClient != null) accountClient.foreground(true);
        if (cardSave != null) cardSave.foreground(true);
        CompanionPet.showApp(true);
        ApkTransfer.foreground = true;
        UpdateInstall.visible(this,true);
        UpdateInstall.recover(this);
        if ("accessibility".equals(pendingPermissionName)) {
            pendingPermissionName = null;
            js("window.__permResult && window.__permResult(\"accessibility\"," + phoneConnected() + ")");
        }
        if (pendingAgentReturn != null && !pendingAgentReturn.isEmpty()) {
            String ret = pendingAgentReturn;
            String from = pendingAgentReturnPackage;
            pendingAgentReturn = null;
            pendingAgentReturnPackage = null;
            // SEC-02：来源包名必须是用户显式授权过的应用，否则整段丢掉，连网页都不给。
            if (from == null || from.isEmpty() || !isAgentReturnAllowed(from)) {
                Toast.makeText(this, AppLanguage.text("有一段本机 Agent 回传被拦下：来源应用没有在网页里授权过", "Blocked a response from an app you haven’t authorized"), Toast.LENGTH_SHORT).show();
            } else {
                String clean = sanitizeAgentReturn(ret);
                if (clean.isEmpty()) {
                    Toast.makeText(this, AppLanguage.text("回传内容全是密码 / 验证码类文字，已全部丢弃", "Discarded the response because it only contained passwords or verification codes"), Toast.LENGTH_SHORT).show();
                } else {
                    js("window.__agentReturn && window.__agentReturn(" + JSONObject.quote(clean) + ","
                            + JSONObject.quote(from) + ")");
                }
                // P2-16：授权一次性。这段回传已经注入（或已判拒），立刻收回授权；
                // 再点一次「回传灵搭」必须重新走 launchAgent 的包名闸 + 真实触摸。
                // 只在真的消费了一段回传时清 —— 用户只是切回灵搭（pending 为空）时不能清，
                // 否则刚授的权会被洗掉，悬浮条上的回传按钮从此失效。
                clearAgentReturnAllowed();
            }
        }
        js("window.__onResume&&window.__onResume()");
    }

    // The system toggle may stay on after Android disconnects the service.
    // Use the same live service and driver checks as a phone task.
    private boolean phoneConnected() {
        try {
            return AgentAccService.isConnected() && PhoneRegistry.available();
        } catch (Throwable t) {
            warn("MainActivity phoneAvailable: " + t);
            return false;
        }
    }

    private boolean isAccEnabled() {
        try {
            if (AgentAccService.isConnected()) return true;
            String enabled = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (enabled == null || enabled.isEmpty()) return false;
            ComponentName me = new ComponentName(this, AgentAccService.class);
            TextUtils.SimpleStringSplitter sp = new TextUtils.SimpleStringSplitter(':');
            sp.setString(enabled);
            while (sp.hasNext()) {
                ComponentName cn = ComponentName.unflattenFromString(sp.next());
                if (me.equals(cn)) return true;
            }
        } catch (Throwable ignored) {
            warn("MainActivity isAccEnabled: " + ignored);
        }
        return false;
    }

    @Override
    protected void onDestroy() {
        CompanionPet.end(this);
        if (runtime != null) runtime.close();
        // P2-14：先让后台回调停下来（webDead 挡住所有 js()），再拆 WebView
        webDead = true;
        if (accountClient != null) accountClient.close();
        PhoneTaskService.end(this);
        clearAgentReturnAllowed();
        pool.shutdownNow();
        if (cardSave != null) cardSave.close();
        if (web != null) {
            try {
                web.stopLoading();
                web.loadUrl("about:blank");
                web.removeJavascriptInterface("Native");
                web.removeJavascriptInterface("NativeLlm");
                web.destroy();
            } catch (Throwable ignored) {
                warn("MainActivity onDestroy: " + ignored);
            }
            web = null;
        }
        super.onDestroy();
    }

    /** 系统通知（抽卡冷却到点提醒）。已授权才发，没授权时安静忽略，网页那边会退回应用内提示。 */
    private void postNotification(String title, String body) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            String chId = "game_reward";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = nm.getNotificationChannel(chId);
                if (ch == null) {
                    ch = new NotificationChannel(chId, AppLanguage.text("抽卡奖励", "Card rewards"), NotificationManager.IMPORTANCE_DEFAULT);
                    ch.setDescription(AppLanguage.text("卡包冷却结束、奖励到账时提醒", "Notify when new packs or rewards are ready"));
                    nm.createNotificationChannel(ch);
                }
            } else {
                chId = null;
            }
            Intent open = new Intent(MainActivity.this, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(MainActivity.this, 0, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder nb = new Notification.Builder(MainActivity.this)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setContentIntent(pi);
            if (chId != null) nb.setChannelId(chId);
            Notification n = nb.build();
            nm.notify(1001, n);
        } catch (Exception e) {
            warn("MainActivity postNotification: " + e);
            Log.d("ModelHub", "notify failed: " + e);
        }
    }

    /** 网页能调用的原生能力。只有本应用自带的页面能加载，外部链接一律交给系统浏览器。 */
    // The web dialog stays in the same WebView. Never recreate the activity to rotate a movie.
    private boolean mediaOpen;
    private int mediaBars, mediaOrientation;
    private void showMedia(boolean open, boolean rotate) {
        android.view.View decor = getWindow().getDecorView();
        if (open && !mediaOpen) {
            mediaBars = decor.getSystemUiVisibility();
            mediaOrientation = getRequestedOrientation();
            decor.setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        if (!open && mediaOpen) {
            decor.setSystemUiVisibility(mediaBars);
            setRequestedOrientation(mediaOrientation);
        } else if (open && rotate) {
            boolean wide = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
            setRequestedOrientation(wide ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                    : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        }
        mediaOpen = open;
    }

    private class Bridge {
        @JavascriptInterface public void openDshWeb() { LingdaRuntime rt = runtime; if (rt != null) rt.openDshWeb(); }
        @JavascriptInterface public boolean accountConfigured() { return accountClient != null; }
        @JavascriptInterface public String roomSession() {
            AccountClient client = accountClient;
            return client == null ? "" : client.roomSession();
        }
        @JavascriptInterface public boolean accountSaved() { return accountClient != null && store.hasAccountSession(); }
        @JavascriptInterface public void cancelAccountText() {
            AccountClient client=accountClient;
            if (client!=null) client.cancelText();
        }
        @JavascriptInterface public boolean accountRequest(final int id, final String op, final String raw) {
            final AccountClient client = accountClient;
            if (client == null || webDead || id <= 0 || raw == null ||
                    raw.length() > ("assignedText".equals(op) ? 65536 : 2048) ||
                    op == null || !op.matches("status|register|login|logout|redeem|phoneLink|assignedText|rooms|poolApply|poolUrl|poolCopy|poolModels") ||
                    (("poolCopy".equals(op)||"poolModels".equals(op)) && (!accountForeground || !touchWithin(2500))) ||
                    ("phoneLink".equals(op) && !accountForeground) ||
                    !accountBusy.compareAndSet(false,true)) return false;
            if ("assignedText".equals(op)) client.prepareText();
            try {
                pool.execute(() -> {
                    String result;
                    try { result = client.run(op, raw); }
                    finally { accountBusy.set(false); }
                    if (client == accountClient) {
                        js("window.__accountDone&&window.__accountDone(" + id + "," + JSONObject.quote(result) + ")");
                    }
                });
                return true;
            } catch (java.util.concurrent.RejectedExecutionException stopped) {
                accountBusy.set(false);
                return false;
            }
        }

        /** Only APK resources. Optional local artwork must never be confused with a user file. */
        @JavascriptInterface public String gameAssets() {
            org.json.JSONArray names = new org.json.JSONArray();
            for (String dir : new String[]{"fish/roles", "duel", "covers", "naiwa"}) {
                try {
                    String[] entries = getAssets().list("web/assets/" + dir);
                    if (entries != null) for (String name : entries) names.put(dir + "/" + name);
                } catch (java.io.IOException ignored) { /* absent optional pack */ }
            }
            return names.toString();
        }

        @JavascriptInterface public boolean openOfflineContent(String id) {
            if (webDead || !accountForeground || !OfflineContent.supports(id)) return false;
            runOnUiThread(() -> {
                if (!webAlive() || !accountForeground || !hasWindowFocus()) return;
                try {
                    startActivity(new Intent(MainActivity.this, WebGameActivity.class)
                            .putExtra(OfflineContent.EXTRA, id));
                } catch (android.content.ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, AppLanguage.text("无法打开独立内容页", "Cannot open offline content"), Toast.LENGTH_SHORT).show();
                }
            });
            return true;
        }

        @JavascriptInterface public boolean openNeonTide() {
            if (webDead || !accountForeground) return false;
            runOnUiThread(() -> {
                if (!webAlive() || !accountForeground || !hasWindowFocus()) return;
                try {
                    startActivity(new Intent(MainActivity.this, WebGameActivity.class)
                            .putExtra(NeonTidePlayer.EXTRA, true));
                } catch (android.content.ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, AppLanguage.text("暂时无法打开潮汐航线", "Unable to open Neon Tide"), Toast.LENGTH_SHORT).show();
                }
            });
            return true;
        }

        // Keep arbitrary URLs and the main WebView's privileged bridges out of web games.
        @JavascriptInterface public boolean openWebGame(String id, boolean compatibility) {
            if (webDead || !accountForeground) return false;
            String title = WebGame.titleFor(readAsset(WebGame.CATALOG), id);
            if (title == null) return false;
            runOnUiThread(() -> {
                if (!webAlive() || !accountForeground || !hasWindowFocus()) return;
                try {
                    startActivity(new Intent(MainActivity.this, WebGameActivity.class)
                            .putExtra("id", id).putExtra("title", title)
                            .putExtra("compatibility", compatibility));
                } catch (android.content.ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, AppLanguage.text("暂时无法打开网页游戏", "Unable to open this web game"), Toast.LENGTH_SHORT).show();
                }
            });
            return true;
        }

        @JavascriptInterface public void fishDisplay(final boolean open) {
            landscapeGame(open);
        }

        @JavascriptInterface public void duelDisplay(final boolean open) {
            landscapeGame(open);
        }

        private void landscapeGame(boolean open) {
            runOnUiThread(() -> {
                showMedia(open, false);
                if (open) setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            });
        }

        @JavascriptInterface public void mediaDisplay(final boolean open, final boolean rotate) {
            runOnUiThread(() -> showMedia(open, rotate));
        }

        @JavascriptInterface
        public void notify(final String title, final String body) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    postNotification(title, body);
                }
            });
        }

        @JavascriptInterface
        public boolean trialBuild() {return studio.trial;}

        @JavascriptInterface
        public boolean takePetOpen() {
            boolean result = petRequested; petRequested = false; return result;
        }
        @JavascriptInterface
        public boolean desktopPetActive() {return CompanionPet.active();}
        @JavascriptInterface
        public String desktopPetProblem(){return CompanionPet.problem();}
        @JavascriptInterface
        public boolean desktopPet(String action, String art, double size, boolean quiet) {
            if ("start".equals(action) && !touchWithin(10000)) return false;
            return CompanionPet.control(MainActivity.this, action, art, size, quiet);
        }
        @JavascriptInterface
        public void desktopPetMood(String state) {CompanionPet.mood(state);}

        @JavascriptInterface
        public void studio(final String id,final String payload) {
            if(id==null || !id.matches("m[0-9]{1,28}") || payload==null || payload.length()>24000)return;
            MediaClient.Cancel token=studio.begin(id);
            if(token==null)return;
            pool.execute(()->{
                String result=studio.handle(id,payload, percent ->
                    js("window.__studioTransfer && window.__studioTransfer("+JSONObject.quote(id)+","+percent+")"),token);
                js("window.__studioDone("+JSONObject.quote(id)+","+result+")");
            });
        }

        @JavascriptInterface
        public void studioCancel(String id) { studio.cancel(id); }

        @JavascriptInterface
        public String workServiceProblem(String base) { return Http.serviceProblem(base); }

        @JavascriptInterface
        public boolean setWorkSecret(String id,String base,String key) { return http.addService(id,base,key); }

        @JavascriptInterface
        public boolean replaceWorkSecret(String id,String base,String key) { return http.replaceServiceKey(id,base,key); }

        @JavascriptInterface
        public String workSecretProblem(String id, String base) {
            try { Http.boundWorkSecret(store, id, base); return ""; }
            catch (IllegalStateException e) { return e.getMessage(); }
            catch (Exception e) { return "请核对接口地址和密钥。"; }
        }

        @JavascriptInterface
        public void verifyWorkCredential() {
            runOnUiThread(MainActivity.this::requestWorkCredential);
        }

        @JavascriptInterface
        public String workState() { return runtime.state(); }

        @JavascriptInterface
        public void workOp(String id, String op, String args) {
            if ("dsh_panel_act".equals(op) && (!accountForeground || !touchWithin(2500))) {
                runtime.reply(id,null,"请在前台确认插件操作");
                return;
            }
            if ("dsh_team_write".equals(op) && (!accountForeground || !touchWithin(2500))) {
                runtime.reply(id,null,"请在前台确认团队操作");
                return;
            }
            if ("pluginConfigSet".equals(op) && (!accountForeground || !touchWithin(2500))) {
                runtime.reply(id,null,"请在前台确认插件配置");
                return;
            }
            runtime.request(id, op, args);
        }

        @JavascriptInterface
        public boolean guideAvailable(){return true;}
        @JavascriptInterface
        public String setupStep(){return setup.getString("step","done");}
        @JavascriptInterface
        public void advanceSetup(String next){
            if (("permissions".equals(next)&&"account".equals(setupStep())) || "done".equals(next))
                setup.edit().putString("step",next).commit();
        }
        @JavascriptInterface
        public void permissionSettings(final String kind){
            runOnUiThread(()->{
                try{
                    if("notifications".equals(kind)&&Build.VERSION.SDK_INT>=26){
                        startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName()));
                    }else{
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));
                    }
                }catch(Exception ignored){}
            });
        }
        @JavascriptInterface
        public boolean canNotify() {
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return false;
                if (Build.VERSION.SDK_INT >= 33) {
                    return checkSelfPermission("android.permission.POST_NOTIFICATIONS") == android.content.pm.PackageManager.PERMISSION_GRANTED;
                }
                return nm.areNotificationsEnabled();
            } catch (Exception e) {
                warn("MainActivity canNotify: " + e);
                return false;
            }
        }

        /** 申请通知权限（仅 Android 13+ 有效）；结果由系统弹窗决定，网页不阻塞等待。 */
        @JavascriptInterface
        public void askNotify() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                            requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, REQ_NOTIFY);
                        }
                    } catch (Exception e) {
                        warn("MainActivity run: " + e);
                        Log.d("ModelHub", "askNotify failed: " + e);
                    }
                }
            });
        }

        private String permissionFor(String name) {
            if ("record_audio".equals(name)) return "android.permission.RECORD_AUDIO";
            if ("camera".equals(name)) return "android.permission.CAMERA";
            if ("vibrate".equals(name)) return "android.permission.VIBRATE";
            if ("notifications".equals(name)) return "android.permission.POST_NOTIFICATIONS";
            if ("storage".equals(name)) {
                return Build.VERSION.SDK_INT >= 33 ? "android.permission.READ_MEDIA_IMAGES" : "android.permission.READ_EXTERNAL_STORAGE";
            }
            return null;
        }

        /** 列出本机已安装的常见 AI 客户端 + 能接收 text/plain 分享的应用（排除自身）。 */
        @JavascriptInterface
        public String listAgents() {
            JSONObject out = new JSONObject();
            try {
                PackageManager pm = getPackageManager();
                java.util.LinkedHashMap<String, JSONObject> map = new java.util.LinkedHashMap<String, JSONObject>();
                String[][] known = new String[][] {
                    { "com.larus.nova", "豆包", "https://www.doubao.com/chat/" },
                    { "com.deepseek.chat", "DeepSeek", "https://chat.deepseek.com/" },
                    { "com.moonshot.kimichat", "Kimi", "https://kimi.moonshot.cn/" },
                    { "com.aliyun.tongyi", "通义千问", "https://tongyi.aliyun.com/qianwen/" },
                    { "com.tencent.hunyuan.app.chat", "腾讯元宝", "https://yuanbao.tencent.com/" },
                    { "com.zhipuai.qingyan", "智谱清言", "https://chatglm.cn/" },
                    { "com.baidu.newapp", "文心一言", "https://yiyan.baidu.com/" }
                };
                for (String[] k : known) {
                    try {
                        android.content.pm.ApplicationInfo ai = pm.getApplicationInfo(k[0], 0);
                        if (ai != null) {
                            JSONObject a = new JSONObject();
                            a.put("pkg", k[0]);
                            a.put("name", k[1]);
                            a.put("webUrl", k[2]);
                            a.put("installed", true);
                            a.put("known", true);
                            map.put(k[0], a);
                        }
                    } catch (Exception ignored) {
                        warn("MainActivity listAgents: " + ignored);
                    }
                }
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("text/plain");
                List<ResolveInfo> infos = pm.queryIntentActivities(intent, 0);
                for (ResolveInfo ri : infos) {
                    try {
                        if (ri == null || ri.activityInfo == null) continue;
                        String pkg = ri.activityInfo.packageName;
                        if (pkg == null || pkg.length() == 0 || pkg.equals(getPackageName())) continue;
                        if (map.containsKey(pkg)) continue;
                        // R3-N17：支付 / 银行 / 券商与系统设置类应用不再出现在列表里，
                        // 免得用户选了却被 launchAgent 的闸拦下（launchAgent 那道闸仍然保留）。
                        if (PhonePolicies.isSystemPackage(pkg) || PhonePolicies.deniedNow(pkg)) continue;
                        if (ri.activityInfo.applicationInfo == null) continue;
                        String name = ri.activityInfo.applicationInfo.loadLabel(pm).toString();
                        JSONObject a = new JSONObject();
                        a.put("pkg", pkg);
                        a.put("name", name);
                        a.put("installed", true);
                        a.put("known", false);
                        map.put(pkg, a);
                    } catch (Exception ignored) {
                        warn("MainActivity listAgents: " + ignored);
                    }
                }
                List<JSONObject> agents = new ArrayList<JSONObject>(map.values());
                Collections.sort(agents, new Comparator<JSONObject>() {
                    @Override
                    public int compare(JSONObject a, JSONObject b) {
                        boolean ka = a.optBoolean("known", false), kb = b.optBoolean("known", false);
                        if (ka != kb) return ka ? -1 : 1;
                        return a.optString("name").compareTo(b.optString("name"));
                    }
                });
                JSONArray arr = new JSONArray();
                for (int i = 0; i < agents.size() && i < 40; i++) arr.put(agents.get(i));
                out.put("ok", true);
                out.put("agents", arr);
                out.put("accEnabled", isAccEnabled());
                out.put("overlayEnabled", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this));
            } catch (Throwable t) {
                warn("MainActivity compare: " + t);
                try {
                    out = new JSONObject();
                    out.put("ok", false);
                    out.put("error", Http.describe(t));
                    out.put("agents", new JSONArray());
                } catch (Exception ignored) {
                    warn("MainActivity compare: " + ignored);
                }
            }
            return out.toString();
        }

        /** 打开站内 Agent WebView 页（保留登录态，直接站内收发，并可一键切原 App）。 */
        @JavascriptInterface
        public String openAgentWeb(final String url, final String name, final String pkg, final String prompt) {
            final JSONObject out = new JSONObject();
            try {
                // R3-N24：站内 Agent 页只收 https（Manifest 已 usesCleartextTraffic="false"）。
                if (url == null || !url.startsWith("https://")) {
                    out.put("ok", false); out.put("error", "只支持 https 地址"); return out.toString();
                }
                // R5-F3：pkg 必须在入口就过 agentPackageProblem（与 launchAgent 同口径）。
                // 以前这里只校 url，包名闸远在 AgentWebActivity.launchNativeApp() 里，
                // 只有用户点「开原 App」才触发 —— 实测传支付包 com.tencent.mm 也照样返回 ok:true。
                // 现在命中（非法包名 / 自己 / 系统设置与安装器 / 支付银行券商 / 没装）一律在这里拒掉，
                // 不再 startActivity，网页层拿到 ok:false 自行决定退路。
                String pkgProblem = agentPackageProblem(pkg);
                if (pkgProblem != null) {
                    out.put("ok", false); out.put("error", pkgProblem); return out.toString();
                }
                Intent i = new Intent(MainActivity.this, AgentWebActivity.class);
                i.putExtra("url", url);
                i.putExtra("name", name == null ? "本机 Agent" : name);
                i.putExtra("pkg", pkg == null ? "" : pkg);
                i.putExtra("prompt", prompt == null ? "" : prompt);
                startActivity(i);
                out.put("ok", true);
            } catch (Throwable t) {
                warn("MainActivity openAgentWeb: " + t);
                try { out.put("ok", false); out.put("error", Http.describe(t)); } catch (Exception ignored) { warn("MainActivity openAgentWeb: " + ignored); }
            }
            return out.toString();
        }

        /**
         * 把文本发给指定包名 App（若无障碍服务已开启，同时安排悬浮回传条）。
         *
         * R3-N17：pkg 先过 agentPackageProblem（非法包名 / 自己 / 系统设置 / 支付银行券商 / 没装），
         * 还要 5 秒内有真实触摸 —— 网页里任意 JS 都能调这个桥，不设闸就能把文本送进支付宝的分享入口。
         * R3-N18：写系统剪贴板的文本先过 clipSafe。
         * P2-15：不再 latch.await(3s) 同步等主线程（主线程一忙就把 WebView 卡 3 秒），
         * 桥立即返回 {"ok":true,"pending":true}，主线程做完再回灌 window.__agentLaunched。
         */
        @JavascriptInterface
        public String launchAgent(final String pkg, final String text) {
            final JSONObject out = new JSONObject();
            String problem = agentPackageProblem(pkg);
            if (problem == null && !touchWithin(5000L)) problem = "请先在屏幕上点一下，再发给本机 Agent";
            if (problem != null) {
                try {
                    out.put("ok", false);
                    out.put("error", problem);
                } catch (Exception ignored) {
                    warn("MainActivity launchAgent: " + ignored);
                }
                return out.toString();
            }
            try {
                out.put("ok", true);
                out.put("pending", true);
            } catch (Exception ignored) {
                warn("MainActivity launchAgent: " + ignored);
            }
            final String safe = clipSafe(text);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    boolean started = false;
                    String error = "";
                    try {
                        if (!safe.isEmpty()) {
                            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                            // R3-N18：系统剪贴板任何 App 都读得到，写进去的必须先遮罩 + 丢密码 / 验证码行。
                            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("灵搭指令", safe));
                            // SEC-02 / P2-16：过了包名闸 + 真实触摸，用户显式点名发给它，才记为回传授权来源。
                            setAgentReturnAllowed(pkg, true);
                            AgentAccService.scheduleDispatch(pkg, safe);
                        }
                        try {
                            Intent i = new Intent(Intent.ACTION_SEND);
                            i.setType("text/plain");
                            i.putExtra(Intent.EXTRA_TEXT, safe);
                            i.setPackage(pkg);
                            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(i);
                            started = true;
                        } catch (Throwable ignored) {
                            warn("MainActivity run: " + ignored);
                        }
                        if (!started) {
                            Intent launch = getPackageManager().getLaunchIntentForPackage(pkg);
                            if (launch != null) {
                                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(launch);
                                started = true;
                            }
                        }
                        if (!started) error = "未安装或无法拉起该应用";
                    } catch (Throwable t) {
                        warn("MainActivity run: " + t.getClass().getSimpleName());
                        error = "打不开这个应用";
                    }
                    // P2-16：没拉起来就别留着授权。
                    if (!started) clearAgentReturnAllowed();
                    try {
                        js("window.__agentLaunched && window.__agentLaunched("
                                + JSONObject.quote(pkg) + "," + started + ","
                                + JSONObject.quote(error) + ")");
                    } catch (Throwable ignored) {
                        warn("MainActivity run: " + ignored);
                    }
                }
            });
            return out.toString();
        }

        @JavascriptInterface
        public boolean hasPermission(final String name) {
            if ("overlay".equals(name)) {
                return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this);
            }
            if ("accessibility".equals(name)) {
                return phoneConnected();
            }
            String perm = permissionFor(name);
            if (perm == null) return false;
            if ("notifications".equals(name)) {
                if (Build.VERSION.SDK_INT < 33) return true;
            } else if (Build.VERSION.SDK_INT < 23) {
                return true;
            }
            try {
                return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
            } catch (Exception e) {
                warn("MainActivity hasPermission: " + e);
                return false;
            }
        }

        @JavascriptInterface
        public void requestPermission(final String name) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    String safeName = name == null ? "" : name;
                    if ("overlay".equals(safeName)) {
                        if (Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this)) {
                            js("window.__permResult && window.__permResult(\"overlay\",true)");
                            return;
                        }
                        pendingPermissionName = "overlay";
                        Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()));
                        try{startActivityForResult(i, REQ_OVERLAY);}
                        catch(RuntimeException e){
                            pendingPermissionName = null;
                            js("window.__permResult && window.__permResult('overlay',false)");
                        }
                        return;
                    }
                    if ("accessibility".equals(safeName)) {
                        if (phoneConnected()) {
                            js("window.__permResult && window.__permResult(\"accessibility\",true)");
                            return;
                        }
                        pendingPermissionName = "accessibility";
                        String hint = isAccEnabled()
                                ? AppLanguage.text("灵搭的无障碍服务未连接，请在列表中关闭后重新开启。",
                                        "Lingda’s accessibility service is disconnected. Turn it off and back on.")
                                : AppLanguage.text("请在无障碍列表开启「灵搭 · 本机 Agent 协作助手」",
                                        "Turn on Lingda in the Accessibility settings");
                        Toast.makeText(MainActivity.this, hint, Toast.LENGTH_LONG).show();
                        try{startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));}
                        catch(RuntimeException e){
                            pendingPermissionName = null;
                            js("window.__permResult && window.__permResult('accessibility',false)");
                        }
                        return;
                    }
                    String perm = permissionFor(safeName);
                    boolean needRequest = perm != null && Build.VERSION.SDK_INT >= 23;
                    if ("notifications".equals(safeName) && Build.VERSION.SDK_INT < 33) needRequest = false;
                    if (!needRequest) {
                        js("window.__permResult && window.__permResult(" + JSONObject.quote(safeName) + ",true)");
                        return;
                    }
                    pendingPermissionName = safeName;
                    requestPermissions(new String[] { perm }, REQ_PERM);
                }
            });
        }
        @JavascriptInterface
        public String info() {
            try {
                JSONObject o = new JSONObject();
                o.put("platform", "android");
                o.put("sdk", Build.VERSION.SDK_INT);
                o.put("release", Build.VERSION.RELEASE);
                o.put("device", Build.MANUFACTURER + " " + Build.MODEL);
                o.put("brand", Build.BRAND);
                o.put("hardware", Build.HARDWARE);
                o.put("abi", Build.SUPPORTED_ABIS != null && Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
                o.put("night", isNight());
                android.content.pm.PackageInfo installed = getPackageManager().getPackageInfo(getPackageName(), 0);
                o.put("version", installed.versionName);
                o.put("versionCode", installed.versionCode);
                o.put("packageName", getPackageName());
                try{o.put("updateSigner",ApkTransfer.signer(MainActivity.this));}catch(Exception ignored){}
                o.put("accEnabled", isAccEnabled());
                o.put("overlayEnabled", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this));
                return o.toString();
            } catch (Exception e) {
                warn("MainActivity info: " + e);
                return "{}";
            }
        }

        /** 异步联网。结果通过 window.__nativeDone(id, json) 回到网页。 */
        @JavascriptInterface
        public void http(final String id, final String req) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    String out;
                    try {
                        JSONObject query=new JSONObject(req);
                        if(query.optBoolean("reader",false)) {
                            out=NewsHttp.get(query.getString("url"),query.optInt("timeoutMs",20000));
                        } else out=studio.trial && req.contains("{{secret:lingda_trial}}") ? studio.chat(req) : http.run(query);
                    } catch (Throwable t) {
                        warn("MainActivity run: " + t.getClass().getSimpleName());
                        try {
                            JSONObject e = new JSONObject();
                            e.put("status", 0);
                            e.put("error", Http.describe(t));
                            out = e.toString();
                        } catch (Exception x) {
                            warn("MainActivity run: " + x);
                            out = "{\"status\":0,\"error\":\"unknown\"}";
                        }
                    }
                    js("window.__nativeDone(" + JSONObject.quote(id) + "," + JSONObject.quote(out) + ")");
                }
            });
        }

        /**
         * SEC-08：只给网页层它自己那几个数据文件，其余一律 null。
         * 会话记录、策略、技能、操作记录、密钥文件都不许从网页侧读出来。
         */
        @JavascriptInterface
        public String readFile(String name) {
            if (!WebFiles.readable(name)) return null;
            return store.read(name);
        }

        /** 仅允许读取预制人格卡的本机 PNG。 */
        @JavascriptInterface
        public String personaImage(String id) {
            if (id == null || !id.matches("[a-z]{2,16}")) return null;
            return bundledImage("web/assets/px/ref-" + id + ".png", "png", 512 * 1024);
        }

        private String bundledImage(String path, String type, int limit) {
            try (java.io.InputStream in = getAssets().open(path);
                 java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (out.size() + n > limit) return null;
                    out.write(buf, 0, n);
                }
                return "data:image/" + type + ";base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
            } catch (java.io.IOException e) { return null; }
        }

        /** 读取随 App 打包的文件（只允许 web/seed 下的快照）。 */
        @JavascriptInterface
        public String readAsset(String name) {
            if (name == null || !name.startsWith("web/seed/") || name.contains("..")) return null;
            // APK 里的 JSON 通常是压缩的，openFd 只支持未压缩条目。
            try (java.io.InputStream in = getAssets().open(name)) {
                return Store.readUtf8(in, Store.MAX_SNAPSHOT_BYTES);
            } catch (Exception e) {
                warn("MainActivity readAsset: " + e);
                return null;
            }
        }

        /**
         * P1-5：写 / 删以前只过 Store 的名字正则，等于 filesDir/data 下任意合法名都能写能删
         * （llm-state.json / news.json / custom-providers.json / accounts.json 构成读-改-写回环，
         * deleteFile 还能一次删光网页全部数据）。现在和读侧一样先过 WebFiles 白名单。
         */
        @JavascriptInterface
        public boolean writeFile(String name, String text) {
            if (!WebFiles.writable(name)) return false;
            boolean saved = store.write(name, text);
            if (saved && "settings.json".equals(name)) AppLanguage.sync(text);
            return saved;
        }

        @JavascriptInterface
        public boolean deleteFile(String name) {
            if (!WebFiles.writable(name)) return false;
            boolean deleted = store.delete(name);
            if (deleted && "settings.json".equals(name)) AppLanguage.sync(null);
            return deleted;
        }

        @JavascriptInterface
        public boolean setSecret(String id, String value) {
            return id!=null && !id.startsWith("svc_") && store.setSecret(id, value);
        }

        @JavascriptInterface
        public boolean hasSecret(String id) {
            return store.hasSecret(id);
        }

        @JavascriptInterface
        public boolean deleteSecret(String id) {
            return store.deleteSecret(id);
        }

        @JavascriptInterface
        public boolean online() {
            try {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                NetworkInfo n = cm.getActiveNetworkInfo();
                return n != null && n.isConnected();
            } catch (Exception e) {
                warn("MainActivity online: " + e);
                // P3-9：拿不到网络状态时以前报「在线」，断网会被误报成在线。
                return false;
            }
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    openExternal(url);
                }
            });
        }

        @JavascriptInterface
        public void copy(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        // R3-N18：写系统剪贴板前过 clipSafe（遮罩 + 丢密码 / 验证码行）。
                        // 上限放到 100000：这里复制的是用户点名的链接 / 导出配置，截断会把内容改坏。
                        String safe = clipSafe(text, 100000);
                        if (safe.isEmpty()) return;
                        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm == null) return;
                        cm.setPrimaryClip(ClipData.newPlainText("灵搭", safe));
                    } catch (Throwable ignored) {
                        warn("MainActivity run: " + ignored);
                    }
                }
            });
        }

        @JavascriptInterface
        public void toast(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, AppLanguage.approval(text), Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setTheme(final boolean dark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applySystemBars(dark);
                }
            });
        }

        @JavascriptInterface
        public void setThemePalette(String json) {
            if (json == null || json.length() == 0 || json.length() > 16384) return;
            try {
                JSONObject in = new JSONObject(json);
                JSONObject clean = new JSONObject();
                String[] colorKeys = {
                        "brand", "brandSolid", "onBrand", "accent", "brandSoft", "tint",
                        "surface", "surface2", "bg", "background", "ink", "inkSecondary",
                        "text", "textSecondary", "elevated", "mask", "warn", "warnSoft"
                };
                for (int i = 0; i < colorKeys.length; i++) {
                    String key = colorKeys[i];
                    Object v = in.opt(key);
                    if (!(v instanceof String)) continue;
                    String s = ((String) v).trim();
                    if (s.matches("^#[0-9A-Fa-f]{6}$")) {
                        clean.put(key, s.toUpperCase(java.util.Locale.US));
                    }
                }
                Object d = in.opt("dark");
                if (d instanceof Boolean) {
                    clean.put("dark", ((Boolean) d).booleanValue());
                } else if (d instanceof String) {
                    String ds = ((String) d).trim();
                    if ("true".equalsIgnoreCase(ds)) clean.put("dark", true);
                    else if ("false".equalsIgnoreCase(ds)) clean.put("dark", false);
                }
                LingdaChoiceDialog.setPalette(clean);
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public void share(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent i = new Intent(Intent.ACTION_SEND);
                    i.setType("text/plain");
                    i.putExtra(Intent.EXTRA_TEXT, text);
                    startActivity(Intent.createChooser(i, "分享"));
                }
            });
        }

        @JavascriptInterface
        public long dataSize() {
            return store.totalSize();
        }

        /**
         * R3-N22：保存到相册的文件名净化。
         *
         * 不走 [A-Za-z0-9._-] 这种纯 ASCII 白名单 —— 网页层真实调用点传的就是中文名
         * （web/js/share.js:111 「模型对比_<日期>_<4位>.png」、web/js/views-more.js:453 「赞赏码.png」），
         * 纯 ASCII 白名单会把这两个功能直接打断。这里做的是等价的危险字符清除：
         * 去掉路径分隔符 / 与 \\、去掉 ..、去掉控制字符与冒号，长度封顶 80；净化后为空则用 fallback。
         */
        private String safeDisplayName(String name, String fallback) {
            if (name == null) return fallback;
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < name.length() && sb.length() < 80; i++) {
                char c = name.charAt(i);
                if (c == '/' || c == '\\' || c == ':' || c == 0) continue;
                if (c < 0x20 || c == 0x7f) continue;
                sb.append(c);
            }
            String out = sb.toString().replace("..", "").trim();
            if (out.isEmpty() || ".".equals(out)) return fallback;
            return out;
        }

        /** R3-N22：按魔数认图片格式，只认 PNG / JPEG，其余一律 null。 */
        private String imageMimeOf(byte[] b) {
            if (b == null || b.length < 4) return null;
            if ((b[0] & 0xff) == 0x89 && (b[1] & 0xff) == 0x50 && (b[2] & 0xff) == 0x4E && (b[3] & 0xff) == 0x47) {
                return "image/png";
            }
            if ((b[0] & 0xff) == 0xFF && (b[1] & 0xff) == 0xD8 && (b[2] & 0xff) == 0xFF) {
                return "image/jpeg";
            }
            return null;
        }

        /** 把随应用打包的图片保存到手机相册（Pictures/模型行情）。Android 10+ 无需额外权限。 */
        @JavascriptInterface
        public boolean saveImage(String assetName, String displayName) {
            if (assetName == null || !assetName.startsWith("web/assets/") || assetName.contains("..")) return false;
            if (Build.VERSION.SDK_INT < 29) return false;
            java.io.InputStream in = null;
            java.io.OutputStream out = null;
            try {
                // R3-N22：先整体读进内存（上限 16 MiB）验魔数，再落盘；以前是盲流式拷贝，MIME 还写死 image/png。
                in = getAssets().open(assetName);
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream(65536);
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    bo.write(buf, 0, n);
                    if (bo.size() > 16 * 1024 * 1024) return false;
                }
                byte[] bytes = bo.toByteArray();
                String mime = imageMimeOf(bytes);
                if (mime == null) return false;
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, safeDisplayName(displayName, "灵搭.png"));
                v.put(android.provider.MediaStore.Images.Media.MIME_TYPE, mime);
                v.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/模型行情");
                Uri uri = getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return false;
                out = getContentResolver().openOutputStream(uri);
                if (out == null) return false;
                out.write(bytes);
                out.flush();
                return true;
            } catch (Exception e) {
                warn("MainActivity saveImage: " + e);
                return false;
            } finally {
                try { if (in != null) in.close(); } catch (Exception ignored) { warn("MainActivity saveImage: " + ignored); }
                try { if (out != null) out.close(); } catch (Exception ignored) { warn("MainActivity saveImage: " + ignored); }
            }
        }

        /** 把网页 Canvas 生成的 PNG / JPEG (base64) 保存到相册 Pictures/模型行情。 */
        @JavascriptInterface
        public boolean saveBase64Image(String base64, String displayName) {
            if (base64 == null || base64.isEmpty() || Build.VERSION.SDK_INT < 29) return false;
            java.io.OutputStream out = null;
            try {
                int comma = base64.indexOf(',');
                String raw = comma >= 0 ? base64.substring(comma + 1) : base64;
                byte[] bytes = android.util.Base64.decode(raw, android.util.Base64.DEFAULT);
                if (bytes.length < 64 || bytes.length > 16 * 1024 * 1024) return false;
                // R3-N22：以前只查长度，不验魔数，任何二进制都能写进相册；MIME 也固定写 image/png。
                String mime = imageMimeOf(bytes);
                if (mime == null) return false;
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, safeDisplayName(displayName, "模型对比.png"));
                v.put(android.provider.MediaStore.Images.Media.MIME_TYPE, mime);
                v.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/模型行情");
                Uri uri = getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return false;
                out = getContentResolver().openOutputStream(uri);
                if (out == null) return false;
                out.write(bytes);
                out.flush();
                return true;
            } catch (Exception e) {
                warn("MainActivity saveBase64Image: " + e);
                return false;
            } finally {
                try { if (out != null) out.close(); } catch (Exception ignored) { warn("MainActivity saveBase64Image: " + ignored); }
            }
        }

        @JavascriptInterface
        public boolean updateWifi() {return ApkTransfer.wifi(MainActivity.this)!=null;}
        @JavascriptInterface
        public boolean takeUpdateOpen() {
            boolean result = updateRequested;
            updateRequested = false;
            return result;
        }
        @JavascriptInterface
        public String updateState() {return ApkTransfer.status();}
        @JavascriptInterface
        public boolean checkTrialUpdate(final String source, final int requestId) {
            if (!studio.trial || !touchWithin(10000) || source == null || source.length() > 2048) return false;
            pool.execute(() -> {
                String info = TrialUpdates.check(getApplicationContext(),source);
                js("window.__trialUpdate&&window.__trialUpdate("+requestId+","+JSONObject.quote(info)+")");
            });
            return true;
        }
        @JavascriptInterface
        public boolean updateRequest(String args) {
            try {
                if (args == null || args.length() > 131072) return false;
                JSONObject request=new JSONObject(args);
                if (!request.optBoolean("cacheOnly") &&
                        !"delta".equals(request.optString("mode")) && !touchWithin(10000)) return false;
                return ApkTransfer.start(getApplicationContext(),args);
            } catch (Exception badRequest) { return false; }
        }
        @JavascriptInterface
        public void updatePause() {ApkTransfer.pause();}
        @JavascriptInterface
        public boolean updateDiscard(String sha) {
            return touchWithin(10000) && ApkTransfer.discard(sha);
        }

        @JavascriptInterface
        public boolean setExitUpdate(String sha,boolean deferred) {
            return touchWithin(10000) && UpdateInstall.setExit(sha,deferred);
        }

        /** Only the explicit foreground button can request an immediate installation. */
        @JavascriptInterface
        public boolean installReady(final String sha) {
            if(!touchWithin(10000)||!ApkTransfer.ready(sha))return false;
            pool.execute(()->{
                try{
                    String bad=ApkTransfer.verifyReady(MainActivity.this,sha);
                    if(bad!=null){installFeedback("failed",bad);return;}
                    runOnUiThread(()->UpdateInstall.now(MainActivity.this,sha));
                }catch(Exception failure){installFeedback("failed","无法核验安装包，请重试");}
            });
            return true;
        }

        /**
         * R3-N01 / P2-11：清空本机全部数据（filesDir/data 全部文件 + SharedPreferences 里的全部密钥）。
         * 原生侧不替网页做决定：网页必须把 CLEAR_CONFIRM 原样传回来，并且 10 秒内有真实触摸，
         * 否则一律不动并返回 false（fail closed）。旧页面调零参重载，见下面 clearData()。
         */
        @JavascriptInterface
        public boolean clearData(String confirm) {
            if (!CLEAR_CONFIRM.equals(confirm)) {
                warn("MainActivity clearData: 确认令牌不对，已拒绝");
                return false;
            }
            if (!touchWithin(10000L)) {
                warn("MainActivity clearData: 最近没有真实触摸，已拒绝");
                return false;
            }
            phoneApprovals().edit().clear().apply();
            if (accountClient != null) accountClient.close();
            store.clearAll();
            runOnUiThread(() -> android.webkit.WebStorage.getInstance().deleteOrigin(NeonTidePlayer.ORIGIN));
            accountClient = accountService();
            if (accountClient != null) accountClient.foreground(accountForeground);
            return true;
        }

        /**
         * R3-N01 / P2-11：旧的零参入口必须留着 —— 网页还在用 w.Native.clearData() 时，
         * 0 个实参打到 1 个 String 形参的方法上，JNI 会拿越界的栈值当参数传进来（未定义行为）。
         * 这里显式 fail closed：什么都不清，只提示页面需要更新。
         * 网页层改传确认令牌之后（w.Native.clearData('清空全部数据')）这个重载就可以删了。
         */
        @JavascriptInterface
        public boolean clearData() {
            warn("MainActivity clearData: 零参调用已停用，请传确认令牌");
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Toast.makeText(MainActivity.this, AppLanguage.text("这个页面版本过旧，没有清空任何数据", "This page is out of date. No data was erased."), Toast.LENGTH_SHORT).show();
                    } catch (Throwable ignored) {
                        warn("MainActivity run: " + ignored);
                    }
                }
            });
            return false;
        }

        /** SEC-02：网页层逐个应用开关「允许回传屏幕文字」。关掉后这个应用的回传整段丢弃。 */
        @JavascriptInterface
        public void agentReturnAllow(String pkg, boolean on) {
            setAgentReturnAllowed(pkg, on);
        }

        // ==================================================== 手机 agent（工具层 / 安全闸）
        // 网页层 web/js/phone-agent.js 按契约写死这 17 个桥；全部同步，出入参一律 JSON 字符串。

        private PhoneCore phoneCore() {
            try {
                return PhoneCore.instance(MainActivity.this);
            } catch (Throwable t) {
                warn("MainActivity phoneCore: " + t);
                return null;
            }
        }

        private String phoneError(String message) {
            try {
                JSONObject o = new JSONObject();
                o.put("ok", false);
                o.put("isError", true);
                o.put("text", message);
                o.put("error", message);
                o.put("dataJson", "");
                o.put("confirmId", "");
                o.put("confirmTitle", "");
                o.put("confirmBody", "");
                o.put("confirmDetail", "");
                o.put("snapshot", JSONObject.NULL);
                return o.toString();
            } catch (Exception e) {
                warn("MainActivity phoneError: " + e);
                return "{\"ok\":false,\"isError\":true,\"text\":\"\",\"error\":\"\",\"dataJson\":\"\",\"confirmId\":\"\",\"confirmTitle\":\"\",\"confirmBody\":\"\",\"confirmDetail\":\"\",\"snapshot\":null}";
            }
        }

        private String phoneReply(boolean ok, String error) {
            try {
                JSONObject o = new JSONObject();
                o.put("ok", ok);
                o.put("error", error == null ? "" : error);
                return o.toString();
            } catch (Exception e) {
                warn("MainActivity phoneReply: " + e);
                return ok ? "{\"ok\":true,\"error\":\"\"}" : "{\"ok\":false,\"error\":\"\"}";
            }
        }

        private android.content.SharedPreferences phoneApprovals() {
            return getSharedPreferences("phone_conversations", MODE_PRIVATE);
        }

        private boolean validChat(String id) {
            return PhoneApprovalBook.valid(id);
        }

        @JavascriptInterface
        public String phoneApproval(String id) {
            if (!validChat(id)) return "ask";
            PhoneCore core = phoneCore();
            return core==null ? ConversationApprovals.saved(phoneApprovals(),id) :
                    new ConversationApprovals(core.tasks(),phoneApprovals()).mode(id);
        }

        // A WebView cannot select Full. It can request a receipt for a named, limited action only
        // after the owner selected Full in the native picker AND tapped the matching chat card.
        @JavascriptInterface
        public String phoneRepeat(String id,String kind,String target,String context,boolean remember) {
            if(!validChat(id)||target==null||target.length()>60||kind==null||
                    !kind.matches("apps|open|find|number")||remember&&!touchWithin(3000L))return "";
            final PhoneCore core=phoneCore();
            if(core==null||!"full".equals(phoneApproval(id)))return "";
            final android.content.SharedPreferences prefs=phoneApprovals();
            String slot=PhoneApprovalBook.slot(id);
            if(!remember&&!prefs.contains(slot))return "";
            try {
                boolean lookup="apps".equals(kind);
                String pkg=lookup?"apps":core.exactTarget(target);
                if(pkg==null||!lookup&&(!phoneAvailable()||pkg.equals(getPackageName())||
                        PhonePolicies.deniedNow(pkg)||PhonePolicies.isSystemPackage(pkg)))return "";
                String identity=lookup?"presence-only":pkg+"#"+getPackageManager().getPackageInfo(pkg,0).firstInstallTime;
                ConversationApprovals policy=new ConversationApprovals(core.tasks(),prefs);
                return policy.receipt(id,kind,target,identity,context,remember)?pkg:"";
            }catch(Exception unavailable){return "";}
        }

        // The task must already have been started and approved in the chat.
        @JavascriptInterface
        public boolean phoneBindConversation(String id, long owner) {
            PhoneCore core = phoneCore();
            final android.content.SharedPreferences prefs = phoneApprovals();
            if (!validChat(id) || core == null) return false;
            if(!new ConversationApprovals(core.tasks(),prefs).attach(id,owner))return false;
            core.refreshApproval();
            return true;
        }

        @JavascriptInterface
        public void phoneForgetApproval(String id) {
            if (!validChat(id)) return;
            PhoneCore core = phoneCore();
            if(core==null) ConversationApprovals.clear(phoneApprovals(),id);
            else new ConversationApprovals(core.tasks(),phoneApprovals()).choose(id,core.tasks().taskId(),"ask");
            if(core!=null)core.refreshApproval();
            js("window.__phoneApprovalChanged && window.__phoneApprovalChanged(" + JSONObject.quote(id) + ")");
        }

        private volatile boolean choosingApproval;
        @JavascriptInterface
        public boolean phoneChooseApproval(final String id, final boolean dark, final String pendingId) {
            final PhoneCore core = phoneCore();
            if (!validChat(id) || core == null || !touchWithin(3000L)) return false;
            final long owner = core.tasks().taskId();
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || choosingApproval) return;
                choosingApproval = true;
                try {
                    final boolean active = core.tasks().approvalFor(id) != null;
                    final String current = phoneApproval(id);
                    final ApprovalChoiceModel model = ApprovalChoiceModel.create(id, active, current, false);
                    final LingdaChoiceDialog[] holder = new LingdaChoiceDialog[1];
                    LingdaChoiceDialog dlg = LingdaChoiceDialog.createApproval(MainActivity.this, model, dark,
                        (mode, m) -> {
                            if (!validChat(id)) return;
                            boolean chosen = false;
                            try {
                                chosen = new ConversationApprovals(core.tasks(), phoneApprovals()).choose(id, owner, mode);
                            } catch (Throwable t) {
                                warn("MainActivity choose approval: " + t);
                            }
                            ApprovalChoiceModel.Decision dec = ApprovalChoiceModel.forResult(chosen, mode, active, pendingId);
                            if (!dec.refreshApproval) {
                                toast(dec.toastText);
                                return;
                            }
                            try {
                                core.refreshApproval();
                                toast(dec.successToast);
                                js("window.__phoneApprovalChanged && window.__phoneApprovalChanged(" + JSONObject.quote(id)
                                        + "," + JSONObject.quote(dec.resumePendingId) + ")");
                            } catch (Throwable t) {
                                warn("MainActivity approval callback: " + t);
                            }
                        },
                        () -> choosingApproval = false);
                    holder[0] = dlg;
                    if (dlg == null || !dlg.show()) choosingApproval = false;
                } catch (Throwable t) {
                    choosingApproval = false;
                    warn("MainActivity phoneChooseApproval: " + t);
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean phoneTaskBegin() {
            return phoneAvailable() && PhoneTaskService.begin(MainActivity.this);
        }

        @JavascriptInterface
        public void phoneTaskProgress(int step, int stage) { PhoneTaskService.progress(step, stage); }

        @JavascriptInterface
        public String phoneTakeSteer(long owner) {
            PhoneCore core = phoneCore();
            return core == null ? "" : core.tasks().takeSteer(owner);
        }

        @JavascriptInterface
        public void phoneOverlayProgress(long owner, int step, int stage, String action) {
            AgentAccService.showProgress(owner, step, stage, action);
        }

        @JavascriptInterface
        public boolean phoneTaskVisible() { return PhoneTaskService.visible(MainActivity.this); }

        @JavascriptInterface
        public void phoneTaskEnd() { PhoneTaskService.end(MainActivity.this); }

        @JavascriptInterface
        public boolean phoneTaskCancelled() { return PhoneTaskService.cancelled; }

        // 1. phoneAvailable() -> boolean
        @JavascriptInterface
        public boolean phoneAvailable() {
            return phoneConnected();
        }

        // 2. phoneTools() -> {"tools":[...]}  OpenAI tools 数组
        @JavascriptInterface
        public String phoneTools() {
            PhoneCore core = phoneCore();
            if (core == null) return "{\"tools\":[]}";
            return core.toolsJson();
        }

        @JavascriptInterface
        public void phonePause(boolean pause) {
            PhoneCore core = phoneCore();
            if (core != null && core.tasks().isActive()) {
                core.pauseTask(pause);
                PhoneTaskService.sync(pause);
            }
        }

        @JavascriptInterface
        public boolean phoneAsyncReady() { return true; }

        @JavascriptInterface
        public void phoneExec(final String id, final String name, final String args) {
            if (id == null || !id.matches("pa_[0-9]+")) return;
            final PhoneCore core = phoneCore();
            final long owner = core == null ? -1L : core.tasks().lifecycle();
            pool.execute(() -> {
                String result;
                try {
                    if (core == null || core.tasks().lifecycle() != owner || core.tasks().isStopped())
                        result = phoneError("任务已停止");
                    else result = core.runTool(name, args);
                } catch (RuntimeException e) {
                    result = phoneError("手机工具执行失败");
                }
                js("window.__phoneResult && window.__phoneResult(" + JSONObject.quote(id)
                    + "," + JSONObject.quote(result) + ")");
            });
        }

        // 3. phoneRun(name, argsJson) -> ToolOutput JSON
        @JavascriptInterface
        public String phoneRun(String name, String argsJson) {
            PhoneCore core = phoneCore();
            if (core == null) return phoneError("手机工具层没有初始化。");
            return core.runTool(name, argsJson);
        }

        // 4. phoneTaskState() -> {active,paused,stopped,stopReason,status,thought,app,taskId,steps:[{tool,app,summary}]}
        @JavascriptInterface
        public String phoneTaskState() {
            PhoneCore core = phoneCore();
            if (core == null) {
                return "{\"active\":false,\"paused\":false,\"stopped\":false,\"stopReason\":\"\",\"status\":\"\",\"thought\":\"\",\"app\":\"\",\"taskId\":\"\",\"steps\":[]}";
            }
            return core.taskState();
        }

        // 5. phoneStop(reason)
        @JavascriptInterface
        public void phoneStop(String reason) {
            // P2-16：任务结束就收回回传授权（这里以前只停任务，授权一直留着）。
            clearAgentReturnAllowed();
            PhoneCore core = phoneCore();
            if (core == null) return;
            core.stopTask(reason);
        }

        // 6. phoneConfirm(confirmId, decision) -> {ok, error, confirmId, result:{text, snapshot, confirmId, confirmTitle, confirmBody, confirmDetail}}
        @JavascriptInterface
        public String phoneConfirm(String confirmId, String decision) {
            PhoneCore core = phoneCore();
            if (core == null) {
                return "{\"ok\":false,\"error\":\"手机工具层没有初始化。\",\"result\":{\"text\":\"\",\"snapshot\":null}}";
            }
            if ("task".equalsIgnoreCase(decision == null ? "" : decision.trim()) && !touchWithin(3000L)) {
                return core.confirm(confirmId, "cancel");
            }
            return core.confirm(confirmId, decision);
        }

        // 7. phonePolicies() -> PhonePolicies map + labels{pkg:label}
        @JavascriptInterface
        public String phonePolicies() {
            PhoneCore core = phoneCore();
            if (core == null) return "{\"labels\":{}}";
            return core.getPolicies();
        }

        // 8. phoneSetPolicies(json) -> {ok,error}（部分更新；任务进行中解除硬规则被拒）
        @JavascriptInterface
        public String phoneSetPolicies(String json) {
            PhoneCore core = phoneCore();
            if (core == null) return phoneReply(false, "手机工具层没有初始化。");
            return core.setPolicies(json);
        }

        // 9. phoneOperatorModel(json) -> {ok,error}（只做持久化）
        @JavascriptInterface
        public String phoneOperatorModel(String json) {
            PhoneCore core = phoneCore();
            if (core == null) return phoneReply(false, "手机工具层没有初始化。");
            return core.setOperatorModel(json);
        }

        // 10. phoneSkills() -> {skills:[{name,display,description,state,updated}], drafts:[{id,name,display,description,body}]}
        @JavascriptInterface
        public String phoneSkills() {
            PhoneCore core = phoneCore();
            if (core == null) return "{\"skills\":[],\"drafts\":[]}";
            return core.skillsJson();
        }

        // 11. phoneSkillAccept(draftId, editedJson) -> {ok,error}
        @JavascriptInterface
        public String phoneSkillAccept(String draftId, String editedJson) {
            PhoneCore core = phoneCore();
            if (core == null) return phoneReply(false, "手机工具层没有初始化。");
            return core.acceptSkill(draftId, editedJson);
        }

        // 12. phoneSkillDiscard(draftId) -> {ok,error}
        @JavascriptInterface
        public String phoneSkillDiscard(String draftId) {
            PhoneCore core = phoneCore();
            if (core == null) return phoneReply(false, "手机工具层没有初始化。");
            return core.discardSkill(draftId);
        }

        // 13. phoneSkillImport(markdown) -> {ok,error}
        @JavascriptInterface
        public String phoneSkillImport(String markdown) {
            PhoneCore core = phoneCore();
            if (core == null) return phoneReply(false, "手机工具层没有初始化。");
            return core.importSkill(markdown);
        }

        // 14. phoneSkillDelete(name) -> {ok,error}
        @JavascriptInterface
        public String phoneSkillDelete(String name) {
            PhoneCore core = phoneCore();
            if (core == null) return phoneReply(false, "手机工具层没有初始化。");
            return core.deleteSkill(name);
        }

        // 15. phoneTrace() -> {tasks:[{task_id,completed,start_ms,end_ms,user_wait_ms,calls:[{tool,start_ms,end_ms,outcome}]}]}
        @JavascriptInterface
        public String phoneTrace() {
            PhoneCore core = phoneCore();
            if (core == null) return "{\"tasks\":[]}";
            return core.traceJson();
        }

        // 16. phoneDiagnostics(section, refresh) -> {ok,text,error}
        @JavascriptInterface
        public String phoneDiagnostics(String section, boolean refresh) {
            PhoneCore core = phoneCore();
            if (core == null) return "{\"ok\":false,\"text\":\"\",\"error\":\"手机工具层没有初始化。\"}";
            return core.diagnostics(section, refresh);
        }

        // 17. phoneRefreshApps()
        @JavascriptInterface
        public void phoneRefreshApps() {
            PhoneCore core = phoneCore();
            if (core == null) return;
            core.refreshApps();
        }
    }
}
