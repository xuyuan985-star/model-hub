"""Exercise the released v1 card service and this checkout's candidate on an ephemeral DB."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import runpy
import secrets
import subprocess
import sys
import tarfile
import tempfile

from private_bundle import make_bundle

PREVIOUS = '74f21df714b3a8302ad1796e9ff2de4b9779a321f5c8632aa01c294229a9be0a'
RELEASE = 'lingda-card-lab'


def extract(path, target, *, old=False):
    """Do not execute a caller-defined archive. Only accept the two known inputs."""
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 1024 * 1024:
        raise ValueError('Expected a local code-only service archive')
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if old:
        if digest != PREVIOUS:
            raise ValueError('Expected original v1 archive')
    else:
        spec = runpy.run_path(str(Path(__file__).with_name('package-card-service.py')))
        root = spec['ROOT']
        paths = {name: root/'card_service'/name for name in spec['FILES']}
        paths['card-save-v1.json'] = root/'web/seed/card-save-v1.json'
        _, expected = make_bundle(RELEASE, paths)
    target.mkdir()
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as bundle:
        items = bundle.getmembers()
        if not old and sorted(x.name for x in items) != sorted(RELEASE+'/'+k for k in expected):
            raise ValueError('Candidate members differ from the source inventory')
        if sum(m.size for m in items) > 1024*1024:
            raise ValueError('Unexpected package size')
        for item in items:
            name = item.name.split('/')[-1]
            if not item.isfile() or item.name != RELEASE+'/'+name or name in ('', '.', '..') or '\\' in name:
                raise ValueError('Expected flat regular files')
            content = bundle.extractfile(item).read()
            if not old and content != expected[name]:
                raise ValueError('Candidate does not match checkout')
            with (target/name).open('xb') as fd:
                fd.write(content)
    print('Verified', target.name, digest, flush=True)


# Run each version in a fresh interpreter. Do not carry imported modules or sessions
# across a restart, print account material, or accept paths to an existing database.
STEP = r"""
import json
from pathlib import Path
import sys
from smoke import request, expect, sample
from server import running
from storage import Vault

data = json.load(sys.stdin)
account, newcomer, stage = data['old'], data['new'], data['step']
db = Vault(Path('..')/'throwaway.sqlite3')
db.init()
if stage == 0:
    db.add(**account)
profile = {'currency':'CNY','theme':'dark','textModel':'glm-5.4'}
cards, prefs = '/v1/cards', '/v1/profile'
with running(db) as port:
    signed = expect(request(port, 'POST', '/v1/session', data=account), 200)
    token = signed['token']
    def call(method, path, body=None, rev=None, code=200, auth=token):
        return expect(request(port, method, path, auth, body, rev), code)
    def check(path, revision, expected):
        got = call('GET', path)
        assert got['revision'] == revision and json.loads(got['payload']) == expected
    if stage == 0:
        assert call('PUT', cards, sample(7), 0)['revision'] == 1
        check(cards, 1, sample(7))
    elif stage == 1:
        check(cards, 1, sample(7))
        assert not signed['stats']['granted'] and db.users()['online'] == 0
        assert call('PUT', prefs, profile, 0)['revision'] == 1
        assert call('PUT', cards, sample(9), 1)['revision'] == 2
        second = call('POST', '/v1/register', dict(newcomer, invite=db.issue(), nickname='小舟', termsVersion='test-terms-v1'), auth=None)
        assert not second['stats']['here']
        assert call('GET', cards, auth=second['token'])['revision'] == 0
        call('DELETE', '/v1/session', auth=second['token'])
    elif stage == 2:
        check(cards, 2, sample(9))
        call('GET', prefs, code=404)
        call('PUT', cards, sample(7), 1, code=409)
        assert call('PUT', cards, sample(12), 2)['revision'] == 3
        check(cards, 3, sample(12))
        other = call('POST', '/v1/session', newcomer, auth=None)['token']
        assert call('GET', cards, auth=other)['revision'] == 0
        call('DELETE', '/v1/session', auth=other)
    else:
        check(cards, 3, sample(12))
        check(prefs, 1, profile)
        call('PUT', cards, sample(9), 2, 409)
        assert db.users()['online'] == 0 and db.users()['total'] == 2
        assert not signed['stats']['granted']
        with db.connection() as con:
            assert con.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
            assert not con.execute('PRAGMA foreign_key_check').fetchone()
            assert not con.execute('SELECT * FROM stats_sessions').fetchone()
    call('DELETE','/v1/session')
    call('GET', cards, code=401)
"""


def run(previous, current):
    if not __debug__:
        raise RuntimeError('Run without -O')
    def fake():
        return dict(account='test-'+secrets.token_hex(7), password=secrets.token_urlsafe(24))
    with tempfile.TemporaryDirectory(prefix='lingda-rollback-') as folder:
        old, new = Path(folder)/'previous', Path(folder)/'current'
        extract(previous, old, old=True)
        extract(current, new)
        assert (old/'lingda-card-lab.service').read_bytes() == (new/'lingda-card-lab.service').read_bytes()
        account, other = fake(), fake()
        phases = [
            (old, 'v1 creates Lv.7 rev 1'),
            (new, 'v2 reads Lv.7, writes Lv.9 rev 2, profile and second account with no consent'),
            (old, 'v1 reads Lv.9, rejects stale, writes Lv.12 rev 3, accounts isolated'),
            (new, 'v2 reads Lv.12 and previous preferences, stale rejected, zero activity, SQLite checks OK')
        ]
        for step, (cwd, label) in enumerate(phases):
            body = json.dumps(dict(step=step, old=account, new=other)).encode('utf8')
            subprocess.run([sys.executable, '-BEs', '-c', STEP], input=body,
                           cwd=cwd, check=True, timeout=75)
            print('PASS', label, flush=True)


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--previous', type=Path, required=True)
    args.add_argument('--current', type=Path, required=True)
    opts = args.parse_args()
    run(opts.previous, opts.current)
