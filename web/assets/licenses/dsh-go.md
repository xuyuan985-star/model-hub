# DSH Go 代码、运行环境与许可

上游项目为 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go)，作者为 DSH Go 贡献者。上游核心代码采用 [AGPL-3.0](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.3/LICENSE)，随附[许可全文](dsh-go-AGPL-3.0.txt)。第三方组件和品牌素材分别见上游[第三方声明](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.3/THIRD_PARTY_NOTICES.md)和[素材说明](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.3/ASSETS.md)。

## Linux arm64 运行环境

完整版从 [DSH Go v2.3.3](https://github.com/ccch1mneyyy/dsh-Go/releases/tag/v2.3.3) 的[官方 arm64 APK](https://github.com/ccch1mneyyy/dsh-Go/releases/download/v2.3.3/dsh-go-2.3.3-arm64.apk) 提取 r17 文件系统与原生库。官方 APK 的 SHA-256 为 `247c73755d1a64f140fee799ac086170dee08ac05acbdc6b3dfd4bf190bf97fd`。重打包脚本为 `tools/assemble-dsh.py`，随附的 PRoot、libtalloc 和 libandroid-shmem 许可与声明位于 APK 的 `assets/runtime/licenses/`。

灵搭的 `RuntimeUpgrade.java` 参考上游 v2.3.3 的 [EngineUpgrade.kt](https://github.com/ccch1mneyyy/dsh-Go/blob/da15c4d81b3c56b58c070838898fcb7a3df33d73/app/android/app/src/main/kotlin/io/github/ccch1mneyyy/dsh_app/runtime/EngineUpgrade.kt) 与 [RuntimeUpgradeCompatibility.kt](https://github.com/ccch1mneyyy/dsh-Go/blob/da15c4d81b3c56b58c070838898fcb7a3df33d73/app/android/app/src/main/kotlin/io/github/ccch1mneyyy/dsh_app/runtime/RuntimeUpgradeCompatibility.kt)。r15 与 r17 的 Ubuntu 24.04.5 底座兼容。核验底座标识和路径清单后，只更新 DSH、Node.js、桥接程序、配置、pnpm 及命令入口共 15 个路径，保留用户目录和工作文件。

## 手机助手的 Java 移植

以下模块按上游 [5f8d072 修订](https://github.com/ccch1mneyyy/dsh-Go/tree/5f8d072ea3cc605270a377f5a484d5458d995bd1) 的 Android Kotlin 源码移植和修改。灵搭使用 Java 与 WebView 接入自己的会话与导航。

| 上游源码 | 本项目 | 适配内容 |
| --- | --- | --- |
| phone/a11y/ControlOverlay.kt、FoldClock.kt | phone/a11y/ControlOverlay.java | 无障碍服务窗口、控制条、折叠、确认及暂停返回 |
| runtime/DshService.kt、phone/NotificationGate.kt | PhoneTaskService.java | 仅在跨应用任务期间运行，通知操作绑定到发起任务 |
| phone/PhoneCore.kt、PhoneTasks.kt | phone/core/PhoneCore.java、PhoneTasks.java、web/js/phone-agent.js | 任务归属、确认、停止、打开应用后的目标检查 |
| phone/PhoneToolCatalog.kt、phone/a11y | phone/core/PhoneToolCatalog.java、phone/a11y | 工具声明、界面树及原生操作适配 |

上游目录以 app/android/app/src/main/kotlin/io/github/ccch1mneyyy/dsh_app 为根。项目 Java 路径以 android/src/app/modelhub 为根。

## 工作工具与语音

AI 工作的本机会话管理参考同一修订下的 `app/lib/ui/shell/sessions_drawer.dart`（CikeSeven，MIT）、`app/lib/state/session_search.dart`（DeepSeek，MIT）与 `app/lib/state/draft_store.dart`。灵搭在 `web/js/chat-history.js` 和 `web/js/chat.js` 中按 WebView 的存储和消息结构实现本机搜索、定位、置顶、归档和文字草稿，不调用上游 Host 的会话接口。

会话活动、未读定位与创作设置参考同一修订的 `app/lib/state/drawer_view_state.dart`、`session_attention_state.dart`、`media_generation.dart` 和 `app/lib/ui/shell/drawer/`。灵搭按本机清单、电脑任务和创作消息计算状态，在原会话内查看结果。

电脑任务和插件协议适配参考上游 packages/dsh_client 和 app/lib 的连接、会话、插件与语音模块。灵搭在当前会话中发起操作并独立显示结果。

语音输入和朗读使用 Android 系统提供的服务，支持情况取决于设备。

## Remote 实验功能

电脑配对模块从上游 v2.3.3 提交 `da15c4d81b3c56b58c070838898fcb7a3df33d73` 构建 [dsh_remote](https://github.com/ccch1mneyyy/dsh-Go/tree/v2.3.3/packages/dsh_remote) 与 [dsh_client](https://github.com/ccch1mneyyy/dsh-Go/tree/v2.3.3/packages/dsh_client)。灵搭在 `remote/bin/lingda_remote.dart` 和 `RemoteLink.java` 中接入配对和设备指纹校验，仅使用中继连接。构建脚本为 `tools/build-remote.ps1`。[Dart SDK 和依赖许可](remote-dart.txt)随包附带。二维码解码使用 [jsQR 1.4.0](https://github.com/cozmo/jsQR)，见 [Apache 2.0 许可](jsQR.txt)。
