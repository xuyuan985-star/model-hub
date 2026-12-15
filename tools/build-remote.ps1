# Build the DSH Remote client for the bundled arm64 Linux runtime.
[CmdletBinding()]
param(
  [string]$DshRoot = (Join-Path $PSScriptRoot '../../dsh-go'),
  [string]$Dart = 'dart',
  [Parameter(Mandatory=$true)][string]$BuildDir
)
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path (Join-Path $PSScriptRoot '../remote')).Path
$upstream = (Resolve-Path $DshRoot).Path
$dartExe = (Get-Command $Dart -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$rev = git -C $upstream rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $rev -ne '5f8d072ea3cc605270a377f5a484d5458d995bd1') {
  throw 'Please check out DSH Go revision 5f8d072ea3cc605270a377f5a484d5458d995bd1'
}
if (Test-Path -LiteralPath $BuildDir) { throw 'Use a new build directory outside the source tree' }
$work = (New-Item -ItemType Directory -Path $BuildDir).FullName
$client = Join-Path $work 'model-hub/remote'
New-Item -ItemType Directory -Path $client -Force | Out-Null
foreach ($package in 'dsh_remote','dsh_client') {
  $path = "packages/$package"
  $dest = Join-Path $work "dsh-go/$path"
  New-Item -ItemType Directory -Path $dest -Force | Out-Null
  git -C $upstream archive --format=tar --output="$work/$package.tar" "HEAD:$path" lib pubspec.yaml
  if ($LASTEXITCODE) { throw "git archive failed for $package" }
  tar -xf "$work/$package.tar" -C $dest
  if ($LASTEXITCODE) { throw "tar failed for $package" }
}
Copy-Item -LiteralPath "$source/bin","$source/pubspec.yaml","$source/pubspec.lock" -Destination $client -Recurse
Push-Location $client
try {
  & $dartExe pub get --enforce-lockfile
  if ($LASTEXITCODE) { throw 'Failed to install the locked Dart dependencies' }
  & $dartExe analyze bin/lingda_remote.dart
  if ($LASTEXITCODE) { throw 'Dart analyzer failed' }
  & $dartExe build cli --target-os=linux --target-arch=arm64 -t bin/lingda_remote.dart -o "$work/out"
  if ($LASTEXITCODE) { throw 'Remote build failed' }
  $env:LINGDA_REMOTE = "$work/out/bundle/bin/lingda_remote"
  Get-FileHash -LiteralPath $env:LINGDA_REMOTE -Algorithm SHA256
} finally { Pop-Location }
