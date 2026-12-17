"""Real browser login and management against a disposable pilot database only."""
from pathlib import Path
import argparse
import secrets
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'card_service'))
from admin import TITLE, HOST
from archive import Problem
from features import STATS_VERSION
from smoke_admin import console, basic
from storage import Vault


def exercise(target):
    with tempfile.TemporaryDirectory(prefix='lingda-admin-ui-') as folder, sync_playwright() as pw:
        now = [int(time.time())]
        db = Vault(Path(folder)/'v.sqlite3',clock=lambda:now[0])
        db.init()
        if target:
            target.mkdir(exist_ok=True,parents=True)
        password = secrets.token_urlsafe(22)
        accounts,keys=[],[]
        for tag,display in [('river','江舟'),('cedar','青杉'),('april','四月晴'),('cloud','云朵')]:
            a = dict(account='test-'+tag,password=secrets.token_urlsafe(19))
            session = db.register(dict(a,invite=db.issue(),nickname=display,termsVersion='test-terms-v1'))
            accounts.append(a)
            keys.append(session['token'])
        selected=keys[0]
        device2 = db.login(**accounts[0])['token']
        consent = dict(version=STATS_VERSION,revision=1)
        for key in [selected,device2,keys[2]]:
            db.stats(key,'join',consent)
            db.stats(key,'pulse',consent)
        browser = pw.chromium.launch()
        with console(db, password, manage=True, demo=True) as server:
            origin = 'http://'+HOST+':'+str(server.server_port)
            guest = browser.new_context()
            assert guest.request.get(origin+'/').status == 401
            bearer={'Authorization':'Bearer '+selected}
            assert guest.request.get(origin+'/v1/users',headers=bearer).status == 401
            h={'Origin':origin,'X-Lingda-Operator':'1'}
            for route in ['users','invite','account','retract']:
                reply=guest.request.post(origin+'/operator/'+route,headers=dict(h,**bearer),data={})
                assert reply.status == 401 and accounts[0]['account'] not in reply.text()
            guest.close()
            print('PASS app bearer cannot access the console, dashboard or write operations')
            for width in (1200,390,320):
                ctx = browser.new_context(viewport={'width':width,'height':880},reduced_motion='reduce',
                                          color_scheme='dark' if width==320 else 'light')
                page=ctx.new_page()
                page.set_default_timeout(5000)
                errors=[];calls=[]
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.on('request',lambda r:calls.append(r.url))
                page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
                def snap(name):
                    if target:page.screenshot(path=str(target/(name+'.png')),full_page=True)
                def find(q):
                    page.fill('#search',q)
                    with page.expect_response(origin+'/operator/users'):page.press('#search','Enter')
                    page.locator('#directory:not([aria-busy])').wait_for()
                def refresh():
                    page.wait_for_timeout(1050)
                    with page.expect_response(origin+'/operator/users'):page.click('#refresh')
                    page.locator('#directory:not([aria-busy])').wait_for()
                def edit(name):
                    page.get_by_role('button',name=name,exact=True).click()
                    page.get_by_role('button',name='确认'+name,exact=True).click()
                    page.wait_for_selector('dialog',state='hidden')
                assert page.goto(origin+'/').status==401
                assert 'test-river' not in page.content()
                if width==1200:
                    snap('login')
                    page.fill('#password',secrets.token_urlsafe(20))
                    page.click('button')
                    assert '不正确' in page.inner_text('[role=alert]')
                page.fill('#password',password)
                page.click('button')
                page.wait_for_selector('#total')
                assert page.url==origin+'/operator/' and TITLE in page.inner_text('body')
                assert page.inner_text('#total')=='4' and page.inner_text('#online')=='2'
                assert page.inner_text('#enabled')=='4' and page.inner_text('#disabled')=='0'
                assert page.locator('tbody tr').count()==4 and '未统计' in page.inner_text('tbody')
                assert 'Free' in page.inner_text('tbody') and 'test-cedar' in page.inner_text('tbody')
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                assert page.evaluate('!localStorage.length&&!sessionStorage.length&&!document.cookie')
                assert not any(secret in page.content() or secret in str(calls) for secret in [password,selected,device2])
                snap('console-'+str(width))
                find('青杉');assert page.locator('tbody tr').count()==1
                find('test-riv');assert '江舟' in page.inner_text('tbody')
                find('#4');assert '云朵' in page.inner_text('tbody')
                find('%_');assert '未找到' in page.inner_text('tbody')
                find('')
                count=calls.count(origin+'/operator/users')
                page.evaluate('''()=>{for(let i=0;i<8;i++)document.querySelector("#refresh").click()}''')
                page.locator('#directory:not([aria-busy])').wait_for()
                assert calls.count(origin+'/operator/users')==count+1
                r=page.goto(origin+'/operator/?limit=3')
                assert r.status==200 and page.locator('tbody tr').count()==3
                page.click('#next');page.get_by_text("2 / 2",exact=True).wait_for()
                assert page.locator('tbody tr').count()==1
                page.click('#prev');page.get_by_text("1 / 2",exact=True).wait_for()
                assert page.locator('tbody tr').count()==3
                if width==1200:
                    api=ctx.request
                    for headers in [{},{'Origin':origin},{**h,'Origin':'http://localhost.invalid'},
                                    dict(h,Authorization=basic(password))]:
                        assert api.post(origin+'/operator/invite',headers=headers,data={}).status in (401,403)
                    assert api.post(origin+'/operator/account',headers=h,data={
                        'owner':2,'revision':0,'change':'tier','value':'Go'}).status==400
                    assert api.post(origin+'/operator/account',headers=h,data={
                        'owner':2,'revision':0,'change':'enabled','value':'0'}).status==400
                    page.click('#invite')
                    page.get_by_text('生成邀请码',exact=True).click()
                    code=page.inner_text('code')
                    assert code.startswith('LD-')
                    page.click('#close')
                    assert code not in page.content() and code not in str(calls)
                    page.click('#invite');edit('撤销')
                    assert not db.open_invites()
                    try:db.register(dict(accounts[2],account='test-fresh',nickname='过期',termsVersion='test-terms-v1',invite=code))
                    except Problem as e:assert e.code=='invalid_invite'
                    else:raise AssertionError('revoked invite accepted')
                    def manage_second():
                        page.locator('tbody tr').nth(1).get_by_role('button',name='管理').click()
                    manage_second()
                    snap('manage')
                    page.select_option('dialog select','Plus');edit('调整档位')
                    assert 'Plus' in page.inner_text('tbody')
                    assert api.post(origin+'/operator/account',headers=h,data={
                        'owner':2,'revision':0,'change':'enabled','value':False}).status==409
                    manage_second()
                    page.select_option('dialog select','base');edit('调整档位')
                    assert 'Plus' not in page.inner_text('tbody')
                    manage_second();edit('停用账号')
                    assert page.inner_text('#disabled')=='1'
                    for action in [lambda:db.login(**accounts[1]),lambda:db.stats(keys[1])]:
                        try:action()
                        except Problem as e:assert e.status==401
                        else:raise AssertionError('disabled account has access')
                    manage_second();edit('启用账号')
                    assert db.login(**accounts[1])['token']!=keys[1]
                    try:db.stats(keys[1])
                    except Problem as e:assert e.status==401
                    else:raise AssertionError('reactivated a revoked session')
                    print('PASS only authenticated same-origin changes, one-time invite/revoke, tier CAS, disable/re-enable revokes old sessions')
                if width==320:
                    db.logout(selected)
                    refresh();assert page.inner_text('#online')=='2'
                    db.logout(device2)
                    refresh();assert page.inner_text('#online')=='1'
                    now[0]+=299
                    refresh();assert page.inner_text('#online')=='1'
                    now[0]+=1
                    refresh();assert page.inner_text('#online')=='1'
                    now[0]+=1
                    refresh();assert page.inner_text('#online')=='0'
                    db.stats(keys[2],'pulse',consent)
                    db.stats(keys[2],'withdraw')
                    db.stats(db.login(**accounts[0])['token'],'withdraw')
                    refresh()
                    assert page.inner_text('#online')=='—' and '暂无可统计数据' in page.inner_text('#scope')
                    assert '未统计' in page.locator('tbody tr').first.inner_text()
                    snap('console-withdrawn')
                    print('PASS two devices count once, logout, 299/300/301 s boundary, withdrawal, unavailable vs zero')
                page.click('#logout');page.wait_for_selector('#password')
                assert ctx.request.get(origin+'/operator/').status==401 and not errors,errors
                ctx.close()
                print('PASS dashboard',width,'px: login/logout, stats, search, pagination, refresh debounce, no horizontal overflow')
            with db.connection() as con:
                audit=str([dict(r) for r in con.execute('SELECT * FROM admin_audit')])
                assert not any(v in audit for v in [selected,device2,code,password,HOST,accounts[0]['account']])
                assert 'login' in audit and 'logout' in audit and 'account' in audit
        with console(db,password) as server:
            origin = 'http://'+HOST+':'+str(server.server_port)
            ctx=browser.new_context()
            page=ctx.new_page()
            page.goto(origin+'/');page.fill('#password',password);page.click('button')
            page.wait_for_selector('#total')
            assert not page.locator('.manage,#invite:visible').count()
            h={'Origin':origin,'X-Lingda-Operator':'1'}
            assert ctx.request.post(origin+'/operator/account',headers=h,data={}).status==403
            server.deadline=time.monotonic()-1
            assert ctx.request.post(origin+'/operator/users',headers=h,data={}).status==401
            ctx.close()
            print('PASS read-only role, expiry, bounded redacted audit')
        browser.close()


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--evidence',type=Path)
    exercise(p.parse_args().evidence)
