"""Stage pinned GeckoView AARs for the two non-Gradle APK builders."""
import hashlib
import os
from pathlib import Path
import shutil
import sys
import subprocess
import tempfile
from urllib.request import urlopen
import xml.etree.ElementTree as ET
import zipfile


ANDROID = '{http://schemas.android.com/apk/res/android}'
TOOLS = '{http://schemas.android.com/tools}'
ET.register_namespace('android', ANDROID[1:-1])
GOOGLE = 'https://dl.google.com/dl/android/maven2/'
MOZILLA = 'https://maven.mozilla.org/maven2/'
CENTRAL = 'https://repo.maven.apache.org/maven2/'
SDK = 'platform-37.2_r02.zip'
SDK_SHA = '17af98ec1427a1fed9ea278184aba71e53b87eca103655602f9fc64ef11ea4d3'


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def fetch(cache, url, checksum):
    target = cache / url.rsplit('/', 1)[1]
    if target.is_file() and sha(target) == checksum:
        return target
    print('[games] fetching', target.name, flush=True)
    with tempfile.TemporaryDirectory(dir=cache) as temp:
        path = Path(temp) / 'download'
        with urlopen(url, timeout=120) as source, path.open('wb') as output:
            shutil.copyfileobj(source, output, 1024 * 1024)
        if sha(path) != checksum:
            raise ValueError('Checksum mismatch: ' + target.name)
        os.replace(path, target)
    return target


def artifacts(cache, only=None):
    for line in Path(__file__).with_suffix('.lock').read_text(encoding='utf-8').splitlines():
        if not line or line.startswith('#'):
            continue
        checksum, path = line.split()
        if only and path.rsplit('/', 1)[1] != only:
            continue
        repo = (MOZILLA if path.startswith('org/mozilla/') else
                GOOGLE if path.startswith(('androidx/', 'com/google/android/gms/')) else CENTRAL)
        yield fetch(cache, repo + path, checksum)


def merge_engine(manifest, engine):
    # Retain the host SDK range. Gecko is loaded only on API 26+ arm64 devices.
    app = manifest.find('application')
    if app.get(ANDROID + 'extractNativeLibs') != 'true':
        raise ValueError('Compressed game libraries need extractNativeLibs=true')
    # Permissions stay explicit in the app manifest. No WebRTC or system audio control.
    gecko = engine.find('application')
    app.set(ANDROID + 'zygotePreloadName', gecko.attrib[ANDROID + 'zygotePreloadName'])
    for component in gecko:
        if component.get(ANDROID + 'exported') != 'false':
            raise ValueError('Unexpected public Gecko component')
        app.append(component)


def prepare(cache, build, manifest, aapt2):
    cache.mkdir(parents=True, exist_ok=True)
    out = build / 'web-games'
    (out / 'jars').mkdir(parents=True)
    tree = ET.parse(manifest)
    root = tree.getroot()
    app = root.find('application')
    packages = set()
    rules = []
    platform = fetch(cache, 'https://dl.google.com/android/repository/' + SDK, SDK_SHA)
    with zipfile.ZipFile(platform) as sdk:
        jar = next(name for name in sdk.namelist() if name.endswith('/android.jar'))
        (out / 'android.jar').write_bytes(sdk.read(jar))

    for i, path in enumerate(artifacts(cache)):
        jar = out / 'jars' / (path.stem + '.jar')
        if path.suffix == '.jar':
            shutil.copyfile(path, jar)
            continue
        with zipfile.ZipFile(path) as aar:
            lib = ET.fromstring(aar.read('AndroidManifest.xml'))
            package = lib.get('package')
            names = aar.namelist()
            if package == 'org.mozilla.geckoview':
                merge_engine(root, lib)
                aar.extract('assets/omni.ja', build)
                (out / 'engine.txt').write_text(path.name, encoding='utf-8')
            elif path.name.startswith('lifecycle-process-'):
                # GeckoRuntime observes ProcessLifecycleOwner. Only enable that initializer.
                app.append(lib.find('application/provider'))
            if 'classes.jar' in names:
                jar.write_bytes(aar.read('classes.jar'))
            if 'proguard.txt' in names:
                rules.append(aar.read('proguard.txt').decode('utf-8'))
            if 'R.txt' in names and aar.read('R.txt').strip():
                packages.add(package)
            resources = [n for n in names if n.startswith('res/') and not n.endswith('/')]
            if resources:
                folder = out / str(i)
                aar.extractall(folder, members=resources)
                subprocess.run([aapt2, 'compile', '--dir', str(folder / 'res'),
                                '-o', str(out / ('res%d.zip' % i))], check=True)
    for node in tree.iter():
        for key, value in list(node.attrib.items()):
            if key.startswith(TOOLS):
                del node.attrib[key]
            elif '${applicationId}' in value:
                node.set(key, value.replace('${applicationId}', root.attrib['package']))
    tree.write(out / 'AndroidManifest.xml', encoding='utf-8', xml_declaration=True)
    (out / 'packages.txt').write_text(':'.join(sorted(packages)), encoding='utf-8')
    (out / 'consumer.pro').write_text('\n'.join(rules), encoding='utf-8')
    print('[games] engine', (out / 'engine.txt').read_text(encoding='utf-8'))


def append_engine(cache, build, apk_path):
    # The host extracts libraries on install. Leave these compressed to save ~100 MB
    # on the wire. zipalign and signing run after this step.
    engine = (build / 'web-games' / 'engine.txt').read_text(encoding='utf-8')
    source = next(artifacts(cache, only=engine))
    with zipfile.ZipFile(source) as aar, zipfile.ZipFile(apk_path, 'a') as apk:
        for name in aar.namelist():
            if not name.startswith('jni/arm64-v8a/') or not name.endswith('.so'):
                continue
            target = 'lib/arm64-v8a/' + name.rsplit('/', 1)[1]
            if target in apk.namelist():
                raise ValueError('Duplicate native library ' + target)
            info = zipfile.ZipInfo(target)
            info.compress_type = zipfile.ZIP_DEFLATED
            with aar.open(name) as src, apk.open(info, 'w') as dst:
                shutil.copyfileobj(src, dst, 1024 * 1024)


if __name__ == '__main__':
    command, *args = sys.argv[1:]
    {'prepare': prepare, 'append': append_engine}[command](*map(Path, args))
