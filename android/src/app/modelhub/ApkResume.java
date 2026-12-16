package app.modelhub;

import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Strict response rules shared by trial and release. Never overwrite a partial on HTTP 200/416. */
final class ApkResume {
    private ApkResume() {}
    private static final Pattern RANGE = Pattern.compile("bytes (\\d{1,12})-(\\d{1,12})/(\\d{1,12})");
    static final class Mismatch extends IOException {
        Mismatch(String reason) { super(reason + "。已保留进度，请检查来源，或取消下载后重试"); }
    }
    static String strongTag(String value) {
        if (value == null || value.length() > 256 || !value.matches("\"[!#-~]*\"")) return "";
        return value;
    }
    static long length(int status, long offset, long expected, long bodyLength, String contentRange,
                       String encoding, String savedETag, String responseETag) throws IOException {
        if (offset < 0 || offset > ApkDelta.LIMIT || (expected > 0 && offset >= expected))
            throw new Mismatch("本机文件长度异常");
        if (status == 416 || (offset != 0 && status == 200))
            throw new Mismatch("下载源不支持本次续传或文件已变化");
        if (status != 206 && status != 200) throw new IOException("HTTP status " + status);
        if (encoding != null && !encoding.isEmpty() && !"identity".equalsIgnoreCase(encoding))
            throw new Mismatch("下载源更改了文件编码");
        if (offset > 0 && !savedETag.isEmpty() && !savedETag.equals(strongTag(responseETag)))
            throw new Mismatch("下载源文件标识已变化");
        long total = bodyLength;
        if (status == 206) {
            Matcher range = RANGE.matcher(String.valueOf(contentRange));
            if (!range.matches() || Long.parseLong(range.group(1)) != offset)
                throw new Mismatch("下载源返回的起点不正确");
            total = Long.parseLong(range.group(3));
            if (total <= offset || Long.parseLong(range.group(2)) != total - 1 ||
                    (bodyLength >= 0 && bodyLength != total - offset))
                throw new Mismatch("下载源返回的区间不完整");
        } else if (contentRange != null) {
            throw new Mismatch("下载源返回了错误的区间");
        }
        if (total == -1) total = expected;
        if (total <= 0 || total > ApkDelta.LIMIT || (expected > 0 && expected != total))
            throw new Mismatch("文件总长度与更新记录不一致");
        return total;
    }
}
