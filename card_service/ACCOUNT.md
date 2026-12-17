# 灵搭 1.1.8 账号接入

允许无邀请码注册。邀请码用于领取专属模型配置。Ubuntu 22.04 自带的 Python 3.10 与 SQLite 即可运行。服务只绑定 `127.0.0.1:38119`。它与存档试验共用鉴权代码，使用不同的数据库标识、目录、systemd 单元、API 版本和条款。不能互换数据库。没有公网管理员接口、积分、云存档或模型中转。包中没有客户端证书、密码或用户数据。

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

「我的 → 我的账号 → 在线统计」默认关闭。注册、登录、使用模型和查看后台都不会计入在线。开启只对本次登录有效，其他设备和重新登录须单独选择。用户在前台开启后立即发送一次心跳，之后每 90 秒一次。应用切到后台会暂停，返回前台时只在到期后发一次，不补发历史心跳。重启后先核验本机保存的授权版本和当前服务端会话。旧服务没有返回统计设置时，客户端保持关闭。

登录后通过 `GET /v1/stats` 查询设置，通过 `PUT /v1/stats` 同意。授权和 `POST /v1/heartbeat` 仅提交统计版本和同意版本号，使用已有登录凭据。服务端按接收时间覆盖当前会话的最近一次时间，不收集聊天、上游密钥、私人文件、设备指纹或历史活动轨迹。只计已明确同意、会话有效且账号启用的用户。最近一次心跳距服务器当前时间不超过 300 秒，同一账号的多次登录只计一人。第 301 秒起离线，每 15 秒清理过期时间。退出、停用或到期即排除对应会话。

关闭开关会先停止本机发送，`DELETE /v1/stats` 撤回该账号所有设备的同意并清除在线记录，旧版号不能再上报。离线时客户端提示本机已停发，其他设备可能仍在上报，联网后可在账号页再次撤回。服务端通知新设备已有授权时不会自动开启本机统计。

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

在「账号概览 → 近 5 分钟在线」查看去重人数和同意人数。可见页面每 15 秒刷新，支持手动刷新。搜索和翻页仅影响列表，不改变总人数。未同意的账号显示「未统计」。后台口令独立于 App 登录，运行结束后失效。

## HTTPS 入口

优先使用自己控制的子域名，解析到本机公网 IPv4。也可以使用有对应受信任 IP 证书的固定公网 IPv4。确认签发、自动续签和代理重载机制，确保证书 SAN 与最终地址相符。不要以明文、跳过证书验证或打包私钥的方式联调。

1. 核对现有站点、证书路径和端口占用。`account-nginx.conf.example` 仅作模板。替换两处示例主机名和证书文件路径，按现有 Nginx 结构置于 http 上下文内，先执行 `nginx -t`。不要覆盖其他站点。独立 IP 接入时须确认无 SNI 的默认站点也会出示该 IP 证书。
2. 代理仅允许 `/v1/capabilities`、`/v1/register`、`/v1/session`、`/v1/stats` 和 `/v1/heartbeat` 五条路径，按源 IP 限流，并关闭访问日志和上游重试。服务自身也限制注册与登录速率。不要转发 /health、存档、数据库或后台。联调先仅向测试来源开放 TCP 443。调整安全组和生产代理需另行确认。
3. 设 `ORIGIN` 为无末尾斜线的正式 HTTPS 地址。运行 `curl --fail --silent --show-error --max-time 8 "$ORIGIN/v1/capabilities"`，预期内容为 `{"service":"lingda-account","api":1,"termsVersion":"account-v1","openRegistration":true}`。以新的虚构账号完成手机 Wi-Fi、移动网络、第二台手机登录、退出和撤销测试。上线前还需确认条款、隐私及保留期限、找回流程、备份恢复和监控。

## 安卓构建和本机复验

在项目根目录设置环境变量 `LINGDA_ACCOUNT_ORIGIN`，值为前述已核验的 HTTPS 地址。沿用常规的工具链和签名流程，执行 `tools/build-apk-win.ps1` 或 `bash tools/build-apk.sh`。构建只写入主机地址，不能从网页设置或第三方模型配置修改。未设置时保留离线入口，禁用凭据提交。打开账号页时先核验服务，成功后开放输入。登录状态由 Android Keystore 保护，与模型密钥分开存放。

```powershell
python -BEs card_service/smoke_account.py
python tools/test-account-login.py --json-jar $jsonJar --reader "$tc/news-reader" --out $checks --timed-online
python tools/package-account-service.py --out $delivery
```

第二项也支持 `--apk` 检查带地址的测试构建。它只从 APK 读取网页资源，使用桌面 JVM 上的实际 Java 网络客户端、内存会话替身和临时 HTTPS 服务。不会访问构建内的域名，不能替代真机的 WebView、Android Keystore 和公网验收。
