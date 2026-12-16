# 灵搭 1.1.8 积分试验

仅供开发人员在本机用虚构账号验收。独立包名为 `app.modelhub.trial.pointslab`，应用名为「灵搭·积分试验」。普通存档服务与常规安装包都不开放积分。压缩包排除了数据库、口令、邀请、私钥、APK 签名文件和模型凭据。全流程使用进程内模拟上游，不连接香港主机或计费接口。

## 先跑本地冒烟

用 Python 3.11，在独立环境中使用项目 `relay/requirements.txt` 中的依赖。压缩包根目录里同名的 `requirements.txt` 也可用于核对依赖。以下命令从原工程根目录运行。

```powershell
python -B tools/test-points.py
python -B card_service/smoke_points.py
python -B tools/test-points-ui.py
python -B tools/test-registration.py
python -B tools/package-points-lab.py --out dist/points-check
```

解压 `lingda-points-lab-*.tar.gz` 后进入 `lingda-points-lab` 目录，在已有依赖的环境执行以下命令。不需要现用 App、真实账号或外部 API。

```powershell
python -B test_points.py
python -B smoke_points.py
```

第一条检查并发抢领、跨日、数据库故障、重放、预算和隔离。第二条会在临时目录新建测试证书、用户与数据库，启动回环 HTTPS 服务，验证暂停、恢复、调用、重启和退出。进程结束后临时目录会被回收。

## 在隔离客户端复现

1. 测试包只连接手机自己的 `https://127.0.0.1:38118`。它校验服务器证书，证书还需与打包时写入的公钥证书完全一致。证书有效期约 14 天。服务端的 TLS 私钥留在打包机器，不能放进 APK 或发送给他人。换机器或过期后，用新的专用目录重新生成配套包。
2. 如需自己构建，使用下方命令。工具链目录中要有 `build-tools` 和 `platform-35/android.jar`。选一个在仓库与交付目录以外的新私有目录保管试验签名与证书。常规版和内测版的签名不参与此步骤。

```powershell
python tools/build-card-lab.py --points-lab --code 6 --toolchain $Toolchain --private-dir $LabPrivate --out $Output
```

3. 仅使用未创建的专用目录作为 `$State`。在源码工程下运行下列命令。解压版把脚本路径改为 `./points_lab.py`。每个测试员发一枚单次邀请，只在本机查看，不要写入共享日志。

```powershell
$State = Join-Path $env:LOCALAPPDATA ("LingdaTests/" + [guid]::NewGuid().ToString("N"))
python -B card_service/points_lab.py --state $State init
python -B card_service/points_lab.py --state $State invite
python -B card_service/points_lab.py --state $State serve --cert "$LabPrivate/local-public.pem" --key "$LabPrivate/local-server.key"
```

4. 通过已经授权的测试手机和 USB 调试连接本机回环服务。核对设备序列号及现有映射，已有同端口映射时先停下核对归属。只给专用测试包使用，不覆盖原有应用，不代替机主处理 Android 安装提示。

```powershell
adb -s $TestDevice reverse --list
adb -s $TestDevice reverse --no-rebind tcp:38118 tcp:38118
```

5. 打开「我的 → 成就 → 积分与模型体验 → 邀请码注册」。用 `test-` 开头的虚构账号，后缀为 2 到 24 位小写字母、数字或短横线，首位不能为短横线。填入测试昵称、独立的 12 至 128 位测试密码与邀请码。在单独条款页核对后返回，按意愿勾选条款。在线统计默认关闭，可在隐私设置中另行选择。
6. 先签到，再玩「凑一对」。选择能相加达到目标的两个数并提交。核对余额与预估，运行文字示例，在「AI 工作 → 侧边栏 → 用量统计 → 灵搭积分」查看明细。退出后可在配置 B 登录同一个测试账号核对。本次演示只对接本地模拟上游。
7. 需要精确回放打包资源时，可用桌面 Chromium、JDK、Android 35 的 `android.jar` 和桌面版 `org.json` 执行下方测试。先停止占用 38118 的测试服务。测试会从 APK 读取页面，编译同份 `CardSaveNative` 代码，使用 JVM 运行和真实回环 TLS。Android 窗口、设备生命周期和输入由测试程序模拟。

```powershell
python -B tools/test-points-bridge.py --apk $LabApk --private-dir $LabPrivate --android "$Toolchain/platform-35/android.jar" --json-jar $DesktopJsonJar
```

## 专属模型直连演练

以下命令只用于源码目录内的隔离演练。需使用上一步创建的测试库，不能与原先的服务同时占用端口。先在两个终端中设置同一组路径，然后启动服务与限权后台。

```powershell
python -B card_service/points_lab.py --state $State serve --cert "$LabPrivate/local-public.pem" --key "$LabPrivate/local-server.key" --assigned-mock
python -B card_service/admin.py --assigned-lab $State
```

服务仅使用回环地址。账号端口 38118，模拟模型端口 38121。管理后台只在开发机本地使用，不向手机转发。通过 USB 演练时，除账号端口外还需手动映射模拟模型端口，结束后移除本次映射。

管理员选择测试账号、名称、时效和固定模型。App 登录后在「AI 工作 → 选择模型 → 账号专属」选择已分配的模型。切换个人设置不会写入专属配置。模拟凭据只在原生请求过程中使用，测试不接真实模型。取消绑定会阻止后续取用，真实服务商已颁发的凭据仍需要在上游单独撤销。

运行 `tools/test-points-bridge.py` 使用打包后的网页和 JVM 驱动验证直连与账号切换。追加 `--only-assigned` 可单独跑此项，电脑端只使用临时数据库、测试上游和本机 HTTPS。

## 核算和故障处理

服务端按北京时间的自然日发放签到积分，并核验「凑一对」题目、时间和成就标识。核验成功的成就发放等额经验和积分。重复作答、导入旧档、自报分数和未核验的离线成就不能增加可用积分。管理员发放需要单独的权限、原因、唯一流水和限额。

注册后为 Free，可在「我的 → 积分与用量」手动领一次 Go。Plus、Pro 仅供管理员在隔离环境配置。每个档位使用 `tier-limits.json` 设置五小时滚动上限，切换档位或账号重新登录不会重置窗口。模型从同一积分余额结算，调用次数只作统计。

以下是首次初始化写入 `policy.json` 的默认值，均为测试参数。调整该文件后需重新启动服务，重新打开余额页。规则变化会让旧报价失效，已成交的请求仍按原明细回执。

| 项目 | 配置 | 默认值 |
| --- | --- | --- |
| 签到、答对一局 | `sign`、`win` | 6 分、4 分 |
| 每日开局和获奖次数 | `starts`、`wins` | 5 局、2 次 |
| 单局时限 | `seconds` | 180 秒，最迟到当天结束 |
| 同一账号短时请求保护 | `rpm` | 每分钟 4 笔 |
| 账号当日、全局当日和全局累计预算 | `account_budget`、`daily_budget`、`total_budget` | 仅服务端控制 |

仅接受受信的固定模型与服务端价目。价目缺失或更改时停止新调用，核对配置、重启并刷新后再试。SQLite 事务先检查余额、并发与预算，记录预留。固定示例完成后，按可信用量核算并退回差额。未发出或明确未执行的请求释放预留。返回内容不完整、超时或已发出时崩溃的请求保留待核对金额。没有外部调用或付费回退。重试使用同一请求标识，不能重复入账。

使用新的独立目录初始化。旧实验数据库和离线游戏经验值均不迁入。账本保存测试账号编号、时间、操作类型、请求摘要、积分变动、预留、状态和已确认用量，保留至清理试验环境。测试网关不接收真实聊天、模型凭证或其他游戏内容。

## 暂停与回退

```powershell
python -B card_service/points_lab.py --state $State summary
python -B card_service/points_lab.py --state $State pause
python -B card_service/points_lab.py --state $State resume
```

`pause` 停止新的积分操作和模型调用，允许核对明细。中断时未确认的请求仍保留预占。要结束试验，在服务窗口按 Ctrl+C。若本次添加了 USB 映射，只移除该条映射。

```powershell
adb -s $TestDevice reverse --remove tcp:38118
```

关闭试验包后，原内测 App 和普通存档服务无需迁移或回滚。请单独保管本机试验签名与 TLS 私钥，避免写入共享目录。无需开放端口、修改云端或配置真实模型。
