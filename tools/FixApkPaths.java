import java.io.*;
import java.util.*;
import java.util.zip.*;

/**
 * Fix Windows backslashes in APK paths and strictly store resources.arsc & images
 * with true ZIP Method 0 (ZipEntry.STORED) required by Android 11+ PackageManager.
 */
public class FixApkPaths {
    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    private static void writeEntry(ZipOutputStream zo, String name, byte[] data, boolean stored) throws IOException {
        ZipEntry ze = new ZipEntry(name);
        ze.setTime(315532800000L); // 1980-01-01
        if (stored) {
            ze.setMethod(ZipEntry.STORED);
            ze.setSize(data.length);
            ze.setCompressedSize(data.length);
            CRC32 crc = new CRC32();
            crc.update(data);
            ze.setCrc(crc.getValue());
        } else {
            ze.setMethod(ZipEntry.DEFLATED);
        }
        zo.putNextEntry(ze);
        zo.write(data);
        zo.closeEntry();
    }

    public static void main(String[] args) throws Exception {
        String srcApk = args[0];
        String dexFile = args[1];
        String dstApk = args[2];
        try (ZipFile zf = new ZipFile(srcApk);
             ZipOutputStream zo = new ZipOutputStream(new FileOutputStream(dstApk))) {
            Enumeration<? extends ZipEntry> en = zf.entries();
            while (en.hasMoreElements()) {
                ZipEntry e = en.nextElement();
                String name = e.getName().replace('\\', '/');
                if (name.endsWith("/") || name.equals("classes.dex")) continue;
                byte[] data;
                try (InputStream is = zf.getInputStream(e)) {
                    data = readAll(is);
                }
                boolean stored = name.equals("resources.arsc") || name.endsWith(".png")
                    || name.endsWith(".webp") || name.endsWith(".jpg") || name.endsWith(".woff2");
                writeEntry(zo, name, data, stored);
            }
            byte[] dexData;
            try (InputStream dis = new FileInputStream(dexFile)) {
                dexData = readAll(dis);
            }
            writeEntry(zo, "classes.dex", dexData, false);
        }
    }
}
