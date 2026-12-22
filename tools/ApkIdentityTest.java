package app.modelhub;

public final class ApkIdentityTest {
    private static final String PKG = "app.modelhub";
    private static final String[] SAME = {"a"};

    private static void check(String pkg, int code, String name, String[] cert, String reason) {
        String result = ApkIdentity.problem(PKG, 10117, SAME, pkg, code, name, cert, 10118, "1.1.11");
        if (reason == null ? result != null : result == null || !result.contains(reason)
                || !result.contains("本机存档未改动")) throw new AssertionError(reason + " / " + result);
    }

    public static void main(String[] args) throws Exception {
        java.io.File part = java.io.File.createTempFile("update-", ".part");
        try {
            java.nio.file.Files.write(part.toPath(), new byte[]{1,2,3});
            String digest = ApkDelta.inspect(part, n -> {}).sha;
            ApkDelta.verifyFull(part, digest, n -> {});
            java.nio.file.Files.write(part.toPath(), new byte[]{1,2,4});
            try {
                ApkDelta.verifyFull(part, digest, n -> {});
                throw new AssertionError("corrupt package accepted");
            } catch (ApkDelta.Invalid expected) {
                if (part.exists() || !expected.getMessage().contains("SHA-256")) throw new AssertionError(expected);
            }
        } finally {
            java.nio.file.Files.deleteIfExists(part.toPath());
        }
        check(null, 0, null, null, "无法解析");
        check(PKG + ".trial", 10118, "1.1.11", SAME, "包名");
        check(PKG, 10117, "1.1.11", SAME, "未高于");
        check(PKG, 10116, "1.1.11", SAME, "未高于");
        check(PKG, 10119, "1.1.11", SAME, "清单");
        check(PKG, 10118, "1.1.12", SAME, "清单");
        check(PKG, 10118, "1.1.11", null, "无法核验");
        check(PKG, 10118, "1.1.11", new String[]{"b"}, "签名与当前应用不符");
        check(PKG, 10118, "1.1.11", SAME.clone(), null);
        System.out.println("PASS APK corruption and metadata: parse, channel, version, signer, same-signer hotfix");
    }
}
