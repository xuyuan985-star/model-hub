package app.modelhub;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * SEC-08：网页层（web/js）允许通过 Bridge.readFile / writeFile / deleteFile 碰到的数据文件白名单。
 *
 * 名单从 web/js 实测枚举而来，写死、不接受通配、不接受路径分隔符。
 * 手机 agent 的策略 / 技能 / 操作记录 / 操作模型（phone-*.json 里除 phone-agent.json 外的四个）
 * 和任何密钥文件都不在里面 —— 网页侧拿到的是 null，写入 / 删除一律 false。
 *
 * 读和写共用同一套六道闸：名字白名单 + 拒路径分隔符 + 拒 .. + 拒 . 开头 + 拒 secret 前缀
 * + NATIVE_ONLY 永不可读不可写。写侧以前只过 Store 的名字正则，读侧过白名单，
 * 于是出现「只写不读 / 只读不写」的不对称；现在两边都过白名单。
 *
 * 纯 Java，不碰 Android 类型，冒烟可以直接断言。
 */
public final class WebFiles {
    private WebFiles() {}

    /**
     * chat.json 是否放行。第 3 轮复核确认 chat.json 里只有 {{secret:<id>}} 占位符
     * （chat.js:27 的 secretRef），真密钥走 N.setSecret 进原生 KeyStore，
     * 所以放行不会泄密；关掉它会让每次启动历史会话归零。
     */
    public static final boolean ALLOW_CHAT = true;

    private static final Set<String> READABLE = Collections.unmodifiableSet(new HashSet<String>(Arrays.asList(
            "settings.json", "companion.json", "pending-update.json", "game.json", "app-rewards.json", "game-sound.json", "mods.json", "tycoon.json", "duel.json",
            "fish.json", "llm-state.json", "phone-agent.json", "community.json", "community-push.json", "community-sum.json",
            "custom-rss.json", "custom-plans.json", "custom-providers.json", "accounts.json",
            "usage-results.json", "news-usage.json", "workshop.json", "feed.json", "arena.json", "pilot-catalog.json",
            "aa.json", "prices.json", "fx.json", "news.json", "cn_bench.json",
            "aa_providers.json", "aa_t2i.json", "aa_t2v.json")));

    /** 原生层自己落盘、网页层一律读不到也写不进去的文件（策略 / 技能 / 操作记录 / 操作模型）。 */
    private static final Set<String> NATIVE_ONLY = Collections.unmodifiableSet(new HashSet<String>(Arrays.asList(
            "phone-policies.json", "phone-operator-model.json", "phone-trace.json", "phone-skills.json")));

    /**
     * 网页层能不能写 / 删这个文件名。
     *
     * 与 readable 共用同一套闸，会话和文字草稿只在 ALLOW_CHAT 时放行。
     * 网页实际写过的名字（web/js 实测）全部落在 READABLE 里：settings / game / game-sound /
     * mods / tycoon / duel / llm-state / phone-agent / community* / custom-rss / custom-plans /
     * custom-providers / accounts / usage-results / workshop / feed / arena / aa / prices / fx /
     * news / cn_bench / aa_* 以及 chat.json。
     */
    public static boolean writable(String name) {
        return readable(name);
    }

    /** 网页层能不能读这个文件名。 */
    public static boolean readable(String name) {
        if (name == null || name.isEmpty()) return false;
        if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 || name.indexOf("..") >= 0) return false;
        if (name.startsWith(".") || name.startsWith("secret")) return false;
        if (NATIVE_ONLY.contains(name)) return false;
        if (ALLOW_CHAT && ("chat.json".equals(name) || "chat-drafts.json".equals(name))) return true;
        // 白名单是最后一道：phone-agent.json 在名单里（网页层的手机 agent 设置要用），
        // 其余 phone-* 都不在名单里，自然读不到。
        return READABLE.contains(name);
    }
}
