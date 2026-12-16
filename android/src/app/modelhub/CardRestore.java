package app.modelhub;

import java.io.File;

/**
 * File pair transaction for an explicitly confirmed card restore. Both staged
 * files are fsynced and read back through Store. One same-directory rename
 * replaces game.json on Android, without deleting the live file first.
 */
final class CardRestore {
    interface Files {
        boolean write(String name, String text);
        String read(String name);
    }
    interface Rename { boolean replace(File from, File to); }
    static final String LIVE = "game.json";
    static final String UNDO = "game-card-previous.dat";
    static final String NEXT = "game-card-next.dat";
    static final String PENDING = "game-card-undo.dat";
    private final Files files;
    private final Rename rename;
    private final File live, undo, next, pending;

    CardRestore(File dir, Files files, Rename rename) {
        this.files = files;
        this.rename = rename;
        live = new File(dir, LIVE);
        undo = new File(dir, UNDO);
        next = new File(dir, NEXT);
        pending = new File(dir, PENDING);
        synchronized (files) { settle(); }
    }

    private boolean settle() {
        // If NEXT still exists the commit never happened. Discard the staged
        // undo first so a second interruption cannot mark it as committed.
        if (next.exists()) {
            if (pending.exists() && !pending.delete()) return false;
            return next.delete();
        }
        // NEXT was renamed. Even if the app died before the next line, the
        // previous save is still available as PENDING until promotion succeeds.
        return !pending.exists() || rename.replace(pending, undo);
    }

    String previous() {
        synchronized (files) {
            return files.read(!next.exists() && pending.exists() ? PENDING : UNDO);
        }
    }

    boolean apply(String replacement, String backup) {
        synchronized (files) {
            if (replacement == null || backup == null || !settle()) return false;
            try {
                if (!files.write(NEXT, replacement) || !replacement.equals(files.read(NEXT))) return false;
                if (!files.write(PENDING, backup) || !backup.equals(files.read(PENDING))) return false;
                return rename.replace(next, live);
            } finally {
                settle();
            }
        }
    }
}
