# 灵搭抽卡存档私有试验

仅验证邀请码测试账号、一次性抽卡数据与三项偏好。Ubuntu 22.04 使用 Python 3.10 标准库及 SQLite。服务只绑定 IPv4 回环地址，存档归属从有效会话确定。无需登录即可离线使用 App。不要输入真实账号、用户存档或模型密钥。邀请码没有模型额度或管理权限。不要开放公网注册、部署反向代理或把手机连接到管理员端口。

## 离线自测

在解包后的 `lingda-card-lab` 目录执行。默认测试自行创建临时数据库、两个测试账号和随机本机端口，完成后销毁。不要给 Python 加 `-O`。

```sh
sha256sum -c SHA256SUMS
python3 -BEs smoke.py
bash deploy.sh check
```

最后一条会再执行一次清单校验和自测。自测覆盖首次备份、同账号第二会话、跨账号隔离、并发条件写入、大小上限、无效格式、退出、撤销、过期、损坏、重启和拒绝复用其他数据库。

开发机还可从仓库根目录做一次实际跨版本数据演练。把旧存档试验归档和刚生成的本版归档路径分别传入下方命令。演练会比对已核准旧包摘要及当前源码清单，只用随机临时目录中的合成数据，启动四次回环服务，依次检查旧版写入、升级、退回旧版写入、重新升级。不会连接部署机或操作 systemd。

```sh
python3 -BEs tools/test-card-rollback.py --previous "$V1_TAR" --current "$NEW_TAR"
```

## 交接给有授权的香港 ECS 操作人

使用已有的云助手私有文件通道交付压缩包和同名 `.sha256`，先与交接记录的 SHA-256 比较。不要开放端口、开启免密会话或添加反向代理。下面命令需要在这台已准备好的 Ubuntu 主机上执行。前提是已有 `lingda-svc`、`/opt/lingda` 和 `/var/lib/lingda`，回环端口 38118 空闲。先进入只放有这一份压缩包及校验文件的空工作目录。

```sh
sha256sum -c lingda-card-lab-*.tar.gz.sha256
tar -xzf lingda-card-lab-*.tar.gz
cd lingda-card-lab
bash deploy.sh check
sudo systemd-analyze verify ./lingda-card-lab.service
sudo bash deploy.sh activate
sudo systemctl status --no-pager lingda-card-lab.service
sudo ss -ltnp 'sport = :38118'
python3 -BEs /opt/lingda/card-lab/current/smoke.py --health --port 38118
```

预期只看到 `127.0.0.1:38118` 和 `PASS local health`。任何通配地址、外网地址或额外监听都应立即停服排查。`activate` 会再次校验，使用 `lingda-svc` 在空临时目录自测，首次才创建测试数据库，随后启动 unit 并检查健康。默认不开机自启。不会改防火墙、SSH、安全组、`/etc/lingda` 或云账号。自测与服务互相隔离，`--health` 只检查连接和数据库可读性。

| 路径 | 内容 |
| --- | --- |
| `/opt/lingda/card-lab/releases/<清单摘要>` | 只读版本目录与原清单，`current` 和 `previous` 用相对链接切换 |
| `/var/lib/lingda/card-lab/cards.sqlite3` | 独立数据库，目录仅服务用户可访问。版本 1，应用标识 `LDCS` |
| `/etc/systemd/system/lingda-card-lab.service` | 本包固定 unit，遇到同名不同内容停止 |
| `/run/lingda-card-lab.lock` | 防止两次发布并行 |

### 测试账号与撤销

在已授权的私有终端生成一次性邀请码，默认 15 分钟，最长一天。不要在会记录输出的云助手任务中直接打印邀请码。优先用临时的本机交互终端，安全交给测试人员后在隔离 App 的「我的 → 设置 → 测试账号与隐私 → 邀请码注册」使用。邀请码只保存摘要，`retract` 可撤回尚未使用的码。已有测试账号可继续登录，`revoke` 立即撤销该账号的全部当前登录。使用独立测试口令。测试机不需要接触数据库文件。

```sh
root=/opt/lingda/card-lab/current
db=/var/lib/lingda/card-lab/cards.sqlite3
sudo -u lingda-svc /usr/bin/python3 -BEs "$root/server.py" --db "$db" invite --minutes 15
# 撤回未用邀请码时，按提示输入
sudo -u lingda-svc /usr/bin/python3 -BEs "$root/server.py" --db "$db" retract
# 拟撤销账号以实际的测试代号替换 test-pilot
sudo -u lingda-svc /usr/bin/python3 -BEs "$root/server.py" --db "$db" revoke test-pilot
```

### 管理员与在线统计

管理员页面只在服务器本机的回环地址开放。启动时在终端设置本次管理员口令，最少 16 个字符，进程内只保留加盐校验值。用本机浏览器打开 [灵搭管理后台](http://127.0.0.1:38120/)，输入本次口令。默认运行 15 分钟，最长 30 分钟。普通 App 账号和令牌无权登录。退出后台会话或关闭进程即可结束访问。

从工程根目录运行 `python -B card_service/admin.py --demo` 可体验临时演示账号。通过 `--db` 查看测试库时默认只读，另加 `--manage` 才能操作邀请码、账号状态与档位。积分与直连权限仅供独立试验库，详见 [试验配置](POINTS_LAB.md)。

```sh
sudo -u lingda-svc /usr/bin/python3 -BEs /opt/lingda/card-lab/current/admin.py --db /var/lib/lingda/card-lab/cards.sqlite3 --minutes 15
```

- 管理首页通过 `POST /operator/users` 分页查询注册数、启停状态、档位、账号 ID、账号名、昵称和注册时间。最近活动时间仅来自已授权统计，没有可统计数据时单独提示。兼容的本机只读接口 `GET /v1/users` 只返回精简字段。管理页不展示 IP、设备标识、联系方式、存档内容、聊天或密钥。安全审计滚动保留 7 天。
- 注册使用独立页面，提交账号名、昵称、密码、单次邀请和当前条款版本。底部条款单独打开，密码只在本轮表单与请求中短暂使用，服务端保留随机盐和不可逆校验值。注册接口不接收统计授权。在线统计仅在隐私设置单独开启，登录不自动加入。新设备须再次主动选择。前台已授权会话约 90 秒一次心跳，服务器只接受当前版本和授权序号，没有有效授权直接返回 403。只统计仍有效且最近心跳距服务器当前时间不超过 300 秒的不同账号。无心跳的登录或业务访问不会增加在线数。
- `DELETE /v1/stats` 清除所有设备的近期时间并递增撤回序号。其他设备的旧心跳与旧授权请求都失效。离线撤回先在本机停发，同一账号下次登录或回到前台时重试。离线期间服务端尚未收到撤回，其他已授权端可能继续上报。退出或到期会排除该会话。超时即不计，运行中每 15 秒清除过期时间，重启时也清理。无版本或未知版本保持关闭。
- 只有手动选择「偏好备份」才会读写 `/v1/profile`。仅接收 `theme`、`currency`、`textModel` 三个枚举，最多 512 字节。独立的 SHA-256、版本条件和二次恢复确认，旧偏好在同一次本地写入中保存。不包含调用地址、Key、统计授权、原始设置或聊天。旧版只读写原来的三张表，新增表有独立版本号。旧代码回退时建议暂停其他操作并先关闭管理进程。

### 私有目录和提醒

`GET /v1/catalog` 只给已登录的测试账号预览。只接受 `pilot-catalog-v1` 的 `fixture`，上限 64 KiB。包、补丁、图片、媒体和插件脚本不进这个服务。目录与真实安装源隔离，客户端校验目录摘要、包名、签名指纹和补丁元数据，仅展示插件分类、说明、公告和版本。可先在另一份临时数据库演练下列命令。脚本只写新文件，`--expected` 是当前目录修订号，初次应为 0。

```sh
# 在解包后目录，用普通本地操作员创建一次性样本
lab=$(mktemp -d)
db="$lab/demo.sqlite3"
pin=4d2e03687796019adbf5c152f7c753b2f9bb10d8c3bdb92d6fa0116d73cbff52
python3 -BEs server.py --db "$db" init
python3 -BEs smoke_catalog.py --example "$lab/preview.json"
python3 -BEs catalog.py --db "$db" --signer "$pin" --expected 0 --source "$lab/preview.json"
# 修订样本公告后可写入第二版，再有意回到第一版
python3 -BEs catalog.py --db "$db" --signer "$pin" --expected 1 --source "$lab/preview.json"
python3 -BEs catalog.py --db "$db" --signer "$pin" --expected 2 --rollback 1
```

保留最近四版与校验信息。版本竞争、包名或指纹变化、文件名不符、重复数据和任意发布地址均拒绝。回退产生更高的目录修订号，不会操作 APK。上述指纹是当前内测 APK 的公开签名证书摘要。设备真正安装仍由原生更新器校验当前 APK、补丁与目标文件，再核对包名、版本和签名。若内测签名变更，须重新审查客户端和目录，禁止临时跳过校验。

同账号的备份提醒使用 `/v1/reminder`。用户主动选择已有的抽卡或偏好备份并再次确认，只产生类型、所属账号、随机编号与 300 秒期限。每账号最多一条，手动读取、标记已读或撤销。到期立即不可见，服务每 15 秒清理。没有自定义指令、设备参数、通知推送、聊天上传、自动恢复或远程操作功能。


### 停机、回退和审计

在已解包且校验通过的目录执行。首次安装只有一个版本，应选择 `stop`。已有上一版本时 `rollback` 切回上一份已校验代码，切换成功会交换两个指针。数据库仍在原处，回退不会倒退、删除或迁移存档。本次版本不含破坏性迁移。若下一版本引入不兼容表结构，先设计数据回退路径。

```sh
sudo bash deploy.sh stop
# 有上一版本且需要切回时单独执行
sudo bash deploy.sh rollback
sudo journalctl -u lingda-card-lab.service --no-pager -n 40
readlink /opt/lingda/card-lab/current
```

回滚到未启用状态只需停服，保留可核查的代码和数据。完全撤下 unit 时先停服并确认文件与本包一致，才可移除这一个 unit，再执行 `sudo systemctl daemon-reload`。本包不会自动删除已有存档。

## 通信与数据边界

- 这份 ECS unit 只做**主机内 HTTP 验证**。手机实测走 USB 到开发电脑上的 HTTPS，Android 只信随隔离包配发的本机证书并校验 IP。主机内 HTTP 无法直接连接这份 APK。后续端到端联调应先取得单独授权的私有传输通道并配套 TLS，再让客户端信任对应证书。私钥、APK 签名文件和初始化口令均不随服务包交付。
- `POST /v1/session` 用 `test-` 前缀账号和 12 至 128 位可打印测试口令登录。随机盐加 PBKDF2-HMAC-SHA256，迭代 600000 次。服务器只保存随机凭证的摘要，有效期 30 分钟。手机凭证只存在原生内存，退出时调用 `DELETE /v1/session`。离线退出在本机忘记凭证，服务器端等到过期。实现参考 [OWASP 口令存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)。
- `GET /v1/cards/meta` 读取当前账号版本、时间和摘要。`GET /v1/cards` 在用户预览时取回原始 JSON 文本。`PUT /v1/cards` 发送 UTF-8 原始 JSON 请求体，必须携带带双引号的 `If-Match` 版本号。第一次用 `"0"`，写入前在同一 [SQLite 写事务](https://www.sqlite.org/lang_transaction.html) 核对会话和版本，过期或撤销返回 401，竞争写入返回 409。每账号仅保存最新一版，冲突后由用户刷新再选择。
- `card-save-v1.json` 来自灵搭原有 `game.json` 的抽卡字段。只接收这 30 个字段，最大 768 KiB。排除斗蛐蛐统计、其他游戏成就、通用配置、聊天和授权信息。恢复需核对格式、摘要、版本和本机进度，页面二次确认后才落盘，保留一份本机上次存档。其他游戏进度沿用接收端的值。
- 服务最多同时处理 6 个连接，每分钟接受最多 24 次登录尝试，日志只记方法和状态码。测试用的 [Python http.server](https://docs.python.org/3/library/http.server.html) 仅限隔离验证，不具备公网生产服务条件。unit 另有限制写入路径和网络范围的配置，实际依赖主机支持，见 [systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec) 和 [systemd.resource-control](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html)。不依赖这些可选防护来决定绑定地址。
