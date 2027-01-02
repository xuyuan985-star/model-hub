package app.modelhub;

import java.io.IOException;
import java.io.EOFException;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Strict response rules shared by trial and release. Never overwrite a partial on HTTP 200/416. */
final class ApkResume {
    private ApkResume() {}
    private static final Pattern RANGE = Pattern.compile("bytes (\\d{1,12})-(\\d{1,12})/(\\d{1,12})");
    static final class Mismatch extends IOException {
        Mismatch(String reason) { super(reason + "。已保留进度，请检查来源，或取消下载后重试"); }
    }
    /** One public GET retry per pass. Resume a working line immediately if it
     * broke mid-body. Cold timeouts yield to other sources before retrying.
     * A bad response describes one mirror, never a license to reset the file. */
    static final class Sources {
        private final int count;
        private boolean retryAllowed;
        private int cursor, immediate=-1, lastChance=-1;
        private Mismatch rejected;
        private boolean interrupted;

        Sources(int count, boolean trial) {
            this.count=count;
            retryAllowed=!trial;
        }
        int next() {
            if (immediate>=0) {
                int line=immediate;
                immediate=-1;
                return line;
            }
            if (cursor<count) return cursor++;
            if (!retryAllowed) return -1;
            retryAllowed=false;
            return lastChance;
        }
        void failed(int line, boolean advanced, Exception failure) {
            if (failure instanceof Mismatch) {
                rejected=(Mismatch)failure;
                return;
            }
            interrupted=true;
            if (!retryAllowed || !(failure instanceof SocketTimeoutException ||
                    failure instanceof SocketException || failure instanceof EOFException)) return;
            if (advanced) {
                immediate=line;
                retryAllowed=false;
            } else if (lastChance<0) lastChance=line;
        }
        boolean recoverable() { return interrupted; }
        String failure(boolean delta) {
            if (!interrupted && rejected!=null) return rejected.getMessage();
            return delta ? "增量下载中断，请检查连接后继续。未下载完整包" : "下载中断，请检查连接后继续";
        }
    }

    static void configure(HttpURLConnection c, long offset, String etag) {
        c.setUseCaches(false);
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(8000);
        c.setReadTimeout(15000);
        c.setRequestProperty("User-Agent","ModelHub-Android");
        c.setRequestProperty("Accept-Encoding","identity");
        if (offset>0) {
            c.setRequestProperty("Range","bytes="+offset+"-");
            if (!etag.isEmpty()) c.setRequestProperty("If-Range",etag);
        }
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
        if (status>=400 && status<500 && status!=408)
            throw new Mismatch("下载源暂时无法提供更新文件（HTTP " + status + "）");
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
