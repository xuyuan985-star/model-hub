"""Android asset policy shared by the Windows and shell builds and release checks."""
import argparse
from pathlib import Path
import re
import runpy
import shutil
import zipfile

WEB = Path(__file__).resolve().parents[1] / "web"


def excluded(name):
    if name in {"assets/web/assets/bg/README.md", "assets/web/assets/bg/.gitkeep",
                "assets/web/assets/fx/manifest.json"}:
        return True
    # Neon Tide is a self-contained offline build. Never stage its source or studio assets.
    if name.startswith("assets/web/assets/neon-tide/"):
        return name != "assets/web/assets/neon-tide/index.html"
    # Duel still uses the individual portrait JPEGs. The full-body atlases belong to Fish.
    if name.startswith("assets/web/assets/fish/"):
        return not re.fullmatch(r"assets/web/assets/fish/roles/[a-z0-9_]+\.jpg", name)
    if name.startswith(("assets/web/assets/tide/", "assets/speech/", "assets/web/js/fish", "assets/web/css/fish")):
        return True
    if name in {
        "assets/web/assets/covers/hall/fish.webp", "assets/web/vendor/three.min.js",
        "assets/web/vendor/three.LICENSE.txt", "assets/web/vendor/anime4k-x2-s.js",
        "assets/web/assets/licenses/onnxruntime.txt", "assets/web/assets/licenses/sherpa-onnx.txt",
        "assets/runtime/packs.json", "assets/runtime/delivery.json",
    }:
        return True
    return name.startswith("lib/") and name.rsplit("/", 1)[-1] in {
        "liblingda_asr.so", "libonnxruntime.so", "libsherpa-onnx-c-api.so"
    }


def web_files(root=WEB):
    for part in ("index.html", "js", "css", "seed", "assets", "vendor"):
        src = root / part
        for path in ([src] if part == "index.html" else src.rglob("*")):
            if path.is_file():
                name = "assets/web/" + path.relative_to(root).as_posix()
                if not excluded(name):
                    yield name, path


def stage(dest):
    for name, file in web_files():
        target = dest / name[len("assets/web/"):]
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, target)


def check(apk):
    with zipfile.ZipFile(apk) as z:
        invalid = [k for k in z.namelist() if excluded(k)]
        if invalid:
            raise ValueError("Retired assets in Android build: " + str(invalid[:5]))
        if "assets/web/js/library.js" not in z.NameToInfo:
            raise ValueError("Missing local game library")
        if b"openNeonTide" in z.read("assets/web/js/library.js"):
            for name in ("neon-tide/index.html", "covers/hall/neon-tide.webp"):
                if "assets/web/assets/" + name not in z.NameToInfo:
                    raise ValueError("Missing Neon Tide asset: " + name)
        html = z.read("assets/web/index.html").decode("utf-8")
        if re.search(r'''(?:src|href)=["'](?:js/fish|css/fish|assets/tide/|vendor/(?:three|anime4k))''', html):
            raise ValueError("Retired game entry in Android index")
        for ref in re.findall(r'''(?:src|href)=["']((?:js|css|vendor)/[^"']+)["']''', html):
            if "assets/web/" + ref.split("?")[0] not in z.NameToInfo:
                raise ValueError("Missing index asset: " + ref)
    print("Android assets checked:", apk)


def check_remote(data):
    """Lingda installs only one executable, so a launcher with a separate .so will not run."""
    def arm64(offset):
        return (offset + 64 <= len(data) and data[offset:offset+6] == b"\x7fELF\x02\x01"
                and data[offset+18:offset+20] == b"\xb7\x00")

    if not arm64(0):
        raise ValueError("Remote launcher must be Linux ARM64")
    if data[-8:] != bytes.fromhex("dcdcf6f600000000"):
        raise ValueError("Remote needs a self-contained Dart AOT executable")
    offset = int.from_bytes(data[-16:-8], "little")
    if not offset or offset % 65536 or offset + 64 > len(data) - 16 or not arm64(offset):
        raise ValueError("Remote has an invalid or non-ARM64 AOT payload")


def check_public(apk):
    """Require the production account endpoint and the complete offline distribution."""
    check(apk)
    required = {
        "assets/account-origin.txt", "assets/runtime/lingda.json", "assets/runtime/linux.ldx.gz",
        "assets/runtime/lingda-remote", "assets/omni.ja", "assets/web/assets/neon-tide/index.html",
        "assets/web/assets/covers/hall/neon-tide.webp", "assets/web/assets/licenses/dsh-go-AGPL-3.0.txt",
        "assets/runtime/licenses/proot-COPYING.txt", "assets/runtime/licenses/libtalloc-notice.txt",
        "assets/runtime/licenses/libandroid-shmem-copyright.txt",
    }
    required.update("lib/arm64-v8a/" + name for name in (
        "libandroid-shmem.so", "libproot.so", "libproot-loader.so", "libtalloc.so",
        "libxul.so", "libllama_jni.so"))
    with zipfile.ZipFile(apk) as z:
        if len(z.namelist()) != len(z.NameToInfo):
            raise ValueError("Duplicate APK entries")
        missing = sorted(n for n in required if n not in z.NameToInfo or not z.getinfo(n).file_size)
        if missing:
            raise ValueError("Incomplete public APK: " + ", ".join(missing))
        if any(n in ("assets/trial.bin", "assets/usb-update-test.pem", "assets/card-save/local-public.pem")
               or n.endswith((".jks", ".keystore", ".p12", ".key")) for n in z.namelist()):
            raise ValueError("Private or test material found in public APK")
        validate = runpy.run_path(str(Path(__file__).with_name("stage-account.py")))["validate"]
        validate(z.read("assets/account-origin.txt").decode("ascii"))
        check_remote(z.read("assets/runtime/lingda-remote"))
        if b"neon-tide.pilot.v1" not in z.read("assets/web/assets/neon-tide/index.html"):
            raise ValueError("Neon Tide offline build is missing its pilot storage")
    print("Public account, game and runtime assets checked:", apk)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    action = cli.add_mutually_exclusive_group(required=True)
    action.add_argument("--stage", type=Path)
    action.add_argument("--check", type=Path)
    action.add_argument("--check-public", type=Path)
    args = cli.parse_args()
    if args.stage:
        stage(args.stage)
    elif args.check_public:
        check_public(args.check_public)
    else:
        check(args.check)
