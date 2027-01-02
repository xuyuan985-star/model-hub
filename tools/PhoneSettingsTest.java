import app.modelhub.PhoneContracts.*;
import app.modelhub.phone.core.PhoneCore;
import app.modelhub.phone.core.PhoneJson;
import app.modelhub.phone.core.PhoneRegistry;

import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Real dispatcher, synthetic Android settings resolver and foreground windows. */
public final class PhoneSettingsTest implements PhoneDriver, SystemApi {
    private static final String HOST = "test.host", SETTINGS = "com.android.settings", TIME = "com.iqoo.secure";
    private final PhoneCore core = new PhoneCore(null, null, HOST);
    private SettingsLaunch launch;
    private int launches, remaining, reads, packageReads;
    private boolean hidden, stopped, invalidRead;

    public boolean available() { return true; }
    public boolean screenOff() { return false; }
    public String foregroundPackage() {
        packageReads++;
        return remaining-- > 0 ? HOST : TIME;
    }
    public ScreenSnapshot snapshot(boolean detail, boolean image) {
        reads++;
        if (image || launch == null || TIME.equals(launch.packageName)) {
            invalidRead = true;
            throw new AssertionError("requested private content");
        }
        ScreenSnapshot s = new ScreenSnapshot();
        s.id = "s" + reads;
        s.packageName = remaining-- > 0 ? HOST : launch.packageName;
        s.text = HOST.equals(s.packageName) ? "OLD WINDOW" : "语言和地区";
        s.elements = Collections.singletonList(new Element());
        s.hidden = hidden;
        if (stopped) core.requestStop("stop");
        return s;
    }
    public SettingsLaunch settings(String page, String app) { launches++; return launch; }
    public String systemLocales() { return "zh-CN,en-US"; }
    public List<String[]> apps() { return Collections.emptyList(); }
    public boolean openApp(String pkg, boolean background) { throw new AssertionError(); }
    public boolean openUrl(String url, boolean background) { throw new AssertionError(); }
    public String intent(String kind, String args) { throw new AssertionError(); }
    public String calendarList(String from, String to) { throw new AssertionError(); }
    public boolean notify(String title, String text) { throw new AssertionError(); }
    public String clipboard(String op, String text) { throw new AssertionError(); }
    public String shell(String command, long timeout) { throw new AssertionError(); }
    public ActionResult perform(Action a) { throw new AssertionError(); }
    public TargetInfo target(String screen, int id) { throw new AssertionError(); }
    public CollectResult collect(String screen, int list, int max, String until, Action.Live live) { throw new AssertionError(); }

    private static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    private static Map<String, Object> data(Map<String, Object> result) {
        return PhoneJson.parseObject((String)result.get("dataJson"));
    }
    private Map<String,Object> request(String page, boolean success) {
        int before = launches;
        String raw = core.runTool("intent", "{\"kind\":\"settings\",\"page\":\"" + page + "\"}");
        Map<String,Object> result = PhoneJson.parseObject(raw);
        check(launches == before + 1 && !raw.contains("OLD WINDOW"));
        check(Boolean.valueOf(success).equals(result.get("ok")));
        check(Boolean.valueOf(!success).equals(result.get("isError")));
        return result;
    }

    private void test() {
        core.setSystemFallback(this);
        PhoneRegistry.driver = this;
        try {
            launch = new SettingsLaunch(SETTINGS, "language");
            remaining = 2;
            Map<String, Object> locale = request("language", true);
            check(reads == 3 && launches == 1 && packageReads == 0);
            check(SETTINGS.equals(PhoneJson.asObject(locale.get("snapshot")).get("packageName")));
            check(Boolean.TRUE.equals(data(locale).get("verifiedPackage")));
            check("zh-CN".equals(data(locale).get("systemLanguage")));
            check("zh-CN,en-US".equals(data(locale).get("systemLocales")));
            check(locale.get("text").toString().contains("未更改设置"));

            launch = new SettingsLaunch(SETTINGS, "home");
            Map<String, Object> home = request("language", false);
            check(Boolean.TRUE.equals(data(home).get("fallback")));
            check("home".equals(data(home).get("launchedPage")));
            launch = null;
            check(request("usage_time", false).get("snapshot") == null);

            int before = reads;
            launch = new SettingsLaunch(TIME, "usage_time");
            remaining = 2;
            Map<String, Object> usage = request("usage_time", true);
            check(usage.get("snapshot") == null && reads == before && packageReads == 3 && !invalidRead);
            check(Boolean.TRUE.equals(data(usage).get("handoff")));
            check(Boolean.TRUE.equals(data(usage).get("verifiedPackage")));
            check(!data(usage).containsKey("systemLocales"));
            PhoneRegistry.driver = null;
            check(request("usage_time", false).get("snapshot") == null && reads == before);
            launch = new SettingsLaunch(SETTINGS, "language");
            check(request("language", false).get("snapshot") == null);
            PhoneRegistry.driver = this;
            hidden = true;
            check(request("language", false).get("snapshot") == null);
            hidden = false;

            String raw = core.runTool("android_shell", "{\"command\":\"not-executed\"}");
            Map<String, Object> shell = PhoneJson.parseObject(raw);
            check(Boolean.FALSE.equals(shell.get("ok")) && Boolean.TRUE.equals(shell.get("isError")));
            check("shell_not_authorized".equals(data(shell).get("errorCode")));
            check(Boolean.FALSE.equals(data(shell).get("started")) && !raw.contains("not-executed"));
            stopped = true;
            check(request("language", false).get("snapshot") == null);
        } finally {
            PhoneRegistry.driver = null;
            core.tasks().finish();
        }
    }
    public static void main(String[] args) {
        new PhoneSettingsTest().test();
        System.out.println("PASS pending settings launch, locales, fallback, private usage manager, stop and denied shell");
    }
}
