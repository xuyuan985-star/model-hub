package app.modelhub;

import org.json.JSONObject;

/** Android 网络冒烟。无密钥的查询应完成 TLS 握手并收到接口的 401。 */
public final class BalanceHttpTest {
    public static void main(String[] args) throws Exception {
        JSONObject req = new JSONObject().put("url", "https://api.deepseek.com/user/balance");
        JSONObject result = new JSONObject(new Http(null).run(req));
        int status = result.getInt("status");
        if (status != 401) throw new AssertionError("DeepSeek HTTP " + status);
        System.out.println("DeepSeek HTTPS OK (401 without credentials)");
    }
}
