"""Game menu -> registration bridge -> real JVM AccountClient -> local HTTPS AccountAPI."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import runpy
import secrets
import socket
import subprocess
import tempfile
import time
import zipfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
login = runpy.run_path(str(ROOT/'tools/test-account-login.py'))
from account_server import AccountAPI, AccountVault, CAPABILITIES
from lab_tls import issue_local_cert, PRIVATE
from server import tls_context, running


class DisconnectAfterCommit(AccountAPI):
    """Only the local test server drops a TLS connection after a specific write."""
    drop = None
    moves = 0

    def body(self, limit):
        data = super().body(limit)
        if self.path == '/v1/rooms':
            self.op = json.loads(data)['op']
            if self.op == 'move':
                type(self).moves += 1
        return data

    def reply(self, status, value):
        if status == 200 and self.drop and getattr(self, 'op', None) == self.drop:
            type(self).drop = None
            self.close_connection = True
            self.connection.shutdown(socket.SHUT_RDWR)
            return
        super().reply(status, value)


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
            __accountDone(id,JSON.stringify(r));
          });
          return true;
        };
        localStorage.setItem('game.json',JSON.stringify({level:19,starter:1,timePending:6,quietTold:1}));
        localStorage.setItem('duel.json',JSON.stringify({win:7,lose:4,draw:1,bursts:2}));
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


def ready(box):
    box.locator('[data-refresh]:enabled').wait_for()


def leave(box):
    box.get_by_text('‹ 房间列表',exact=True).tap()
    ready(box)


def friendship(host,guest,vault,out,right,accept):
    if not host.locator('details[open]').count():
        host.locator('summary').tap()
    host.get_by_label('好友账号').fill('bravo')
    host.locator('[data-request]').tap()
    host.get_by_text('等待同意 · @bravo').wait_for()
    assert host.locator('[data-invite]').is_disabled()
    guest.locator('[data-refresh]').tap()
    response=guest.locator('[data-incoming]').get_by_text('同意' if accept else '拒绝',exact=True)
    response.wait_for()
    response.scroll_into_view_if_needed()
    capture(out,right,'friend-accept' if accept else 'friend-decline')
    response.tap()
    guest.get_by_text('已添加好友。' if accept else '已拒绝申请。',exact=True).wait_for()
    host.locator('[data-refresh]').tap()
    ready(host)
    with vault.connection() as db:
        assert [r[0] for r in db.execute('SELECT state FROM friendships')]==(['friends'] if accept else [])
    assert host.locator('.room-picker button').count()==int(accept)
    if accept: assert host.locator('.room-picker button').inner_text()=='@bravo'
    host.locator('summary').tap()


def code_only(host,guest,vault):
    host.locator('[data-create]').tap()
    host.get_by_text('房间已创建',exact=False).wait_for()
    ready(host)
    code=host.get_by_label('房间码',exact=True).input_value()
    guest.get_by_label('房间码',exact=True).fill(code.upper())
    guest.get_by_text('加入房间',exact=True).tap()
    guest.locator('.room-match[data-seat="1"][data-room="'+code+'"]').wait_for()
    host.locator('.friend-join [type=button]').tap()
    host.locator('.room-match[data-seat="0"][data-room="'+code+'"]').wait_for()
    with vault.connection() as db:
        assert not db.execute('SELECT 1 FROM friendships').fetchone()
    for box in (host,guest):leave(box)
    print('PASS nonfriends entered a code-only room without creating a friendship')


def play(game,code,pages,boxes,vault,out):
    views=[box.locator('.room-match') for box in boxes]
    def count(page):
        return page.evaluate("operations.filter(op=>op==='move').length")
    baseline=sum(map(count,pages))
    assert DisconnectAfterCommit.moves==baseline
    def check(rev):
        for i,view in enumerate(views):
            if int(view.get_attribute('data-rev'))<rev:
                view.locator('.rm-head button:enabled',has_text='重连').tap()
            boxes[i].locator(f'.room-match[data-rev="{rev}"][data-seat="{i}"][data-room="{code}"]').wait_for()
        for key in ('data-turn','data-phase'):
            assert views[0].get_attribute(key)==views[1].get_attribute(key)
        done=views[0].get_attribute('data-phase')=='finished'
        selector='.rm-state' if done or game=='duel' else '.rm-title'
        board=[v.locator(selector).inner_text() for v in views]
        assert board[0]==board[1],board
        with vault.connection() as db:
            row=db.execute('SELECT rev,phase,moves,view FROM rooms WHERE code=?',(code,)).fetchone()
            assert row['rev']==rev and len(json.loads(row['moves']))==rev-1
            assert sum(map(count,pages))==baseline+rev-1
            assert DisconnectAfterCommit.moves==baseline+rev-1
            assert row['phase']==views[0].get_attribute('data-phase')
            state=json.loads(row['view'])
        if done:
            assert views[0].locator('.rm-log').inner_text()==views[1].locator('.rm-log').inner_text()
            result=[v.locator('.rm-result').inner_text() for v in views]
            assert result[0]==result[1] and ['房主获胜','客方获胜','平局'][state['winner']] in result[0]
            assert not any(v.locator('[data-move]').count() for v in views)
            print('PASS',game,'v'+str(rev),rev-1,'actions, same final board,',result[0],flush=True)
            return None
        turn=state['turn']
        assert views[turn].get_attribute('data-turn')==str(turn)
        assert not views[1-turn].locator('[data-move]').count()
        return turn

    turn=check(1)
    seen=set()
    for rev in range(1,151):
        view,page,box=views[turn],pages[turn],boxes[turn]
        if turn not in seen:
            capture(out,page,game+'-turn-'+str(turn))
            seen.add(turn)
        if game=='brawl':
            action=view.locator('[data-move=lock]').nth(2*turn)
        else:
            attacks=view.locator('[data-move=act]')
            action=attacks.last if attacks.count() else view.locator('[data-move=end]')
            if rev==1 and view.locator('[data-move=card]').count():
                action=view.locator('[data-move=card]').first
            if rev==2 and view.locator('[data-move=switch]').count():
                action=view.locator('[data-move=switch]').first
        lost=rev==(1 if game=='brawl' else 3)
        if lost:DisconnectAfterCommit.drop='move'
        label=action.inner_text()
        action.tap()
        if lost:
            view.locator('.rm-status',has_text='连接未确认').wait_for()
            assert DisconnectAfterCommit.drop is None
            assert not view.locator('[data-move]:enabled').count()
            capture(out,page,game+'-reply-lost')
            view.get_by_text('重连',exact=True).tap()
            box.locator(f'.room-match[data-rev="{rev+1}"]').wait_for()
            leave(box)
            box.locator('[data-rooms] .room-row',has_text=code).get_by_text('回到房间').tap()
        box.locator(f'.room-match[data-rev="{rev+1}"]').wait_for()
        if game=='brawl' and rev==1:
            boxes[1].locator('.room-match[data-rev="2"]').wait_for(timeout=8000)
            print('PASS waiting guest automatically received the next turn')
        turn=check(rev+1)
        print(game,rev,'->',rev+1,label,'TLS cut after commit, resumed and reopened once' if lost else '',flush=True)
        if turn is None:break
    else:raise AssertionError('no settlement')
    assert seen=={0,1}
    for page,role in zip(pages,('host','guest')):
        capture(out,page,game+'-final-'+role)
    if game=='brawl':
        views[0].get_by_text('战斗回放',exact=True).tap()
        views[0].locator('.rm-arena img').first.wait_for()
        assert views[0].locator('.rm-arena img').count()==2
        capture(out,pages[0],'brawl-replay')
        views[0].get_by_text('收起回放',exact=True).tap()
    for box in boxes:
        leave(box)
        box.locator('[data-rooms] .room-row',has_text=code).get_by_text('查看结算').tap()
        box.locator('.rm-result').wait_for()
    assert check(rev+1) is None
    for box in boxes:leave(box)


def exercise(browser, clients, vault, clock, out):
    errors=[]
    a,b,old = clients
    bad=scene(browser,old,errors)
    version=CAPABILITIES.pop('friendMatches')  # Earlier lobby-only account service.
    try:
        assert old('status')['ok']
        ob=open_game(bad,'brawl')
        ob.get_by_text('当前账号服务还不支持',exact=False).wait_for()
        assert not ob.locator('[data-create]').count()
    finally:
        CAPABILITIES['friendMatches']=version
    ob.get_by_text('重新加载').tap()
    ob.locator('[data-create]').wait_for()
    bad.close()
    left,right=[scene(browser,c,errors) for c in (a,b)]
    # The idle 15 s autosave fills in missing fields in this legacy fixture.
    # Take the exact baseline after migration, without ignoring any save fields.
    for page in (left,right):
        page.wait_for_function("JSON.parse(Native.readFile('game.json')).packs",timeout=22000)
        assert page.evaluate("JSON.parse(Native.readFile('game.json')).level===19")
    for game in ('brawl','duel'):
        host,guest=[open_game(page,game) for page in (left,right)]
        host.locator('[data-refresh]').wait_for()
        guest.locator('[data-refresh]').wait_for()
        pages,boxes=(left,right),(host,guest)
        def saves():
            return [page.evaluate("['game.json','duel.json'].map(k=>Native.readFile(k))") for page in pages]
        before=saves()
        if game=='brawl':
            friendship(host,guest,vault,out,right,False)
            code_only(host,guest,vault)
            friendship(host,guest,vault,out,right,True)
            print('PASS fresh request, rejection, second request and acceptance via account service')
        assert host.locator('[data-invite]').is_disabled()
        creates=left.evaluate("operations.filter(op=>op==='create').length")
        host.locator('.room-picker button').tap()
        assert creates==left.evaluate("operations.filter(op=>op==='create').length")
        capture(out,left,game+'-pick')
        if game=='duel':
            DisconnectAfterCommit.drop='create'
            host.locator('[data-invite]').tap()
            host.get_by_text('未确认结果',exact=False).wait_for()
        host.locator('[data-invite]').tap()
        host.get_by_text('房间已创建',exact=False).wait_for()
        ready(host)
        code=host.get_by_label('房间码',exact=True).input_value()
        assert len(code)==12
        with vault.connection() as db:
            assert db.execute('SELECT count(*) FROM rooms WHERE game=?',(game,)).fetchone()[0]==(2 if game=='brawl' else 1)
        capture(out,left,game+'-created')
        guest.locator('[data-refresh]').tap()
        invite=guest.get_by_text('接受邀请',exact=True)
        invite.wait_for()
        assert 'alpha' in guest.locator('[data-invites]').inner_text()
        capture(out,right,game+'-invitation')
        joins=right.evaluate("operations.filter(op=>op==='join').length")
        if game=='duel':
            DisconnectAfterCommit.drop='join'
        invite.tap()
        if game=='duel':
            guest.get_by_text('连接未确认',exact=False).wait_for()
            guest.locator('.friend-join [type=button]').tap()
        guest.locator('.room-match').wait_for()
        host.locator('.friend-join [type=button]').tap()
        host.locator('.room-match').wait_for()
        assert right.evaluate("operations.filter(op=>op==='join').length")==joins+1
        play(game,code,pages,boxes,vault,out)
        if game=='brawl':
            previous=code
        else:
            guest.get_by_label('房间码',exact=True).fill(previous)
            guest.get_by_text('加入房间',exact=True).tap()
            guest.get_by_text('房间属于另一款游戏',exact=False).wait_for()
            clock[0]+=901
            host.get_by_label('房间码',exact=True).fill(code)
            host.get_by_text('加入房间',exact=True).tap()
            host.get_by_text('房间已过期',exact=False).wait_for()
            right.evaluate("window.scope='other-session'")
            guest.locator('[data-refresh]').tap()
            guest.get_by_text('登录状态已更换',exact=False).wait_for()
            assert not guest.locator('input').count()
        assert before==saves()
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
    with running(vault,tls=tls_context(cert,work/PRIVATE),handler=DisconnectAfterCommit) as port, sync_playwright() as p, contextlib.ExitStack() as stack:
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
