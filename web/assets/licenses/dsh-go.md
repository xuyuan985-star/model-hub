# DSH Go 手机助手

上游项目 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go/tree/5f8d072)，作者为 DSH Go 贡献者。对照本地检出版本 5f8d072。上游许可见同目录 dsh-go-AGPL-3.0.txt。

本应用使用 Java 与 WebView。以下模块按上游 Android Kotlin 源码移植和修改，使用灵搭本身的会话与导航。完整版包含来自 [v1.8.2](https://github.com/ccch1mneyyy/dsh-Go/releases/tag/v1.8.2) 的 arm64 Linux 文件系统与原生库，随附许可位于 APK 的 assets/runtime/licenses。重打包步骤见 tools/assemble-dsh.py。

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

语音版使用上游 app/lib/voice/streaming_asr_download.dart 所列的 [Zipformer 中英双语模型](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/tree/98590b7ed6443e77b714204da2757d75e1a642f4)，使用 int8 模型与原字表。识别库来自 DSH Go arm64 分发包。[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 遵循 [Apache 2.0](sherpa-onnx.txt)，[ONNX Runtime](https://github.com/microsoft/onnxruntime) 遵循 [MIT 许可](onnxruntime.txt)。Android 音频采集和 JNI 接口位于 OfflineSpeech.java 与 android/voice/lingda_asr.c。

## Remote 实验功能

电脑配对模块使用上游同一修订的 packages/dsh_remote 与 packages/dsh_client，保留配对、设备指纹校验和中继协议。灵搭的适配层见 remote/bin/lingda_remote.dart 与 RemoteLink.java。构建方法见 tools/build-remote.ps1。[Dart SDK 和依赖许可](remote-dart.txt)随包附带。二维码解码使用 [jsQR 1.4.0](https://github.com/cozmo/jsQR)，见 [Apache 2.0 许可](jsQR.txt)。
