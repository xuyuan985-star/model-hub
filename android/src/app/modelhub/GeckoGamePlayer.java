package app.modelhub;

import android.annotation.TargetApi;
import android.content.Context;
import android.view.View;

import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.ContentBlocking;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoRuntimeSettings;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoSessionSettings;
import org.mozilla.geckoview.GeckoView;
import org.mozilla.geckoview.WebRequestError;

/** The runtime is process-wide. No activity, session or game view is shared between launches. */
@TargetApi(26)
final class GeckoGamePlayer implements GeckoSession.NavigationDelegate, GeckoSession.ProgressDelegate,
        GeckoSession.ContentDelegate {
    private static GeckoRuntime runtime;
    private final WebGameActivity host;
    private final GeckoView view;
    private final GeckoSession session;

    GeckoGamePlayer(WebGameActivity host) {
        this.host = host;
        if (runtime == null) {
            Context app = host.getApplicationContext();
            GeckoRuntimeSettings settings = new GeckoRuntimeSettings.Builder()
                    .allowInsecureConnections(GeckoRuntimeSettings.HTTPS_ONLY)
                    .remoteDebuggingEnabled(false)
                    .contentBlocking(new ContentBlocking.Settings.Builder()
                            .cookieBehavior(ContentBlocking.CookieBehavior.ACCEPT_FIRST_PARTY).build())
                    .build();
            runtime = GeckoRuntime.create(app, settings);
        }
        view = new GeckoView(host);
        session = new GeckoSession(new GeckoSessionSettings.Builder()
                .suspendMediaWhenInactive(true).build());
        session.setNavigationDelegate(this);
        session.setProgressDelegate(this);
        session.setContentDelegate(this);
        // No permission, external app, download, popup or native JS delegates.
    }

    View view() { return view; }

    void open(String url) {
        session.open(runtime);
        view.setSession(session);
        session.loadUri(url);
    }

    void setActive(boolean active) {
        if (session.isOpen()) session.setActive(active);
    }

    void close() {
        session.setContentDelegate(null);
        session.setProgressDelegate(null);
        session.setNavigationDelegate(null);
        view.releaseSession();
        if (session.isOpen()) session.close();
    }

    @Override public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession s, LoadRequest request) {
        if (request.target == TARGET_WINDOW_NEW) return GeckoResult.deny();
        return host.allowNavigation(request.uri, request.hasUserGesture)
                ? GeckoResult.allow() : GeckoResult.deny();
    }

    @Override public GeckoResult<AllowOrDeny> onSubframeLoadRequest(GeckoSession s, LoadRequest request) {
        return request.uri.startsWith("https://") || "about:blank".equals(request.uri)
                ? GeckoResult.allow() : GeckoResult.deny();
    }

    @Override public void onPageStart(GeckoSession s, String url) {
        if (!"about:blank".equals(url)) host.checkLocation(url);
    }

    @Override public void onFirstContentfulPaint(GeckoSession s) { host.endLoading(); }

    @Override public void onPageStop(GeckoSession s, boolean success) {
        if (success) host.endLoading();
    }

    @Override public GeckoResult<String> onLoadError(GeckoSession s, String uri, WebRequestError error) {
        host.fail("无法连接游戏网站，请检查网络后重试");
        return null;
    }

    @Override public void onCrash(GeckoSession s) { host.fail("游戏已停止运行，请重新加载"); }
    @Override public void onKill(GeckoSession s) { host.fail("游戏已停止运行，请重新加载"); }
    @Override public void onCloseRequest(GeckoSession s) { host.finish(); }
}
