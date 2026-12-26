"""Package the pinned DSH Go Linux distribution only, without Flutter or another launcher."""
import os
import argparse
import gzip
import hashlib
import json
import shutil
import struct
import subprocess
import tarfile
import zipfile
from pathlib import Path, PurePosixPath

DIGEST = '62042f12feafbc76cb59826fa0fa6926236a08861f68e6e463211c61bb3e28f9'
SIGNER = '1437149213cd8114b3f848dd2a0e66a8685877641ec327d7dd6cb700243452b3'

LIBS = {'libproot.so','libproot-loader.so','libtalloc.so','libandroid-shmem.so'}
RUNTIME = 'assets/runtime/'


def convert(z, root):
    # Stream the official xz/tar into a format readable by Android's built-in gzip.
    # Linux symlinks are records only: the build host never materializes them.
    temp=root.with_suffix('.part')
    with z.open(RUNTIME+'rootfs-arm64-v8a.tar.xz') as src, tarfile.open(fileobj=src,mode='r|xz') as tar, \
            gzip.open(temp,'wb',compresslevel=2) as out:
        out.write(b'LDX1')
        for item in tar:
            path=PurePosixPath(item.name)
            if path.is_absolute() or '..' in path.parts or not path.parts:
                raise ValueError(item.name)
            name=path.as_posix().encode()
            link=item.linkname.encode() if item.issym() else b''
            kind=1 if item.isdir() else 2 if item.issym() else 3 if item.isfile() else 0
            if not kind or len(name)>4096 or len(link)>4096:
                raise ValueError(item.name)
            out.write(struct.pack('>BHHHI',kind,item.mode&0o777,len(name),len(link),item.size))
            out.write(name+link)
            if kind==3:
                with tar.extractfile(item) as stream:
                    shutil.copyfileobj(stream,out)
        out.write(b'\0')
    temp.replace(root)


def assemble(a):
    if hashlib.sha256(a.upstream.read_bytes()).hexdigest()!=DIGEST:
        raise ValueError('DSH Go arm64 1.8.2 artifact digest mismatch')
    report=subprocess.check_output(['java','-jar',str(a.tools/'lib/apksigner.jar'),'verify','--print-certs',str(a.upstream)])
    if SIGNER.encode() not in report:
        raise ValueError('DSH Go signer mismatch')
    # Cache is optional; validate the converted payload before reuse.
    cache=a.build
    cache.mkdir(parents=True,exist_ok=True)
    root=cache/(DIGEST+'.ldx.gz')
    with zipfile.ZipFile(a.upstream) as z:
        if not root.is_file():
            convert(z,root)
        with gzip.open(root) as stream:
            if hashlib.file_digest(stream,'sha256').hexdigest()!='ab3ebd56af4f4ebd55bd136166e27272b614039104be0e979f0bc1928fb0c082':
                raise ValueError('Invalid converted Linux runtime')
        digest=hashlib.sha256(root.read_bytes()).hexdigest()
        print('Linux payload', digest)
        if not a.base: return
        shutil.copyfile(a.base,a.out)
        with zipfile.ZipFile(a.out,'a') as apk:
            assert not any(n.startswith('assets/flutter_assets/') for n in apk.namelist())
            manifest=json.loads(z.read(RUNTIME+'manifest.json'))
            data={'version':manifest['runtimeVersion'],'argv':manifest['launch']['argv'],
                  'env':manifest['launch']['env'],'sha256':digest,'bytes':root.stat().st_size}
            apk.writestr(RUNTIME+'lingda.json',json.dumps(data))
            apk.write(root,RUNTIME+'linux.ldx.gz')
            for name in LIBS:
                loc='lib/arm64-v8a/'+name
                apk.writestr(loc,z.read(loc))
            if os.getenv('LINGDA_REMOTE'):
                relay=Path(os.environ['LINGDA_REMOTE'])
                with relay.open('rb') as exe:
                    header=exe.read(20)
                if header[:6]!=b'\x7fELF\x02\x01' or header[18:20]!=b'\xb7\x00':
                    raise ValueError('Expected AArch64 Linux DSH Remote executable')
                apk.write(relay,'assets/runtime/lingda-remote',zipfile.ZIP_DEFLATED)
            for loc in z.namelist():
                if loc.startswith(RUNTIME+'licenses/') and not loc.endswith('/'):
                    apk.writestr(loc,z.read(loc),zipfile.ZIP_DEFLATED)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    for key in ('tools','build','upstream','base','out'):
        p.add_argument('--'+key,required=key not in ('base','out'),type=Path)
    assemble(p.parse_args())
