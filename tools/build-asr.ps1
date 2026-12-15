param([Parameter(Mandatory)][string]$VoiceDir,[Parameter(Mandatory)][string]$LibDir,[Parameter(Mandatory)][string]$Zig)
$ErrorActionPreference='Stop'
$inc=Join-Path $VoiceDir 'jni'
New-Item -ItemType Directory -Force -Path $inc|Out-Null
Copy-Item -LiteralPath "$env:JAVA_HOME/include/jni.h" -Destination "$inc/jni.h"
# The portable jni.h uses no stdio types. Use Android LP64 ABI, not the Windows JDK jni_md.h.
Set-Content -LiteralPath "$inc/stdio.h" -Value "" -Encoding ascii
@"
#define JNIEXPORT __attribute__((visibility("default")))
#define JNIIMPORT
#define JNICALL
typedef int jint;
typedef long long jlong;
typedef signed char jbyte;
"@ | Set-Content "$inc/jni_md.h" -Encoding ascii
if ((Get-FileHash "$VoiceDir/c-api.h").Hash -ne "587E1039CC4EE242169494F3C0BA5BAECC22482341168D88D57DB965E1E77FA9"){throw "Expected sherpa-onnx v1.13.4 C API"}
& $Zig cc -target aarch64-linux-android -ffreestanding -nostdlib -fPIC -fno-stack-protector -O2 -shared "-I$inc" "-I$VoiceDir" "$PSScriptRoot/../android/voice/lingda_asr.c" "-L$LibDir" -lsherpa-onnx-c-api "-Wl,-z,max-page-size=16384" "-Wl,-soname,liblingda_asr.so" -o "$VoiceDir/liblingda_asr.so"
if($LASTEXITCODE){throw "Failed to build Android ASR library"}
