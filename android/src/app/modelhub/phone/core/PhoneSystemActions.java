package app.modelhub.phone.core;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Resources;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.AlarmClock;
import android.provider.CalendarContract;
import android.provider.Settings;

import app.modelhub.PhoneContracts.SettingsLaunch;
import app.modelhub.PhoneContracts.SystemApi;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 系统动作实现：apps / open / intent / calendar_list / notify / clipboard / shell。
 * 只用 android.jar 里的 API（min-sdk 24 / target-sdk 31），不引 androidx。
 *
 * v1 不做后台屏（不打扰模式）与 Shell 授权通道：background=true 的请求一律失败，
 * shell 返回「未开启授权」的可执行说明。
 */
public final class PhoneSystemActions implements SystemApi {

    private static final String CHANNEL_ID = "phone_agent";
    private static final int NOTIFY_ID = 4107;
    /** P3-6：通知 id 在 8 个槽位里轮转，连续发多条不会互相顶掉。 */
    private static final int NOTIFY_SLOTS = 8;
    private int notifySeq;
    private static final long CLIPBOARD_WAIT_MS = 3000L;
    private static final int CLIPBOARD_PREVIEW = 20000;
    private static final int CALENDAR_LIMIT = 50;

    private final Context context;

    public PhoneSystemActions(Context context) {
        this.context = context == null ? null : context.getApplicationContext();
    }

    private Context ctx() { return context; }

    // ================================================================== apps

    public List<String[]> apps() {
        List<String[]> out = new ArrayList<String[]>();
        if (ctx() == null) return out;
        PackageManager pm = ctx().getPackageManager();
        Intent main = new Intent(Intent.ACTION_MAIN, null);
        main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> list;
        try {
            list = pm.queryIntentActivities(main, 0);
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕（查不到应用列表时至少能在日志里看到原因）。
            warn("apps", t);
            return out;
        }
        if (list == null) return out;
        for (int i = 0; i < list.size(); i++) {
            ResolveInfo ri = list.get(i);
            if (ri == null || ri.activityInfo == null || ri.activityInfo.packageName == null) continue;
            String pkg = ri.activityInfo.packageName;
            String label;
            try {
                CharSequence cs = ri.loadLabel(pm);
                label = cs == null ? pkg : cs.toString();
            } catch (Throwable t) {
                // R4-P3-12：静默收口也要留痕。
                warn("appLabel", t);
                label = pkg;
            }
            out.add(new String[]{label, pkg});
        }
        return out;
    }

    // ================================================================== open

    public boolean openApp(String appOrPackage, boolean background) {
        if (ctx() == null || appOrPackage == null || appOrPackage.trim().isEmpty()) return false;
        if (background) return false;
        PackageManager pm = ctx().getPackageManager();
        Intent intent = pm.getLaunchIntentForPackage(appOrPackage);
        if (intent == null) {
            List<String[]> all = apps();
            for (int i = 0; i < all.size(); i++) {
                if (appOrPackage.equals(all.get(i)[0])) {
                    intent = pm.getLaunchIntentForPackage(all.get(i)[1]);
                    break;
                }
            }
        }
        if (intent == null) return false;
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        try {
            ctx().startActivity(intent);
            return true;
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕。
            warn("startActivity", t);
            return false;
        }
    }

    public boolean openUrl(String url, boolean background) {
        if (ctx() == null || url == null || url.trim().isEmpty()) return false;
        if (background) return false;
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            if (intent.resolveActivity(ctx().getPackageManager()) == null) return false;
            ctx().startActivity(intent);
            return true;
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕。
            warn("openUrl", t);
            return false;
        }
    }

    // ================================================================== intent

    public String intent(String kind, String argsJson) {
        if (ctx() == null) return null;
        Map<String, Object> a = PhoneJson.parseObject(argsJson == null ? "{}" : argsJson);
        if (a == null) a = PhoneJson.asObject(PhoneJson.parse("{}"));
        if (kind == null) return null;
        try {
            if (kind.equals("alarm")) return intentAlarm(a);
            if (kind.equals("timer")) return intentTimer(a);
            if (kind.equals("calendar")) return intentCalendar(a);
            if (kind.equals("dial")) return intentDial(a);
            if (kind.equals("sms_draft")) return intentSms(a);
            if (kind.equals("share")) return intentShare(a);
            if (kind.equals("navigate")) return intentNavigate(a);
            if (kind.equals("settings")) {
                SettingsLaunch launch = settings(str(a.get("page")), str(a.get("app")));
                return launch == null ? null : "已请求打开设置页（" + launch.page + "），未改动设置。";
            }
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕。
            warn("intent:" + kind, t);
            return null;
        }
        return null;
    }

    private String start(Intent intent, String okMessage) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (intent.resolveActivity(ctx().getPackageManager()) == null) return null;
        ctx().startActivity(intent);
        return okMessage;
    }

    private String intentAlarm(Map<String, Object> a) {
        int hour = intOf(a.get("hour"), -1);
        int minute = intOf(a.get("minute"), -1);
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "alarm 需要 hour（0–23）和 minute（0–59）。";
        Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM);
        intent.putExtra(AlarmClock.EXTRA_HOUR, hour);
        intent.putExtra(AlarmClock.EXTRA_MINUTES, minute);
        String message = str(a.get("message"));
        if (message != null) intent.putExtra(AlarmClock.EXTRA_MESSAGE, message);
        List<Object> days = PhoneJson.asArray(a.get("days"));
        if (days != null && !days.isEmpty()) {
            ArrayList<Integer> list = new ArrayList<Integer>();
            for (int i = 0; i < days.size(); i++) {
                int d = intOf(days.get(i), -1);
                if (d >= 1 && d <= 7) list.add(Integer.valueOf(d));
            }
            if (!list.isEmpty()) intent.putExtra(AlarmClock.EXTRA_DAYS, list);
        }
        intent.putExtra(AlarmClock.EXTRA_SKIP_UI, false);
        return start(intent, "已交给时钟应用设置闹钟（" + hour + ":" + (minute < 10 ? "0" : "") + minute
                + "）。后续界面和确认由该应用决定。");
    }

    private String intentTimer(Map<String, Object> a) {
        int seconds = intOf(a.get("seconds"), -1);
        if (seconds < 1 || seconds > 86400) return "timer 需要 seconds（1–86400）。";
        Intent intent = new Intent(AlarmClock.ACTION_SET_TIMER);
        intent.putExtra(AlarmClock.EXTRA_LENGTH, seconds);
        intent.putExtra(AlarmClock.EXTRA_SKIP_UI, false);
        String message = str(a.get("message"));
        if (message != null) intent.putExtra(AlarmClock.EXTRA_MESSAGE, message);
        return start(intent, "已交给时钟应用设置计时器（" + seconds + " 秒）。后续界面和确认由该应用决定。");
    }

    private String intentCalendar(Map<String, Object> a) {
        String title = str(a.get("title"));
        String begin = str(a.get("begin"));
        if (title == null || begin == null) return "calendar 需要 title 和 begin。";
        boolean allDay = boolOf(a.get("all_day"), false);
        long beginMs = parseTime(begin, allDay);
        if (beginMs < 0) return "calendar 的 begin 格式不对，应为 2026-10-24T19:00 或 2026-10-24。";
        String end = str(a.get("end"));
        long endMs;
        if (end != null) {
            endMs = parseTime(end, allDay);
            if (endMs < 0) return "calendar 的 end 格式不对。";
        } else {
            endMs = beginMs + (allDay ? 86400000L : 3600000L);
        }
        Intent intent = new Intent(Intent.ACTION_INSERT);
        intent.setData(CalendarContract.Events.CONTENT_URI);
        intent.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, beginMs);
        intent.putExtra(CalendarContract.EXTRA_EVENT_END_TIME, endMs);
        intent.putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, allDay);
        intent.putExtra(CalendarContract.Events.TITLE, title);
        String location = str(a.get("location"));
        if (location != null) intent.putExtra(CalendarContract.Events.EVENT_LOCATION, location);
        String description = str(a.get("description"));
        if (description != null) intent.putExtra(CalendarContract.Events.DESCRIPTION, description);
        return start(intent, "已交给日历应用新建日程「" + title + "」。后续界面和确认由该应用决定。");
    }

    private String intentDial(Map<String, Object> a) {
        String number = str(a.get("number"));
        if (number == null) return "dial 需要 number。";
        Intent intent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + number));
        return start(intent, "已打开拨号界面，号码已填好，没有拨出。需要用户自己点拨打。");
    }

    private String intentSms(Map<String, Object> a) {
        String number = str(a.get("number"));
        String text = str(a.get("text"));
        if (text == null) return "sms_draft 需要 text。";
        Uri uri = number == null ? Uri.parse("smsto:") : Uri.parse("smsto:" + number);
        Intent intent = new Intent(Intent.ACTION_SENDTO, uri);
        intent.putExtra("sms_body", text);
        return start(intent, "已打开短信草稿，没有发送。需要用户自己确认并发送。");
    }

    private String intentShare(Map<String, Object> a) {
        String text = str(a.get("text"));
        if (text == null) return "share 需要 text。";
        Intent intent = new Intent(Intent.ACTION_SEND);
        intent.setType("text/plain");
        intent.putExtra(Intent.EXTRA_TEXT, text);
        String app = str(a.get("app"));
        if (app != null) {
            String pkg = resolvePackage(app);
            if (pkg == null) return "没找到分享目标应用「" + app + "」。";
            // R4-N14：这里自行解析出的包名也要过「不碰」名单（PhoneCore 的 checkOpen 只管 app 参数）。
            if (PhonePolicies.deniedNow(pkg)) return null;
            intent.setPackage(pkg);
            return start(intent, "已把文字交给「" + app + "」。后续界面和确认由该应用决定。");
        }
        Intent chooser = Intent.createChooser(intent, "分享到");
        return start(chooser, "已弹出分享面板。需要用户自己选择应用。");
    }

    private String intentNavigate(Map<String, Object> a) {
        String destination = str(a.get("destination"));
        Double lat = dbl(a.get("lat"));
        Double lng = dbl(a.get("lng"));
        if (destination == null && (lat == null || lng == null)) return "navigate 需要 destination，或成对的 lat 与 lng。";
        String mode = str(a.get("mode"));
        if (mode == null) mode = "drive";
        String map = str(a.get("map"));
        String uri = null;
        if (map == null || map.equals("amap")) uri = amapUri(destination, lat, lng, mode);
        if (uri != null) {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
            intent.setPackage("com.autonavi.minimap");
            String msg = start(intent, "已交给高德地图导航。后续界面和确认由该应用决定。");
            if (msg != null) return msg;
        }
        if (map == null || map.equals("baidu")) uri = baiduUri(destination, lat, lng, mode);
        if (uri != null) {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
            intent.setPackage("com.baidu.BaiduMap");
            String msg = start(intent, "已交给百度地图导航。后续界面和确认由该应用决定。");
            if (msg != null) return msg;
        }
        String geo;
        if (lat != null && lng != null) {
            geo = destination == null
                    ? "geo:" + lat + "," + lng + "?q=" + lat + "," + lng
                    : "geo:" + lat + "," + lng + "?q=" + lat + "," + lng + "(" + encode(destination) + ")";
        } else {
            geo = "geo:0,0?q=" + encode(destination);
        }
        Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(geo));
        String msg = start(fallback, "已交给地图应用。后续界面和确认由该应用决定。");
        if (msg != null) return msg;
        return null;
    }

    private static String amapUri(String destination, Double lat, Double lng, String mode) {
        StringBuilder sb = new StringBuilder("amapuri://route/plan/?sourceApplication=model-hub");
        if (destination != null) sb.append("&dname=").append(encode(destination));
        if (lat != null && lng != null) {
            sb.append("&dlat=").append(lat).append("&dlon=").append(lng);
        }
        sb.append("&dev=0");
        sb.append("&t=").append(mode.equals("transit") ? "1" : mode.equals("walk") ? "2" : mode.equals("ride") ? "3" : "0");
        return sb.toString();
    }

    private static String baiduUri(String destination, Double lat, Double lng, String mode) {
        StringBuilder sb = new StringBuilder("baidumap://map/direction?");
        if (destination != null) sb.append("destination=").append(encode(destination));
        if (lat != null && lng != null) {
            sb.append("&destination=").append(lat).append(",").append(lng);
        }
        sb.append("&coord_type=gcj02");
        sb.append("&mode=").append(mode.equals("transit") ? "transit" : mode.equals("walk") ? "walking"
                : mode.equals("ride") ? "riding" : "driving");
        sb.append("&src=model-hub");
        return sb.toString();
    }

    /** Resolve only exported system handlers and pin the exact component before dispatch.
     * A fallback is allowed only if nothing was launched, never after a dispatch error. */
    private SettingsLaunch launchSettings(Intent intent, String page) {
        ResolveInfo resolved = ctx().getPackageManager().resolveActivity(intent,
                PackageManager.MATCH_DEFAULT_ONLY | PackageManager.MATCH_SYSTEM_ONLY);
        ActivityInfo target = resolved == null ? null : resolved.activityInfo;
        if (target == null || target.applicationInfo == null || !target.exported || !target.enabled
                || !target.applicationInfo.enabled || target.name == null || target.packageName == null
                || !target.packageName.equals(target.applicationInfo.packageName)
                || (target.applicationInfo.flags & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) == 0
                || "android".equals(target.packageName) || ctx().getPackageName().equals(target.packageName)
                || PhonePolicies.deniedNow(target.packageName)) return null;
        intent.setClassName(target.packageName, target.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx().startActivity(intent);
        return new SettingsLaunch(target.packageName, page);
    }

    @Override
    public SettingsLaunch settings(String page, String app) {
        if (ctx() == null || page == null) return null;
        try {
            if ("app_notifications".equals(page)) {
                String pkg = app == null ? null : resolvePackage(app);
                if (pkg == null || PhonePolicies.deniedNow(pkg)) return null;
                SettingsLaunch target = launchSettings(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, pkg), page);
                if (target != null) return target;
                return launchSettings(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", pkg, null)), "app_details");
            }
            if ("usage_time".equals(page)) {
                SettingsLaunch target = launchSettings(new Intent("com.iqoo.secure.time_manager")
                        .setPackage("com.iqoo.secure"), page);
                if (target != null) return target;
                return launchSettings(new Intent("android.settings.WELLBEING_SETTINGS"), page);
            }
            String action = settingsAction(page);
            if (action == null) return null;
            SettingsLaunch target = launchSettings(new Intent(action), page);
            if (target != null || "home".equals(page)) return target;
            if ("battery".equals(page)) {
                target = launchSettings(new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS), "battery_saver");
                if (target != null) return target;
            }
            return launchSettings(new Intent(Settings.ACTION_SETTINGS), "home");
        } catch (RuntimeException failure) {
            warn("settings", failure);
            return null;
        }
    }

    @Override
    public String systemLocales() {
        try {
            // System resources do not inherit Lingda's per-app display language.
            return Resources.getSystem().getConfiguration().getLocales().toLanguageTags();
        } catch (RuntimeException unavailable) {
            return "";
        }
    }

    private static String settingsAction(String page) {
        if (page.equals("home")) return Settings.ACTION_SETTINGS;
        if (page.equals("wifi")) return Settings.ACTION_WIFI_SETTINGS;
        if (page.equals("bluetooth")) return Settings.ACTION_BLUETOOTH_SETTINGS;
        if (page.equals("mobile_network")) return Settings.ACTION_WIRELESS_SETTINGS;
        if (page.equals("airplane")) return Settings.ACTION_AIRPLANE_MODE_SETTINGS;
        if (page.equals("display")) return Settings.ACTION_DISPLAY_SETTINGS;
        if (page.equals("sound")) return Settings.ACTION_SOUND_SETTINGS;
        if (page.equals("battery")) return "android.settings.POWER_USAGE_SUMMARY";
        if (page.equals("location")) return Settings.ACTION_LOCATION_SOURCE_SETTINGS;
        if (page.equals("date")) return Settings.ACTION_DATE_SETTINGS;
        if (page.equals("language")) return Settings.ACTION_LOCALE_SETTINGS;
        if (page.equals("storage")) return Settings.ACTION_INTERNAL_STORAGE_SETTINGS;
        if (page.equals("nfc")) return Settings.ACTION_NFC_SETTINGS;
        return null;
    }

    private String resolvePackage(String app) {
        List<String[]> all = apps();
        for (int i = 0; i < all.size(); i++) {
            if (app.equals(all.get(i)[1]) || app.equals(all.get(i)[0])) return all.get(i)[1];
        }
        String q = app.trim().toLowerCase();
        List<String> hits = new ArrayList<String>();
        for (int i = 0; i < all.size(); i++) {
            String label = all.get(i)[0] == null ? "" : all.get(i)[0].toLowerCase();
            if (label.contains(q)) hits.add(all.get(i)[1]);
        }
        // P3-8：模糊命中多个时不猜第一个（猜错会把内容送进别的应用），返回 null 让调用方给可执行说明。
        if (hits.size() == 1) return hits.get(0);
        return null;
    }

    // ================================================================== calendar_list

    public String calendarList(String startDate, String endDate) {
        if (ctx() == null) return "系统动作不可用。";
        long startMs = parseTime(startDate, true);
        long endMs = parseTime(endDate, true);
        if (startMs < 0 || endMs < 0 || endMs <= startMs) return "日期格式不对，应为 YYYY-MM-DD。";
        ContentResolver cr = ctx().getContentResolver();
        String[] projection = new String[]{
                CalendarContract.Instances.EVENT_ID,
                CalendarContract.Instances.TITLE,
                CalendarContract.Instances.BEGIN,
                CalendarContract.Instances.END,
                CalendarContract.Instances.ALL_DAY,
                CalendarContract.Instances.EVENT_LOCATION
        };
        Cursor c = null;
        try {
            c = CalendarContract.Instances.query(cr, projection, startMs, endMs);
        } catch (SecurityException e) {
            return "没有日历读取权限。请让用户在 系统设置 → 应用 → model-hub → 权限 里授予「日历」。";
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕。
            warn("calendarQuery", t);
            return "读取日历失败：" + t.getClass().getSimpleName();
        }
        if (c == null) return "读取日历失败。";
        StringBuilder sb = new StringBuilder();
        int n = 0;
        try {
            while (c.moveToNext() && n < CALENDAR_LIMIT) {
                String title = c.getString(1);
                long begin = c.getLong(2);
                long end = c.getLong(3);
                boolean allDay = c.getInt(4) != 0;
                String location = c.getString(5);
                n++;
                sb.append(n).append(". ").append(formatRange(begin, end, allDay)).append(' ')
                        .append(title == null ? "（无标题）" : title);
                if (location != null && !location.trim().isEmpty()) sb.append(" @ ").append(location);
                sb.append('\n');
            }
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕。
            warn("calendarRead", t);
            return "读取日历失败：" + t.getClass().getSimpleName();
        } finally {
            try { c.close(); } catch (Throwable t) { warn("calendarClose", t); }
        }
        if (n == 0) return "";
        String head = "共 " + n + " 条日程（手机时区，重复事件已展开）：\n";
        return head + sb.toString().trim();
    }

    private static String formatRange(long begin, long end, boolean allDay) {
        TimeZone tz = TimeZone.getDefault();
        Calendar b = Calendar.getInstance(tz);
        b.setTimeInMillis(begin);
        Calendar e = Calendar.getInstance(tz);
        e.setTimeInMillis(end);
        StringBuilder sb = new StringBuilder();
        sb.append(b.get(Calendar.YEAR)).append('-').append(pad(b.get(Calendar.MONTH) + 1)).append('-')
                .append(pad(b.get(Calendar.DAY_OF_MONTH)));
        if (!allDay) {
            sb.append(' ').append(pad(b.get(Calendar.HOUR_OF_DAY))).append(':').append(pad(b.get(Calendar.MINUTE)));
            sb.append('–').append(pad(e.get(Calendar.HOUR_OF_DAY))).append(':').append(pad(e.get(Calendar.MINUTE)));
        } else {
            sb.append("（全天）");
        }
        return sb.toString();
    }

    private static String pad(int v) { return v < 10 ? "0" + v : String.valueOf(v); }

    /** 解析 2026-10-24T19:00 / 2026-10-24 19:00 / 2026-10-24；dateOnly=true 时按手机时区零点。 */
    static long parseTime(String text, boolean dateOnly) {
        if (text == null) return -1;
        String s = text.trim();
        if (s.length() < 10) return -1;
        int y = digits(s, 0, 4);
        int m = digits(s, 5, 7);
        int d = digits(s, 8, 10);
        if (y < 0 || m < 1 || m > 12 || d < 1) return -1;
        if (s.charAt(4) != '-' || s.charAt(7) != '-') return -1;
        // P3-7：2 月 31 日这种不存在的日期必须拒，Calendar 会静默归一化到下个月。
        if (d > daysInMonth(y, m)) return -1;
        int hh = 0;
        int mm = 0;
        int ss = 0;
        boolean hasTime = s.length() >= 16 && (s.charAt(10) == 'T' || s.charAt(10) == ' ');
        if (hasTime) {
            hh = digits(s, 11, 13);
            mm = digits(s, 14, 16);
            if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return -1;
            if (s.length() >= 19 && s.charAt(16) == ':') {
                ss = digits(s, 17, 19);
                if (ss < 0 || ss > 59) ss = 0;
            }
        } else if (s.length() > 10 && !dateOnly) {
            return -1;
        }
        Calendar c = Calendar.getInstance(TimeZone.getDefault());
        c.clear();
        c.set(y, m - 1, d, hh, mm, ss);
        return c.getTimeInMillis();
    }

    /** 当月天数（按公历，含闰年）。 */
    static int daysInMonth(int year, int month) {
        switch (month) {
            case 1: case 3: case 5: case 7: case 8: case 10: case 12: return 31;
            case 4: case 6: case 9: case 11: return 30;
            case 2: return isLeap(year) ? 29 : 28;
            default: return 0;
        }
    }

    private static boolean isLeap(int year) {
        return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    }

    private static int digits(String s, int from, int to) {
        if (to > s.length()) return -1;
        int v = 0;
        for (int i = from; i < to; i++) {
            char ch = s.charAt(i);
            if (ch < '0' || ch > '9') return -1;
            v = v * 10 + (ch - '0');
        }
        return v;
    }

    // ================================================================== notify

    public boolean notify(String title, String text) {
        if (ctx() == null) return false;
        NotificationManager nm = (NotificationManager) ctx().getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return false;
        try {
            if (!nm.areNotificationsEnabled()) return false;
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕（拿不到开关状态时按「开着」继续试发）。
            warn("areNotificationsEnabled", t);
        }
        try {
            String channelId = CHANNEL_ID;
            if (Build.VERSION.SDK_INT >= 26) {
                Api26.ensureChannel(ctx(), nm, CHANNEL_ID);
            } else {
                channelId = null;
            }
            Notification.Builder b = new Notification.Builder(ctx());
            b.setSmallIcon(android.R.drawable.ic_dialog_info);
            b.setContentTitle(title == null ? "model-hub" : title);
            b.setContentText(text == null ? "" : text);
            b.setStyle(new Notification.BigTextStyle().bigText(text == null ? "" : text));
            b.setAutoCancel(true);
            if (channelId != null) Api26.applyChannel(b, channelId);
            nm.notify(NOTIFY_ID + (notifySeq++ % NOTIFY_SLOTS), b.build());
            return true;
        } catch (Throwable t) {
            // R4-P3-12：静默收口也要留痕。
            warn("notify", t);
            return false;
        }
    }

    /** API 26 才有的通知渠道；单独放嵌套类，旧系统不加载。 */
    private static final class Api26 {
        static void ensureChannel(Context context, NotificationManager nm, String id) {
            try {
                NotificationChannel ch = new NotificationChannel(id, "手机操控", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("model-hub 手机操控的确认与交还通知");
                nm.createNotificationChannel(ch);
            } catch (Throwable t) {
                // R4-P3-12：静默收口也要留痕。
                warn("ensureChannel", t);
            }
        }

        static void applyChannel(Notification.Builder b, String id) {
            try { b.setChannelId(id); } catch (Throwable t) {
                // R4-P3-12：静默收口也要留痕。
                warn("applyChannel", t);
            }
        }
    }

    // ================================================================== clipboard

    public String clipboard(String op, String text) {
        if (ctx() == null) return null;
        final boolean set = "set".equals(op);
        final AtomicReference<String> result = new AtomicReference<String>();
        final CountDownLatch latch = new CountDownLatch(1);
        Runnable job = new Runnable() {
            public void run() {
                try {
                    ClipboardManager cm = (ClipboardManager) ctx().getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm == null) { result.set(null); return; }
                    if (set) {
                        cm.setPrimaryClip(ClipData.newPlainText("model-hub", text == null ? "" : text));
                        result.set("已写入剪贴板（" + (text == null ? 0 : text.length()) + " 字）。");
                    } else {
                        if (!cm.hasPrimaryClip()) { result.set("剪贴板是空的。"); return; }
                        ClipData clip = cm.getPrimaryClip();
                        if (clip == null || clip.getItemCount() == 0) { result.set("剪贴板是空的。"); return; }
                        CharSequence cs = clip.getItemAt(0).coerceToText(ctx());
                        String s = cs == null ? "" : cs.toString();
                        if (s.length() > CLIPBOARD_PREVIEW) s = s.substring(0, CLIPBOARD_PREVIEW) + "…（已截断）";
                        result.set("剪贴板内容：" + s);
                    }
                } catch (Throwable t) {
                    // R4-P3-12：静默收口也要留痕（读不到剪贴板时按「没有内容」处理）。
                    warn("clipboard", t);
                    result.set(null);
                } finally {
                    latch.countDown();
                }
            }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            job.run();
        } else {
            new Handler(Looper.getMainLooper()).post(job);
            try {
                latch.await(CLIPBOARD_WAIT_MS, TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return null;
            }
        }
        return result.get();
    }

    // ================================================================== shell

    public String shell(String command, long timeoutMs) {
        return "本机没有开启 Shell 授权（v1 不提供 Shizuku / root / 无线 ADB 通道），命令没有执行。请手动在手机上完成。";
    }

    // ================================================================== 小工具

    private static String str(Object v) {
        if (!(v instanceof String)) return null;
        String s = ((String) v).trim();
        return s.isEmpty() ? null : s;
    }

    private static int intOf(Object v, int fallback) {
        if (v instanceof Long) return ((Long) v).intValue();
        if (v instanceof Integer) return ((Integer) v).intValue();
        if (v instanceof Double) return (int) Math.round(((Double) v).doubleValue());
        if (v instanceof String) {
            try { return Integer.parseInt(((String) v).trim()); } catch (NumberFormatException e) { return fallback; }
        }
        return fallback;
    }

    private static Double dbl(Object v) {
        if (v instanceof Number) return Double.valueOf(((Number) v).doubleValue());
        if (v instanceof String) {
            try { return Double.valueOf(((String) v).trim()); } catch (NumberFormatException e) { return null; }
        }
        return null;
    }

    private static boolean boolOf(Object v, boolean fallback) {
        if (v instanceof Boolean) return ((Boolean) v).booleanValue();
        if (v instanceof Number) return ((Number) v).doubleValue() != 0;
        if (v instanceof String) {
            String s = ((String) v).trim().toLowerCase();
            if (s.equals("true") || s.equals("1") || s.equals("yes")) return true;
            if (s.equals("false") || s.equals("0") || s.equals("no")) return false;
        }
        return fallback;
    }

    private static String encode(String s) {
        if (s == null) return "";
        try {
            return java.net.URLEncoder.encode(s, "UTF-8");
        } catch (Throwable t) {
            warn("encode", t);
            return s.replace(" ", "%20");
        }
    }

    /** R4-P3-12：静默 catch 也要留痕（android.jar 里 Log 是桩，所以自己兜住）。 */
    private static void warn(String where, Throwable t) {
        try {
            android.util.Log.w("ModelHub", where + ": " + (t == null ? "unknown" : t.getClass().getSimpleName()));
        } catch (Throwable ignored) {
            // 离线冒烟 / Log 不可用时不做任何事。
        }
    }
}
