package app.modelhub;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** Run from the project root with desktop org.json on the classpath. */
public final class WebGameTest {
    private static void check(boolean ok, String detail) {
        if (!ok) throw new AssertionError(detail);
    }

    public static void main(String[] args) throws Exception {
        String catalog = new String(Files.readAllBytes(Paths.get(WebGame.CATALOG)), StandardCharsets.UTF_8);
        JSONArray games = new JSONArray(catalog);
        String root = "https://tesaguridesu.com";
        for (int i = 0; i < games.length(); i++) {
            JSONObject entry = games.getJSONObject(i);
            String id = entry.getString("id");
            check(entry.getString("name").equals(WebGame.titleFor(catalog, id)), id);
            WebGame game = new WebGame(id);
            String path = "/games/" + id + "/";
            check(game.startUrl().equals(root + path + "?lang=zh-Hans"), id);
            check(game.route(game.startUrl()) == WebGame.Route.GAME, id);
            check(game.route(root + path + "?lang=en#play") == WebGame.Route.GAME, id);
            check(game.route(root + "/?lang=zh-Hans") == WebGame.Route.LIBRARY, id);
            for (String link : new String[]{null, "", "about:blank", "file:///android_asset/web/index.html",
                    "javascript:alert(0)", "intent://game", "content://local/game", "data:text/plain,dummy",
                    "http://tesaguridesu.com" + path, root + ".example.org" + path,
                    root + "@example.org" + path, "https://other@tesaguridesu.com" + path,
                    root + ":8080" + path, root + path + "%2e%2e/", root + path + "other",
                    root + "/games/other/", root + "/games/" + id + "%2f", root + "/ bad"}) {
                check(game.route(link) == WebGame.Route.BLOCK, link);
            }
        }
        for (String id : new String[]{null, "", "../", "fiftieth-floor?lang=ja", "typo-swipe",
                "grandpa-gp", "ojigi-hanko", "unlisted", root + "/games/fiftieth-floor/"}) {
            check(WebGame.titleFor(catalog, id) == null, id);
        }
        check(WebGame.titleFor("{}", "fiftieth-floor") == null, "bad catalog");
        check(WebGame.titleFor(null, "fiftieth-floor") == null, "missing catalog");
        System.out.println(games.length() + " game URLs, catalog and navigation restrictions OK");
    }
}
