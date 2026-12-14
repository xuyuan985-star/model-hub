package app.modelhub.phone.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/**
 * 工具层的落盘口：策略、技能、记录都走这里。接口是纯 Java，冒烟用内存实现，
 * 真机用文件实现（或由 MainActivity 适配到 app.modelhub.Store）。
 */
public interface PhoneStore {
    /** 单文件上限：1 MiB。超过就拒写，不做截断。 */
    long MAX_FILE_BYTES = 1024L * 1024L;
    /** 整个目录总上限：8 MiB。超过就拒写。 */
    long MAX_TOTAL_BYTES = 8L * 1024L * 1024L;

    String read(String name);

    boolean write(String name, String text);

    boolean delete(String name);

    /** 内存实现（冒烟 / 首次启动）。 */
    final class Memory implements PhoneStore {
        private final Map<String, String> map = new HashMap<String, String>();
        private volatile String lastError;

        public synchronized String read(String name) { return map.get(name); }

        public synchronized boolean write(String name, String text) {
            byte[] data = utf8(text);
            if (data.length > MAX_FILE_BYTES) {
                lastError = "「" + name + "」有 " + data.length + " 字节，超过单文件上限 " + MAX_FILE_BYTES + "，已拒绝写入。";
                return false;
            }
            long others = 0L;
            for (Map.Entry<String, String> e : map.entrySet()) {
                if (e.getKey().equals(name)) continue;
                others += utf8(e.getValue()).length;
            }
            if (others + data.length > MAX_TOTAL_BYTES) {
                lastError = "手机数据已用 " + others + " 字节，再写「" + name + "」会超过总上限 " + MAX_TOTAL_BYTES + "，已拒绝写入。";
                return false;
            }
            map.put(name, text);
            lastError = null;
            return true;
        }

        public synchronized boolean delete(String name) { map.remove(name); return true; }

        /** 最近一次 write 被拒的原因（成功或没写过为 null）。 */
        public String lastError() { return lastError; }

        private static byte[] utf8(String text) {
            if (text == null) return new byte[0];
            try {
                return text.getBytes("UTF-8");
            } catch (java.io.UnsupportedEncodingException e) {
                return text.getBytes();
            }
        }
    }

    /** 文件实现：每个 name 一个文件，名字不合法的直接忽略。 */
    final class Files implements PhoneStore {
        private final File dir;
        private volatile String lastError;
        /** 临时文件序号：同一个名字并发写时不再共用一个 tmp。 */
        private long tmpSeq;

        public Files(File dir) { this.dir = dir; }

        /** 最近一次 read / write 被拒的原因（成功为 null）。 */
        public String lastError() { return lastError; }

        private File file(String name) {
            if (name == null || !name.matches("[A-Za-z0-9._-]{1,80}") || name.startsWith(".")) return null;
            return new File(dir, name);
        }

        public synchronized String read(String name) {
            File f = file(name);
            if (f == null || !f.isFile()) return null;
            // 超大文件不读进内存：可能是被改坏的残留，宁可当作没有
            if (f.length() > MAX_FILE_BYTES) {
                lastError = "「" + name + "」有 " + f.length() + " 字节，超过单文件上限 " + MAX_FILE_BYTES + "，已放弃读取。";
                return null;
            }
            FileInputStream in = null;
            try {
                in = new FileInputStream(f);
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                lastError = null;
                return new String(out.toByteArray(), "UTF-8");
            } catch (IOException e) {
                lastError = "读取「" + name + "」失败：" + e.getMessage();
                return null;
            } finally {
                if (in != null) try { in.close(); } catch (IOException e) { /* ignore */ }
            }
        }

        public synchronized boolean write(String name, String text) {
            File f = file(name);
            if (f == null) {
                lastError = "文件名不合法：" + name;
                return false;
            }
            byte[] data;
            try {
                data = text == null ? new byte[0] : text.getBytes("UTF-8");
            } catch (IOException e) {
                lastError = "编码失败：" + name;
                return false;
            }
            if (data.length > MAX_FILE_BYTES) {
                lastError = "「" + name + "」有 " + data.length + " 字节，超过单文件上限 " + MAX_FILE_BYTES + "，已拒绝写入。";
                return false;
            }
            if (!dir.isDirectory() && !dir.mkdirs()) {
                lastError = "存储目录不可用：" + dir;
                return false;
            }
            long others = 0L;
            File[] list = dir.listFiles();
            if (list != null) {
                for (int i = 0; i < list.length; i++) {
                    File x = list[i];
                    if (x == null || !x.isFile()) continue;
                    String n = x.getName();
                    if (n.equals(name) || n.startsWith("tmp-") || n.startsWith("bak-")) continue;
                    others += x.length();
                }
            }
            if (others + data.length > MAX_TOTAL_BYTES) {
                lastError = "手机数据已用 " + others + " 字节，再写「" + name + "」会超过总上限 " + MAX_TOTAL_BYTES
                        + "，已拒绝写入。请先删除不用的技能或记录。";
                return false;
            }
            // 原子写：先写临时文件再改名；旧文件先挪到 bak，改名失败就原样回滚，
            // 任何一步失败都不会出现「旧文件已删、新文件也没了」的数据丢失。
            long seq = ++tmpSeq;
            String tag = "-" + Thread.currentThread().getId() + "-" + seq;
            File tmp = new File(dir, "tmp-" + name + tag);
            File bak = new File(dir, "bak-" + name + tag);
            FileOutputStream out = null;
            boolean moved = false;
            try {
                out = new FileOutputStream(tmp);
                out.write(data);
                out.getFD().sync();
                out.close();
                out = null;
                boolean hadOld = f.exists();
                if (hadOld && !f.renameTo(bak)) {
                    tmp.delete();
                    lastError = "覆盖旧文件失败：" + name;
                    return false;
                }
                moved = hadOld;
                if (!tmp.renameTo(f)) {
                    tmp.delete();
                    if (moved && !bak.renameTo(f)) {
                        lastError = "保存失败，且旧内容未能恢复：" + name;
                    } else {
                        lastError = "保存失败：" + name;
                    }
                    return false;
                }
                if (moved) bak.delete();
                lastError = null;
                return true;
            } catch (IOException e) {
                tmp.delete();
                if (moved && bak.exists() && !f.exists()) bak.renameTo(f);
                lastError = "写入「" + name + "」失败：" + e.getMessage();
                return false;
            } finally {
                if (out != null) try { out.close(); } catch (IOException e) { /* ignore */ }
            }
        }

        public synchronized boolean delete(String name) {
            File f = file(name);
            return f != null && f.delete();
        }
    }
}
