"""Exercise transfer policy and the production Java decoder with tiny local ZIPs."""
from pathlib import Path
import random
import subprocess
import tempfile
import zipfile

from apk_delta import digest, write_patch

TOOLS=Path(__file__).resolve().parent
JAVA=TOOLS.parent/'android/src/app/modelhub'


def main():
    with tempfile.TemporaryDirectory() as folder:
        temp=Path(folder)
        src=[JAVA/(name+'.java') for name in ('ApkDelta','ApkIdentity','ApkResume')]
        tests=['ApkIdentityTest','ApkResumeTest','ApkSourceTest','ApkDeltaTest']
        subprocess.run(['javac','--release','8','-encoding','UTF-8','-d',temp,
                        *src,*(TOOLS/(name+'.java') for name in tests)],check=True)
        def run(name,*args):
            subprocess.run(['java','-Xmx12m','-cp',temp,'app.modelhub.'+name,*args],check=True,timeout=60)
        for name in tests[:-1]: run(name)
        base,target,patch,out=(temp/x for x in ('old.zip','next.zip','patch.ldp','restored.zip'))
        common=random.Random(23).randbytes(262144)
        for filename,label in [(base,b'old'),(target,b'new')]:
            with zipfile.ZipFile(filename,'w') as z:
                z.writestr(zipfile.ZipInfo('assets/shared.bin'),common)
                z.writestr(zipfile.ZipInfo('assets/data'),label*8192)
        assert write_patch(base,target,patch,digest(base),digest(target))==len(common)
        run('ApkDeltaTest',base,patch,out,digest(base),digest(patch),digest(target),str(target.stat().st_size))
        assert target.read_bytes()==out.read_bytes()
        print('PASS synthetic ZIP restore matches byte for byte. No production APK or signing keys used.')


if __name__=='__main__':
    main()
