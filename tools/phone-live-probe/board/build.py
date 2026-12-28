"""Build a throwaway, unprivileged Android visual QA surface outside the Lingda APK."""
from pathlib import Path
import argparse
import os
import secrets
import shutil
import subprocess
from tempfile import TemporaryDirectory
import zipfile

HERE = Path(__file__).resolve().parent


def build(sdk, build_tools, destination, move_after=0):
    if not 0 <= move_after <= 60:
        raise SystemExit("--move-after must be between 0 and 60 seconds")
    if destination.exists():
        raise SystemExit("Choose a new output path. The existing file was not changed.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    for exe in ("javac", "keytool", "java"):
        if not shutil.which(exe):
            raise SystemExit("Put a JDK on PATH first")
    with TemporaryDirectory(dir=destination.parent.resolve()) as tmp:
        out = Path(tmp)
        classes = out / "classes"
        classes.mkdir()
        tool = build_tools / ("aapt2.exe" if os.name == "nt" else "aapt2")
        align = build_tools / ("zipalign.exe" if os.name == "nt" else "zipalign")
        sign = build_tools / "lib" / "apksigner.jar"

        def run(*args, env=None):
            subprocess.run(list(args), check=True, env=env)

        config = out / "BoardConfig.java"
        config.write_text("package org.lingda.qa.stroke; final class BoardConfig {"
                          f" static final int MOVE_MS={move_after * 1000};"
                          "}", encoding="utf-8")
        run("javac", "--release", "8", "-Xlint:-options", "-encoding", "UTF-8",
            "-cp", sdk, "-d", classes, HERE / "SurfaceActivity.java", config)
        run("java", "-cp", build_tools / "lib" / "d8.jar", "com.android.tools.r8.D8",
            "--release", "--min-api", "24", "--lib", sdk, "--output", out, *classes.rglob("*.class"))
        run(tool, "link", "--manifest", HERE / "AndroidManifest.xml", "-I", sdk, "-o", out / "raw.apk")
        with zipfile.ZipFile(out / "raw.apk", "a") as z:
            z.write(out / "classes.dex", "classes.dex")
        run(align, "-f", "4", out / "raw.apk", out / "aligned.apk")
        env = dict(os.environ, BOARD_PASS=secrets.token_hex(16))
        key = out / "test.p12"
        run("keytool", "-genkeypair", "-alias", "board", "-keyalg", "RSA", "-keysize", "2048",
            "-validity", "14", "-dname", "CN=Temporary QA", "-keystore", key, "-storepass:env", "BOARD_PASS", env=env)
        run("java", "-jar", sign, "sign", "--ks", key, "--ks-pass", "env:BOARD_PASS",
            "--out", out / "board.apk", out / "aligned.apk", env=env)
        run("java", "-jar", sign, "verify", out / "board.apk")
        shutil.copyfile(out / "board.apk", destination)
        print(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--android-jar", type=Path, required=True)
    parser.add_argument("--build-tools", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--move-after", type=int, default=0,
                        help="Mirror the targets once before the first touch after N seconds (0 disables motion).")
    args = parser.parse_args()
    build(args.android_jar, args.build_tools, args.out, args.move_after)
