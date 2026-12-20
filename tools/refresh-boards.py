"""Run each due source independently. No staging, committing or publishing here."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
BOARDS = ('aa', 'prices', 'fx', 'aa_providers', 'aa_t2i', 'aa_t2v', 'cn_bench', 'arena')


def due(board, doc, now):
    data = doc.get('data')
    field = {'aa':'models','arena':'models','prices':'providers','fx':'CNY'}.get(board,'rows')
    if not isinstance(data,dict) or not data.get(field):
        return True
    stamp = doc.get('fetchedAt')
    return (type(stamp) not in (int, float) or not doc.get('data') or
            not 0 <= now - stamp < (5 if board == 'arena' else 20) * 3600000)


def main():
    for board in BOARDS:
        path = ROOT/'web'/'seed'/(board+'.json')
        try:
            doc = json.loads(path.read_bytes())
        except (OSError, ValueError):
            doc = {}
        if os.getenv('FORCE_REFRESH') != 'true' and isinstance(doc, dict) and not due(board, doc, time.time()*1000):
            print(board, 'fresh')
            continue
        cmd = {'arena': [sys.executable, 'tools/build-arena.py'],
               'cn_bench': ['node', 'tools/build-cn-bench.mjs']}.get(board, ['node', 'tools/build-seed.mjs', board])
        try:
            subprocess.run(cmd, cwd=ROOT, timeout=240, check=True)
        except (subprocess.SubprocessError, OSError) as err:
            print(f'::warning::{board} refresh failed: {err}')


if __name__ == '__main__':
    main()
