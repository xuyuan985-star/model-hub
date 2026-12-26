#!/usr/bin/env bash
# 构建安卓安装包：bash tools/build-apk.sh  ->  dist/模型行情.apk
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
BT="$HOME/tools/android-build-tools/android-15"
JDK="/c/Program Files/Microsoft/jdk-21.0.8.9-hotspot/bin"
AJAR="$ROOT/toolchain/android-35/android.jar"
B="${BUILD_DIR:-$ROOT/build}"
PY="${PYTHON:-python}"
# DEBUG=1 -> 打成可调试包（manifest 加 debuggable，开启 WebView CDP），输出 dist/modelhub-debug.apk
DEBUG="${DEBUG:-0}"
# DIST_DIR：产物落盘目录。默认仓库 dist/；验证阶段可指到 E:/apk/.tmp/build/ 之类的隔离目录，不覆盖 dist/。
DIST_DIR="${DIST_DIR:-$ROOT/dist}"
# 随包预置端侧模型（t52）：SKIP_BUNDLED=1 本次不打模型；BUNDLED_MODEL_SRC 指定模型源文件；
# REQUIRE_BUNDLED=1 找不到模型源直接失败（默认只警告，保证无模型的普通构建仍能出包）
SKIP_BUNDLED="${SKIP_BUNDLED:-0}"
BUNDLED_MODEL_SRC="${BUNDLED_MODEL_SRC:-}"
REQUIRE_BUNDLED="${REQUIRE_BUNDLED:-0}"
# APK 体积告警阈值（MB）。预置 469 MB 模型后正常约 590 MB，超过 700 MB 说明多打了一份或模型变了
APK_SIZE_WARN_MB="${APK_SIZE_WARN_MB:-700}"
AAPT_NOCOMPRESS=""
BUNDLED_STAGED=0
if [ "${RELEASE:-0}" = "1" ]; then
  [ "$DEBUG" != "1" ] && [ -f "$ROOT/tools/debug.keystore" ] || { echo "Release requires an existing signing key and DEBUG=0" >&2; exit 1; }
  : "${LINGDA_ACCOUNT_ORIGIN:?missing account service}" "${DSH_GO_APK:?missing DSH APK}" "${LINGDA_REMOTE:?missing Remote}"
fi
if [ "$DEBUG" = "1" ]; then
  APK_NAME="modelhub-debug.apk"
  AAPT_FLAGS="--debug-mode"
  echo "[debug] 构建可调试包：$APK_NAME"
else
  APK_NAME="modelhub.apk"
  AAPT_FLAGS=""
fi
# 版本号从仓库根的 VERSION 文件读：1.1.0 -> versionName=1.1.0, versionCode=10100
if [ -z "${VERSION:-}" ] && [ -f VERSION ]; then VERSION="$(tr -d ' \r\n' < VERSION)"; fi
VER="${VERSION:-1.0.0}"
IFS=. read -r V1 V2 V3 <<< "$VER"
VCODE=$(( ${V1:-1} * 10000 + ${V2:-0} * 100 + ${V3:-0} ))
# 同 Windows 构建。1.1.8 和 1.1.9 的第二次公开构建分别使用 10112 和 10114。
# 10115 was used by the local 1.1.9 build.
if (( VCODE >= 10110 )); then VCODE=$((VCODE + 6))
elif (( VCODE >= 10109 )); then VCODE=$((VCODE + 5))
elif (( VCODE >= 10108 )); then VCODE=$((VCODE + 4))
elif (( VCODE >= 10107 )); then VCODE=$((VCODE + 3)); fi
echo "[版本] $VER (code $VCODE)"
# 版本一致性提示：未发版时 latest.json 落后是正常的，只做提醒，不阻止构建
if [ -f latest.json ]; then
  LATEST_VER="$("$PY" -c "import json;print(json.load(open('latest.json',encoding='utf-8'))['version'])" 2>/dev/null || true)"
  if [ -n "$LATEST_VER" ] && [ "$LATEST_VER" != "$VER" ]; then
    echo "[提醒] VERSION=$VER，latest.json 仍是 $LATEST_VER（未发版则忽略；发版请用 RELEASE=1）"
  fi
fi

rm -rf "$B"; mkdir -p "$B/classes" "$B/assets" "$DIST_DIR"

echo "[1/6] 编译资源"
"$BT/aapt2.exe" compile --dir android/res -o "$B/res.zip"

echo "[2/6] 复制网页文件"
mkdir -p "$B/assets/web"
if [[ -n "${LINGDA_ACCOUNT_ORIGIN:-}" ]]; then
  "$PY" tools/stage-account.py "$B/assets"
fi
"$PY" tools/app-assets.py --stage "$(cygpath -w "$B/assets/web")"

# ---------- 随包预置端侧模型（t52）----------
# Java 侧只认 assets/models/<BUNDLED_ID>.gguf（见 LlmModels.assetName()）。
# 登记值（id / bytes / sha256）一律从 LlmModels.java 解析，脚本里不另抄一份。
MODEL_JAVA="$ROOT/android/src/app/modelhub/llm/LlmModels.java"
BUNDLED_ID=""
if [ -f "$MODEL_JAVA" ]; then
  # grep 无命中时退出码是 1，set -o pipefail 下会让整条命令替换失败、set -e 直接终止脚本
  # （BUNDLED_ID 置空 / 预置取消后就是这种情况）。这里显式兜住：解析不到就是空串，
  # 交给下面「本次不打包端侧模型」的警告分支，不当作构建失败。
  BUNDLED_ID="$(grep -oE 'BUNDLED_ID[[:space:]]*=[[:space:]]*"[^"]+"' "$MODEL_JAVA" | head -1 | sed -E 's/.*"([^"]+)".*/\1/' || true)"
fi
if [ "$SKIP_BUNDLED" = "1" ]; then
  echo "[模型] SKIP_BUNDLED=1：本次不打包端侧模型（装完仍需联网下载）"
elif [ -z "$BUNDLED_ID" ]; then
  echo "[模型] 警告：解析不到 BUNDLED_ID（$MODEL_JAVA），本次不打包端侧模型"
else
  [ -d android/assets ] && cp -r android/assets/. "$B/assets/"
  mkdir -p "$B/assets/models"
  DST="$B/assets/models/$BUNDLED_ID.gguf"
  if [ ! -f "$DST" ]; then
    SRC=""
    for c in "$BUNDLED_MODEL_SRC" \
             "$ROOT/android/assets/models/$BUNDLED_ID.gguf" \
             "$ROOT/../.tmp/llm-native/verify/$BUNDLED_ID.gguf" \
             "E:/apk/.tmp/llm-native/verify/$BUNDLED_ID.gguf"; do
      if [ -n "$c" ] && [ -f "$c" ]; then SRC="$c"; break; fi
    done
    if [ -n "$SRC" ]; then
      echo "[模型] $SRC -> assets/models/$BUNDLED_ID.gguf"
      cp "$SRC" "$DST"
    elif [ "$REQUIRE_BUNDLED" = "1" ]; then
      echo "[错误] REQUIRE_BUNDLED=1 但找不到模型源文件（可用 BUNDLED_MODEL_SRC 指定）"; exit 1
    else
      echo "[模型] 警告：找不到预置模型源文件，本次 APK 不含端侧模型（装完仍需下载）"
      echo "[模型]       可用 BUNDLED_MODEL_SRC=<模型文件> 指定，或放到 android/assets/models/$BUNDLED_ID.gguf"
    fi
  fi
  if [ -f "$DST" ]; then
    # 打包前先校验散装文件：长度 / sha256 与 LlmModels 登记值不符就不出包（省掉一次 590 MB 的打包）
    # 注意：$PY 是 Windows 原生 Python，不认 /e/... 这种 MSYS 路径，必须 cygpath -w 转一次。
    if ! "$PY" tools/verify-bundled-model.py --java "$(cygpath -w "$MODEL_JAVA")" --loose "$(cygpath -w "$DST")"; then
      echo "[错误] 预置模型与 LlmModels 登记值不符，不出包"; exit 1
    fi
    # noCompress：AssetManager.openFd() 要拿得到 fd/长度。压缩了不会崩（落盘走普通流），
    # 只是拿不到长度、首次落盘更慢更占内存，所以这里只是尽量保证，不作为硬失败条件。
    AAPT_NOCOMPRESS="-0 gguf"
    BUNDLED_STAGED=1
    echo "[模型] 已纳入打包：assets/models/$BUNDLED_ID.gguf（aapt2 $AAPT_NOCOMPRESS）"
  fi
fi

echo "[3/6] 打包清单和资源"
GAME_CACHE="$ROOT/toolchain/web-games"
GAME_DIR="$B/web-games"
"$PY" tools/web-game-deps.py prepare "$(cygpath -w "$GAME_CACHE")" "$(cygpath -w "$B")" \
  android/AndroidManifest.xml "$(cygpath -w "$BT/aapt2.exe")"
GAME_RES=()
for r in "$GAME_DIR"/res*.zip; do GAME_RES+=(-R "$r"); done
"$BT/aapt2.exe" link -o "$B/base.apk" -I "$GAME_DIR/android.jar" --manifest "$GAME_DIR/AndroidManifest.xml" \
  --java "$B/generated" --extra-packages "$(cat "$GAME_DIR/packages.txt")" "${GAME_RES[@]}" -0 ja \
  --min-sdk-version 24 --target-sdk-version 33 --version-code "$VCODE" --version-name "$VER" \
  $AAPT_FLAGS $AAPT_NOCOMPRESS -A "$B/assets" -R "$B/res.zip" --auto-add-overlay

echo "[4/6] 编译 Java"
find android/src -name '*.java' > "$B/sources.txt"
while IFS= read -r file; do
  printf '"%s"\n' "$(cygpath -m "$file")" >> "$B/sources.txt"
done < <(find "$B/generated" -name '*.java')
READER="$ROOT/toolchain/news-reader"
"$PY" tools/reader-deps.py "$(cygpath -w "$READER")" --shared-kotlin > "$B/reader-jars.txt"
READER_JARS=()
READER_CP="$(cygpath -w "$AJAR")"
while IFS= read -r jar; do
  p="$(cygpath -w "$READER/${jar%$'\r'}")"
  READER_JARS+=("$p")
  READER_CP="$READER_CP;$p"
done < "$B/reader-jars.txt"
for jar in "$GAME_DIR"/jars/*.jar; do
  p="$(cygpath -w "$jar")"
  READER_JARS+=("$p")
  READER_CP="$READER_CP;$p"
done
"$JDK/javac.exe" --release 8 -Xlint:-options -encoding UTF-8 -cp "$READER_CP" -d "$B/classes" @"$B/sources.txt"
(cd "$B/classes" && "$JDK/jar.exe" cf ../classes.jar .)
# R8 混淆（替代 D8）：--pg-conf 指向 android/proguard-rules.pro，路径由 $ROOT 拼，不写死绝对路径。
# 规则文件缺失时 R8 直接 Compilation failed（实测 status=1），不会静默出成一个没保留 JNI 符号的包。
"$JDK/java.exe" -cp "$BT/lib/d8.jar" com.android.tools.r8.R8 --release --min-api 24 --lib "$GAME_DIR/android.jar" \
  --pg-conf "$GAME_DIR/consumer.pro" \
  --pg-conf "$ROOT/android/proguard-rules.pro" --pg-map-output "$B/mapping.txt" --output "$B" "$B/classes.jar" "${READER_JARS[@]}"
"$PY" tools/check-manifest-classes.py "$(cygpath -w "$B/mapping.txt")" "$(cygpath -w "$GAME_DIR/AndroidManifest.xml")"
(cd "$B" && "$BT/aapt.exe" add base.apk classes*.dex >/dev/null)

echo "[5/6] 修正路径、对齐并签名"
# 端侧模型原生库：aapt add 默认把 .so 压成 DEFLATE，下一步 fix-apk-paths.py 会统一改成 STORED
SO_DIR="${SO_LIB_DIR:-$ROOT/android/lib/arm64-v8a}"
SO_COUNT=0
if [ -d "$SO_DIR" ]; then
  SO_COUNT="$(find "$SO_DIR" -maxdepth 1 -name '*.so' | wc -l | tr -d ' ')"
fi
if [ "$SO_COUNT" -gt 0 ]; then
  mkdir -p "$B/lib/arm64-v8a"
  cp "$SO_DIR"/*.so "$B/lib/arm64-v8a/"
  (cd "$B" && "$BT/aapt.exe" add base.apk lib/arm64-v8a/*.so >/dev/null)
  echo "[so] 已加入 $SO_COUNT 个 arm64-v8a 原生库（STORED 由 fix-apk-paths.py 统一处理）"
else
  echo "[so] $SO_DIR 下没有 .so，跳过（无原生库的包）"
fi
"$PY" tools/fix-apk-paths.py "$(cygpath -w "$B/base.apk")" "$(cygpath -w "$B/fixed.apk")"
"$PY" tools/web-game-deps.py append "$(cygpath -w "$GAME_CACHE")" "$(cygpath -w "$B")" "$(cygpath -w "$B/fixed.apk")"
if [[ -n "${DSH_GO_APK:-}" ]]; then
  cache="${DSH_CACHE:-$B/dsh}"
  "$PY" tools/assemble-dsh.py --tools "$(cygpath -w "$BT")" --build "$(cygpath -w "$cache")" \
    --upstream "$(cygpath -w "$DSH_GO_APK")" --base "$(cygpath -w "$B/fixed.apk")" --out "$(cygpath -w "$B/integrated.apk")"
  "$PY" tools/slim-apk.py "$(cygpath -w "$B/integrated.apk")" "$(cygpath -w "$B/integrated-slim.apk")" --aapt "$(cygpath -w "$BT/aapt.exe")"
  mv -f "$B/integrated-slim.apk" "$B/fixed.apk"
fi
asset_check=--check
if [ "${RELEASE:-0}" = "1" ]; then asset_check=--check-public; fi
"$PY" tools/app-assets.py "$asset_check" "$(cygpath -w "$B/fixed.apk")"
# -P 16：未压缩的 .so 落到 16KB 页边界（-P 与 -p 不能同时用）
"$BT/zipalign.exe" -f -P 16 4 "$B/fixed.apk" "$B/aligned.apk"
"$BT/zipalign.exe" -c -P 16 4 "$B/aligned.apk" && echo "[对齐] 16KB 页对齐校验通过"
KS="$ROOT/tools/debug.keystore"
if [ ! -f "$KS" ]; then
  "$JDK/keytool.exe" -genkeypair -keystore "$(cygpath -w "$KS")" -storepass modelhub -keypass modelhub -alias modelhub \
    -keyalg RSA -keysize 2048 -validity 36500 -dname "CN=ModelHub" >/dev/null 2>&1
fi
"$JDK/java.exe" -jar "$BT/lib/apksigner.jar" sign --ks "$KS" --ks-pass pass:modelhub --key-pass pass:modelhub --out "$DIST_DIR/$APK_NAME" "$B/aligned.apk"

echo "[6/6] 完成"
ls -la "$DIST_DIR/$APK_NAME"
APK_BYTES="$(stat -c %s "$DIST_DIR/$APK_NAME")"
echo "[体积] $APK_BYTES B（$(( APK_BYTES / 1048576 )) MB）"
if [ "$APK_BYTES" -gt $(( APK_SIZE_WARN_MB * 1048576 )) ]; then
  echo "[体积] 警告：超过告警阈值 ${APK_SIZE_WARN_MB} MB，请确认没有重复打包模型（APK_SIZE_WARN_MB 可调）"
fi
# 打包后闸门：资产里的模型长度 / sha256 必须与 LlmModels 登记值一致，不一致不许出包。
# 只读 APK 条目（不重打包），所以放在签名之后对最终产物做；失败时把产物删掉，不留一个坏包在 dist/。
if [ "$BUNDLED_STAGED" = "1" ]; then
  if ! "$PY" tools/verify-bundled-model.py --java "$(cygpath -w "$MODEL_JAVA")" --apk "$(cygpath -w "$DIST_DIR/$APK_NAME")"; then
    echo "[错误] 最终 APK 里的预置模型与登记值不符，已删除产物，不出包"
    rm -f "$DIST_DIR/$APK_NAME" "$DIST_DIR/$APK_NAME.idsig"
    exit 1
  fi
else
  echo "[模型] 本次未打包端侧模型，跳过资产校验"
fi
# 发版：RELEASE=1 时同步写 latest.json（版本、大小、sha256 都来自刚构建的正式包）
if [ "${RELEASE:-0}" = "1" ]; then
  if [ "$APK_NAME" != "modelhub.apk" ]; then echo "[错误] RELEASE=1 只能用于正式包（不要同时设 DEBUG=1）"; exit 1; fi
  ANDROID_BUILD_TOOLS="${ANDROID_BUILD_TOOLS:-$BT}" "$PY" tools/sync-latest.py "$DIST_DIR/$APK_NAME" "$VER" "$ROOT"
fi
