# 灵搭账号服务使用固定公网 IPv4

仅用于没有其他网站占用 80 和 443 的独立入口。Python 始终监听 `127.0.0.1:38119`，存档另用 `127.0.0.1:38118`。两个端口都不需要公网规则。更换公网 IP 会同时影响证书、Nginx 和已安装的客户端，迁移前须准备新版本。

## 生成和验证交付物

在仓库根目录执行。将 `$ip` 设为核对过的固定公网 IPv4，将 `$nginx` 设为测试用 Nginx 的本地路径。以下命令不上传文件，不申请证书，不修改运行中的网站。

```powershell
python -B tools/package-account-service.py --out dist/account/server --cloud-assistant
python -BEs tools/prepare-account-ip.py --ip $ip --out dist/account/ip
python -BEs tools/test-account-ip.py --nginx $nginx
```

默认打包仍为 gzip。加上 `--cloud-assistant` 后，工具将同一份 tar 压缩为 XZ，并对实际交付的归档做独立解压和测试。账号包超过单文件限制时会另外生成每份最多 24 KiB 的 `.part001`、`.part002` 等文件，并验证拼接结果。此时仅传输同一版的全部分片和整包的 `.sha256`。发送前检查归档内容和校验值，只发送到已核对的单台实例，保留同名文件。请勿上传 APK、证书私钥、数据库或配置凭据。

若使用分片，先核对分片数，在仅含本次文件的私有空目录将 `archive` 设为校验单中以 `.tar.xz` 结尾的文件名，再依序还原。完整归档无需拼接。

```sh
set -C
cat "${archive:?}".part[0-9][0-9][0-9] > "$archive" && sha256sum -c "$archive.sha256"
```

在服务器私有目录用独立保留的 SHA-256 核实文件，再用 `tar -xJf` 解压至空目录。其余部署、备份、回退和邀请码管理步骤见[账号服务说明](../card_service/ACCOUNT.md)。云助手会保留命令和输出，不要在其中生成邀请码或粘贴真实登录凭据。

## 分阶段启用公网

以下是后续上线步骤，离线验证和内部部署均可独立完成。

1. 核对安全组关联实例、主机防火墙、默认站点和端口占用。若安全组还关联其他实例，先制定仅作用于账号主机的方案。保留原站点配置以便恢复。在开放端口前检查证书申请授权和[订户协议](https://letsencrypt.org/repository/)。公开签发会把 IP 写入[证书透明度日志](https://letsencrypt.org/docs/ct-logs/)。
2. 将 `account-http.conf` 放入 Nginx 的 http 配置范围，确保它是唯一的 80 默认站点。验证 Nginx 可以读取专用目录 `/var/www/lingda-acme/.well-known/acme-challenge/` 下的验证文件，保留账号和存档目录的原权限。通过 `nginx -t` 后再启动服务。获准后放行 TCP 80，仅供 [HTTP-01 验证](https://letsencrypt.org/docs/challenge-types/)。确认普通 HTTP 请求不能进入账号服务。
3. 按 [Certbot 官方 IP 证书说明](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)使用支持 IP 的 webroot 模式。先做 `--dry-run`，正式签发时使用同一 IPv4、`--preferred-profile shortlived`、`--cert-name lingda-account-ip` 及同一 webroot。签发成功后核对证书中的 IP 和有效期。只在服务器保存私钥。
4. 确认 `account-https.conf` 中的证书路径存在，再启用该配置。测试默认站点无 SNI 时出示正确证书，检查 `/v1/capabilities`、`/v1/register`、`/v1/session`、`/v1/stats` 和 `/v1/heartbeat` 以外的路径不会被转发。后台仅通过私有通道访问。按已批准范围放行 TCP 443。使用普通系统信任链从外网复核，禁止跳过证书验证。
5. 安装 `lingda-account-renew` 为 root 所有的可执行续签部署钩子，置于 `/etc/letsencrypt/renewal-hooks/deploy/`。检查 Certbot 定时器，再用 `certbot renew --cert-name lingda-account-ip --dry-run --run-deploy-hooks` 验证。定时器处于运行状态只说明会定期尝试，仍要监测线上证书剩余时间和重载结果。[IP 证书有效期仅 160 小时](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)。
6. 按授权设置账号服务和 Nginx 的开机启动。构建时将 `account-origin.txt` 的内容赋给 `LINGDA_ACCOUNT_ORIGIN`。正式发放前再用测试账号验证真机注册、登录、重启后会话、退出和撤销。

## 在电脑验证 APK 和真实服务地址

本项会从电脑连接经过确认的账号地址。先用签名工具复核 APK，独立核对 `$origin` 和服务器，设置 `$apk`、`$jsonJar`、`$reader` 为该文件、桌面 JSON 库和构建使用的 OkHttp 依赖目录。检查程序仅访问服务信息，保留默认 TLS 证书校验，不读取用户会话。

```powershell
$work = Join-Path $env:TEMP ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$cp = "$work;$jsonJar;$reader\*"
javac --release 8 -encoding UTF-8 -d $work -cp $cp android/src/app/modelhub/AccountClient.java tools/AccountEndpointTest.java
if ($LASTEXITCODE) { throw 'AccountClient compile failed' }
java -cp $cp app.modelhub.AccountEndpointTest $apk $origin
if ($LASTEXITCODE) { throw 'Account service check failed' }
```

## 回退

如需撤回公网入口，先撤回本次新增的入站规则，再停用账号站点并核对 Nginx 配置。保留数据库、证书和其他服务，按[部署说明](../card_service/ACCOUNT.md)处理账号服务，避免影响存档。
