# 灵搭账号与服务器本地联调清单 · 2026-12-18

## 已验范围

- [x] 基线 fb5e556。保留工作区已有注册框、账号测试和其他业务改动。正式服务打包采用显式文件表，本次未把试验模块加入其中。
- [x] 在仓库根目录运行 `python -B -X utf8 card_service/smoke_pilot.py`。临时数据库、自签本机 TLS、操作系统分配的回环端口、三个虚构账号、两个独立的同账号测试端。依赖 Python、cryptography、Node 22。服务退出后销毁试验目录。
- [x] `python -B -X utf8 card_service/smoke_account.py` 验证现有正式账号代码的隔离回归，未连接线上。
- [x] `python -B -X utf8 tools/test-board-refresh.py` 使用生成的 Parquet 和伪造的过期镜像响应，无外部访问。另单独运行了 `python -B -X utf8 tools/build-arena.py` 核验公开源和二次生成不改文件，依赖 pyarrow。
- [x] 离线 Chromium 加载当前工作区的榜单入口。默认 68 行并标示折叠 7 档，点“展开全部档位”后载入全部 75 行，首位显示 1449，详情可打开。另从固定版本的综合表独立比对 75 条名次、名称、分数和会话数，逐条相符。
- [ ] 手机端共享入口、真实免费凭证签发与消费来源、云上授权和数据库迁移、跨真机测试、容量及外网安全验收均未做。未触发 Actions、推送、发布或安装。

## 两端联合验收与房间接线

- [x] 仓库根目录执行 `python -B -X utf8 card_service/smoke_client_contract.py`。基线版本 1.1.9（10114），使用当前工作区代码，另需 Python Playwright 及本地 Chromium。两个离线浏览器上下文加载实际的 `web/js/game-room-client.js`。账号、好友、存档由 Python 模拟原生端经回环 HTTPS 访问临时服务。两名测试用户在运行时注册，使用随机口令。
- [x] 申请好友并接受，收件箱取房间码与版本，加入对战、出招、认输。斗蛐蛐在服务端接收首席锁定后模拟丢失回执，原端 resume 和另一端切号重连均看到版本 2 已锁定。新桥接建立后旧回调仍返回 account_changed。另一席切回原账号锁定后版本为 3，双方结算一致，每席只提交一次。
- [x] 期间第二端把同账号 brawl.v1 存档从版本 1 写至 2。第一端用旧版本写入收到 409 revision_conflict，取消后保留本地 4 轮，再次预览并选择云端后恢复到 3 轮。另一账号仍是 8 轮。房间和存档各自比较版本，互不推进。

`card_service/pilot_exchange.py` 给出 `GameRoomClient.connect(game, room, exchange)` 的本地参考实现。原生层应为每次登录和每个房间单独绑定 exchange，换号、重新登录或换房后重建客户端与桥接。旧回调不得转用新会话。Web 只提交 game、room、revision、kind、payload，原生层补齐认证和 target。

| 客户端调用 | 本地服务请求 | 处理规则 |
| --- | --- | --- |
| resume() | social/view，code 取 room | sync 的 payload 为 null，首次 revision 为 -1。写入结果未知或版本冲突时先重读，禁止自动重发 |
| act(id) | social/move，code、rev、choice | duel 从当前席位本版 actions 取 id 对应的零起始索引，rev 取 revision |
| lock([id]) | 同上 | brawl 单挑 slots 为 1。首席提交后 locked 为真，次席等待期间没有动作，结算后双方锁定 |

将 code、rev 映射为 room、revision。保留 game、seat、phase。仅当前行动席收到动作 ID 列表 actions 与展示映射 options，ID 只在该房间、版本、席位有效。服务端裁定后 result 为 `{winner: 0 | 1 | -1}`，否则为 null。events 暂为空数组，本次只比对结算，未验动画回放。Android 原生桥接与真机持久化仍待接入。

## App 最小接线

以下是本机协议。正式账号服务和 APK 尚未开放这些路由。主会话在各线合并后接线，缺少新版能力时保持功能不可用。不将试验地址、令牌、总密钥、用户名列表写入包内。

1. 原生 AccountClient 使用已保存登录会话。所有以下请求均为 HTTPS POST JSON，带 Bearer 会话、请求体 target 为当前精确账号名。服务端按有效会话解析 owner，再验证 target。回复也带 target。账号退出、切换或会话更新时销毁预览、选择和待处理请求，迟到回复一律丢弃。模拟入口为 `card_service/pilot_client.py`。
2. 我的账号打开同步预览与好友入口。跨设备同步按账号和 namespace 保留本地副本，切号先隔离旧存档。游客领养需显示目标账号并二次确认，目标已有本地或云端记录时拒绝覆盖。正式接线需原生端持久化每账号档位、原子写和恢复备份。禁止把 WebView 传来的整份 game.json 当作存档。
3. AI 工作模型选择器从 free/policy 读取授权列表，打开、切回前台和每次调用前重新读取。选中项被撤销则清空并提示重选。原生层独占 free/ticket，WebView 只拿模型名、状态和展示信息。个人 API 独立，禁止自动回落、扣费或把聊天发到账号服务器。当前模拟入口不调用真实服务商。正式接入前必须取得支持按账号、模型、有效期、额度和撤销约束的上游能力，禁止复用旧总 Key。
4. 好友面板按精确账号搜索，显示待处理申请和房间。游戏页使用固定 game 值、当前房间状态和服务端返回的合法动作列表，不接收其他玩家联系方式。低频轮询建议前台 5–10 秒、后台暂停，重连先 view。
5. 榜单页后续可用 data.meta.dates 逐项显示日期。现有 sources.js 为首个可读 JSON 即返回，主会话应先校验结构与本地版本，再接收镜像内容；不应以 fetchedAt 覆盖更新的源发布日期。本线没有改客户端镜像与缓存逻辑。

## 数据协议

统一前缀 `/pilot/`。以下字段省略 target。时间均为 Unix 秒，榜单 fetchedAt 仍为毫秒。HTTP 401 重新登录，403 拒绝越权，409 重新预览或刷新，禁止静默重试写操作。

| 路径 | 输入与回复 | 约束 |
| --- | --- | --- |
| save/get | namespace → revision、payload、sha256、savedAt | 空档仅返回 namespace 与 revision=0。摘要按 Python json.dumps 的 sort_keys=True、紧凑分隔、UTF-8、ensure_ascii=False 生成 |
| save/put | namespace、expected、payload → revision、sha256、savedAt | 同一事务校验 owner 和版本。仅允许 cards.v1（现有抽卡白名单）与 brawl.v1（brawlStats 白名单）。其他进度、总积分、个人密钥均不在协议内 |
| free/policy | 空 → models、origin、version、issuedAt、expiresAt、refreshedAt、rollbackOf、revoked、billing、fallback | issue_for 提供每码初始白名单，注册和已有账号绑定均支持。操作员 publish 新版本或指定历史版本回滚，版本只增。空授权与过期均不给模型 |
| free/ticket | version、model 与原生 X-Lingda-Direct 标记 → origin、model、credential、expiresAt、version、billing | 模拟一次性 60 秒上限，签发与使用都校验范围。标记仅用于区分响应格式，安全边界在账号授权和上游约束。模型直连由内存 mock_upstream 代替，未发出真实请求 |
| free/usage | 空 → refreshedAt、simulation、entries | 每项 source、unit、balance、consumed、asOf、status。legacy_points 取原始积分账本整数，provider 取上游额度与累计消耗，本地示例单位 tokens。可信适配器 record 写入快照，拒绝倒序。无来源为 unavailable 与 null，超过 300 秒为 stale。刷新时间不代替源时间，不把 XP 或卡包折算为钱或积分 |
| release/status | 空 → simulation、revision、baseBuild、targetBuild、configVersion、revokedBuilds、withdrawn、rollbackOf、refreshedAt | 演示版本与撤回数据。只读展示，未接更新签名清单或安装逻辑 |
| social/find、request、accept、reject | account | 精确账号、禁止自加、禁止重复和反向重复，只有收件人能答复 |
| social/inbox | 空 → peers、rooms | 只列当前账号的关联记录，不提供全量列表 |
| social/create | game 为 duel 或 brawl，可选 account → code、rev、phase、until | 指定好友则限此好友加入，否则持码且已登录者可占第二席。无随机匹配、通讯录或聊天 |
| social/join、decline、leave | code、rev | 新房 rev=0，等待、进行中、拒绝、结束、关闭，15 分钟过期。进行中退出判负 |
| social/view、move | view 仅 code，move 另带 rev、choice（零起始索引） | 返回 code、seat、rev、phase、state、until、game。仅当前行动者收到 choices。winner 为 0 或 1，平局为 -1 |

冲突流程已模拟两端并发写入，同版本仅成功一次。preview 不改变当前档。cancel 保留本地，cloud 再核对预览版本后应用，local 按预览版本比较并写入。再次冲突须重新预览。切号、拒绝覆盖、跨账号迟到请求、非法命名空间与越权写积分都有隔离测试。未连接游戏奖励发放路径。

房间复用现有 Duel 与 BrawlEngine。对战使用固定试验队池、自动重掷和倒下替补，电子斗蛐蛐使用单挑模式，两人各选一名角色。服务端保存种子和选择序列，用 Node 重放并裁定。已验两端到终局、拒绝好友及邀约、重复提交、重登恢复、越权和过期。每步启动 Node 且占用写事务，正式接入前需要常驻隔离计算器、规则版本固定、限流与压测。模拟器不代表两台手机或 2 GiB 实例容量。

## 榜单排查

12 月 18 日只读查看 [Arena 智能体榜](https://arena.ai/leaderboard/agent) 与 [官方数据集固定版本](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset/tree/51bab2b7d9d50563bb779ff55d51389ae8cf1b4d)。页面标示 12 月 16 日，数据集综合表发布字段为 12 月 17 日，分别保留含义。前三名次序一致，第一名 Claude Fable 5.2 (Max) 的 1448.66 与页面圆整值 1449 一致。

| 项目 | 观察 |
| --- | --- |
| 旧本地与远端 | 本地 HEAD 的 fetchedAt 为 1797455098340，远端为 1797545102611。两者均为 12 月 15 日 77 条，models 内容哈希前缀 3dde9132408e。复现只变时间的现象，未声称拿到 run 57 内部日志 |
| 智能体发布镜像 | 仓库 raw、gh-proxy.org、gh-proxy.com、wget.la、fastly.jsdelivr.net、testingcf.jsdelivr.net 六处均返回同一份旧榜 |
| 其余榜单 | aa、prices、fx、aa_providers、aa_t2i、aa_t2v、cn_bench 的本地抓取均在 12 月 16 日 21:04 UTC，远端均在 17 日 22:04 UTC。逐榜对比 raw、gh-proxy.org 和 fastly 内容相符。未以这些时间推断 Arena 的更新，也未覆盖这些种子 |
| 新本地快照 | 75 条，models 内容哈希前缀 8433472aa2c4。综合、分项、任务、好评、可控性和成本数据为 12 月 17 日，Bash 恢复率 12 月 15 日，工具幻觉率 11 月 22 日。缺项保持 null |

上述 models 哈希用 Python json.dumps(models, sort_keys=True) 后 SHA-256。生成器先取官方清单，按同一提交及 LFS SHA-256 校验每张表，官方文件失败时只接受哈希匹配的镜像。综合榜低于 20 条、非法值、回退、重复或分项整列缺失会终止写入。工作流每 6 小时调度时分榜判断，Arena 超过 5 小时即查，其他榜 20 小时。手动强制刷新仍受原 workflow 输入约束。内容不变保留原时间，因此陈旧但没有新数据的榜会继续尝试。未执行远端工作流。
