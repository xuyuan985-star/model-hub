package app.modelhub;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;

/** JVM test for the real Store using an isolated directory and no preferences. */
public final class ChatStoreTest {
    private static void check(boolean pass, String what) {
        if (!pass) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        Path dir = Files.createTempDirectory("lingda-chat-test-");
        try {
            Store store = new Store(dir.toFile(), null);
            String db = "chat.json", one = "a".repeat(1 << 20);
            Path file = dir.resolve(db), backup = dir.resolve(db + ".bak");
            String legacy = "{\"v\":1,\"sessions\":[]}";
            Files.writeString(file, legacy);
            check(legacy.equals(store.read(db)), "legacy chat");
            check(!store.write("chat-drafts.json", one + "b"), "draft limit");
            check(!store.write("settings.json", one + "b"), "ordinary limit");
            check(!store.write("prices.json", one.repeat(4) + "b"), "price limit");
            check(!store.write("CHAT.JSON", one + "b"), "only exact name");
            check(!store.write("../chat.json", one), "no traversal");
            String large = "{\"sessions\":[{\"msgs\":[{\"content\":\"" + "事".repeat(400000) + "\"}]}]}";
            check(store.write(db, large), "UTF-8 > 1 MiB");
            check(large.equals(new Store(dir.toFile(), null).read(db)), "restart with long chat");
            check(store.write("prices.json", one.repeat(4)), "prices");
            check(store.write("aa.json", one.repeat(4)), "aa");
            check(!store.write("news.json", "x"), "ordinary cache limit");
            check(store.write("prices.json", one.repeat(4)), "replace existing cache");
            check(store.write(db, one.repeat(16)), "dedicated 16 MiB");
            check(store.totalSize() == (24L << 20), "actual footprint");
            check(!store.write(db, one.repeat(16) + "x"), "oversize string rejected");
            check(!store.write(db, "字".repeat(Store.MAX_CHAT_BYTES / 3 + 1)), "oversize UTF-8 rejected");
            check(one.repeat(16).equals(store.read(db)), "rejected writes keep previous data");
            check(store.write(db, large), "shrink after rejected write");
            Files.move(file, backup);
            check(large.equals(new Store(dir.toFile(), null).read(db)), "interrupted swap");
            check(Files.exists(file) && !Files.exists(backup), "backup restored");
            Files.writeString(backup, legacy);
            check(store.delete(db) && store.read(db) == null, "deleted chat stays deleted");
            check(!Files.exists(backup), "no stale backup after deletion");
            check(store.delete("aa.json") && store.write("chat-drafts.json", "test"), "draft writes independent");
            System.out.println("PASS chat storage, UTF-8 limits, independent quotas, failed writes, restart and backup recovery");
        } finally {
            for (File item : dir.toFile().listFiles()) Files.delete(item.toPath());
            Files.delete(dir);
        }
    }
}
