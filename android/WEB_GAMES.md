# 网页游戏

灵搭在「游戏 → 网页游戏」展示 [Hirako 的简体中文游戏](https://tesaguridesu.com/?lang=zh-Hans)。每个入口都有独立的游戏 ID。封面采用官网简体中文目录的原图，按正方形完整展示。进入这个分区后才会请求图片，断网时仍能看到名称和类型。游戏本体由原站提供。

## 接入或更新

1. 先在官网逐款核实简体中文选项，并实际点到游戏开局。
2. 在 `web/seed/web-games.json` 末尾追加 ID、中文名、类型和官网目录中的封面文件名。大厅按登记顺序倒排，新游戏自动显示在最前面。封面从对应游戏的 `media` 目录加载。
3. 同步更新 `tools/test-offline.py` 的目录断言。用 `python tools/test-offline.py` 验证入口、断图重试、内核分流和返回位置。
4. 在 Android 上分别检查开局、触摸、全屏、后台恢复与返回列表。特别注意页面上的加载进度和报错。网页标题正常并不代表游戏已经启动。

主界面只传游戏 ID 和兼容模式开关。原生层从包内目录确认 ID 并构造 HTTPS 地址。游戏窗口独立于带有灵搭原生接口的主 WebView。两种内核共用 `WebGame` 的顶层导航规则。返回原站游戏目录时关闭窗口，禁止任意跳转和新窗口。

## 内核与打包

系统 WebView 具备游戏所需的脚本、WebAssembly 异常处理和动态视口支持时，默认使用系统内核。Android 8 及以上的 ARM64 进程在缺少这些能力时自动使用 GeckoView。使用系统内核时也可以点顶部「兼容」重新载入，切换前的当前局会中断。Android 7 系列仅使用系统 WebView。

沿用 `tools/build-apk-win.ps1` 或 `tools/build-apk.sh`。构建使用 JDK 17 或更高版本，应用源码仍编译为 Java 8。首次构建需要联网。两套脚本通过 `tools/web-game-deps.py` 下载和校验依赖，合并内核所需的私有组件和资源。平台 37.2 用于链接库资源和 R8，应用的最低 Android 版本和目标版本保持不变。GeckoView 播放前台音频需要普通权限 `WAKE_LOCK`。

内核来自 [Mozilla GeckoView](https://mozilla.github.io/geckoview/consumer/docs/geckoview-quick-start)，使用官方 arm64 稳定版。版本号及运行时依赖的 SHA-256 记录在 `tools/web-game-deps.lock`。升级时同时核对发布版 AAR 的最低系统版本、清单、JNI 入口和合并后的资源。请随应用更新内核以取得上游修复。上游代码可从 [Mozilla 发布源码](https://archive.mozilla.org/pub/firefox/releases/) 及 [GeckoView Maven 仓库](https://maven.mozilla.org/maven2/org/mozilla/geckoview/geckoview-arm64-v8a/) 获取，许可见 [MPL 2.0](https://www.mozilla.org/MPL/2.0/) 及内核附带的第三方声明。
