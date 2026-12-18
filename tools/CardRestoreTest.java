package app.modelhub;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

import static app.modelhub.CardRestore.*;

/** Exercise the Android transaction with real disposable files and injected I/O failures. */
public final class CardRestoreTest implements CardRestore.Files, CardRestore.Rename {
    private final File dir;
    private String failWrite = "", badRead = "", failMove = "";

    CardRestoreTest(File dir) { this.dir = dir; }
    @Override public boolean write(String name, String text) {
        if (name.equals(failWrite)) return false;
        try {
            Files.write(new File(dir, name).toPath(), text.getBytes(StandardCharsets.UTF_8));
            return true;
        } catch (IOException e) { throw new AssertionError(e); }
    }
    @Override public String read(String name) {
        if (badRead.equals(name)) return "corrupt";
        File file = new File(dir, name);
        if (!file.exists()) return null;
        try { return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8); }
        catch (IOException e) { throw new AssertionError(e); }
    }
    @Override public boolean replace(File from, File to) {
        if (to.getName().equals(failMove)) return false;
        try {
            // Windows File.renameTo refuses an existing destination. Use its atomic
            // move equivalent here. The Android adapter is tested on the phone.
            Files.move(from.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING);
            return true;
        } catch (IOException e) { throw new AssertionError(e); }
    }
    static void check(boolean ok) { if (!ok) throw new AssertionError("card file state"); }
    private CardRestore reopen() { return new CardRestore(dir, this, this); }

    private void unchanged() {
        CardRestore copy = reopen();
        check("current".equals(read(LIVE)) && "older".equals(copy.previous()));
        check(read(PENDING) == null && read(NEXT) == null);
    }
    private void test() {
        write(LIVE, "current");
        write(UNDO, "older");
        CardRestore pair = reopen();
        for (String n : new String[]{NEXT, PENDING}) {
            failWrite = n;
            check(!pair.apply("fresh", "current"));
            failWrite = "";
            unchanged();
            badRead = n;
            check(!pair.apply("fresh", "current"));
            badRead = "";
            unchanged();
        }
        failMove = LIVE;
        check(!pair.apply("fresh", "current"));
        failMove = "";
        unchanged();
        System.out.println("PASS failed stage, readback and commit retain current save and prior undo");
        write(NEXT, "fresh");
        unchanged();
        write(NEXT, "fresh");
        write(PENDING, "current");
        unchanged();
        write(NEXT, "fresh");
        write(PENDING, "current");
        check(replace(new File(dir, NEXT), new File(dir, LIVE)));
        failMove = UNDO;
        check("current".equals(reopen().previous()));
        check(!reopen().apply("different", "fresh"));
        failMove = "";
        check("current".equals(reopen().previous()) && "fresh".equals(read(LIVE)));
        check(read(PENDING) == null && read(NEXT) == null);
        System.out.println("PASS restart after each staging point, interrupted promotion and recovery");
        check(pair.apply("current", "fresh"));
        check("current".equals(read(LIVE)) && "fresh".equals(reopen().previous()));
        check(pair.apply("fresh", "current"));
        check("fresh".equals(read(LIVE)) && "current".equals(reopen().previous()));
        System.out.println("PASS restore, undo, redo and reopen with existing files");
    }
    public static void main(String[] args) throws Exception {
        File dir = Files.createTempDirectory("card-restore-test-").toFile();
        try { new CardRestoreTest(dir).test(); }
        finally {
            for (String n : new String[]{LIVE, UNDO, PENDING, NEXT})
                Files.deleteIfExists(new File(dir, n).toPath());
            Files.deleteIfExists(dir.toPath());
        }
    }
}
