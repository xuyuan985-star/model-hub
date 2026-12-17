package app.modelhub;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipFile;
import java.util.zip.ZipEntry;
import org.json.JSONObject;

/** Opt-in live check. Only fetches capabilities, with the normal OkHttp trust store. */
public final class AccountEndpointTest {
    public static void main(String[] args) throws Exception {
        if (args.length != 2 || !args[1].matches("https://[a-z0-9][a-z0-9.-]+[a-z0-9]")) {
            throw new IllegalArgumentException("Expected a signed APK path and the approved HTTPS origin");
        }
        try (ZipFile apk = new ZipFile(args[0])) {
            ZipEntry asset = apk.getEntry("assets/account-origin.txt");
            if (asset == null || asset.getSize() != args[1].length()) {
                throw new AssertionError("Account address absent or different");
            }
            try (InputStream in = apk.getInputStream(asset)) {
                for (byte b : args[1].getBytes(StandardCharsets.US_ASCII)) {
                    if (in.read() != b) throw new AssertionError("Account address mismatch");
                }
                if (in.read() != -1) throw new AssertionError("Unexpected account address suffix");
            }
        }
        AccountClient client = new AccountClient(args[1], new AccountClient.Session() {
            public String read() { return null; }
            public boolean write(String value) { throw new AssertionError("Unexpected session change"); }
        });
        try {
            JSONObject status = new JSONObject(client.run("status", "{}"));
            if (!status.optBoolean("ok") || !(status.opt("openRegistration") instanceof Boolean) || status.length() != 2) {
                throw new AssertionError("Account service unavailable: " + status.optString("error"));
            }
            System.out.println("PASS approved APK origin, trusted HTTPS and AccountClient protocol check");
        } finally {
            client.close();
        }
    }
}
