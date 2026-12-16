# 灵搭 APK 增量更新

适用于单一 APK。第一次需要安装带更新器的版本。后续保留**实际分发过的签名原包**，同一个版本号重新构建也会产生不同的 SHA-256。安装前会比对包名、版本名、版本码和签名。目标版本码必须比设备上已安装的更高。

## 生成内测补丁

使用 JDK 17 或更高版本、Android SDK Build Tools、Python 3。以下 PowerShell 命令只操作本地文件，假设已准备好两份原签名内测包。

```powershell
$env:ANDROID_BUILD_TOOLS = 'C:\Android\Sdk\build-tools\35.0.0'
$base = 'D:\private\previous.apk'
$next = 'D:\private\next.apk'
$out = 'dist\private-delta'
python tools/apk_delta.py --channel app.modelhub.trial --base $base --target $next --out $out
python tools/verify-apk-delta.py --base $base --target $next --manifest "$out\trial-update.json"
```

- 多个基线可重复传入 `--base`，上限为 12 个。客户端先读取本机 APK 的摘要，再选取唯一匹配的补丁。没有匹配项时不下载。
- `verify-apk-delta.py` 使用 Android 同一份 Java 还原代码，在 12 MiB Java 堆下测试。另用 Android 工具复核签名和目标 SHA-256，并测试取消、错包、校验失败和越界数据。需要预留一份完整包的临时磁盘空间。
- 只比较同版本码的旧包时加 `--benchmark`，输出 `benchmark.json` 仅供离线测试。客户端和内测服务都拒绝此清单。
- 内测清单和补丁只在受控范围内分发。补丁可能包含私有资源。公测目录、仓库、公共 Release 和日志中都不要放内测产物。

### 从内测版验证

进入「我的 → 设置 → 版本更新」。内测版不会请求公测更新源。可以手动粘贴开发者提供的私有 HTTPS 链接，文件名必须为 `trial-update.json`。清单需直连可读，同目录补丁也必须独立可读，清单 URL 的查询参数不会转发到补丁。应用只保留下载摘要和版本信息，重启后如需续传可重新检查清单。

也可以通过已授权的 USB 调试连接本机临时服务。先在一个终端运行下列命令，省略 `--interrupt-once` 可关闭首轮传输的断线模拟。

```powershell
python tools/serve-trial-delta.py --dir dist\private-delta --interrupt-once
```

在另一个终端用实际序列号设置临时反向转发。

```powershell
adb devices -l
adb -s SERIAL reverse --no-rebind tcp:38117 tcp:38117
```

服务只监听电脑本机回环地址。仅允许读取已核验的清单和按 SHA-256 选择的补丁，没有任意文件或 APK 下载入口。点「检查 USB 增量 → 下载增量包」。断线时点「继续增量更新」，服务日志的第二次 offset 应等于首次成功写入的字节数。点「去安装」后由系统再次确认。首次如需允许这个应用安装更新，请由机主在系统设置中决定。取消安装会保留已核验的文件。

验收后关闭本次开启的服务，并只移除本次成功建立的反向转发。

```powershell
adb -s SERIAL reverse --remove tcp:38117
```

## 准备公测资产

公测包使用 `app.modelhub`。只准备本地资产时运行下面的命令，脚本将读取签名 APK 的真实版本，版本参数需与其一致。

```powershell
$env:APK_DELTA_BASE = 'D:\public\previous\modelhub.apk'
$version = (Get-Content VERSION -Raw).Trim()
python tools/sync-latest.py dist/modelhub.apk $version .
python tools/verify-apk-delta.py --base $env:APK_DELTA_BASE --target dist/modelhub.apk --manifest dist/delta/latest.json
```

此命令会更新工作区 `latest.json`，并在 `dist/delta` 暂存同一份清单和补丁。多个基线按系统路径分隔符连接，Windows 用分号。只想试算时用 `apk_delta.py --channel app.modelhub` 指定单独输出目录，不要写入仓库根目录。

发布时，目标 tag 的 Release 资产应包含 `modelhub.apk` 和清单列出的全部 `.ldp`。现有发布脚本会核对清单、版本、APK 和每个补丁的大小及摘要，按清单上传。检查前不要替换已分发版本的历史原包。无增量的历史 GitHub API 回退只提供整包选项。

## 格式及故障处理

`ld-apk-v1` 复用 APK 中相同的原始压缩区段。生成器按条目名、压缩方式、CRC 和长度筛选，再逐字节核对。ZIP 文件头、签名块、对齐填充、变动数据和中央目录按目标原样保存。还原时不解包、不重压缩也无需手机持有签名私钥。

二进制头为 8 字节 `LDAPK01\n`、两个大端 64 位长度、基线和目标的两组 32 字节 SHA-256。后面是 gzip 指令流。COPY 为 1、64 位偏移和 32 位长度，ADD 为 2、32 位长度和原始数据，0 结束。还原器限制大小、指令数量、读取范围和最终输出长度，按 64 KiB 分块读写。

增量升级需要同时容纳完整目标包和补丁。旧安装包只读。应用在前台发现版本、渠道、签名和基线摘要匹配的增量时，可通过 Wi-Fi 或移动网络自动下载。没有可用增量或验证失败时，下载完整安装包需要手动确认。

验证完成后可选择「现在更新」或「退出后更新」。暂时切屏和锁屏都不代表退出。安装使用 Android 系统安装器，遇到系统要求确认时会保留已校验的安装包。只有检测到新版本确实安装后才视为成功。

## 后台下载和进度恢复

应用可见时启动一个[数据同步前台服务](https://developer.android.com/develop/background-work/services/fgs/service-types)。切到桌面、关闭弹窗、重建 WebView 不会取消任务。通知可暂停或返回版本更新。系统[关闭通知权限](https://developer.android.com/develop/ui/views/notifications/notification-permission)时，仍能从「我的 → 设置 → 版本更新」查看或暂停。应用不会自动申请安装权限、要求忽略电池优化或保持屏幕常亮。

下载中间文件保存在应用私有的 noBackupFilesDir。下载记录绑定本机版本、目标版本、大小和 SHA-256，增量另记录基线和补丁 SHA-256。确认无误后才会向文件追加数据。断点按临时文件实际长度计算，下载进度独立于基线检查、还原和验证。收到强 ETag 时，重连发送 If-Range 并要求同一标识。续传必须返回 206 且区间起点、终点、总长度和响应长度一致。忽略 Range、区间无效或文件标识改变均停止，保留可检查的原始进度。只有重新校验完整目标、包名、版本和签名后才能调起系统安装。

「暂停」和进程意外终止会保留临时文件。「取消下载」二次确认后清理本次任务的下载和还原文件。损坏的补丁会丢弃。校验失败不会启动安装或自动切到整包。[系统限制或超时](https://developer.android.com/develop/background-work/services/fgs/timeout)可能终止服务。强行停止后不会自行唤醒，重新打开更新页查看进度，再手动继续。内测邀请地址仅存在当前进程，退出后需要重新填写原链接。USB 来源点击继续时重新检查清单。

## 仅在本机验证 HTTPS 续传

普通内测 APK 的 USB 入口只支持补丁。若要验证与公测共用的 HTTP Range 逻辑，先在仓库以外的空临时目录运行 tools/update-usb-lab.py 的 --init。只将生成的 local-public.pem 作为构建基线内测包的 -TestUsbCertificate 参数。目标包不带该参数。私钥只留在临时目录。基线和目标分别使用全新的 BUILD_DIR、DIST_DIR 并复用原签名和内测配置。

1. 生成内测差分清单后，使用 python tools/update-usb-lab.py --private-dir 临时目录 --dir 补丁目录 --test-apk 目标内测包 --stop-file 停止标记。完整包需与清单中的长度和摘要均匹配。
2. 仅给获准的设备反向映射 tcp:38117 和 tcp:38119。服务只监听本机回环，客户端测试地址固定为 127.0.0.1，保留 TLS 主机名校验，拒绝重定向。公测包和普通内测包不能通过此测试源下载整包。
3. 在临时目录的 control.json 设置 rateKiB 限速，stopAt 指定绝对中断字节。fault 可选 ignore、reject、etag、range 或 corrupt。清空控制对象恢复正常。通过「检查 USB 增量」打开应用内更新弹窗，主动点「测试完整包」并二次确认才能下载完整包。
4. 结束时创建停止标记，并针对该设备分别移除两条映射。临时密钥、私有 APK、补丁和邀请地址都不进入公开发布资产。
