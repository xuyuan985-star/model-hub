package app.modelhub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/** Full official DSH Web UI container, isolated to one loopback origin and never owning the engine. */
@SuppressWarnings("deprecation")
public class DshWebActivity extends Activity {
    private static final String EXTRA_ORIGIN = "origin";
    private static final String EXTRA_URL = "url";
    private static final String EXTRA_COOKIES = "cookies";
    private static final String ORIGIN_PATTERN = "^http://127\\.0\\.0\\.1:([0-9]{1,5})$";
    private static final int MAX_HTML_BYTES = 4 * 1024 * 1024;

    // Polyfills for Android System WebView 91 (randomUUID / Object.hasOwn / structuredClone / Array.at / Promise.withResolvers ...).
    private static final String POLYFILL_JS = (
            "(function(){\n"
            + "if(typeof window!=='object')return;\n"
            + "if(typeof Object.hasOwn!=='function'){Object.hasOwn=function(o,k){return Object.prototype.hasOwnProperty.call(Object(o),k);};}\n"
            + "if(typeof Array.prototype.at!=='function'){Object.defineProperty(Array.prototype,'at',{configurable:true,writable:true,value:function(n){var l=this.length>>>0;var i=Number(n);i=i!==i?0:(i===Infinity?l:(i===-Infinity?-1:Math.trunc(i)));if(i<0)i+=l;return i>=0&&i<l?this[i]:undefined;}});}\n"
            + "if(typeof String.prototype.at!=='function'){Object.defineProperty(String.prototype,'at',{configurable:true,writable:true,value:function(n){var l=this.length>>>0;var i=Number(n);i=i!==i?0:Math.trunc(i);if(i<0)i+=l;return i>=0&&i<l?this.charAt(i):undefined;}});}\n"
            + "if(typeof Array.prototype.findLast!=='function'){Object.defineProperty(Array.prototype,'findLast',{configurable:true,writable:true,value:function(f,t){for(var i=this.length-1;i>=0;i--){if(i in this&&f.call(t,this[i],i,this))return this[i];}return undefined;}});}\n"
            + "if(typeof Array.prototype.findLastIndex!=='function'){Object.defineProperty(Array.prototype,'findLastIndex',{configurable:true,writable:true,value:function(f,t){for(var i=this.length-1;i>=0;i--){if(i in this&&f.call(t,this[i],i,this))return i;}return -1;}});}\n"
            + "if(typeof Array.prototype.toReversed!=='function'){Object.defineProperty(Array.prototype,'toReversed',{configurable:true,writable:true,value:function(){return Array.prototype.slice.call(this).reverse();}});}\n"
            + "if(typeof Array.prototype.toSorted!=='function'){Object.defineProperty(Array.prototype,'toSorted',{configurable:true,writable:true,value:function(c){return Array.prototype.slice.call(this).sort(c);}});}\n"
            + "if(typeof Promise!=='undefined'&&typeof Promise.withResolvers!=='function'){Promise.withResolvers=function(){var res,rej;var p=new Promise(function(a,b){res=a;rej=b;});return {promise:p,resolve:res,reject:rej};};}\n"
            + "try{if(typeof crypto!=='undefined'&&typeof crypto.randomUUID!=='function'){Object.defineProperty(crypto,'randomUUID',{configurable:true,value:function(){var b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;var h=[],i;for(i=0;i<16;i++)h.push((b[i]<16?'0':'')+b[i].toString(16));return h.slice(0,4).join('')+'-'+h.slice(4,6).join('')+'-'+h.slice(6,8).join('')+'-'+h.slice(8,10).join('')+'-'+h.slice(10,16).join('');}});}}catch(e0){}\n"
            + "if(typeof window.structuredClone!=='function'){window.structuredClone=function(value){var seen=new WeakMap();function c(v){if(v===null||typeof v!=='object')return v;var ex=seen.get(v);if(ex!==undefined)return ex;var i,len,out;if(Object.prototype.toString.call(v)==='[object Date]')return new Date(v.getTime());if(Object.prototype.toString.call(v)==='[object RegExp]')return new RegExp(v.source,v.flags);if(v instanceof ArrayBuffer){var ab=v.slice(0);seen.set(v,ab);return ab;}if(typeof ArrayBuffer!=='undefined'&&ArrayBuffer.isView(v)){var C=v.constructor;return new C(v);}if(v instanceof Map){out=new Map();seen.set(v,out);v.forEach(function(val,k){out.set(c(k),c(val));});return out;}if(v instanceof Set){out=new Set();seen.set(v,out);v.forEach(function(val){out.add(c(val));});return out;}if(Object.prototype.toString.call(v)==='[object Array]'){out=[];seen.set(v,out);for(i=0,len=v.length;i<len;i++)if(i in v)out[i]=c(v[i]);return out;}out={};seen.set(v,out);var ks=Object.keys(v);for(i=0,len=ks.length;i<len;i++)out[ks[i]]=c(v[ks[i]]);return out;}return c(value);};}\n"
            + "})();\n");

    private WebView web;
    private View errorPanel;
    private TextView errorText;
    private String initialUrl;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AtomicBoolean loadStarted = new AtomicBoolean(false);
    private volatile boolean mainFrameError = false;

    public static void start(Context ctx, String origin, List<String> cookies) {
        start(ctx, origin, origin + "/", cookies);
    }

    public static void start(Context ctx, String origin, String url, List<String> cookies) {
        if (ctx == null || !isValidOrigin(origin)) throw new IllegalArgumentException("DSH origin 不合法");
        Intent intent = new Intent(ctx, DshWebActivity.class);
        intent.putExtra(EXTRA_ORIGIN, origin);
        intent.putExtra(EXTRA_URL, isInternalUrl(origin, url) ? url : origin + "/");
        ArrayList<String> safeCookies = new ArrayList<>();
        if (cookies != null) {
            for (String c : cookies) if (c != null) safeCookies.add(c);
        }
        intent.putStringArrayListExtra(EXTRA_COOKIES, safeCookies);
        if (!(ctx instanceof Activity)) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private static boolean isValidOrigin(String origin) {
        if (origin == null || !origin.matches(ORIGIN_PATTERN)) return false;
        int colon = origin.lastIndexOf(":");
        try {
            int port = Integer.parseInt(origin.substring(colon + 1));
            return port >= 1 && port <= 65535;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isInternalUrl(String origin, String url) {
        if (!isValidOrigin(origin) || url == null) return false;
        try {
            URI u = new URI(url);
            URI base = new URI(origin);
            return "http".equals(u.getScheme()) && "127.0.0.1".equals(u.getHost())
                    && u.getPort() == base.getPort();
        } catch (Exception e) {
            return false;
        }
    }

    private void showLoadError(final String message) {
        mainHandler.post(new Runnable() {
            @Override public void run() {
                if (errorText != null && errorPanel != null) {
                    errorText.setText(message);
                    errorPanel.setVisibility(View.VISIBLE);
                }
            }
        });
    }

    private void hideLoadError() {
        mainHandler.post(new Runnable() {
            @Override public void run() {
                if (errorPanel != null) errorPanel.setVisibility(View.GONE);
            }
        });
    }

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent intent = getIntent();
        final String origin = intent != null ? intent.getStringExtra(EXTRA_ORIGIN) : null;
        if (!isValidOrigin(origin)) {
            finish();
            return;
        }
        String rawUrl = intent != null ? intent.getStringExtra(EXTRA_URL) : null;
        initialUrl = rawUrl != null && isInternalUrl(origin, rawUrl) ? rawUrl : origin + "/";
        final int colon = origin.lastIndexOf(":");
        final int expectedPort = Integer.parseInt(origin.substring(colon + 1));
        final String expectedOrigin = origin;

        ArrayList<String> cookies = intent.getStringArrayListExtra(EXTRA_COOKIES);
        final List<String> cookieList = cookies != null ? cookies : Collections.<String>emptyList();

        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES || (intent != null && intent.getBooleanExtra("dark", false));
        final int bgColor = night ? Color.rgb(0x13, 0x16, 0x1D) : Color.rgb(0xF4, 0xF5, 0xF7);
        int barColor = night ? Color.rgb(0x1B, 0x20, 0x2A) : Color.WHITE;
        int textColor = night ? Color.rgb(0xEC, 0xEF, 0xF4) : Color.rgb(0x19, 0x1F, 0x2B);
        float density = getResources().getDisplayMetrics().density;
        int barHeight = (int) (48 * density + 0.5f);
        int pad = (int) (14 * density + 0.5f);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(bgColor);

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(barColor);

        TextView back = new TextView(this);
        back.setText(AppLanguage.text("‹ 返回", "‹ Back"));
        back.setTextSize(15);
        back.setTextColor(textColor);
        back.setGravity(Gravity.CENTER);
        back.setPadding(pad, 0, pad, 0);
        back.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { finish(); }
        });
        topBar.addView(back, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView title = new TextView(this);
        title.setText(AppLanguage.text("DSH 控制台", "DSH console"));
        title.setTextSize(16);
        title.setTextColor(textColor);
        title.setGravity(Gravity.CENTER_VERTICAL);
        title.setPadding((int) (4 * density), 0, 0, 0);
        topBar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));

        TextView reload = new TextView(this);
        reload.setText(AppLanguage.text("刷新", "Refresh"));
        reload.setTextSize(14);
        reload.setTextColor(textColor);
        reload.setGravity(Gravity.CENTER);
        reload.setPadding(pad, 0, pad, 0);
        reload.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { reloadInitial(); }
        });
        topBar.addView(reload, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        web.setWebViewClient(new WebViewClient() {
            private boolean isInternal(Uri u) {
                return u != null && "http".equals(u.getScheme())
                        && "127.0.0.1".equals(u.getHost()) && u.getPort() == expectedPort;
            }

            private boolean handle(Uri u) {
                if (isInternal(u)) return false;
                String scheme = u != null ? u.getScheme() : null;
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, u));
                    } catch (ActivityNotFoundException ignored) {
                    } catch (Exception ignored) {
                    }
                }
                return true;
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                try { return handle(Uri.parse(url)); } catch (Exception e) { return true; }
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                try { return handle(request != null ? request.getUrl() : null); } catch (Exception e) { return true; }
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request == null || !request.isForMainFrame()) return null;
                String method = request.getMethod();
                if (method != null && !"GET".equalsIgnoreCase(method)) return null;
                Uri u = request.getUrl();
                if (!isInternal(u)) return null;
                String path = u.getPath() != null ? u.getPath() : "/";
                String last = path.substring(path.lastIndexOf('/') + 1);
                if (path.length() > 1 && last.contains(".")) return null;
                HttpURLConnection c = null;
                try {
                    URL target = new URL(u.toString());
                    c = (HttpURLConnection) target.openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(15000);
                    c.setRequestProperty("Accept-Encoding", "identity");
                    String cookieHeader = CookieManager.getInstance().getCookie(u.toString());
                    if (cookieHeader != null && !cookieHeader.isEmpty()) {
                        c.setRequestProperty("Cookie", cookieHeader);
                    }
                    int code = c.getResponseCode();
                    String ct = c.getContentType();
                    if (code != 200 || ct == null || ct.toLowerCase(Locale.ROOT).indexOf("text/html") < 0) {
                        c.disconnect();
                        return null;
                    }
                    InputStream in = c.getInputStream();
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    int total = 0;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_HTML_BYTES) {
                            c.disconnect();
                            return null;
                        }
                        bos.write(buf, 0, n);
                    }
                    in.close();
                    String html = new String(bos.toByteArray(), StandardCharsets.UTF_8);
                    String tag = "<script>" + POLYFILL_JS + "</script>";
                    html = html.replaceAll("(?is)<meta[^>]+http-equiv\\s*=\\s*[\"\u0027]?content-security-policy[^>]*>", "");
                    String lower = html.toLowerCase(Locale.ROOT);
                    int headIdx = lower.indexOf("<head");
                    int insertAt;
                    if (headIdx >= 0) { int gt = html.indexOf('>', headIdx); insertAt = gt >= 0 ? gt + 1 : headIdx + 5; }
                    else {
                        int scriptIdx = lower.indexOf("<script");
                        insertAt = scriptIdx >= 0 ? scriptIdx : 0;
                    }
                    html = html.substring(0, insertAt) + tag + html.substring(insertAt);
                    Map<String, String> headers = new HashMap<>();
                    for (Map.Entry<String, List<String>> en : c.getHeaderFields().entrySet()) {
                        String k = en.getKey();
                        if (k == null || en.getValue() == null || en.getValue().isEmpty()) continue;
                        String lk = k.toLowerCase(Locale.ROOT);
                        if ("content-length".equals(lk) || "content-encoding".equals(lk)
                                || "transfer-encoding".equals(lk) || "connection".equals(lk)
                                || "content-security-policy".equals(lk) || "content-type".equals(lk)) continue;
                        headers.put(k, en.getValue().get(0));
                    }
                    headers.put("Cache-Control", "no-store");
                    c.disconnect();
                    return new WebResourceResponse("text/html", "utf-8", 200, "OK", headers,
                            new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
                } catch (Exception e) {
                    if (c != null) try { c.disconnect(); } catch (Throwable ignored) {}
                    return null;
                }
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                mainFrameError = false;
                hideLoadError();
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (!mainFrameError) hideLoadError();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    mainFrameError = true;
                    CharSequence d = error != null ? error.getDescription() : null;
                    showLoadError("页面加载失败：" + (d != null ? d.toString() : "网络异常")
                            + "\n本机 DSH 引擎可能尚未就绪，请稍后点「重试」或顶部「刷新」。");
                }
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request != null && request.isForMainFrame() && errorResponse != null
                        && errorResponse.getStatusCode() >= 400) {
                    mainFrameError = true;
                    int code = errorResponse.getStatusCode();
                    showLoadError("加载被拒绝 (HTTP " + code + ")：" + (code == 401
                            ? "认证凭据未生效，请点「重试」重新配对打开。"
                            : "本机 DSH 服务返回错误，请稍后重试。"));
                }
            }

            @Override public void onReceivedSslError(WebView view, android.webkit.SslErrorHandler handler, android.net.http.SslError error) {
                if (handler != null) handler.cancel();
            }
        });

        FrameLayout webWrap = new FrameLayout(this);
        webWrap.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout errBox = new LinearLayout(this);
        errBox.setOrientation(LinearLayout.VERTICAL);
        errBox.setGravity(Gravity.CENTER);
        errBox.setPadding((int) (28 * density), (int) (28 * density), (int) (28 * density), (int) (28 * density));
        errBox.setBackgroundColor(night ? Color.argb(235, 0x1B, 0x20, 0x2A) : Color.argb(240, 0xFF, 0xFF, 0xFF));

        errorText = new TextView(this);
        errorText.setTextSize(15);
        errorText.setTextColor(textColor);
        errorText.setGravity(Gravity.CENTER);
        errBox.addView(errorText, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        Button retry = new Button(this);
        retry.setText(AppLanguage.text("重试", "Retry"));
        retry.setTextSize(15);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { reloadInitial(); }
        });
        LinearLayout.LayoutParams retryLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        retryLp.topMargin = (int) (18 * density);
        errBox.addView(retry, retryLp);

        errorPanel = errBox;
        errorPanel.setVisibility(View.GONE);
        webWrap.addView(errorPanel, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        root.addView(topBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, barHeight));
        root.addView(webWrap, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        try {
            URI u = new URI(expectedOrigin);
            if (!"127.0.0.1".equals(u.getHost()) || u.getPort() != expectedPort) {
                finish();
                return;
            }
        } catch (Exception e) {
            finish();
            return;
        }

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, false);
        final AtomicInteger pending = new AtomicInteger(cookieList.size());
        if (cookieList.isEmpty()) {
            startInitialLoad();
        } else {
            for (String c : cookieList) {
                if (c == null || c.isEmpty()) {
                    if (pending.decrementAndGet() == 0) startInitialLoad();
                    continue;
                }
                try {
                    cm.setCookie(origin, c, new ValueCallback<Boolean>() {
                        @Override public void onReceiveValue(Boolean value) {
                            if (pending.decrementAndGet() == 0) startInitialLoad();
                        }
                    });
                } catch (Throwable t) {
                    if (pending.decrementAndGet() == 0) startInitialLoad();
                }
            }
            mainHandler.postDelayed(new Runnable() {
                @Override public void run() { startInitialLoad(); }
            }, 2500L);
        }
    }

    private void startInitialLoad() {
        if (loadStarted.compareAndSet(false, true) && web != null && initialUrl != null) {
            web.loadUrl(initialUrl);
        }
    }

    private void reloadInitial() {
        hideLoadError();
        if (web != null && initialUrl != null) web.loadUrl(initialUrl);
    }

    @Override public void onBackPressed() {
        if (errorPanel != null && errorPanel.getVisibility() == View.VISIBLE) {
            hideLoadError();
            if (web != null && web.canGoBack()) {
                web.goBack();
                return;
            }
        }
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        // Only release this WebView. Never stop the DSH engine or kill its process here.
        WebView w = web;
        web = null;
        if (w != null) {
            try { w.stopLoading(); } catch (Throwable ignored) {}
            try {
                ViewParent parent = w.getParent();
                if (parent instanceof ViewGroup) ((ViewGroup) parent).removeView(w);
            } catch (Throwable ignored) {}
            try { w.setWebChromeClient(null); } catch (Throwable ignored) {}
            try { w.setWebViewClient(new WebViewClient()); } catch (Throwable ignored) {}
            try { w.destroy(); } catch (Throwable ignored) {}
        }
        super.onDestroy();
    }
}
