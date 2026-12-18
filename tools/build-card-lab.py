"""Build only the isolated save lab. Never read any production signing or trial credentials."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'card_service'))
from smoke import sample
from archive import validate
from lab_tls import PUBLIC, PRIVATE, issue_local_cert

LAB = ROOT / 'android/save-lab'
JAVA = ROOT / 'android/src/app/modelhub'
PACKAGE = 'app.modelhub.trial.savelab'


def run(*args, **kwargs):
    return subprocess.run(list(map(str, args)), check=True, **kwargs)


def lab_signer(private):
    store, pw = private/'lab-only.p12', private/'lab-only.pass'
    if not pw.exists():
        with pw.open('x', encoding='ascii') as f:
            f.write(secrets.token_urlsafe(32))
    env = dict(os.environ, LINGDA_CARD_LOCAL_PASS=pw.read_text(encoding='ascii'))
    if not store.exists():
        run('keytool', '-genkeypair', '-alias', 'cardlab', '-keystore', store, '-storetype', 'PKCS12',
            '-storepass:env', 'LINGDA_CARD_LOCAL_PASS', '-keypass:env', 'LINGDA_CARD_LOCAL_PASS',
            '-keyalg', 'RSA', '-keysize', '2048', '-dname', 'CN=Lingda Disposable Save Lab',
            '-validity', '3650', '-noprompt', env=env)
    return store, env


def fixture(slot):
    data = sample(7 if slot == 'a' else 19)
    data.update(stardust=35 if slot == 'a' else 95, timeAcc=0)
    if slot == 'b':
        data['packs'].update(basic=15, sr=4)
        data['collected'] = {'test-local': '接收测试厂商'}
        data['dupe'] = {'test-local': 2}
    validate(json.dumps(data, ensure_ascii=False).encode())
    data.update(quietTold=1, brawlStats={'rounds': 3 if slot == 'a' else 8})
    return json.dumps(data, ensure_ascii=False).encode()


def attach(apk, dex, cert, points=False):
    web = ROOT/'web'
    allowed = {'.js', '.css', '.json', '.svg', '.jpg', '.png', '.webp', '.woff2', '.mp4', '.txt', '.md'}
    with zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        z.write(dex, 'classes.dex')
        z.write(cert, 'assets/card-save/'+PUBLIC)
        if points:
            z.writestr('assets/card-save/points-lab-v2', '2')
            z.writestr('assets/card-save/assigned-mock-v1', '1')
        for slot in ['a','b']:
            z.writestr('assets/card-save/slot-'+slot+'.json', fixture(slot))
        entry = (web/'index.html').read_text(encoding='utf-8')
        index = entry.index('<script src=')
        z.writestr('assets/web/index.html', entry[:index]+'<script src="lab-bootstrap.js"></script>\n'+entry[index:])
        z.write(LAB/'bootstrap.js', 'assets/web/lab-bootstrap.js')
        for group in ('css','js','seed','assets','vendor'):
            for file in sorted((web/group).rglob('*')):
                if not file.is_file() or file.suffix.lower() not in allowed:
                    continue
                if file.is_symlink() or web not in file.resolve().parents:
                    raise ValueError('Invalid web asset')
                z.write(file, 'assets/web/'+file.relative_to(web).as_posix())


def build(args, work):
    private = args.private_dir.resolve()
    if private == ROOT or ROOT in private.parents or private == args.out.resolve():
        raise ValueError('Place --private-dir outside the repository and delivery directory')
    private.mkdir(mode=0o700, parents=True, exist_ok=True)
    args.out.mkdir(parents=True, exist_ok=True)
    prefix = 'Lingda-Points-Lab-' if args.points_lab else 'Lingda-CardSave-Lab-'
    apk = args.out/(prefix+str(args.code)+'.apk')
    if apk.exists() or args.code < 1:
        raise ValueError('Use a new positive --code for a rebuild')
    bt, platform = args.toolchain/'build-tools', args.toolchain/'platform-35/android.jar'
    def tool(name):
        return bt/(name + ('.exe' if os.name == 'nt' else ''))

    cert = issue_local_cert(private)
    keystore, env = lab_signer(private)
    classes = work/'classes'
    classes.mkdir()
    run('javac', '--release', '8', '-encoding', 'UTF-8', '-classpath', platform, '-d', classes,
        JAVA/'Store.java', JAVA/'WebFiles.java', JAVA/'CardRestore.java', JAVA/'CardSaveNative.java',
        JAVA/'AssignedClient.java', JAVA/'StudioPreview.java',
        LAB/'SaveLabActivity.java')
    jar = work/'lab.jar'
    run('jar', 'cf', jar, '-C', classes, '.')
    run('java', '-cp', bt/'lib/d8.jar', 'com.android.tools.r8.D8', '--lib', platform,
        '--min-api', '28', '--output', work, jar)
    raw = work/'base.apk'
    package, manifest, version = PACKAGE, LAB/'AndroidManifest.xml', '1.1.8-lab.'
    if args.points_lab:
        package, version = 'app.modelhub.trial.pointslab', '1.1.8-points.'
        template = manifest.read_text(encoding='utf-8')
        manifest = work/'AndroidManifest.xml'
        manifest.write_text(template.replace(PACKAGE, package).replace('灵搭·存档测试','灵搭·积分试验'),encoding='utf-8')
    run(tool('aapt2'), 'link', '-I', platform, '--manifest', manifest,
        '--version-code', str(args.code), '--version-name', version+str(args.code), '-o', raw)
    attach(raw, work/'classes.dex', cert, args.points_lab)
    run(tool('zipalign'), '-p', '-f', '4', raw, work/'aligned.apk')
    signer = ['java', '-jar', bt/'lib/apksigner.jar']
    signed = work/'signed.apk'
    run(*signer, 'sign', '--ks', keystore, '--ks-key-alias', 'cardlab',
        '--ks-pass', 'env:LINGDA_CARD_LOCAL_PASS','--v4-signing-enabled', 'false',
        '--out', signed, work/'aligned.apk', env=env)
    run(*signer, 'verify', '--verbose', '--print-certs', signed)
    info = run(tool('aapt2'), 'dump', 'badging', signed, stdout=subprocess.PIPE).stdout.decode('utf-8')
    permissions = [s for s in info.splitlines() if s.startswith('uses-permission:')]
    if "package: name='"+package+"'" not in info or len(permissions)!=1 or 'android.permission.INTERNET' not in permissions[0]:
        raise ValueError('Unexpected package name or permissions')
    for line in info.splitlines():
        if line.startswith(('package:', 'uses-permission:', 'application-label:', 'launchable-activity:')):
            print(line)
    with zipfile.ZipFile(signed) as z:
        names = z.namelist()
        if (z.testzip() or len(names)!=len(set(names)) or
                any(k.endswith(('trial.bin','.key','.p12','.pass','.db','.sqlite3','.keystore')) for k in names)):
            raise ValueError('Unexpected file in lab APK')
        if any(('assets/card-save/'+flag in names) != args.points_lab for flag in ('points-lab-v2','assigned-mock-v1')):
            raise ValueError('Unexpected reward lab setting')
        for path in ['js/game.js', 'js/private-account.js','js/private-feed.js','js/registration.js','css/registration.css','js/card-backup.js',
                     'js/point-wallet.js','css/point-wallet.css',
                     'seed/card-save-v1.json', 'css/card-backup.css']:
            if z.read('assets/web/'+path) != (ROOT/'web'/path).read_bytes():
                raise ValueError('Game asset mismatch')
    with signed.open('rb') as f, apk.open('xb') as out:
        shutil.copyfileobj(f, out)
    print(apk.name, apk.stat().st_size, 'bytes', hashlib.sha256(apk.read_bytes()).hexdigest())


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--toolchain', required=True, type=Path)
    parser.add_argument('--private-dir', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--code', type=int, default=1)
    parser.add_argument('--points-lab', action='store_true', help='Enable only isolated synthetic point rewards')
    opts = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='lingda-isolated-cards-') as tmp:
        build(opts, Path(tmp))
