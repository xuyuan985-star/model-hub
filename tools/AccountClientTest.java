package app.modelhub;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import org.json.JSONObject;

/** Desktop only. Temporary trust anchor and in-memory substitute for Android encrypted storage. */
public final class AccountClientTest {
    static class Memory implements AccountClient.Session {
        volatile String saved;
        volatile boolean writable = true;
        String rewards, clipboard;
        public String localRewards() { return rewards; }
        public boolean copyPoolValue(String field, String value) { clipboard=value; return true; }
        public boolean canWrite() { return writable; }
        public String read() { return saved; }
        public boolean write(String value) { saved = value; return true; }
    }
    public static void main(String[] args) throws Exception {
        String origin = "https://127.0.0.1:" + Integer.parseInt(args[0]);
        if (args.length > 1) {
            KeyStore ks = KeyStore.getInstance(KeyStore.getDefaultType());
            ks.load(null,null);
            try (InputStream in = new FileInputStream(args[1])) {
                ks.setCertificateEntry("local", CertificateFactory.getInstance("X.509").generateCertificate(in));
            }
            // OkHttp uses the default platform trust manager, including this temporary JSSE store.
            try (OutputStream out = new FileOutputStream(args[2])) {
                ks.store(out, "temporary".toCharArray());
            }
            System.setProperty("javax.net.ssl.trustStore",args[2]);
            System.setProperty("javax.net.ssl.trustStorePassword","temporary");
        }
        Memory session = new Memory();
        AccountClient client = new AccountClient(origin, session);
        client.foreground(true);
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintWriter output = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8), true);
        String line;
        while ((line=input.readLine()) != null) {
            JSONObject req = new JSONObject(line);
            String op = req.getString("op");
            // Desktop-only fixture control. Never part of the Android WebView bridge.
            if ("testRewards".equals(op) || "testPaste".equals(op)) {
                if ("testRewards".equals(op)) session.rewards=req.getString("raw");
                JSONObject test=new JSONObject().put("ok",true);
                if ("testPaste".equals(op)) test.put("text",session.clipboard);
                output.println(test);
                continue;
            }
            if ("roomSession".equals(op)) {
                output.println(new JSONObject().put("scope",client.roomSession()));
                continue;
            }
            if ("lockStorage".equals(op) || "unlockStorage".equals(op)) {
                session.writable = "unlockStorage".equals(op);
                output.println(new JSONObject().put("ok", true).put("saved", session.saved != null));
                continue;
            }
            if ("restart".equals(op) || "coldStart".equals(op)) {
                client.close();
                client = new AccountClient(origin,session);
                client.foreground(true);
                op = "restart".equals(op) ? "status" : "localState";
            }
            if ("background".equals(op) || "foreground".equals(op) || "localState".equals(op)) {
                if (!"localState".equals(op)) client.foreground("foreground".equals(op));
                output.println(new JSONObject().put("saved",session.saved!=null));
                continue;
            }
            String reply = client.run(op, req.getString("raw"));
            if (reply.contains("\"token\"") || (session.saved!=null &&
                    reply.contains(session.saved.split("\n")[1]))) throw new AssertionError("Credential escaped");
            output.println(new JSONObject(reply).put("saved",session.saved!=null));
        }
        client.close();
    }
}
