package app.modelhub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Point;
import android.widget.FrameLayout;
import android.view.View;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/** One ephemeral, offline APK document. No app bridge, account, storage or arbitrary URLs.
 * The normal content-window grant still governs every frame and input. */
final class OfflineContent extends WebViewClient {
    static final String EXTRA = "app.modelhub.extra.OFFLINE_CONTENT";
    private static final String ORIGIN = "https://ephemeral.lingda.invalid/";
    private static final String CLOSE = ORIGIN + "close";
    private static final String POLICY = "default-src 'none'; script-src 'self'; "
            + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; "
            + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; connect-src 'none'";
    private final Activity host;
    private final String entry;
    final WebView view;
    private final FrameLayout viewport;

    static boolean supports(String name) { return "duel".equals(name); }

    @SuppressLint("SetJavaScriptEnabled")
    OfflineContent(Activity activity, String name) {
        if (!supports(name)) throw new IllegalArgumentException("Unknown offline content");
        host = activity;
        entry = ORIGIN + name + ".html";
        host.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        view = new WebView(host);
        view.setBackgroundColor(Color.BLACK);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = view.getSettings();
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setDomStorageEnabled(false);
        s.setBlockNetworkLoads(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setJavaScriptEnabled(true);
        view.setWebViewClient(this);
        // Inset the child during measurement. Changing padding from a layout
        // callback clips the already measured document on some Android versions.
        // The driver's system masks and the original capture coordinates stay fixed.
        viewport = new FrameLayout(host) {
            @Override protected void onMeasure(int widthSpec, int heightSpec) {
                Point screen = new Point();
                if (getDisplay() != null) getDisplay().getRealSize(screen);
                int pad = Math.min(screen.x,screen.y) / 25;
                int x = pad + 3, y = 2*pad + 3;
                if (getPaddingLeft()!=x || getPaddingTop()!=y) setPadding(x,y,x,y);
                super.onMeasure(widthSpec, heightSpec);
            }
        };
        viewport.setBackgroundColor(Color.BLACK);
        viewport.addView(view, FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
        host.setContentView(viewport);
        bars();
        view.loadUrl(entry);
        Toast.makeText(host, AppLanguage.text("独立窗口 · 本次不读写存档", "Temporary window · saves are isolated"), Toast.LENGTH_SHORT).show();
    }

    void bars() {
        host.getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }

    private void leave() {
        PhoneContentSurface.detach(host);
        if (!host.isFinishing()) host.finish();
    }

    void back() {
        PhoneContentSurface.userTouch(host);
        view.evaluateJavascript("!!(window.offlineBack && window.offlineBack())", handled -> {
            if (!"true".equals(handled)) leave();
        });
    }

    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
        if (req.isForMainFrame() && CLOSE.equals(req.getUrl().toString())) leave();
        return true;
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
        String url = req.getUrl().toString();
        if ("GET".equals(req.getMethod()) && url.startsWith(ORIGIN)) {
            String path = url.substring(ORIGIN.length()), mime = null;
            if (req.isForMainFrame() && entry.equals(url)) {
                path = "assets/local/" + path;
                mime = "text/html";
            } else if (!req.isForMainFrame()) {
                if (path.matches("js/(?:duel(?:-[a-z]+)?|game-(?:skill|sound)|offline-content)\\.js|assets/duel/cues\\.js"))
                    mime = "application/javascript";
                else if (path.matches("css/(?:app|tokens|duel(?:-[a-z]+)?)\\.css")) mime = "text/css";
                else if (path.matches("assets/(?:duel|fish/roles)/[a-zA-Z0-9_-]+\\.(?:jpg|png|webp|svg)"))
                    mime = path.endsWith(".jpg") ? "image/jpeg" : path.endsWith(".svg") ? "image/svg+xml"
                            : path.endsWith(".png") ? "image/png" : "image/webp";
            }
            if (mime != null) {
                Map<String, String> headers = new HashMap<>();
                headers.put("Content-Security-Policy", POLICY);
                headers.put("Cache-Control", "no-store");
                headers.put("X-Content-Type-Options", "nosniff");
                try {
                    return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, host.getAssets().open("web/" + path));
                } catch (IOException missing) { /* deny */ }
            }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null,
                new ByteArrayInputStream(new byte[0]));
    }

    @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
        PhoneContentSurface.detach(host);
        if (!entry.equals(url)) leave();
    }

    @Override public void onPageFinished(WebView v, String url) {
        if (v != view || !entry.equals(url) || host.isFinishing()) return;
        v.evaluateJavascript("typeof window.offlineBack === 'function'", loaded -> {
            if (host.isFinishing() || host.isDestroyed()) return;
            if ("true".equals(loaded) && entry.equals(v.getUrl())) PhoneContentSurface.attach(host, viewport);
            else leave();
        });
    }

    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
        leave();
        return true;
    }
}
