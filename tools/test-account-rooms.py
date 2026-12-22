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
    page.on('pageerror',lambda e:errors.append(e.stack or str(e)))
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
    assert page.evaluate("""()=>Array.from(document.querySelectorAll('dialog[open],.room-match'))
      .every(el=>el.scrollWidth<=el.clientWidth+2)""")


def ready(box):
    box.locator('[data-refresh]:enabled').wait_for()


def quit_match(page,concede=False):
    page.locator('.room-match [data-rm=menu]:visible').first.tap()
    if concede:
        page.tap('.rm-options [data-rm=leave]')
        page.tap('.rm-options [data-rm=confirm]')
    else:
        page.tap('.rm-options [data-rm=exit]')
        ready(page.locator('dialog.friend-room'))


def return_lobby(page):
    page.tap('.room-match [data-rm=exit]')
    ready(page.locator('dialog.friend-room'))


def friendship(host,guest,vault,out,right,accept):
    if not host.locator('details[open]').count():
        host.locator('summary').first.tap()
    host.get_by_label('好友账号').fill('bravo')
    host.locator('[data-request]').tap()
    host.get_by_text('等待同意 · @bravo').wait_for()
    assert not host.locator('[data-invite]').count()
    guest.locator('[data-refresh]').tap()
    response=guest.locator('[data-incoming]').get_by_text('同意' if accept else '拒绝',exact=True)
    response.wait_for()
    response.scroll_into_view_if_needed()
    capture(out,right,'friend-accept' if accept else 'friend-decline')
    response.tap()
    guest.get_by_text('已添加好友' if accept else '已拒绝申请',exact=True).wait_for()
    host.locator('[data-refresh]').tap()
    ready(host)
    with vault.connection() as db:
        assert [r[0] for r in db.execute('SELECT state FROM friendships')]==(['friends'] if accept else [])
    assert host.locator('.room-picker button').count()==int(accept)
    if accept: assert '@bravo' in host.locator('.room-picker').inner_text()
    host.locator('summary').first.tap()


def code_only(pages,boxes,vault):
    host,guest=boxes
    host.locator('[data-create]').tap()
    code=host.locator('.rm-wait strong').inner_text()
    assert len(code)==6 and code.isascii() and code.isdecimal()
    host.get_by_text('复制房间号').tap()
    host.get_by_text('已复制').wait_for()
    number=guest.get_by_label('房间号',exact=True)
    number.fill('ABC1?!')
    assert number.input_value()=='1'
    guest.locator('.friend-join button').tap()
    guest.get_by_text('请输入 6 位数字房间号').wait_for()
    number.fill(code)
    guest.locator('.friend-join button').tap()
    for i,page in enumerate(pages):
        page.wait_for_selector(f'#bfArena.room-match[data-seat="{i}"][data-room="{code}"]')
    with vault.connection() as db:
        assert not db.execute('SELECT 1 FROM friendships').fetchone()
    quit_match(pages[0],True)
    for page in pages:
        page.locator('.bf-result',has_text='认输').wait_for()
        return_lobby(page)
    print('PASS code only, six digit validation, automatic entry and resignation')


def room_row(vault,code):
    with vault.connection() as db:
        r=db.execute('SELECT * FROM rooms WHERE code=?',(code,)).fetchone()
        assert r
        return dict(r),json.loads(r['view'])


def wait_rev(pages,code,rev):
    for i,page in enumerate(pages):
        page.wait_for_selector(f'.room-match[data-rev="{rev}"][data-seat="{i}"][data-room="{code}"]',timeout=12000)


def lost(page,rev,out,name):
    page.wait_for_selector('.room-match.rm-disconnected')
    capture(out,page,name+'-lost')
    page.locator('.room-match [data-rm=menu]:visible').first.tap()
    page.wait_for_selector(f'.room-match[data-rev="{rev}"]')
    assert DisconnectAfterCommit.drop is None


def landscape_brawl(page,out,name):
    original=page.viewport_size
    for w,h in ((568,320),(770,324),(896,414)):
        page.set_viewport_size(dict(width=w,height=h))
        page.wait_for_function('w=>Math.abs(innerWidth-w)<2',arg=w)
        page.wait_for_timeout(90)
        capture(out,page,f'brawl-{name}-{w}')
        overflow=page.evaluate("""()=>{
          const arena=document.querySelector('#bfArena.room-match');
          const parts=arena.querySelectorAll('header,.bf-roster section,.bf-note,.bf-stage canvas,.bf-pick,.bf-submit [data-bf=single],.bf-result button');
          return [...parts].filter(el=>el.getClientRects().length).filter(el=>{
            const r=el.getBoundingClientRect();
            return r.y < -1 || r.bottom > innerHeight+1 || r.x < -1 || r.right > innerWidth+1;
          }).map(el=>[el.className,el.getBoundingClientRect().toJSON()]);
        }""")
        assert not overflow, (w,h,overflow)
    page.set_viewport_size(original)


def brawl(pages,code,vault,out,clock):
    for i,page in enumerate(pages):
        view=page.locator('#bfArena.room-match')
        assert view.locator('.bf-pick').count()==6
        view.locator('[data-pick="'+str(i*3)+'"]').tap()
        capture(out,page,'brawl-pick-'+str(i))
        if i:landscape_brawl(page,out,'selection')
        if not i: DisconnectAfterCommit.drop='move'
        view.locator('[data-bf=single]:enabled').tap()
        if not i:
            lost(page,2,out,'brawl')
            wait_rev(pages,code,2)
            assert pages[1].locator('.bf-slots [data-slot="0"] img[data-id]').count()==0
    wait_rev(pages,code,3)
    row,state=room_row(vault,code)
    assert row['phase']=='fighting' and state['picks']==[0,3]
    for page in pages:
        assert page.locator('.bf-stage canvas').count()==1
        assert page.locator('.bf-result').is_hidden()
    capture(out,pages[1],'brawl-countdown')
    clock[0]+=5
    for page in pages:
        page.wait_for_function("document.querySelector('.room-match .bf-time').textContent>='00:01'",timeout=9500)
        capture(out,page,'brawl-arena')
    landscape_brawl(pages[1],out,'fight')
    # Re-enter during the fight and catch up to server time, never restart at frame 0.
    quit_match(pages[0])
    pages[0].locator('[data-rooms] .room-row',has_text=code).get_by_text('回到对局').tap()
    pages[0].wait_for_function("document.querySelector('.room-match .bf-time')?.textContent>='00:01'")
    clock[0]+=1+state['frames']//30
    wait_rev(pages,code,4)
    assert all(page.locator('.bf-result').is_visible() for page in pages)
    landscape_brawl(pages[1],out,'end')
    assert [page.inner_text('.bf-result div:first-of-type') for page in pages].count(
        pages[0].inner_text('.bf-result div:first-of-type'))==2
    for page in pages:
        assert page.locator('.bf-roster small').all_inner_texts()==[
            '已出局' if not u['units'][0]['hp'] else str(u['units'][0]['hp'])+' / '+str(u['units'][0]['max'])
            for u in state['teams']]
    print('PASS real 30 Hz brawl canvas, concealed picks, countdown, reconnect,',state['frames'],'frames')


def duel(pages,code,vault,out):
    seen=set()
    baseline=DisconnectAfterCommit.moves
    for rev in range(1,181):
        row,state=room_row(vault,code)
        assert row['rev']==rev and len(json.loads(row['moves']))==rev-1
        assert DisconnectAfterCommit.moves==baseline+rev-1
        if row['phase']=='finished':
            wait_rev(pages,code,rev)
            assert {'reroll','switch','act','card','lock','tune','keep','end'}<=seen,seen
            print('PASS both duel seats,',rev-1,'moves, ended with',state['winner'],sorted(seen))
            return
        seat=state['turn']
        page=pages[seat]
        view=page.locator('.room-match')
        page.wait_for_selector(f'.room-match[data-rev="{rev}"][data-turn="{seat}"]',timeout=12000)
        assert view.locator('.dl-table .dl-ch').count()==6
        check=page.evaluate("""()=>Duel.state().sides.map(p=>[p.chars.map(c=>[c.name,c.hp,c.energy]),p.hand,p.dice])""")
        for n,(heroes,hand,dice) in enumerate(check):
            side=seat^n
            assert heroes==[[u['name'],u['hp'],u['energy']] for u in state['teams'][side]['units']]
            if n==0:assert hand==state['private'][side]['hand'] and dice==state['private'][side]['dice']
            else:assert all(x is None for x in hand+dice)
        moves=state['choices']
        kinds={a['type'] for a in moves}
        def tap(name):
            view.locator('[data-dl='+name+']:enabled').first.tap()
        if rev==1:
            assert check[0][0][0][0]==page.evaluate('DuelData.CAST['+str(7 if seat==0 else 3)+'].name')
            capture(out,page,'duel-dice')
        if rev==3:DisconnectAfterCommit.drop='move'
        if 'keep' in kinds:
            if 'reroll' in kinds and 'reroll' not in seen:
                tap('die');tap('reroll');seen.add('reroll')
            else:
                tap('keep');seen.add('keep')
        elif kinds=={'switch'}:
            tap('switch');seen.add('replacement')
        elif 'lock' in kinds and 'unlock' not in seen:
            capture(out,page,'duel-board')
            tap('lock');seen.add('unlock' if 'lock' in seen else 'lock')
        elif 'tune' in kinds and 'tune' not in seen:
            tap('card');tap('tune');seen.add('tune')
        elif 'card' in kinds and 'card' not in seen:
            view.locator('.dl-card[data-ready=true]').first.tap()
            capture(out,page,'duel-card')
            tap('play')
            if view.locator('[data-dl=target]').count():tap('target')
            seen.add('card')
        elif 'switch' in kinds and 'switch' not in seen:
            tap('switch');seen.add('switch')
        elif 'act' in kinds:
            view.locator('[data-dl=act]:enabled').last.tap()
            seen.add('act')
        else:
            tap('end');seen.add('end')
        if rev==3:
            lost(page,4,out,'duel')
            quit_match(page)
            page.locator('[data-rooms] .room-row',has_text=code).get_by_text('回到对局').tap()
        page.wait_for_selector(f'.room-match[data-rev="{rev+1}"]',timeout=12000)
        if rev%10==0:print('duel',rev,'committed via AccountClient',flush=True)
    raise AssertionError('duel did not end')


def score(pages,code,vault,game,out):
    row,state=room_row(vault,code)
    assert row['phase']=='finished'
    with vault.connection() as db:
        r=db.execute('SELECT * FROM arena_sessions WHERE code=?',(code,)).fetchone()
        assert r['score0']+r['score1']==2000
        assert r['reason']=='victory'
    for i,page in enumerate(pages):
        result=page.locator('.room-match [data-rm=exit]').locator('..')
        capture(out,page,game+'-result-'+str(i))
        expected='平局' if state['winner']==-1 else '胜利' if state['winner']==i else '落败'
        assert expected in result.inner_text() and str(r['score'+str(i)]) in result.inner_text()
        if game=='brawl':
            assert page.locator('.room-match .bf-note').inner_text() == '本场已计入排位战绩'
        return_lobby(page)
        page.locator('.rm-past summary').tap()
        page.locator('[data-history] .room-row',has_text=code).get_by_text('看结算').tap()
        result.wait_for()
        assert expected in result.inner_text()
        if game=='brawl':
            assert '正在确认' not in page.locator('.room-match').inner_text()
        return_lobby(page)
        assert str(r['score'+str(i)]) in page.locator('.rm-standing').inner_text()
    with vault.connection() as db:
        assert db.execute('SELECT SUM(wins+losses+draws) FROM arena_ratings WHERE game=?',(game,)).fetchone()[0]==(4 if game=='brawl' else 2)

def exercise(browser,clients,vault,clock,out):
    errors=[]
    a,b,old=clients
    bad=scene(browser,old,errors)
    version=CAPABILITIES.pop('roomArena')
    try:
        assert old('status')['ok']
        ob=open_game(bad,'brawl')
        ob.get_by_text('尚未开通游戏内排位',exact=False).wait_for()
        assert not ob.locator('[data-create]').count()
    finally:
        CAPABILITIES['roomArena']=version
    ob.get_by_text('重新加载').tap()
    ready(ob)
    bad.close()
    print('PASS legacy service safely gated')
    pages=[scene(browser,c,errors) for c in (a,b)]
    left,right=pages
    def saves():
        return [page.evaluate("['game.json','duel.json'].map(k=>Native.readFile(k))") for page in pages]
    try:
        # Migrate the old solo save before comparing the exact payload.
        for page in pages:
            page.wait_for_function("JSON.parse(Native.readFile('game.json')).packs",timeout=22000)
        for game in ('brawl','duel'):
            boxes=[open_game(page,game) for page in pages]
            host,guest=boxes
            for box in boxes: ready(box)
            before=saves()
            if game=='brawl':
                friendship(host,guest,vault,out,right,False)
                code_only(pages,boxes,vault)
                friendship(host,guest,vault,out,right,True)
                print('PASS friend rejection and acceptance via account service')
            else:
                host.locator('.rm-team [data-slot="0"]').tap()
                host.locator('[data-hero="7"]').tap()
                host.locator('.rm-deck').tap()
            capture(out,left,game+'-lobby')
            if game=='duel':
                DisconnectAfterCommit.drop='create'
                host.locator('[data-invite]').tap()
                host.get_by_text('连接未确认',exact=False).wait_for()
            host.locator('[data-invite]').tap()
            code=host.locator('.rm-wait strong').inner_text()
            assert len(code)==6 and code.isdecimal()
            with vault.connection() as db:
                assert db.execute("SELECT count(*) FROM rooms WHERE game=? AND phase='waiting'",(game,)).fetchone()[0]==1
            capture(out,left,game+'-created')
            guest.locator('[data-refresh]').tap()
            invite=guest.get_by_text('应战',exact=True)
            invite.wait_for()
            assert 'alpha' in guest.locator('[data-invites]').inner_text()
            capture(out,right,game+'-invite')
            joins=right.evaluate("operations.filter(op=>op==='join').length")
            if game=='duel':DisconnectAfterCommit.drop='join'
            invite.tap()
            if game=='duel':
                guest.get_by_text('重连',exact=True).tap()
            wait_rev(pages,code,1)
            assert right.evaluate("operations.filter(op=>op==='join').length")==joins+1
            if game=='brawl':
                brawl(pages,code,vault,out,clock)
                previous=code
            else:duel(pages,code,vault,out)
            score(pages,code,vault,game,out)
            if game=='duel':
                guest.get_by_label('房间号',exact=True).fill(previous)
                guest.locator('.friend-join button').tap()
                guest.get_by_text('对应游戏',exact=False).wait_for()
                for box in boxes:box.locator('[data-queue]').tap()
                left.wait_for_selector('.duel.room-match')
                right.wait_for_selector('.duel.room-match')
                assert left.get_attribute('.room-match','data-room')==right.get_attribute('.room-match','data-room')
                clock[0]+=91
                for page in pages:
                    page.locator('.dl-result',has_text='超时').wait_for(timeout=10000)
                    return_lobby(page)
                clock[0]+=901
                host.get_by_label('房间号',exact=True).fill(code)
                host.locator('.friend-join button').tap()
                host.get_by_text('房间已过期',exact=False).wait_for()
                right.evaluate("window.scope='other-session'")
                guest.locator('[data-refresh]').tap()
                guest.get_by_text('登录状态已更换',exact=False).wait_for()
                assert not guest.locator('input').count()
            assert before==saves(),'local game state changed during ranked match'
            for page in pages:
                assert page.evaluate('__onBack()')
                assert page.locator('[data-bf=friends]:visible,[data-dl=friends]:visible').count()==1
                assert page.evaluate('__onBack()')
                page.locator('.lib-start').wait_for()
            print('PASS',game,'game menus, room, invite, recovery, scoring, exit, unchanged solo save')
        assert not errors,errors
        last=a('roomSession')['scope']
        assert a('logout')['ok']
        assert a('rooms',json.dumps(dict(op='inbox',game='duel',scope=last)))['error']=='session_expired'
    except Exception:
        print('JS exceptions:',errors)
        for i,p in enumerate(pages):
            if out:p.screenshot(path=out/f'error-{i}.png')
            print('visible:',p.locator('dialog[open],.room-match').all_inner_texts()[-1:][0][:450] if p.locator('dialog[open],.room-match').count() else 'library')
        raise
    finally:
        for page in pages:page.close()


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
