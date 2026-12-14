# 灵搭 · 会办事的 AI 搭档

通过「AI 工作」在同一段对话中使用人格卡、手机助手和本机文本工具。也可查看 AI 模型智能榜单、多模态榜、API 供应商实测速度、跨平台比价、订阅套餐、预算选型与 API 额度的安卓小工具。本地模型可离线运行。使用云端模型时，应用会将请求内容发到你配置的接口。

## 安装与更新

到 [Releases](https://github.com/xuyuan985-star/model-hub/releases/latest) 下载 `modelhub.apk` 安装到手机。

装好后可从「我的 → 设置 → 版本更新」检查新版，下载后由系统安装。

## 页面与离线数据

底栏包括榜单、AI 工作、抽卡、快讯和我的。

- **榜单**默认显示智能体榜。顶部分段可切换价格、中文、大语言、生图、视频和场景。「全部榜单 → 供应商速度」可比较吐字速度、首字延迟和报价。
- **价格**位于「榜单 → 价格」，支持按平台查看、跨平台比价、订阅套餐和算费用。
- **AI 工作**可在顶部切换云端和本地模型。通过左侧抽屉管理接口、人格卡、记忆、用量和会话。设置接口时按模型声明视觉、流式输出和工具调用。开启视觉后，聊天会同时发送当前人格卡的提示词和形象图。
- **手机助手**使用支持工具调用的云端模型。仅查询指定应用时回传是否找到。跨应用操作需要手动启用无障碍服务，执行时会向所选接口发送屏幕文字。可通过控制条或任务通知停止。本项目移植的 DSH Go 模块见[来源说明](web/assets/licenses/dsh-go.md)。
- **抽卡**包括卡包、商业街、图鉴和模型对决。商业街统一使用像素角色，未分配专属图的型号在卡面标注「待补专属」。
- **快讯**汇总远程资讯与本机记录的上新、调价信息。
- **设置**位于「我的 → 设置」。在「偏好设置」选择抓取线路，在「存储与备份」手动刷新全部数据或导出配置。

首次启动可直接读取 APK 内置的 9 份数据快照。后续优先使用有效缓存，后台刷新失败时保留本地数据。供应商速度、生图和视频在首次进入对应榜单后才参加自动刷新。切换到「仅直连原站」或「仅国内镜像」会限制快照获取线路。

## 本地构建

```bash
bash tools/build-apk.sh          # 输出 dist/modelhub.apk（版本号读取自 VERSION）
DEBUG=1 bash tools/build-apk.sh  # 输出可调试包 dist/modelhub-debug.apk
node tools/build-seed.mjs        # 更新内置数据快照
```

轻量版构建前在 PowerShell 中设置 `$env:SKIP_BUNDLED="1"`。安装后通过「AI 工作 → 选择模型 → 本地模型」按需下载。

Windows 上可用 PowerShell 运行 `./tools/build-apk-win.ps1`。通过 `ANDROID_TOOLCHAIN` 指定包含 `build-tools` 和 `platform-35` 的目录，`JDK_BIN` 指向 JDK 的 bin 目录。使用独立的 `BUILD_DIR` 存放中间产物，构建脚本会先清空该目录。`DIST_DIR` 可指定安装包输出目录。

## 离线回归

安装 Python Playwright 和 Chromium 后，在仓库根目录运行 `python tools/test-offline.py`。测试使用本地资源和模拟原生桥，覆盖断网浏览、切页、搜索焦点、弹层、刷新去重和无数据重试。压缩快照读取与原生缓存大小限制需用打包后的 APK 在设备上验证。

### 灵搭完整版构建

Windows 下将环境变量 DSH_GO_APK 指向 DSH Go v1.8.2 arm64 官方发行 APK，设置 SKIP_BUNDLED=1 并运行 tools/build-apk-win.ps1。需 Python 3.11 或更新版本。构建脚本验证上游包摘要、签名和转换后文件系统内容，仅打包 arm64 原生运行库、Linux 文件系统与许可。DSH_CACHE 可指定可复用的构建缓存目录。省略 DSH_GO_APK 时生成不带本机 Linux 的版本。

打开「AI 工作 → 工具」准备本机环境，首次展开预留 1.6 GB。模型需在 API 设置中声明工具能力，手动文本工具可离线使用。插件目录快照来自 https://go.chimneys.ai/market/index.json 。电脑任务需要本人运行的 DSH 电脑端，授权与执行状态由电脑端管理。首次打开可以选择功能并逐项申请权限，也可全部跳过。以后在「我的 → 设置 → 权限引导」中补开。上游版本及许可见 web/assets/licenses/dsh-go.md。

### 在当前对话使用工作工具

支持工具调用的模型可根据用户请求提出操作。确认卡列出执行对象、输入内容与数据去向，确认后才调用。切换模型或账号需要重新发起请求。

- 在 AI 工作里输入 `/电脑`，打开电脑端 Remote 插件并添加设备。可扫码、从相册识别二维码或粘贴配对链接。核对 HTTPS 服务地址、电脑名称和指纹后，在电脑端输入手机显示的验证码。Remote 仍在实验阶段，仅使用中继连接。配对资料由 Android Keystore 加密保存在本机。手动断开会停止自动重连，换电脑前请先移除配对，并在旧电脑端撤销设备授权。
- 也可展开「使用 DSH Web 地址」，粘贴本人主机的 HTTPS 链接。该方式仅在当前 Activity 内有效。两种方式都可在当前对话说「发给电脑，整理项目摘要」，查看进度、读取回复及停止任务。每段对话使用独立的电脑会话。
- 如需启用 Remote，准备 [DSH Go 源码](https://github.com/ccch1mneyyy/dsh-Go/tree/5f8d072ea3cc605270a377f5a484d5458d995bd1)、Dart SDK 3.14.3、Git 和 tar。在同一 PowerShell 中运行 `./tools/build-remote.ps1 -DshRoot <源码目录> -BuildDir <新建的仓库外目录>` 后按上文构建完整版。脚本固定上游版本及依赖，并设置 `LINGDA_REMOTE`。离线测试参见 `tools/test-remote.py`。
- 模拟电脑端协议的测试见 `tools/ComputerReplyTest.java`，需 org.json 20240303。对话工具和离线播放回归使用 `python tools/test-offline.py`。

### 离线识别构建

设置 `LINGDA_VOICE` 为仓库外的语音构建目录，同时设置 `DSH_GO_APK`。从[固定版本的双语 Zipformer 模型](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/tree/98590b7ed6443e77b714204da2757d75e1a642f4)下载三个 `*-epoch-99-avg-1.int8.onnx` 与 `tokens.txt`，将 [sherpa-onnx v1.13.4 头文件](https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v1.13.4/sherpa-onnx/c-api/c-api.h) 保存为同目录的 `c-api.h`。从固定版本的上游 APK 提取 `lib/arm64-v8a/libsherpa-onnx-c-api.so` 供链接。运行 `./tools/build-asr.ps1 -VoiceDir $env:LINGDA_VOICE -LibDir <动态库目录> -Zig <Zig 0.13.0 可执行文件>`，再启动正常打包。构建会核验头文件、语音模型和上游 APK 摘要。未提供语音目录时使用系统语音识别。

### 内测包

内测包的包名为 `app.modelhub.trial`，使用独立的数据目录。桌面图标名为「灵搭·内测」。内置模型仅在该包内启用，不向正式版同步。

构建时先安装 Python cryptography，用 `python tools/seal-trial.py <仓库外的私有文件>` 在终端输入内测凭据。设置单独的 BUILD_DIR 和 DIST_DIR，再运行 `./tools/build-apk-win.ps1 -TrialInput <私有文件>`。签名证书是公开信息，包内共享密钥仍可被提取。内测包、中间构建产物和私有输入文件都不应公开上传。分发前用 `python tools/check-variants.py <正式包> <内测包>` 核对。

内测版打开「AI 工作」默认选中 MiniMax M4，顶部可以切换对话模型。在普通对话直接说「画一张雪山日出」或「做一段 5 秒松林视频」。确认模型、描述和画幅后才提交。也可用输入框上方的「生图」或「视频」手动生成，右侧切换创作模型和画幅。任务进度和生成作品保存在本机。视频提交后若网络中断，可继续查询原任务。服务端的限时权益和实际计费优先于本地显示。

本次内测权益显示期为北京时间 2026 年 12 月 12 日至 17 日。客户端只显示活动状态，接口可用性由服务端控制。生成视频保存于应用私有目录，播放封面由本机从视频文件提取并缓存。

### 测试机覆盖安装

常规分发包的版本名和版本码由 VERSION 决定。若测试机曾安装更高的内部版本码，Windows 构建可附加 `-InstalledCode <手机已安装版本码>`。仅当该值高于常规版本码时，另存到输出目录的 `device-<版本码>` 子目录，显示版本名仍与 VERSION 一致。覆盖安装要保持原包名和签名。后续版本在追平该设备的版本码前，同一台手机仍使用此选项。不要将设备专用包作为常规版本分发。
