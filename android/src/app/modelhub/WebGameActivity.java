package app.modelhub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** One game per activity. The remote page never shares the app's JavaScript interfaces. */
public final class WebGameActivity extends Activity {
    private static final int INK = 0xff101526;
    private static final int GOLD = 0xffffdf99;
    private WebGame game;
    private OfflineContent local;
    private NeonTidePlayer tide;
    private WebView web;
    private GeckoGamePlayer engine;
    private LinearLayout bar;
    private TextView error;
    private View failure;
    private ProgressBar progress;
    private boolean fullScreen;
    private final Runnable timeout = () -> fail(AppLanguage.text("网络连接超时，请检查网络后重试", "Connection timed out. Check your network and try again."));

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private TextView label(String text, int size, int color) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setGravity(Gravity.CENTER);
        view.setTextSize(size);
        view.setTextColor(color);
        return view;
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (getIntent().getBooleanExtra(NeonTidePlayer.EXTRA, false)) {
            tide = new NeonTidePlayer(this);
            return;
        }
        String localId = getIntent().getStringExtra(OfflineContent.EXTRA);
        if (localId != null) {
            if (!OfflineContent.supports(localId)) { finish(); return; }
            local = new OfflineContent(this, localId);
            web = local.view;
            return;
        }
        game = new WebGame(getIntent().getStringExtra("id"));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(INK);
        setContentView(root);

        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        root.addView(bar, MATCH_PARENT, dp(48));
        TextView back = label(AppLanguage.text("‹ 返回", "‹ Back"), 16, GOLD);
        back.setContentDescription(AppLanguage.text("返回网页游戏列表", "Back to web games"));
        back.setOnClickListener(v -> finish());
        bar.addView(back, dp(72), MATCH_PARENT);
        LinearLayout heading = new LinearLayout(this);
        heading.setOrientation(LinearLayout.VERTICAL);
        TextView title = label(getIntent().getStringExtra("title"), 15, Color.WHITE);
        title.setSingleLine();
        title.setEllipsize(TextUtils.TruncateAt.END);
        heading.addView(title);
        heading.addView(label(WebGame.HOST, 11, 0xffc3cee7));
        bar.addView(heading, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));
        TextView expand = label(AppLanguage.text("全屏", "Full screen"), 15, GOLD);
        expand.setOnClickListener(v -> {
            if (failure.getVisibility() == View.VISIBLE) return;
            setFullScreen(true);
            Toast.makeText(this, AppLanguage.text("按返回键退出全屏", "Press back to exit full screen"), Toast.LENGTH_SHORT).show();
        });
        bar.addView(expand, dp(72), MATCH_PARENT);

        FrameLayout stage = new FrameLayout(this);
        root.addView(stage, MATCH_PARENT, MATCH_PARENT);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        stage.addView(progress, new FrameLayout.LayoutParams(MATCH_PARENT, dp(4), Gravity.TOP));
        LinearLayout message = new LinearLayout(this);
        message.setOrientation(LinearLayout.VERTICAL);
        message.setGravity(Gravity.CENTER);
        message.setPadding(dp(20), 0, dp(20), 0);
        error = label("", 16, Color.WHITE);
        message.addView(error);
        TextView retry = label(AppLanguage.text("重新加载", "Reload"), 16, GOLD);
        retry.setOnClickListener(v -> recreate());
        message.addView(retry, dp(132), dp(56));
        stage.addView(message, MATCH_PARENT, MATCH_PARENT);
        failure = message;
        failure.setVisibility(View.GONE);
        progress.postDelayed(timeout, 35000);
        boolean supported = Build.VERSION.SDK_INT >= 26 && android.os.Process.is64Bit()
                && java.util.Arrays.asList(Build.SUPPORTED_ABIS).contains("arm64-v8a");
        boolean compatibility = getIntent().getBooleanExtra("compatibility", false);
        if (supported && !compatibility) {
            TextView alternative = label(AppLanguage.text("兼容", "Compatibility"), 15, GOLD);
            alternative.setContentDescription(AppLanguage.text("用兼容模式重新打开游戏", "Reopen in compatibility mode"));
            alternative.setOnClickListener(v -> {
                getIntent().putExtra("compatibility", true);
                recreate();
            });
            bar.addView(alternative, bar.getChildCount() - 1,
                    new LinearLayout.LayoutParams(dp(54), MATCH_PARENT));
        }
        if (supported && compatibility) {
            try {
                engine = new GeckoGamePlayer(this);
                stage.addView(engine.view(), 0, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
                engine.open(game.startUrl());
            } catch (RuntimeException | LinkageError e) {
                fail(AppLanguage.text("兼容模式启动失败，请重新加载", "Compatibility mode failed. Reload to try again."));
            }
        } else {
            openWebView(stage);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void openWebView(FrameLayout stage) {
        web = new WebView(this);
        web.setBackgroundColor(INK);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        stage.addView(web, 0, new FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true); // New windows are declined by WebChromeClient.
        settings.setTextZoom(100);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new GameClient());
        web.loadUrl(game.startUrl());
    }

    void endLoading() {
        progress.removeCallbacks(timeout);
        progress.setVisibility(View.GONE);
    }

    void fail(String reason) {
        PhoneContentSurface.detach(this);
        if (isFinishing() || isDestroyed() || failure.getVisibility() == View.VISIBLE) return;
        endLoading();
        setFullScreen(false);
        error.setText(reason);
        failure.setVisibility(View.VISIBLE);
        if (web != null) {
            web.stopLoading();
            web.setVisibility(View.GONE);
        }
        if (engine != null) {
            engine.setActive(false);
            engine.view().setVisibility(View.GONE);
        }
    }

    boolean allowNavigation(String url, boolean userGesture) {
        WebGame.Route route = game.route(url);
        if (route == WebGame.Route.GAME) return true;
        if (route == WebGame.Route.LIBRARY) finish();
        else if (userGesture) Toast.makeText(this, AppLanguage.text("游戏内无法打开此链接", "This link cannot open in the game."), Toast.LENGTH_SHORT).show();
        return false;
    }

    void checkLocation(String url) {
        if (game.route(url) != WebGame.Route.GAME) fail(AppLanguage.text("无法打开此页面，请重新进入游戏", "Cannot load this page. Reopen the game."));
    }

    private final class GameClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return !"https".equals(request.getUrl().getScheme());
            return !allowNavigation(request.getUrl().toString(), request.hasGesture());
        }

        @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
            PhoneContentSurface.detach(WebGameActivity.this);
            // Some navigations (including form posts) skip shouldOverrideUrlLoading.
            checkLocation(url);
        }

        @Override public void onPageCommitVisible(WebView view, String url) {
            if (view == web && game.route(url) == WebGame.Route.GAME) {
                endLoading();
                PhoneContentSurface.attach(WebGameActivity.this, view);
            }
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError e) {
            if (view == web && request.isForMainFrame()) fail(AppLanguage.text("无法连接游戏网站，请检查网络后重试", "Cannot connect. Check your network and try again."));
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (view == web && request.isForMainFrame()) fail(AppLanguage.text("游戏网站暂时不可用，请稍后重试", "The game site is unavailable. Please try again later."));
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            releaseWebView();
            fail(AppLanguage.text("游戏已停止运行，请重新加载", "The game stopped. Reload to try again."));
            return true;
        }
    }

    private void setFullScreen(boolean enabled) {
        fullScreen = enabled;
        bar.setVisibility(enabled ? View.GONE : View.VISIBLE);
        getWindow().getDecorView().setSystemUiVisibility(enabled
                ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                : View.SYSTEM_UI_FLAG_VISIBLE);
    }

    @Override protected void onActivityResult(int request, int result, android.content.Intent data) {
        if (tide == null || !tide.onResult(request, result, data)) super.onActivityResult(request, result, data);
    }

    @Override public void onBackPressed() {
        if (local != null) { local.back(); return; }
        if (tide != null) { tide.back(); return; }
        if (fullScreen) setFullScreen(false);
        else finish();
    }

    @Override protected void onResume() {
        super.onResume();
        PhoneContentSurface.focus(this, hasWindowFocus());
        if (local != null) local.bars();
        if (tide != null) tide.resume();
        if (web != null) web.onResume();
        if (engine != null && !failure.isShown()) engine.setActive(true);
        if (fullScreen) setFullScreen(true);
    }

    @Override protected void onPause() {
        PhoneContentSurface.focus(this, false);
        if (tide != null) tide.pause();
        if (web != null) web.onPause();
        if (engine != null) engine.setActive(false);
        super.onPause();
    }

    private void releaseWebView() {
        PhoneContentSurface.detach(this);
        if (web == null) return;
        ((ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        web = null;
    }

    @Override protected void onDestroy() {
        PhoneContentSurface.detach(this);
        if (tide != null) { tide.release(); tide = null; }
        if (progress != null) progress.removeCallbacks(timeout);
        releaseWebView();
        if (engine != null) {
            engine.close();
            engine = null;
        }
        super.onDestroy();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        PhoneContentSurface.focus(this, focused);
    }

    @Override public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        if (event.getActionMasked() == android.view.MotionEvent.ACTION_DOWN)
            PhoneContentSurface.userTouch(this);
        return super.dispatchTouchEvent(event);
    }
}
