package app.modelhub;

import java.util.regex.Pattern;

/**
 * SEC-03：更新包的下载与安装闸。
 *
 * - 只允许 https；每一跳重定向都要重新过一遍（http 一律中止，内网地址一律中止）。
 * - 算出来的 SHA-256 必须等于网页层传下来的期望值；期望值缺失 / 格式不对同样拒装。
 *
 * 纯 Java，不碰 Android 类型，冒烟可以直接断言。
 */
public final class ApkGuard {
    private ApkGuard() {}

    private static final Pattern SHA256 = Pattern.compile("[0-9a-fA-F]{64}");

    /**
     * P3-12：失败点留痕（原来 catch 里静默吞掉）。
     * 用反射取 android.util.Log：本文件保持「纯 Java、不 import android」，桌面冒烟里它是抛 "Stub!" 的桩，
     * 整段 try/catch 包住，绝不影响判定结果。
     */
    private static void warn(String message) {
        try {
            Class<?> log = Class.forName("android.util.Log");
            log.getMethod("w", String.class, String.class).invoke(null, "ModelHub", message);
        } catch (Throwable ignored) {
        }
    }


    /** 期望摘要是否合法（64 位十六进制）。null / 空 / 长度不对都算缺失。 */
    public static boolean shaOk(String wantSha) {
        return wantSha != null && SHA256.matcher(wantSha.trim()).matches();
    }

    /** 下载地址（含每一次重定向的目标）是否可接受；null 表示放行。 */
    public static String urlProblem(String url) {
        if (url == null || url.trim().isEmpty()) return "更新包地址为空，已拒绝";
        String u = url.trim();
        if (!u.regionMatches(true, 0, "https://", 0, 8)) return "更新包只能用 https 下载，已拒绝";
        java.net.URI uri;
        try {
            uri = new java.net.URI(u);
        } catch (Exception e) {
            warn("ApkGuard urlProblem: " + e);
            return "更新包地址格式不对，已拒绝";
        }
        String host = uri.getHost();
        if (host == null || host.trim().isEmpty()) return "更新包地址缺少主机名，已拒绝";
        if (u.indexOf('@') >= 0) return "更新包地址里不能带账号密码，已拒绝";
        if (Http.isPrivateAddress(host)) return "更新包地址指向内网，已中止";
        return null;
    }

    /**
     * P2-5：字面地址过闸之后再解析一次，DNS 把域名指向内网就拒。
     *
     * urlProblem 只看字面量（2130706433 / 127.1 / 0x7f.1 这类写法由 Http.isPrivateAddress 归一化后拦掉），
     * 解析结果要在这里再过一遍。解析不了不拦，交给下载自己报错。
     */
    public static String resolvedProblem(String url) {
        if (url == null || url.trim().isEmpty()) return null;
        try {
            java.net.URI uri = new java.net.URI(url.trim());
            String host = uri.getHost();
            if (host == null || host.trim().isEmpty()) return null;
            java.net.InetAddress[] all = java.net.InetAddress.getAllByName(host);
            for (int i = 0; i < all.length; i++) {
                String ip = all[i].getHostAddress();
                if (Http.isPrivateAddress(ip)) return "更新包地址解析到内网地址 " + ip + "，已中止";
            }
        } catch (Exception e) {
            warn("ApkGuard resolvedProblem: " + e);
            /* 解析不了就不在这里拦 */
        }
        return null;
    }

    /** 期望摘要缺失 / 格式不对时的可执行说明；合法返回 null。 */
    public static String shaProblem(String wantSha) {
        if (!shaOk(wantSha)) return "更新包缺少 SHA-256 期望值，已拒绝（为防镜像篡改，只安装带校验值的更新包）";
        return null;
    }

    /** 实际摘要与期望值是否一致（大小写不敏感）。 */
    public static boolean digestMatches(String computed, String wantSha) {
        if (!shaOk(wantSha) || computed == null) return false;
        return computed.trim().equalsIgnoreCase(wantSha.trim());
    }

    /** 文件的 SHA-256（64 位小写 hex）。读不到就抛 IOException。 */
    public static String digestOf(java.io.File f) throws java.io.IOException {
        java.security.MessageDigest md;
        try {
            md = java.security.MessageDigest.getInstance("SHA-256");
        } catch (java.security.NoSuchAlgorithmException e) {
            warn("ApkGuard digestOf: " + e);
            throw new java.io.IOException("这台设备算不出 SHA-256，已拒绝安装");
        }
        java.io.FileInputStream in = new java.io.FileInputStream(f);
        try {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        } finally {
            in.close();
        }
        return hex(md.digest());
    }

    /**
     * 安装前的最后一道闸。返回 null 表示可以装；返回文案表示拒装，并且**已经把包删掉**。
     * 期望值缺失 / 格式不对 / 摘要不一致，一律删包 —— 绝不留下一个能装的包。
     */
    public static String verifyFile(java.io.File f, String wantSha) {
        if (f == null || !f.exists()) return "还没有下载好";
        String sp = shaProblem(wantSha);
        if (sp != null) {
            try { f.delete(); } catch (Exception ignored) { warn("ApkGuard verifyFile: " + ignored); }
            return sp;
        }
        String digest;
        try {
            digest = digestOf(f);
        } catch (Exception e) {
            warn("ApkGuard verifyFile: " + e);
            try { f.delete(); } catch (Exception ignored) { warn("ApkGuard verifyFile: " + ignored); }
            return "安装包读不出来，已删除";
        }
        if (!digestMatches(digest, wantSha)) {
            try { f.delete(); } catch (Exception ignored) { warn("ApkGuard verifyFile: " + ignored); }
            return "安装包校验不一致（期望 " + wantSha.trim().substring(0, 12) + "…，实际 "
                    + digest.substring(0, Math.min(12, digest.length())) + "…），已删除";
        }
        return null;
    }

    /** 摘要字节 → 64 位小写 hex。 */
    public static String hex(byte[] digest) {
        if (digest == null) return "";
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (int i = 0; i < digest.length; i++) {
            int b = digest[i] & 0xff;
            sb.append(Character.forDigit(b >> 4, 16)).append(Character.forDigit(b & 0x0f, 16));
        }
        return sb.toString();
    }
}
