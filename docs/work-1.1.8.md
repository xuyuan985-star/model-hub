# 灵搭 1.1.8 · AI 工作与积分验收

媒体路由和会话审批随应用构建。积分、邀请注册与账号专属模型通过独立测试客户端和回环服务验收。常规包没有测试证书、账号或模型密钥，默认不连接测试服务。

## 配置与发起创作

1. 打开「AI 工作 → 左上角菜单 → API 设置」。在「独立导入 API」里填写服务名称、HTTPS 根地址和该服务的密钥。密钥只交给手机的本地密钥库。修改地址后需重新填写。
2. 分别打开「文字」「生图」「视频」。选择已导入的服务，点「读取模型并核对」。有列表时直接选择，也可以选「手动填写模型 ID」。不提供列表的服务可直接填 ID。每一项单独保存，选择「未启用」并保存后即停用对应对话工具。
3. 回到「对话」。文字模型需要支持并已开启工具调用。可以输入“请帮我画一幅海边日出”或“生成一段山间云雾的视频”。只有当前明确创作请求与原始结构化工具调用匹配才会直接提交一次。模型返回普通文本时不会生成。讨论费用、引用内容、消息重试、混合任务和含糊请求可能需要改写为一句明确指令。
4. 视频卡显示进度，可停止等待，有任务号时可查询原任务。服务商已经收到的请求仍可能扣费。取消本地等待不能保证上游撤单。没有收到任务号且提交状态不明时，先去对应服务核对，避免重发。

原来的独立文字服务和额度账号按原地址继续使用。内测版的文字服务保持锁定，对话工具可以选择独立的生图或视频服务。内测版在输入框上方直接选择「生图」或「视频」时，走单独标注的内测内置服务。

### 兼容范围和费用

| 功能 | 当前兼容范围 |
| --- | --- |
| 服务地址 | `Http.KEY_HOSTS` 已登记的 HTTPS 主机。新密钥绑定具体根地址，切换服务不转移密钥 |
| 模型发现 | `GET /models`，核对服务能否列出指定 ID。仅列出 ID 不能证明支持生成 |
| 文字 | `POST /chat/completions`，自动创作要求单个可信的 `assistant.tool_calls`，仅一个 `function`，有调用 ID |
| 图片 | JSON `POST /images/generations`。支持返回图片链接或 Base64 |
| 视频 | JSON `POST /videos`，用任务号 `GET /videos/{id}`，支持结果链接或 `GET /videos/{id}/content`。仅支持 multipart 的接口需另做适配 |
| 内测兼容协议 | Open Design 的既有媒体任务协议，固定路径。服务商、模型和请求种类必须与选择一致 |

创建前复核当前会话、文字服务和模型、能力及目标配置。仅当前用户输入用于本轮创作，不附加旧聊天、网页、屏幕回传或人格记忆。新请求保留随机 ID，先保存会话任务，再交给原生层。原生记录最近 512 个请求的绑定，创建时使用同一 `Idempotency-Key`。并发上限为两项，轮询等待约 18 分钟。恢复只查询原任务，拒绝重建或换源。

保留用量页的月度预估预算检查。预算采用现有已知费率统计，不代表所有外部媒体服务的实际价格。服务返回额度或限流错误时会停止。要设置准确的第三方费用硬上限，请在对应服务商控制台限制。积分试验余额与第三方 API 完全独立。

## 手机审批

原生任务已经选择 Full 时，对话层的本地流程和模型工具仍各自进入等待确认，导致相同任务反复弹卡。现在由同一会话审批状态控制。可从任务卡点「手机审批」，由本人在原生选择器选择「Full · 本会话」。首次授权该操作后，后续只复用同会话、同文字服务与模型、相同目标及相同允许操作的授权。

- 在聊天框和手机助手面板手动输入并发送的任务可复用同一项授权。示例预填、附件和模型自行追加的动作不能直接复用。适用范围包含按名称查询是否安装、只打开指定应用，以及本机点数字或滚动查找。普通打开不回传屏幕，也不连带执行后续操作。
- 本机点数字和查找按解析出的应用、步骤上限及查找原文匹配，句末标点、礼貌前缀和等值数字写法不影响复用。旧记录仍可按原句匹配。
- 普通步骤等待确认时，原生选择器应用 Full 或仅本轮后，当前任务重新核验该步骤的授权再继续。网页确认卡还要核对同一确认号。仅刷新状态不提交确认。支付、发送、删除、无文字按钮和系统按键仍逐次确认。
- 原生保存每个会话最近 24 项授权摘要。换会话、换模型、目标身份改变或缺少权限时不复用。题目与屏幕原文不写入授权摘要。
- 切回「每步询问」或撤回会清除已记住的范围，并阻止依赖该范围的后续动作。「仅本轮」随任务结束。清除会话时移除其记录。
- 系统权限、无障碍、安装器、敏感行为及其他外部操作仍分别确认。桌面模拟没有代替设备权限验证。

## 游戏大厅

大厅通过页面类覆盖默认的 24 像素底部内边距，兼容不支持 `:has()` 的 WebView。离开大厅后恢复其他页面的背景与滚动方式。封面按钮保持固定尺寸，缩放仅作用于内部画面。横滑不会触发下拉刷新，每张封面都设有滚动停靠点。停稳后更新当前游戏，原生滚动未对齐时再校正位置。

从游戏大厅左下角的「抽卡图鉴」或抽卡页右下角的「图鉴」进入独立图鉴。抽卡上栏只保留卡包、成就和补给。图鉴页左上角和系统返回键都会回到打开图鉴的页面。

第 000 号扉页展示《最后的 Token》。扉页随包提供，沿用收集总数，未抽卡时也可查看。点画放大，再按返回键应回到原图鉴位置。图鉴内容较少时，底纹仍应铺到底栏。

复测时从游戏底栏进入大厅，切换四张封面，交替使用箭头和斜向滑动。快速折返后核对标题、圆点和进入按钮是否与居中封面一致。检查底栏上方是否露出壁纸，进入图鉴再返回，确认其他页面没有沿用大厅底色。

## 覆盖安装

系统按清单名称启动安装服务 `UpdateInstall` 和广播接收器 `UpdateInstall$Result`。两条构建脚本都会在 R8 完成后运行 `tools/check-manifest-classes.py`，检查应用在清单登记的组件是否被改名或移除。覆盖安装后，检查安装广播和首次启动时段的崩溃日志。

## 在电脑复测

从项目根目录运行。使用已装有 Playwright 和 Chromium 的 Python 3.11 环境，以下脚本只需要本地测试数据。测试的外部域名均被拦截，未使用真实 API。

```powershell
python -B tools/test-work-services.py
python -B tools/test-phone-full.py
python -B tools/test-offline.py
```

要同时覆盖 Java 媒体处理、审批记录和进程重启，使用本地 JDK、Android 35 SDK、现有 `news-reader` 依赖和桌面版 `org.json`。把 `$Toolchain` 和 `$DesktopJsonJar` 指向已准备好的路径。桌面 JSON 库需排在 Android 桩之前。视频播放使用有 H.264 支持的浏览器。

```powershell
$Classes = Join-Path $env:TEMP ("lingda-test-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $Classes | Out-Null
$SdkCp = "$Toolchain/platform-35/android.jar;$Toolchain/news-reader/*"
$TestsCp = "$Classes;$DesktopJsonJar;$SdkCp"
$Sources = (Get-ChildItem -Path android/src -Filter *.java -Recurse -File).FullName
javac -encoding UTF-8 --release 8 -cp $SdkCp -d $Classes $Sources
javac -encoding UTF-8 --release 8 -cp $TestsCp -d $Classes tools/MediaClientTest.java tools/MediaEntryTest.java tools/PhoneApprovalTest.java tools/PhoneApprovalFlowTest.java tools/PhoneChoiceEntryTest.java
java -cp $TestsCp app.modelhub.MediaClientTest
java -cp $TestsCp PhoneApprovalTest
java -cp $TestsCp PhoneApprovalFlowTest
python -B tools/test-work-services.py --jvm-classpath $TestsCp --channel msedge
python -B tools/test-phone-full.py --jvm-classpath $TestsCp
```

媒体脚本在桌面浏览器从底栏进入配置和对话，常规配置场景将生成参数交给真实 Java 请求和文件处理代码。OkHttp 使用模拟响应。内测锁定与禁用回退场景单独使用浏览器模拟桥。Full 脚本通过三个独立 JVM 进程核验实际策略，触摸、Android 窗口、系统权限与存储接口使用测试替身。

## 注册与积分试验

从「我的 → 成就 → 积分与模型体验」进入。用虚构账号和一次性邀请码打开全屏注册页，填写四项并查看条款。返回保留当前表单，退出后清空。隐私设置里的在线统计默认关闭。

签到并完成「凑一对」，然后运行固定文字示例。从「AI 工作 → 侧边栏 → 用量统计 → 灵搭积分」核对余额、调用统计和用量明细。测试服务仅绑定回环地址，使用独立数据与模拟上游。普通账号、离线存档和第三方账单均不参与。详见 [积分试验启动、限额与回退](../card_service/POINTS_LAB.md)。
