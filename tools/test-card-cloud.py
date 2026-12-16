"""Exercise the real local game UI with two disposable browsers and a real loopback vault."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import secrets
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'card_service'))
from server import running
from smoke import request, sample, expect
from storage import Vault
from archive import FIELDS

offline = runpy.run_path(str(ROOT / 'tools/test-offline.py'))
LAB = 'app.modelhub.trial.savelab'
URL = 'https://app.test/web/index.html'
BRIDGE = """
const oldWrite = Native.writeFile;
Native.writeFile = (k,v)=>(window.failWrite && k==='game.json' || window.failPreference && k==='settings.json') ? false : oldWrite(k,v);
window.clipCount=0;
Native.copy = Native.clipboard = ()=>++window.clipCount;
Object.defineProperty(navigator,'clipboard',{get(){++window.clipCount; throw Error('No clipboard in this lab');}});
window.CardSaveNative = {
  available:()=>true,
  foreground:()=>!window.testInBackground,
  withdrawalPending: user=>!!localStorage.getItem('pending-'+user),
  markWithdrawal: user=>{localStorage.setItem('pending-'+user,'1');return true},
  request:(id,action,n,body)=>window.labCall(action,n,body)
    .then(reply=>{
      if((action==='login'||action==='register') && reply.status===200)window.labUser=reply.account;
      if(action==='withdraw' && reply.status===200)localStorage.removeItem('pending-'+window.labUser);
      __cardBackupDone(id,JSON.stringify(reply));
    }),
  restoreCards:(raw,next)=>{
    if (window.failBackup || !Native.writeFile('game.json',next)) return false;
    return Native.writeFile('game-card-previous.json',raw);
  },
  hasPrevious:()=>!!Native.readFile('game-card-previous.json'),
  previous:()=>Native.readFile('game-card-previous.json')
};
"""


def fixture(level):
    state = sample(level)
    state.update(stardust=level*5, brawlStats={'rounds': level+2}, quietTold=1,
                 ach={f'tycoon-shop-{level}': 1}, earned={f'brawl-round-{level}': 1},
                 got={f'duel-local-{level}': 1}, memSeen={f'brawl-mem-{level}': 1})
    return state


class Client:
    def __init__(self, browser, port, out, level=0, narrow=False, package=LAB, bridge=True, cert=None, points=False, web_handler=None, assigned=False):
        self.port, self.out, self.cert = port, out, cert
        self.token, self.mode, self.errors, self.calls = None, '', [], []
        pg = self.pg = browser.new_page(viewport={'width': 320 if narrow else 390, 'height': 650 if narrow else 815},
                                       is_mobile=True, has_touch=True,
                                       reduced_motion='reduce' if narrow else 'no-preference')
        pg.set_default_timeout(6000)
        pg.set_default_navigation_timeout(30000)
        pg.on('pageerror', lambda ex: self.errors.append(str(ex)))
        pg.route('**/*', web_handler or offline['local_only'])
        pg.expose_function('labCall', self.transport)
        js = offline['SHIM'] + """
Native.trialBuild=()=>true;
Native.info=()=>JSON.stringify({version:'1.1.8',packageName:%s});
""" % json.dumps(package)
        if bridge:
            js += BRIDGE
            if points:
                js += "\nCardSaveNative.pointsLab=()=>true;\n"
            if assigned:
                js += "\nCardSaveNative.assignedAvailable=()=>true;\n"
        if level:
            js += """
if(!localStorage.getItem('game.json')) {
  localStorage.setItem('game.json',JSON.stringify(%s));
  localStorage.setItem('tycoon.json',JSON.stringify({day:72}));
}
""" % json.dumps(fixture(level))
        if web_handler:
            js += "\nwindow.LabNative=window.Native;\n"
        pg.add_init_script(js)
        pg.goto(URL, wait_until='domcontentloaded')
        pg.locator('#tabs [data-tab=game]').wait_for()
        if narrow:
            pg.evaluate("document.documentElement.dataset.theme='dark'")

    def transport(self, action, n, body):
        self.calls.append(action)
        if self.mode == 'offline':
            return {'status': 0, 'error': 'offline'}
        method, target = dict(login=('POST', '/v1/session'), logout=('DELETE', '/v1/session'),
                              register=('POST','/v1/register'), profileMeta=('GET','/v1/profile/meta'),
                              profileRead=('GET','/v1/profile'),profileUpload=('PUT','/v1/profile'),
                              stats=('GET','/v1/stats'),consent=('PUT','/v1/stats'),withdraw=('DELETE','/v1/stats'),
                              pulse=('POST','/v1/heartbeat'),catalog=('GET','/v1/catalog'),
                              reminder=('GET','/v1/reminder'),remind=('POST','/v1/reminder'),
                              finishReminder=('PUT','/v1/reminder'),
                              points=('GET','/v2/points'),pointSign=('POST','/v2/points/sign'),
                              pointGo=('POST','/v2/points/go'),
                              pointStart=('POST','/v2/points/start'),pointAnswer=('POST','/v2/points/answer'),
                              pointUse=('POST','/v2/points/use'),
                              pointHistory=('POST','/v2/points/history'),
                              read=('GET', '/v1/cards'), meta=('GET', '/v1/cards/meta'),
                              upload=('PUT', '/v1/cards'))[action]
        code, obj = request(self.port, method, target, None if action in ('login','register') else self.token,
                            body.encode() if body else None, n if action in ('upload','profileUpload') else None, cert=self.cert)
        if action in ('login','register'):
            self.token = obj.pop('token', None)
        if code == 401 or action == 'logout':
            self.token = None
        if action == 'catalog' and code == 200:
            if self.mode == 'damage':
                obj['payload'] += ' '
            if self.mode == 'wrong_signer':
                doc = json.loads(obj['payload'])
                doc['release']['signerSha256'] = 'f'*64
                obj['payload'] = json.dumps(doc)
                obj['sha256'] = hashlib.sha256(obj['payload'].encode()).hexdigest()
            if self.mode == 'old_generation':
                obj['generation'] -= 1
        if action == 'read' and self.mode == 'damage':
            obj['payload'] += ' '
        if action == 'profileRead' and self.mode == 'damage':
            obj['payload'] += ' '
        if action == 'profileRead' and self.mode == 'wrong_format':
            obj['payload'] = json.dumps(dict(json.loads(obj['payload']),apiKey='not-allowed'))
            obj['sha256'] = hashlib.sha256(obj['payload'].encode()).hexdigest()
        if action == 'read' and self.mode == 'wrong_format':
            changed = json.loads(obj['payload'])
            changed['counts'] = {}
            obj['payload'] = json.dumps(changed)
            obj['sha256'] = hashlib.sha256(obj['payload'].encode()).hexdigest()
        return dict(obj, status=code)

    def enter(self, available=True):
        self.pg.tap('#tabs [data-tab=game]')
        self.pg.tap('[data-launch=reward]')
        self.pg.wait_for_selector('[data-seg=reward].on')
        self.pg.wait_for_selector('[data-saveexp]')
        assert bool(self.pg.locator('[data-card-cloud]').count()) == available, self.errors
        if available:
            self.pg.tap('[data-card-cloud]')
            self.pg.wait_for_selector('#cardBackup')

    def login(self, user):
        self.pg.fill('#cardBackup [name=account]', user['account'])
        self.pg.fill('#cardBackup [name=password]', user['password'])
        self.pg.tap('[data-card-login]')
        self.idle()

    def idle(self):
        self.pg.wait_for_selector('.cs-status[aria-busy=false]', state='attached')
        assert not self.errors, self.errors

    def op(self, name):
        self.pg.tap('[data-card-op='+name+']')
        if name=='signUp':
            self.pg.wait_for_selector('main[data-route=register]')
        else:
            self.idle()

    def register(self,user,invite,nickname='云舟'):
        pg=self.pg
        for key,value in dict(user,invite=invite,nickname=nickname).items():
            pg.fill('main[data-route=register] [name='+key+']',value)
        pg.check('[name=terms]')
        pg.tap('[data-register]')
        self.idle()
        assert not pg.locator('.registration-page').count()
        assert pg.locator('.cs-nickname').inner_text()==nickname

    def status(self, phrase):
        actual = self.pg.inner_text('.cs-status')
        assert phrase in actual, (phrase, actual)

    def save(self, name='game.json'):
        return self.pg.evaluate('k=>JSON.parse(Native.readFile(k))', name)

    def photo(self, name):
        assert self.pg.evaluate("""()=>{
          const panel=document.querySelector('.cs-panel');
          return !document.querySelector('input[type=password][value]') &&
            (!panel || panel.scrollWidth<=panel.clientWidth+1) && document.documentElement.scrollWidth<=innerWidth;
        }""")
        if self.out:
            self.pg.wait_for_timeout(240)
            self.pg.screenshot(path=str(self.out/(name+'.png')))

    def close(self):
        assert not self.errors, self.errors
        assert self.pg.evaluate('!window.clipCount')
        self.pg.close()


def tests(browser, db, port, clock, out):
    user = dict(account='test-moon', password=secrets.token_hex(14))
    other = dict(account='test-light', password=secrets.token_hex(14))
    for u in [user, other]:
        db.add(**u)
    for package, bridge in [('app.modelhub', True), ('app.modelhub.trial', False)]:
        no = Client(browser, port, out, package=package, bridge=bridge)
        no.enter(False)
        assert not no.calls
        no.close()
    print('PASS public build and unprovisioned trial keep the original offline-only controls')

    a, b = Client(browser, port, out, 6), Client(browser, port, out, 19, True)
    a.enter()
    a.photo('01-login')
    a.pg.tap('[data-card-login]')
    a.status('test-')
    assert not a.calls
    a.mode = 'offline'
    a.login(user)
    a.status('未连接')
    a.mode = ''
    assert a.pg.evaluate('window.__onBack()')
    assert not a.pg.locator('#cardBackup').count()
    a.pg.tap('[data-card-cloud]')
    a.login(user)
    assert a.calls == ['login','login','meta']
    a.photo('02-first')
    a.op('first')
    a.status('第 1 版')
    content = json.loads(expect(request(port, 'GET','/v1/cards',a.token),200)['payload'])
    assert set(content) == FIELDS and content['level'] == 6
    assert all(x not in json.dumps(content) for x in ['brawl-', 'duel-', 'tycoon-', 'brawlStats', 'quietTold'])
    print('PASS real navigation, no login required, offline returns safely, first manual upload, card fields only')

    b.enter()
    b.login(user)
    b.op('preview')
    assert b.pg.locator('.cs-summary strong').all_text_contents() == ['Lv. 19','Lv. 6']
    b.photo('03-preview-narrow-dark')
    b.op('restore')
    b.op('cancel')
    assert b.save()['level'] == 19 and b.save('game-card-previous.json') is None
    for name in ['failBackup', 'failWrite']:
        b.pg.evaluate('k=>{window[k]=true}', name)
        b.op('restore')
        b.op('commit')
        b.status('写入失败')
        assert b.save()['level'] == 19
        b.pg.evaluate('k=>{window[k]=false}', name)
        b.op('preview')
    b.op('restore')
    b.photo('04-confirm')
    b.op('commit')
    b.status('恢复完成')
    b.photo('05-applied')
    assert b.save('game-card-previous.json')['level'] == 19
    got = b.save()
    assert got['level'] == 6 and got['stardust'] == 30
    for field in ('brawlStats','quietTold'):
        assert got[field] == fixture(19)[field], field
    # Rendering the reward tab also records newly attained card achievements.
    for field in ('got','ach','earned','memSeen'):
        assert got[field] == {**content[field], **fixture(19)[field]}, field
    assert b.save('tycoon.json') == {'day':72}
    for secret in [user['password'], b.token]:
        assert not b.pg.evaluate('s=>JSON.stringify(localStorage).includes(s)', secret)
    b.op('logout')
    b.pg.reload(wait_until='domcontentloaded')
    b.enter()
    assert b.save()['level'] == 6 and b.pg.locator('[data-card-login]').count()
    b.mode = 'offline'
    b.op('previous')
    b.op('restore')
    b.pg.evaluate('window.failWrite=true')
    b.op('commit')
    b.status('写入失败')
    assert b.save()['level'] == 6 and b.save('game-card-previous.json')['level'] == 19, 'failed undo lost its source'
    b.pg.evaluate('window.failWrite=false')
    b.op('previous')
    b.op('restore')
    b.op('commit')
    b.status('恢复完成')
    assert b.save()['level'] == 19 and b.save('game-card-previous.json')['level'] == 6
    b.mode = ''
    print('PASS compare, cancel, backup failure, write failure, commit, other games preserved, reload, failed undo and offline undo')

    b.login(other)
    assert b.pg.locator('[data-card-op=first]').count()
    b.op('logout')
    b.login(user)
    for mode, text in [('damage','摘要不符'),('wrong_format','格式不兼容')]:
        b.mode = mode
        b.op('preview')
        b.status(text)
        assert b.save()['level'] == 19 and not b.pg.locator('[data-card-op=restore]').count()
        b.mode = ''
        if b.pg.locator('[data-card-op=refresh]').count():
            b.op('refresh')
    b.op('preview')
    b.op('upload')
    a.op('preview')
    a.op('upload')
    a.op('put')
    a.status('第 2 版')
    b.op('put')
    b.status('新版本')
    assert b.save()['level'] == 19
    b.op('refresh')
    b.op('preview')
    b.op('restore')
    a.op('preview')
    a.op('upload')
    a.op('put')
    b.op('commit')
    b.status('新版本')
    assert b.save()['level'] == 19
    b.op('refresh')
    b.op('preview')
    b.op('restore')
    b.pg.evaluate('Game.grantPacks({basic:1})')
    b.op('commit')
    b.status('本机进度有变化')
    assert b.save()['level'] == 19
    b.op('preview')
    b.op('restore')
    db.revoke(user['account'])
    b.op('commit')
    b.status('被撤销')
    assert b.save()['level'] == 19 and b.pg.locator('[data-card-login]').count()
    b.login(user)
    clock[0] += db.ttl + 1
    b.op('preview')
    b.status('已过期')
    assert not b.pg.locator('.cs-summary').count()
    print('PASS second account, bad digest, bad schema, stale upload and restore, local change, revocation, expiry')
    a.close()
    b.close()

    new = Client(browser, port, out)
    new.enter()
    new.login(other)
    new.op('first')
    new.status('第 1 版')
    assert json.loads(expect(request(port, 'GET','/v1/cards',new.token),200)['payload'])['drawn']==0
    new.close()
    print('PASS fresh installation, 320px dark/reduced-motion and 390px light, no clipboard or persisted credentials')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run without -O')
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='card-e2e-') as temp, sync_playwright() as pw:
        now = [int(time.time())]
        vault = Vault(Path(temp)/'test.db',clock=lambda:now[0])
        vault.init()
        with running(vault) as local_port:
            chrome = pw.chromium.launch()
            try:
                tests(chrome, vault, local_port, now, args.out)
            finally:
                chrome.close()
