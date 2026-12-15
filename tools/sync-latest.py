# 生成 latest.json（仅发版时由 build-apk.sh 在 RELEASE=1 下调用）。
# 用法：python tools/sync-latest.py <apk路径> <版本号> <仓库根>
# 版本号、大小、sha256 都取自本次构建产物；发布说明沿用旧文件里同版本的内容，换版本时写占位，发版前补。
import hashlib, json, os, sys, datetime

apk, ver, root = sys.argv[1], sys.argv[2], sys.argv[3]
path = os.path.join(root, 'latest.json')
notes = '模型行情 v%s\n\n（发版前手动补充发布说明）' % ver
if os.path.exists(path):
    try:
        old = json.load(open(path, encoding='utf-8'))
        if old.get('version') == ver and old.get('notes'):
            notes = old['notes']
    except Exception:
        pass

with open(apk, 'rb') as f:
    data = f.read()
doc = {
    'version': ver,
    'tag': 'v' + ver,
    'apkName': 'modelhub.apk',
    'apkUrl': 'https://github.com/xuyuan985-star/model-hub/releases/download/v%s/modelhub.apk' % ver,
    'size': len(data),
    'sha256': hashlib.sha256(data).hexdigest(),
    'publishedAt': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    'notes': notes,
}
with open(path, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('[latest] %s size=%d sha256=%s' % (ver, doc['size'], doc['sha256']))
