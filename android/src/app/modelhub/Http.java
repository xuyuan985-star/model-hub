package app.modelhub;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/**
 * 原生联网，不受浏览器跨域限制。
 * 请求里可以写 {{secret:账户id}}，由这里在发出前替换为真实密钥——网页脚本永远拿不到密钥原文。
 */
public class Http {
    private static final Pattern SECRET = Pattern.compile("\\{\\{secret:([A-Za-z0-9_-]{1,64})\\}\\}");
    private static final int MAX_BYTES = 24 * 1024 * 1024;
    /** 可以注入密钥的接口主机：精确匹配，或「.域名」后缀匹配。密钥只会发给这些主机。 */
    private static final String[] KEY_HOSTS = {
        "api.deepseek.com", "platform.deepseek.com", "chat.deepseek.com",
        "api.openai.com", "platform.openai.com",
        "api.anthropic.com", "console.anthropic.com",
        "api.moonshot.cn", "api.moonshot.ai", "platform.moonshot.cn", "kimi.moonshot.cn",
        "api.siliconflow.cn", "cloud.siliconflow.cn",
        "openrouter.ai", "api.commandcode.ai", "commandcode.ai",
        "artificialanalysis.ai", "api.github.com", "github.com", "raw.githubusercontent.com",
        "ark.cn-beijing.volces.com", "console.volcengine.com",
        "tongyi.aliyun.com", "dashscope.aliyuncs.com",
        "models.dev", "open.er-api.com",
        "generativelanguage.googleapis.com", "api.together.xyz", "api.groq.com",
        "api.minimaxi.com", "api.lingyiwanwu.com", "api.baichuan-ai.com",
        "open.bigmodel.cn", "api.zhipuai.cn", "api.stepfun.com",
        "api.hunyuan.cloud.tencent.com", "hf-mirror.com"
    };

    private final Store store;

    private static boolean hasSecret(String s) {
        return s != null && s.indexOf("{{secret:") >= 0;
    }

    /**
     * P3-12：失败点留痕（原来 catch 里静默吞掉）。
     * 用反射取 android.util.Log：本文件保持「纯 Java、不 import android」，桌面冒烟里它是抛 "Stub!" 的桩，
     * 整段 try/catch 包住，绝不影响判定结果。
     */
    private static void warn(String message) {
        try {
            Class<?> log = Class.forName("android.util.Log");
            log.getMethod("w", String.class, String.class).invoke(null, "ModelHub", message);
        } catch (Throwable ignored) {
        }
    }


    /** 主机是否在「可注入密钥」白名单里（精确或后缀匹配）。 */
    public static boolean isKeyHost(String host) {
        if (host == null) return false;
        String h = host.trim().toLowerCase(java.util.Locale.ROOT);
        if (h.isEmpty()) return false;
        if ("amr-link.open-design.ai".equals(h)) return true;
        for (int i = 0; i < KEY_HOSTS.length; i++) {
            String k = KEY_HOSTS[i];
            if (h.equals(k) || h.endsWith("." + k)) return true;
        }
        return false;
    }

    /** 字面地址是否落在回环 / 私网 / 链路本地 / 未指定范围。 */
    public static boolean isPrivateAddress(String host) {
        if (host == null) return false;
        String h = host.trim().toLowerCase(java.util.Locale.ROOT);
        if (h.isEmpty()) return false;
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        if (h.equals("localhost") || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
        if (h.indexOf(':') >= 0) {
            if (h.equals("::1") || h.equals("::") || h.equals("0:0:0:0:0:0:0:1") || h.equals("0:0:0:0:0:0:0:0")) return true;
            if (h.startsWith("fe80") || h.startsWith("fc") || h.startsWith("fd")) return true;
            int map = h.lastIndexOf("::ffff:");
            if (map >= 0) return isPrivateAddress(h.substring(map + 7));
            return false;
        }
        long v = ipv4Value(h);
        if (v < 0) return false;
        int o0 = (int) ((v >>> 24) & 0xffL);
        int o1 = (int) ((v >>> 16) & 0xffL);
        if (o0 == 0 || o0 == 10 || o0 == 127) return true;
        if (o0 == 169 && o1 == 254) return true;
        if (o0 == 172 && o1 >= 16 && o1 <= 31) return true;
        if (o0 == 192 && o1 == 168) return true;
        if (o0 == 100 && o1 >= 64 && o1 <= 127) return true;
        return false;
    }

    /**
     * P2-5：把各种写法的 IPv4 字面量归一成 32 位值，不是 IPv4 就返回 -1。
     *
     * 旧实现要求正好四段十进制，于是 2130706433 / 127.1 / 0x7f.1 / 0177.1 全被判成公网。
     * 这里按 URL / getaddrinfo 的规则接受 a / a.b / a.b.c / a.b.c.d（末段占满剩余字节），
     * 每段可写十进制、0 开头的八进制、0x 开头的十六进制。
     */
    private static long ipv4Value(String s) {
        if (s == null || s.isEmpty()) return -1L;
        String[] p = s.split("\\.");
        if (p.length == 0 || p.length > 4) return -1L;
        long[] n = new long[p.length];
        for (int i = 0; i < p.length; i++) {
            n[i] = parseIpv4Part(p[i]);
            if (n[i] < 0) return -1L;
        }
        int lastBits = 8 * (5 - p.length);
        long lastMax = lastBits >= 32 ? 0x100000000L : (1L << lastBits);
        if (n[p.length - 1] >= lastMax) return -1L;
        long v = 0;
        for (int i = 0; i < p.length - 1; i++) {
            if (n[i] > 255) return -1L;
            v = (v << 8) | n[i];
        }
        return (v << lastBits) | n[p.length - 1];
    }

    private static long parseIpv4Part(String s) {
        if (s == null || s.isEmpty() || s.length() > 12) return -1L;
        int radix = 10;
        String t = s;
        if (t.length() > 1 && t.charAt(0) == '0') {
            char c = t.charAt(1);
            if (c == 'x' || c == 'X') {
                radix = 16;
                t = t.substring(2);
                if (t.isEmpty()) return -1L;
            } else {
                radix = 8;
                t = t.substring(1);
            }
        }
        long v = 0;
        for (int i = 0; i < t.length(); i++) {
            int d = Character.digit(t.charAt(i), radix);
            if (d < 0) return -1L;
            v = v * radix + d;
            if (v > 0xFFFFFFFFL) return -1L;
        }
        return v;
    }

    /** 去掉方括号、%scope、大小写，用于比较字面地址。 */
    private static String bare(String h) {
        if (h == null) return "";
        String s = h.trim().toLowerCase(java.util.Locale.ROOT);
        if (s.startsWith("[") && s.endsWith("]")) s = s.substring(1, s.length() - 1);
        int pct = s.indexOf('%');
        if (pct > 0) s = s.substring(0, pct);
        return s;
    }

    private static String literal(java.net.InetAddress ip) {
        String s = bare(ip.getHostAddress());
        return s.indexOf(':') >= 0 ? "[" + s + "]" : s;
    }

    private static String hostHeader(java.net.URI u) {
        String h = u.getHost();
        return u.getPort() == -1 ? h : h + ":" + u.getPort();
    }

    /** 把网址里的主机换成已校验的字面 IP，路径 / 端口 / 查询串原样保留。 */
    private static String pinnedUrl(java.net.URI u, java.net.InetAddress ip) {
        StringBuilder sb = new StringBuilder();
        sb.append(u.getScheme()).append("://").append(literal(ip));
        if (u.getPort() != -1) sb.append(':').append(u.getPort());
        String path = u.getRawPath();
        sb.append(path == null || path.isEmpty() ? "/" : path);
        if (u.getRawQuery() != null) sb.append('?').append(u.getRawQuery());
        return sb.toString();
    }

    /**
     * P2-4：解析一次、逐个过闸，把这批已校验的地址交给连接用。
     * 旧流程是 preflight 解析一次、HttpURLConnection 自己再解析一次，中间可以换 IP（DNS rebinding）。
     * IPv4 排在前面：纯 IPv4 网络上排在首位的 AAAA 会连不上。
     */
    static java.net.InetAddress[] resolvedPinned(String host) throws Exception {
        java.net.InetAddress[] all = java.net.InetAddress.getAllByName(host);
        java.util.List<java.net.InetAddress> v4 = new java.util.ArrayList<java.net.InetAddress>();
        java.util.List<java.net.InetAddress> v6 = new java.util.ArrayList<java.net.InetAddress>();
        for (int i = 0; i < all.length; i++) {
            String ip = all[i].getHostAddress();
            if (isPrivateAddress(ip)) {
                throw new IllegalArgumentException("「" + host + "」解析到内网地址 " + ip + "，已拒绝");
            }
            if (all[i].getAddress() != null && all[i].getAddress().length == 4) v4.add(all[i]); else v6.add(all[i]);
        }
        java.net.InetAddress[] out = new java.net.InetAddress[v4.size() + v6.size()];
        int k = 0;
        for (int i = 0; i < v4.size(); i++) out[k++] = v4.get(i);
        for (int i = 0; i < v6.size(); i++) out[k++] = v6.get(i);
        return out;
    }

    /** P2-4：https 只连已校验的 IP，但 SNI 与证书校验仍按原域名走。装不上就退到「IP + Host 头 + 主机名校验」。 */
    private static void pinTls(javax.net.ssl.HttpsURLConnection c, java.net.InetAddress pin, String realHost) {
        String ip = literal(pin);
        try {
            c.setSSLSocketFactory(new PinnedTlsFactory(ip, realHost));
        } catch (Throwable t) {
            warn("Http pinTls: " + t);
            /* 装不上自定义工厂：连接目标仍是已校验的 IP，证书交给下面的主机名校验 */
        }
        try {
            c.setHostnameVerifier(new OriginalHostVerifier(ip, realHost));
        } catch (Throwable t) {
            warn("Http pinTls: " + t);
            /* 装不上就保持默认校验（会按 IP 验，证书对不上就失败），不静默放行 */
        }
    }

    private static void applySni(javax.net.ssl.SSLSocket s, String host) {
        try {
            javax.net.ssl.SSLParameters p = s.getSSLParameters();
            p.setServerNames(java.util.Collections.singletonList(new javax.net.ssl.SNIHostName(host)));
            s.setSSLParameters(p);
        } catch (Throwable ignored) {
            warn("Http applySni: " + ignored);
            /* 主机名不是 DNS 名（本来就是 IP）时 SNI 不可用，忽略 */
        }
    }

    /**
     * P2-4：TCP 只连已校验的字面 IP，SNI 与证书校验仍按原域名走。
     * 跳转去别的域名时原样交给默认工厂，不误伤重定向。
     */
    private static final class PinnedTlsFactory extends javax.net.ssl.SSLSocketFactory {
        private final javax.net.ssl.SSLSocketFactory delegate =
                (javax.net.ssl.SSLSocketFactory) javax.net.ssl.SSLSocketFactory.getDefault();
        private final String ip;
        private final String realHost;

        PinnedTlsFactory(String ipLiteral, String realHost) {
            this.ip = bare(ipLiteral);
            this.realHost = realHost;
        }

        @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
        @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }

        @Override public java.net.Socket createSocket(java.net.Socket s, String host, int port, boolean autoClose) throws java.io.IOException {
            if (!bare(host).equals(ip)) return delegate.createSocket(s, host, port, autoClose);
            java.net.Socket base = s;
            if (base == null || !base.isConnected()) {
                base = new java.net.Socket();
                base.connect(new java.net.InetSocketAddress(ip, port), 15000);
            }
            javax.net.ssl.SSLSocket out = (javax.net.ssl.SSLSocket) delegate.createSocket(base, realHost, port, autoClose);
            applySni(out, realHost);
            return out;
        }
        @Override public java.net.Socket createSocket(String host, int port) throws java.io.IOException {
            if (!bare(host).equals(ip)) return delegate.createSocket(host, port);
            java.net.Socket base = new java.net.Socket();
            base.connect(new java.net.InetSocketAddress(ip, port), 15000);
            javax.net.ssl.SSLSocket out = (javax.net.ssl.SSLSocket) delegate.createSocket(base, realHost, port, true);
            applySni(out, realHost);
            return out;
        }
        @Override public java.net.Socket createSocket(String host, int port, java.net.InetAddress local, int localPort) throws java.io.IOException {
            return delegate.createSocket(host, port, local, localPort);
        }
        @Override public java.net.Socket createSocket(java.net.InetAddress host, int port) throws java.io.IOException {
            return delegate.createSocket(host, port);
        }
        @Override public java.net.Socket createSocket(java.net.InetAddress host, int port, java.net.InetAddress local, int localPort) throws java.io.IOException {
            return delegate.createSocket(host, port, local, localPort);
        }
        @Override public java.net.Socket createSocket() throws java.io.IOException {
            return delegate.createSocket();
        }
    }

    /** P2-4：URL 里是 IP，但证书要按原域名验。 */
    private static final class OriginalHostVerifier implements javax.net.ssl.HostnameVerifier {
        private final javax.net.ssl.HostnameVerifier delegate = javax.net.ssl.HttpsURLConnection.getDefaultHostnameVerifier();
        private final String ip;
        private final String realHost;

        OriginalHostVerifier(String ipLiteral, String realHost) {
            this.ip = bare(ipLiteral);
            this.realHost = realHost;
        }

        @Override public boolean verify(String hostname, javax.net.ssl.SSLSession session) {
            if (bare(hostname).equals(ip)) return delegate.verify(realHost, session);
            return delegate.verify(hostname, session);
        }
    }

    /**
     * 纯 Java 校验（不联网、不碰 org.json），返回 null 表示放行，否则返回可执行的中文说明。
     * keyed=true 时额外要求 https 且主机在白名单内。
     */
    public static String hostProblem(String url, boolean keyed) {
        if (url == null || url.trim().isEmpty()) return "网址为空";
        java.net.URI u;
        try {
            u = new java.net.URI(url.trim());
        } catch (Exception e) {
            warn("Http hostProblem: " + e);
            return "网址格式不对";
        }
        String scheme = u.getScheme();
        if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) return "只支持 https 网址";
        // R3-N24：明文 http 一律停用（Manifest 已 usesCleartextTraffic="false"）。以前非 keyed 请求还能走
        // http，等于给资讯 / 镜像抓取留了一条可被中间人改写的口子，现在整条封死。
        if (!scheme.equalsIgnoreCase("https")) return "明文 http 已停用，请改用 https";
        String host = u.getHost();
        if (host == null || host.trim().isEmpty()) return "网址缺少主机名";
        // jsDelivr 的仓库路径含有 @main，只有主机前面的用户信息才表示账号。
        if (u.getRawUserInfo() != null) return "网址里不能带账号密码";
        int port = u.getPort();
        if (port != -1 && port != 80 && port != 443) return "只允许 80 / 443 端口，已拒绝端口 " + port;
        if (keyed && !scheme.equalsIgnoreCase("https")) return "带密钥的请求只能用 https";
        if (isPrivateAddress(host)) return "目标在回环 / 私网 / 链路本地范围，已拒绝（" + host + "）";
        if (keyed && !isKeyHost(host)) return "「" + host + "」不在已登记的接口主机名单里，密钥不会发过去。请改用名单内的接口地址。";
        return null;
    }

    /**
     * run() 的第一道闸：字面地址过一遍，DNS 解析出来的地址再过一遍。null 表示放行。
     * 纯 Java（不碰 org.json、不建连接），冒烟可以直接断言。
     */
    public static String preflight(String url, boolean keyed) {
        String problem = hostProblem(url, keyed);
        if (problem != null) return problem;
        String host;
        try {
            host = new java.net.URI(url.trim()).getHost();
        } catch (Exception e) {
            warn("Http preflight: " + e);
            return "网址格式不对";
        }
        return resolvedProblem(host);
    }

    /** run() 里用：解析后若任何地址落在私网范围就拒绝（防 DNS 指向内网）。解析失败不拦，交给连接自己报错。 */
    private static String resolvedProblem(String host) {
        try {
            java.net.InetAddress[] all = java.net.InetAddress.getAllByName(host);
            for (int i = 0; i < all.length; i++) {
                String ip = all[i].getHostAddress();
                if (isPrivateAddress(ip)) return "「" + host + "」解析到内网地址 " + ip + "，已拒绝";
            }
        } catch (Exception e) {
            warn("Http resolvedProblem: " + e);
            /* 解析不了就不在这里拦 */
        }
        return null;
    }

    public Http(Store s) {
        store = s;
    }

    private String fill(String s) {
        if (s == null || s.indexOf("{{secret:") < 0) return s;
        Matcher m = SECRET.matcher(s);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String v = store.getSecret(m.group(1));
            if (v == null) throw new IllegalStateException("密钥读取失败，请重新填写该账户的密钥");
            m.appendReplacement(sb, Matcher.quoteReplacement(v));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    public String run(String reqJson) throws Exception {
        return run(new JSONObject(reqJson));
    }
    String run(JSONObject req) throws Exception {
        // 网址里不允许放密钥：密钥只能出现在请求头或请求体（见 F-3）
        if (hasSecret(req.getString("url"))) throw new IllegalArgumentException("密钥不能放在网址里，只能放在请求头");
        JSONObject hs = req.optJSONObject("headers");
        String bodyRaw = req.has("body") && !req.isNull("body") ? req.getString("body") : null;
        // keyed 只看请求头和请求体（网址里本来就不许有密钥）
        boolean keyed = false;
        if (hs != null) {
            Iterator<String> it0 = hs.keys();
            while (it0.hasNext()) {
                if (hasSecret(hs.optString(it0.next()))) { keyed = true; break; }
            }
        }
        if (!keyed && hasSecret(bodyRaw)) keyed = true;
        String url = fill(req.getString("url"));
        // SEC-04：先过地址闸，再碰任何密钥 —— 闸不过直接抛，请求头 / 请求体里的密钥一个字节都不会填进去。
        String problem = preflight(url, keyed);
        if (problem != null) throw new IllegalArgumentException(problem);
        // P3-3：方法白名单，TRACE / PUT / CONNECT 一律拒绝
        String method = req.optString("method", "GET");
        if (!"GET".equals(method) && !"POST".equals(method) && !"HEAD".equals(method)) {
            throw new IllegalArgumentException("只支持 GET / POST / HEAD，已拒绝 " + method);
        }
        // P2-3：超时夹在 1s ~ 60s，网页传极大值不会让线程长期挂住、占满 4 个工作线程
        int timeout = Math.max(1000, Math.min(req.optInt("timeoutMs", 20000), 60000));
        long t0 = System.currentTimeMillis();

        // P2-4：解析一次、逐个过闸，然后只连这批已校验的字面 IP；Host 头仍是原域名
        java.net.URI target = new java.net.URI(url);
        java.net.InetAddress[] pins = resolvedPinned(target.getHost());
        java.net.InetAddress pin = pins[0];
        String realHost = target.getHost();
        // Android 的部分 TLS 实现会用 URL 中的 IP 覆盖 SNI。固定服务地址按域名使用系统 HTTPS 和证书校验。
        boolean amr = "amr-link.open-design.ai".equalsIgnoreCase(realHost)
                && "https".equalsIgnoreCase(target.getScheme())
                && (target.getPort() == -1 || target.getPort() == 443);
        HttpURLConnection c = (HttpURLConnection) (amr ? target.toURL() : new URL(pinnedUrl(target, pin))).openConnection();
        try {
            c.setRequestMethod(method);
            c.setConnectTimeout(Math.min(timeout, 15000));
            c.setReadTimeout(timeout);
            if (!amr && c instanceof javax.net.ssl.HttpsURLConnection) {
                pinTls((javax.net.ssl.HttpsURLConnection) c, pin, realHost);
            }
            // 带密钥的请求一律不跟随重定向：HttpURLConnection 跨域跳转时会把 Authorization 头原样带过去，
            // 中转站或被劫持的跳转就能拿到密钥（见 D-1）。公开数据请求仍按原样跟随跳转。
            c.setInstanceFollowRedirects(!keyed && !amr);
            c.setRequestProperty("Accept-Encoding", "gzip");
            try {
                c.setRequestProperty("Host", hostHeader(target));
            } catch (RuntimeException ignored) {
                warn("Http run: " + ignored);
                /* 个别实现不让改 Host：连接目标仍是已校验的 IP */
            }
            if (hs != null) {
                Iterator<String> it = hs.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    c.setRequestProperty(k, fill(hs.optString(k)));
                }
            }
            if (c.getRequestProperty("User-Agent") == null) {
                c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36");
            }
            String body = bodyRaw;
            if (body != null && !"GET".equals(method) && !"HEAD".equals(method)) {
                c.setDoOutput(true);
                byte[] b = fill(body).getBytes(StandardCharsets.UTF_8);
                OutputStream o = c.getOutputStream();
                o.write(b);
                o.close();
            }

            int status = c.getResponseCode();
            if (keyed && status >= 300 && status < 400) {
                throw new java.io.IOException("接口返回了重定向（" + status + "），为保护密钥已中止");
            }
            JSONObject out = new JSONObject();
            out.put("status", status);
            JSONObject rh = new JSONObject();
            String[] want = {"etag", "last-modified", "content-type", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "x-aa-tier"};
            for (String k : want) {
                String v = c.getHeaderField(k);
                if (v != null) rh.put(k, v);
            }
            out.put("headers", rh);
            // P3-4：304 / 204 也写 body / bytes，网页层不用自己判 undefined
            String text = "";
            long bytes = 0;
            if (status != 304 && status != 204) {
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                if (in != null) {
                    try {
                        if ("gzip".equalsIgnoreCase(c.getContentEncoding())) in = new GZIPInputStream(in);
                        ByteArrayOutputStream bo = new ByteArrayOutputStream(65536);
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            bo.write(buf, 0, n);
                            if (bo.size() > MAX_BYTES) throw new java.io.IOException("返回内容过大");
                        }
                        bytes = bo.size();
                        text = bo.toString("UTF-8");
                    } finally {
                        try { in.close(); } catch (Exception ignored) { warn("Http run: " + ignored); }
                    }
                }
            }
            out.put("body", text);
            out.put("bytes", bytes);
            out.put("ms", System.currentTimeMillis() - t0);
            return out.toString();
        } finally {
            // P3-5：超限抛异常 / 任何分支退出都走这里，连接不会泄漏
            c.disconnect();
        }
    }

    public static String describe(Throwable t) {
        if (t instanceof java.net.SocketTimeoutException) return "连接超时";
        if (t instanceof java.net.UnknownHostException) return "找不到服务器（网络不通或域名无法解析）";
        if (t instanceof java.net.ConnectException) return "连接被拒绝";
        if (t instanceof javax.net.ssl.SSLPeerUnverifiedException) return "原站证书与网址不匹配，已停止连接";
        if (t instanceof javax.net.ssl.SSLHandshakeException) return "无法验证原站的安全连接，请检查设备日期和网络后重试";
        if (t instanceof javax.net.ssl.SSLException) return "原站的加密连接中断，请切换网络或稍后重试";
        if (t instanceof java.io.InterruptedIOException) return "连接超时";
        String m = t.getMessage();
        return m == null || m.isEmpty() ? t.getClass().getSimpleName() : m;
    }
}
