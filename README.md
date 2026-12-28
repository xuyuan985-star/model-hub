# 灵搭 · 会办事的 AI 搭档

通过「AI 工作」在同一段对话中使用人格卡、手机助手和本机文本工具。也可查看 AI 模型智能榜单、多模态榜、API 供应商实测速度、跨平台比价、订阅套餐、预算选型与 API 额度的安卓小工具。本地模型可离线运行。使用云端模型时，应用会将请求内容发到你配置的接口。

## 界面语言与快讯

「我的 → 语言」可切换简体中文和 English。首次使用默认简体中文，选择保存在设备上。应用界面使用本地词表，切换语言不需要网络、模型密钥或重启，也不改写聊天记录和输入内容。

「快讯」按时间展示图文，取消旧版置顶公告。公开源的标题和摘要随界面语言切换，可展开查看原文。优先加载来源配图，离线或图片不可用时显示本地插画。外站全文及没有译文的自订 RSS 会保留原文，使用个人模型翻译需主动触发。

运行 `node tools/build-news.mjs` 抓取公开源并复用相同原文的译文。自动刷新任务会调用 `tools/news-bilingual.py` 补缺，模型只在构建机缓存。旧镜像不能覆盖已匹配的双语稿。新增界面词条请同步更新 `web/seed/ui-en.json`，用户内容容器请标注 `data-no-i18n`。验证用例见 `tools/test-language.py`、`tools/test-news-ui.py` 和 `tools/test-news-data.mjs`。

## 安装与更新

到 [Releases](https://github.com/xuyuan985-star/model-hub/releases/latest) 下载 `modelhub.apk` 安装到手机。

**GitHub 版 1.1.6 用户请保留旧版数据。** 从 1.1.7 起公测包更换了签名，无法直接覆盖 1.1.6。卸载会删除本机数据，配置导出无法完整备份游戏存档和聊天记录。仍需这些数据时，请保留旧版。

融合版可在「我的 → 检查更新」检查同签名的新版。安装包适用于 ARM64 Android 设备。公开 Release 仅提供正式包名的安装文件。

### [灵搭 1.1.9 公测版（10114）](https://github.com/xuyuan985-star/model-hub/releases/tag/1.1.9)

如果 1.1.7、1.1.8 或早期 1.1.9 仍提示「已是最新」，可[直接下载新版 APK](https://github.com/xuyuan985-star/model-hub/releases/download/1.1.9/modelhub.apk)，保留原应用并覆盖安装。该历史版本安装后在「我的 → 设置 → 版本更新」核对版本码 10114。

- 在「我的 → 工作与工具」点「桌宠」即可打开控制页，原有语音陪伴入口保留。
- 首次启动可登录、注册或跳过登录。游客可离线使用本机功能，权限引导可逐项或整体跳过。
- 选中已授权的账号专属文字模型后，可按次确认翻译快讯。支持工具调用并已开通手机助手的模型可从「AI 工作」输入 `/手机` 加任务目标，也可以从手机助手发起任务。仍需系统授权和操作审批。
- 游戏大厅同步显示新解锁的成就。对决加入投掷及命中等音效，支持静音。

### 其他功能

- [奶蛙](docs/naiwa.md)是抽卡和电子斗蛐蛐里的隐藏角色。
- 商业街开放第六地区「星钻秘境」和困难夜巡，抽卡图鉴有了独立页面。
- 从「我的」注册灵搭账号，邀请码选填。已注册用户也可以补填邀请码，获分配的专属文字模型会出现在「AI 工作」里。
- [AI 工作](docs/work-1.1.8.md) 支持分别选择文字、生图和视频服务，明确提出创作请求后可在当前会话跟踪进度。

本仓库前端兼容 Android Chrome 91 WebView：CSS 禁用 `:is()`、`:where()`、`:has()`、`color-mix()`、`oklch()` 及原生嵌套，JS 禁用 `.at(` 与 `Object.hasOwn(` 调用，`layer-stack.js` / `select-upgrade.js` / `theme-bridge.js` 保持严格 ES5。提交前运行兼容性门禁 `python tools/check-chrome91.py`。

自行构建时，[账号服务](card_service/ACCOUNT.md)需要配置 HTTPS 地址，未配置时保持离线。《寻找伪鱼》仅保留独立网页导出。Android 构建排除其专属素材和脚本，对决仍使用共用角色头像。[私有存档试验](docs/card-cloud-1.1.8.md)与[本机管理页](card_service/README.md)继续使用独立测试库。

## 页面与离线数据

游戏大厅默认展示最新加入的游戏。本地游戏在 `web/js/library.js` 的游戏列表末尾追加，网页游戏在 `web/seed/web-games.json` 末尾追加。两个分区都按登记顺序倒排。存档、成就和好友排位沿用各游戏的固定 ID。

底栏包括榜单、AI 工作、游戏、快讯和我的。

「我的」现行分组（`web/js/views-more.js` 的 `viewMine`）：
- 顶部：账户卡 `#mineAccount`、每日奖励 `#mineRewards` 与「账户余额」卡片（含充值/余额按钮 `#add`）。
- 「AI 与工具」：两张大工具卡（`.mine-tool-grid` 内 `.mine-tool-card`）——手机助手 `#phoneOpen`、本机 DSH `#mineDsh`（`views-more.js` 现执行 `Chat.open({ engine: 'dsh' })`，进入当前对话并选用 DSH 引擎，不再调 `LingdaDsh.open`）；下方列表行为桌宠 `#minePet`、插件工坊 `#wsOpen`、端侧模型 `#mineLlm`（早期 `#llmOpen` 已更名）。
- 「数据与服务」：API 用量统计 / 用量统计 `#mineUsage`（走 `AppRouter.open('usage', { tab: 'stats' })` 路由页，不强开对话层）、用量与额度中心 `#mineUsageHub`（`AppRouter.open('usage', { tab: 'quota' })`）、低余额提醒 `#mineAlert`、积分 `#minePoints`、公益 API 申请 `#minePublicPool`。
- 在「榜单与价格」直接选择显示币种、混合价比例、榜单档位和数据抓取线路，或打开数据源 `#mAa`。
- 「外观与系统」包含外观与主题 `#mineTheme`、权限引导 `#mPermissions`、检查更新 `#mineUpd`、存储与备份 `#mineStorage` 和致谢 `#mineThanks`。从子页返回时，系统返回键与页内返回按钮都会回到「我的」原滚动位置。

弹层与返回键：所有动态弹层统一走 `web/js/layer-stack.js` 的 `LayerStack`（`sheet` / `modal` / `confirm` / `picker` / `attachExternal`），`app.js` 原 `openSheet` / `confirmSheet` / `openDlg` / `pickDlg` 只是 legacy `#sheet`/`#dlg` 的薄包装并同样纳入 LayerStack 栈；原生 `<select>` 由 `select-upgrade.js` 升级为按钮 + picker。z-index 统一走 `web/css/tokens.css` 的 `--z-*` 标尺（`--z-tabs:10`、`--z-screen:20`、`--z-float:34`、`--z-mask:39`、`--z-sheet:40`、`--z-modal:50`、`--z-nested:55`、`--z-gp-fx:68`、`--z-toast:70`、`--z-system:80`），`#toast` 恒在最上且 `pointer-events:none`。全库 `window.__onBack` 只在 `layer-stack.js` 赋值一次并同步返回布尔值，各模块经 `BackDispatcher.register(name, fn, priority)` 按优先级分发：10600 card-backup / reg-account（按需注册，含 LayerStack 更高层让位检查）→ 10500 viewer（其上无 LayerStack 弹层时才关）→ 10000 layer-stack → 1200 app-router → 1100~600 各整屏模块（media 1100、access-guide 1000、reward-center 900、tycoon 800、duel 750、llm 700、phone-agent 650、dsh-overlay-* 650（LingdaDsh 独立调试覆盖层保留项，`LingdaDsh.open` 全屏覆盖层）、chat 600；同优先级后注册者先执行）→ 10 app-base（游戏/抽卡、工坊来源感知返回、子页直接回到「我的」、榜单子模式回退，根层返回 false 交系统）。融合后的本机 DSH 对话不再有内嵌分段项：在 AI 工作层内的返回与普通灵搭对话一致——工作区文件、受控终端等 LayerStack 弹层先由 10000 `layer-stack` 关闭，其次由 chat(600) 依次关附件/相机、侧边抽屉、子页/模型选择、工具箱、页面面板，最后关闭 Chat 层；切到底栏其他 tab 时 `Chat.park()` 驻留保留 DSH 引擎选择、会话草稿与流式状态。

- **榜单**默认显示智能体榜。顶部分段可切换价格、中文、大语言、生图、视频和场景。「全部榜单 → 供应商速度」可比较吐字速度、首字延迟和报价。
- **价格**位于「榜单 → 价格」，支持按平台查看、跨平台比价、订阅套餐和算费用。
- **AI 工作**首页为 2×2 轻能力卡（第一张即「本机 DSH」，`data-chact=openDsh`；另有电脑任务、手机助手、插件与技能）+ 单行横滑 chips；输入区为一张圆角卡（左＋展开 4 列宫格，右三态合一主按钮：空输入=麦克风、有字=发送、运行中=停止，另保留唯一 `[data-chact=voice]` 听写入口）；会话抽屉含顶部搜索、行尾 ⋯ 菜单（重命名/置顶/归档/删除二次确认）、4 个快捷入口、3 行次要项与底部全宽新建会话。原「助手对话 | 本机 DSH」分段条（`.ch-segbar`）与内嵌 `.ch-dsh` 独立页已移除：本机 DSH 是当前对话的一种执行引擎（`s.engine==='dsh'`），与云端模型、端侧模型并列在模型选择器中（`LayerStack.picker` 末尾有「本机 DSH 引擎」分组，`.ch-sub` 模型子页有 `#chDshCat` 本机 DSH 引擎区）。开启入口全部汇入当前对话：AI 工作首页 2×2 能力卡第一张「本机 DSH」（`data-chact=openDsh`）、我的页「本机 DSH」工具卡（`#mineDsh`，执行 `Chat.open({ engine: 'dsh' })`，不再调 `LingdaDsh.open`）、工具箱 `workbench.js` 的 DSH 状态卡（「在当前对话使用」`openDsh`、「工作区文件」`openDshFiles`、「本机终端」`openDshTerm`、「连接引擎」`dshInit`）以及输入区＋号扩展面板里的 DSH 入口。融合交互：用户在同一个灵搭聊天输入框发消息，DSH 的流式回复与思考直接显示为灵搭原生 assistant 气泡（provider 显示「本机 DSH」、模型显示本机模型服务名），工具调用以灵搭气泡内折叠卡 `.ch-dtool`（`data-st=run/ok/err`，含参数摘要与执行结果）展示；审批卡（`allowOnce` / `reject`）与提问卡（单选/多选/`custom` 文本/`plan-review`，timed 提问超时回 `ASK_TIMED_OUT`）以灵搭风格卡片显示在输入框正上方的 `#chDshCards` 容器；工作区文件浏览/预览/@引用到输入框、受控终端（`terminal/attach` 流式输入输出，关闭面板即关闭终端）都用灵搭统一 `LayerStack.sheet` 弹层呈现。实现上，`web/js/chat-dsh-fusion.js`（`window.ChatDshFusion`）与 `web/css/chat-dsh-fusion.css` 由 `index.html` 在 `dsh-agent.js` / `dsh-agent.css` 之后引入；传输直接复用原生桥 `w.workRequest` 的 `dsh_*` op（18+1 个原生 op）与原生推送 `window.__dshNativeEvent`（数组批次），经 `session/follow`（snapshot + event + assistant-stream compact chunks）同步消息与工具状态，经 `session/prompt`、`session/cancel`、`session/create`、`session/selectModel`、`session/modelCatalog`、`commands/execute`（`/compact`）、`workspaceFiles/list`、`workspaceFiles/read`、`userQuestions/*` 与 `$events` waterfall outcome 完成交互。原生桥 Java 侧：`DshAgentBridge`（`dsh_*` op、waterfall 原生处理与转发、`workRequest` 回调 `window.__workResult`）、`DshMuxClient` / `DshMuxProtocol`（OkHttp WebSocket 连 `/api/remote.mux`）、`WorkHost`（Linux rootfs 自动准备与 PRoot 拉起 `dsh web`、token Cookie 配对、插件桥异步 pending WS 支持）均已实现并上真机验证引擎能启动并连接；首次连接会自动展开内置 `linux.ldx.gz` 运行环境（约 1.6 GB，前端显示解压进度），无需先去其他工具准备 Linux。`dsh-agent.js` 与 `LingdaDsh` 仍保留在包内作为独立调试/兼容模块（其 UI 测试 `test-dsh-agent-ui.py` 仍要求 `index.html` 保留它的 script/link 且 `LingdaDsh.open` 可用），但灵搭自身入口不再打开独立 DSH 覆盖层。`DshWebActivity` 仍存在于原生（原生 `dsh_open_web` 入口），融合体验不要求打开它。开启视觉后，聊天会同时发送当前人格卡的提示词和形象图。
- **手机助手**使用支持工具调用的云端模型。仅查询指定应用时回传是否找到。跨应用操作需要手动启用无障碍服务，执行时会向所选接口发送屏幕文字。可通过控制条或任务通知停止。本项目移植的 DSH Go 模块见[来源说明](web/assets/licenses/dsh-go.md)。
- **游戏**包括抽卡、商业街、对决和电子斗蛐蛐。成就大厅可以查看已接入游戏的奖杯和领取奖励。商业街统一使用像素角色，未分配专属图的型号在卡面标注「待补专属」。
- **快讯**汇总远程资讯与本机记录的上新、调价信息。英文列表、X 帖子和文章可以点按翻译，使用 AI 工作当前模型。选择云端模型时会发送待翻译文字，可能产生费用。翻译按段处理，点击停止后不再提交后续段落。译文仅在内存中缓存，按日汇总的翻译用量会计入 AI 工作统计。
- **电子斗蛐蛐**在「抽卡」页，进入即自动比赛。支持单挑、三人乱斗、双人组队、三人挑战，可暂停、加速、连续观赛和回看原局。六套示例技能不参与抽卡或资源结算。配置见 [对战配置说明](docs/brawl.md)。
- 在「我的 → 数据抓取线路」切换线路，在「我的 → 存储与备份」手动刷新全部数据或导出配置。

首次启动可直接读取 APK 内置的 9 份数据快照。后续优先使用有效缓存，后台刷新失败时保留本地数据。供应商速度、生图和视频在首次进入对应榜单后才参加自动刷新。切换到「仅直连原站」或「仅国内镜像」会限制快照获取线路。

### 会话内切换模型

点「AI 工作」顶部的模型名即可选择模型。DSH 会话将模型选择和发送按点击顺序交给引擎。正在生成的回答保留原模型，新消息使用确认后的选择。切换失败时，等待发送的内容回到草稿。普通云端对话可以在回复中途选择下一轮模型。端侧模型与云端之间仍隔离会话，避免自动上传本地历史。

用 `python tools/test-model-switch.py` 验证连续选择、切换中发送、失败恢复、旧会话重开和多轮对话。用 `python tools/test-chat-dsh-fusion.py` 验证 DSH 融合链路。

普通对话和本机 DSH 共用接口与模型。点会话顶部的模型名，再选「切换接口」，确认后从下一条消息生效。同一服务商的多把密钥可以分别命名。模型列表获取失败时可以手填模型 ID。接口测试会发起一次简短的模型请求，可能产生费用。

用 `python tools/test-shared-api.py` 验证切换失败回退、不同密钥的错误提示、锁屏凭据验证和历史会话恢复。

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

DSH 深度融合离线测试运行 `python tools/test-chat-dsh-fusion.py`（覆盖融合引擎选择、消息/工具卡、审批与提问卡、文件与终端弹层及返回链）。

### 灵搭完整版构建

Windows 融合版在签名前运行 `tools/slim-apk.py`。脚本检查编译后的清单已开启 `extractNativeLibs`，再无损压缩原生库。Linux 运行包、GGUF 和 Gecko 资源沿用原存储方式。随后照常执行 zipalign 和签名。需要对比原体积时，可在本次构建设置 `LINGDA_SKIP_SLIM=1`。

Windows 构建需要 Python 3.11 或更新版本。下载 [DSH Go v2.3.3 官方 arm64 APK](https://github.com/ccch1mneyyy/dsh-Go/releases/download/v2.3.3/dsh-go-2.3.3-arm64.apk)，将 `DSH_GO_APK` 指向这个文件。该 APK 的 SHA-256 为 `247c73755d1a64f140fee799ac086170dee08ac05acbdc6b3dfd4bf190bf97fd`。[重打包脚本](tools/assemble-dsh.py) 校验发行文件、上游签名和转换后的文件系统，只从上游 APK 提取 Linux arm64 运行环境、原生库与许可。可设置 `DSH_CACHE` 复用转换缓存。

先按下文构建 Remote，再在同一 PowerShell 中设置 `$env:SKIP_BUNDLED='1'` 并运行 `./tools/build-apk-win.ps1`。该选项只跳过预装端侧模型。普通开发包可省略 `DSH_GO_APK`，此时不含本机 Linux 和 Remote。公开发行构建需要同时配置 `DSH_GO_APK`、`LINGDA_REMOTE` 和账号服务地址 `LINGDA_ACCOUNT_ORIGIN`。

完整版使用 r17 运行环境，内含 DSH 0.3.0-rc.2 和 Node.js 24.22.3。已有 r15 环境与 r17 共用 Ubuntu 24.04.5 底座。通过底座和路径校验后，升级只替换清单指定的 15 个引擎路径，保留用户目录和工作文件。覆盖安装前无需删除旧环境。实现来源见[运行环境与授权说明](web/assets/licenses/dsh-go.md)。

打开「AI 工作 → 工具」准备本机环境，首次展开预留 1.6 GB。模型需在 API 设置中声明工具能力，手动文本工具可离线使用。插件目录快照来自 https://go.chimneys.ai/market/index.json 。电脑任务需要本人运行的 DSH 电脑端，授权与执行状态由电脑端管理。首次打开可以选择功能并逐项申请权限，也可全部跳过。以后在「我的 → 权限引导」中补开。上游版本及许可见 web/assets/licenses/dsh-go.md。

### 管理 AI 工作会话

在左上角打开侧栏，点放大镜搜索会话标题和消息正文。多个关键词用空格分隔，顺序、大小写和全半角不影响匹配。点结果会定位到最近匹配的消息，用上下箭头查看其他匹配。搜索包含已归档会话，不搜索未发送的草稿或手机助手回传。

长按会话或点「⋯」可置顶、改名、归档或删除。「管理 → 已归档」可以查看和恢复。归档不清除记录或用量，向已归档会话发送消息会自动恢复。上述操作只作用于灵搭本机，不会删除电脑端的记录。

切换对话时分别保留输入内容。本机保存最近 30 条手动输入的文字草稿，重启后可继续编辑。图片、配对链接和自动填入的内容不会作为文字草稿保存。会话专项测试运行 `python tools/test-chat-history.py`。

侧栏与会话管理可以按「进行中」「待办」「未读」筛选，数量按会话统计。点结果能直接定位到任务或清单。在其他对话或页面收到电脑回复、手机任务结果或生成作品时，「AI 工作」会提示未读。点「查看结果」回到原会话，多条结果用上下箭头逐条查看。查看归档内容不会自动取消归档。

从榜单、插件工坊或手机助手带入内容时，如遇草稿、待发图片或创作模式，可取消或另开对话。普通文字可以明确选择合并为草稿。清单可只带入未勾选项，电脑回复可点「带回对话」，均可编辑后再手动发送。本机 Linux 的输入、处理方式和结果在各会话内独立暂存，重启后清除。

内测版为每段对话分别保存创作模型和画幅，新对话从普通对话开始。重新进入 AI 工作会优先查询当前会话的未完成作品，再恢复其他会话，最多并行查询两项。查询只使用已有任务编号。删除会话会停止本机查询，云端任务仍可能继续执行。

联动回归使用 `python tools/test-chat-activity.py`、`python tools/test-chat-handoff.py`、`python tools/test-trial-sessions.py`、`python tools/test-computer-session.py` 和 `python tools/test-voice-session.py`。这些脚本在本机模拟服务回包。

### 在当前对话使用工作工具

支持工具调用的模型可根据用户请求提出操作。确认卡列出执行对象、输入内容与数据去向，确认后才调用。切换模型或账号需要重新发起请求。

- 电脑上安装 [DeepSeek Harness 桌面端](https://deepseek.com/harness/)，在「扩展 → 插件管理」选择从 npm 安装 [`ds-harness-remote`](https://github.com/liguobao/ds-harness-remote/blob/main/docs/installation.zh.md)。重启桌面端，打开侧栏 Remote，在登录页选「DSH Go → 生成配对二维码」。
- 在灵搭「AI 工作」输入 `/电脑 配对` 或 `/pc`，扫码、从相册识别或粘贴 Remote 配对链接。灵搭仅支持 Remote 中继配对，无法使用 DSH Go 桌面端的局域网二维码。核对 HTTPS 服务地址、电脑名称和指纹后，将手机显示的 8 位验证码输入电脑端，点「确认绑定」。验证码只能提交一次，输错需重新生成二维码。
- 配对资料由 Android Keystore 保护并保存在本机。手动断开会停止自动重连。换电脑前请先移除本机配对，并在旧电脑端撤销设备授权。
- 也可展开「使用 DSH Web 地址」，粘贴本人主机的 HTTPS 链接。该方式仅在当前 Activity 内有效。两种方式都可在当前对话说「发给电脑，整理项目摘要」，查看进度、读取回复及停止任务。每段对话使用独立的电脑会话。
- 构建 Remote 需要包含 [DSH Go v2.3.3 提交](https://github.com/ccch1mneyyy/dsh-Go/tree/da15c4d81b3c56b58c070838898fcb7a3df33d73) 的 Git 仓库、[Dart SDK 3.14.3](https://dart.dev/get-dart/archive)、Git 和 tar。在 PowerShell 运行 `./tools/build-remote.ps1 -DshRoot <DSH-Go仓库> -BuildDir <尚不存在的仓库外目录>`。脚本从固定提交提取 `dsh_remote` 和 `dsh_client`，可让上游工作区继续停留在 main。它使用灵搭的 `remote/pubspec.lock` 和配对适配层，生成 Linux arm64 程序并设置当前进程的 `LINGDA_REMOTE`。
- 离线测试请在构建目录的 `model-hub/remote` 中另运行 `dart build cli` 生成宿主机程序，再回到本仓库运行 `python tools/test-remote.py <宿主机程序路径>`。
- 模拟电脑端协议的测试见 `tools/ComputerReplyTest.java`，需 org.json 20240303。对话工具和离线播放回归使用 `python tools/test-offline.py`。

### 语音与安装包

Android 版本内置 Linux / DSH 和网页兼容引擎，使用一个 APK 安装。打包时不再携带语音识别模型或相关 ONNX 运行库。麦克风入口优先使用 Android 已有的设备端识别，若只能用可能联网的系统识别服务，首次使用前会提示并请求确认。无可用识别服务时可使用输入法。朗读继续使用系统中文语音。旧版解压到应用目录的语音识别模型在升级后清理。

两个 Android 构建入口均通过 `tools/app-assets.py` 选择资源并校验产物。可单独运行 `python tools/app-assets.py --check <APK>` 复核。

### 内测包

内测包的包名为 `app.modelhub.trial`，使用独立的数据目录。桌面图标名为「灵搭·内测」。内置模型仅在该包内启用，不向正式版同步。

构建时先安装 Python cryptography，用 `python tools/seal-trial.py <仓库外的私有文件>` 在终端输入内测凭据。设置单独的 BUILD_DIR 和 DIST_DIR，再运行 `./tools/build-apk-win.ps1 -TrialInput <私有文件>`。签名证书是公开信息，包内共享密钥仍可被提取。内测包、中间构建产物和私有输入文件都不应公开上传。分发前用 `python tools/check-variants.py <正式包> <内测包>` 核对。

内测版打开「AI 工作」默认选中 MiniMax M4，顶部可以切换对话模型。在普通对话直接说「画一张雪山日出」或「做一段 5 秒松林视频」。在当前用户明确提出生成需求且模型返回对应工具调用时提交。也可用输入框上方的「生图」或「视频」手动生成，右侧切换创作模型和画幅。每项任务有独立的可折叠进度小窗，接口返回百分比时显示实际进度。任务进度和生成作品保存在本机。视频提交后若网络中断，可继续查询原任务。服务端的限时权益和实际计费优先于本地显示。

本次内测权益显示期为北京时间 2026 年 12 月 12 日至 17 日。客户端只显示活动状态，接口可用性由服务端控制。生成视频保存于应用私有目录，播放封面由本机从视频文件提取并缓存。

### 测试机覆盖安装

常规分发包的版本名和版本码由 VERSION 决定。1.1.7 对应 10110。1.1.8 首版对应 10111，修复版对应 10112。1.1.9 首版对应 10113，当前构建对应 10114。若测试机曾安装更高的内部版本码，Windows 构建可附加 `-InstalledCode <手机已安装版本码>`。仅当该值高于常规版本码时，另存到输出目录的 `device-<版本码>` 子目录，显示版本名仍与 VERSION 一致。覆盖安装要保持原包名和签名。后续版本在追平该设备的版本码前，同一台手机仍使用此选项。不要将设备专用包作为常规版本分发。

## 1.1.7 阅读器与 AI 工作

快讯内置阅读器针对常用新闻源选取正文，其余站点使用 Mozilla Readability 提取，显示前经过白名单过滤。加载原文失败时保留摘要或本次运行中已读取的内容。公开文章和自订 RSS 使用独立的 HTTPS 客户端，首次构建时会从 Maven Central 获取依赖并校验 SHA-256，详情见 tools/reader-deps.py。组件许可见 web/vendor/NOTICE.txt。

在「AI 工作 → 工具箱 → 插件工坊」或对话中输入 `/插件` 打开工坊。表格转换、文本去重和时间戳换算可直接在手机上使用。安装「灵搭文本」后可在本机 DSH 中整理 JSON、提取 Markdown 大纲。选中动作后可填入示例、运行、复制结果或带回对话。带回的文字只会进入草稿。

第三方 DSH 插件默认停用，启用前请核实来源与权限。只有本机服务实际返回且支持的动作才会显示运行按钮。灵搭不显示 DSH Go 的原生面板。「App 插件」可管理手机主题、效果和桌宠。社区说明默认在本地生成，主动选择「AI 解读」才调用模型。

维护插件目录时使用 `node tools/sync-work-market.mjs`。脚本核对官方市场索引、版本信息、静态扫描结果和 npm 元数据，按随包 DSH 与 Node.js 版本生成 `web/seed/work-market.json`。该清单随 APK 签名，手机端仅允许安装清单中锁定的包名与版本。

连接电脑后可以在输入框输入 /电脑 加空格和任务文本。确认后只把指定文字交给已连接的电脑。该快捷命令不会把任务或电脑回复发给聊天模型。普通对话里的电脑工具仍需确认。语音陪伴可查看听写字幕、暂停和打断朗读，切到后台时释放麦克风，回到前台需手动继续。
