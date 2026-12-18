package app.modelhub;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManagerFactory;

/** Explicit private invitations only. No trial downloads via public mirrors or release metadata. */
final class TrialUpdates {
    static final String PACKAGE = "app.modelhub.trial";
    static final String USB = "usb";
    private static final int PORT = 38117, MAX_MANIFEST = 65536;
    private static volatile TrialUpdates selected;
    private final JSONObject meta;
    private final String source;
    final Transport transport;

    private TrialUpdates(JSONObject meta, String source, Transport transport) {
        this.meta = meta;
        this.source = source;
        this.transport = transport;
    }

    /** Only the explicitly instrumented trial APK has this short-lived test certificate.
     *  It cannot grant trust for a mirror, a manifest URL, another host, or any other connection. */
    static final class Transport {
        private final SSLSocketFactory tls;
        Transport(Context app, String fingerprint) throws Exception {
            X509Certificate pin;
            try (InputStream input = app.getAssets().open("usb-update-test.pem")) {
                pin = (X509Certificate)CertificateFactory.getInstance("X.509").generateCertificate(input);
            }
            pin.checkValidity();
            if (!fingerprint.equals(ApkGuard.hex(MessageDigest.getInstance("SHA-256").digest(pin.getEncoded()))))
                throw new IOException("wrong USB certificate");
            KeyStore keys = KeyStore.getInstance(KeyStore.getDefaultType());
            keys.load(null, null);
            keys.setCertificateEntry("usb", pin);
            TrustManagerFactory trusts = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            trusts.init(keys);
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(null, trusts.getTrustManagers(), null);
            tls = context.getSocketFactory();
        }
        HttpsURLConnection open(String digest) throws IOException {
            if (!ApkGuard.shaOk(digest)) throw new IOException();
            URL url = new URL("https://127.0.0.1:38119/content/" + digest);
            HttpsURLConnection c = (HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
            c.setSSLSocketFactory(tls);
            return c;
        }
    }

    private static String readManifest(InputStream in) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (bytes.size() + n > MAX_MANIFEST) throw new IOException("manifest limit");
            bytes.write(buf, 0, n);
        }
        return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String fetchManifest(String location) throws Exception {
        if (USB.equals(location)) {
            try (DataInputStream in = usb("manifest", 0)) {
                long length = in.readLong();
                if (length <= 0 || length > MAX_MANIFEST) throw new IOException("manifest size");
                byte[] bytes = new byte[(int)length];
                in.readFully(bytes);
                return new String(bytes, StandardCharsets.UTF_8);
            }
        }
        if (location.length() > 2048 || ApkGuard.urlProblem(location) != null ||
                ApkGuard.resolvedProblem(location) != null) throw new IOException("invalid source");
        URI uri = new URI(location);
        if (uri.getFragment() != null || !uri.getPath().endsWith("/trial-update.json"))
            throw new IOException("private manifest required");
        HttpURLConnection c = (HttpURLConnection)uri.toURL().openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setConnectTimeout(10000);
            c.setReadTimeout(12000);
            if (c.getResponseCode() != 200 || c.getContentLengthLong() > MAX_MANIFEST)
                throw new IOException("private manifest unavailable");
            try (InputStream in = c.getInputStream()) { return readManifest(in); }
        } finally { c.disconnect(); }
    }

    static String check(Context app, String location) {
        if (!PACKAGE.equals(app.getPackageName()) || location == null) return "{}";
        selected = null;
        try {
            JSONObject j = new JSONObject(fetchManifest(location));
            PackageInfo here = app.getPackageManager().getPackageInfo(PACKAGE, PackageManager.GET_SIGNATURES);
            String signer = ApkGuard.hex(MessageDigest.getInstance("SHA-256").digest(here.signatures[0].toByteArray()));
            if (!PACKAGE.equals(j.optString("packageName")) || j.optBoolean("benchmarkOnly") ||
                    !signer.equalsIgnoreCase(j.optString("signerSha256")))
                return "{\"error\":\"内测清单的包名或签名不匹配，未下载\"}";
            if (j.optInt("versionCode") <= here.versionCode)
                return "{\"error\":\"这份内测清单没有可升级的版本\"}";
            JSONArray patches = j.getJSONArray("patches");
            if (patches.length() == 0 || patches.length() > 12 || !ApkGuard.shaOk(j.optString("sha256")) ||
                    !j.getString("version").matches("[0-9]+(\\.[0-9]+){1,3}") ||
                    j.getLong("size") <= 0 || j.getLong("size") > ApkDelta.LIMIT)
                return "{\"error\":\"内测清单不完整，请联系开发者更新清单\"}";
            Transport test = null;
            String pin = j.optString("usbTestCertificate");
            boolean withFull = j.optBoolean("usbTestFull");
            j.remove("usbTestCertificate");
            j.remove("usbTestFull");
            if (USB.equals(location) && ApkGuard.shaOk(pin)) {
                test = new Transport(app, pin);
                j.put("usbTestFull", withFull);
            }
            selected = new TrialUpdates(j, location, test);
            return j.toString();
        } catch (Exception unavailable) {
            return USB.equals(location)
                    ? "{\"error\":\"未连接内测更新工具，请检查 USB 连接和电脑端服务\"}"
                    : "{\"error\":\"无法读取内测清单，请检查开发者提供的 HTTPS 链接\"}";
        }
    }

    /** The bridge can select a checked target, never supply trial APK or patch download URLs. */
    static boolean hasSource(String sha) {
        TrialUpdates current = selected;
        return current != null && sha.equals(current.meta.optString("sha256"));
    }
    static TrialUpdates checked(JSONObject user) throws Exception {
        TrialUpdates current = selected;
        if (current == null || (user.optBoolean("auto") && !"delta".equals(user.optString("mode"))) ||
                !user.getString("sha").equals(current.meta.getString("sha256"))) throw new IOException();
        return current;
    }
    JSONObject request(JSONObject user) throws Exception {
        boolean local = USB.equals(source);
        JSONObject result = new JSONObject().put("tag", meta.getString("version"))
                .put("versionCode", meta.getInt("versionCode")).put("sha", meta.getString("sha256"))
                .put("size", meta.getLong("size")).put("wifiOnly", !local && user.optBoolean("wifiOnly"))
                .put("packageName", PACKAGE).put("signerSha256", meta.getString("signerSha256"))
                .put("auto", user.optBoolean("auto"));
        if ("full".equals(user.optString("mode")) && local && transport != null &&
                meta.optBoolean("usbTestFull") && user.optBoolean("confirmedFull"))
            return result.put("mode","full").put("confirmedFull",true).put("urls",new JSONArray().put(USB));
        if (!"delta".equals(user.optString("mode"))) throw new IOException();
        JSONArray patches = new JSONArray(meta.getJSONArray("patches").toString());
        for (int i = 0; i < patches.length(); i++) {
            JSONObject p = patches.getJSONObject(i);
            String name = p.getString("name");
            if (!name.matches("delta-[0-9]+-[a-f0-9]{16}-[a-f0-9]{16}\\.ldp")) throw new IOException();
            String url = local ? USB : new URI(source).resolve(name).toASCIIString();
            p.put("urls", new JSONArray().put(url));
        }
        return result.put("mode", "delta").put("patches", patches);
    }

    /** ADB reverse to a loopback-only test server. There is no application listener or arbitrary host. */
    static DataInputStream usb(String id, long offset) throws IOException {
        if (!"manifest".equals(id) && !ApkGuard.shaOk(id)) throw new IOException();
        Socket socket = new Socket(Proxy.NO_PROXY);
        try {
            socket.connect(new InetSocketAddress(InetAddress.getByAddress(new byte[]{127,0,0,1}), PORT), 5000);
            socket.setSoTimeout(15000);
            socket.getOutputStream().write(("LD1 " + id + " " + offset + "\n").getBytes(StandardCharsets.US_ASCII));
            return new DataInputStream(new BufferedInputStream(socket.getInputStream(), 65536));
        } catch (IOException e) {
            socket.close();
            throw e;
        }
    }
}
