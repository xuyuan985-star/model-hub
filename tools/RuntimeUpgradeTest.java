package app.modelhub;

import java.io.File;
import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;

/** Offline JVM test. Compile with RuntimeUpgrade and desktop org.json. */
public final class RuntimeUpgradeTest {
    private static final String OLD = "r15-dsh0.2.2-rc.1-node24.22.1-ubuntu24.04.5-131e0cae737e";
    private static final String NEW = "r17-dsh0.3.0-rc.2-node24.22.3-ubuntu24.04.5-f14c19342b3b";
    private static final String BASE = "4e5b05dadfef6bb2a6dbd00872ec8309320b1fc9c12b922d7a50157d6737fc38";
    private static final String META = "etc/dsh-app/runtime.json", READY = ".lingda-ready";
    private static final String[] ENGINE = {
        "opt/dsh", "opt/node", "opt/dsh-go", "etc/dsh-app", "etc/profile.d/dsh-app.sh",
        "usr/local/lib/node_modules/pnpm", "usr/local/bin/dsh", "usr/local/bin/node",
        "usr/local/bin/npm", "usr/local/bin/npx", "usr/local/bin/corepack", "usr/local/bin/pnpm",
        "usr/local/bin/pnpx", "usr/local/bin/pn", "usr/local/bin/pnx"
    };
    private static final String[] PERSONAL = {
        "root/workspace/notes", "root/.dsh/preferences", "etc/profile.d/custom.sh",
        "opt/custom/data", "usr/local/bin/custom", "usr/local/lib/node_modules/custom/index.js"
    };

    private static JSONObject manifest(String version, String base, boolean config) throws Exception {
        JSONArray paths = new JSONArray();
        for (String path : ENGINE) paths.put(path);
        JSONObject plan = new JSONObject().put("schema", 1).put("ubuntuVersion", "24.04.5")
                .put("baseId", base).put("paths", paths);
        return new JSONObject().put(config ? "version" : "runtimeVersion", version)
                .put("abi", "arm64-v8a").put("upgrade", plan);
    }

    private static void check(boolean ok, String reason) {
        if (!ok) throw new AssertionError(reason);
    }
    private static String read(Path file) throws IOException {
        return new String(Files.readAllBytes(file), UTF_8);
    }
    private static void write(Path file, String data) throws IOException {
        Files.createDirectories(file.getParent());
        Files.write(file, data.getBytes(UTF_8));
    }
    private static Path tag(Path tree, String path) {
        boolean directory = path.startsWith("opt/") || path.equals("etc/dsh-app") || path.endsWith("/node_modules/pnpm");
        return tree.resolve(directory ? path + "/version" : path);
    }
    private static void seed(Path tree, String version) throws Exception {
        for (String path : ENGINE) write(tag(tree, path), version);
        write(tree.resolve(META), manifest(version, BASE, false).toString());
        write(tree.resolve("usr/lib/os-release"), "ID=ubuntu\nVERSION_ID=\"24.04\"\n");
        for (String path : PERSONAL) write(tree.resolve(path), version.equals(OLD) ? "user" : "factory");
    }
    private static Map<Path,String> snapshot(Path dir) throws IOException {
        Map<Path,String> files = new HashMap<>();
        try (Stream<Path> paths = Files.walk(dir)) {
            for (Path p : (Iterable<Path>)paths::iterator)
                files.put(p, Files.isDirectory(p, NOFOLLOW_LINKS) ? null : read(p));
        }
        return files;
    }
    private interface Action { void run() throws Exception; }
    private static void reject(String label, Action action) throws Exception {
        try { action.run(); }
        catch (IOException | JSONException expected) { return; }
        throw new AssertionError("Accepted " + label);
    }

    private static class Storage implements RuntimeUpgrade.Storage {
        public int kind(File f) throws IOException {
            try {
                BasicFileAttributes a = Files.readAttributes(f.toPath(), BasicFileAttributes.class, NOFOLLOW_LINKS);
                return a.isDirectory() ? RuntimeUpgrade.DIR : a.isRegularFile() ? RuntimeUpgrade.FILE : RuntimeUpgrade.OTHER;
            } catch (NoSuchFileException missing) { return RuntimeUpgrade.MISSING; }
        }
        public void syncDir(File f) throws IOException {
            check(kind(f) == RuntimeUpgrade.DIR, "syncDir on non-directory " + f);
        }
        public void rename(File from, File to) throws IOException {
            // Match Linux rename(2) when replacing an existing marker on a Windows JVM.
            Files.move(from.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        }
    }
    private static final class Fixture implements AutoCloseable {
        final Path base, root, stage, pending;
        final JSONObject config = manifest(NEW, BASE, true);
        Fixture() throws Exception {
            base = Files.createTempDirectory("runtime-upgrade-");
            root = base.resolve("linux-r15");
            stage = base.resolve("unpacking-" + UUID.randomUUID());
            pending = base.resolve("engine.pending");
            seed(stage, NEW);
        }
        void legacy() throws Exception {
            seed(root, OLD);
            write(root.resolve(READY), "");
            check(!runtime().ready(), "empty legacy marker reported current");
        }
        RuntimeUpgrade runtime() { return new RuntimeUpgrade(root.toFile(), config, new Storage()); }
        void verify(String expectedUser) throws Exception {
            RuntimeUpgrade restarted = runtime();
            check(restarted.ready() && NEW.equals(read(root.resolve(READY))), "new marker missing");
            check(!Files.exists(pending, NOFOLLOW_LINKS), "pending not retired");
            check(NEW.equals(new JSONObject(read(root.resolve(META))).getString("runtimeVersion")), "wrong runtime");
            for (String path : ENGINE) check(NEW.equals(read(tag(root, path))), "old engine entry " + path);
            for (String path : PERSONAL) check(expectedUser.equals(read(root.resolve(path))), "lost personal file " + path);
            Map<Path,String> before = snapshot(root);
            restarted.recover();
            check(before.equals(snapshot(root)) && restarted.ready(), "repeated recovery changed installation");
        }
        // Stop after publishing the journal (-1), replacing a leaf, or committing the marker (ENGINE.length).
        void interrupt(int index, boolean parked) throws Exception {
            class Failing extends Storage {
                boolean fired;
                public void syncDir(File dir) throws IOException {
                    super.syncDir(dir);
                    if (!Files.isDirectory(pending, NOFOLLOW_LINKS)) return;
                    if (index == ENGINE.length) {
                        if (Files.exists(pending.resolve(READY), NOFOLLOW_LINKS)) return;
                    } else if (index >= 0) {
                        if (!Files.exists(pending.resolve(".old-" + index), NOFOLLOW_LINKS)) return;
                        if (parked != Files.notExists(root.resolve(ENGINE[index]), NOFOLLOW_LINKS)) return;
                    }
                    fired = true;
                    throw new IOException("simulated loss of directory sync");
                }
            }
            Failing storage = new Failing();
            RuntimeUpgrade first = new RuntimeUpgrade(root.toFile(), config, storage);
            reject("uninterrupted activation", () -> first.activate(stage.toFile()));
            check(storage.fired && Files.isDirectory(pending), "did not reach interruption " + index);
            check(!runtime().ready(), "partial installation marked ready");
            for (String path : PERSONAL) check("user".equals(read(root.resolve(path))), "lost during upgrade " + path);
        }
        void rejectUnchanged(String reason, Action action) throws Exception {
            Map<Path,String> before = snapshot(base);
            reject(reason, action);
            check(before.equals(snapshot(base)) && !runtime().ready(), "rejection damaged data: " + reason);
        }
        public void close() throws IOException {
            Files.walkFileTree(base, new SimpleFileVisitor<Path>() {
                public FileVisitResult visitFile(Path file, BasicFileAttributes a) throws IOException {
                    Files.delete(file);
                    return FileVisitResult.CONTINUE;
                }
                public FileVisitResult postVisitDirectory(Path dir, IOException error) throws IOException {
                    if (error != null) throw error;
                    Files.delete(dir);
                    return FileVisitResult.CONTINUE;
                }
            });
        }
    }

    private static void install() throws Exception {
        try (Fixture f = new Fixture()) {
            check(!f.runtime().ready(), "empty installation ready");
            f.runtime().activate(f.stage.toFile());
            f.verify("factory");
        }
        try (Fixture f = new Fixture()) {
            f.legacy();
            // One optional old leaf is missing. The other fourteen must be replaced in place.
            Files.delete(f.root.resolve(ENGINE[14]));
            f.runtime().activate(f.stage.toFile());
            f.verify("user");
        }
    }
    private static void resume(int index, boolean parked) throws Exception {
        try (Fixture f = new Fixture()) {
            f.legacy();
            f.interrupt(index, parked);
            f.runtime().recover();
            f.verify("user");
        }
    }
    private static void incompatible() throws Exception {
        try (Fixture f = new Fixture()) {
            f.legacy();
            Action activate = () -> f.runtime().activate(f.stage.toFile());
            Path meta = f.root.resolve(META);
            write(meta, manifest(OLD, "0" + BASE.substring(1), false).toString());
            f.rejectUnchanged("different base", activate);
            write(meta, manifest(OLD, BASE, false).toString());
            Path release = f.root.resolve("usr/lib/os-release");
            write(release, "ID=ubuntu\nVERSION_ID=\"22.04\"\n");
            f.rejectUnchanged("different Ubuntu release", activate);
            write(release, "ID=ubuntu\nVERSION_ID=\"24.04\"\n");
            Storage blocked = new Storage() {
                public int kind(File file) throws IOException {
                    if (file.toPath().equals(f.root.resolve("usr/local/bin"))) return RuntimeUpgrade.OTHER;
                    return super.kind(file);
                }
            };
            f.rejectUnchanged("linked parent", () ->
                    new RuntimeUpgrade(f.root.toFile(), f.config, blocked).activate(f.stage.toFile()));
            Files.delete(f.stage.resolve(ENGINE[14]));
            f.rejectUnchanged("incomplete stage", activate);
        }
    }
    private static void corruptJournal() throws Exception {
        try (Fixture f = new Fixture()) {
            f.legacy();
            f.interrupt(-1, false);
            Path journal = f.pending.resolve(".lingda-upgrade");
            String valid = read(journal);
            for (String invalid : new String[]{"{", "{}", new JSONObject(valid).put("original", 1 << 15).toString(),
                    new JSONObject(valid).put("version", OLD).toString(),
                    // An in-range mask missing only the final old path must fail before moving the first.
                    new JSONObject(valid).put("original", (1 << 14) - 1).toString()}) {
                write(journal, invalid);
                f.rejectUnchanged("invalid journal", () -> f.runtime().recover());
            }
            write(journal, valid);
            f.runtime().recover();
            f.verify("user");
        }
    }
    private static void resolver() throws Exception {
        try(Fixture f=new Fixture()){
            RuntimeUpgrade engine=f.runtime();
            Path scope=f.root.resolve("opt/dsh/node_modules/@deepseek-ai"),module=scope.resolve("dsh-cua-macos");
            Files.createDirectories(scope);
            write(f.root.resolve(READY),NEW);
            RuntimeUpgrade.ResolverAssets assets=name->Files.newInputStream(Paths.get("tools/dsh-resolver",name));
            try{
                engine.completePluginResolver(name->{if(name.equals("package.json"))throw new IOException("interrupted");return assets.open(name);});
                throw new AssertionError("missing asset was accepted");
            }catch(IOException expected){}
            check(!Files.exists(module),"partial module exposed");
            engine.completePluginResolver(assets);
            check(read(module.resolve("package.json")).contains("0.3.0-rc.2"),"missing module");
            write(module.resolve("lib/index.js"),"existing");
            engine.completePluginResolver(assets);
            check("existing".equals(read(module.resolve("lib/index.js"))),"existing module overwritten");
        }
        try(Fixture f=new Fixture()){
            Path opt=f.root.resolve("opt");
            Files.createDirectories(f.root);
            write(f.root.resolve(READY),NEW);
            if(!Files.exists(opt,NOFOLLOW_LINKS)){
                Files.createSymbolicLink(opt,f.base);
                try{
                    f.runtime().completePluginResolver(name->{throw new AssertionError("followed link");});
                    throw new AssertionError("unexpected parent accepted");
                }catch(IOException expected){}
            }
        }
        System.out.println("PASS r17 resolver, partial write recovery and existing module retained");
    }
    public static void main(String[] args) throws Exception {
        resolver();
        corruptJournal();
        install();
        for (int i : new int[]{0, 3, 7, 13, 14}) {
            resume(i, true);
            resume(i, false);
        }
        resume(ENGINE.length, false);
        incompatible();
        System.out.println("RuntimeUpgradeTest OK (fresh, legacy, 11 interruptions, incompatible roots, corrupt journals)");
    }
}
