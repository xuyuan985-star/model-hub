# 第 8 条 · 次级 / 子页面布局与动效统筹规划

> 范围：**只规划次级 / 子页面**。本文成稿时的 5 个主 tab 为「榜 / 价 / 抽 / 讯 / 我」（t5/t11 历史快照）。
> **现行状态注记（阶段 1–4 改造后）**：现行底栏 5 个 tab 为 **榜单（rank）/ AI 工作（chat）/ 游戏（game）/ 快讯（news）/ 我的（mine）**。价格（`price`）是榜单内的 `rankMode='price'`，抽卡在游戏 tab 内。本文 §1–§7 中的像素值、静态 z-index 数字（z11 / z31 / z38 / z41）与「逐层包装 `__onBack`」均为 **t5/t11 历史实测快照**，仅作回溯；现行弹层标尺、返回键分发与「我的」入口以 **§0.1、§1.5 末「现行入口补充」及 §7 首注记** 为准（真源：`web/css/tokens.css`、`web/js/layer-stack.js`、`web/js/app-router.js`、`web/js/views-more.js`）。
> 基线：分支 `dev`，360×767 / dsf3 / isMobile / hasTouch（Chrome 91 WebView）。
> 所有像素值来自 `tools/_t5-sub.cjs`、`tools/_t5-book.cjs`、`tools/_t5.cjs` 的实测（报告 `shots/t5-sub.json`、`shots/t5-report.json`），不是估算。
> 配套验收脚本：`tools/_t5.cjs`（46 项断言全绿）、`tools/_t5-sub.cjs`、`tools/_t5-book.cjs`。

---

## 0. 术语与层级

### 0.1 现行统一弹层与返回键（现行真源）

- **弹层组件**：新建弹层统一走 `web/js/layer-stack.js` 的 `LayerStack`（`sheet` / `modal` / `confirm` / `picker` / `attachExternal`），动态节点挂在 `#layerHost`（`.ld-mask` + `.ld-sheet` 或 `.ld-modal`，含 `.ld-head` / `.ld-title` / `.ld-close` / `.ld-body` / 可选 `.ld-foot`）。关闭播 `.out` 动画，约 160–180ms 后清理节点（legacy `#sheet` / `#dlg` 置回 `hidden`）。
  - `app.js` 的 `openSheet` / `confirmSheet` / `openDlg` / `pickDlg` 是 legacy `#sheet` / `#dlg` 薄包装，同样登记进 LayerStack（`kind` 分别为 `sheet` / `sheet` / `modal` / `modal`）。
  - `LayerStack.confirm` 返回带 `.close` 方法的 Promise<boolean>，支持 `requireCheck`（勾选后才点亮主按钮）与 `tone:'danger'`（参数名以 `layer-stack.js` 实现为准，调用方亦有传 `danger:true`）；`okId` / `cancelId` 同一时刻只挂在最上层确认框上，上层关闭后自动恢复给下层。
  - `LayerStack.picker` 支持分组胶囊筛选（`.ld-gchip`）、搜索（≥8 项自动开启或 `search:true`）、多选底部确认栏、图标圆章、勾选圆框与 `disabledReason`；单选点击立即触发 `onPick(value)` 并在退场结束后 resolve 所选 value。
  - `web/js/select-upgrade.js` 把原生 `<select>` 包进 `.ld-sel-wrap` 并替换为 `button.sel.ld-sel`（原 select `opacity:0`、`position:absolute` 覆盖在按钮区域但不拦指针，保留 `value` setter 同步与 `change` 事件派发）。
  - 整屏模块内部的浮层（如 chat 的 `.ch-side` / `.ch-sub` / `.ch-page` / `.ch-pop`）通过 `LayerStack.attachExternal` 收编进栈，退出/隐藏时 `detachExternal` 同步摘栈。
- **z-index token 标尺（`web/css/tokens.css`）**：

| token | 值 | 用途 |
|---|---|---|
| `--z-tabs` | 10 | 底栏 `#tabs` 与底部浮动标签 |
| `--z-screen` | 20 | 整屏子页、`.ld-router-screen`、`trackScreen` 屏幕层起点 |
| `--z-float` | 34 | 悬浮宠物等浮动组件基准 |
| `--z-mask` / `--z-sheet` | 39 / 40 | sheet 类弹层默认遮罩 / 本体基准 |
| `--z-modal` | 50 | modal / 确认框本体基准（对应遮罩 49） |
| `--z-nested` | 55 | 叠层内部嵌套 |
| `--z-gp-fx` | 68 | `game-polish.css` 弹层/特效（`game.css` 全屏抽卡 `.gp-ov`/`.gp-detail` 仍为 90/92，由 `Game.handleBack` 关闭） |
| `--z-toast` | 70 | 全局 `#toast`（`z-index:var(--z-toast)!important`、`pointer-events:none`，恒在最上且不挡点击） |
| `--z-system` | 80 | 系统级最高层 |

- **运行时内联 z 分配规则**（`layer-stack.js`）：
  - 屏幕层：`trackScreen` 监听默认屏幕选择器（`.ch`、`.vw`、`.vw-mask`、`.duel`、`#tycoonLayer`、`.pa`、`.llm`、`#fishGame`、`#accessGuide`、`.registration-page`、`#cardBackup`、`#bfArena`，另 `AppRouter` 注册 `.ld-router-screen`）。可见的非 `.vw/.vw-mask` 屏幕节点按打开顺序分配内联 `z-index = 20, 21, ...`，隐藏时清空内联 `zIndex`。查看器特殊处理：`.vw-mask` 取 `max(40, maxLayerZ()+1)`，`.vw` 取比它更高的值（保证 viewer 打开时位于已开弹层之上），`.vw-menu` 取 `vwZ+1`。
  - LayerStack 弹层（`relayout`）：基础 `baseZ = max(19, vwZ+1)`（`.vw` 可见且有内联 z 时），依次遍历未退场条目，`pref = external ? 49 : (kind === 'modal' ? 49 : 39)`，遮罩 `m = max(pref, topZ+1)`、本体 `s = m+1`，随后 `topZ = s`。因此**无遮挡时首个 sheet（含 legacy `#sheet`）为 39/40，首个 modal / confirm / picker（modal 形态）/ external 为 49/50**（若先有 sheet(40)，modal 仍取 `max(49, 41)=49` → 49/50；再往上叠加为 51/52 依次 +2）。
  - 旧 CSS 里的 `z-index:12000/9001/9000/96/98` 等弹层野值及 `body.xxx-open #toast` 补丁已清理。
- **路由层（`web/js/app-router.js`）**：`AppRouter.open(name, params)` 创建 `.ld-router-screen`（标题栏 `.ld-screen-hd` + 返回钮 `.ld-screen-back` + 内容 `.ld-screen-bd`），内部调用 `LayerStack.trackScreen` 获得屏幕 z；栈非空且为最高整屏层时由 `BackDispatcher` 优先级 1200 消费返回键，退栈后通过 `routeToPlace` 智能恢复来源位置（来源在对话层则重开对话且不重复闪动 tab，来源在工作台等底页则保持底页不闪动）。
- **返回键单一出口（`window.__onBack`）**：
  - 全库 `window.__onBack` **只在 `layer-stack.js` 赋值一次**：`function () { return dispatcher.back(); }`（同步返回布尔值），任何模块不再覆盖或包装它。
  - 各模块改用 `BackDispatcher.register(name, fn, priority)` 注册（返回注销函数）。分发规则：**priority 数值大者先执行；相同 priority 后注册者先执行**；某个 handler 返回 truthy（通常 `true`）立即消费并返回 `true`；抛异常按 `false` 处理继续向下；全部不消费时返回 `false`（原生层据此退出或最小化）。

| priority | 名称 | 职责 |
|---|---|---|
| 10600 | `card-backup` / `reg-account`（按需注册） | 云存档/注册流程或账户资料页打开时处理内部回退（若 `LayerStack.topZAbove(z)` 有更高弹层则返回 false 让位） |
| 10500 | `viewer`（app.js） | `.vw` 打开且 `!LayerStack.topZAbove(vz)`（viewer 之上没有弹层）时关闭 viewer 并返回 true，否则返回 false 让上层弹层先关 |
| 10000 | `layer-stack` | 关闭 LayerStack 栈顶条目；external 条目调其 `onBack`，若 `onBack()` 返回 false 则不关闭但**仍消费返回键**（返回 true），防止按键穿透到下层页面 |
| 1200 | `app-router` | 路由栈非空且栈顶 `.ld-router-screen` 是最高可见屏幕层时退栈（先询问该路由 `onBack`） |
| 1100 / 1000 / 900 / 850 / 800 / 750 / 700 / 650 / 650 / 600 | media / access-guide / reward-center / fish / tycoon / duel / llm / phone-agent / `dsh-overlay-*`（LingdaDsh 独立调试覆盖层保留项，`LingdaDsh.open()` 全屏覆盖层，内部子视图→会话→关闭覆盖层）/ chat | 对应整屏浮层的内部回退（phone-agent 与 dsh-overlay 同为 650，后注册者先执行）；chat 内部顺序由 `Chat.handleBack` 与各 external 的 `onBack` 协同（附件宫格/相机 → 侧边抽屉 → 子页/模型选择 → 工具箱内嵌子页 → 工具箱子页 → 页面面板 → 关闭或驻留对话层）；融合后的本机 DSH 对话无内嵌分段项，工作区文件/受控终端等 LayerStack 弹层先由 10000 `layer-stack` 关闭，切到底栏其他 tab 时 `Chat.park()` 驻留保留 DSH 引擎选择、会话草稿与流式状态 |
| 10 | `app-base`（app.js） | `GameRoomPilotView` → `RegistrationPage` → `CardBackup` → `Duel` / `Tycoon` → `Game.handleBack` → 工坊（有 `#back` 点详情返回，否则 `AppRouter.backFromWorkshop` 或回 mine）→ 子页直接回 `mine` → 榜单子模式（价格非 `prov` 回 `prov`、`rankMode!=='llm'` 回 `llm`）→ 非 rank tab 回 `rank` → 根层返回 `false` |

### 0.2 t5/t11 历史快照（仅存档参考，非现行值）

| 层 | 形态 | 挂载 | z-index | 谁滚动 | 返回键行为 |
|---|---|---|---|---|---|
| L0 整页 | `#page` 内重绘（`go(tab, sub)`） | `#page` | 0 | `#page` 自己（`overflow-y:auto`） | 逐级回上一级页面，根层返回 false 交系统 |
| L1 底抽屉 | `#sheet` | `body` 末尾 | 遮罩 10 / 本体 11 | `#sheet` 自己（`max-height:86%`） | 关 sheet |
| L2 居中对话框 | `#dlg` | `body` 末尾 | 遮罩 30 / 本体 31 | `#dlg` 自己（`max-height:74%`） | 关 dlg |
| L3 对话层 | `.ch`（AI 对话） | `body` 末尾 | 38（内部 `.ch-mask` 1 / `.ch-sub` 2） | `.ch-body` | 先收子层 `.ch-sub`，再收整层 |
| L4 查看器 | `.vw`（文章 / 实测效果） | `body` 末尾 | 遮罩 40 / 本体 41 | `.vw-body` | 关 viewer |
| L5 抽卡演出 | `#gpOv` / `#gpDetail` | `body` 末尾 | 90 / 92 | `#gpDetail` 自己 | `Game.handleBack()` 先收 |

**返回键优先级（实测链路，`window.__onBack()`）**：

```
viewer(z41) → chat(z38) → dlg(z31) → sheet(z11) → 抽卡 #gpDetail/#gpOv/成就下钻 → 工坊详情 #back
            → 检查更新 / 数据源 / 存储与备份 / 致谢 → 我的
            → 榜单子模式(other→llm) → 价格子模式(→prov) → rank/llm 返回 false
```

- chat.js 排在 app.js **之后**加载，自己包一层 `__onBack`（chat.js:695-699）；排前面会被 app.js:145 的赋值整层覆盖，返回键就关不掉对话层。
- app.js:105 `forceCloseLayers()` 里 viewer 关闭排在最前（app.js:107-108），`go()` 切 tab 时先调它。
- 抽卡演出层（z90/92）**高于** viewer（z41）。演出期间不可能开 viewer，所以不冲突；但工坊 / 我的等子页要开 viewer 时，viewer 必须压在 sheet/dlg 之上 —— 已满足。

---

## 1. 子页面清单（实测）

### 1.1 榜单 tab（`rank`）

| 子页 | 入口 | 形态 | 层级 | 返回键 | 实测首元素 / 行高 / 内容高 |
|---|---|---|---|---|---|
| 其他榜单索引 | `#page [data-rm=other]`（榜单页分段末段） | 整页（L0） | 1 | → 榜单 llm | `DIV.rk-tabs@0` / 62px × 5 行 / 716（刚好一屏不滚） |
| 中文评测 `cn` | `[data-oth=cn]` | 整页 | 2 | → 其他榜单 | `DIV.rk-tabs@0` / 71.2px × 77 / 5683 |
| 智能体 `aa` | `[data-oth=aa]` | 整页 | 2 | → 其他榜单 | `DIV.rk-search@0` / 71.2px × 60 / 4715 |
| 生图 `t2i` | `[data-oth=t2i]` | 整页 | 2 | → 其他榜单 | `DIV.rk-search@0` / 71.2px × 60 / 4554 |
| 生视频 `t2v` | `[data-oth=t2v]` | 整页 | 2 | → 其他榜单 | `DIV.rk-search@0` / 71.2px × 39 / 2997 |
| 场景 `scen` | `[data-oth=scen]` | 整页 | 2 | → 其他榜单 | `DIV.rk-tabs@0` / 76.3px × 23 / 1950 |
| 模型详情 | 点任一 `.row[data-i]` | sheet（L1） | 3 | 关 sheet | 见 §3 |
| 平台报价明细 | 详情 sheet 内「实测效果」/ 官网 | viewer（L4） | 4 | 关 viewer，sheet 原样保留 | 见 §3 |
| 厂商选择 | `vendorDlg` | dlg（L2） | 3 | 关 dlg | `min(86vw,340px)` |
| 对比清单 / 对比表 | `#cmpBar` → `cmpListSheet` / `cmpSheet` | sheet | 3 | 关 sheet | 见 §3 |

### 1.2 价格 tab（`price`）

| 子页 | 入口 | 形态 | 层级 | 返回键 | 实测首元素 / 行高 / 内容高 |
|---|---|---|---|---|---|
| 按平台 `prov` | `#page .seg [data-pm=prov]` | 整页（tab 根） | 1 | → 榜单 | `DIV.seg-wrap@0` / 62px × 60 / 4034 |
| 比价 `cmp` | `[data-pm=cmp]` | 整页 | 1 | → prov | `DIV.seg-wrap@0` / 62px × 60 / 3958 |
| 套餐 `plans` | `[data-pm=plans]` | 整页 | 1 | → prov | `DIV.seg-wrap@0` / 62px × 12 / 970 |
| 算费用 `calc` | `[data-pm=calc]` | 整页 | 1 | → prov | `DIV.seg-wrap@0` / 62px × 52 / 4036（表单卡 418×328） |
| 算费用·按文本算 | `#calcRes` 上方 `.chips [data-cm=token]` | 同页内切换（不换层） | 1 | 同 calc | tokencalc.js 接管 `#calcRes` |
| 模型报价 sheet | `[data-ci]` / 平台行 | sheet | 2 | 关 sheet | — |
| 套餐分组 sheet | `[data-pl]` | sheet | 2 | 关 sheet | — |
| 添加自定义套餐 | `#addPlan` | sheet | 2 | 关 sheet | — |
| 选择平台 | `#pp` 搜索 sheet | sheet | 2 | 关 sheet | — |
| 按哪个模型计价 | tokencalc.js:75 | sheet | 2 | 关 sheet | — |

### 1.3 抽卡 tab（`game`）

| 子页 | 入口 | 形态 | 层级 | 返回键 | 实测 |
|---|---|---|---|---|---|
| 卡包 | `.seg [data-seg=pack]` | 整页（tab 根） | 1 | → 榜单 | `DIV.pad gp gp-packview@0` / 716（`noscroll`，整屏不滚） |
| 成就类型列表 | `[data-seg=ach]` | 整页 | 1 | → 榜单 | 9 个 `.gp-achtype` 73.7px / 面板 100.6px / 1046 |
| 具体成就（下钻） | `[data-achg]` | 整页内下钻 | 2 | `achGroup=null` 回类型列表 | `.gp-subhd` 32px + `.gp-back` 32×32 / 行 87px × 10 / 1155 |
| 奖励 | `[data-seg=reward]` | 整页 | 1 | → 榜单 | 行 66.8px × 11 / 卡片 212×104 / 1975 |
| 图鉴 | 卡包页右侧 `.gp-bookbtn[data-seg=book]` | 整页 | 1 | → 榜单 | 格 104×92.3 / 3 列 / 1971 |
| 图鉴（我的直达） | 我的 `#bookOpen` → `go('game','book')` | 整页（`standalone`，无 seg 栏） | 2 | → 我的 | 首元素 `DIV.pad gp@0`，**没有 seg 栏** |
| 卡牌详情 | `[data-book]` / 开包后点卡 | `#gpDetail`（L5） | 2 | `closeDetail()` | z92，`padding:56px 18px 18px` |
| 开包演出 | 撕满封条 | `#gpOv`（L5） | 2 | `closeOverlay()` | z90，遮罩节点 159~205 个（三次实测 159 / 177 / 205） |

### 1.4 快讯 tab（`news`）

| 子页 | 入口 | 形态 | 层级 | 返回键 | 实测 |
|---|---|---|---|---|---|
| 快讯列表 | tab 根 | 整页 | 1 | → 榜单 | `DIV.tools@0` / 行 130.6px × 60 / 7082 |
| 快讯详情 | 点 `.news-row` | sheet | 2 | 关 sheet | — |
| **文章阅读器** | 详情 sheet `#nOpen`「在应用内阅读」 | viewer（L4） | 3 | 关 viewer，sheet 保留 | `.vw` z41，h1 + 3 段，无 iframe |
| 自定义 RSS 源 | 「自定义源」 | sheet | 2 | 关 sheet | — |

### 1.5 我的 tab（`mine`）

| 子页 | 入口 | 形态 | 层级 | 返回键 | 实测 |
|---|---|---|---|---|---|
| 我的 | tab 根 | 整页 | 1 | → 榜单 | `DIV.sec@0` / 额度卡 187.3×328 / 716 |
| AI 对话 | 底栏第二项「AI 工作」`[data-tab="chat"]`（t11 时为 `#chatOpen`） | 对话层（L3） | 2 | BackDispatcher `chat`(600) 逐级收附件/抽屉/模型选择/工具箱/页面面板后关整层；融合 DSH 对话同链（文件/终端等 LayerStack 弹层先由 10000 关闭） | `.ch` 内联 z（`trackScreen` 分配），`body.ch-open` |
| 插件工坊 | `#wsOpen` → `AppRouter.openWorkshop` / `go('workshop')` | 整页 | 2 | `AppRouter.backFromWorkshop()` 来源感知返回（无来源回我的） | 分段（收录 / 社区 / 已安装等） |
| 工坊·社区 | 工坊分段切换 | 整页内分段 | 3 | 来源感知返回（同 `#wsOpen`） | 行高约 97px（t5 实测） |
| 工坊·已安装 | 工坊分段切换 | 整页内分段 | 3 | 来源感知返回（同 `#wsOpen`） | — |
| 工坊插件详情 | `[data-detail]` / `[data-cdetail]` | 整页内下钻 | 4 | `#back`「‹ 返回工坊」→ 工坊列表 | `padding:8px 16px` 包一个 `.btn.sm.ghost` |
| 币种 / 混合价比例 / 榜单档位 / 线路 | `#pf_cur` / `#pf_bl` / `#pf_dd` / `#pf_dr` | dlg | 2 | 关 dlg | — |
| 低余额提醒 | `#mineAlert` | sheet | 2 | 关 sheet | — |
| 检查更新 | `#mineUpd` → `go('update')` | 整页 | 2 | → 我的 | `#upcard` |
| 数据源 | `#mAa` → `go('aasrc')` | 整页 | 2 | → 我的 | `#aacard` |
| 存储与备份 | `#mineStorage` → `go('storage')` | 整页 | 2 | → 我的 | `#cfg` |
| 致谢 | `#mineThanks` → `go('thanks')` | 整页 | 2 | → 我的 | `.thanks-page` |
| 添加额度账号 / 添加其他平台 | `#add` | sheet | 2 | 关 sheet | — |
| 添加密钥 / AA 密钥 | `#kk` / `#aav` | sheet | 2 | 关 sheet | — |
| 配置导出 / 导入 | 存储页 `#cfg` | sheet | 3 | 关 sheet | — |
| 更新说明 | 更新页 | sheet | 3 | 关 sheet | — |
| 发现新版本 | `Update` 提示 | dlg | 2 | 关 dlg | — |

> `app-base`（优先级 10）记录离开「我的」时的滚动位置。四个子页的页内按钮和系统返回键共用 `BackDispatcher`，一次返回「我的」。从更新通知打开时默认回到「我的」顶部。可运行 `python tools/test-mine-navigation.py` 验证。工坊先处理详情 `#back`，再调 `AppRouter.backFromWorkshop()` 返回入口页。
>
> **现行「我的」页入口补充（阶段 3 后，`views-more.js` `viewMine`）**：
>
> | 分组 | 行 id | 说明 |
> |---|---|---|
> | 顶部账户 | `#mineAccount` / `#mineRewards` / `#add` | 账户卡、每日奖励、账户余额卡（充值/余额） |
> | AI 与工具（大卡） | `#phoneOpen` / `#mineDsh` | `.mine-tool-grid` 两张大工具卡（`.mine-tool-card`）：手机助手、本机 DSH（`views-more.js` 现执行 `Chat.open({ engine: 'dsh' })`，进入当前对话并选用 DSH 引擎，不再调 `LingdaDsh.open`） |
> | AI 与工具（列表） | `#minePet` / `#wsOpen` / `#mineLlm` | `.mine-action` 列表行：桌宠、插件工坊、端侧模型（替代旧 `#llmOpen`） |
> | 数据与服务 | `#mineUsage` / `#mineUsageHub` / `#mineAlert` / `#minePoints` / `#minePublicPool` | 用量统计、用量与额度中心、低余额提醒、积分、公益 API 申请 |
> | 榜单与价格 | `#pf_cur` / `#pf_bl` / `#pf_dd` / `#pf_dr` / `#mAa` | 显示币种、混合价比例、榜单档位、数据抓取线路、数据源 |
> | 外观与系统 | `#mineTheme` / `#mPermissions` / `#mineUpd` / `#mineStorage` / `#mineThanks` | 外观与主题、权限引导、检查更新、存储与备份、致谢 |
>
> 注：`#chatOpen`、`#bookOpen`、`#mineBackup`、`#mineSkin`、`#mineUpdate` 不再是当前我的页入口 id。
>
> **本机 DSH 深度融合（现行）**：本机 DSH 是当前对话的一种执行引擎（`s.engine==='dsh'`），与云端/端侧模型并列于模型选择器（`LayerStack.picker` 末尾「本机 DSH 引擎」分组、`.ch-sub` 的 `#chDshCat`），无 `.ch-segbar` 分段条与内嵌 `.ch-dsh` 独立页。开启入口全部汇入当前对话：AI 工作首页 2×2 能力卡第一张「本机 DSH」（`data-chact=openDsh`）、我的页 `#mineDsh`（`Chat.open({ engine: 'dsh' })`）、工具箱 `workbench.js` 的 DSH 状态卡（`openDsh` / `openDshFiles` / `openDshTerm` / `dshInit`）与输入区＋号扩展面板的 DSH 入口。DSH 流式回复与思考显示为灵搭原生 assistant 气泡（provider「本机 DSH」），工具调用为气泡内折叠卡 `.ch-dtool`（`data-st=run/ok/err`），审批卡（`allowOnce` / `reject`）与提问卡（单选/多选/`custom` 文本/`plan-review`，timed 超时回 `ASK_TIMED_OUT`）渲染在输入框正上方的 `#chDshCards`，工作区文件与受控终端（`terminal/attach`）走 `LayerStack.sheet`。实现见 `web/js/chat-dsh-fusion.js`（`window.ChatDshFusion`）与 `web/css/chat-dsh-fusion.css`，由 `index.html` 在 `dsh-agent.js/css` 之后引入；`dsh-agent.js` 与 `LingdaDsh` 仅保留为独立调试/兼容模块，灵搭自身入口不再打开独立 DSH 覆盖层。

---

## 2. 统一规范

### 2.1 标题区（顶栏已删，子页用什么做标题）

主页面顶部标题已在 t3 删除（实测 5 个 tab 的 `#top` / `#title` 都不存在，`#page` 顶部 60px 内 0 个标题元素，首子元素 `top` 全为 0）。子页按层级用三种标题：

| 形态 | 标题元素 | 规格（实测 / 现行 CSS） | 规范建议 |
|---|---|---|---|
| 整页（L0） | 无独立标题区，用 `.sec` / `.fhead` 分区标题 | `.sec{padding:14px 16px 7px;font:700 14px var(--serif);color:var(--ink2);letter-spacing:.03em}`（app.css:320） | 保持。整页不设页面级标题，靠首屏控件（`.seg-wrap` / `.rk-search` / `.tools`）自带语义 |
| 整页内下钻（成就 / 工坊详情） | `.gp-subhd` = 返回钮 + 标题 + 副标题 | `.gp-subhd{display:flex;align-items:center;gap:9px;margin:10px 0 2px}`；`.gp-back{width:32px;height:32px}`；`b{flex:1;font:700 16px/1.25 var(--serif)}`；`small{font-size:12px;color:var(--ink3)}`（game.css:721-730） | **统一成一种**：返回钮 44×44（现在是 32×32，低于 44 触摸下限），标题 `700 16px/1.25 var(--serif)`，副标题 `12px var(--ink3)`，容器高 44px，`margin:10px 0 2px` |
| 底抽屉（`#sheet`） | 拖柄 + `h2` | `#sheet::before` 34×4 拖柄（app.css:374）；`#sheet h2{margin:0 0 10px;font:700 18px/1.25 var(--serif)}`（app.css:376） | 保持。**不设关闭按钮**（返回键 + 点遮罩关），标题贴顶 26px 处（实测 `h2.top=26`） |
| 居中对话框（`#dlg`） | `h3` + `.dsub` | `#dlg h3{font:700 18px/1.3 var(--serif)}`；`.dsub{font-size:12.5px}`（app.css:425-426） | 保持。按钮区固定 `.dbtns{margin-top:14px}`，按钮 `flex:1` |
| 全屏层（viewer / chat） | `.vw-top` / `.ch-top` = 返回钮 + 标题 + 动作区 | 两边完全同构：`padding:8px 10px;min-height:48px;gap:8px;background:var(--surface);border-bottom:1px solid var(--line)`；返回钮 `34×34` `border-radius:10px`；标题 `b{600 14.5px/1.3}` + `small{400 11px/1.3 var(--ink3)}` | **抽成一条 token**（现在 viewer.css 和 chat.css 各写一遍）。返回钮 34×34 → 建议 44×44；动作钮 `.vw-act`/`.ch-act` 30px/32px → 44px |

### 2.2 页边距 / 圆角 / 字号层级

**页边距**：横向一律 `16px`（`.pad`、`.card`、`#sheet`、`#dlg`、`#toast` 实测全部 16px）。例外只有两处，都是刻意的：
- 抽卡 `.pad.gp` 走 `padding:0 16px` 但内部 `.gp-row` / `.gp-achtype` / `.gp-book` 是「容器内 12px + 卡片自带 1px 描边」，视觉外边距仍是 16px；
- 全屏层（viewer / chat）顶栏 `padding:8px 10px`，正文 `.vw-body{padding:14px 16px 40px}` / `.ch-body{padding:12px 10px 14px}` —— **chat 正文只有 10px**，与全局 16px 不一致，进 §5。

**圆角**（app.css:26 `--r-xs:6px --r-sm:10px --r-md:14px --r-pill:99px`）：

| 用途 | 变量 | 实测值 |
|---|---|---|
| 小徽记 / 印章 / 进度条 | `--r-xs` | 6px（`.seal`、`.bar-track`、`.prc-tag`） |
| 按钮 / 输入框 / 小卡 | `--r-sm` | 10px（`.btn`、`.fld input`、`.gp-back`） |
| 卡片 / sheet / dlg / 分段条 | `--r-md` | 14px（`.card`、`#sheet`、`#dlg`、`.seg`） |
| 胶囊 chip / vchip | `--r-pill` | 99px |

抽卡模块自己另有一套（`.gp-row`/`.gp-achtype`/`.gp-achc`/`.gp-btile`/`.gp-panel` 12px，`.gp-shelf`/`.gp-bookbtn` 14px，`.gp-achc-b` 99px，`.gp-count-pill` 99px）—— 12px 不在 token 表里，进 §5。community.css 用的是硬编码 `6px`/`3px`，同样进 §5。

**字号层级**（对齐 app.css:695-767 的 v1.1.5）：

| 档 | 字体 | 字号 / 行高 | 用在哪 |
|---|---|---|---|
| 页面级标题（已删） | `--serif` 700 | — | 不再使用 |
| 分区标题 | `--serif` 700 + `.03em` | `14px` | `.sec` / `.fhead` |
| sheet / dlg 标题 | `--serif` 700 | `18px/1.25`（sheet）、`18px/1.3`（dlg） | `#sheet h2` / `#dlg h3` |
| 下钻页标题 | `--serif` 700 | `16px/1.25` | `.gp-subhd b` |
| 列表主名 | `--sans` 500 | `14.5px/1.3` | `.nm` |
| 列表副名 | `--sans` 400 | `12px/1.35` | `.sub` / `.gp-row-mid small` |
| 大数字 | `--num` 600 | `19px/1.1` | `.val` |
| 中数字 | `--num` 600 | `15.5px/1.15` | `.pn` |
| 提示 / 出处 | `--sans` 400 | `11.5px` | `.hint` / `.foot` / `.gp-hint-sub` |
| 表单标签 | `--sans` 400 | `12.5px` | `.fld>span` / `.calc-lead` |
| 代码 | `--mono` | `12px/1.45` | `textarea.cfg-box` |

### 2.3 安全区与底部 tab

- `#tabs` 是 flex 列里的固定项，`padding-bottom:env(safe-area-inset-bottom)`；`#page` 是 `flex:1` 的滚动容器 —— **底部 tab 永远在 `#page` 之外**，子页内容再长也不会被 tab 盖住。
- `#page` 自带 `padding-bottom:24px`，是最后一条内容到 tab 的呼吸。
- `#toTop`（回到顶部）`position:fixed;right:16px;bottom:calc(72px + env(safe-area-inset-bottom))`，38×38，滚动超过 480px 才出现（app.js:312-317）—— **它在 tab 上方 72px**，LayerStack 弹层打开时 z（39/40 起）高于 `--z-float`（34），会被弹层正常盖住，符合预期。
- `#cmpBar`（对比浮条）是 `#app` flex 列里 `#page` 之后的兄弟节点，`flex:none`，**不是 fixed** —— 出现时会把 `#page` 挤压而不是遮挡。子页里不要新增同类浮条，要加就走 `#cmpBar` 这条路。
- `#toast`（全局轻提示）统一 `z-index:var(--z-toast)` = **70** 且 `pointer-events:none`，恒在 sheet / modal / viewer 之上且不拦截触摸（旧 CSS 中的 `body.xxx-open #toast` 补丁已删除）。
- sheet 底部 `padding-bottom:calc(20px + env(safe-area-inset-bottom))`（app.css:373）；dlg 是居中定位，无安全区问题。
- 全屏层（viewer / chat / 抽卡演出）盖住整个视口，**含 tab**；`body.vw-open` / `body.ch-open` 锁底层滚动。

### 2.4 滚动容器归属（谁滚动、谁固定）

| 层 | 固定不动 | 滚动 | 备注 |
|---|---|---|---|
| 整页 | `#tabs`、`#cmpBar`、`#toTop` | `#page`（`overflow-y:auto;overflow-x:hidden`） | 切页 `page.scrollTop = 0`（app.js `go()`） |
| 抽卡卡包页 | 整个 `#page` 都不滚 | — | `#page.noscroll{overflow:hidden;padding-bottom:0}`，`Game.noScroll()` 为 true 时生效 |
| sheet | 遮罩 + 拖柄 + `h2` **都跟着滚**（没有吸顶） | `#sheet` 自己 | 长 sheet 的标题会滚出视口 —— 进 §5 |
| dlg | 无 | `#dlg` 自己（`max-height:74%`） | `.dnotes` 内部还有一层 `max-height:32vh` 的独立滚动 |
| viewer | `.vw-top` + `.vw-prog`（`flex:0 0 auto`） | `.vw-body`（`flex:1 1 auto;overflow-y:auto`） | 顶栏永远吸顶 ✅ |
| chat | `.ch-top` + `.ch-input`（`flex:0 0 auto`） | `.ch-body`（`flex:1 1 auto;min-height:0;overflow-y:auto`） | 输入框永远吸底 ✅ |
| 抽卡详情 | 无 | `#gpDetail` 自己（`position:fixed;inset:0;overflow-y:auto`） | z92 |

**规范**：全屏层必须「顶栏吸顶 + 主体滚动」；底抽屉 / 对话框允许整块滚动（内容短，不值得拆）。子页新增内容时不要在 `#page` 里再套一层滚动容器 —— `.dnotes` 那样的「局部滚动」只允许在 dlg 内出现。

---

## 3. 尺寸表（360×767 实测）

### 3.1 内容宽度

| 子页 | 内容最大宽 | 说明 |
|---|---|---|
| 整页列表（榜单 / 价格） | 360（`.row` 通栏，左右各 16px 内边距） | `.list` 通栏无圆角；`.list.boxed` 才 `margin:0 16px` + 圆角 |
| `.card`（设置族 / 算费用表单） | 328（`360 - 16×2`） | 实测 `card.w=328` |
| `.gp-*` 抽卡卡片 | 328 | 实测 `.gp-achtype.w=328`、`.gp-row.w=328`、`.gp-book.w=328` |
| sheet | 360（通栏） | 实测 `sheet.w=360`，`top=139`，`h=660`（`max-height:86%` → 660/767=86%） |
| dlg | `min(86vw,340px)` = 310 | `#dlg.wide` 时 `min(92vw,400px)` = 331 |
| viewer / chat | 360（通栏全屏） | 顶栏 `padding:8px 10px`，正文 `padding:14px 16px 40px`（viewer）/ `12px 10px 14px`（chat） |

### 3.2 列表行高（实测）

| 子页 | 行元素 | 高 | 数量 | 内容总高 |
|---|---|---|---|---|
| 榜单 llm 根 | `.row` | 70.6 | 60 | 4594 |
| 其他榜单索引 | `.row` | 62 | 5 | 716 |
| 中文评测 `cn` | `.row` | 71.2 | 77 | 5683 |
| 智能体 `aa` | `.row` | 71.2 | 60 | 4715 |
| 生图 `t2i` | `.row` | 71.2 | 60 | 4554 |
| 生视频 `t2v` | `.row` | 71.2 | 39 | 2997 |
| 场景 `scen` | `.row` | 76.3 | 23 | 1950 |
| 价格·按平台 | `.row` | 62 | 60 | 4034 |
| 价格·比价 | `.row` | 62 | 60 | 3958 |
| 价格·套餐 | `.row` | 62 | 12 | 970 |
| 价格·算费用 | `.row` | 62 | 52 | 4036 |
| 快讯 | `.news-row` | 130.6 | 60 | 7082 |
| 我的（额度账号） | `.acct-row` | 44 | 4 | 716 |
| 设置索引 | `.un-row` | 44 | 5 | 716 |
| 成就类型 | `.gp-achtype` | 73.7 | 9 | 1046 |
| 具体成就 | `.gp-row` | 87 | 10 | 1155 |
| 奖励 | `.gp-row` | 66.8 | 11 | 1975 |
| 工坊·社区 | `.row` | 96.9 | 3 | 716 |

`.row` 的 CSS 下限是 `min-height:62px`（app.css:237）；榜单行因为带 `.bar-track` 进度条实测涨到 70.6~76.3。

### 3.3 卡片 / 网格

| 元素 | 尺寸 | 来源 |
|---|---|---|
| 算费用表单 `.card` | 328 × 418 | 实测（`#calcRes` 上方那张，含 4 行 `.kv` + 2 组 chip） |
| 设置·偏好 `.card` | 328 × 333 | 实测 |
| 设置·更新 `.card` | 328 × 160 | 实测 |
| 设置·数据源 `.card` | 328 × 122 | 实测 |
| 设置·存储 `.card` | 328 × 174 | 实测 |
| 我的额度账号 `.card` | 328 × 187.3 | 实测 |
| 成就·近 7 天开包 `.gp-panel` | 328 × 100.6 | 实测 |
| 奖励卡 `.gp-achc`（3 列网格） | 104 × 212 | 实测（`.gp-achgrid{repeat(3,minmax(0,1fr));gap:8px}`） |
| 图鉴格 `.gp-btile`（3 列） | 104 × 92.3 | 实测（`gap:8px`） |
| 图鉴·稀有度小标题 `.gp-book-rar` | 324 × 20.5 | 实测 |
| 图鉴·池子标题 `.gp-book-pool` | 328 × 19.5 | 实测 |
| 图鉴·已集齐头 `.gp-book-hd` | 324 × 33 | 实测 |
| 成就下钻标题 `.gp-subhd` | 328 × 32 | 实测（内含 `.gp-back` 32×32） |
| 成就下钻标题文字 `b` | 181.3 × 20 | 实测 |
| 成就下钻副标题 `small` | 96.7 × 18 | 实测 |
| 成就领取钮 `.gp-claim` | 54 × 32 | 实测（**32px 高，低于 44 下限**） |
| 模型详情 sheet 主按钮 `#op` | 86 × 44 | 实测 ✅ |

### 3.4 控件高度（实测）

| 控件 | 高 | 是否达 44 |
|---|---|---|
| `.seg button` | 44（`min-height:44px`） | ✅ |
| `.chip` / `.vchip` | 44 | ✅ |
| `.search` / `.tog` / `.inline-num` | 44 | ✅ |
| `.btn` / `.btn.sm` | 44 | ✅ |
| `.linkbtn` / `.foot a` | 44 | ✅ |
| `.un-row`（设置索引条目） | 44 | ✅ |
| `.gp-back`（成就下钻返回） | 32 | ❌ |
| `.gp-claim`（成就 / 奖励领取） | 32（`.gp-achc-b` 28） | ❌ |
| `.vw-back` / `.ch-back` | 34 | ❌ |
| `.vw-act` | 30 | ❌ |
| `.ch-act` / `.ch-mini` / `.ch-btn.sm` | 32 | ❌ |

### 3.5 间距

| 位置 | 值 |
|---|---|
| 页面左右边距 | 16px |
| `.sec` 上下 | 14px / 7px |
| `.fhead` 上下 | 12px / 7px |
| `.seg-wrap` 上下 | 10px / 9px |
| `.chips` 上 / 下 | 4px / 10px |
| `.tools` 下 | 8px |
| `.hint` 下 | 8px |
| `.card` 下 | 12px |
| `.morewrap` 上 / 下 | 14px / 4px |
| `.foot` 上 / 下 | 12px / 26px |
| `.gp-row` 下 | 8px |
| `.gp-achtypes` gap | 8px |
| `.gp-book` gap | 8px |
| `.gp-achgrid` gap | 8px |
| `.gp-subhd` 上 / 下 | 10px / 2px |
| `#sheet` 内边距 | `10px 16px 20px`（下再加安全区） |
| `#dlg` 内边距 | `18px 16px 14px` |
| `#sheet h2` 下 | 10px |
| `.dbtns` 上 | 14px |
| `.fld` 下 | 12px |
| `#page` 底部 | 24px |

---

## 4. 动效规范

### 4.1 统一 token 表

**硬约束**：只动 `transform` / `opacity`（`box-shadow`、`background`、`filter` 一律不做动画）；曲线只用 `cubic-bezier` 或 `ease`，不用 `linear`（进度条除外）。

| token | 曲线 | 时长 | 用途 | 现状（文件:行） |
|---|---|---|---|---|
| `--e-out` | `cubic-bezier(.2,.8,.2,1)` | — | 进场 / 展开 / 按压回弹 | app.css:802、821、game.css:612 |
| `--e-page` | `cubic-bezier(.22,.7,.3,1)` | — | 整页横向推入 | app.css:593-594 |
| `--e-in` | `ease-in` | — | 退场 | app.css:600-603 |
| `--t-page-fade` | `ease-out` | **160ms** | 整页淡入（`pg-fade`） | app.css:592 |
| `--t-page-slide` | `--e-page` | **240ms** | 整页横推（`pg-in-l` / `pg-in-r`） | app.css:593-594 |
| `--t-stagger` | `--e-out` | **260ms** | 列表逐条入场，延迟 `min(--i×28ms, 56ms)` | app.css:802-803 |
| `--t-sheet-in` | `ease-out` | **200ms** | sheet 上滑（`up`，`translateY(32px)`+`opacity .6`） | app.css:373、375 |
| `--t-sheet-out` | `--e-in` | **180ms** | sheet 下滑（`shDown`，`translateY(100%)`+`opacity .5`） | app.css:600 |
| `--t-mask-out` | `--e-in` | **180ms**（sheet）/ **150ms**（dlg） | 遮罩淡出（`maskOut`） | app.css:601、603 |
| `--t-dlg-in` | `ease-out` | **160ms** | dlg 弹入（`pop`，`translate(-50%,-46%) scale(.96)`） | app.css:422、424 |
| `--t-dlg-out` | `--e-in` | **150ms** | dlg 收起（`dlgOut`） | app.css:602 |
| `--t-press` | `--e-out` | **120ms** | 按压 `scale(.97)` | app.css:820-831 |
| `--t-layer` | `ease` | **220ms**（viewer）/ **200ms**（chat） | 全屏层 `translateY` + `opacity` | viewer.css:12、28；chat.css:18 |
| `--t-bar` | `ease-out` | **360ms** | 数据条 `scaleX(0→1)`（`grow`） | app.css:256、258 |
| `--t-ov-in` | `ease-out` | **250ms** | 抽卡演出遮罩淡入（`fadeIn`） | game.css:269 |
| `--t-detail-in` | `ease-out` | **200ms** | 卡牌详情淡入 | game.css:440 |
| `--t-pack-swap` | — | **200ms** | 换包入场（`gpPackSwap`，只 transform/opacity） | game.js:1823-1828 |
| `--t-reel` | `easeOutCubic`（JS） | **260ms** | 封条回弹 | game.js:1620、1644-1646 |
| `--t-reel-hold` | — | **900ms** | 轻点后连点窗口，超时回弹 | game.js:1620、1659 |
| `--t-auto-finish` | `easeOutCubic`（JS） | **110ms**（rAF 量化后实测 129~134ms） | 撕到 90% 自动撕完 | game.js:1623、1669-1671 |
| `--t-spin` | `linear`（唯一例外） | 800ms / 1100ms | 加载转圈 / viewer 进度条 | viewer.css:132、340 |

### 4.2 现状 vs 目标时长对照

| 场景 | 现状 | 目标（规范） | 差 |
|---|---|---|---|
| 整页淡入 | 160ms | 180~220ms | 偏快 20ms，可接受 |
| 整页横推 | 240ms | 180~220ms | **偏慢 20ms** |
| sheet 上滑 | 200ms | 200~260ms | ✅ |
| sheet 下滑 | 180ms | 180~200ms | ✅ |
| dlg 弹入 | 160ms | 160~200ms | ✅ |
| dlg 收起 | 150ms | 160~200ms | **偏快 10ms** |
| viewer 侧滑 | 220ms（**是 `translateY(24px)` 不是侧滑**） | 220~260ms 侧滑 | 方向不符，见 §5 |
| chat 层 | 200ms（`translateY(18px)`） | 220~260ms | **偏快 20ms** |
| 列表 stagger | 260ms + ≤56ms 延迟 | 保持 | ✅ |

### 4.3 `prefers-reduced-motion` 降级方式

**总则**：只关动画与过渡，**不关状态** —— 元素该显示的必须显示，只是瞬时到位。

| 文件 | 现有降级 | 覆盖 |
|---|---|---|
| app.css:834-842 | stagger `animation:none!important` + `animation-delay:0s!important`；按压 `transition:none!important` + `transform:none!important` | 列表入场、按压反馈 |
| app.css:580-583 | 领奖台光泽 / 徽记闪光 `animation:none` | `podSheen` / `podGlint` |
| game.css:763 | 火花柱 / 成就图标 / 领取流光 / 主按钮呼吸 / 选中卡包 `animation:none` | 抽卡循环动效 |
| viewer.css:377-379 | `.vw-spin, .vw-prog i { animation: none }` | 转圈 + 进度条 |

**缺口（进 §5）**：
- `#sheet` 的 `up` / `shDown`、`#dlg` 的 `pop` / `dlgOut`、`#page` 的 `pgFade` / `pgInL` / `pgInR`、`.ch` / `.vw` 的 220ms/200ms `transition` **都没有 reduced-motion 分支** —— 系统开了「减少动态效果」后，切页和弹层仍会动。
- chat.css **完全没有** `prefers-reduced-motion` 块。
- 建议统一加一条：

```css
@media (prefers-reduced-motion: reduce) {
  #page, #sheet, #sheetMask, #dlg, #dlgMask, .ch, .ch-mask, .ch-sub, .vw, .vw-mask, .gp-ov, .gp-detail {
    animation: none !important;
    transition: none !important;
  }
}
```

注意：`animation:none` 会让 `#sheet.out` / `#dlg.out` 的退场瞬间消失 —— 这正是想要的（app.js `hideAfter` 有 220ms 兜底定时器，不会卡住）。

---

## 5. 问题清单

### 5.1 触摸目标低于 44px（t10 之后复测）

**复测结论**：`tools/_t5.cjs`（7 条）+ `tools/_t5-sub.cjs`（27 条）+ `tools/_t5-book.cjs`（3 条）用 `auditSmall()`（口径：宽或高 < 32px，见 `_smoke.cjs:74-98`）复测，**每一条路径都返回 0 条过小元素**（`smallTotal=0`）—— `shots/audit-report.txt` 里那 19 条 FAIL 里，18 条**已经实测确认被 t10 修掉**。

唯一没能复测的是 `mine-workshop-detail`（工坊插件详情页）：沙箱无外网，工坊收录列表为空（`mine-workshop` 实测 `rowCount=0`），进不去详情页。它的返回钮 `button#back.btn.sm.ghost` 走 app.css:331 的 `.btn.sm{min-height:44px}`（t10 加的），按 CSS 推算已达标，但**这条是推算不是实测**。

但 `auditSmall` 的阈值是 32px，**不是 44px**。按 44px 触摸下限，下面这些控件仍然不达标（实测值见 §3.4）：

| 优先级 | 控件 | 实测 | 出现位置 |
|---|---|---|---|
| 高 | `.gp-claim`（领取） | 54×32（`.gp-achc-b` 28 高） | 成就下钻页、奖励页 |
| 高 | `.gp-back`（返回成就类型） | 32×32 | 成就下钻页 |
| 中 | `.vw-back` / `.ch-back`（全屏层返回） | 34×34 | viewer、chat 顶栏 |
| 中 | `.vw-act`（复制 / 关闭） | 30 高 | viewer 顶栏 |
| 中 | `.ch-act`（模型 / 会话 / 设置） | 32 高 | chat 顶栏 |
| 中 | `.ch-mini`（复制 / 重发） | 32 高 | chat 气泡下方 |
| 中 | `.ch-btn.sm` | 32 高 | chat 子层 |
| 低 | `#toTop` | 38×38 | 固定浮标（不在子页内） |

`game-pack` 那条 `i.on 16×10` 是 HUD 经验条装饰格，不是控件，不计入。

### 5.2 标题区不一致

| # | 问题 | 位置 |
|---|---|---|
| 1 | 成就下钻页用 `.gp-subhd`（带返回钮 + 标题 + 副标题），工坊详情页用 `<div style="padding:8px 16px"><button class="btn sm ghost" id="back">‹ 返回工坊</button></div>` —— 同一个「整页内下钻」语义，两套完全不同的标题区 | game.css:721-730 vs views-workshop.js:290 |
| 2 | 工坊详情的返回钮是「‹ 返回工坊」文字钮，成就下钻是 32×32 图标钮 | views-workshop.js:290 vs game.js:1474 |
| 3 | sheet 的 `h2` 会跟着内容滚出视口（没有吸顶标题区） | app.css:373（`#sheet` 整块 `overflow-y:auto`） |
| 4 | 已修复。经「设置」打开「请作者喝杯茶」后返回设置列表，直达「致谢」后返回「我的」。 | tools/test-mine-navigation.py |
| 5 | chat 正文左右边距 10px，与全局 16px 不一致 | chat.css:91 |

### 5.3 圆角 / 尺寸 token 未收口

| # | 问题 | 位置 |
|---|---|---|
| 6 | 抽卡模块硬编码 12px 圆角，不在 `--r-xs/sm/md/pill` 体系里 | game.css:241、630、697、701、730（`.gp-row`/`.gp-panel`/`.gp-achc`/`.gp-achtype`/`.gp-achtype`） |
| 7 | community.css 硬编码 `border-radius:6px` / `3px`，没用变量 | community.css:5、12、25、34 |
| 8 | 全屏层返回钮 34×34、动作钮 30/32px，与 app.css 的 44px 下限不一致 | viewer.css:50、92；chat.css:39、69、122、379 |

### 5.4 动效缺口

| # | 问题 | 位置 |
|---|---|---|
| 9 | `prefers-reduced-motion` 没有覆盖 `#page` / `#sheet` / `#dlg` / `.ch` / `.vw` 的进场退场 | app.css:834-842 只覆盖 stagger + 按压 |
| 10 | chat.css 完全没有 reduced-motion 块 | chat.css |
| 11 | viewer 名义上叫「侧滑」，实际是 `translateY(24px)` 上滑 | viewer.css:26-32 |
| 12 | `app.css:578` `@keyframes podGlint` 用了 `filter:brightness()` —— 在 Chrome 91 禁用清单上 | app.css:578（price2 的文件，本次不动） |
| 13 | 整页横推 240ms 超出了「整页淡入 180~220ms」的规范区间 | app.css:593-594 |
| 14 | dlg 收起 150ms 比规范下限 160ms 快 10ms | app.css:602 |

### 5.5 层级 / 返回键

| # | 问题 | 位置 |
|---|---|---|
| 15 | 抽卡演出层 z90/92 高于 viewer z41 —— 目前不冲突（演出期间开不了 viewer），但两个全屏层都是 `position:fixed;inset:0`，未来若在演出里加外链入口会叠错 | game.css:269、440 vs viewer.css:9、20 | **（现行注记：viewer 与弹层已分别由 `trackScreen` 与 LayerStack 内联分配协调，且 BackDispatcher `viewer` priority 10500 会先让位于 viewer 之上的弹层；`game.css` 全屏抽卡 `.gp-ov/.gp-detail` 仍保留 90/92 由 `Game.handleBack` 处理）**
| 16 | 抽卡详情 `#gpDetail` 整块滚动，没有吸顶返回钮；返回只能靠系统返回键 | game.css:440 |
| 17 | ~~chat.js 必须排在 app.js **之后**加载（它自己包 `__onBack`）~~ **已解决（现行）**：`window.__onBack` 只在 `layer-stack.js` 赋值一次，`chat.js` 通过 `BackDispatcher.register('chat', ..., 600)` 注册，不再受脚本加载顺序覆盖影响 | layer-stack.js、chat.js |

### 5.6 数据 / 交互

| # | 问题 | 位置 |
|---|---|---|
| 18 | 算费用页在只有平台报价、没有缓存价的模型上，「缓存命中率」chip 点了不改变结果（`noCachePrice:true` 时 `cr`/`cw` 为 null，按未缓存算）。实测首行 GLM-5.3-Flash 在 65% → 75% 切换后金额始终是 `$0.241`，但提示行仍从「缓存 65%」变成「缓存 75%」，容易误读成「命中率生效了」 | views-sub.js:352-357、calc.js `monthlyCost` |
| 19 | 同一行里说明文字被截断：`.sub` 是 `white-space:nowrap;overflow:hidden;text-overflow:ellipsis`，「智能 27.7 · 无缓存价，按未缓存计」在 360 宽下被切成「智能 27.7 · 无缓存价…」，最关键的「按未缓存计」恰好被吃掉 | app.css:252、views-sub.js:352-357 |
| 20 | 算费用表单里「缓存命中率」和「典型场景」两组 chip 都会换行：实测 5 个缓存 chip 在 360 宽下排成 4+1（90% 单独掉到第二行），4 个场景 chip 排成 2+2，右侧留出大片空白。`.kv` 是 `justify-content:space-between`，标签在左、chip 组在右，换行后视觉上散 | app.css:314、469、views-sub.js:317-332 |
| 21 | `.pad` 的 `scrollWidth=720`（game-amb.css `.gp::before/::after{left:-100vw;right:-100vw}`）—— `#page` 有 `overflow-x:hidden`，视觉上无横向滚动条，实测 `documentElement.scrollWidth=360`。已知无害项，**不要**给 `.gp` 加 `overflow:hidden`（会裁掉撕包时越过袋口的卡牌） | game-amb.css |

---

## 6. 落地顺序建议（供 t11 参考）

1. **先收口 token**：把 12px / 6px / 3px 圆角并入 `--r-*`；全屏层返回钮 / 动作钮统一到 44px。纯 CSS，不动逻辑。
2. **再统一标题区**：给「整页内下钻」定一套 `.subhd`（返回钮 44×44 + `700 16px var(--serif)` + `12px var(--ink3)`），成就下钻和工坊详情都换过去。
3. **补 reduced-motion**：加一条覆盖 `#page`/`#sheet`/`#dlg`/`.ch`/`.vw` 的全局块，chat.css 同步。
4. **调时长**：整页横推 240→220ms，dlg 收起 150→160ms，chat 200→220ms，viewer 改成真正的横向侧滑（或改名）。
5. **最后动层级**：抽卡演出层 z90/92 是否要降到 viewer 之下，取决于是否会给演出加外链入口 —— 建议先加注释锁定现状，不改数值。（现行：`trackScreen` 已让 `.vw` 位于已开 LayerStack 弹层之上，LayerStack `relayout` 也以 `vwZ+1` 为 baseZ；抽卡 `.gp-ov/.gp-detail` 90/92 保留作全屏演出层。）

---

## 附：实测数据出处

| 数据 | 脚本 | 报告 / 截图 |
|---|---|---|
| 46 项全量断言（第 1~9 条 + 回归 + 新模块） | `tools/_t5.cjs`（`node tools/_t5-run.cjs`） | `shots/t5-report.json`；`shots/verify-*.png` 21 张 |
| 27 条子页路径几何 + `auditSmall` | `tools/_t5-sub.cjs` | `shots/t5-sub.json` |
| 图鉴页（带收集存档）+ 成就三层 | `tools/_t5-book.cjs` | `shots/verify-game-book.png` |
| 第 3/4/9 条动效（t2 的 harness） | `tools/_fx2.cjs`（`node tools/_t5-fx.cjs`） | `shots/fx2-*.png`、`shots/tear90-*.png`、`shots/fx-*.png` |
| 触摸目标原始 19 条（t10 之前） | `tools/_smoke.cjs` | `shots/audit-report.txt` |

---

## 7. 页面 × 权重 × 首屏占比 × 入口层级（t11 落定）

> **现行勘误注记**：本节表格中的底栏顺序（榜/价/抽/讯/我）、「AI 对话在 我的」、入口 `#chatOpen/#bookOpen`、「更多」分组以及 z38/z11/z41 均为 t11 历史值。现行底栏为 **榜单 / AI 工作 / 游戏 / 快讯 / 我的**，AI 工作直接在底栏第二项；「我的」现行分组与 id 见 §1.5 末「现行「我的」页入口补充」，z 与返回链见 §0.1。

> 依据：`tools/_t11.cjs`（23 项断言全过，`shots/t11-report.json`）在 360×767 / dsf3 下的实测。
> 「首屏占比」= 该页**高权重模块**（榜单 / 价格表 / 卡包舞台 / 快讯列表 / 算费用表单 / 成就类型格…）与 `#page` 视口的交集高度 ÷ `#page` 高度（715.7px）。
> 「头部高度」= 模块上沿到 `#page` 顶的距离，也就是被搜索 / 分段 / 筛选等控件吃掉的像素。

### 7.1 权重定档与理由

| 档 | 页面 | 为什么是这个档 |
|---|---|---|
| 高 | 抽卡（卡包 + 卡架 + 开包演出） | 全 App 的核心玩法，整屏只放它（实测占比 100%，`#page.noscroll` 锁滚动） |
| 高 | 榜单主榜（智能体榜 / 大语言榜） | 用户最高频的查询动作，头部必须最薄；筛选是低频动作，收进面板 |
| 高 | 价格主表（按平台） | 第二高频；4 段 seg 平权但主表给最大占比 |
| 高 | AI 对话 | 新增的独立能力，入口在「我的」页给大行；本身是全屏层（z38），不占 tab 首屏 |
| 高 | 快讯列表 | 纯信息流，头部只有搜索栏，占比 92.7% |
| 中 | 图鉴 / 成就 / 奖励 | 抽卡的附属玩法，从卡包页分段进，不上主导航 |
| 中 | 算费用 / 比价 / 套餐 | 工具型低频功能，和主表共用 4 段 seg，不单独占首屏 |
| 低 | 社区工坊 / 插件管理 | 依赖外网数据、频次极低，收进「我的 → 更多」分组 |
| 低 | 数据源 / 存储 / 更新 / 关于 | 设置族，两跳可达，标题区只有一张卡片 |

### 7.2 主表（页面 × 权重 × 首屏占比 × 入口层级）

| 页面 | 权重 | 入口 | 层级 | 头部高度（px / 占比） | 高权重模块首屏占比 | 改动 |
|---|---|---|---|---|---|---|
| 抽卡 · 卡包 | 高 | 底栏 tab | L0 整页 | 0 / 0% | **100%**（715.7px） | 不动（`noscroll` 整屏舞台） |
| 榜单 · 智能体榜 | 高 | 底栏 tab | L0 | 116 / 16.2% | **83.8%**（599.7px） | 已是薄头，t11 不动 |
| 榜单 · 大语言榜 | 高 | 榜单 → 其他榜单 → 大语言榜 | L0 子页 | 116 / 16.2%（原 273 / 38%） | **83.8%**（原 62%） | **头部三排收进筛选面板，省 157px，首屏多 2.2 行** |
| 榜单 · 生图榜 | 中 | 同上 | L0 子页 | 143.3 / 20%（原 196.3 / 27%） | **80%**（原 72%） | 地区排收进筛选面板，省 53px |
| 榜单 · 视频榜 | 中 | 同上 | L0 子页 | 143.3 / 20% | **80%** | 同上 |
| 榜单 · 中文评测 | 中 | 同上 | L0 子页 | 104 / 14.5% | **85.5%** | 不动（本来只有排序 chip） |
| 榜单 · 设计场景 | 低 | 同上（数据更新慢） | L0 子页 | 187 / 26.1% | **73.9%** | 不动 |
| 榜单 · 其他榜单索引 | — | 榜单 → 其他 › | L0 子页 | 52 / 7.3% | 44.2%（索引页本身） | `border-radius:12px` → `var(--r-md)` |
| 价格 · 按平台 | 高 | 底栏 tab | L0 | 225.5 / 31.5% | **68.5%**（490.2px） | 不动（平台 chip 是主表的一部分，不是筛选） |
| 价格 · 比价 | 中 | 价格 → 比价 | L0 子页 | 150.3 / 21% | **79%** | 不动 |
| 价格 · 套餐 | 中 | 价格 → 套餐 | L0 子页 | 156.3 / 21.8% | **78.2%** | 不动 |
| 价格 · 算费用 | 中 | 价格 → 算费用 | L0 子页 | 197.8 / 27.6% | **58.4%**（表单卡 418px） | 不动（表单本身就是主内容） |
| 抽卡 · 成就 | 中 | 抽卡 → 成就 | L0 子页 | 254.8 / 35.6% | **64.4%** | 不动 |
| 抽卡 · 奖励 | 中 | 抽卡 → 奖励 | L0 子页 | 147.3 / 20.6% | 9.3%（首行 66.8px，逐条滚动） | 不动（t8 已重排） |
| 抽卡 · 图鉴 | 中 | 抽卡页右侧「图鉴」 | L0 子页 | 0 / 0% | 沙箱无收集数据时为空态 | 不动 |
| 快讯 | 高 | 底栏 tab | L0 | 52 / 7.3% | **92.7%**（663.7px） | 不动 |
| 我的 | — | 底栏 tab | L0 | 274.3 / 38.3% | 9%（单条高权重行 64.3px） | **按权重分「常用 / 更多」两组** |
| 我的 → AI 对话 | 高 | 我的 → 常用（大行 64px + 说明） | L3 全屏层 z38 | — | 全屏 | 入口提权 |
| 我的 → 模型图鉴 | 中 | 我的 → 常用（大行 64px + 说明） | L0 子页 | — | — | 入口提权 |
| 我的 → 插件工坊 | 低 | 我的 → 更多（单行 44px） | L0 子页 | 0（沙箱无外网列表空） | — | **入口降权，id 不变** |
| 我的 → 设置 | 低 | 我的 → 更多（单行 44px） | L0 子页 | 0 / 0% | 31% | 入口降权，id 不变 |
| 设置 → 偏好 / 更新 / 数据源 / 存储 | 低 | 我的 → 设置 → 各行 | L0 两跳 | 0 / 0% | 46.5% / 22.4% / 17% / 24.3% | 不动（本来就是单卡） |
| 工坊 · 社区 | 低 | 我的 → 更多 → 工坊 → 社区 | L0 两跳 | 233 / 32.6% | 35.5% | 不动（t7 范围） |
| 模型详情 | 高 | 任意列表行 | L1 sheet z11 | sheet h=660 | — | 不动 |
| AI 对话层 | 高 | 我的 → AI 对话 | L3 z38 | — | 全屏 | 不动（t6 范围） |
| 成果展示器 / 文章阅读器 | 高 | 详情 sheet「实测效果」/ 快讯「在应用内阅读」 | L4 z41 | — | 全屏 | 不动（t1/t4 范围） |

### 7.3 入口层级不变量（t11 历史记录；现行入口与返回键以 §0.1、§1.5 现行补充为准）

1. **底栏 5 个 tab 的位置和数量不变**：榜单 / 价格 / 抽卡 / 快讯 / 我的。低权重模块只降占比，**不新增、不删除 tab**。
2. **低权重模块入口全部保留**：`#chatOpen` / `#bookOpen` / `#wsOpen` / `#miscOpen` 四个 id 与 `go()` 目标不变（`tools/_t5.cjs`、`tools/_t12.cjs`、`tools/_smoke.cjs`、`tools/_t5-sub.cjs` 都依赖）；`#mSt/#mUp/#mAa/#mBg/#mTh` 五行不变。
3. **返回键层级不变**：`viewer(z41) → chat(z38) → dlg(z31) → sheet(z11) → 抽卡 #gpDetail/#gpOv/成就下钻 → 工坊详情 #back → 设置族 → 设置索引 → 工坊/感谢 → 我的 → 榜单子模式 → 价格子模式 → 榜单根页`。t11 实测 7 条链路全部无死路。
4. **高权重页不再自带筛选排**：筛选统一进 wide dlg（`aaFilterDlg` / `subFilterDlg` / arena `filterDlg` 三套同构），页面头部只剩「搜索 + 筛选钮 + 主分段」。

### 7.4 本轮实测对比（t5 基线 → t11）

| 页面 | 头部高度 | 高权重首屏占比 | 首屏可见行数 |
|---|---|---|---|
| 大语言榜 | 273px → **116px**（-157） | 62% → **83.8%** | 6.2 → **8.4** 行 |
| 生图榜 | 196.3px → **143.3px**（-53） | 72% → **80%** | 7.3 → **8.0** 行 |
| 视频榜 | 196.3px → **143.3px**（-53） | 72% → **80%** | 7.3 → **8.0** 行 |
| 我的页入口行高 | 全部 44px → **高权重 64.3px / 低权重 44px** | — | — |

### 7.5 触摸目标（审计 19 条的收口情况）

`tools/_t11.cjs` 对 24 条页面路径跑 `smoke.auditSmall`（阈值 32px），**过小元素 0 条**。
审计报告 `shots/audit-report.txt` 里的 19 条（`a#aal` 82×15、`button#morePrice` 79×29、`.gp-claim` 84×28 / 49×29、`button.chip` 63×30、`button.on` 54×30 …）是 **t10 之前**的快照，t10 已给 `.btn/.btn.sm/.chip/.seg button/.mseg button/.search/.tog/.inline-num/.linkbtn/.un-row/.foot a/.cache-chips .chip/.rk .vchip/.rk .chip` 补 `min-height:44px`，t11 再补两处：

| 元素 | 原 | 现 | 说明 |
|---|---|---|---|
| `.sclr`（搜索框清空钮） | 26×26 | **32×32** | app.css:70；同时 `.sbox .search` 右内边距 30→38px 免得文字被压 |
| `.fmore`（「一键对比这些自选」「一键更新」） | 无 min-height | **min-height:44px** | app.css:324 |

剩余未达标项（都不在 t11 文件范围，列原因）：
- `.gp-back` 32×32 / `.gp-achc-b` height:28px —— game.css，ach3（t8）范围，未动。
- viewer / chat 的返回钮 34×34、动作钮 30/32px —— viewer.css / chat.css，t1 / t6 范围，未动。
- `i.on` 16×10（game-pack HUD 经验条装饰格）—— **不是控件**，不算。
- `mine-workshop-detail` 的 `#back` —— 走 `.btn.sm{min-height:44px}` 是**推算达标不是实测**（沙箱无外网，工坊收录列表 rowCount=0 进不去详情页），需真机补测。

### 7.6 未清理项（留给后续）

- `app.css` 里 `.rk .rk-scope*` / `.rk .vchips` / `.rk .vchip*` / `.vchips` / `.vchip*` 这几组规则，t11 之后**内置页面已不再产出对应标记**（筛选全进 dlg）。没删是为了不误伤工坊插件（mods）可能注入的同名类；确认无插件依赖后可直接删。
- `.rk .chips` / `.rk .chip` 仍在用（中文评测排序 chip、设计场景 chip 渲染在 `.rk` 内）。
- t5 §5 第 18/19/20 条（算费用 `noCachePrice` 误读、`.sub` 截断、缓存/场景 chip 换行）属于 views-sub.js / app.css 的**数据交互**问题，t11 未动（本轮目标是占比与层级，不是文案）。

