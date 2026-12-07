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
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * 专属 Agent 页内嵌网页容器：
 * 保留目标端登录态（CookieManager 持久化），支持直接在模型行情窗口内给豆包 / DeepSeek / Kimi / 通义千问发消息；
 * 若手机同时安装了原生客户端，顶栏提供「原生 App」一键拉起补充。
 */
public class AgentWebActivity extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> fileCb = null;
    private String initialPrompt = "";
    private String agentPkg = "";
    private String agentName = "本机 Agent";
    private boolean promptInjected = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent intent = getIntent();
        String url = intent.getStringExtra("url");
        if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) {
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

        // 顶部轻量导航栏：返回模型行情 + Agent 名称 + 切原生 App 按钮
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        float d = getResources().getDisplayMetrics().density;
        int p12 = (int) (12 * d);
        top.setPadding(p12, (int) (8 * d), p12, (int) (8 * d));
        top.setBackgroundColor(dark ? Color.parseColor("#1B202A") : Color.parseColor("#FFFFFF"));

        TextView back = new TextView(this);
        back.setText("‹ 返回");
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
            openNative.setText("开原 App");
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
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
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
                String sc = u.getScheme();
                if ("http".equals(sc) || "https".equals(sc)) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String loadedUrl) {
                super.onPageFinished(view, loadedUrl);
                if (!promptInjected && initialPrompt != null && !initialPrompt.isEmpty()) {
                    promptInjected = true;
                    String safe = org.json.JSONObject.quote(initialPrompt);
                    String js = "(function(){var p=" + safe + ";"
                            + "function tryFill(){var el=document.querySelector('textarea,[contenteditable=\"true\"]');"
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

    private void launchNativeApp() {
        try {
            if (initialPrompt != null && !initialPrompt.isEmpty()) {
                AgentAccService.scheduleDispatch(agentPkg, initialPrompt);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, initialPrompt);
                send.setPackage(agentPkg);
                send.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    startActivity(send);
                    return;
                } catch (Exception ignored) {
                }
            }
            Intent launch = getPackageManager().getLaunchIntentForPackage(agentPkg);
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(launch);
            } else {
                Toast.makeText(this, "未检测到该原生应用", Toast.LENGTH_SHORT).show();
            }
        } catch (Exception e) {
            Toast.makeText(this, "拉起应用失败", Toast.LENGTH_SHORT).show();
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
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
