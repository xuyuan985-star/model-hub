"""Compress a self-contained fusion APK before zipalign and signing."""
import argparse
import runpy
from pathlib import Path
import re
import shutil
import subprocess
import zipfile


policy = runpy.run_path(str(Path(__file__).with_name("app-assets.py")))
excluded = policy["excluded"]


def method(entry):
    name = entry.filename
    if name.startswith("lib/") and name.endswith(".so"):
        return zipfile.ZIP_DEFLATED
    # Preserve mmap assets (gguf, omni.ja), the precompressed Linux runtime and resources.arsc.
    return entry.compress_type


def repack(src, dst, aapt, web=None):
    manifest = subprocess.check_output(
        [str(aapt), "dump", "xmltree", str(src), "AndroidManifest.xml"],
        encoding="utf-8", errors="replace")
    if not re.search(r"android:extractNativeLibs\([^)]*\)=\(type 0x12\)0xffffffff\b", manifest):
        raise ValueError("Native compression requires explicit extractNativeLibs=true")
    if dst.exists():
        raise FileExistsError(dst)
    with zipfile.ZipFile(src) as base:
        names = base.namelist()
        if len(set(names)) != len(names):
            raise ValueError("Duplicate ZIP entries")
        # A web-only rebuild may update known files, never silently drop or add assets.
        files = {}
        if web:
            files = dict(policy["web_files"](web))
            if files.keys() != {n for n in names if n.startswith("assets/web/") and not excluded(n)}:
                raise ValueError("Web inventory changed. Run a full build.")
        if "assets/runtime/packs.json" in names or "assets/runtime/delivery.json" in names:
            raise ValueError("A modular APK cannot be used as a self-contained source.")
        with zipfile.ZipFile(dst, "x") as output:
            for entry in base.infolist():
                name = entry.filename
                if excluded(name):
                    continue
                if re.fullmatch(r"META-INF/(MANIFEST\.MF|[^/]+\.(SF|RSA|EC|DSA))", name, re.I):
                    continue
                item = zipfile.ZipInfo(name, entry.date_time)
                item.compress_type = method(entry)
                item.external_attr = entry.external_attr
                with (files[name].open("rb") if name in files else base.open(entry)) as reader:
                    with output.open(item, "w") as writer:
                        shutil.copyfileobj(reader, writer, 1024 * 1024)
        with zipfile.ZipFile(dst) as check:
            for item in check.infolist():
                before = base.getinfo(item.filename)
                if item.filename not in files and (item.CRC, item.file_size) != (before.CRC, before.file_size):
                    raise ValueError("Asset changed during repack: " + item.filename)
    print("Unsigned APK %.2f MiB, saved %.2f MiB" %
          (dst.stat().st_size / 2**20, (src.stat().st_size - dst.stat().st_size) / 2**20))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=Path)
    parser.add_argument("dst", type=Path)
    parser.add_argument("--aapt", required=True, type=Path)
    parser.add_argument("--web", type=Path)
    args = parser.parse_args()
    repack(args.src, args.dst, args.aapt, args.web)
