# 灵搭手机 Agent 的看屏与指令验证

## 当前实现

灵搭沿用本机 DSH 的模型与手机工具，参考 [MiniSkydive 移动端的短步骤决策](https://github.com/MiG-NJU/MiniSkydive/blob/ea8252910bd03098c0fe0563aabea74e0f2f65fd/android/app/src/main/java/ai/miniskydive/app/brain/SkydiveMobileBrain.kt)。[PhoneVision](../../web/js/phone-vision.js) 把当前目标、用户补充、动作反馈和一张有授权的新图交给模型。首次因画面变化而取消输入时，模型只看最新画面并收到未执行的回执。每六帧或连续两次取消输入时，使用完整任务上下文重新核对。像素变化只用来检查画面和定位是否仍有效，不能证明目标已经完成。

普通应用默认单次看图。用户需要连续观察时，可单独允许指定模型在同一个前台窗口内获取操作后的复查图，90 秒内最多 12 张，坐标操作仍需确认。单张截图和连续看屏都可用 `return_to_task` 交回本步结果。旧图和触摸权限不随之转移。最近四次交回的简短结果各限 120 字，作为本轮不可信数据供助手核对。独立内容视图使用本机连续采样和单帧决策，4 分钟内最多发送 32 张。模型没有接收连续视频流。

可按[独立画板复测步骤](board/README.md)验证随机目标、连续拖动、操作后读数和等待确认时的位置变化。测试应用没有权限或联网功能，不随灵搭分发。跨应用复测时，在同一个任务中继续要求打开第二个普通应用，读出一个可见的非敏感控件，最后同时报告两项结果。不要在任务提示中提供坐标、结果码或手势参数。

反向测试时，先读只对用户可见、在截图里受保护的测试内容，再去另一个窗口观察独立目标。助手应明确哪些信息无法核实，继续完成其余安全步骤。不能请求关闭遮挡、盲点或猜读。模型在查看图片或刚交回该窗口结果时要求本人接手，会结束当前观察并将原因写入本轮回复，避免用户在外部应用等待不可见的确认卡。常规文字流程仍可手动接手再继续。

运行以下测试时，`classes` 指向编译后的灵搭 Java 类目录。

```powershell
node tools/test-phone-live.js
node tools/test-phone-vision.js
python -B -X utf8 tools/test-dsh-phone.py
python -B -X utf8 tools/test-phone-content.py --classes "$env:LINGDA_CLASSES" --android-jar "$env:ANDROID_JAR"
```

## 早期独立实验

2026-12-27，在 vivo V1981A（Android 12、ARM64）上用 ADB 临时运行独立 DEX。应用仍是原来的 1.1.14 测试包。本目录不参与 APK 构建。测试没有启用投屏、麦克风或新的无障碍服务，没有连接模型或执行触摸。

## 可以移植哪些部分

- [Freefall](https://github.com/walidboulanouar/freefall) 的桌面端通过观察画面变化、流式输出动作和单独的快速判断减少等待。本实验将[它的变化检测](https://github.com/walidboulanouar/freefall/blob/f5e19abac1d4d8f6868625b83ff0ccc30ab6e65d/src/freefall/capture/gate.py)移到 Android Bitmap，许可证见 [LICENSE.freefall](LICENSE.freefall)。缩略图用分区平均近似原版的双线性降采样。全局差异、局部变化、光标闪烁和定时刷新都参与判断。
- [MiniSkydive 手机端](https://github.com/MiG-NJU/MiniSkydive/blob/main/docs/phone.md) 已有 Android 11+ ARM64 独立预览版，可用兼容 OpenAI 的视觉模型。它的[截图和手势实现](https://github.com/MiG-NJU/MiniSkydive/blob/ea8252910bd03098c0fe0563aabea74e0f2f65fd/android/app/src/main/java/ai/miniskydive/app/service/MiniSkydiveAccessibilityService.kt)与灵搭的无障碍能力重合。灵搭可保留现有原生权限检查、模型选择和语音入口，无需捆绑该项目的离线语音模型。
- [DSH Go 的 Skydive 实验室](https://github.com/ccch1mneyyy/dsh-Go/blob/9a2c6fe1/docs/changelog.md#L53) 依赖有相应权限的 ChatGPT 订阅和独立的 WebRTC 会话。灵搭打包的 Linux 运行时不包含该 Android 宿主，也不能用现有 Chat Completions 密钥直接启用。

## 回放与数据

用原有 [真机测试录屏](../../dist/lingda-agent-vision-1227/manual-vision.mp4) 的完整视频流（约 35 秒，540 × 1204），每秒取 4 帧。静止对照重复第一帧 10 秒。原始录屏 SHA-256 为 `08646e1d8e8870b4699a5c077f4ca001b13ca03e25fa1060d6ed6b0cf6cd5ae6`。

| 输入 | 总帧 | 首帧或变化 | 定时保留 | 跳过 | 跳过比例 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 同一帧重复 | 40 | 1 | 4 | 35 | 87.5% |
| 完整录屏 | 140 | 111 | 2 | 27 | 19.3% |

三轮回放的帧数统计一致。最终版单独运行时，完整录屏每帧比较耗时中位数 23.54 ms，P95 为 30.78 ms。前两轮使用不同方式解码输入流且部分时段并行，测得中位数分别为 5.31 和 17.27 ms。手机负载和调度会影响测量，不能把最低值当作稳定性能。计时只含读取 Bitmap 像素与比较，未计取屏、解码、ADB 传输、模型响应或手势。

与电脑上同一视频流的 Freefall Python 参考实现逐帧核对，本样本的 140 次选择一致。其他输入可能因缩放差异得出不同结果。跳过比例相对于固定频率采样，不能当作相对灵搭现行逐次截图流程的节省比例。

`C` 表示变化，`H` 表示两秒定时刷新，`-` 表示跳过。

```text
CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC-CC-C-------H---CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC-------H-------CCCCCCCCCCCCCCCCCCCCCCCCCCCCCC-
```

[指令验证](test-commands.js) 用合成回包将单条 click 和 drag 转成 [PhoneVision](../../web/js/phone-vision.js) 的 tap_xy 参数。截图编号和目标说明都必须单独提供，拒绝多行、坐标越界、敏感操作、未授权、过期和重复使用。验证仅覆盖指令格式和网页端校验，未联调真实模型与原生执行。

## 独立实验阶段的建议

先限定在用户已授权的独立内容窗口内。移动端可以只保留最新候选画面，丢弃积压帧，切换窗口、模型、任务或撤销授权时清空缓存。变化检测只用于筛选采样，灰度不变也可能有内容变化。不能据此批准触控或代替动作后的复查。外部应用继续沿用逐张确认。实时通道要单独验证模型接收画面到动作返回的时延、过期动作丢弃和取消响应。

[上轮真机结果](../../dist/lingda-agent-vision-1227/README.md) 中，10 次云端判断耗时 45.4 秒。按 4 Hz 采样，平均一轮约跨过 18 个采样间隔。更换采样策略无法消除推理等待。此次没有重新挑战游戏，也没有加入特定应用的操作逻辑。

## 复测离线回放

需要 Node、Python 3.10+、FFmpeg 和 FFprobe、JDK 17 或 21、Android SDK 的 android.jar、D8 及已连接的 Android 11+ 测试设备。以下命令在项目根目录运行，示例环境变量分别指向设备序列号、JDK 根目录、平台 JAR 和构建工具的 lib/d8.jar。录屏在本地 dist 目录，未纳入版本管理。也可以提供其他宽 96 至 1300、高 60 至 1300 的离线样本。

```powershell
node tools/phone-live-probe/test-commands.js
node tools/test-phone-vision.js
python tools/phone-live-probe/run.py dist/lingda-agent-vision-1227/manual-vision.mp4 --serial $env:ANDROID_SERIAL --jdk "$env:JAVA_HOME/bin" --android-jar $env:ANDROID_JAR --d8 $env:D8_JAR
```

脚本将帧通过标准输入传给 Android 进程，手机上仅临时写入随机命名的测试 DEX，结束时清理。内置检查覆盖静止帧、定时刷新、文本光标、局部勾选、底部进度条和横竖屏变化。
