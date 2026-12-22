package app.modelhub;

import java.util.Arrays;

/** Compare PackageManager metadata after verifying the downloaded bytes. */
final class ApkIdentity {
    private ApkIdentity() {}

    static String problem(String installed, int current, Object[] signers,
                          String candidate, int code, String name, Object[] signatures,
                          int expectedCode, String expectedName) {
        String reason;
        if (candidate == null) reason = "系统无法解析安装包，请重新下载";
        else if (!installed.equals(candidate)) reason = "安装包包名不符，请检查更新渠道";
        else if (code <= current) reason = "安装包版本未高于当前版本，请重新检查更新";
        else if ((expectedCode > 0 && code != expectedCode) || !expectedName.equals(name))
            reason = "安装包版本与更新清单不符，请重新检查更新";
        else if (signers == null || signers.length == 0 || signatures == null || signatures.length == 0)
            reason = "无法核验安装包签名，请勿卸载原应用";
        else if (!Arrays.equals(signers, signatures)) reason = "安装包签名与当前应用不符，请勿卸载原应用";
        else return null;
        return reason + "。已取消更新，当前版本和本机存档未改动";
    }
}
