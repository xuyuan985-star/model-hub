$ErrorActionPreference = "Stop"
$ROOT = Split-Path -Parent $PSScriptRoot
$TC = "D:\antigravity\android-toolchain"
$JDK = "D:\jdk26\bin"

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
$VCODE = ([int]$parts[0]) * 10000 + ([int]$parts[1]) * 100 + ([int]$parts[2])
Write-Host "[APK] Building modelhub.apk v$VER (versionCode=$VCODE)..."

$B = "$ROOT\build"
$DIST = "$ROOT\dist"
if (Test-Path $B) { Remove-Item $B -Recurse -Force }
New-Item -ItemType Directory -Force -Path "$B\classes", "$B\assets\web", $DIST | Out-Null

Write-Host "[1/6] Compiling Android res..."
& $AAPT2 compile --dir "$ROOT\android\res" -o "$B\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "[2/6] Staging web assets..."
foreach ($item in @("index.html", "css", "js", "seed", "assets", "vendor")) {
  Copy-Item -Path "$ROOT\web\$item" -Destination "$B\assets\web\$item" -Recurse -Force
}

Write-Host "[3/6] Linking base APK..."
& $AAPT2 link -o "$B\base.apk" -I $AJAR --manifest "$ROOT\android\AndroidManifest.xml" `
  --min-sdk-version 24 --target-sdk-version 31 --version-code "$VCODE" --version-name "$VER" `
  -A "$B\assets" -R "$B\res.zip" --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "[4/6] Compiling Java & D8 dex..."
$javaFiles = Get-ChildItem "$ROOT\android\src\app\modelhub\*.java" | Select-Object -ExpandProperty FullName
& "$JDK\javac.exe" --release 8 -Xlint:-options -encoding UTF-8 -cp $AJAR -d "$B\classes" $javaFiles
if ($LASTEXITCODE -ne 0) {
  Write-Host "Retrying javac with --release 11..."
  & "$JDK\javac.exe" --release 11 -Xlint:-options -encoding UTF-8 -cp $AJAR -d "$B\classes" $javaFiles
  if ($LASTEXITCODE -ne 0) { throw "javac failed" }
}
Push-Location "$B\classes"
& "$JDK\jar.exe" cf "$B\classes.jar" app
Pop-Location

& "$JDK\java.exe" -cp $D8_JAR com.android.tools.r8.D8 --release --min-api 24 --lib $AJAR --output $B "$B\classes.jar"
if ($LASTEXITCODE -ne 0) { throw "D8 failed" }

Write-Host "[5/6] Fixing APK slash paths, adding classes.dex, and zipaligning..."
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$fixedApk = "$B\fixed.apk"
if (Test-Path $fixedApk) { Remove-Item $fixedApk -Force }
$zi = [System.IO.Compression.ZipFile]::OpenRead("$B\base.apk")
$fsOut = [System.IO.File]::Create($fixedApk)
$zo = New-Object System.IO.Compression.ZipArchive($fsOut, [System.IO.Compression.ZipArchiveMode]::Create, $false)

try {
  foreach ($entry in $zi.Entries) {
    $normName = $entry.FullName.Replace('\', '/')
    $stored = ($normName -eq "resources.arsc") -or $normName.EndsWith(".png") -or $normName.EndsWith(".webp") -or $normName.EndsWith(".jpg") -or $normName.EndsWith(".woff2")
    $level = if ($stored) { [System.IO.Compression.CompressionLevel]::NoCompression } else { [System.IO.Compression.CompressionLevel]::Optimal }
    $outEntry = $zo.CreateEntry($normName, $level)
    $inStream = $entry.Open()
    $outStream = $outEntry.Open()
    $inStream.CopyTo($outStream)
    $outStream.Close()
    $inStream.Close()
  }
  # 写入 classes.dex
  $dexEntry = $zo.CreateEntry("classes.dex", [System.IO.Compression.CompressionLevel]::Optimal)
  $dexIn = [System.IO.File]::OpenRead("$B\classes.dex")
  $dexOut = $dexEntry.Open()
  $dexIn.CopyTo($dexOut)
  $dexOut.Close()
  $dexIn.Close()
} finally {
  $zo.Dispose()
  $fsOut.Dispose()
  $zi.Dispose()
}

& $ZIPALIGN -f -p 4 $fixedApk "$B\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "[6/6] Signing APK..."
$KS = "$ROOT\tools\debug.keystore"
if (-not (Test-Path $KS)) {
  & "$JDK\keytool.exe" -genkeypair -keystore $KS -storepass modelhub -keypass modelhub -alias modelhub `
    -keyalg RSA -keysize 2048 -validity 36500 -dname "CN=ModelHub" | Out-Null
}
$OUT_APK = "$DIST\modelhub.apk"
& "$JDK\java.exe" -jar $APKSIGNER_JAR sign --ks $KS --ks-pass pass:modelhub --key-pass pass:modelhub --out $OUT_APK "$B\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

$apkInfo = Get-Item $OUT_APK
$sha = (Get-FileHash -Path $OUT_APK -Algorithm SHA256).Hash.ToLower()
Write-Host "[DONE] Built $OUT_APK ($($apkInfo.Length) bytes, sha256=$sha)"
