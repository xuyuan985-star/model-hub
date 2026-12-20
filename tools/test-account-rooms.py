"""Game menu -> registration bridge -> real JVM AccountClient -> local HTTPS AccountAPI."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import runpy
import secrets
import subprocess
import tempfile
import time
import zipfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
login = runpy.run_path(str(ROOT/'tools/test-account-login.py'))
from account_server import AccountVault, CAPABILITIES, running_accounts
from lab_tls import issue_local_cert, PRIVATE
from server import tls_context


def scene(browser, rpc, errors):
    page = browser.new_page(viewport={'width':360,'height':760},reduced_motion='reduce',is_mobile=True,has_touch=True)
    page.set_default_timeout(6000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*', login['offline']['local_only'])
    page.expose_function('accountRpc',rpc)
    scope = rpc('roomSession')['scope']
    page.add_init_script(login['offline']['SHIM']+'window.scope='+json.dumps(scope)+';'+"""
        window.operations=[];
        Native.info=()=>JSON.stringify({packageName:'app.modelhub'});
        Native.accountConfigured=()=>true;
        Native.accountSaved=()=>!!window.scope;
        Native.roomSession=()=>window.scope;
        Native.accountRequest=(id,op,raw)=>{
          if(op==='rooms')operations.push(JSON.parse(raw).op);
          accountRpc(op,raw).then(r=>{
            if(!r.saved)window.scope='';
            delete r.saved;
            if(window.drop && op==='rooms' && JSON.parse(raw).op===window.drop){
              r={error:'offline'};window.drop=null;
            }
            __accountDone(id,JSON.stringify(r));
          });
          return true;
        };
        localStorage.setItem('game.json',JSON.stringify({level:19,starter:1,timePending:6,quietTold:1}));
    """)
    page.goto('https://app.test/web/index.html',wait_until='networkidle')
    page.tap('[data-tab=game]')
    assert not page.locator('.lib-room-pilot').count()
    return page


def open_game(page,game):
    page.tap('[data-launch='+game+']')
    if game=='duel':
        page.set_viewport_size({'width':770,'height':360})
    page.tap('[data-'+('bf' if game=='brawl' else 'dl')+'=friends]')
    return page.locator('dialog.friend-room')


def capture(out,page,name):
    if out:
        page.screenshot(path=out/(name+'.png'))
    assert page.evaluate("""()=>{
        const el=document.querySelector('dialog');
        return el.scrollWidth<=el.clientWidth+1;
    }""")


def exercise(browser, clients, vault, clock, out):
    errors=[]
    a,b,old = clients
    bad=scene(browser,old,errors)
    version=CAPABILITIES.pop('friendRooms')
    try:
        assert old('status')['ok']
        ob=open_game(bad,'brawl')
        ob.get_by_text('当前账号服务还不支持',exact=False).wait_for()
        assert not ob.locator('[data-create]').count()
    finally:
        CAPABILITIES['friendRooms']=version
    ob.get_by_text('重新加载').tap()
    ob.locator('[data-create]').wait_for()
    bad.close()
    left,right=[scene(browser,c,errors) for c in (a,b)]
    for game in ('brawl','duel'):
        host,guest=[open_game(page,game) for page in (left,right)]
        host.locator('[data-refresh]').wait_for()
        guest.locator('[data-refresh]').wait_for()
        before=[page.evaluate("Native.readFile('game.json')") for page in (left,right)]
        if game=='brawl':
            host.locator('summary').tap()
            host.get_by_label('好友账号').fill('bravo')
            host.locator('[data-request]').tap()
            host.get_by_text('等待同意 · @bravo').wait_for()
            assert host.locator('[data-invite]').is_disabled()
            guest.locator('[data-refresh]').tap()
            guest.get_by_text('同意',exact=True).tap()
            guest.locator('.room-picker button').wait_for()
            host.locator('[data-refresh]').tap()
            host.locator('.room-picker button').wait_for()
            host.locator('summary').tap()
        assert host.locator('[data-invite]').is_disabled()
        host.locator('.room-picker button').tap()
        if game=='brawl': assert left.evaluate("!operations.includes('create')")
        capture(out,left,game+'-pick')
        host.locator('[data-invite]').tap()
        host.get_by_text('房间已创建',exact=False).wait_for()
        host.locator('[data-rooms] button').wait_for()
        code=host.get_by_label('房间码',exact=True).input_value()
        assert len(code)==12
        capture(out,left,game+'-created')
        guest.locator('[data-refresh]').tap()
        invite=guest.get_by_text('接受邀请',exact=True)
        invite.wait_for()
        assert 'alpha' in guest.locator('[data-invites]').inner_text()
        capture(out,right,game+'-invitation')
        if game=='duel':
            right.evaluate("window.drop='join'")
        invite.tap()
        if game=='duel':
            guest.get_by_text('连接未确认',exact=False).wait_for()
            guest.get_by_text('重连',exact=True).tap()
        guest.get_by_text('房间已连接',exact=False).wait_for()
        assert guest.get_by_label('房间码',exact=True).input_value()==code
        host.get_by_text('重连',exact=True).tap()
        host.get_by_text('房间已连接',exact=False).wait_for()
        guest.locator('[data-rooms] button').first.wait_for()
        assert not invite.count()
        capture(out,right,game+'-joined')
        assert right.evaluate("operations.filter(op=>op==='join').length")==(1 if game=='brawl' else 2)
        if game=='duel':
            right.evaluate("window.drop='create'")
            guest.locator('[data-create]').tap()
            guest.get_by_text('未确认结果',exact=False).wait_for()
        guest.locator('[data-create]').tap()
        guest.get_by_text('房间已创建',exact=False).wait_for()
        guest.locator('[data-rooms] button').nth(1).wait_for()
        free=guest.get_by_label('房间码',exact=True).input_value()
        with vault.connection() as db:
            assert db.execute('SELECT count(*) FROM rooms WHERE game=?',(game,)).fetchone()[0]==2
        host.get_by_label('房间码',exact=True).fill(free.upper())
        host.get_by_text('加入房间',exact=True).tap()
        host.get_by_text('房间已连接',exact=False).wait_for()
        assert host.get_by_label('房间码',exact=True).input_value().lower()==free
        if game=='brawl':
            previous=free
        else:
            guest.get_by_label('房间码',exact=True).fill(previous)
            guest.get_by_text('加入房间',exact=True).tap()
            guest.get_by_text('房间属于另一款游戏',exact=False).wait_for()
            clock[0]+=901
            host.get_by_text('重连',exact=True).tap()
            host.get_by_text('房间已过期',exact=False).wait_for()
            right.evaluate("window.scope='other-session'")
            guest.locator('[data-refresh]').tap()
            guest.get_by_text('登录状态已更换',exact=False).wait_for()
            assert not guest.locator('input').count()
        assert before==[page.evaluate("Native.readFile('game.json')") for page in (left,right)]
        for page in (left,right):
            assert page.evaluate('__onBack()')
            assert page.get_by_text('和好友对战',exact=True).last.is_visible()
            assert page.evaluate('__onBack()')
            page.locator('.lib-start').wait_for()
        print('PASS',game,'menu, invite, acceptance, same room, refresh, back, unchanged local save',flush=True)
    assert not errors,errors
    last=a('roomSession')['scope']
    assert a('logout')['ok']
    assert a('rooms',json.dumps(dict(op='inbox',game='duel',scope=last)))['error']=='session_expired'
    for page in (left,right):page.close()


def test(args,work):
    if args.apk:
        with zipfile.ZipFile(args.apk) as apk:
            for name in apk.namelist():
                if not name.startswith('assets/web/'):continue
                path=Path(name[7:])
                target=(work/path).resolve()
                assert (work/'web') in target.parents and (ROOT/'web') in (ROOT/path).resolve().parents
                target.parent.mkdir(parents=True,exist_ok=True)
                content=apk.read(name)
                assert content==(ROOT/path).read_bytes(),name
                target.write_bytes(content)
        login['offline']['local_only'].__globals__['WEB']=work/'web'
        print('Using verified web assets extracted from the APK')
    src=ROOT/'android/src/app/modelhub'
    cp=os.pathsep.join(str(x) for x in [work,args.json_jar,*args.reader.glob('*.jar')])
    subprocess.run(['javac','--release','8','-encoding','UTF-8','-d',work,'-cp',cp,
                    src/'phone/core/PhoneJson.java',src/'phone/core/PhoneToolCatalog.java',
                    src/'AssignedPhone.java',src/'AccountClient.java',ROOT/'tools/AccountClientTest.java'],check=True)
    clock=[int(time.time())]
    vault=AccountVault(work/'rooms.sqlite',ttl=3600,clock=lambda:clock[0])
    vault.init()
    cert=issue_local_cert(work)
    with running_accounts(vault,tls=tls_context(cert,work/PRIVATE)) as port, sync_playwright() as p, contextlib.ExitStack() as stack:
        clients=[]
        for name in ('alpha','bravo','legacy'):
            folder=work/name
            folder.mkdir()
            client=stack.enter_context(login['driver'](cp,folder,port,cert))
            clients.append(client)
            data=dict(account=name,nickname=name,password=secrets.token_urlsafe(18),termsVersion='account-v1',invite='')
            assert client('register',json.dumps(data))['ok']
        assert clients[0]('rooms',json.dumps(dict(op='inbox',game='duel',scope='stale')))['error']=='account_changed'
        browser=p.chromium.launch()
        exercise(browser,clients,vault,clock,args.out)
        browser.close()
        print('PASS old capability, code join, cross-game denial, lost response, expiry, logout and scope checks')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reader',type=Path,required=True)
    parser.add_argument('--json-jar',type=Path,required=True)
    parser.add_argument('--out',type=Path)
    parser.add_argument('--apk',type=Path)
    args=parser.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        test(args,Path(tmp))
