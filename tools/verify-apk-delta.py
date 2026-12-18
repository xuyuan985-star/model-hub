"""Reproduce a release or benchmark delta locally with the Android decoder and a 12 MiB heap."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

from apk_delta import FORMAT, PUBLIC, TRIAL, digest, identify

ROOT = Path(__file__).resolve().parents[1]


def check_base(base, target, manifest, meta, tools, temp):
    old = identify(base, tools)
    if old['packageName'] != target['packageName'] or old['signerSha256'] != target['signerSha256']:
        raise ValueError('Base package or signer is different')
    if old['versionCode'] >= target['versionCode'] and not meta.get('benchmarkOnly'):
        raise ValueError('Target must have a higher versionCode')
    matches = [p for p in meta['patches'] if p['fromSha256'] == old['sha256']]
    if len(matches) != 1:
        raise ValueError('No unique patch for this exact signed APK')
    p = matches[0]
    name = 'delta-%d-%s-%s.ldp' % (old['versionCode'], old['sha256'][:16], target['sha256'][:16])
    if p['format'] != FORMAT or p['name'] != name or p['fromVersionCode'] != old['versionCode'] or \
            p['fromVersion'] != old['version'] or p['fromSize'] != old['size']:
        raise ValueError('Patch identity mismatch')
    path = manifest.parent / name
    if path.is_symlink() or path.stat().st_size != p['size'] or digest(path) != p['sha256']:
        raise ValueError('Damaged patch')
    restored = temp / 'restored.apk'
    subprocess.run(['java', '-Xmx12m', '-cp', str(temp), 'app.modelhub.ApkDeltaTest',
                    str(base), str(path), str(restored), old['sha256'], p['sha256'],
                    target['sha256'], str(target['size'])], check=True)
    if identify(restored, tools) != target:
        raise ValueError('The reconstructed APK differs from the signed target')
    print(f"{target['packageName']} {old['versionCode']} -> {target['versionCode']}, "
          f"{p['size']} / {target['size']} bytes, saved {100*(1-p['size']/target['size']):.4f}%")
    print('Verified APK SHA-256', target['sha256'], 'signer', target['signerSha256'])
    restored.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', action='append', required=True, type=Path)
    parser.add_argument('--target', required=True, type=Path)
    parser.add_argument('--manifest', required=True, type=Path)
    parser.add_argument('--build-tools', default=os.environ.get('ANDROID_BUILD_TOOLS'))
    args = parser.parse_args()
    meta = json.loads(args.manifest.read_text(encoding='utf8'))
    target = identify(args.target, args.build_tools)
    filename = {TRIAL: 'trial-update.json', PUBLIC: 'latest.json'}[target['packageName']]
    if args.manifest.name != ('benchmark.json' if meta.get('benchmarkOnly') else filename):
        raise ValueError('Wrong manifest channel')
    if any(meta[k] != v for k, v in target.items()):
        raise ValueError('Manifest does not describe this signed target')
    with tempfile.TemporaryDirectory(prefix='lingda-delta-') as folder:
        subprocess.run(['javac', '--release', '8', '-encoding', 'UTF-8', '-d', folder,
                        str(ROOT / 'android/src/app/modelhub/ApkDelta.java'),
                        str(ROOT / 'tools/ApkDeltaTest.java')], check=True)
        for apk in args.base:
            check_base(apk, target, args.manifest, meta, args.build_tools, Path(folder))


if __name__ == '__main__':
    main()
