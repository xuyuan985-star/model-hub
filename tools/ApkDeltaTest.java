package app.modelhub;

import java.io.*;
import java.nio.file.Files;
import java.util.zip.GZIPOutputStream;

/** Run this exact Android decoder on a desktop with a small heap. */
public final class ApkDeltaTest {
    private static final ApkDelta.Progress NOOP = n -> {};

    private static void rejected(ApkDelta.Source base, File patch, String patchHash, File output,
                                 String target, long size, ApkDelta.Progress callback) throws Exception {
        try {
            ApkDelta.restore(base, patch, patchHash, output, target, size, callback);
            throw new AssertionError("Invalid or cancelled patch succeeded");
        } catch (IOException expected) {
            if (output.exists()) throw new AssertionError("Partial target was left behind");
        }
    }

    public static void main(String[] args) throws Exception {
        File source = new File(args[0]), patch = new File(args[1]), output = new File(args[2]);
        if (output.exists()) throw new IllegalArgumentException("Use a new output file");
        String patchHash = args[4], targetHash = args[5];
        long targetSize = Long.parseLong(args[6]);
        long t = System.nanoTime();
        ApkDelta.Source base = ApkDelta.inspect(source, NOOP);
        if (!base.sha.equals(args[3])) throw new AssertionError("Wrong test source");
        long start = System.nanoTime();
        ApkDelta.restore(base, patch, patchHash, output, targetHash, targetSize, NOOP);
        long end = System.nanoTime();
        if (output.length() != targetSize || !ApkDelta.inspect(output, NOOP).sha.equals(targetHash))
            throw new AssertionError("Output differs from signed target");
        System.out.printf("Exact target %d bytes, inspect %.2fs, restore %.2fs, heap limit %d MiB%n",
            targetSize, (start-t)/1e9, (end-start)/1e9, Runtime.getRuntime().maxMemory()/1048576);
        File scratch = File.createTempFile("ld-bad", ".patch", output.getParentFile());
        File tmp = new File(scratch.getPath()+".out");
        try {
            rejected(base, patch, patchHash, tmp, targetHash, targetSize, n -> {
                if (n > 65536) throw new InterruptedIOException("Pause");
            });
            rejected(base, patch, patchHash, tmp, targetHash, targetSize-1, NOOP);
            rejected(base, patch, patchHash, tmp, base.sha, targetSize, NOOP);
            byte[] header = new byte[88];
            try (DataInputStream in = new DataInputStream(new FileInputStream(patch))) {
                in.readFully(header);
            }
            try (RandomAccessFile f = new RandomAccessFile(scratch, "rw")) {
                f.write(header);
                f.writeLong(0);
            }
            rejected(ApkDelta.inspect(scratch, NOOP), patch, patchHash, tmp, targetHash, targetSize, NOOP);
            rejected(base, scratch, patchHash, tmp, targetHash, targetSize, NOOP);
            rejected(base, scratch, ApkDelta.inspect(scratch, NOOP).sha, tmp, targetHash, targetSize, NOOP);
            for (int fault = 0; fault < 5; fault++) {
                try (FileOutputStream raw = new FileOutputStream(scratch)) {
                    raw.write(header);
                    try (DataOutputStream stream = new DataOutputStream(new GZIPOutputStream(raw))) {
                        if (fault == 0) stream.writeByte(99);
                        if (fault == 1) {stream.writeByte(1);stream.writeLong(Long.MAX_VALUE);stream.writeInt(5);}
                        if (fault == 2) {stream.writeByte(2);stream.writeInt(Integer.MAX_VALUE);}
                        if (fault == 3) {stream.writeByte(2);stream.writeInt(100);}
                        if (fault == 4) {stream.writeByte(1);stream.writeLong(0);stream.writeInt(-1);}
                        stream.writeByte(0);
                    }
                }
                rejected(base, scratch, ApkDelta.inspect(scratch, NOOP).sha, tmp, targetHash, targetSize, NOOP);
            }
            if (!base.sha.equals(ApkDelta.inspect(source, NOOP).sha)) throw new AssertionError("Baseline changed");
            System.out.println("Wrong baseline, corrupt patch, cancellation and malformed operations rejected");
        } finally {
            Files.deleteIfExists(scratch.toPath());
            Files.deleteIfExists(tmp.toPath());
        }
    }
}
