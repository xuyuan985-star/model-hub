package app.modelhub;

import android.app.Activity;
import android.content.ContextWrapper;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.File;
import java.io.InputStream;

/**
 * Test-only host. Two processes, two WebView profiles and two private Store roots.
 * No production components, account provider, trial.bin, analytics or general HTTP.
 */
public class SaveLabActivity extends Activity {
    public static final class Receiver extends SaveLabActivity {}
    private static boolean initialized;
    private WebView web;
    private LinearLayout profileBar;
    private Store files;
    private CardSaveNative cards;
    private boolean receiving;
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (!CardSaveNative.LAB_ID.equals(getPackageName()) && !CardSaveNative.POINTS_ID.equals(getPackageName())) { finish(); return; }
        receiving = this instanceof Receiver;
        String profile = receiving ? "slot-b" : "slot-a";
        if (!initialized) {
            WebView.setDataDirectorySuffix(profile);
            initialized = true;
        }
        files = new Store(new ContextWrapper(this) {
            @Override public File getFilesDir() { return new File(super.getFilesDir(), profile); }
        });
        // Each lab profile receives its own synthetic save exactly once.
        if (files.read("game.json") == null && files.read("lab-initialized") == null) {
            try (InputStream sample = getAssets().open("card-save/" + profile + ".json")) {
                if (!files.write("game.json", Store.readUtf8(sample, 64 * 1024))) throw new java.io.IOException();
                files.write("lab-initialized", "1");
            } catch (Exception invalid) { finish(); return; }
        }
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        LinearLayout bar = profileBar = new LinearLayout(this);
        int bg = Color.rgb(29, 40, 56);
        getWindow().setStatusBarColor(bg);
        bar.setBackgroundColor(bg);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(14), 0, dp(6), 0);
        TextView title = new TextView(this);
        title.setText(CardSaveNative.POINTS_ID.equals(getPackageName()) ? (receiving ? "积分试验 · 配置 B" : "积分试验 · 配置 A")
                : (receiving ? "模拟存档 B  ·  接收端" : "模拟存档 A  ·  发送端"));
        title.setTextColor(Color.WHITE);
        title.setTextSize(14);
        bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1f));
        Button swap = new Button(this, null, android.R.attr.borderlessButtonStyle);
        swap.setText(receiving ? "切换到 A" : "切换到 B");
        swap.setTextColor(Color.rgb(177, 215, 255));
        swap.setOnClickListener(v -> {
            swap.setEnabled(false);
            startActivity(new Intent(this, receiving ? SaveLabActivity.class : Receiver.class));
            finish();
        });
        bar.addView(swap, new LinearLayout.LayoutParams(-2, dp(46)));
        root.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        web = new WebView(this);
        web.setSaveEnabled(false);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1f));
        setContentView(root);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setTextZoom(100);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        StudioPreview preview=new StudioPreview(this,files.studioDirectory());
        web.setWebViewClient(new WebViewClient() {
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url=request.getUrl().toString();
                if ("GET".equals(request.getMethod()) &&
                        url.matches("https://studio[.]lingda[.]invalid/[a-f0-9-]{36}[.](png|mp4)([?]cover=1)?")) {
                    return preview.serve(request);
                }
                return null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
        });
        web.addJavascriptInterface(new Local(), "LabNative");
        cards = CardSaveNative.attach(this, web, files);
        if (cards == null) {
            title.setText("请检查测试证书");
        }
        web.loadUrl("file:///android_asset/web/index.html");
    }

    public final class Local {
        @JavascriptInterface public void registrationPage(boolean active) {
            runOnUiThread(() -> {
                if (web != null) profileBar.setVisibility(active ? View.GONE : View.VISIBLE);
            });
        }
        @JavascriptInterface public String info() {
            return "{\"packageName\":\"" + getPackageName() + "\",\"version\":\"1.1.8\"}";
        }
        @JavascriptInterface public boolean trialBuild() { return true; }
        @JavascriptInterface public String readFile(String name) {
            return WebFiles.readable(name) ? files.read(name) : null;
        }
        @JavascriptInterface public boolean writeFile(String name, String text) {
            return WebFiles.writable(name) && files.write(name, text);
        }
        @JavascriptInterface public boolean deleteFile(String name) {
            return WebFiles.writable(name) && files.delete(name);
        }
        @JavascriptInterface public String readAsset(String name) {
            if (name == null || !name.startsWith("web/seed/") || name.contains("..")) return null;
            try (InputStream in = getAssets().open(name)) {
                return Store.readUtf8(in, Store.MAX_SNAPSHOT_BYTES);
            } catch (Exception e) { return null; }
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (cards != null) cards.foreground(true);
    }

    @Override protected void onPause() {
        if (cards != null) cards.foreground(false);
        super.onPause();
    }

    @Override public void onBackPressed() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("!!(window.__onBack && window.__onBack())", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    @Override protected void onDestroy() {
        if (cards != null) cards.close();
        if (web != null) {
            web.stopLoading();
            web.removeJavascriptInterface("LabNative");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
