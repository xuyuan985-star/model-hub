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

---

## 10. 现行状态勘误（阶段 1–4 合并后，以此为准）

上文记录的是 1.1.8 时期「我的 → 更多」规划与实施过程。阶段 1–4 完成后，实际 UI 与底层机制已按下列结构落地：

1. **底栏五 tab 与「我的」分组**
   - 底栏顺序：**榜单 / AI 工作 / 游戏 / 快讯 / 我的**（`data-tab` 为 `rank` / `chat` / `game` / `news` / `mine`）。AI 工作直接占底栏第二项，不再收在「我的」里。
   - 「我的」现行结构（`web/js/views-more.js` 的 `viewMine`）：
     - 顶部：`#mineAccount`（账户卡）、`#mineRewards`（每日奖励）与「账户余额」卡片（含 `#add`）。
     - 「AI 与工具」：两张大卡 `#phoneOpen`（手机助手）、`#mineDsh`（本机 DSH，`.mine-tool-card`，点击执行 `Chat.open({ engine: 'dsh' })` 进入当前对话并选用 DSH 引擎，不再调 `LingdaDsh.open`）；列表行为 `#minePet`（桌宠）、`#wsOpen`（插件工坊）、`#mineLlm`（端侧模型，替代旧 `#llmOpen`）。
     - 「数据与服务」：`#mineUsage`（API 用量统计 / 用量统计，走 `AppRouter.open('usage', { tab: 'stats' })` 路由页）、`#mineUsageHub`（用量与额度中心，`AppRouter.open('usage', { tab: 'quota' })`）、`#mineAlert`（低余额提醒）、`#minePoints`（积分）、`#minePublicPool`（公益 API 申请）。
     - 「榜单与价格」提供显示币种、混合价比例、榜单档位、数据抓取线路和数据源。
     - 「外观与系统」提供外观与主题 `#mineTheme`、权限引导 `#mPermissions`、检查更新 `#mineUpd`、存储与备份 `#mineStorage` 和致谢 `#mineThanks`。
     - 早期文中的 `#mineBackup` / `#mineSkin` / `#mineUpdate` / `#chatOpen` 不再作为我的页入口存在（功能分别由 `#mineStorage`、`#mineTheme`、`#mineUpd`、底栏 `chat` 承接）。
   - `app-base`（优先级 10）从检查更新、数据源、存储与备份或致谢直接回到「我的」并恢复滚动位置。系统返回和页内按钮使用相同逻辑。

2. **弹层、选择器与 z-index 标尺（统一 token）**
   - 弹层全部由 `web/js/layer-stack.js` 的 `LayerStack` 管理（动态节点挂 `#layerHost`）；`openSheet` / `confirmSheet` / `openDlg` / `pickDlg` 只是 legacy `#sheet` / `#dlg` 的薄包装，同样纳入 LayerStack 栈管理。确认走 `LayerStack.confirm`（支持 `requireCheck`、`tone` 与固定 `okId/cancelId`），选项选择走 `LayerStack.picker`（分组 chips、搜索、多选、disabledReason、图标与勾选圆章）。
   - 原生 `<select>` 由 `web/js/select-upgrade.js` 升级为按钮 + picker，原 select 保留在 `.ld-sel-wrap` 内（`opacity:0`）兼容程序化赋值与自动化测试。
   - z 标尺（`web/css/tokens.css`）：`--z-tabs:10`、`--z-screen:20`、`--z-float:34`、`--z-mask:39`、`--z-sheet:40`、`--z-modal:50`、`--z-nested:55`、`--z-gp-fx:68`、`--z-toast:70`、`--z-system:80`。`#toast` 统一 `z-index:var(--z-toast)!important;pointer-events:none`。整屏浮层由 `trackScreen` 分配内联 `z-index`（20 起递增，`.vw` 在已开弹层之上），LayerStack 弹层按栈序递增（无遮挡时 sheet 39/40、modal 49/50）。

3. **返回键派发（单一出口）**
   - `window.__onBack` 只在 `layer-stack.js` 赋值一次（返回同步布尔值），全库不再包装覆盖，改为 `BackDispatcher.register(name, fn, priority)`。高优先级先执行，任一返回 `true` 即停止：
     - 10600 `card-backup` / `reg-account`（按需注册，若 `LayerStack.topZAbove(z)` 有更高弹层则返回 false 让位）
      - 10500 `viewer`（仅在 `.vw` 之上没有 LayerStack 弹层时关闭 viewer）
     - 10000 `layer-stack`（关闭栈顶弹层 / external 层）
     - 1200 `app-router`（路由子页退栈并智能恢复来源 tab / 对话层）
     - 1100→600：media(1100)、access-guide(1000)、reward-center(900)、fish(850)、tycoon(800)、duel(750)、llm(700)、phone-agent(650)、`dsh-overlay-*`(650，LingdaDsh 独立调试覆盖层保留项，`LingdaDsh.open()` 全屏覆盖层内部逐级后退；灵搭自身入口不再打开它)、chat(600)（同优先级后注册者先执行）。融合后的本机 DSH 对话无内嵌分段项：AI 工作层内返回与普通灵搭对话一致，工作区文件/受控终端等 LayerStack 弹层先由 10000 `layer-stack` 关闭，再由 chat(600) 依次关附件/相机、侧边抽屉、子页/模型选择、工具箱、页面面板，最后关 Chat 层；切到底栏其他 tab 时 `Chat.park()` 驻留保留 DSH 引擎选择、会话草稿与流式状态
     - 10 `app-base`（抽卡详情/卡包等 → 工坊详情与来源感知返回 → 子页直接回到「我的」 → 榜单子模式回退 → 根层返回 `false` 交原生退出）

4. **本机 DSH 原生链路不变量与坑点**
   - 原生链路：`DshRuntimeBridge`（`dsh_*` op，自带 4 线程池）→ `DshAgentBridge` / `DshMuxClient`（OkHttp WebSocket 连 `ws://127.0.0.1:<port>/api/remote.mux`）→ `WorkHost.ensureLocalPeer` 拉起 `LingdaRuntime`（PRoot 内 `dsh web`）。`LingdaRuntime.request` 对 `dsh_` 前缀 op 直接分发给 `dshBridge`，回调统一走 `window.__workResult(id, {value, error})`；引擎推送经 `window.__dshNativeEvent`（数组批次，前端 `chat-dsh-fusion.js` / `dsh-agent.js` 兼容解析）。
   - `WorkHost.ensureLocalPeer` 在 `spawn` 前必须先走 `LingdaRuntime.ensureInstalled()`（`install` 并发去重、二次 `ready()` 检查，进度经 `dsh_state` 的 `installPercent/installPhase/progress` 暴露给前端状态卡/引导页），否则首次使用未解压 rootfs 会直接报「请先在工具中准备 Linux」。
   - **坑点（PRoot `--link2symlink` 与事件落盘）**：`lingda.json` 的引擎 argv 模板带 `--link2symlink`，在部分设备 rootfs 上会导致引擎 `materializePosix` 的 `link(tmp, final) + rm(tmp)` 后 `open(final)` 永久 `ENOENT`，表现为 `session/prompt` 返回 `accepted:true` 但事件不落盘、标题不更新、`session/follow` 无 snapshot、一直「1 条待确认」。因此 `LingdaRuntime.spawn` 对 `port > 0` 的 web 引擎启动**剔除 `--link2symlink`**（引擎自身在硬链失败时回退 `rename`），而 `port == 0` 的 remote / 插件安装保留原参数。
   - `dsh-agent.js` 发送消息以 `session/prompt` 的 `accepted === true` 为保留待确认回执的唯一依据（`accepted:false` 或缺失立即撤回并提示原因）；引擎错误以 `turn/end` 的 `reason.kind === "error"` 渲染为对话内错误气泡，不在引导页无条件渲染空 `.dsh-guide-err` 容器。
   - 融合对话 `chat-dsh-fusion.js`（`window.ChatDshFusion`，配套 `chat-dsh-fusion.css`，由 `index.html` 在 `dsh-agent.js/css` 之后引入）复用同一原生链路：传输用 `w.workRequest` 的 `dsh_*` op（18+1 个原生 op）与 `window.__dshNativeEvent`，经 `session/follow`（snapshot + event + assistant-stream compact chunks）同步消息与工具状态，经 `session/prompt`、`session/cancel`、`session/create`、`session/selectModel`、`session/modelCatalog`、`commands/execute`（`/compact`）、`workspaceFiles/list`、`workspaceFiles/read`、`userQuestions/*` 与 `$events` waterfall outcome 完成交互。本机 DSH 是当前对话的一种执行引擎（`s.engine==='dsh'`），与云端/端侧模型并列于模型选择器（`LayerStack.picker` 末尾「本机 DSH 引擎」分组、`.ch-sub` 的 `#chDshCat`）；工具调用在灵搭原生 assistant 气泡内以折叠卡 `.ch-dtool`（`data-st=run/ok/err`，含参数摘要与执行结果）展示，审批卡（`allowOnce` / `reject`）与提问卡（单选/多选/`custom` 文本/`plan-review`，timed 提问超时回 `ASK_TIMED_OUT`）渲染在输入框正上方的 `#chDshCards`，工作区文件浏览/预览/@引用与受控终端（`terminal/attach` 流式输入输出，关闭面板即关闭终端）走 `LayerStack.sheet`。`dsh-agent.js` 与 `LingdaDsh` 仅保留为独立调试/兼容模块（`test-dsh-agent-ui.py` 仍要求 `index.html` 保留其 script/link 且 `LingdaDsh.open` 可用），灵搭自身入口不再打开独立 DSH 覆盖层。
   - 正式包保持 `MainActivity` 原有 `FLAG_DEBUGGABLE` 检查（仅 debuggable 开启 WebView 远程调试），不为真机联调放宽该开关；`MainActivity.Bridge.openDshWeb()`（打开 `DshWebActivity`）与独立调试模块 `LingdaDsh.mount` 均保留且不依赖 WebView 调试即可工作，但融合体验不要求打开它们。
   - 还原历史回复时，优先采用 `assistant/message` 中的 `message.source.model`，其次读取消息自带的模型字段或该轮之前的 `model/selection`。缺少记录时显示「未记录模型」和「价格未知」。引擎返回用量时按步骤累加，输入量包含未缓存输入、缓存读取和缓存写入。切换模型只改变后续请求。运行 `python tools/test-chat-dsh-fusion.py` 可验证。
