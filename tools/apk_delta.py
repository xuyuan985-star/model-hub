"""Build a byte-exact streaming delta between two signed Lingda APKs (stdlib only)."""
import argparse
import datetime
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import zipfile

FORMAT = 'ld-apk-v1'
MAGIC = b'LDAPK01\n'
MAX_APK = 900 * 1024 * 1024
MAX_OPS = 131072
PUBLIC = 'app.modelhub'
TRIAL = PUBLIC + '.trial'
REPO = 'https://github.com/xuyuan985-star/model-hub/releases/download/'
BLOCK = 1024 * 1024


def public_tag(version, code):
    # Retain v1.1.8 and v1.1.9. The legacy updater strips an optional v and then
    # compares the rest of the tag verbatim with the APK version name.
    return version if (version, code) in {('1.1.8', 10112), ('1.1.9', 10114)} else 'v' + version


def digest(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for part in iter(lambda: f.read(BLOCK), b''):
            h.update(part)
    return h.hexdigest()


def data_offset(f, entry):
    f.seek(entry.header_offset)
    header = f.read(30)
    if len(header) != 30 or not header.startswith(b'PK\x03\x04'):
        raise ValueError('Invalid ZIP local header')
    name, extra = struct.unpack_from('<HH', header, 26)
    return entry.header_offset + 30 + name + extra


def equal_range(a, b, size):
    while size:
        n = min(BLOCK, size)
        left = a.read(n)
        if len(left) != n or left != b.read(n):
            return False
        size -= n
    return True


def ranges(base, target):
    """ZIP offsets locate *raw* reusable bytes. Never re-compress or re-sign on Android."""
    with zipfile.ZipFile(base) as source, zipfile.ZipFile(target) as dest, \
            base.open('rb') as old, target.open('rb') as new:
        previous = {f.filename: f for f in source.infolist()}
        cursor = 0
        for dst in sorted(dest.infolist(), key=lambda f: f.header_offset):
            src = previous.get(dst.filename)
            if (not src or dst.compress_size < 64 or src.CRC != dst.CRC or
                    src.compress_size != dst.compress_size or src.compress_type != dst.compress_type):
                continue
            a, b = data_offset(old, src), data_offset(new, dst)
            if b < cursor or b + dst.compress_size > dest.start_dir:
                raise ValueError('Overlapping APK entries')
            old.seek(a)
            new.seek(b)
            if not equal_range(old, new, dst.compress_size):
                continue
            if b > cursor:
                yield None, cursor, b - cursor
            yield a, b, dst.compress_size
            cursor = b + dst.compress_size
        if cursor < target.stat().st_size:
            yield None, cursor, target.stat().st_size - cursor


def write_patch(base, target, path, old_sha, new_sha):
    """Header = magic, lengths, digests. gzip body = COPY(1), ADD(2), END(0), big endian."""
    sizes = (base.stat().st_size, target.stat().st_size)
    if not all(0 < size <= MAX_APK for size in sizes):
        raise ValueError('APK exceeds client limit')
    copied = 0
    with path.open('wb') as raw, target.open('rb') as src:
        raw.write(struct.pack('>8sQQ32s32s', MAGIC, *sizes,
                              bytes.fromhex(old_sha), bytes.fromhex(new_sha)))
        with gzip.GzipFile(filename='', fileobj=raw, mode='wb', compresslevel=6, mtime=0) as out:
            for i, (offset, pos, length) in enumerate(ranges(base, target), 1):
                if i > MAX_OPS:
                    raise ValueError('Too many delta operations')
                if offset is not None:
                    out.write(struct.pack('>BQI', 1, offset, length))
                    copied += length
                else:
                    out.write(struct.pack('>BI', 2, length))
                    src.seek(pos)
                    while length:
                        piece = src.read(min(length, BLOCK))
                        if not piece:
                            raise ValueError('Target changed during generation')
                        out.write(piece)
                        length -= len(piece)
            out.write(b'\0')
    return copied


def build_tool(root, name):
    exe = name + ('.exe' if os.name == 'nt' else '')
    if root:
        binary = Path(root) / exe
        if binary.is_file():
            return [str(binary)]
    found = shutil.which(exe)
    if found:
        return [found]
    raise SystemExit('Missing Android build tool ' + name + ' (provide --build-tools)')


def identify(path, tools):
    data = subprocess.check_output(build_tool(tools, 'aapt2') + ['dump', 'badging', str(path)])
    head = data.decode('utf-8', 'replace').splitlines()[0]
    fields = dict(re.findall(r"(\w+)='([^']*)'", head))
    if fields.get('name') not in (PUBLIC, TRIAL) or 'split' in fields:
        raise ValueError('Expected a single Lingda APK')
    if not re.fullmatch(r'\d+(?:\.\d+){1,3}', fields['versionName']):
        raise ValueError('Expected a numeric versionName')
    jar = Path(tools or '.') / 'lib' / 'apksigner.jar'
    signer = ['java', '-jar', str(jar)] if jar.is_file() else build_tool(tools, 'apksigner')
    info = subprocess.check_output(signer + ['verify', '--print-certs', str(path)])
    certs = re.findall(r'(?m)^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})',
                       info.decode('utf-8', 'replace'))
    if len(certs) != 1:
        raise ValueError('A single verified signer is required')
    with zipfile.ZipFile(path) as z:
        if ('assets/trial.bin' in z.namelist()) != (fields['name'] == TRIAL):
            raise ValueError('APK channel and trial assets disagree')
    return dict(packageName=fields['name'], version=fields['versionName'],
                versionCode=int(fields['versionCode']), signerSha256=certs[0].lower(),
                size=path.stat().st_size, sha256=digest(path))


def generate(bases, target, out, tools, *, benchmark=False, notes='', channel=None):
    meta = identify(target, tools)
    if channel and meta['packageName'] != channel:
        raise ValueError('Wrong release channel')
    public = meta['packageName'] == PUBLIC
    tag = public_tag(meta['version'], meta['versionCode']) if public else 'v' + meta['version']
    meta.update(notes=notes, tag=tag, patches=[],
                publishedAt=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'))
    if public:
        meta.update(apkName='modelhub.apk', apkUrl=REPO + tag + '/modelhub.apk')
    if not 1 <= len(bases) <= 12:
        raise ValueError('Provide 1 to 12 base APKs')
    if (out / ('trial-update.json' if public else 'latest.json')).exists():
        raise ValueError('Use separate public and trial output directories')
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as temp:
        stage = Path(temp)
        seen = set()
        for base in bases:
            old = identify(base, tools)
            if old['packageName'] != meta['packageName'] or old['signerSha256'] != meta['signerSha256']:
                raise ValueError('Base and target package or signer mismatch')
            if not benchmark and old['versionCode'] >= meta['versionCode']:
                raise ValueError('Installable updates must increase versionCode')
            if old['sha256'] in seen or old['sha256'] == meta['sha256']:
                raise ValueError('Duplicate APK')
            seen.add(old['sha256'])
            name = 'delta-%d-%s-%s.ldp' % (old['versionCode'], old['sha256'][:16], meta['sha256'][:16])
            path = stage / name
            copied = write_patch(base, target, path, old['sha256'], meta['sha256'])
            if digest(base) != old['sha256']:
                raise ValueError('Base changed during generation')
            size = path.stat().st_size
            if size >= meta['size']:
                raise ValueError('Patch is no smaller than the target')
            meta['patches'].append(dict(format=FORMAT, name=name, size=size, sha256=digest(path),
                fromVersion=old['version'], fromVersionCode=old['versionCode'],
                fromSize=old['size'], fromSha256=old['sha256']))
            print('%s %d -> %d, %d bytes reused, %d / %d bytes, saved %.4f%%' % (
                meta['packageName'], old['versionCode'], meta['versionCode'], copied, size,
                meta['size'], 100 * (1 - size / meta['size'])), flush=True)
        if digest(target) != meta['sha256']:
            raise ValueError('Target changed during generation')
        if benchmark:
            meta['benchmarkOnly'] = True
        manifest = 'benchmark.json' if benchmark else ('latest.json' if public else 'trial-update.json')
        (stage / manifest).write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        if (stage / manifest).stat().st_size > 65536:
            raise ValueError('Update manifest exceeds 64 KiB')
        for item in meta['patches']:
            os.replace(stage / item['name'], out / item['name'])
        os.replace(stage / manifest, out / manifest)
    return meta


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', action='append', required=True, type=Path)
    parser.add_argument('--target', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--build-tools', default=os.environ.get('ANDROID_BUILD_TOOLS'))
    parser.add_argument('--notes', default='')
    parser.add_argument('--benchmark', action='store_true', help='Offline comparison only, no update manifest')
    parser.add_argument('--channel', choices=(PUBLIC, TRIAL), required=True)
    args = parser.parse_args()
    generate(args.base, args.target, args.out, args.build_tools,
             benchmark=args.benchmark, notes=args.notes, channel=args.channel)


if __name__ == '__main__':
    main()
