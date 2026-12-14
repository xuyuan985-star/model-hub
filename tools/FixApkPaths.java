import java.io.*;
import java.util.*;
import java.util.zip.*;

/**
 * 把 aapt2 在 Windows 上打出的反斜杠路径修成正斜杠（安卓只认 /），并保证必须 STORED 的条目
 * 走真正的 ZIP Method 0（ZipEntry.STORED）：resources.arsc（Android 11+ PackageManager 要求）、
 * 图片、.so（16KB 页设备加载要求，配合 zipalign -f -P 16 4）以及 .gguf（t52 随包预置的端侧模型）。
 *
 * 与 tools/fix-apk-paths.py 同口径（构建链路实际跑的是那个 Python 版，本类只在别处被引用）。
 * 关键点：全程流式读写，**不把条目整块读进内存** —— 预置模型有 491 MB，整块 readAll 会吃满内存。
 * STORED 条目必须先知道 size + CRC 才能 putNextEntry，所以第一遍流式算 CRC，第二遍流式拷贝。
 */
public class FixApkPaths {
    private static final int CHUNK = 1024 * 1024;

    /** 流式算长度 + CRC（STORED 条目写之前必须先有这两个值），不缓存数据。 */
    private static long[] sizeAndCrc(InputStream in) throws IOException {
        CRC32 crc = new CRC32();
        byte[] buf = new byte[CHUNK];
        long size = 0;
        int n;
        while ((n = in.read(buf)) >= 0) {
            crc.update(buf, 0, n);
            size += n;
        }
        return new long[] { size, crc.getValue() };
    }

    /** 流式拷贝 entry 正文（1 MiB 分块）。 */
    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[CHUNK];
        int n;
        while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
    }

    private static boolean mustStore(String name) {
        return name.equals("resources.arsc")
            || name.endsWith(".png")
            || name.endsWith(".so")
            // .gguf（t52）：随包预置模型靠 aapt2 link -0 gguf 保持不压缩，重打包时压回 DEFLATE
            // 会让 noCompress 白加（功能不崩，但 openFd() 拿不到长度、首次落盘更慢更占内存）。
            || name.endsWith(".gguf")
            || name.endsWith(".webp") || name.endsWith(".jpg") || name.endsWith(".woff2");
    }

    private static void writeEntry(ZipOutputStream zo, ZipFile zf, ZipEntry src, String name, boolean stored)
            throws IOException {
        ZipEntry ze = new ZipEntry(name);
        ze.setTime(315532800000L); // 1980-01-01
        if (stored) {
            long[] sc;
            try (InputStream is = zf.getInputStream(src)) {
                sc = sizeAndCrc(is);
            }
            ze.setMethod(ZipEntry.STORED);
            ze.setSize(sc[0]);
            ze.setCompressedSize(sc[0]);
            ze.setCrc(sc[1]);
        } else {
            ze.setMethod(ZipEntry.DEFLATED);
        }
        zo.putNextEntry(ze);
        try (InputStream is = zf.getInputStream(src)) {
            copy(is, zo);
        }
        zo.closeEntry();
    }

    public static void main(String[] args) throws Exception {
        String srcApk = args[0];
        String dexFile = args[1];
        String dstApk = args[2];
        List<String> storedModels = new ArrayList<>();
        int written = 0;
        try (ZipFile zf = new ZipFile(srcApk);
             ZipOutputStream zo = new ZipOutputStream(new FileOutputStream(dstApk))) {
            Enumeration<? extends ZipEntry> en = zf.entries();
            while (en.hasMoreElements()) {
                ZipEntry e = en.nextElement();
                String name = e.getName().replace('\\', '/');
                if (name.endsWith("/") || name.equals("classes.dex")) continue;
                boolean stored = mustStore(name);
                writeEntry(zo, zf, e, name, stored);
                if (stored && name.endsWith(".gguf")) storedModels.add(name);
                written++;
            }
            // classes.dex 走 DEFLATED（dex 本身可压，PackageManager 不要求 STORED）
            ZipEntry dex = new ZipEntry("classes.dex");
            dex.setTime(315532800000L);
            dex.setMethod(ZipEntry.DEFLATED);
            zo.putNextEntry(dex);
            try (InputStream dis = new FileInputStream(dexFile)) {
                copy(dis, zo);
            }
            zo.closeEntry();
            written++;
        }

        // 只查元数据（不读正文）：确认该 STORED 的没被悄悄压回去、条目数没丢。
        int readBack;
        try (ZipFile zc = new ZipFile(dstApk)) {
            readBack = zc.size();
            Enumeration<? extends ZipEntry> en = zc.entries();
            while (en.hasMoreElements()) {
                ZipEntry e = en.nextElement();
                String name = e.getName().replace('\\', '/');
                if (mustStore(name) && e.getMethod() != ZipEntry.STORED) {
                    System.err.println("[fix] 失败：" + name + " 应为 STORED，实际 method=" + e.getMethod());
                    System.exit(1);
                }
            }
        }
        if (readBack != written) {
            System.err.println("[fix] 失败：条目数对不上（写出 " + written + "，读回 " + readBack + "）");
            System.exit(1);
        }
        if (!storedModels.isEmpty()) {
            System.out.println("[fix] 未压缩模型条目：" + String.join(", ", storedModels));
        }
        System.out.println("[fix] ok: " + written + " entries");
    }
}
