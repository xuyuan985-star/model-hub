param([string]$TrialInput = "", [int]$InstalledCode = 0, [string]$TestUsbCertificate = "")
$ErrorActionPreference = "Stop"
if ($TestUsbCertificate -and -not $TrialInput) { throw "USB QA transport requires the private trial variant" }
$ROOT = Split-Path -Parent $PSScriptRoot
# 路径可用环境变量覆盖：ANDROID_TOOLCHAIN（build-tools + platform 缓存根）、JDK_BIN（javac/jar/java 所在目录）、
# PYTHON（跑 tools/fix-apk-paths.py 的解释器）、BUILD_DIR（中间产物目录）
$TC = if ($env:ANDROID_TOOLCHAIN) { $env:ANDROID_TOOLCHAIN } else { "D:\antigravity\android-toolchain" }
$JDK = if ($env:JDK_BIN) { $env:JDK_BIN } else { "D:\jdk26\bin" }
$PY = if ($env:PYTHON) { $env:PYTHON } else { "python" }

New-Item -ItemType Directory -Force -Path $TC | Out-Null

# 1. 下载并解压 Android Build-Tools 与 Platform-35 android.jar（仅首次下载，缓存在 D:\antigravity\android-toolchain）
$btZip = "$TC\build-tools.zip"
$btDir = "$TC\build-tools"
if (-not (Test-Path $btDir)) {
  Write-Host "[toolchain] Downloading Android Build-Tools..."
  curl.exe -L --fail -o $btZip "https://dl.google.com/android/repository/build-tools_r36.1_windows.zip"
  Expand-Archive -Path $btZip -DestinationPath "$TC\_bt_tmp" -Force
  $innerBt = Get-ChildItem "$TC\_bt_tmp" -Directory | Select-Object -First 1
  Move-Item $innerBt.FullName $btDir
  Remove-Item "$TC\_bt_tmp", $btZip -Recurse -Force
}

$pfZip = "$TC\platform-35.zip"
$pfDir = "$TC\platform-35"
if (-not (Test-Path "$pfDir\android.jar")) {
  New-Item -ItemType Directory -Force -Path $pfDir | Out-Null
  if (-not (Test-Path $pfZip)) {
    Write-Host "[toolchain] Downloading Android Platform 35..."
    curl.exe -L --fail -o $pfZip "https://dl.google.com/android/repository/platform-35_r01.zip"
  }
  Write-Host "[toolchain] Extracting android.jar..."
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $z = [System.IO.Compression.ZipFile]::OpenRead($pfZip)
  try {
    $jarEntry = $z.Entries | Where-Object { $_.Name -eq "android.jar" } | Select-Object -First 1
    if (-not $jarEntry) { throw "android.jar not found in platform-35.zip" }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($jarEntry, "$pfDir\android.jar", $true)
  } finally {
    $z.Dispose()
  }
  Remove-Item $pfZip -Force -ErrorAction SilentlyContinue
  if (Test-Path "$TC\_pf_tmp") { Remove-Item "$TC\_pf_tmp" -Recurse -Force -ErrorAction SilentlyContinue }
}

$AAPT2 = "$btDir\aapt2.exe"
$AAPT = "$btDir\aapt.exe"
$ZIPALIGN = "$btDir\zipalign.exe"
$D8_JAR = "$btDir\lib\d8.jar"
$APKSIGNER_JAR = "$btDir\lib\apksigner.jar"
$AJAR = "$pfDir\android.jar"

$VER = (Get-Content "$ROOT\VERSION" -Raw).Trim()
$parts = $VER.Split('.')
# The second public builds of 1.1.8 and 1.1.9 use 10112 and 10114.
$VCODE = ([int]$parts[0]) * 10000 + ([int]$parts[1]) * 100 + ([int]$parts[2])
# 10115 was used by the local 1.1.9 build.
if ($VCODE -ge 10110) { $VCODE += 6 } elseif ($VCODE -ge 10109) { $VCODE += 5 } elseif ($VCODE -ge 10108) { $VCODE += 4 } elseif ($VCODE -ge 10107) { $VCODE += 3 }
# 真机装过更高版本码时，保留该设备的版本码并隔离输出。正常分发包始终使用 VERSION 换算值。
if ($InstalledCode -lt 0) { throw "Invalid installed version code" }
$deviceBuild = $InstalledCode -gt $VCODE
if ($deviceBuild) { $VCODE = $InstalledCode }
Write-Host "[APK] Building modelhub.apk v$VER (versionCode=$VCODE)..."

$publicRelease = $env:RELEASE -eq "1"
if ($publicRelease) {
  if ($TrialInput -or $deviceBuild) { throw "Public releases cannot be trial or device-only builds" }
  if (-not $env:LINGDA_ACCOUNT_ORIGIN -or -not $env:DSH_GO_APK -or -not $env:LINGDA_REMOTE) {
    throw "Public release requires LINGDA_ACCOUNT_ORIGIN, DSH_GO_APK and LINGDA_REMOTE"
  }
  if (-not (Test-Path -LiteralPath "$ROOT\tools\debug.keystore" -PathType Leaf)) {
    throw "Missing existing signing key. Cannot sign an upgrade with a new key."
  }
}
$B = if ($env:BUILD_DIR) { $env:BUILD_DIR } else { "$ROOT\build" }
# DIST_DIR：产物落盘目录。默认仓库 dist/；验证阶段可指到 E:/apk/.tmp/build/ 之类的隔离目录，不覆盖 dist/。
$DIST = if ($env:DIST_DIR) { $env:DIST_DIR } else { "$ROOT\dist" }
# 随包预置端侧模型（t52）：SKIP_BUNDLED=1 本次不打模型；BUNDLED_MODEL_SRC 指定模型源文件；
# REQUIRE_BUNDLED=1 找不到模型源直接失败（默认只警告，保证无模型的普通构建仍能出包）
if ($deviceBuild) {
  $DIST = Join-Path $DIST "device-$VCODE"
  Write-Host "[APK] Device update only: $DIST"
}
$SKIP_BUNDLED = if ($env:SKIP_BUNDLED) { $env:SKIP_BUNDLED } else { "0" }
$BUNDLED_MODEL_SRC = if ($env:BUNDLED_MODEL_SRC) { $env:BUNDLED_MODEL_SRC } else { "" }
$REQUIRE_BUNDLED = if ($env:REQUIRE_BUNDLED) { $env:REQUIRE_BUNDLED } else { "0" }
# APK 体积告警阈值（MB）。预置 469 MB 模型后正常约 590 MB，超过 700 MB 说明多打了一份或模型变了
$APK_SIZE_WARN_MB = if ($env:APK_SIZE_WARN_MB) { [int]$env:APK_SIZE_WARN_MB } else { 700 }
$AAPT_NOCOMPRESS = @()
$BUNDLED_STAGED = $false
if (Test-Path $B) { Remove-Item $B -Recurse -Force }
New-Item -ItemType Directory -Force -Path "$B\classes", "$B\assets\web", $DIST | Out-Null

$manifest = "$ROOT\android\AndroidManifest.xml"
$resDir = "$ROOT\android\res"
if ($TrialInput) {
  if (-not $env:DIST_DIR -or -not $env:BUILD_DIR) { throw "Use isolated private build and dist folders" }
  $privateManifest = (Get-Content -LiteralPath $manifest -Raw -Encoding utf8).Replace('package="app.modelhub"','package="app.modelhub.trial"').Replace('android:name=".','android:name="app.modelhub.').Replace('app.modelhub.files','app.modelhub.trial.files')
  $manifest = "$B\AndroidManifest.xml"
  [IO.File]::WriteAllText($manifest,$privateManifest)
  Copy-Item -LiteralPath $resDir -Destination "$B\trial-res" -Recurse
  $resDir = "$B\trial-res"
  $strings = "$resDir\values\strings.xml"
  [IO.File]::WriteAllText($strings,([IO.File]::ReadAllText($strings).Replace('灵搭','灵搭·内测')))
  Copy-Item -LiteralPath $TrialInput -Destination "$B\assets\trial.bin"
  if ($TestUsbCertificate) {
    $pem = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $TestUsbCertificate).Path).Trim()
    if ($pem -notmatch '\A-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9/+=\r\n]+\s*-----END CERTIFICATE-----\z') { throw 'Only a single public certificate is accepted' }
    [IO.File]::WriteAllText("$B\assets\usb-update-test.pem", $pem + [Environment]::NewLine)
  }
}
Write-Host "[1/6] Compiling Android res..."
& $AAPT2 compile --dir $resDir -o "$B\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "[2/6] Staging web assets..."
if ($env:LINGDA_ACCOUNT_ORIGIN) {
  if ($TrialInput) { throw 'Account origin is only for the public app' }
  & $PY "$ROOT\tools\stage-account.py" "$B\assets"
  if ($LASTEXITCODE) { throw 'Account origin rejected' }
}
& $PY "$ROOT\tools\app-assets.py" --stage "$B\assets\web"
if ($LASTEXITCODE) { throw "Web staging failed" }

# ---------- 随包预置端侧模型（t52，与 tools/build-apk.sh 同口径）----------
# Java 侧只认 assets/models/<BUNDLED_ID>.gguf（见 LlmModels.assetName()）。
# 登记值（id / bytes / sha256）一律从 LlmModels.java 解析，脚本里不另抄一份。
$MODEL_JAVA = "$ROOT\android\src\app\modelhub\llm\LlmModels.java"
$BUNDLED_ID = ""
if (Test-Path $MODEL_JAVA) {
  $m = Select-String -Path $MODEL_JAVA -Pattern 'BUNDLED_ID\s*=\s*"([^"]+)"' | Select-Object -First 1
  if ($m) { $BUNDLED_ID = $m.Matches[0].Groups[1].Value }
}
if ($SKIP_BUNDLED -eq "1") {
  Write-Host "[模型] SKIP_BUNDLED=1：本次不打包端侧模型（装完仍需联网下载）"
} elseif (-not $BUNDLED_ID) {
  Write-Host "[模型] 警告：解析不到 BUNDLED_ID（$MODEL_JAVA），本次不打包端侧模型"
} else {
  if (Test-Path "$ROOT\android\assets") {
    Copy-Item -Path "$ROOT\android\assets\*" -Destination "$B\assets\" -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path "$B\assets\models" | Out-Null
  $DST = "$B\assets\models\$BUNDLED_ID.gguf"
  if (-not (Test-Path $DST)) {
    $cands = @()
    if ($BUNDLED_MODEL_SRC) { $cands += $BUNDLED_MODEL_SRC }
    $cands += "$ROOT\android\assets\models\$BUNDLED_ID.gguf"
    $cands += "$ROOT\..\.tmp\llm-native\verify\$BUNDLED_ID.gguf"
    $cands += "E:\apk\.tmp\llm-native\verify\$BUNDLED_ID.gguf"
    $SRC = ""
    foreach ($c in $cands) { if ($c -and (Test-Path $c)) { $SRC = $c; break } }
    if ($SRC) {
      Write-Host "[模型] $SRC -> assets/models/$BUNDLED_ID.gguf"
      Copy-Item -Path $SRC -Destination $DST -Force
    } elseif ($REQUIRE_BUNDLED -eq "1") {
      throw "REQUIRE_BUNDLED=1 但找不到模型源文件（可用 BUNDLED_MODEL_SRC 指定）"
    } else {
      Write-Host "[模型] 警告：找不到预置模型源文件，本次 APK 不含端侧模型（装完仍需下载）"
      Write-Host "[模型]       可用 BUNDLED_MODEL_SRC=<模型文件> 指定，或放到 android/assets/models/$BUNDLED_ID.gguf"
    }
  }
  if (Test-Path $DST) {
    # 打包前先校验散装文件：长度 / sha256 与 LlmModels 登记值不符就不出包（省掉一次 590 MB 的打包）
    & $PY "$ROOT\tools\verify-bundled-model.py" --java $MODEL_JAVA --loose $DST
    if ($LASTEXITCODE -ne 0) { throw "预置模型与 LlmModels 登记值不符，不出包" }
    # noCompress：AssetManager.openFd() 要拿得到 fd/长度。压缩了不会崩（落盘走普通流），
    # 只是拿不到长度、首次落盘更慢更占内存，所以这里只是尽量保证，不作为硬失败条件。
    $AAPT_NOCOMPRESS = @("-0", "gguf")
    $BUNDLED_STAGED = $true
    Write-Host "[模型] 已纳入打包：assets/models/$BUNDLED_ID.gguf（aapt2 -0 gguf）"
  }
}

Write-Host "[3/6] Linking base APK..."
$gameCache = "$TC\web-games"
$gameDir = "$B\web-games"
& $PY "$ROOT\tools\web-game-deps.py" prepare $gameCache $B $manifest $AAPT2
if ($LASTEXITCODE) { throw "Web game dependencies failed" }
$gameResources = @(Get-ChildItem "$gameDir\res*.zip" | ForEach-Object { '-R'; $_.FullName })
$gamePackages = [IO.File]::ReadAllText("$gameDir\packages.txt")
& $AAPT2 link -o "$B\base.apk" -I "$gameDir\android.jar" --manifest "$gameDir\AndroidManifest.xml" `
  --java "$B\generated" --extra-packages $gamePackages @gameResources -0 ja `
  --min-sdk-version 24 --target-sdk-version 33 --version-code "$VCODE" --version-name "$VER" `
  @AAPT_NOCOMPRESS -A "$B\assets" -R "$B\res.zip" --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "[4/6] Compiling Java & R8 dex..."
# 必须递归：android/src 下还有 app/modelhub/phone/**、app/modelhub/llm/** 与 com/llamatik/**，
# 只取 app/modelhub/*.java 会漏掉这些包，javac 直接失败。
$javaFiles = Get-ChildItem -Recurse "$ROOT\android\src\*.java" | Select-Object -ExpandProperty FullName
# 只用 --release 8：不要在失败后回退 --release 11 —— 那会让 API 越界检查静默失效（编译期不再按
# minSdk 24 校验），并且与 tools/build-apk.sh:51 的行为不一致。编译失败就是失败。
$readerDir = "$TC\news-reader"
$readerJars = @(& $PY "$ROOT\tools\reader-deps.py" $readerDir --shared-kotlin | ForEach-Object { Join-Path $readerDir $_ })
if ($LASTEXITCODE -or $readerJars.Count -ne 2) { throw "Reader dependencies failed" }
$jars = $readerJars + @(Get-ChildItem "$gameDir\jars\*.jar" | Select-Object -ExpandProperty FullName)
$javaFiles += @(Get-ChildItem -Recurse "$B\generated\*.java" | Select-Object -ExpandProperty FullName)
& "$JDK\javac.exe" --release 8 -Xlint:-options -encoding UTF-8 -cp "$AJAR;$($jars -join ';')" -d "$B\classes" $javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac --release 8 failed" }
# app 与 com 都要进 jar：com.llamatik.core.platform.* 是 JNI 绑定，漏了 dex 里就没有
Push-Location "$B\classes"
& "$JDK\jar.exe" cf "$B\classes.jar" .
Pop-Location

# R8 混淆（替代 D8）：--pg-conf 指向 android\proguard-rules.pro，路径由 $ROOT 拼，不写死绝对路径。
# 规则文件缺失时 R8 直接 Compilation failed（实测 status=1），不会静默出成一个没保留 JNI 符号的包。
& "$JDK\java.exe" -cp $D8_JAR com.android.tools.r8.R8 --release --min-api 24 --lib "$gameDir\android.jar" `
  --pg-conf "$ROOT\android\proguard-rules.pro" --pg-conf "$gameDir\consumer.pro" `
  --pg-map-output "$B\mapping.txt" --output $B "$B\classes.jar" @jars
if ($LASTEXITCODE -ne 0) { throw "R8 failed" }
& $PY "$ROOT\tools\check-manifest-classes.py" "$B\mapping.txt" "$gameDir\AndroidManifest.xml"
if ($LASTEXITCODE -ne 0) { throw "R8 manifest check failed" }

Write-Host "[5/6] Adding native libs, fixing slash paths (STORED for resources.arsc / .png / .so), and zipaligning..."
# 端侧模型原生库：aapt add 默认把 .so 压成 DEFLATE，下一步 fix-apk-paths.py 统一改成 STORED。
# 目录可被 SO_LIB_DIR 覆盖；目录不存在或没有 .so 时安全跳过（PowerShell 里 glob 不展开会让 aapt 报 file not found）。
$SO_DIR = if ($env:SO_LIB_DIR) { $env:SO_LIB_DIR } else { "$ROOT\android\lib\arm64-v8a" }
$soFiles = @()
if (Test-Path $SO_DIR) { $soFiles = @(Get-ChildItem "$SO_DIR\*.so" -File) }
if ($soFiles.Count -gt 0) {
  New-Item -ItemType Directory -Force -Path "$B\lib\arm64-v8a" | Out-Null
  Copy-Item "$SO_DIR\*.so" "$B\lib\arm64-v8a\" -Force
  # PowerShell 不会替 aapt 展开 glob：实测传字面 "lib/arm64-v8a/*.so" 会报
  # "Unable to add 'lib/arm64-v8a/*.so' to 'base.apk'" 并返回 1，必须传显式相对路径列表。
  Push-Location $B
  $soRel = @($soFiles | ForEach-Object { "lib/arm64-v8a/" + $_.Name })
  & $AAPT add base.apk @soRel | Out-Null
  $addRc = $LASTEXITCODE
  Pop-Location
  if ($addRc -ne 0) { throw "aapt add native libs failed" }
  Write-Host "[so] added $($soFiles.Count) arm64-v8a native libs"
} else {
  Write-Host "[so] no .so under $SO_DIR, skipped"
}

# classes.dex 已由 aapt add 进 base.apk；路径修正与 STORED 统一走 tools/fix-apk-paths.py
# （与 tools/build-apk.sh 同一条链路，规则：resources.arsc / .png / .so 一律 STORED）
# base.apk / classes.dex 都在 $B 下，aapt add 用相对路径，所以必须先切进 $B（与上面 .so 段一致）
Push-Location $B
$dexFiles = @(Get-ChildItem -File "classes*.dex" | Select-Object -ExpandProperty Name)
& $AAPT add base.apk @dexFiles | Out-Null
$dexRc = $LASTEXITCODE
Pop-Location
if ($dexRc -ne 0) { throw "aapt add classes.dex failed" }
$fixedApk = "$B\fixed.apk"
if (Test-Path $fixedApk) { Remove-Item $fixedApk -Force }
& $PY "$ROOT\tools\fix-apk-paths.py" "$B\base.apk" $fixedApk
if ($LASTEXITCODE -ne 0) { throw "fix-apk-paths.py failed" }
& $PY "$ROOT\tools\web-game-deps.py" append $gameCache $B $fixedApk
if ($LASTEXITCODE) { throw "Adding the game engine failed" }

# 只打包 Linux 运行库与文件系统，灵搭负责所有交互。
if ($env:DSH_GO_APK) {
  $combined = "$B\integrated.apk"
  $cache = if ($env:DSH_CACHE) { $env:DSH_CACHE } else { "$B\dsh" }
  & $PY "$ROOT\tools\assemble-dsh.py" --tools $btDir --build $cache --upstream $env:DSH_GO_APK --base $fixedApk --out $combined
  if ($LASTEXITCODE -ne 0) { throw "Integrated build failed" }
  $fixedApk = $combined
  # 融合包在安装时提取原生库。压缩原生库，保留直接映射资源的存储方式。
  if ($env:LINGDA_SKIP_SLIM -ne '1') {
    $slimApk = Join-Path $B 'integrated-slim.apk'
    if (Test-Path -LiteralPath $slimApk) { Remove-Item -LiteralPath $slimApk -Force }
    & $PY "$ROOT\tools\slim-apk.py" $fixedApk $slimApk --aapt $AAPT
    if ($LASTEXITCODE -ne 0) { throw "Fusion APK compression failed" }
    $fixedApk = $slimApk
  }
}

$assetCheck = if ($publicRelease) { "--check-public" } else { "--check" }
& $PY "$ROOT\tools\app-assets.py" $assetCheck $fixedApk
if ($LASTEXITCODE) { throw "Android asset policy check failed" }
# -P 16：未压缩的 .so 落到 16KB 页边界（-P 与 -p 不能同时用）
& $ZIPALIGN -f -P 16 4 $fixedApk "$B\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }
& $ZIPALIGN -c -P 16 4 "$B\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign 16KB page check failed" }
Write-Host "[align] 16KB page alignment verified"

Write-Host "[6/6] Signing APK (v1 + v2 + v3)..."
$KS = "$ROOT\tools\debug.keystore"
if (-not (Test-Path $KS)) {
  & "$JDK\keytool.exe" -genkeypair -keystore $KS -storepass modelhub -keypass modelhub -alias modelhub `
    -keyalg RSA -keysize 2048 -validity 36500 -dname "CN=ModelHub" | Out-Null
}
$OUT_APK = if ($TrialInput) { "$DIST\Lingda-$VER-private.apk" } else { "$DIST\modelhub.apk" }
& "$JDK\java.exe" -jar $APKSIGNER_JAR sign --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true `
  --ks $KS --ks-pass pass:modelhub --key-pass pass:modelhub --out $OUT_APK "$B\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

$apkInfo = Get-Item $OUT_APK
$sha = (Get-FileHash -Path $OUT_APK -Algorithm SHA256).Hash.ToLower()
Write-Host "[体积] $($apkInfo.Length) B（$([math]::Round($apkInfo.Length / 1MB, 1)) MB）"
if ($apkInfo.Length -gt ($APK_SIZE_WARN_MB * 1MB)) {
  Write-Host "[体积] 警告：超过告警阈值 $APK_SIZE_WARN_MB MB，请确认没有重复打包模型（APK_SIZE_WARN_MB 可调）"
}
# 打包后闸门：资产里的模型长度 / sha256 必须与 LlmModels 登记值一致，不一致不许出包。
# 只读 APK 条目（不重打包），所以放在签名之后对最终产物做；失败时把产物删掉，不留一个坏包在 dist/。
if ($BUNDLED_STAGED) {
  & $PY "$ROOT\tools\verify-bundled-model.py" --java $MODEL_JAVA --apk $OUT_APK
  if ($LASTEXITCODE -ne 0) {
    Remove-Item $OUT_APK, "$OUT_APK.idsig" -Force -ErrorAction SilentlyContinue
    throw "最终 APK 里的预置模型与登记值不符，已删除产物，不出包"
  }
} else {
  Write-Host "[模型] 本次未打包端侧模型，跳过资产校验"
}
Write-Host "[DONE] Built $OUT_APK ($($apkInfo.Length) bytes, sha256=$sha)"
