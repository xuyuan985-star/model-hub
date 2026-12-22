"""Network-free checks. Verify per-board scheduling, pinned fallback and material content."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import runpy
import tempfile
from unittest.mock import patch
import pyarrow as pa
import pyarrow.parquet as pq

here = Path(__file__).resolve().parent
refresh = runpy.run_path(str(here/'refresh-boards.py'))
arena = runpy.run_path(str(here/'build-arena.py'))
now = 1797573000000
due = refresh['due']
doc = {'data':{'models':[1], 'CNY':7}, 'fetchedAt':now-6*3600000}
assert due('arena',doc,now) and not due('fx',doc,now)
assert due('aa',{},now) and due('aa',dict(doc,fetchedAt=now+1),now)

def fake_source(publish, score):
    tables = {}
    manifest = dict(sha='a'*40,siblings=[])
    for table in arena['TABLES']:
        rows = []
        for cat in (['overall','chat','code','work'] if table=='agent_capability' else ['overall']):
            for i in range(22):
                r = dict(leaderboard_publish_date=publish, model_name=f'sample-{i}',category=cat,
                         index_score=score-i, rank=i+1, score=0.5,cost_per_task_p50=1,
                         output_tokens_per_task_p50=100)
                rows.extend([dict(r,leaderboard_publish_date='2025-01-01',index_score=1),r])
        buf = io.BytesIO()
        pq.write_table(pa.Table.from_pylist(rows),buf)
        path = table+'/latest-00000-of-00001.parquet'
        tables[path] = buf.getvalue()
        manifest['siblings'].append(dict(rfilename=path,lfs=dict(sha256=hashlib.sha256(tables[path]).hexdigest())))

    def fetch(url):
        if '/api/' in url:
            return json.dumps(manifest).encode()
        assert '/resolve/'+manifest['sha']+'/' in url
        if url.startswith(arena['HOSTS'][0]):
            return b'bad digest'
        return tables[url.split(manifest['sha']+'/')[1]]
    return fetch


with tempfile.TemporaryDirectory() as tmp:
    dest=Path(tmp)/'arena.json'
    def build(day, score):
        with patch.dict(arena['main'].__globals__, OUT=str(dest), fetch=fake_source(day,score)):
            with contextlib.redirect_stdout(io.StringIO()):
                arena['main']()
        return dest.read_bytes()
    initial=build('2026-01-02',1300)
    assert json.loads(initial)['data']['models'][0]['idx']==1300
    assert initial==build('2026-01-03',1300)
    try:
        build('2026-01-01',1400)
    except ValueError as error:
        assert 'regressed' in str(error)
    else:
        raise AssertionError('stale update accepted')
    assert dest.read_bytes()==initial
    assert json.loads(build('2026-01-04',1400))['data']['models'][0]['idx']==1400
print('PASS independent timers, pinned mirror fallback, latest rows, no timestamp-only updates, rollback rejection')
