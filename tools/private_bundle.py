"""Deterministic, flat private service archives, verified in a disposable directory."""
import argparse
import gzip
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def make_bundle(release,paths):
    contents={}
    for name,path in paths.items():
        if not name or name in ('.','..','SHA256SUMS') or '/' in name or '\\' in name or path.is_symlink():
            raise ValueError('Expected a flat allowlist of regular package files')
        contents[name]=path.read_bytes()
    contents = {name: content.replace(b'\r\n', b'\n') for name,content in contents.items()}
    manifest = ''.join(f'{sha(data)}  {name}\n' for name, data in sorted(contents.items())).encode()
    contents['SHA256SUMS'] = manifest
    compressed = io.BytesIO()
    with gzip.GzipFile(fileobj=compressed, mode='wb', mtime=0, filename='') as gz:
        with tarfile.open(fileobj=gz, mode='w', format=tarfile.USTAR_FORMAT) as tar:
            for name, data in sorted(contents.items()):
                item = tarfile.TarInfo(release+'/'+name)
                item.mode = 0o755 if name == 'deploy.sh' else 0o644
                item.size = len(data)
                tar.addfile(item, io.BytesIO(data))
    return compressed.getvalue(), contents


def verify(package, contents, release, suites):
    with tempfile.TemporaryDirectory(prefix='private-package-check-') as tmp:
        target = Path(tmp)/release
        target.mkdir()
        with tarfile.open(fileobj=io.BytesIO(package), mode='r:*') as tar:
            if sorted(tar.getnames()) != sorted(release+'/'+k for k in contents):
                raise ValueError('Package contains missing or extra paths')
            for name, data in contents.items():
                item = tar.getmember(release+'/'+name)
                if not item.isfile() or tar.extractfile(item).read() != data:
                    raise ValueError('Bad package entry '+name)
                (target/name).write_bytes(data)
        # Executing from this empty sandbox must work without the checkout on sys.path.
        for suite in suites:
            subprocess.run([sys.executable,'-BEs',suite], cwd=target, check=True)
        print('PASS extracted standalone service,',len(contents),'source and test files')


def package(release,paths,suites,description):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--cloud-assistant', action='store_true',
                        help='Produce a .tar.xz for manual Cloud Assistant upload (24 KiB maximum)')
    opts = parser.parse_args()
    blob, files = make_bundle(release,paths)
    if make_bundle(release,paths)[0] != blob:
        raise RuntimeError('Non-reproducible bundle')
    suffix = '.tar.gz'
    if opts.cloud_assistant:
        import lzma
        raw = gzip.decompress(blob)
        blob = lzma.compress(raw, preset=9)
        if len(blob) > 24 * 1024:
            parser.error('Compressed archive exceeds the 24 KiB Cloud Assistant limit')
        if lzma.decompress(blob) != raw:
            raise ValueError('XZ round trip changed the tar archive')
        suffix = '.tar.xz'
    verify(blob, files, release, suites)
    opts.out.mkdir(parents=True, exist_ok=True)
    archive = opts.out/(release+'-'+sha(files['SHA256SUMS'])[:12]+suffix)
    if archive.exists() and archive.read_bytes()!=blob:
        raise FileExistsError('Use a separate output directory')
    if not archive.exists():
        with archive.open('xb') as stream:
            stream.write(blob)
    receipt = f'{sha(blob)}  {archive.name}\n'
    sidecar=opts.out/(archive.name+'.sha256')
    if sidecar.exists() and sidecar.read_bytes()!=receipt.encode('ascii'):
        raise FileExistsError('Unexpected pre-existing receipt')
    if not sidecar.exists():
        with sidecar.open('xb') as stream:
            stream.write(receipt.encode('ascii'))
    print('PASS verified XZ and tar contents' if opts.cloud_assistant else 'PASS deterministic gzip and tar contents')
    print(receipt.strip())
