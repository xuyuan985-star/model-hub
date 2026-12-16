"""Regenerate official App plugin metadata and the offline APK snapshot."""
import argparse
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--check', action='store_true', help='Fail on stale metadata without writing files')
check = parser.parse_args().check


def sync(path, data):
    if check:
        if not path.exists() or json.loads(path.read_text('utf-8')) != data:
            raise SystemExit(f'Stale catalog: {path}. Run python tools/sync-app-plugins.py')
    else:
        path.write_bytes((json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode('utf-8'))


index = root / 'plugins/index.json'
catalog = json.loads(index.read_text('utf-8'))
bundle = {}
fields = ('id', 'name', 'version', 'author', 'description', 'category', 'minApp', 'maxApp', 'demo')
for row in catalog['plugins']:
    path = row['path']
    mod = json.loads((root / path).read_text('utf-8'))
    if mod['id'] != row['id'] or mod['id'] in bundle:
        raise SystemExit(f'Duplicate or mismatched id in {path}')
    bundle[mod['id']] = mod
    row.clear()
    row.update({k: mod[k] for k in fields if k in mod}, path=path)

sync(index, catalog)
sync(root / 'web/seed/app-plugins.json', bundle)
