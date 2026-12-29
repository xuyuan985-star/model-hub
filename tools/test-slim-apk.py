"""Check both the initial staging policy and the final integrated APK."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
import zipfile

tools = Path(__file__).parent
slim = runpy.run_path(str(tools / "slim-apk.py"))
policy = slim["policy"]
manifest = "android:extractNativeLibs(0x1234)=(type 0x12)0xffffffff"


class IntegratedBuild(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.src = Path(root.name) / "source.apk"
        self.dst = Path(root.name) / "result.apk"
        self.assets = {
            "AndroidManifest.xml": b"manifest",
            "assets/web/index.html": b"<head></head>",
            "assets/web/js/library.js": b"Native.openNeonTide()",
            "assets/web/assets/neon-tide/index.html": b"neon-tide.pilot.v1",
            "assets/web/assets/covers/hall/neon-tide.webp": b"cover",
            "assets/runtime/linux.ldx.gz": b"linux",
            "assets/omni.ja": b"gecko",
            "assets/web/assets/fish/roles/gpt.jpg": b"duel",
            "assets/web/assets/pets/blue-fish.svg": b"pet",
            "lib/arm64-v8a/libwhisper.so": b"llama dependency",
            "lib/arm64-v8a/libxul.so": b"gecko library",
        }

    def package(self, extra, ah=manifest):
        with zipfile.ZipFile(self.src, "w") as apk:
            for name, content in {**self.assets, **extra}.items():
                apk.writestr(name, content)
        with patch.object(slim["subprocess"], "check_output", return_value=ah):
            slim["repack"](self.src, self.dst, "aapt")

    def test_integrated(self):
        removed = [
            "assets/speech/encoder.onnx", "assets/speech/tokens.txt", "lib/arm64-v8a/liblingda_asr.so",
            "lib/arm64-v8a/libsherpa-onnx-c-api.so", "lib/arm64-v8a/libonnxruntime.so",
            "assets/web/assets/fish/roles/gpt-sheet.jpg", "assets/web/assets/fish/apartment.png",
            "assets/web/assets/tide/rooms.js", "assets/web/js/fish.js", "assets/web/css/fish-world.css",
            "assets/web/assets/covers/hall/fish.webp", "assets/web/vendor/three.min.js",
            "assets/web/vendor/anime4k-x2-s.js", "META-INF/OLD.SF",
            "assets/web/assets/neon-tide/src/main.js", "assets/web/assets/neon-tide/demo.mp4",
            "assets/web/assets/bg/README.md", "assets/web/assets/bg/.gitkeep", "assets/web/assets/fx/manifest.json",
        ]
        self.package(dict.fromkeys(removed, b"unused"))
        policy["check"](self.dst)
        with zipfile.ZipFile(self.dst) as apk:
            self.assertEqual(set(apk.namelist()), set(self.assets))
            for k, v in self.assets.items():
                self.assertEqual(apk.read(k), v)
                self.assertEqual(apk.getinfo(k).compress_type, 8 if k.endswith(".so") else 0)

    def test_neon_tide_entry_requires_the_game(self):
        del self.assets["assets/web/assets/neon-tide/index.html"]
        self.package({})
        with self.assertRaisesRegex(ValueError, "Missing Neon Tide"):
            policy["check"](self.dst)

    def test_public_packaging(self):
        arm = b"\x7fELF\x02\x01" + bytes(12) + b"\xb7\x00" + bytes(44)
        vm = arm.ljust(65536, b"\0")
        footer = len(vm).to_bytes(8, "little") + bytes.fromhex("dcdcf6f600000000")
        remote = vm + arm + footer
        public = {
            **self.assets, "assets/account-origin.txt": b"https://accounts.example.com",
            "assets/runtime/lingda.json": b"{}", "assets/runtime/lingda-remote": remote,
            "assets/web/assets/licenses/dsh-go-AGPL-3.0.txt": b"license",
        }
        for name in ("proot-COPYING", "libtalloc-notice", "libandroid-shmem-copyright"):
            public["assets/runtime/licenses/" + name + ".txt"] = b"license"
        for name in ("android-shmem", "proot", "proot-loader", "talloc", "llama_jni"):
            public["lib/arm64-v8a/lib" + name + ".so"] = b"native"

        def check(files):
            with zipfile.ZipFile(self.dst, "w") as apk:
                for k, data in files.items():
                    apk.writestr(k, data)
            policy["check_public"](self.dst)

        check(public)
        for broken in (vm, remote[:-1], vm + bytes(64) + footer, vm + arm + bytes(8) + footer[-8:],
                       bytes(len(vm)) + arm + footer, vm + arm[:30] + footer):
            with self.subTest(length=len(broken)), self.assertRaisesRegex(ValueError, "Remote"):
                check({**public, "assets/runtime/lingda-remote": broken})
        for name in ("assets/account-origin.txt", "assets/runtime/linux.ldx.gz",
                     "assets/runtime/lingda-remote", "assets/omni.ja"):
            with self.subTest(missing=name), self.assertRaisesRegex(ValueError, "Incomplete public APK"):
                check({k: v for k, v in public.items() if k != name})
        with self.assertRaises(ValueError):
            check({**public, "assets/account-origin.txt": b"http://127.0.0.1"})
        with self.assertRaisesRegex(ValueError, "Private or test"):
            check({**public, "assets/trial.bin": b"test"})

    def test_modular_source_rejected(self):
        with self.assertRaises(ValueError):
            self.package({"assets/runtime/packs.json": json.dumps({})})

    def test_non_extracting_source_rejected(self):
        with self.assertRaises(ValueError):
            self.package({}, "android:extractNativeLibs=false")

    def test_no_retired_script_in_entrypoint(self):
        self.package({"assets/web/index.html": b'<script src="js/fish.js"></script>'})
        with self.assertRaises(ValueError):
            policy["check"](self.dst)

    def test_no_model_in_final_output(self):
        self.package({})
        with zipfile.ZipFile(self.dst, "a") as apk:
            apk.writestr("assets/speech/decoder.onnx", b"model")
        with self.assertRaises(ValueError):
            policy["check"](self.dst)


if __name__ == "__main__":
    unittest.main()
