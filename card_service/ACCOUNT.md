# 灵搭账号与游戏内排位接入

允许无邀请码注册。邀请码用于领取专属模型配置。Ubuntu 22.04 自带的 Python 3.10 与 SQLite 即可运行。服务只绑定 `127.0.0.1:38119`。它与存档试验共用鉴权代码，使用不同的数据库标识、目录、systemd 单元、API 版本和条款。不能互换数据库。排位分独立于公共池经验和单机存档。包中没有客户端证书、密码或用户数据。

## 游戏内好友排位

账号接口沿用原有登录会话。两款游戏需用 Node.js 运行随包规则。客户端检查 `friendRooms=1`、`friendMatches=1` 和 `roomArena=2`，缺少新协议时提示升级。找不到 `node` 时服务会将这三个字段设为 0。部署前运行包内的 `python3 -B smoke_account_rooms.py`，用临时库检查匹配、结算和引擎。升级前备份账号库，停止旧进程，整包替换程序和规则，沿用原有数据目录。启动时自动创建排位表。旧版房间的行动记录不兼容，旧房间不会进入新大厅。回滚时程序、规则、客户端和备份数据库需要配套。

`POST /v1/rooms` 要求登录，每个请求指定 `game`（`duel` 或 `brawl`）和 `op`。用 `inbox` 查看好友、申请、房间、分数和排名。用 `request` 加完整账号发申请，对方用 `accept` 或 `reject` 处理。每人最多保留 100 条好友关系和申请。

- `create` 默认创建六位纯数字房间。服务端从 100000 至 999999 随机选取并查重。持码的登录用户可用 `join`、`code` 与 `rev=0` 入座。加 `account` 创建定向好友邀请时只允许指定好友接受或用 `decline` 拒绝。
- `queue` 优先匹配本游戏中分数最接近的等待玩家，等待 120 秒。好友和凭码的邀请等待 15 分钟。离开等待队列或取消邀请使用 `leave`。每人每款游戏最多保留 20 个活动房间。
- 用 `view` 读取本人席位的棋盘和行动。提交 `move` 时传 `code`、当前版本 `rev` 和服务端给出的 `action`，重掷时加 `mask`。服务端核验席位和版本，再用种子、阵容、历史行动回放原游戏引擎。断线、版本冲突或丢失回包后重新读取进度。对局期间每次推进刷新房间有效期。
- 轮到行动后限时 90 秒，超时或主动认输判负。大乱斗双方选人后以同一份种子和开始时刻播放战斗，战斗结束时结算。两款游戏独立计分，初始 1000 分，Elo 系数 32。凭码、邀请和自动匹配均计分。同一场的两位玩家在同一事务内结算一次，结果保留 15 分钟，累计战绩保存在账号库。

## 在主机验证

仅通过获准的私有渠道传入归档和校验文件。比对独立留存的 SHA-256。在只含本次交付文件的空目录检查，解压后以普通用户先运行前两组命令。

```sh
sha256sum -c lingda-account-*.tar.gz.sha256
tar -xzf lingda-account-*.tar.gz
cd lingda-account
bash deploy.sh check

id lingda-svc
ls -ld /opt/lingda /var/lib/lingda
ss -ltn 'sport = :38119'
```

首次启用前核对已有目录和账号，并确认 38119 空闲。升级前先用 SQLite 备份接口另存数据库，验证备份可读。只在确定目标主机并获准部署后执行下列命令。脚本会校验交付清单，自测临时库，首次创建 `/var/lib/lingda/account/accounts.sqlite3`，切换 `/opt/lingda/account/current`，重启新单元并检查协议。不会修改 SSH、安全组、反向代理、原存档服务或开机自启设置。

```sh
sudo bash deploy.sh activate
sudo ss -ltnp 'sport = :38119'
python3 -BEs /opt/lingda/account/current/smoke_account.py --health --port 38119
```

预期只有 127.0.0.1 监听，且返回 `PASS account service health and protocol`。首版用 `sudo bash deploy.sh stop` 停服保留数据。已有上版时用 `sudo bash deploy.sh rollback` 切回上一份已校验代码，数据库不会随之回滚。若已配置公网入口，停服前先下线对应虚拟主机。不要修改存档试验的 38118。

## 可选手机号登录

1.1.15 起，用户登录后可在「我的 → 个人资料」绑定或解绑一个手机号。号码和账号一一对应，手机号登录仍需输入原密码。原账号名、会话、邀请绑定、公益 API 和本机存档保持原样。注册和密码找回都不依赖手机号。服务端未开通时只显示原有入口。

读取数据库同目录下的 `phone-mode` 文件，修改后重启账号服务。不要将该文件、数据库或密钥放在程序目录、公开仓库或 APK 中。

- 文件缺失或内容为 `off` 时，关闭新绑定和手机号登录，允许已登录用户输入原密码解绑。
- `sms` 先验证当前密码，再向号码发送六位验证码。验证码绑定账号、会话和号码，五分钟内有效，错误五次后作废。每个账号或号码至少间隔一分钟，滚动一天最多五次。发送失败不会降级，也不会替用户绑定。启用前先部署并验证短信通道。
- `password` 只提供未经号码归属验证的登录别名，别人有可能先占用该号码。仅在明确选择这项行为时启用。客户端标注「未验证」。禁止据此重置密码、找回账号、授予权益或识别用户身份。

接口沿用 `GET /v1/capabilities` 和 `POST /v1/session`。启用时返回 `phoneBinding`。管理操作需要当前会话、账号名以及对应的密码或验证码。其他用户和游戏接口不应获得手机号。账号库中保存号码的带密钥摘要、尾号、验证状态和变更时间，限流记录保留约一天。不要在代理、云助手或服务日志中保留请求体、手机号、验证码、密码或令牌。

**备份与回滚**　首次初始化生成服务用户专用的 `accounts.sqlite3.phone-key`，权限 0600。通过 SQLite 备份接口另存数据库并执行 `PRAGMA quick_check`，在受控目录另存对应密钥，保留原有邀请、公益池配置和 `phone-mode`。恢复时配套使用，保留所有者及权限。密钥缺失或不匹配时不生成替代密钥，仍可通过原账号和密码登录。新增表兼容旧服务。回滚程序时保留数据库和原密钥，避免丢掉升级后的用户操作。

**短信通道**　账号服务维持只访问回环地址的限制。独立受控的短信服务在数据目录提供仅本机服务用户可访问的 Unix 流套接字 `phone-sms.sock`，按行接收 JSON，字段 `number` 为带国际区号的号码，`code` 为六位数字字符串。短信平台接受后才回复 `OK\n`，超时或其他响应按失败处理。平台凭证只允许短信服务持有。运行 `python3 -BEs smoke_phone_binding.py` 可验证临时库和测试收件箱，不能代替真实到达验证。

## 邀请和会话

在受控的本机交互终端执行。邀请码只显示一次，默认有效 15 分钟，最长 24 小时。不要在会留存输出的云命令、日志或聊天里生成邀请码。停用账号会撤销其全部登录，重新启用不会恢复旧会话。单独撤销会话后账号可重新登录。

```sh
account() {
    sudo -u lingda-svc /usr/bin/python3 -BEs /opt/lingda/account/current/account_server.py \
        --db /var/lib/lingda/account/accounts.sqlite3 "$@"
}
account invite --minutes 15
# 操作前核实目标账号
# account revoke NAME
# account disable NAME
# account enable NAME
```

账号由 4 至 24 位小写字母、数字、下划线或短横线组成，首位为字母。昵称 1 至 24 个可见字符，密码 6 至 128 个可见字符，允许纯数字。注册仅接受 `account-v1`。密码使用随机盐与 PBKDF2-HMAC-SHA256，数据库只保存邀请码和会话令牌的摘要。会话固定 7 天，退出仅撤销当前会话。离线退出先清除手机登录凭据，服务器旧会话到期前仍可能有效。没有自动找回密码或聊天、游戏数据分区，切换账号不应视为切换手机本地资料。

## 公益 API 申请和发放

登录后打开「我的 → 公益 API 申请」。本机已领取至少 15 XP 时，灵搭自动领取一把公益 API Key，无需人工审核。已领取的徽章每枚至少 15 XP。成就页仅达成、未领取的徽章不计入。Android 从本机奖励记录复核，不上传存档。同一账号重复打开或换机沿用有效授权。流量卡申请仍须核实，等待审核期间也能凭 XP 直接领取。

发放后，分别点击「API Key」和「固定 URL」文本框右侧的「复制」，粘贴到兼容 OpenAI 的客户端的 API Key 和 Base URL 栏。请先粘贴一项，再复制下一项。固定 URL 保留端口和服务商路径前缀，不含 `/chat/completions`。密钥在页面上始终以圆点显示。「刷新」重新查询授权状态，有效期内沿用同一把密钥。灵搭内仍可从 AI 工作页的模型选择器使用公益模型。

在受控私有终端使用上文的 `account` 函数。服务商须允许分发，共享轮发时须使用允许多账号共用、可导出且限定模型和额度的服务商子密钥，关闭超额付费。不要使用主密钥。下列命令使用占位地址和模型，每次在隐藏提示中输入一把新的子密钥。公益库存和发放默认永久有效，直到撤销。仅在需要限时时指定 `--days 1` 到 `--days 365`。客户端定期重新确认授权，登录会话过期不会回收密钥。服务商设置的限制独立生效。

```sh
# 永久共享池。每个新账号轮流领取，刷新或重新登录保持绑定。撤销一个账号不会删除共享密钥。
account pool-stock --base https://provider.example/v1 --model MODEL --shared
# 单次库存。每把仅供一个账号使用。
account pool-stock --base https://provider.example/v1 --model MODEL
# 仅指定已注册账号可凭本机 XP 领取这一把，其他账号不会消耗它
account pool-stock --base https://provider.example/v1 --model MODEL --reserve-for NAME
# 查看待审申请。核实流量卡资格后给指定账号发放
account pool-pending
account pool-approve NAME --route promo --base https://provider.example/v1 --model MODEL
# 停止下发并锁定领取资格可用 account pool-revoke NAME
# 如需允许重新领取，可用 account pool-reopen NAME
```

账号服务通过 `publicPool=1`、`poolXp=1` 声明能力。沿用 `/v1/session` 鉴权，XP 发送 `{"claimPoolXp":true}`，流量卡发送 `{"applyPool":"promo"}`。本地达标结果可以被修改过的客户端伪造，服务端不能证明游戏进度。服务端按会话绑定，限制请求频率，先处理定向预留和单次库存，再按分配次数和入库顺序轮发共享密钥，跳过过期和损坏的配置。库存为空时补充后刷新即可。旧服遗留的 XP 待审记录也能转为自动领取。

服务端保留受限的私有配置文件 `pool-<绑定标识>.json`。普通查询只展示公益授权摘要，原生端每次复制或发起对话前都通过 `X-Lingda-Direct: 1` 和 `X-Lingda-Pool` 核对当前绑定。密钥不会经 WebView 回传。停止下发无法清除已复制到其他客户端的密钥，共享密钥在上游撤销会影响所有共用者。

## 配置邀请专属模型

注册时可留空邀请码，也可登录后在「我的账号」补填。有效邀请码一次性消费并绑定当前账号。升级前已消费的旧码不会自动产生绑定。未配置上游时保留领取资格，配置后在刷新账号或重新登录时拉取。普通账号继续使用自己的 API。

先定义上文的 `account` 函数。将示例中的地址、模型 ID 和有效天数换成实际值，在服务器私有交互终端执行，密钥在隐藏提示中输入。请勿粘贴到聊天或云助手命令中。

```sh
account provider --base https://example.com/v1 --model model-id --days 30
# 取消指定账号的后续领取
# account unbind NAME
```

全部已绑定账号共享这一份配置。再次执行会轮换配置。文件 `/var/lib/lingda/account/invite-provider.json` 归服务用户所有，权限 0600。有效期按配置写入时间计算。不要将配置文件放入代码、APK 或公开备份。只使用上游已限制模型、余额和有效期的子密钥。直连设备可以取得密钥，客户端锁定无法防止持有者在应用外使用。需要真正失效时请在上游撤销旧密钥，再为保留的用户配置新密钥。

注册、登录响应只给出绑定状态及展示字段。登录后可通过带会话鉴权的 `POST /v1/session` 提交 `redeemInvite`。仅已绑定有效账号的原生客户端使用 `GET /v1/session` 和 `X-Lingda-Direct: 1` 请求直连配置。凭据仅在原生侧内存使用，WebView 只得到展示信息和绑定标识。用户可在 AI 工作模型选择器中切换到专属配置，不能编辑其地址、密钥或模型。当前仅支持 OpenAI 兼容的非流式文本 `/chat/completions`，不扣灵搭积分。退出后清除客户端绑定状态。

### 专属模型的功能授权

绑定有效的文字模型可在快讯阅读器中按次确认翻译。旧配置默认保留这项文字能力。配置时可加 `--no-news-translation` 关闭。先显示模型、最多请求次数和额度来源，确认后只提交待译文字。已选择的个人模型继续使用个人配置。

手机操作需要管理员为支持工具调用的上游显式配置 `--phone-tools`。旧配置缺少此字段时关闭手机工具。AI 工作选中账号专属文字模型后，可从手机助手编辑并发送任务，也可在当前对话输入 `/手机` 加目标。客户端只向该模型提供当前任务允许的工具，沿用会话审批和 Android 无障碍授权。普通聊天不附加手机工具。没有收到有效调用时不会执行操作。

这两项权限随绑定版本下发。每次请求前都重新核对会话和绑定，更新配置后须重新选择模型。未绑定、到期、额度用尽或模型不支持时不会借用其他模型。文字绑定不包含生图、视频或灵搭积分。独立媒体授权只在隔离服务验证。

## 在线统计与私有后台

登录后的前台会话自动参与人数汇总。游客和后台状态不发送。用已有登录凭据访问 `GET /v1/stats`，服务端返回 `presence=session-v1` 和有效版本号后，客户端立即向 `POST /v1/heartbeat` 发送这两项，之后每 90 秒一次。回到前台只在到期时补一次。进程重启会重新核验会话，旧服务不支持时仍能登录。

服务端只保留每个会话最近一次接收时间，定期删除过期记录。同一账号多端合并，按服务端时钟计算，超过 300 秒未上报即离线。退出、停用或会话失效后立即排除对应会话。新协议仅用于汇总，不写入自愿授权，不向管理页提供个人活跃时间或历史轨迹。不提交聊天、上游密钥、私人文件或设备指纹。

旧客户端的自愿统计仍使用 `online-v1`。收到撤回后会删除该账号各设备的时间记录，拒绝旧版本号的后续请求。已撤回的账号不会因升级、换机或重新登录恢复上报。

只看人数时，在香港 ECS 实例的「全部操作 → 发送命令」选择 Shell，运行以下只读命令。返回的 `online` 为去重在线人数，`window` 为统计窗口秒数，`asOf` 为服务器查询时刻的 Unix 秒数。它只查汇总，不读取账号名或昵称，不启动网页服务。

```sh
sudo -u lingda-svc /usr/bin/python3 -BEs /opt/lingda/account/current/admin.py \
    --account-db /var/lib/lingda/account/accounts.sqlite3 --online
```

管理后台使用独立进程，仅在服务器回环地址提供只读查询。使用已获准的私有终端运行下列命令，交互设置本次管理员口令，至少 16 个字符。使用现有私有通道访问 `http://127.0.0.1:38120/`，不要让代理转发这个端口。账号库模式不提供写入用户、积分或模型配置的入口。管理员登录和访问会留下仅含时间、操作类别和状态的 7 天审计记录。

```sh
sudo -u lingda-svc /usr/bin/python3 -BEs /opt/lingda/account/current/admin.py \
    --account-db /var/lib/lingda/account/accounts.sqlite3 --minutes 15
```

在「账号概览 → 近 5 分钟在线」查看去重人数。可见页面每 15 秒刷新，支持手动刷新。搜索和翻页仅影响列表，不改变总人数。仅参与汇总的账号不展示最近活跃时间。后台口令独立于 App 登录，运行结束后失效。

## HTTPS 入口

优先使用自己控制的子域名，解析到本机公网 IPv4。也可以使用有对应受信任 IP 证书的固定公网 IPv4。确认签发、自动续签和代理重载机制，确保证书 SAN 与最终地址相符。不要以明文、跳过证书验证或打包私钥的方式联调。

1. 核对现有站点、证书路径和端口占用。`account-nginx.conf.example` 仅作模板。替换两处示例主机名和证书文件路径，按现有 Nginx 结构置于 http 上下文内，先执行 `nginx -t`。不要覆盖其他站点。独立 IP 接入时须确认无 SNI 的默认站点也会出示该 IP 证书。
2. 代理仅允许 `/v1/capabilities`、`/v1/register`、`/v1/session`、`/v1/stats`、`/v1/heartbeat` 和 `/v1/rooms` 六条路径，按源 IP 限流，并关闭访问日志和上游重试。服务自身也限制注册与登录速率。不要转发 /health、存档、数据库或后台。联调先仅向测试来源开放 TCP 443。调整安全组和生产代理需另行确认。
3. 设 `ORIGIN` 为无末尾斜线的正式 HTTPS 地址。运行 `curl --fail --silent --show-error --max-time 8 "$ORIGIN/v1/capabilities"`，启用好友房时预期内容为 `{"service":"lingda-account","api":1,"termsVersion":"account-v1","openRegistration":true,"publicPool":1,"poolXp":1,"friendRooms":1,"friendMatches":1,"roomArena":2}`。以新的虚构账号完成手机 Wi-Fi、移动网络、第二台手机登录、退出和撤销测试。上线前还需确认条款、隐私及保留期限、找回流程、备份恢复和监控。

## 安卓构建和本机复验

在项目根目录设置环境变量 `LINGDA_ACCOUNT_ORIGIN`，值为前述已核验的 HTTPS 地址。沿用常规的工具链和签名流程，执行 `tools/build-apk-win.ps1` 或 `bash tools/build-apk.sh`。构建只写入主机地址，不能从网页设置或第三方模型配置修改。未设置时保留离线入口，禁用凭据提交。打开账号页时先核验服务，成功后开放输入。登录状态由 Android Keystore 保护，与模型密钥分开存放。

```powershell
python -BEs card_service/smoke_account.py
python tools/test-account-login.py --json-jar $jsonJar --reader "$tc/news-reader" --out $checks --timed-online
python tools/package-account-service.py --out $delivery
```

第二项也支持 `--apk` 检查带地址的测试构建。它只从 APK 读取网页资源，使用桌面 JVM 上的实际 Java 网络客户端、内存会话替身和临时 HTTPS 服务。不会访问构建内的域名，不能替代真机的 WebView、Android Keystore 和公网验收。
