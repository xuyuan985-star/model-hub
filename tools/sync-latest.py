# 生成 latest.json（仅发版时由 build-apk.sh 在 RELEASE=1 下调用）。
# 用法：python tools/sync-latest.py <apk路径> <版本号> <仓库根>
# 版本号、大小、sha256 都取自本次构建产物；发布说明沿用旧文件里同版本的内容，换版本时写占位，发版前补。
import json, os, sys, datetime, zipfile
from pathlib import Path
from apk_delta import digest, generate, PUBLIC

apk, ver, root = sys.argv[1], sys.argv[2], sys.argv[3]
path = os.path.join(root, 'latest.json')
notes = '灵搭 v%s\n\n（发版前手动补充发布说明）' % ver
old = {}
if os.path.exists(path):
    try:
        with open(path, encoding='utf-8') as f:
            old = json.load(f)
        if not isinstance(old, dict):
            old = {}
        if old.get('version') == ver and old.get('notes'):
            notes = old['notes']
    except Exception:
        pass

target = Path(apk)
if target.name != 'modelhub.apk':
    raise SystemExit('Expected a public modelhub.apk')
with zipfile.ZipFile(target) as signed:
    if 'assets/trial.bin' in signed.namelist():
        raise SystemExit('Refusing trial assets in public metadata')
bases = [Path(s) for s in os.environ.get('APK_DELTA_BASE', '').split(os.pathsep) if s]
doc = {
    'version': ver,
    'tag': 'v' + ver,
    'apkName': 'modelhub.apk',
    'apkUrl': 'https://github.com/xuyuan985-star/model-hub/releases/download/v%s/modelhub.apk' % ver,
    'size': target.stat().st_size,
    'sha256': digest(target),
    'publishedAt': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    'notes': notes,
}
if bases:
    doc = generate(bases, target, target.parent / 'delta', os.environ.get('ANDROID_BUILD_TOOLS'),
                   notes=notes, channel=PUBLIC)
    if doc['version'] != ver:
        raise SystemExit('VERSION does not match the signed target')
elif old.get('sha256') == doc['sha256'] and old.get('version') == ver and old.get('patches'):
    doc = old
with open(path + '.tmp', 'w', encoding='utf-8', newline='\n') as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write('\n')
os.replace(path + '.tmp', path)
print('[latest] %s size=%d sha256=%s' % (ver, doc['size'], doc['sha256']))
