package app.modelhub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.os.Build;
import android.view.DisplayCutout;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/** Local player within the non-exported game activity. No network, shared bridge or file access. */
final class NeonTidePlayer {
    static final String EXTRA = "app.modelhub.extra.NEON_TIDE";
    static final String ORIGIN = "https://neon-tide.lingda.invalid";
    private static final String URL = ORIGIN + "/index.html";
    private static final String ASSET = "web/assets/neon-tide/index.html";
    private final Activity host;
    private final FrameLayout stage;
    private final NeonPhoto photos;
    private WebView web;
    private volatile boolean full = true;
    private volatile boolean active;
    private boolean closing, backPending;

    @SuppressLint("SetJavaScriptEnabled")
    NeonTidePlayer(Activity activity) {
        host = activity;
        photos = new NeonPhoto(activity);
        stage = new FrameLayout(activity);
        stage.setBackgroundColor(Color.rgb(6,13,29));
        Window window = activity.getWindow();
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams params = window.getAttributes();
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(params);
        }
        activity.setContentView(stage);
        stage.setOnApplyWindowInsetsListener((v, insets) -> {
            int left=0, top=0, right=0, bottom=0;
            if (!full) {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
            }
            if (Build.VERSION.SDK_INT >= 28) {
                DisplayCutout cutout = insets.getDisplayCutout();
                if (cutout != null) {
                    left = Math.max(left,cutout.getSafeInsetLeft());
                    top = Math.max(top,cutout.getSafeInsetTop());
                    right = Math.max(right,cutout.getSafeInsetRight());
                    bottom = Math.max(bottom,cutout.getSafeInsetBottom());
                }
            }
            if (Build.VERSION.SDK_INT >= 29) {
                bottom = Math.max(bottom, Math.min(insets.getMandatorySystemGestureInsets().bottom,
                        Math.round(20 * v.getResources().getDisplayMetrics().density)));
            }
            v.setPadding(left,top,right,bottom);
            return insets;
        });
        applyBars();
        web = new WebView(host);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportZoom(false);
        settings.setGeolocationEnabled(false);
        settings.setTextZoom(100);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new LocalPage());
        web.addJavascriptInterface(new Controls(), "TideHost");
        stage.addView(web, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        web.loadUrl(URL);
    }

    private void applyBars() {
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        if (full) flags |= View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        host.getWindow().getDecorView().setSystemUiVisibility(flags);
        stage.requestApplyInsets();
    }

    private final class Controls {
        @JavascriptInterface public boolean toggleFull() {
            if (active) {
                full = !full;
                host.runOnUiThread(() -> { if (active) applyBars(); });
            }
            return full;
        }
        @JavascriptInterface public void savePhoto(String url) {
            if (active) photos.save(url);
        }
    }

    private final class LocalPage extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return !URL.equals(r.getUrl().toString());
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
            if (req.isForMainFrame() && "GET".equals(req.getMethod()) && URL.equals(req.getUrl().toString())) {
                try {
                    Map<String,String> headers = new HashMap<>();
                    headers.put("Cache-Control","no-store");
                    headers.put("Content-Security-Policy","default-src 'none'; script-src 'unsafe-inline'; "
                            + "style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; "
                            + "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
                    return new WebResourceResponse("text/html","UTF-8",200,"OK",headers,
                            host.getAssets().open(ASSET, AssetManager.ACCESS_STREAMING));
                } catch (IOException e) { host.runOnUiThread(() -> fail(AppLanguage.text("未找到潮汐航线资源，请检查安装包", "Neon Tide assets missing. Check the installation."))); }
            }
            return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,
                    new ByteArrayInputStream(new byte[0]));
        }

        @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
            PhoneContentSurface.detach(host);
        }
        @Override public void onPageCommitVisible(WebView v, String url) {
            if (v == web && URL.equals(url)) PhoneContentSurface.attach(host, v);
        }
        @Override public void onPageFinished(WebView v, String url) {
            if (v == web && URL.equals(url)) signal(active ? "wake" : "pause");
        }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            if (v == web) {
                release();
                fail(AppLanguage.text("游戏渲染已中断，请重新进入", "Rendering stopped. Reopen the game."));
            }
            return true;
        }
    }

    private void fail(String reason) {
        if (host.isFinishing()) return;
        Toast.makeText(host,reason,Toast.LENGTH_SHORT).show();
        host.finish();
    }
    private void signal(String name) {
        if (web != null) web.evaluateJavascript("window.NeonTide&&NeonTide."+name+"()",null);
    }
    void resume() {
        if (closing || web == null) return;
        active=true;
        applyBars();
        web.onResume();
        signal("wake");
    }
    void pause() {
        active=false;
        if (web == null) return;
        if (!closing) signal("pause");
        web.onPause();
    }
    void back() {
        if (closing || backPending) return;
        if (web == null) { host.finish(); return; }
        backPending=true;
        web.evaluateJavascript("window.NeonTide&&NeonTide.back()", handled -> {
            backPending=false;
            if (web==null || !active || "true".equals(handled)) return;
            closing=true;
            web.evaluateJavascript("window.NeonTide&&NeonTide.close()", unused -> host.finish());
            stage.postDelayed(() -> { if (!host.isFinishing()) host.finish(); },500);
        });
    }
    boolean onResult(int request, int result, Intent data) {
        return photos.onResult(request,result,data);
    }
    void release() {
        PhoneContentSurface.detach(host);
        active=false;
        photos.close();
        if (web==null) return;
        web.removeJavascriptInterface("TideHost");
        stage.removeView(web);
        web.destroy();
        web=null;
    }
}
