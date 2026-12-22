package app.modelhub;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.net.URI;
import java.net.URISyntaxException;

/** The signed APK contains the entire game list. No URL is supplied by JavaScript. */
final class WebGame {
    static final String CATALOG = "web/seed/web-games.json";
    static final String HOST = "tesaguridesu.com";
    enum Route { GAME, LIBRARY, BLOCK }

    private final String path;

    WebGame(String id) {
        if (!validId(id)) throw new IllegalArgumentException("Invalid game ID");
        path = "/games/" + id + "/";
    }

    private static boolean validId(String id) {
        return id != null && id.length() <= 64 && id.matches("[a-z0-9]+(-[a-z0-9]+)*");
    }

    static String titleFor(String catalog, String id) {
        if (catalog == null || !validId(id)) return null;
        try {
            JSONArray games = new JSONArray(catalog);
            for (int i = 0; i < games.length(); i++) {
                JSONObject game = games.getJSONObject(i);
                if (id.equals(game.getString("id"))) {
                    String title = game.getString("name");
                    return title.isEmpty() ? null : title;
                }
            }
        } catch (JSONException ignored) { /* Missing or invalid local catalog: do not launch. */ }
        return null;
    }

    String startUrl() {
        return "https://" + HOST + path + "?lang=zh-Hans";
    }

    Route route(String url) {
        if (url == null) return Route.BLOCK;
        try {
            URI uri = new URI(url);
            if (!"https".equalsIgnoreCase(uri.getScheme()) ||
                    !HOST.equalsIgnoreCase(uri.getRawAuthority())) return Route.BLOCK;
            String target = uri.getRawPath();
            if (path.equals(target) || (path + "index.html").equals(target)) return Route.GAME;
            if ("/".equals(target) || "".equals(target) || "/pages/free-games".equals(target))
                return Route.LIBRARY;
        } catch (URISyntaxException ignored) { /* Invalid navigation. */ }
        return Route.BLOCK;
    }
}
