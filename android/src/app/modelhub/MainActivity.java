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

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {
    public static volatile String pendingAgentReturn = null;
    private WebView web;
    private Store store;
    private Http http;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private long lastBack = 0;
    private ValueCallback<Uri[]> filePathCallback = null;
    private String pendingPermissionName = null;
    private static final int REQ_PERM = 1001;
    private static final int REQ_FILE = 1002;
    private static final int REQ_OVERLAY = 1003;
    private static final int REQ_NOTIFY = 1004;
    private static final int REQ_BOOT_PERMS = 1005;

    /** 安装后首次进入直接一次性集中申请全部运行时权限（麦克风/相机/存储媒体/通知），避免后续弹窗打断操作。 */
    private void requestStartupPermissionsIfNeeded() {
        if (Build.VERSION.SDK_INT < 23) return;
        android.content.SharedPreferences sp = getSharedPreferences("boot_prefs", Context.MODE_PRIVATE);
        if (sp.getBoolean("perms_asked_v1", false)) return;
        sp.edit().putBoolean("perms_asked_v1", true).apply();
        List<String> need = new ArrayList<String>();
        String[] base = new String[] {
            "android.permission.RECORD_AUDIO",
            "android.permission.CAMERA"
        };
        for (String p : base) {
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) need.add(p);
        }
        if (Build.VERSION.SDK_INT >= 33) {
            String[] media = new String[] {
                "android.permission.POST_NOTIFICATIONS",
                "android.permission.READ_MEDIA_IMAGES",
                "android.permission.READ_MEDIA_VIDEO",
                "android.permission.READ_MEDIA_AUDIO"
            };
            for (String p : media) {
                if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) need.add(p);
            }
        } else if (checkSelfPermission("android.permission.READ_EXTERNAL_STORAGE") != PackageManager.PERMISSION_GRANTED) {
            need.add("android.permission.READ_EXTERNAL_STORAGE");
        }
        if (!need.isEmpty()) {
            try {
                requestPermissions(need.toArray(new String[0]), REQ_BOOT_PERMS);
            } catch (Throwable ignored) {
            }
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        store = new Store(this);
        http = new Http(store);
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
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                android.util.Log.d("ModelHubJS", m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (request != null) request.grant(request.getResources());
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.setType("*/*");
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    startActivityForResult(intent, REQ_FILE);
                } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    Toast.makeText(MainActivity.this, "打不开文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("file".equals(u.getScheme())) return false;
                openExternal(u.toString());
                return true;
            }
        });
        web.loadUrl("file:///android_asset/web/index.html");
        web.postDelayed(new Runnable() {
            @Override
            public void run() {
                requestStartupPermissionsIfNeeded();
            }
        }, 450);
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
            if (!"http".equals(sc) && !"https".equals(sc)) return;
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (Exception ignored) {
        }
    }

    private void js(final String code) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (web != null) web.evaluateJavascript(code, null);
            }
        });
    }

    @Override
    public void onBackPressed() {
        // 先让网页处理（关闭弹层、返回上一页）；网页不处理才退出，且需连按两次。
        web.evaluateJavascript("(function(){try{return window.__onBack?window.__onBack():false}catch(e){return false}})()", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String v) {
                if ("true".equals(v)) return;
                long now = System.currentTimeMillis();
                if (now - lastBack < 2000) finish();
                else {
                    lastBack = now;
                    Toast.makeText(MainActivity.this, "再按一次退出", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        js("window.__onSystemTheme&&window.__onSystemTheme(" + isNight() + ")");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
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
        if (requestCode == REQ_BOOT_PERMS) {
            js("window.__permResult && window.__permResult(\"boot\",true)");
            return;
        }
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
    protected void onResume() {
        super.onResume();
        if ("accessibility".equals(pendingPermissionName)) {
            pendingPermissionName = null;
            js("window.__permResult && window.__permResult(\"accessibility\"," + isAccEnabled() + ")");
        }
        if (pendingAgentReturn != null && !pendingAgentReturn.isEmpty()) {
            String ret = pendingAgentReturn;
            pendingAgentReturn = null;
            js("window.__agentReturn && window.__agentReturn(" + JSONObject.quote(ret) + ")");
        }
        js("window.__onResume&&window.__onResume()");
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
        }
        return false;
    }

    @Override
    protected void onDestroy() {
        pool.shutdownNow();
        if (web != null) {
            web.removeJavascriptInterface("Native");
            web.destroy();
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
                    ch = new NotificationChannel(chId, "抽卡奖励", NotificationManager.IMPORTANCE_DEFAULT);
                    ch.setDescription("卡包冷却结束、奖励到账时提醒");
                    nm.createNotificationChannel(ch);
                }
            }
            Intent open = new Intent(MainActivity.this, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(MainActivity.this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new Notification.Builder(MainActivity.this, chId)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build();
            nm.notify(1001, n);
        } catch (Exception e) {
            Log.d("ModelHub", "notify failed: " + e);
        }
    }

    /** 网页能调用的原生能力。只有本应用自带的页面能加载，外部链接一律交给系统浏览器。 */
    private class Bridge {
        @JavascriptInterface
        public void notify(final String title, final String body) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    postNotification(title, body);
                }
            });
        }

        /** Android 13+ 通知需要运行时授权；返回是否已授权，网页据此决定要不要提示用户去开。 */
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
                return false;
            }
        }

        /** 申请通知权限（�
 Android 13+ 有效）；结果由系统弹窗决定，网页不阻塞等�
。 */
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
                        if (ri.activityInfo.applicationInfo == null) continue;
                        String name = ri.activityInfo.applicationInfo.loadLabel(pm).toString();
                        JSONObject a = new JSONObject();
                        a.put("pkg", pkg);
                        a.put("name", name);
                        a.put("installed", true);
                        a.put("known", false);
                        map.put(pkg, a);
                    } catch (Exception ignored) {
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
                try {
                    out = new JSONObject();
                    out.put("ok", false);
                    out.put("error", Http.describe(t));
                    out.put("agents", new JSONArray());
                } catch (Exception ignored) {
                }
            }
            return out.toString();
        }

        /** 打开站内 Agent WebView 页（保留登录态，直接站内收发，并可一键切原 App）。 */
        @JavascriptInterface
        public String openAgentWeb(final String url, final String name, final String pkg, final String prompt) {
            final JSONObject out = new JSONObject();
            try {
                if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) {
                    out.put("ok", false); out.put("error", "地址无效"); return out.toString();
                }
                Intent i = new Intent(MainActivity.this, AgentWebActivity.class);
                i.putExtra("url", url);
                i.putExtra("name", name == null ? "本机 Agent" : name);
                i.putExtra("pkg", pkg == null ? "" : pkg);
                i.putExtra("prompt", prompt == null ? "" : prompt);
                startActivity(i);
                out.put("ok", true);
            } catch (Throwable t) {
                try { out.put("ok", false); out.put("error", Http.describe(t)); } catch (Exception ignored) {}
            }
            return out.toString();
        }

        /** 把文本发给指定包名 App（若无障碍服务已开启，同时安排自动填充、点击发送与悬浮回传）。 */
        @JavascriptInterface
        public String launchAgent(final String pkg, final String text) {
            final JSONObject out = new JSONObject();
            if (pkg == null || pkg.length() == 0) {
                try {
                    out.put("ok", false);
                    out.put("error", "打不开这个应用");
                } catch (Exception ignored) {
                }
                return out.toString();
            }
            final CountDownLatch latch = new CountDownLatch(1);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (text != null && !text.isEmpty()) {
                            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("模型行情指令", text));
                            AgentAccService.scheduleDispatch(pkg, text);
                        }
                        boolean started = false;
                        try {
                            Intent i = new Intent(Intent.ACTION_SEND);
                            i.setType("text/plain");
                            i.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
                            i.setPackage(pkg);
                            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(i);
                            started = true;
                        } catch (Throwable ignored) {
                        }
                        if (!started) {
                            Intent launch = getPackageManager().getLaunchIntentForPackage(pkg);
                            if (launch != null) {
                                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(launch);
                                started = true;
                            }
                        }
                        out.put("ok", started);
                        if (!started) out.put("error", "未安装或无法拉起该应用");
                    } catch (Throwable t) {
                        try {
                            out.put("ok", false);
                            out.put("error", "打不开这个应用");
                        } catch (Exception ignored) {
                        }
                    } finally {
                        latch.countDown();
                    }
                }
            });
            try {
                latch.await(3, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return out.toString();
        }

        @JavascriptInterface
        public boolean hasPermission(final String name) {
            if ("overlay".equals(name)) {
                return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this);
            }
            if ("accessibility".equals(name)) {
                return isAccEnabled();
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
                        startActivityForResult(i, REQ_OVERLAY);
                        return;
                    }
                    if ("accessibility".equals(safeName)) {
                        if (isAccEnabled()) {
                            js("window.__permResult && window.__permResult(\"accessibility\",true)");
                            return;
                        }
                        pendingPermissionName = "accessibility";
                        Toast.makeText(MainActivity.this, "请在无障碍列表开启「模型行情 · 本机 Agent 协作助手」", Toast.LENGTH_LONG).show();
                        startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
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
                o.put("version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
                o.put("accEnabled", isAccEnabled());
                o.put("overlayEnabled", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(MainActivity.this));
                return o.toString();
            } catch (Exception e) {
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
                        out = http.run(req);
                    } catch (Throwable t) {
                        try {
                            JSONObject e = new JSONObject();
                            e.put("status", 0);
                            e.put("error", Http.describe(t));
                            out = e.toString();
                        } catch (Exception x) {
                            out = "{\"status\":0,\"error\":\"unknown\"}";
                        }
                    }
                    js("window.__nativeDone(" + JSONObject.quote(id) + "," + JSONObject.quote(out) + ")");
                }
            });
        }

        @JavascriptInterface
        public String readFile(String name) {
            return store.read(name);
        }

        /** 读取随 App 打包的文件（只允许 web/seed 下的快照）。 */
        @JavascriptInterface
        public String readAsset(String name) {
            if (name == null || !name.startsWith("web/seed/") || name.contains("..")) return null;
            try {
                java.io.InputStream in = getAssets().open(name);
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream(1 << 20);
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                in.close();
                return bo.toString("UTF-8");
            } catch (Exception e) {
                return null;
            }
        }

        @JavascriptInterface
        public boolean writeFile(String name, String text) {
            return store.write(name, text);
        }

        @JavascriptInterface
        public boolean deleteFile(String name) {
            return store.delete(name);
        }

        @JavascriptInterface
        public boolean setSecret(String id, String value) {
            return store.setSecret(id, value);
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
                return true;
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
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    cm.setPrimaryClip(ClipData.newPlainText("模型行情", text));
                }
            });
        }

        @JavascriptInterface
        public void toast(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, text, Toast.LENGTH_SHORT).show();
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

        /** 把随应用打包的图片保存到手机相册（Pictures/模型行情）。Android 10+ 无需额外权限。 */
        @JavascriptInterface
        public boolean saveImage(String assetName, String displayName) {
            if (assetName == null || !assetName.startsWith("web/assets/") || assetName.contains("..")) return false;
            if (Build.VERSION.SDK_INT < 29) return false;
            try {
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, displayName);
                v.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
                v.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/模型行情");
                Uri uri = getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return false;
                java.io.InputStream in = getAssets().open(assetName);
                java.io.OutputStream out = getContentResolver().openOutputStream(uri);
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                out.close();
                in.close();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        /** 把网页 Canvas 生成的 PNG (base64) 保存到相册 Pictures/模型行情。 */
        @JavascriptInterface
        public boolean saveBase64Image(String base64, String displayName) {
            if (base64 == null || base64.isEmpty() || Build.VERSION.SDK_INT < 29) return false;
            try {
                int comma = base64.indexOf(',');
                String raw = comma >= 0 ? base64.substring(comma + 1) : base64;
                byte[] bytes = android.util.Base64.decode(raw, android.util.Base64.DEFAULT);
                if (bytes.length < 64 || bytes.length > 16 * 1024 * 1024) return false;
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, displayName == null || displayName.isEmpty() ? "模型对比.png" : displayName);
                v.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
                v.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/模型行情");
                Uri uri = getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return false;
                java.io.OutputStream out = getContentResolver().openOutputStream(uri);
                out.write(bytes);
                out.close();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        /** 后台下载新版本安装包到应用缓存。完成后回调 window.__apkDone(id, json)。 */
        @JavascriptInterface
        public void downloadApk(final String id, final String url) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    JSONObject out = new JSONObject();
                    java.io.File tmp = new java.io.File(getCacheDir(), "update.apk.part");
                    java.io.File dst = new java.io.File(getCacheDir(), "update.apk");
                    java.net.HttpURLConnection c = null;
                    try {
                        if (!url.startsWith("https://") && !url.startsWith("http://")) throw new IllegalArgumentException("网址不对");
                        if (tmp.exists()) tmp.delete();
                        c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                        c.setInstanceFollowRedirects(true);
                        c.setConnectTimeout(15000);
                        c.setReadTimeout(60000);
                        c.setRequestProperty("User-Agent", "ModelHub-Android");
                        int st = c.getResponseCode();
                        if (st >= 400) throw new java.io.IOException("服务器返回 " + st);
                        long total = c.getContentLength();
                        java.io.InputStream in = c.getInputStream();
                        java.io.FileOutputStream o = new java.io.FileOutputStream(tmp);
                        java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                        byte[] buf = new byte[65536];
                        long got = 0;
                        long lastPush = 0;
                        int n;
                        boolean pk = false;
                        while ((n = in.read(buf)) > 0) {
                            if (!pk) {
                                pk = n >= 2 && buf[0] == 'P' && buf[1] == 'K';
                                if (!pk) throw new java.io.IOException("下载到的不是安装包");
                            }
                            o.write(buf, 0, n);
                            md.update(buf, 0, n);
                            got += n;
                            // 最多 400ms 回一次进度，免得把 WebView 的 JS 队列灌爆
                            long tnow = System.currentTimeMillis();
                            if (tnow - lastPush > 400) {
                                lastPush = tnow;
                                js("window.__apkProgress(" + JSONObject.quote(id) + "," + got + "," + total + ")");
                            }
                            if (got > 200L * 1024 * 1024) throw new java.io.IOException("文件过大");
                        }
                        o.close();
                        in.close();
                        if (got < 4096) throw new java.io.IOException("下载文件过小");
                        if (total > 0 && got != total) throw new java.io.IOException("下载不完整");
                        js("window.__apkProgress(" + JSONObject.quote(id) + "," + got + "," + total + ")");
                        byte[] dig = md.digest();
                        StringBuilder hex = new StringBuilder(64);
                        for (byte b : dig) hex.append(String.format("%02x", b & 0xff));
                        if (dst.exists()) dst.delete();
                        if (!tmp.renameTo(dst)) throw new java.io.IOException("保存失败");
                        out.put("ok", true);
                        out.put("bytes", got);
                        out.put("sha256", hex.toString());
                    } catch (Throwable t) {
                        try { tmp.delete(); } catch (Exception ignored) { }
                        try {
                            out.put("ok", false);
                            out.put("error", Http.describe(t));
                        } catch (Exception ignored) { }
                    } finally {
                        if (c != null) c.disconnect();
                    }
                    js("window.__apkDone(" + JSONObject.quote(id) + "," + JSONObject.quote(out.toString()) + ")");
                }
            });
        }

        /** 打开系统安装界面。没给"安装未知应用"权限时先去设置页，返回 needPermission。 */
        @JavascriptInterface
        public String installApk() {
            JSONObject out = new JSONObject();
            try {
                java.io.File f = new java.io.File(getCacheDir(), "update.apk");
                if (!f.exists() || f.length() < 4096) {
                    out.put("ok", false);
                    out.put("error", "还没有下载好");
                    return out.toString();
                }
                if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                    Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                    out.put("ok", false);
                    out.put("need", "permission");
                    return out.toString();
                }
                Uri u = Uri.parse("content://" + ApkProvider.AUTHORITY + "/update.apk");
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(u, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                out.put("ok", true);
            } catch (Exception e) {
                try {
                    out.put("ok", false);
                    out.put("error", Http.describe(e));
                } catch (Exception ignored) { }
            }
            return out.toString();
        }

        @JavascriptInterface
        public void clearData() {
            store.clearAll();
        }
    }
}
