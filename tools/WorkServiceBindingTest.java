package app.modelhub;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;

/** Runtime and HTTP share a single, origin-bound lookup. All credentials below are synthetic. */
public final class WorkServiceBindingTest {
    private static int checked;
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("case " + (checked + 1));
        checked++;
    }
    private static void rejected(Runnable action, String message) {
        try { action.run(); }
        catch (IllegalStateException | IllegalArgumentException expected) {
            check(expected.getMessage().contains(message));
            return;
        }
        throw new AssertionError("expected rejection for case " + (checked + 1));
    }

    private static final class Memory extends Store {
        final Map<String,String> entries = new HashMap<>();
        boolean locked, full;
        int writes;
        Memory(Path dir) { super(dir.toFile(), null); }
        @Override public boolean hasSecret(String id) { return entries.containsKey(id); }
        @Override public String getSecret(String id) { return locked ? null : entries.get(id); }
        @Override String workSecret(String id) {
            if (locked) throw new IllegalStateException("locked");
            return entries.get(id);
        }
        @Override public boolean setSecret(String id, String data) {
            if (full || locked) return false;
            writes++;
            entries.put(id, data);
            return true;
        }
        @Override public String read(String name) { return entries.get(name); }
    }

    public static void main(String[] args) throws Exception {
        Path dir = Files.createTempDirectory("lingda-work-binding");
        try {
            Memory store = new Memory(dir);
            Http http = new Http(store);
            String base = "https://amr-link.open-design.ai/v1", other = "https://api.openai.com/v1";
            String a = "svc_first_01", b = "svc_other_02";
            check(http.addService(a, base, "value-one"));
            check(http.addService(b, base, "value-two"));
            check(!http.addService(a, base, "no-overwrite"));
            check(!http.addService("svc_wrong","https://not-registered.example/v1", "bad-endpoint"));
            check(!http.replaceServiceKey("svc_missing", base, "refused"));
            check(!http.replaceServiceKey(a, other, "refused"));
            check(!http.replaceServiceKey(a, base + "/different", "refused"));
            check(!http.replaceServiceKey(a, base, "{{secret:any}}"));
            check(!http.replaceServiceKey(a, base, "bad input"));
            check(!http.replaceServiceKey("chat_api", base, "refused"));
            check(!http.replaceServiceKey("a5", base, "refused"));
            check(http.replaceServiceKey(a, base, "value-one"));
            check(store.writes == 2);
            check(http.replaceServiceKey(a, base, "new-one"));
            check(store.writes == 3);
            check(Http.boundWorkSecret(store, a, base).equals("new-one"));
            check(Http.boundWorkSecret(store, b, base).equals("value-two"));
            rejected(() -> Http.boundWorkSecret(store, a, other), "服务地址");
            String record = store.getSecret(a), ref = "Bearer {{secret:" + a + "}}";
            check(Http.serviceHeader(a, record, base + "/chat/completions", "POST",
                    "Authorization", ref).equals("Bearer new-one"));
            rejected(() -> Http.serviceHeader(a, record, other + "/models", "GET", "Authorization", ref), "服务地址");
            rejected(() -> Http.serviceHeader(a, record, base + "/models", "GET", "Other", ref), "工作接口");
            store.full = true;
            check(!http.replaceServiceKey(a, base, "store-full"));
            check(Http.boundWorkSecret(store, a, base).equals("new-one"));
            store.full = false;
            store.entries.put("chat_api", "legacy");
            store.entries.put("a5", "account");
            store.entries.put("chat.json", "{\"cfg\":{\"apiServices\":[{\"id\":\"chat_api\",\"base\":\"" + base + "\"}]}}");
            store.entries.put("accounts.json", "[{\"id\":\"a5\",\"providerId\":\"newapi\",\"baseUrl\":\"https://amr-link.open-design.ai\"}]");
            check(Http.boundWorkSecret(store, "chat_api", base).equals("legacy"));
            check(Http.boundWorkSecret(store, "a5", base).equals("account"));
            rejected(() -> Http.boundWorkSecret(store, "a5", other), "旧接口");
            store.locked = true;
            for (String id : new String[]{a, b, "chat_api", "a5"})
                rejected(() -> Http.boundWorkSecret(store, id, base), "locked");
            check(!http.replaceServiceKey(a, base, "cannot-read-old"));
            store.locked = false;
            check(store.writes == 3 && store.getSecret(a).equals(record));
            System.out.println("WorkServiceBindingTest OK checks=" + checked);
        } finally {
            Files.deleteIfExists(dir);
        }
    }
}
