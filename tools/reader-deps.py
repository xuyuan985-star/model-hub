"""Fetch pinned Android reader dependencies into the build tools cache."""
from pathlib import Path
import hashlib
import sys
from urllib.request import urlopen

artifacts = {
    'com/squareup/okhttp3/okhttp/4.12.0/okhttp-4.12.0': 'b1050081b14bb7a3a7e55a4d3ef01b5dcfabc453b4573a4fc019767191d5f4e0',
    'com/squareup/okio/okio-jvm/3.6.0/okio-jvm-3.6.0': '67543f0736fc422ae927ed0e504b98bc5e269fda0d3500579337cb713da28412',
    'org/jetbrains/kotlin/kotlin-stdlib/1.9.10/kotlin-stdlib-1.9.10': '55e989c512b80907799f854309f3bc7782c5b3d13932442d0379d5c472711504',
    'org/jetbrains/annotations/13.0/annotations-13.0': 'ace2a10dc8e2d5fd34925ecac03e4988b2c0f851650c94b8cef49ba1bd111478',
}
folder = Path(sys.argv[1])
folder.mkdir(parents=True, exist_ok=True)
for artifact, expected in artifacts.items():
    # A full APK shares the newer Kotlin runtime pinned by GeckoView.
    if '--shared-kotlin' in sys.argv[2:] and artifact.startswith('org/jetbrains/'):
        continue
    path = folder / (artifact.split('/')[-1] + '.jar')
    if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        with urlopen('https://repo.maven.apache.org/maven2/' + artifact + '.jar', timeout=60) as resp:
            jar = resp.read(4 * 1024 * 1024)
        if hashlib.sha256(jar).hexdigest() != expected:
            raise SystemExit('Checksum mismatch: ' + path.name)
        path.write_bytes(jar)
    print(path.name)
