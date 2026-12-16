package app.modelhub;

import android.content.Context;
import android.webkit.WebView;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.*;

/**
 * Desktop-only adapter for the genuine CardSaveNative. Context, assets and WebView
 * are minimal test fixtures supplied by test-points-bridge.py. No DEX is executed.
 * All secrets and replies travel over the test process pipes, never the command line.
 */
public final class PointsBridgeTest {
    private static void check(boolean value) {
        if (!value) throw new AssertionError("Unexpected isolated bridge state");
    }

    public static void main(String[] args) throws Exception {
        Context ctx = new Context(new File(args[0]), new File(args[1]));
        WebView web = new WebView();
        Store files = new Store(ctx);
        // A valid certificate alone cannot enable the points endpoint.
        for (String product : new String[]{"app.modelhub","app.modelhub.trial",CardSaveNative.LAB_ID}) {
            ctx.product = product;
            CardSaveNative denied = CardSaveNative.attach(ctx, web, files);
            check(denied == null || (!denied.pointsLab() && !denied.assignedAvailable()));
            if (denied != null) denied.close();
        }
        ctx.product = CardSaveNative.POINTS_ID;
        ctx.assets.marked = false;
        CardSaveNative missing = CardSaveNative.attach(ctx,web,files);
        check(missing != null && !missing.pointsLab() && !missing.assignedAvailable());
        missing.close();
        ctx.assets.marked = true;
        CardSaveNative bridge = CardSaveNative.attach(ctx,web,files);
        check(bridge != null && bridge.pointsLab() && bridge.assignedAvailable() && !bridge.foreground());
        try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            PrintWriter out = new PrintWriter(new OutputStreamWriter(System.out,StandardCharsets.UTF_8),true);
            long seq = 0;
            for (String raw;(raw=in.readLine())!=null;) {
                JSONObject call = new JSONObject(raw);
                boolean enabled = call.optBoolean("foreground", true);
                if (enabled != bridge.foreground()) bridge.foreground(enabled);
                String id = "cards"+(++seq);
                bridge.request(id, call.getString("action"), call.getLong("version"), call.getString("body"));
                String script = web.callbacks.poll(14, TimeUnit.SECONDS);
                String prefix = "window.__cardBackupDone&&window.__cardBackupDone(";
                check(script != null && script.startsWith(prefix) && script.endsWith(")"));
                JSONArray argsInPage = new JSONArray("["+script.substring(prefix.length(),script.length()-1)+"]");
                check(id.equals(argsInPage.getString(0)));
                JSONObject result = new JSONObject(argsInPage.getString(1));
                check(!result.has("token") && !result.has("password") && !result.has("invite"));
                out.println(result.toString());
            }
        } finally {
            bridge.close();
            check(!bridge.pointsLab());
        }
    }
}
