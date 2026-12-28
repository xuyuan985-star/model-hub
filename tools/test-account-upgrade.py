"""Upgrade and roll back a disposable account database created by the last shipped version."""
import argparse
import io
import json
from pathlib import Path
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = '''
import json
import sys
from pathlib import Path
from account_server import AccountVault

state = json.load(sys.stdin)
db = Path(state['path'])
account = AccountVault(db)
account.init()
name = 'migration_user'
secret = state['password']
stage = state['stage']
if stage == 'legacy':
    first = account.register(dict(account=name, password=secret, invite=account.issue(),
                                  nickname='migration', termsVersion='account-v1'))
    state['session'] = first['token']
    account.configure('https://example.invalid/v1','fixture/only',state['provider'],1,phone_tools=True)
    state['binding'] = account.current(first['token'])['access']['binding']
token = state['session']
identity = account.current(token)
assert identity['nickname'] == 'migration' and identity['account'] == name
route = account.current(token,True)['access']
assert route['credential'] == state['provider'] and route['binding'] == state['binding']
assert route['phoneTools'] and state['provider'] not in str(identity)
assert account.login(name,secret)['account'] == name
if stage in ('upgrade','restored','missing','mismatch'):
    import phone_binding as phones
    number = '+12025550146'
    if stage == 'upgrade':
        assert phones.mode(account) == 'sms' and not identity['phone']
        sent=[]
        account.send_phone_code=lambda dest,code:sent.append((dest,code))
        phones.change(account,token,dict(phoneAction='send',forAccount=name,number=number,password=secret))
        assert len(sent)==1 and sent[0][0]==number
        phones.change(account,token,dict(phoneAction='bind',forAccount=name,number=number,code=sent[0][1]))
    assert account.current(token)['phone'] == dict(verified=True,tail='0146')
    if stage in ('missing','mismatch'):
        assert not phones.mode(account)
        try:
            account.login(number,secret)
        except phones.Problem as e:
            assert e.status==401
        else:
            raise AssertionError('Login without the original key')
    else:
        assert account.login(number,secret)['account'] == name
with account.connection() as conn:
    assert conn.execute('PRAGMA quick_check').fetchall()[0][0]=='ok'
    assert not conn.execute('PRAGMA foreign_key_check').fetchall()
print(json.dumps({k:state[k] for k in ('session','binding')}))
'''


def run(directory, state, stage):
    response = subprocess.run([sys.executable, '-BEs', '-c', SAMPLE], cwd=directory,
                              input=json.dumps(dict(state,stage=stage)).encode('ascii'),
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
    if response.returncode:
        print(response.stderr.decode('utf-8', errors='replace')[-950:], file=sys.stderr)
        raise RuntimeError('Migration stage failed: '+stage)
    state.update(json.loads(response.stdout))
    print('PASS',stage,'account, password, existing session, invite API, integrity')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--from-tag',default='v1.1.14')
    args=parser.parse_args()
    import re
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+',args.from_tag):
        parser.error('Expected a release tag')
    code=subprocess.check_output(['git','archive','--format=zip','refs/tags/'+args.from_tag,'card_service',
                                  'web/seed/card-save-v1.json','web/seed/brawl.json',
                                  'web/js/brawl-engine.js','web/js/duel-data.js','web/js/duel.js'],cwd=ROOT)
    with tempfile.TemporaryDirectory(prefix='lingda-upgrade-') as work:
        root=Path(work)
        legacy=root/'legacy'
        legacy.mkdir()
        with zipfile.ZipFile(io.BytesIO(code)) as archive:
            for entry in archive.namelist():
                path=Path(entry)
                if (path.parent==Path('card_service') and path.suffix in ('.py','.cjs') or
                        path.parent in (Path('web/seed'), Path('web/js'))):
                    (legacy/path.name).write_bytes(archive.read(entry))
        current=ROOT/'card_service'
        db=root/'accounts.sqlite3'
        state=dict(path=str(db),password=secrets.token_urlsafe(21),provider=secrets.token_urlsafe(25))
        run(legacy,state,'legacy')
        with sqlite3.connect(db) as source, sqlite3.connect(root/'before.db') as backup:
            source.backup(backup)
            assert backup.execute('PRAGMA quick_check').fetchall()==[('ok',)]
        source.close()
        backup.close()
        (root/'phone-mode').write_text('sms\n',encoding='ascii')
        run(current,state,'upgrade')
        run(legacy,state,'rollback')
        run(current,state,'restored')
        key=Path(str(db)+'.phone-key')
        original=key.read_bytes()
        key.rename(root/'retained.key')
        run(current,state,'missing')
        assert not key.exists()
        key.write_bytes(secrets.token_bytes(32))
        key.chmod(0o600)
        run(current,state,'mismatch')
        key.write_bytes(original)
        run(current,state,'restored')
        run(legacy,dict(state,path=str(root/'before.db')),'backup')
        print('PASS prior-version SQLite backup, code rollback, phone key recovery')


if __name__=='__main__':
    main()
