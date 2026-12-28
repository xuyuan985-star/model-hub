"""Build an isolated Android replay test. No APK, account, network or accessibility access."""
import argparse
import base64
from pathlib import Path
import re
import secrets
import subprocess as sp
import tempfile

HERE = Path(__file__).resolve().parent


def run(args):
    adb = [args.adb, "-s", args.serial]
    frame_size = sp.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
        "-of", "csv=s=x:p=0", args.video
    ], text=True).strip()
    match = re.fullmatch(r"(\d+)x(\d+)", frame_size)
    if not match:
        raise ValueError("expected a video with known frame dimensions")
    w, h = map(int, match.groups())
    if not (96 <= w <= 1300 and 60 <= h <= 1300):
        raise ValueError("use an offline sample with long side <= 1300 and width >= 96, height >= 60")
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)
        sp.run([args.jdk / "javac", "--release", "8", "-Xlint:-options", "-cp", args.android_jar, "-d", out,
                HERE / "FrameGate.java", HERE / "Replay.java"], check=True)
        sp.run([args.jdk / "java", "-cp", args.d8, "com.android.tools.r8.D8", "--min-api", "30",
                "--lib", args.android_jar, "--output", out, *out.rglob("*.class")], check=True)
        remote = "/data/local/tmp/lingda-probe-" + secrets.token_hex(12) + ".dex"
        try:
            sp.run([*adb, "push", out / "classes.dex", remote], check=True)
            sp.run([*adb, "shell", "chmod", "400", remote], check=True)
            # Shell stdin is a pipe, never a remote video file. Only the test DEX touches disk.
            # Windows adb shell treats a raw 0x1a as EOF. Use whole base64 groups until the last write.
            cmd = [*adb, "shell", "-T", "CLASSPATH="+remote, "app_process", "/",
                   "app.modelhub.probe.Replay", str(w), str(h)]
            with sp.Popen(["ffmpeg", "-nostdin", "-v", "error", "-noautorotate", "-i", args.video,
                           "-map", "0:v:0", "-vf", "fps=4", "-frames:v", "4096", "-pix_fmt", "rgba",
                           "-f", "rawvideo", "pipe:1"], stdout=sp.PIPE) as video:
                try:
                    with sp.Popen(cmd, stdin=sp.PIPE, stdout=sp.PIPE) as device:
                        length = 0
                        while chunk := video.stdout.read(3 * 65536):
                            device.stdin.write(base64.b64encode(chunk))
                            length += len(chunk)
                        result = device.communicate(timeout=30)[0].decode("utf8", "replace")
                finally:
                    video.stdout.close()
                print(result.strip())
                frames = re.search(r"recording frames=(\d+) ", result)
                if (video.wait(timeout=10) or device.returncode or not frames or
                        int(frames[1])*w*h*4 != length or "OK "+frame_size+" self-test passed" not in result):
                    raise RuntimeError("replay incomplete")
        finally:
            sp.run([*adb, "shell", "rm", "-f", remote], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--jdk", type=Path, required=True, help="JDK bin folder")
    parser.add_argument("--android-jar", type=Path, required=True)
    parser.add_argument("--d8", type=Path, required=True, help="Android build-tools lib/d8.jar")
    parser.add_argument("--serial", required=True, help="ADB device serial")
    parser.add_argument("--adb", default="adb")
    run(parser.parse_args())
