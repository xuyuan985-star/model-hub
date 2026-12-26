package app.modelhub;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Base64;
import android.widget.Toast;

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.CRC32;

/** One user-selected document at a time. The game cannot specify a destination. */
final class NeonPhoto {
    private static final int REQUEST = 0x4E54;
    private static final String PREFIX = "data:image/png;base64,";
    private static final int MAX_BYTES = 24 * 1024 * 1024;
    private final Activity activity;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private volatile boolean closed;
    private File pending; // Main thread, from picker launch until result or destruction.

    NeonPhoto(Activity activity) { this.activity = activity; }

    void save(String dataUri) {
        if (closed || !busy.compareAndSet(false, true)) return;
        int n = dataUri == null ? 0 : dataUri.length() - PREFIX.length();
        if (n <= 0 || n % 4 != 0 || n > MAX_BYTES / 3 * 4 || !dataUri.startsWith(PREFIX)) {
            done("照片无效或超过 24 MiB，未保存");
            return;
        }
        try {
            io.execute(() -> prepare(dataUri));
        } catch (RejectedExecutionException ignored) {
            busy.set(false);
        }
    }

    private void prepare(String dataUri) {
        File file = null;
        try {
            if (closed) return;
            file = File.createTempFile("neon-photo-", ".png", activity.getCacheDir());
            // Decode whole base64 quanta in small blocks. Avoid a second copy of the entire data URI.
            byte[] encoded = new byte[65536];
            try (OutputStream out = new FileOutputStream(file)) {
                for (int pos = PREFIX.length(); pos < dataUri.length();) {
                    if (closed) return;
                    int count = Math.min(encoded.length, dataUri.length() - pos);
                    for (int j = 0; j < count; j++) {
                        char c = dataUri.charAt(pos + j);
                        if (!(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' ||
                                c == '+' || c == '/' || c == '=' && pos + j >= dataUri.length() - 2))
                            throw new IllegalArgumentException();
                        encoded[j] = (byte)c;
                    }
                    out.write(Base64.decode(encoded, 0, count, Base64.NO_WRAP));
                    pos += count;
                }
            }
            verify(file);
            if (closed) return;
            final File ready = file;
            activity.runOnUiThread(() -> choose(ready));
            file = null;
        } catch (IllegalArgumentException badImage) {
            done("照片格式无效或尺寸过大，未保存");
        } catch (IOException | RuntimeException failure) {
            done("无法准备照片，请检查剩余空间");
        } finally {
            if (file != null) file.delete();
        }
    }

    // Validate the complete PNG envelope, including truncation, trailing bytes and chunk checksums.
    private static void verify(File file) throws IOException {
        long left = file.length();
        if (left < 57 || left > MAX_BYTES) throw new IllegalArgumentException();
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(new FileInputStream(file)))) {
            if (in.readLong() != 0x89504E470D0A1A0AL) throw new IllegalArgumentException();
            left -= 8;
            CRC32 crc = new CRC32();
            byte[] buf = new byte[32768];
            boolean header = false, pixels = false;
            for (int chunks = 0; ; chunks++) {
                if (left < 12 || chunks > 16384) throw new IllegalArgumentException();
                int n = in.readInt(), type = in.readInt();
                if (n < 0 || n > left - 12 || (!header && type != 0x49484452)) throw new IllegalArgumentException();
                left -= 12L + n;
                crc.reset();
                for (int shift = 24; shift >= 0; shift -= 8) crc.update(type >>> shift);
                for (int remaining = n; remaining > 0;) {
                    int count = Math.min(remaining, buf.length);
                    in.readFully(buf, 0, count);
                    crc.update(buf, 0, count);
                    remaining -= count;
                }
                if ((int)crc.getValue() != in.readInt()) throw new IllegalArgumentException();
                if (type == 0x49484452) { // IHDR
                    if (header || n != 13) throw new IllegalArgumentException();
                    java.nio.ByteBuffer size = java.nio.ByteBuffer.wrap(buf);
                    int w = size.getInt(), h = size.getInt();
                    if (w < 1 || h < 1 || w > 8192 || h > 8192 || (long)w * h > 16777216)
                        throw new IllegalArgumentException();
                    header = true;
                } else if (type == 0x49444154 && n > 0) { // IDAT
                    pixels = true;
                } else if (type == 0x49454E44) { // IEND
                    if (!pixels || n != 0 || left != 0) throw new IllegalArgumentException();
                    break;
                }
            }
        }
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = 8;
        Bitmap preview = BitmapFactory.decodeFile(file.getPath(), opts);
        if (preview == null) throw new IllegalArgumentException();
        preview.recycle();
    }

    private void choose(File file) {
        if (closed || activity.isFinishing() || activity.isDestroyed() || !activity.hasWindowFocus()) {
            file.delete();
            done("已取消保存");
            return;
        }
        pending = file;
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/png").putExtra(Intent.EXTRA_TITLE, "NeonTide-" + System.currentTimeMillis() + ".png");
        try {
            activity.startActivityForResult(create, REQUEST);
        } catch (RuntimeException unavailable) {
            pending = null;
            file.delete();
            done("无法打开系统文件选择器");
        }
    }

    boolean onResult(int request, int result, Intent data) {
        if (request != REQUEST) return false;
        final File file = pending;
        pending = null;
        if (file == null) return true;
        Uri target = data == null ? null : data.getData();
        if (closed || result != Activity.RESULT_OK || target == null) {
            file.delete();
            done("已取消保存");
        } else if (!"content".equals(target.getScheme()) || target.getAuthority() == null ||
                "app.modelhub.files".equals(target.getAuthority())) {
            file.delete();
            done("保存位置无效");
        } else {
            try {
                io.execute(() -> write(file, target));
            } catch (RejectedExecutionException ignored) {
                file.delete();
                done("已取消保存");
            }
        }
        return true;
    }

    private void write(File file, Uri target) {
        try {
            try (FileInputStream in = new FileInputStream(file);
                 OutputStream out = activity.getContentResolver().openOutputStream(target, "wt")) {
                if (out == null) throw new IOException();
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) != -1;) out.write(buf, 0, n);
                out.flush();
            }
            done("照片已保存");
        } catch (IOException | RuntimeException failed) {
            done("照片保存失败，请检查保存位置和剩余空间");
        } finally {
            file.delete();
        }
    }

    private void done(String message) {
        activity.runOnUiThread(() -> {
            busy.set(false);
            if (!closed && !activity.isFinishing() && !activity.isDestroyed())
                Toast.makeText(activity, message, Toast.LENGTH_SHORT).show();
        });
    }

    void close() {
        closed = true;
        io.shutdown(); // Allow a write already authorized by the picker to finish.
        if (pending != null) pending.delete();
        pending = null;
    }
}
