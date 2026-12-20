package app.modelhub;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.zip.GZIPInputStream;
import java.util.zip.ZipException;

/** ld-apk-v1. Read installed bytes directly; neither unzip nor re-sign the target. */
final class ApkDelta {
    static final String FORMAT = "ld-apk-v1";
    static final long LIMIT = 900L * 1024 * 1024;
    private static final long MAGIC = 0x4c4441504b30310aL; // LDAPK01\n
    private static final int BUFFER = 65536, MAX_OPS = 131072;

    private ApkDelta() {}

    interface Progress {
        void report(long bytes) throws IOException;
    }

    static final class Invalid extends IOException {
        Invalid(String message) { super(message); }
    }

    static final class Source {
        final File apk;
        final long size;
        final String sha;

        private Source(File apk, long size, String sha) {
            this.apk = apk;
            this.size = size;
            this.sha = sha;
        }
    }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private static String hex(byte[] bytes) {
        StringBuilder s = new StringBuilder(64);
        for (byte b : bytes) {
            s.append(Character.forDigit((b & 255) >> 4, 16));
            s.append(Character.forDigit(b & 15, 16));
        }
        return s.toString();
    }

    static void verifyFull(File part, String expected, Progress progress) throws IOException {
        if (!inspect(part, progress).sha.equalsIgnoreCase(expected)) {
            part.delete();
            throw new Invalid("完整包 SHA-256 校验失败，请重新下载。当前版本和本机存档未改动");
        }
    }

    static Source inspect(File apk, Progress progress) throws IOException {
        long length = apk.length(), read = 0;
        if (length <= 0 || length > LIMIT) throw new Invalid("本机安装包大小异常，无法进行增量更新");
        MessageDigest hash = sha256();
        byte[] buffer = new byte[BUFFER];
        try (InputStream in = new FileInputStream(apk)) {
            int n;
            while ((n = in.read(buffer)) != -1) {
                hash.update(buffer, 0, n);
                read += n;
                progress.report(read);
            }
        }
        if (read != length) throw new Invalid("安装包读取不完整，请重新检查");
        return new Source(apk, length, hex(hash.digest()));
    }

    /** Destination must be a fresh staging file. Never replace the installed APK. */
    static void restore(Source base, File patch, String patchSha, File dest,
                        String targetSha, long size, Progress progress) throws IOException {
        if (size < 1 || size > LIMIT || patch.length() < 96 || patch.length() >= size ||
                !inspect(patch, n -> progress.report(0)).sha.equalsIgnoreCase(patchSha)) {
            throw new Invalid("增量包大小或校验值不符，请重新下载增量包");
        }
        if (!dest.createNewFile()) throw new IOException("暂存文件不可用");
        boolean complete = false;
        try {
            try (DataInputStream raw = new DataInputStream(new BufferedInputStream(new FileInputStream(patch), BUFFER));
                 RandomAccessFile old = new RandomAccessFile(base.apk, "r");
                 FileOutputStream file = new FileOutputStream(dest);
                 OutputStream out = new BufferedOutputStream(file, BUFFER)) {
                byte[] key = new byte[32];
                if (raw.readLong() != MAGIC || raw.readLong() != old.length() || old.length() != base.size ||
                        raw.readLong() != size) throw new Invalid("增量包格式或安装包长度不匹配");
                raw.readFully(key);
                if (!hex(key).equals(base.sha)) throw new Invalid("本机安装包与增量基线不同");
                raw.readFully(key);
                if (!hex(key).equalsIgnoreCase(targetSha)) throw new Invalid("增量包与目标版本不匹配");
                try (DataInputStream instructions = new DataInputStream(new GZIPInputStream(raw, BUFFER))) {
                    reconstruct(instructions, old, out, size, targetSha, progress);
                }
                out.flush();
                file.getFD().sync();
            }
            complete = true;
        } catch (EOFException | ZipException bad) {
            throw new Invalid("增量包损坏或不完整，请重新下载增量包");
        } finally {
            if (!complete) dest.delete();
        }
    }

    private static void reconstruct(DataInputStream in, RandomAccessFile old, OutputStream out,
                                    long size, String targetSha, Progress progress) throws IOException {
        byte[] buf = new byte[BUFFER];
        MessageDigest hash = sha256();
        long written = 0;
        int operations = 0;
        for (;;) {
            int op = in.readUnsignedByte();
            if (op == 0) break;
            if ((op != 1 && op != 2) || ++operations > MAX_OPS)
                throw new Invalid("增量包指令无效");
            long offset = op == 1 ? in.readLong() : 0;
            int count = in.readInt();
            if (count <= 0 || count > size - written ||
                    (op == 1 && (offset < 0 || offset > old.length() - count)))
                throw new Invalid("增量包数据范围异常");
            if (op == 1) old.seek(offset);
            while (count > 0) {
                int n = Math.min(count, buf.length);
                if (op == 1) old.readFully(buf, 0, n);
                else in.readFully(buf, 0, n);
                out.write(buf, 0, n);
                hash.update(buf, 0, n);
                count -= n;
                written += n;
                progress.report(written);
            }
        }
        if (written != size || in.read() != -1 || !hex(hash.digest()).equalsIgnoreCase(targetSha))
            throw new Invalid("还原的安装包校验失败，已保留当前版本");
    }
}
