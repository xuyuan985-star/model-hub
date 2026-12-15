package app.modelhub.phone.a11y;

import app.modelhub.PhoneContracts;

/** 判断一个窗口根节点里有没有"可用内容"。纯 Java。 */
public final class WindowContent {
    private WindowContent() {}

    public enum RootGap { FRONT, PARTIAL }

    /** 还没读到任何可用窗口时，前台窗口读不到内容就是"整屏读不到"。 */
    public static RootGap rootGap(int readableWindows) {
        return readableWindows == 0 ? RootGap.FRONT : RootGap.PARTIAL;
    }

    public static boolean unavailable(boolean hidden, boolean unreadable, int windows) {
        return hidden || unreadable || windows == 0;
    }

    public static boolean usable(PhoneContracts.UiNode root) {
        if (root == null) return false;
        if (root.bounds == null || root.bounds.isEmpty()) {
            for (int i = 0; i < root.children.size(); i++) {
                if (usable(root.children.get(i))) return true;
            }
            return false;
        }
        if (!ScreenText.isBlank(root.text) || !ScreenText.isBlank(root.desc) || !ScreenText.isBlank(root.hint)) return true;
        if (root.clickable || root.longClickable || root.editable || root.scrollable || root.checkable) return true;
        if (root.rangeCurrent != null) return true;
        for (int i = 0; i < root.children.size(); i++) {
            if (usable(root.children.get(i))) return true;
        }
        String className = root.className == null ? "" : root.className;
        String cls = className.substring(className.lastIndexOf('.') + 1);
        if (!root.children.isEmpty()
                || cls.isEmpty()
                || "View".equals(cls)
                || "ViewGroup".equals(cls)
                || "DecorView".equals(cls)
                || "ComposeView".equals(cls)
                || "AndroidComposeView".equals(cls)
                || cls.endsWith("Layout")) {
            return false;
        }
        if (cls.endsWith("SurfaceView") || "TextureView".equals(cls)
                || cls.endsWith("WebView") || "ImageView".equals(cls)) {
            return true;
        }
        return !className.startsWith("android.")
                && !className.startsWith("androidx.")
                && !className.startsWith("com.android.");
    }

    /** 窗口类型枚举里有输入法窗口就是键盘弹出；枚举为空（拿不到）返回 null = 未知。 */
    public static Boolean keyboardShown(int[] windowTypes, int inputMethodType) {
        if (windowTypes == null || windowTypes.length == 0) return null;
        for (int i = 0; i < windowTypes.length; i++) {
            if (windowTypes[i] == inputMethodType) return Boolean.TRUE;
        }
        return Boolean.FALSE;
    }
}
