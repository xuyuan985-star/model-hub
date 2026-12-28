package app.modelhub;

import android.content.Context;
import android.os.Build;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** 本地文件缓存 + 用 Android 硬件密钥库加密保存的 API 密钥。密钥原文只在联网那一刻出现在原生层。 */
public class Store implements CardRestore.Files {
    /** 旧密钥别名：没有「设备已解锁」约束，老密钥继续用它解密，不动、不删、不迁移。 */
    private static final String KEY_ALIAS = "modelhub_secret_key";
    /** 新密钥别名：新写入的密钥用它加密，密钥只在设备已解锁时可用。 */
    private static final String KEY_ALIAS_V2 = "modelhub_secret_key_v2";
    /** 存储值前缀：v2:<iv>:<ct>。没有前缀的是旧格式 <iv>:<ct>。 */
    private static final String V2_TAG = "v2";
    /** 普通文件上限 1 MiB，两份大型行情快照各 4 MiB。 */
    public static final long MAX_FILE_BYTES = 1024L * 1024L;
    static final int MAX_SNAPSHOT_BYTES = 4 << 20;
    /** 所有普通缓存合计 8 MiB。会话、模型和接口配置共用的 chat.json 单独计量。 */
    public static final long MAX_TOTAL_BYTES = 8L * 1024L * 1024L;
    private static final String CHAT = "chat.json";
    static final int MAX_CHAT_BYTES = 16 << 20;

    private final File dir;
    private final SharedPreferences prefs;

    public Store(Context c) {
        this(new File(c.getFilesDir(), "data"), c.getSharedPreferences("secrets", Context.MODE_PRIVATE));
    }

    Store(File dataDir, SharedPreferences secrets) {
        dir = dataDir;
        dir.mkdirs();
        prefs = secrets;
    }

    File studioDirectory() { return new File(dir.getParentFile(), "studio"); }

    CardRestore cardRestore() { return new CardRestore(dir, this, File::renameTo); }

    private File file(String name) {
        // 只允许简单文件名，防止网页传入 ../ 之类逃出数据目录
        if (name == null || !name.matches("[A-Za-z0-9._-]{1,80}") || name.startsWith(".")) {
            throw new IllegalArgumentException("bad name");
        }
        return new File(dir, name);
    }

    /**
     * P3-12：失败点留痕（原来 catch 里静默吞掉）。
     * 整段 try/catch 包住：桌面冒烟里 android.util.Log 是抛 "Stub!" 的桩，绝不能影响判定结果。
     */
    private static void warn(String message) {
        try {
            android.util.Log.w("ModelHub", message);
        } catch (Throwable ignored) {
        }
    }


    private static int fileLimit(String name) {
        if (CHAT.equals(name)) return MAX_CHAT_BYTES;
        return "prices.json".equals(name) || "aa.json".equals(name)
                ? MAX_SNAPSHOT_BYTES : (int) MAX_FILE_BYTES;
    }

    /** 按实际读到的解压后字节数限流，超限时不返回截断的 JSON。调用方关闭流。 */
    static String readUtf8(InputStream in, int limit) throws IOException {
        int hint = Math.min(limit, Math.max(32, in.available()));
        ByteArrayOutputStream out = new ByteArrayOutputStream(hint);
        byte[] buf = new byte[Math.min(65536, Math.max(4096, hint))];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (n > limit - out.size()) return null;
            out.write(buf, 0, n);
        }
        return out.toString("UTF-8");
    }

    public synchronized String read(String name) {
        try {
            File f = file(name);
            // A process killed between the two renames still has a complete previous chat.
            if (CHAT.equals(name) && !f.exists()) {
                File backup = new File(dir, CHAT + ".bak");
                if (backup.isFile() && !backup.renameTo(f)) f = backup;
            }
            if (!f.exists()) return null;
            // P3-1：读也有上限，超限直接当没有（网页层拿不到半个文件）
            int limit = fileLimit(name);
            if (f.length() > limit) return null;
            try (FileInputStream in = new FileInputStream(f)) {
                return readUtf8(in, limit);
            }
        } catch (Exception e) {
            warn("Store read: " + e);
            return null;
        }
    }

    /**
     * 原子写：tmp 落盘 + fsync → 旧文件改名为 .bak → tmp 改名顶上 → 成功删 .bak。
     *
     * 旧实现是「先 delete 再 renameTo」，rename 一失败旧数据就没了（P2-7）。
     * 现在任何一步失败旧文件都还在；顶替失败会从 .bak 回滚。
     * 单文件按 fileLimit 限制。聊天记录不挤占普通缓存和草稿的空间。
     */
    public synchronized boolean write(String name, String text) {
        File tmp = null;
        File bak = null;
        boolean hadOld = false;
        try {
            if (text == null) return false;
            File f = file(name);
            if (text.length() > fileLimit(name)) return false;
            byte[] data = text.getBytes(StandardCharsets.UTF_8);
            if (data.length > fileLimit(name)) return false;
            long old = f.exists() ? f.length() : 0L;
            if (!CHAT.equals(name) && totalSize() - file(CHAT).length() - old + data.length > MAX_TOTAL_BYTES) return false;
            // P2-7：tmp 名必须唯一。两个线程 / 两次写共用一个 tmp 名时，后一个会覆盖前一个正在 fsync 的文件，
            // 顶替失败的回滚链就可能把半截内容 rename 成正式文件。
            tmp = new File(dir, name + ".tmp-" + System.nanoTime());
            FileOutputStream out = new FileOutputStream(tmp);
            try {
                out.write(data);
                out.flush();
                out.getFD().sync();
            } finally {
                out.close();
            }
            bak = new File(dir, name + ".bak");
            hadOld = f.exists();
            if (hadOld) {
                if (bak.exists() && !bak.delete()) return false;
                if (!f.renameTo(bak)) return false;
            }
            if (tmp.renameTo(f)) {
                if (hadOld || CHAT.equals(name)) bak.delete();
                if (CHAT.equals(name) && old <= MAX_FILE_BYTES && data.length > MAX_FILE_BYTES) {
                    try { android.util.Log.i("ModelHub", "Chat saved beyond legacy 1 MiB limit"); } catch (Throwable ignored) {}
                }
                return true;
            }
            if (hadOld) bak.renameTo(f);
            return false;
        } catch (Exception e) {
            warn("Store write: " + e);
            if (hadOld && bak != null && bak.exists() && !new File(dir, name).exists()) bak.renameTo(new File(dir, name));
            return false;
        } finally {
            if (tmp != null && tmp.exists()) tmp.delete();
        }
    }

    public synchronized boolean delete(String name) {
        try {
            if (CHAT.equals(name)) {
                File backup = new File(dir, CHAT + ".bak");
                if (backup.exists() && !backup.delete()) return false;
            }
            return file(name).delete();
        } catch (Exception e) {
            warn("Store delete: " + e);
            return false;
        }
    }

    public synchronized long totalSize() {
        long t = 0;
        File[] fs = dir.listFiles();
        if (fs != null) for (File f : fs) t += f.length();
        return t;
    }

    public synchronized void clearAll() {
        File[] fs = dir.listFiles();
        if (fs != null) for (File f : fs) f.delete();
        prefs.edit().clear().apply();
    }

    // ---------- 密钥 ----------

    /**
     * 取密钥；不存在才生成。
     * SEC-09：只有新别名带「设备必须已解锁」约束（API 28+）；旧别名按原参数读，保证老密钥仍然可读。
     * 没有用 setUserAuthenticationRequired(true)：联网注入密钥跑在后台线程池里，
     * 逐次要求生物识别 / 锁屏口令会让所有带密钥的请求直接失败。
     */
    private SecretKey key(String alias, boolean create) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(alias)) return (SecretKey) ks.getKey(alias, null);
        if (!create) throw new java.security.KeyStoreException("Existing key unavailable");
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256);
        if (KEY_ALIAS_V2.equals(alias) && Build.VERSION.SDK_INT >= 28) {
            b.setUnlockedDeviceRequired(true);
        }
        g.init(b.build());
        return g.generateKey();
    }

    /** 旧格式兼容入口（老代码路径只用它）。 */
    private SecretKey key() throws Exception {
        return key(KEY_ALIAS, true);
    }

    public boolean setSecret(String id, String value) {
        return encryptPreference("s_" + id, value);
    }

    // Verify the same unlock-bound cipher needed for persistence, without writing a preference.
    // A weak biometric on some Android 12–14 devices does not reauthorize this key.
    synchronized boolean canSaveAccountSession() {
        try {
            accountSessionCipher();
            return true;
        } catch (Exception unavailable) {
            return false;
        }
    }

    private Cipher accountSessionCipher() throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key(KEY_ALIAS_V2, true));
        return c;
    }

    // Separate namespace from all WebView service keys and HTTP template substitutions.
    synchronized boolean saveAccountSession(String value) {
        // Retire the old per-login switch without touching the encrypted session.
        if (prefs.contains("account_online_v1")) prefs.edit().remove("account_online_v1").apply();
        if (value == null || value.isEmpty()) {
            return prefs.edit().remove("account_session_v1").commit();
        }
        try {
            Cipher c = accountSessionCipher();
            byte[] encrypted = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String stored = V2_TAG + ":" + Base64.encodeToString(c.getIV(), Base64.NO_WRAP)
                    + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP);
            return prefs.edit().putString("account_session_v1", stored).commit();
        } catch (Exception unavailable) {
            // Do not downgrade the account key or overwrite an existing session.
            return false;
        }
    }

    synchronized String loadAccountSession() {
        String value = decryptPreference("account_session_v1");
        // Keep an unreadable credential distinct from a signed-out device.
        return value == null && hasAccountSession() ? "" : value;
    }

    boolean hasAccountSession() { return prefs.contains("account_session_v1"); }

    private boolean encryptPreference(String name, String value) {
        try {
            if (value == null || value.isEmpty()) return prefs.edit().remove(name).commit();
            // 新写入一律走 v2（设备已解锁才可用）；v2 建不出来就退回旧别名，绝不丢密钥
            String alias = KEY_ALIAS_V2;
            SecretKey k;
            try {
                k = key(KEY_ALIAS_V2, true);
            } catch (Exception e) {
                warn("Store setSecret: " + e);
                alias = KEY_ALIAS;
                k = key(KEY_ALIAS, true);
            }
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, k);
            byte[] ct = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String iv = Base64.encodeToString(c.getIV(), Base64.NO_WRAP);
            String body = Base64.encodeToString(ct, Base64.NO_WRAP);
            String stored = KEY_ALIAS_V2.equals(alias) ? V2_TAG + ":" + iv + ":" + body : iv + ":" + body;
            return prefs.edit().putString(name, stored).commit();
        } catch (Exception e) {
            warn("Store setSecret: " + e);
            return false;
        }
    }

    public String getSecret(String id) {
        return decryptPreference("s_" + id);
    }

    private String decryptPreference(String name) {
        try { return readEncrypted(name); }
        catch (Exception e) {
            warn("Store getSecret: " + e.getClass().getSimpleName());
            return null;
        }
    }

    // A preference entry is not proof the system can currently open it. Never
    // create a replacement key or erase a record on a transient unlock failure.
    String workSecret(String id) {
        try {
            String value = readEncrypted("s_" + id);
            if (value != null && !value.isEmpty()) return value;
        } catch (Exception cause) {
            Throwable e = cause;
            for (int i = 0; e != null && i < 6; i++, e = e.getCause()) {
                if (e instanceof android.security.keystore.UserNotAuthenticatedException)
                    throw new IllegalStateException("密钥库需要解锁，请用锁屏密码解锁手机后重试。");
                if (e instanceof android.security.keystore.KeyPermanentlyInvalidatedException
                        || e instanceof javax.crypto.AEADBadTagException
                        || "Existing key unavailable".equals(e.getMessage()))
                    throw new IllegalStateException("原密钥已失效，请在 API 设置中重新填写。");
            }
            throw new IllegalStateException("密钥库暂时无法读取，请用锁屏密码解锁后重试。");
        }
        throw new IllegalStateException("未找到已保存的密钥，请在 API 设置中重新填写。");
    }

    private String readEncrypted(String name) throws Exception {
        String s = prefs.getString(name, null);
        if (s == null) return null;
        String[] p = s.split(":");
        // 旧格式 <iv>:<ct> 用旧别名；新格式 v2:<iv>:<ct> 用 v2 别名。两种都能读。
        String alias = KEY_ALIAS;
        String iv;
        String ct;
        if (p.length >= 3 && V2_TAG.equals(p[0])) {
            alias = KEY_ALIAS_V2;
            iv = p[1];
            ct = p[2];
        } else if (p.length >= 2) {
            iv = p[0];
            ct = p[1];
        } else {
            return null;
        }
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(alias, false), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
        return new String(c.doFinal(Base64.decode(ct, Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    public boolean hasSecret(String id) {
        return prefs.contains("s_" + id);
    }

    public boolean deleteSecret(String id) {
        return prefs.edit().remove("s_" + id).commit();
    }
}
