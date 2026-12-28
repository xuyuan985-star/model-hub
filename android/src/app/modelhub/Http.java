package app.modelhub;

import org.json.JSONObject;
import org.json.JSONArray;
import org.json.JSONException;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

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

    /** 连接只使用通过检查的地址。保留 URL 域名，让 TLS 的 SNI、证书校验和 Host 一致。 */
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
            .proxy(Proxy.NO_PROXY)
            .dns(Http::lookup)
            .followSslRedirects(false)
            .retryOnConnectionFailure(false)
            .build();

    static List<InetAddress> lookup(String host) throws UnknownHostException {
        List<InetAddress> addresses = Arrays.asList(InetAddress.getAllByName(host));
        for (InetAddress address : addresses) {
            if (isPrivateAddress(address.getHostAddress())) throw new UnknownHostException("来源地址不可用");
        }
        // 沿用 Android 按当前网络排出的地址顺序。强制 IPv4 优先会让部分移动网络在 TLS 前超时。
        // 此处只做地址校验，仍禁止连接失败后自动重发可能已计费的请求。
        return addresses;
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
            warn("Http hostProblem: invalid URI");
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
            warn("Http preflight: " + e.getClass().getSimpleName());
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
            warn("Http resolvedProblem: " + e.getClass().getSimpleName());
            /* 解析不了就不在这里拦 */
        }
        return null;
    }

    public Http(Store s) {
        store = s;
    }

    static String serviceProblem(String base) {
        if (base == null || base.length() > 512 ||
            !base.matches("https://[a-z0-9.-]+(?:/[a-zA-Z0-9._~-]+)*") ||
            base.matches(".*/\\.{1,2}(?:/.*)?") || base.matches("(?i).*/(?:sk-|bearer).*"))
            return "请输入不含凭据和参数的 HTTPS 接口根地址";
        return hostProblem(base, true);
    }

    static boolean usableKey(String value) {
        return value != null && value.matches("[!-~]{1,4096}") && !hasSecret(value);
    }

    /** The bound origin and the credential share one encrypted record. No re-binding in place. */
    synchronized boolean addService(String id, String base, String key) {
        if (id == null || !id.matches("svc_[A-Za-z0-9_-]{5,56}") || serviceProblem(base) != null ||
                !usableKey(key) || base.contains(key) || store.hasSecret(id)) return false;
        try {
            return store.setSecret(id, new JSONObject().put("base", base).put("key", key).toString());
        } catch (Exception ignored) { return false; }
    }

    /** Change only an existing key at its original endpoint. Never rebind a service. */
    synchronized boolean replaceServiceKey(String id, String base, String key) {
        if (id == null || !id.matches("svc_[A-Za-z0-9_-]{5,56}") || serviceProblem(base) != null
                || !usableKey(key) || base.contains(key)) return false;
        try {
            String previous = serviceKey(store.getSecret(id), base);
            if (key.equals(previous)) return true;
            return store.setSecret(id, new JSONObject().put("base", base).put("key", key).toString());
        } catch (Exception ignored) { return false; }
    }

    static String serviceKey(String record, String base) {
        try {
            JSONObject obj = new JSONObject(record);
            String value = obj.getString("key");
            if (serviceProblem(base) == null && base.equals(obj.getString("base")) && usableKey(value)) return value;
        } catch (Exception ignored) { }
        throw new IllegalStateException("服务地址与密钥不匹配，请重新选择服务");
    }

    static boolean legacyMatch(JSONArray rows,String id,String base,boolean direct)throws JSONException{
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            if(!id.equals(row.optString("id")))continue;
            if(direct)return id.equals("chat_api")&&base.equals(row.getString("base"));
            String provider=row.optString("providerId"),addr=row.optString("baseUrl","").trim().replaceAll("/+$","");
            if(addr.isEmpty()){
                switch(provider){
                    case "openrouter":addr="https://openrouter.ai";break;
                    case "deepseek":addr="https://api.deepseek.com";break;
                    case "siliconflow":addr="https://api.siliconflow.cn";break;
                    case "moonshot":addr="https://api.moonshot.cn";break;
                    case "commandcode":addr="https://api.commandcode.ai";break;
                    default:return false;
                }
            }
            if(provider.equals("openrouter")&&!addr.contains("/api/v1"))addr+="/api/v1";
            if(provider.matches("newapi|moonshot|siliconflow")&&!addr.contains("/v1"))addr+="/v1";
            if(provider.equals("commandcode")&&!addr.contains("/provider"))addr+="/provider/v1";
            addr=addr.replaceAll("(?i)/(chat/completions|models|images/generations|videos)$","");
            if(addr.matches("https://[^/]+")&&!addr.equals("https://api.deepseek.com"))
                addr+=addr.equals("https://openrouter.ai")?"/api/v1":"/v1";
            return base.equals(addr);
        }
        return false;
    }
    static String legacyKey(Store store,String id,String base) {
        try {
            boolean direct=id.equals("chat_api");
            JSONArray rows=direct?new JSONObject(store.read("chat.json")).getJSONObject("cfg").getJSONArray("apiServices"):
                    new JSONArray(store.read("accounts.json"));
            if(serviceProblem(base)==null&&legacyMatch(rows,id,base,direct)){
                String key=store.workSecret(id);
                if(usableKey(key))return key;
            }
        } catch(IllegalStateException unreadable) {throw unreadable;}
        catch(Exception ignored) {}
        throw new IllegalStateException("旧接口地址或密钥已更改，请重新选择服务");
    }

    // Also used by DSH. Never pass an encrypted record, its contents, or a
    // mismatched credential through the WebView.
    static String boundWorkSecret(Store store, String id, String base) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,64}") || serviceProblem(base) != null)
            throw new IllegalArgumentException("请核对接口地址和密钥。");
        return id.startsWith("svc_") ? serviceKey(store.workSecret(id), base) : legacyKey(store, id, base);
    }

    private static String headerBase(String id, String url, String method, String header, String raw) {
        String path = "GET".equals(method) ? "/models" : "POST".equals(method) ? "/chat/completions" : "";
        if (path.isEmpty() || !url.endsWith(path) || !"Authorization".equalsIgnoreCase(header) ||
                !raw.equals("Bearer {{secret:" + id + "}}"))
            throw new IllegalArgumentException("工作接口密钥仅用于绑定的服务");
        return url.substring(0, url.length() - path.length());
    }

    static String serviceHeader(String id, String record, String url, String method, String header, String raw) {
        return "Bearer " + serviceKey(record, headerBase(id,url,method,header,raw));
    }

    private String fill(String s, String url, String method, String header) {
        if (s == null || s.indexOf("{{secret:") < 0) return s;
        Matcher m = SECRET.matcher(s);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String id = m.group(1);
            if (id.startsWith("svc_")) return serviceHeader(id,store.workSecret(id),url,method,header,s);
            // Legacy work keys and linked balance accounts remain usable at the original address only.
            if (id.equals("chat_api") || url.endsWith("/chat/completions") ||
                    (url.endsWith("/models") && "Authorization".equalsIgnoreCase(header))) {
                return "Bearer " + legacyKey(store,id,headerBase(id,url,method,header,s));
            }
            String v = store.getSecret(id);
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
        if (hasSecret(bodyRaw) && (req.getString("url").endsWith("/chat/completions") ||
                (hs!=null && hs.toString().contains("{{secret:svc_")))) {
            throw new IllegalArgumentException("请移除请求正文中的密钥引用");
        }
        if (!keyed && hasSecret(bodyRaw)) keyed = true;
        String url = req.getString("url");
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

        HttpUrl target = HttpUrl.get(url);
        // 也检查 HTTP 客户端规范化后的目标，再填入密钥。
        problem = hostProblem(target.toString(), keyed);
        if (problem != null) throw new IllegalArgumentException(problem);
        boolean amr = "amr-link.open-design.ai".equals(target.host()) && target.port() == 443;
        OkHttpClient client = CLIENT.newBuilder()
                .connectTimeout(Math.min(timeout, 15000), TimeUnit.MILLISECONDS)
                .readTimeout(timeout, TimeUnit.MILLISECONDS)
                .writeTimeout(timeout, TimeUnit.MILLISECONDS)
                .followRedirects(!keyed && !amr)
                .build();
        Request.Builder request = new Request.Builder().url(target)
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36");
        if (hs != null) {
            Iterator<String> it = hs.keys();
            while (it.hasNext()) {
                String k = it.next();
                if (!"Host".equalsIgnoreCase(k)) request.header(k, fill(hs.optString(k), target.toString(), method, k));
            }
        }
        RequestBody body = "POST".equals(method)
                ? RequestBody.create((bodyRaw == null ? "" : fill(bodyRaw, target.toString(), method, "")).getBytes(StandardCharsets.UTF_8), null)
                : null;
        request.method(method, body);
        try (Response response = client.newCall(request.build()).execute()) {
            int status = response.code();
            if (keyed && status >= 300 && status < 400) {
                throw new java.io.IOException("接口返回了重定向（" + status + "），为保护密钥已中止");
            }
            JSONObject out = new JSONObject();
            out.put("status", status);
            JSONObject rh = new JSONObject();
            String[] want = {"etag", "last-modified", "content-type", "retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "x-aa-tier"};
            for (String k : want) {
                String v = response.header(k);
                if (v != null) rh.put(k, v);
            }
            out.put("headers", rh);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            if (!"HEAD".equals(method) && status != 304 && status != 204 && response.body() != null) {
                InputStream raw = response.body().byteStream();
                // 显式指定 Accept-Encoding 时 OkHttp 不自动解压。
                try (InputStream in = "gzip".equalsIgnoreCase(response.header("Content-Encoding"))
                        ? new GZIPInputStream(raw) : raw) {
                    byte[] buf = new byte[65536];
                    int n;
                    boolean visual = "1".equals(req.optString("visionStream", "")) && status==200
                            && url.endsWith("/chat/completions") && response.header("Content-Type","")
                                    .toLowerCase(java.util.Locale.ROOT).contains("text/event-stream");
                    ByteArrayOutputStream row = visual ? new ByteArrayOutputStream() : null;
                    while ((n = in.read(buf)) > 0) {
                        if (bo.size() + n > MAX_BYTES) throw new java.io.IOException("返回内容过大");
                        // Only a provider's terminal SSE event can cut the wait for socket EOF.
                        // The web client must still reassemble and validate the entire tool call.
                        int end = visual ? visionEnd(row,buf,n) : -1;
                        bo.write(buf, 0, end < 0 ? n : end);
                        if (end >= 0) break;
                    }
                }
            }
            String text = bo.toString("UTF-8");
            String token = request.build().header("Authorization");
            if (token != null && token.startsWith("Bearer ") && token.length() > 7) {
                String key = token.substring(7);
                text = text.replace(key, "[redacted]");
                for (String k : want) if (rh.optString(k).contains(key)) rh.remove(k);
            }
            out.put("body", text);
            out.put("bytes", bo.size());
            out.put("ms", System.currentTimeMillis() - t0);
            return out.toString();
        }
    }

    private static int visionEnd(ByteArrayOutputStream row, byte[] data, int size) throws java.io.IOException {
        for (int i=0; i<size; i++) {
            if (data[i]!='\n') {
                if (row.size()>65536) throw new java.io.IOException("视觉响应行过长");
                row.write(data[i]);
                continue;
            }
            String line = row.toString("UTF-8").trim();
            row.reset();
            if (!line.startsWith("data:")) continue;
            String value = line.substring(5).trim();
            if (value.equals("[DONE]")) return i+1;
            try {
                JSONArray choices = new JSONObject(value).getJSONArray("choices");
                if (choices.length() == 1 && choices.getJSONObject(0).optString("finish_reason","").equals("tool_calls"))
                    return i+1;
            } catch (Exception invalid) { throw new java.io.IOException("视觉响应格式有误"); }
        }
        return -1;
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
