package app.modelhub.phone.a11y;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import app.modelhub.PhoneContracts;

/**
 * 不替用户点、不替用户填的页面：安装器、权限控制器、各家安全中心，以及标题命中敏感词的设置页。
 * 语义照抄 dsh-Go 的 ProtectedPages.kt（只移植 isProtected / titleTexts）。
 */
public final class ProtectedPages {
    private ProtectedPages() {}

    public static final String SYSTEM_UI = "com.android.systemui";

    private static final Set<String> PACKAGES = new HashSet<String>(Arrays.asList(
            "com.android.packageinstaller",
            "com.google.android.packageinstaller",
            "com.miui.packageinstaller",
            "com.samsung.android.packageinstaller",
            "com.oplus.packageinstaller",
            "com.coloros.packageinstaller",
            "com.android.permissioncontroller",
            "com.google.android.permissioncontroller",
            "com.lbe.security.miui",
            "com.miui.securitycenter",
            "com.miui.securityadd",
            "com.coloros.securitypermission",
            "com.oplus.securitypermission",
            "com.coloros.safecenter",
            "com.oplus.safecenter",
            "com.iqoo.secure",
            "com.vivo.permissionmanager",
            "com.vivo.safecenter",
            "com.huawei.systemmanager",
            "com.hihonor.systemmanager",
            "com.huawei.securitymgr",
            "com.android.settings.intelligence"));

    private static final Set<String> SETTINGS_PACKAGES = new HashSet<String>(Arrays.asList(
            "com.android.settings",
            "com.miui.settings",
            "com.coloros.settings",
            "com.oplus.settings",
            "com.vivo.settings",
            "com.huawei.settings",
            "com.hihonor.settings",
            "com.samsung.android.settings"));

    private static final String[] TITLE_WORDS = {
            "无障碍", "辅助功能", "开发者选项", "开发人员选项", "设备管理", "权限",
            "安装未知应用", "未知来源", "安装外部来源", "特殊应用权限",
            "锁屏", "屏幕锁定", "密码", "指纹", "人脸", "生物识别", "安全", "隐私",
            "accessibility", "developer options", "device admin", "permission",
            "install unknown", "security", "privacy"};

    public static boolean isProtected(String packageName, List<String> titles) {
        if (packageName == null) return false;
        if (PACKAGES.contains(packageName)) return true;
        if (!SETTINGS_PACKAGES.contains(packageName)) return false;
        if (titles == null) return false;
        for (int i = 0; i < titles.size(); i++) {
            String title = titles.get(i);
            if (title == null || title.isEmpty()) continue;
            String lower = title.toLowerCase(Locale.ROOT);
            for (int k = 0; k < TITLE_WORDS.length; k++) {
                if (lower.contains(TITLE_WORDS[k])) return true;
            }
        }
        return false;
    }

    /** 页面顶部那几行标题文字；可滚容器里的行不算。 */
    public static List<String> titleTexts(PhoneContracts.UiNode root, int screenHeight) {
        List<String> out = new ArrayList<String>();
        walk(root, false, screenHeight, out, 8);
        return out;
    }

    private static void walk(PhoneContracts.UiNode node, boolean inScroll, int screenHeight,
                             List<String> out, int limit) {
        if (node == null || out.size() >= limit) return;
        String text = !ScreenText.isBlank(node.text) ? node.text : node.desc;
        if (!ScreenText.isBlank(text) && !node.editable && node.bounds != null) {
            int cy = node.bounds.centerY();
            boolean hit = (node.heading && cy < screenHeight * 0.3) || (!inScroll && cy < screenHeight * 0.2);
            if (hit) out.add(text.trim());
        }
        boolean nextScroll = inScroll || node.scrollable;
        for (int i = 0; i < node.children.size(); i++) {
            if (out.size() >= limit) return;
            walk(node.children.get(i), nextScroll, screenHeight, out, limit);
        }
    }
}
