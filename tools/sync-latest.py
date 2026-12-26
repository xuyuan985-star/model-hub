# 生成 latest.json（仅发版时由 build-apk.sh 在 RELEASE=1 下调用）。
# 用法：python tools/sync-latest.py <apk路径> <版本号> <仓库根>
# 仅在同一个包上沿用原有发布说明，以免同名版本沿用旧的下载地址及文件校验值。
import json, os, sys, datetime, runpy
from pathlib import Path
from apk_delta import digest, generate, identify, public_tag, PUBLIC, REPO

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
        if old.get('version') == ver and old.get('notes') and old.get('sha256') == digest(Path(apk)):
            notes = old['notes']
    except Exception:
        pass

target = Path(apk)
if target.name != 'modelhub.apk':
    raise SystemExit('Expected a public modelhub.apk')
runpy.run_path(str(Path(__file__).with_name("app-assets.py")))["check_public"](target)
bases = [Path(s) for s in os.environ.get('APK_DELTA_BASE', '').split(os.pathsep) if s]
tools = os.environ.get('ANDROID_BUILD_TOOLS')
if bases:
    doc = generate(bases, target, target.parent / 'delta', tools, notes=notes, channel=PUBLIC)
else:
    doc = identify(target, tools)
    tag = public_tag(doc['version'], doc['versionCode'])
    doc.update(tag=tag, apkName='modelhub.apk', apkUrl=REPO + tag + '/modelhub.apk',
               publishedAt=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
               notes=notes)
    if old.get('sha256') == doc['sha256'] and old.get('tag') == tag and old.get('patches'):
        doc['patches'] = old['patches']
if doc['packageName'] != PUBLIC or doc['version'] != ver:
    raise SystemExit('Expected a public APK matching VERSION')
with open(path + '.tmp', 'w', encoding='utf-8', newline='\n') as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write('\n')
os.replace(path + '.tmp', path)
print('[latest] %s size=%d sha256=%s' % (ver, doc['size'], doc['sha256']))
