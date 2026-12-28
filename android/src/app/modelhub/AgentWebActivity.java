package app.modelhub;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import app.modelhub.phone.core.PhonePolicies;

/**
 * 专属 Agent 页内嵌网页容器：
 * 保留目标端登录态（CookieManager 持久化），支持直接在灵搭窗口内给豆包 / DeepSeek / Kimi / 通义千问发消息；
 * 若手机同时安装了原生客户端，顶栏提供「原生 App」一键拉起补充。
 */
public class AgentWebActivity extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> fileCb = null;
    private String initialPrompt = "";
    private String agentPkg = "";
    private String agentName = "本机 Agent";
    private boolean promptInjected = false;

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


    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent intent = getIntent();
        String url = intent.getStringExtra("url");
        // R3-N24：站内 Agent 页只收 https（Manifest 已 usesCleartextTraffic="false"）。
        if (url == null || !url.startsWith("https://")) {
            finish();
            return;
        }
        String nm = intent.getStringExtra("name");
        if (nm != null && !nm.isEmpty()) agentName = nm;
        String pkg = intent.getStringExtra("pkg");
        if (pkg != null) agentPkg = pkg;
        String pr = intent.getStringExtra("prompt");
        if (pr != null) initialPrompt = pr;

        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        applyBars(dark);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(dark ? Color.parseColor("#13161D") : Color.parseColor("#F4F5F7"));

        // 顶部轻量导航栏：返回灵搭 + Agent 名称 + 切原生 App 按钮
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        float d = getResources().getDisplayMetrics().density;
        int p12 = (int) (12 * d);
        top.setPadding(p12, (int) (8 * d), p12, (int) (8 * d));
        top.setBackgroundColor(dark ? Color.parseColor("#1B202A") : Color.parseColor("#FFFFFF"));

        TextView back = new TextView(this);
        back.setText(AppLanguage.text("‹ 返回", "‹ Back"));
        back.setTextColor(dark ? Color.parseColor("#ECEFF4") : Color.parseColor("#191F2B"));
        back.setTextSize(15f);
        back.setPadding((int) (6 * d), (int) (8 * d), (int) (12 * d), (int) (8 * d));
        back.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });

        TextView title = new TextView(this);
        title.setText(agentName + " · 站内直连");
        title.setTextColor(dark ? Color.parseColor("#ECEFF4") : Color.parseColor("#191F2B"));
        title.setTextSize(15f);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        top.addView(back);
        top.addView(title, tlp);

        if (!agentPkg.isEmpty()) {
            TextView openNative = new TextView(this);
            openNative.setText(AppLanguage.text("开原 App", "Open app"));
            openNative.setTextColor(Color.parseColor("#C5282F"));
            openNative.setTextSize(13f);
            openNative.setPadding((int) (10 * d), (int) (8 * d), (int) (6 * d), (int) (8 * d));
            openNative.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    launchNativeApp();
                }
            });
            top.addView(openNative);
        }

        web = new WebView(this);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        // R3-N13：站内 Agent 页一律不允许混合内容（http 资源混进 https 页面）。
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString("Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36");

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView wv, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.setType("*/*");
                i.addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    startActivityForResult(i, 2001);
                } catch (Exception e) {
                    warn("AgentWebActivity onShowFileChooser: " + e);
                    fileCb = null;
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String sc = u == null ? null : u.getScheme();
                if ("https".equals(sc)) return false;
                // R3-N13 / P3-17 / R3-N24：非 https 的 scheme 一律不自动拉起。
                // 以前是 startActivity(ACTION_VIEW)，网页里一个 intent:// 或自定义 scheme 就能
                // 让第三方 App 替我们做事。现在只提示、不跳转；明文 http 连加载都不加载。
                String why = "http".equals(sc) ? "明文 http 已停用" : ("已拦截外部跳转：" + (sc == null ? "未知" : sc));
                try {
                    Toast.makeText(AgentWebActivity.this, why, Toast.LENGTH_SHORT).show();
                } catch (Throwable ignored) {
                    warn("AgentWebActivity shouldOverrideUrlLoading: " + ignored);
                }
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, android.net.http.SslError error) {
                // R3-N13：证书错误一律中止，不给「继续」入口（默认行为是弹窗让用户选）。
                try {
                    handler.cancel();
                } catch (Throwable ignored) {
                    warn("AgentWebActivity onReceivedSslError: " + ignored);
                }
            }

            @Override
            public void onPageFinished(WebView view, String loadedUrl) {
                super.onPageFinished(view, loadedUrl);
                if (!promptInjected && initialPrompt != null && !initialPrompt.isEmpty()) {
                    promptInjected = true;
                    String safe = org.json.JSONObject.quote(initialPrompt);
                    // P3-16：以前盲填第一个 textarea / contenteditable，容易填到搜索框。
                    // 现在优先挑 placeholder / aria-label 里带「发送 / 提问 / 输入 / 消息」的输入框，
                    // 挑不到再退回「页面里最后一个输入框」（聊天输入框通常在底部），最后才用第一个。
                    String js = "(function(){var p=" + safe + ";"
                            + "function hint(el){var t=((el.getAttribute('placeholder')||'')+' '+(el.getAttribute('aria-label')||'')+' '+(el.getAttribute('title')||'')).toLowerCase();return t;}"
                            + "function pick(){var all=document.querySelectorAll('textarea,[contenteditable=\"true\"]');if(!all||!all.length)return null;"
                            + "var i,el,best=null;for(i=0;i<all.length;i++){el=all[i];var t=hint(el);"
                            + "if(t.indexOf('发送')>=0||t.indexOf('提问')>=0||t.indexOf('输入')>=0||t.indexOf('消息')>=0||t.indexOf('send')>=0||t.indexOf('ask')>=0||t.indexOf('message')>=0){best=el;break;}}"
                            + "if(best)return best;return all[all.length-1];}"
                            + "function tryFill(){var el=pick();"
                            + "if(!el)return false;"
                            + "if(el.tagName==='TEXTAREA'){el.focus();el.value=p;el.dispatchEvent(new Event('input',{bubbles:true}));}"
                            + "else{el.focus();el.textContent=p;el.dispatchEvent(new Event('input',{bubbles:true}));}"
                            + "return true;}"
                            + "if(!tryFill())setTimeout(tryFill,900);setTimeout(tryFill,1800);})();";
                    view.evaluateJavascript(js, null);
                }
            }
        });

        root.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);
        web.loadUrl(url);
    }

    /**
     * R3-N17：把文本交给某个本机 App 之前，这个包名必须过一遍闸。
     * 非法包名 / 灵搭自己 / 系统设置与安装器 / 支付银行券商 / 根本没装 —— 一律不放行。
     * （与 MainActivity.agentPackageProblem 同口径；AgentWebActivity 是独立 Activity，各留一份。）
     */
    private String agentPackageProblem(String pkg) {
        if (pkg == null || pkg.isEmpty()) return "没有指定要发给哪个应用";
        if (!pkg.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+")) return "应用包名不合法";
        if (pkg.equals(getPackageName())) return "不能把内容发给灵搭自己";
        if (PhonePolicies.isSystemPackage(pkg)) return "系统设置 / 权限 / 安装器类应用不碰";
        if (PhonePolicies.deniedNow(pkg)) return "支付 / 银行 / 券商类应用默认不碰";
        try {
            if (getPackageManager().getApplicationInfo(pkg, 0) == null) return "这台手机没装这个应用";
        } catch (Throwable t) {
            warn("AgentWebActivity agentPackageProblem: " + t);
            return "这台手机没装这个应用";
        }
        return null;
    }

    private void launchNativeApp() {
        // R3-N17：包名先过闸。openAgentWeb 的 pkg 是网页层传进来的，不设闸就能把文本送进支付宝的分享入口。
        String problem = agentPackageProblem(agentPkg);
        if (problem != null) {
            Toast.makeText(this, problem, Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            if (initialPrompt != null && !initialPrompt.isEmpty()) {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, initialPrompt);
                send.setPackage(agentPkg);
                send.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    startActivity(send);
                    return;
                } catch (Exception ignored) {
                    warn("AgentWebActivity launchNativeApp: " + ignored);
                }
            }
            Intent launch = getPackageManager().getLaunchIntentForPackage(agentPkg);
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(launch);
            } else {
                Toast.makeText(this, AppLanguage.text("未检测到该原生应用", "App not installed"), Toast.LENGTH_SHORT).show();
            }
        } catch (Exception e) {
            warn("AgentWebActivity launchNativeApp: " + e);
            Toast.makeText(this, AppLanguage.text("拉起应用失败", "Unable to open app"), Toast.LENGTH_SHORT).show();
        }
    }

    private void applyBars(boolean dark) {
        Window w = getWindow();
        int bg = dark ? Color.parseColor("#1B202A") : Color.parseColor("#FFFFFF");
        w.setStatusBarColor(bg);
        w.setNavigationBarColor(bg);
        int f = w.getDecorView().getSystemUiVisibility();
        f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        if (Build.VERSION.SDK_INT >= 26) {
            f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        w.getDecorView().setSystemUiVisibility(f);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != 2001) return;
        ValueCallback<Uri[]> cb = fileCb;
        fileCb = null;
        if (cb == null) return;
        Uri[] res = (resultCode == RESULT_OK && data != null && data.getData() != null) ? new Uri[] { data.getData() } : null;
        cb.onReceiveValue(res);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        // P3-18：先停加载、清到 about:blank 再 destroy，避免残留页面在销毁后继续跑 JS / 回调。
        if (web != null) {
            try {
                web.stopLoading();
                web.loadUrl("about:blank");
                web.setWebChromeClient(null);
                web.setWebViewClient(new WebViewClient());
                web.destroy();
            } catch (Throwable ignored) {
                warn("AgentWebActivity onDestroy: " + ignored);
            }
            web = null;
        }
        super.onDestroy();
    }
}
