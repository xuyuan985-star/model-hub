# 灵搭 1.1.8 抽卡云存档试验

## 使用范围

正式包的「我的 → 登录 / 注册」可以进入登录、邀请码注册和条款。未配置地址时，输入和提交均关闭，条款可读，不发账号请求。配置[独立账号服务](../card_service/ACCOUNT.md)后，进入页面会先核验 HTTPS 及协议，支持邀请码注册、登录、恢复会话和退出。登录不会启用在线统计或上传本机内容。点击左侧灵搭图标仍可进入 AI 工作。

下文仅描述隔离环境。配有专用证书的试验包可使用邀请账号。正式包不携带本机凭据、USB 试验证书或模拟服务授权。正式服务接入仍需核验 HTTPS 地址、服务版本、注册规则、会话和隐私策略。

手机进入「灵搭·存档测试 → 游戏 → 抽卡补给」，滚动到「存档 → 抽卡云存档」。顶栏的 A 和 B 在同一台手机上模拟两份安装，各有独立进程、WebView 资料和本地文件目录。只在首次打开时写入两份虚构样本。A 初始为 7 级、2 张图鉴、13 个卡包、35 星辰，B 为 19 级、1 张图鉴、23 个卡包、95 星辰。不要输入真实账号、模型密钥或个人内容。

## 账号、隐私与三项偏好

lab.3 起还可从「我的 → 设置 → 测试账号与隐私」进入。lab.4 打开弹窗时只延后不可见倒计时的重绘，不改变奖励计时。一次性邀请码由本机授权操作者运行 `python card_service/server.py --db $db invite` 生成。邀请注册仅用于这次试验，口令单独生成，不复用其他服务。手机申请的会话只在原生内存中，退出后再次操作需重新登录。

1. 注册页底部默认不勾选。可展开使用说明。登录、抽卡或备份本身都不计在线，业务请求不替代心跳。对未授权会话直接提交心跳会收到 403。
2. 在「隐私设置」主动开启后，当前登录仅在前台约每 90 秒上报一次。服务器核对协议版本与授权序号，按有效会话最近 300 秒活跃账号去重。查看 [管理员操作与清理周期](../card_service/README.md)。撤回先在本机停发，服务端在确认后删除该账号的所有近期活动。离线时保存一个按测试账号摘要区分的待撤回标志，回到前台或下次登录该账号重试。撤回不会影响离线功能。
3. 「偏好备份」只手动提交 `theme`（auto/light/dark）、`currency`（USD/CNY）、`textModel`（MiniMax M4、Flash 1214、Flash Eco、GLM-5.4 对应的内置 ID）。无自定义模型名、账号、API 地址、Key、思考档位、其他授权或聊天。接收端可以比较、取消或明确恢复。恢复前的三项值与替换值在一笔设置写入中落盘。已选本地模型不会因云端偏好自动退出。
4. 测试草案不代表完成了生产合规审核。仅限测试数据库。没有公网账号注册、企业账号托管或模型额度。

## 目录与提醒

lab.5 起，登录后可在「目录」预览试验公告、版本和两大类插件，按关键词与分类筛选。缓存文件 `pilot-catalog.json` 仅有最近两份通过检查的目录及其校验信息。断网或新数据损坏时显示缓存来源，当前缓存损坏时尝试上一份。目录不用于执行插件或下发安装任务。未登录时原有离线入口不受影响。

在底部展开「同账号备份提醒」。先手动备份，选择提醒类型再确认。另一端同账号可手动查看并标为已读，发起端可撤销，5 分钟后过期。服务器无权发起设备操作。参阅[生成样例、更新和回退](../card_service/README.md)。

## Dot 私有联调交接

联调请分别记录三段结果。① 手机到开发电脑的合成服务。② ECS 自身 `/health`。③ vivo 经私有转发访问 ECS，并在 ECS 核对同一次临时会话产生的两份版本。仅前两项不能证明第三项。

1. 按[部署说明](../card_service/README.md)在香港机用已批准的私有文件通道校验本轮包并运行 `bash deploy.sh check`。确认服务仅在 `127.0.0.1:38118`，在主机上 `python3 -BEs /opt/lingda/card-lab/current/smoke.py --health --port 38118`，再检查 `GET /v1/capabilities` 返回 `{"service":"lingda-card-lab","api":2}`。旧部署未必支持这些接口。
2. 只使用已授权、经过身份核对的私有加密转发，将开发电脑 `127.0.0.1:38128` 连接到上述主机回环端口。不得开放公网、转发管理员端口或开启阿里云账号级免密会话。若无这种通道，停在本机演练。不要同时运行本地模拟源。不得用覆盖同一端口的本机服务代替云端验收。
3. 电脑上 `$private` 指向生成当前隔离 APK 时的私有测试证书目录。在仓库目录开启两个窗口。第一个窗口仅运行下方第一条，它会先核对能力与健康状态。第二个窗口确认本次手机型号及序列号，只映射一个未占用的 USB 端口。禁止将私钥、测试口令和邀请码发到聊天或写进诊断日志。

```powershell
python -BEs card_service/private_link.py --private-dir $private --minutes 15

# 另一个窗口
$adb = Join-Path $HOME 'tools/platform-tools/adb.exe'
& $adb devices -l
$serial = Read-Host '已获授权的设备序列号'
$expectedModel = Read-Host '已核对的设备型号'
if ((& $adb -s $serial shell getprop ro.product.model).Trim() -ne $expectedModel -or -not $expectedModel) { throw '请核对当前授权设备' }
python -BEs card_service/smoke.py --health --cert "$private/local-public.pem"
if ($LASTEXITCODE) { throw '证书或专用服务不可用' }
& $adb -s $serial reverse --no-rebind tcp:38118 tcp:38118
if ($LASTEXITCODE) { throw 'USB 端口已被占用或不可用' }
```

4. 仅给一次性账号签发一张短时邀请码。在 A 端完成手动备份，退出后 B 端同一测试账号登录，预览并取消一次，再确认恢复，检查旧档可撤销。核对服务主机实际写入版本，由有权限的操作员在独立测试时段比较前后聚合计数，不输出任何账号、正文或口令。

```sh
sudo -u lingda-svc python3 -BEs - <<'PY'
import sqlite3
with sqlite3.connect('file:/var/lib/lingda/card-lab/cards.sqlite3?mode=ro',uri=True) as db:
    for t in ('cards','profiles'):
        print(t,*db.execute('SELECT COUNT(*),coalesce(sum(revision),0) FROM '+t).fetchone())
PY
```

5. 在手机退出、撤回临时同意，执行 `& $adb -s $serial reverse --remove tcp:38118`，停止本次接入程序和私有转发。转发未核准期间只能跑 `python tools/test-card-link.py` 的本机替身验证。测试包和服务端的 TLS 私钥均不进入部署归档。

1. 新分配的测试账号在 A 登录，手动点「首次备份到云端」。创建账号和登录本身都不上传存档。
2. 退出后切到 B，使用同一个测试账号登录并点「预览云端存档」。两边摘要确认无误后选「恢复到本机」。取消或系统返回不应改档。
3. 点「确认恢复」后才能替换 B 的抽卡进度。用「查看恢复前的本机存档」核对 19 级旧档。即使离线或未登录，本机撤回仍可用。再次恢复会将撤回前的状态留作上次备份。
4. 后续上传要先预览云档，再选「用本机进度更新云端」并确认。版本冲突先刷新再比较，服务不自动合并或重试覆盖。

## 可重复检查

从仓库根目录执行以下命令。服务只依赖 Python 3.10 以上标准库。界面测试另需 Playwright 和 Chromium。Android 文件层测试使用 JDK 11 或更高版本。

```powershell
python card_service/smoke.py
python card_service/smoke_private.py
python card_service/smoke_admin.py
python card_service/smoke_catalog.py
python tools/test-card-admin.py
python tools/test-catalog.py --out dist/card-check/catalog
python tools/test-private-account.py
python tools/test-card-link.py
python tools/test-card-cloud.py --out dist/card-check/browser
New-Item -ItemType Directory -Force -Path dist/card-check/java | Out-Null
javac --release 8 -encoding UTF-8 -d dist/card-check/java android/src/app/modelhub/CardRestore.java tools/CardRestoreTest.java
java -cp dist/card-check/java app.modelhub.CardRestoreTest
python tools/test-games.py
python tools/test-offline.py
python tools/package-card-service.py --out dist/card-check/deploy
```

还可从已签名的两个内测产物直接读取网页资源，核对实际打包结果。用独立交接记录里的 SHA-256 填写两个摘要变量，先核对包名与签名。脚本仅向浏览器提供指定 APK 内的 `assets/web/` 文件，缺少资源时不会从源码补齐。原生桥与手机界面由测试夹具模拟，不会安装软件或读手机数据。

```powershell
python tools/test-trial-apk-web.py --apk $trialApk --sha256 $trialSha --out dist/card-check/trial
python tools/test-trial-apk-web.py --lab --apk $labApk --sha256 $labSha --out dist/card-check/lab
```

第一条从底栏走 AI 工作、手机助手模拟控件、商业街和夜巡。第二条使用两份浏览器配置，操作「我的 → 设置 → 测试账号与隐私」以及真正的管理页面，服务只监听两个随机回环端口。通过模拟时钟检查第 300 秒仍在线、第 301 秒离线，再断开一端的模拟连接检查撤回重试、旧授权失效及注销。管理页面显示北京时间。要用两版归档验证数据回退，请执行[服务端离线自测](../card_service/README.md#离线自测)中的跨版本命令。

开发机装有 `psutil` 时，还可运行 `python tools/test-card-capacity.py`。它把本次测试进程限制到两个可用的逻辑处理器，在本机一次性数据库中同时运行 6 个虚构账号的注册、前台统计选择、768 KiB 存档写入、逐字节读回和退出。打印的工作集包含生成数据与请求的测试客户端。耗时与内存只能用作开发机测试记录，不能当作香港主机的线上容量。服务端不需要安装 `psutil`。

界面测试打开真实的游戏入口，两个独立 Chromium 配置使用临时本机服务和 SQLite。浏览器模拟 Android 桥，无法证明真机签名和 USB 连接。Java 测试用真实临时文件，Windows 文件替换通过 NIO 执行，分别模拟写入失败、读回异常、切换中断和重启。真机使用 Android 文件替换机制。

## 重新构建独立测试应用

只用独立构建脚本，准备 JDK、Python 的 `cryptography`、包含 `build-tools` 与 `platform-35/android.jar` 的工具目录。下面的 `$private` 必须放在仓库和分发目录外，首次生成独立签名及本机 TLS 密钥。已有测试包需要同签名覆盖时保留原来的私有目录并递增版本号。不要为解决签名冲突卸载任何应用。

```powershell
$private = Join-Path $HOME 'LingdaLocalCardLab'
$tc = $env:ANDROID_TOOLCHAIN
python tools/build-card-lab.py --toolchain $tc --private-dir $private --out dist/card-check --code 1
```

独立 APK 直接使用项目的游戏代码、存档格式与 Store，另带 A/B 切换条和本机存档桥。宿主禁止网页一般联网，不装手机助手、模型调用、通用更新器或 `trial.bin`。这份 APK 不能替换用户平时使用的两个版本。脚本不会触碰 10111 或 10112。

## 用已装的隔离包重跑 USB 试验

验证机需获得机主同意。确认序列号、包名、签名和当前状态，仅在空闲时操作。必须使用该 APK 对应的本地专属证书目录。测试证书有效期 14 天，过期后须生成新证书并以原隔离签名重建，勿关闭证书检查。私有签名、口令和 TLS 私钥均不得分享。

在第一个 PowerShell 窗口设置 `$private`，使用新数据库并交互输入全新测试口令。`serve` 在前台运行，结束测试按 Ctrl+C。

```powershell
$db = Join-Path $private ('run-' + [guid]::NewGuid().ToString('N') + '.sqlite3')
python card_service/server.py --db $db init
python card_service/server.py --db $db add test-pilot
python card_service/server.py --db $db serve --port 38118 --cert "$private/local-public.pem" --key "$private/local-server.key"
```

在第二个窗口设置同一 `$private` 并确认只为目标手机创建一条临时规则。把 `$serial` 换成已授权设备序列号。若端口已有映射立即停止，保留他人的规则。下方移除命令只在本次规则创建成功并且手机验收结束后运行。

```powershell
$adb = Join-Path $HOME 'tools/platform-tools/adb.exe'
& $adb devices -l
python card_service/smoke.py --health --cert "$private/local-public.pem"
& $adb -s $serial reverse --list
& $adb -s $serial reverse --no-rebind tcp:38118 tcp:38118
# 验收后退出测试账号，再移除本次规则
& $adb -s $serial reverse --remove tcp:38118
```

服务停止后在第一个窗口执行 `python card_service/server.py --db $db revoke test-pilot`，随后按一次性测试数据的约定处置本次数据库。注意撤销只让会话失效，不禁用账号。离线撤回使用隔离包内部的本机副本，不依赖服务器数据。

## 实现与交付边界

- [试验服务与 Ubuntu 私有部署说明](../card_service/README.md) 说明操作账号、SHA-256 校验、启动、停服和切回旧版。ECS 实际操作需要已授权的私有通道。主机回环 HTTP 检查不会自动连接手机。
- [共享抽卡格式](../web/seed/card-save-v1.json) 定义可上传字段。服务端与客户端都验证结构、字段类型、计数和上限。手机走固定路径 HTTPS，传输 UTF-8 原始请求体，预览先核对存档摘要。页面不会把登录凭证写入设置、剪贴板或聊天。
- [文件替换](../android/src/app/modelhub/CardRestore.java) 先暂存并读回新档，再暂存有摘要的本机备份。两者通过后才切换 `game.json`，启动时依据新档是否已切换处理未完成的备份操作。此前的抽卡导入、导出、概率与奖励流程保持原状。
