"""Browser through the actual rewards and AI Work entrances. Private account API is real loopback TLS."""
from pathlib import Path
import argparse
import itertools
import json
import runpy
import secrets
import sys
import tempfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
cloud = runpy.run_path(str(ROOT/'tools/test-card-cloud.py'))
lab_build = runpy.run_path(str(ROOT/'tools/build-card-lab.py'))
from server import running, tls_context
from points_lab import Points, initialize


class App(cloud['Client']):
    def transport(self, action, n, body):
        if action.startswith('point'):
            assert self.token
            assert not any(term in body for term in ('test-player','secret','apiKey','score','password','game.json'))
            if body:
                obj=json.loads(body)
                assert set(obj) in ({'requestId'},{'requestId','round','choice'},{'before'})
        result=super().transport(action,n,body)
        if self.mode=='lost-'+action:
            self.mode=''
            assert result['status']==200
            return {'status':0,'error':'offline'}
        return result

    def rewards(self,available=True):
        self.pg.tap('[data-tab=mine]')
        self.pg.tap('#mineRewards')
        self.pg.wait_for_selector('dialog.rc-dialog[open]')
        assert bool(self.pg.locator('[data-award-points]').count())==available,self.errors
        if available:
            self.pg.tap('[data-award-points]')
            self.idle()

    def balances(self,p,t):
        self.idle()
        assert self.pg.locator('[data-pt-balance]').inner_text()==str(p)
        assert self.pg.locator('[data-pt-total]').inner_text()==str(t)
        assert self.pg.locator('[data-pt-today]').inner_text()==str(t)
        assert not self.pg.locator('[data-pt-quota],[data-card-op=pointRedeem]').count()

    def show(self,op):
        self.pg.locator('[data-card-op='+op+']').scroll_into_view_if_needed()
        self.pg.wait_for_timeout(80)


def admin_award(browser, lab, a, b, dest):
    from smoke_admin import console
    from server import HOST
    password=secrets.token_urlsafe(24)
    with console(lab.vault, password, rewards=lab) as srv:
        origin='http://'+HOST+':'+str(srv.server_port)
        page=browser.new_page(viewport=dict(width=390,height=840))
        page.set_default_timeout(5000)
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        try:
            page.goto(origin+'/')
            page.fill('#password',password)
            page.click('button')
            page.wait_for_selector('tbody .manage')
            assert not page.is_visible('#invite') and page.inner_text('#online')=='—'
            assert page.inner_text('tbody .tier')=='Go'
            assert page.request.post(origin+'/operator/account',data={},
                headers={'Origin':origin,'X-Lingda-Operator':'1'}).status==403
            page.click('tbody .manage')
            page.fill('.grant input','7')
            page.select_option('.grant select','trial')
            page.click('.grant button')
            page.get_by_role('button',name='取消',exact=True).click()
            assert lab.operator_ledger(1)['balance']=='9.9952'
            page.click('tbody .manage')
            page.fill('.grant input','7')
            page.select_option('.grant select','event')
            page.click('.grant button')
            page.get_by_role('button',name='确认发放',exact=True).click()
            page.get_by_text('可用积分 16.9952',exact=True).wait_for()
            assert '活动奖励' in page.locator('.cost').first.inner_text()
            if dest:page.screenshot(path=str(Path(dest)/'14-admin.png'))
            a.op('pointLoad')
            b.op('pointLoad')
            for app in (a,b):
                app.balances('16.9952',4)
                assert '管理员发放' in app.pg.inner_text('[data-pt-event=grant]')
                assert app.pg.inner_text('[data-pt-window]')=='0.0048 / 0.2 分'
            a.pg.locator('.pw-records').scroll_into_view_if_needed()
            a.photo('15-grant')
            print('PASS dedicated operator role, no account changes, canceled grant, confirmed award, account ledger and two clients agree')
        finally:
            page.close()


def test(browser,dest,port,cert,lab,client=App):
    u=dict(account='test-player',password=secrets.token_urlsafe(20))
    pkg='app.modelhub.trial.pointslab'
    for variant,flag in [(cloud['LAB'],True),(pkg,False),('app.modelhub.trial',True),('app.modelhub',True)]:
        off=App(browser,port,None,package=variant,cert=cert,points=flag)
        off.rewards(False)
        assert not off.calls
        off.close()
    a=client(browser,port,dest,level=5,points=True,cert=cert,package=pkg)
    p=a.pg
    try:
        p.tap('[data-tab=mine]')
        p.tap('#minePoints')
        a.idle()
        assert '一次性测试' in p.inner_text('#cardBackup')
        a.op('signUp')
        assert not p.locator('[name=stats], #cardBackup').count()
        assert not p.is_checked('[name=terms]')
        a.photo('01-register')
        p.tap('[data-rg-terms]')
        assert '积分试验' in p.locator('.registration-page article').text_content()
        a.photo('02-terms')
        p.tap('[data-rg-back]')
        a.register(u,lab.vault.issue(900))
        a.balances(0,0)
        assert not p.locator('[data-card-op=pointUse]').is_enabled()
        assert p.inner_text('[data-pt-tier]')=='Free'
        assert p.inner_text('[data-pt-window]')=='0 / 0.05 分'
        a.photo('07-wallet')
        a.mode='lost-pointGo'
        a.op('pointGo')
        a.op('pointRetry')
        assert p.inner_text('[data-pt-tier]')=='Go' and p.inner_text('[data-pt-window]')=='0 / 0.2 分'
        assert not p.locator('[data-card-op=pointGo]').count()
        a.balances(0,0)
        a.photo('07-go')
        a.mode='lost-pointSign'
        a.op('pointSign')
        assert '未收到确认' in p.inner_text('.pw-alert')
        a.op('pointRetry')
        assert '未重复记账' in p.inner_text('.pw-note')
        a.balances(6,0)
        assert not p.locator('[data-card-op=pointSign]').is_enabled()
        a.op('pointStart')
        target=int(p.locator('[data-pt-target]').inner_text())
        figures=[int(v) for v in p.locator('.pw-nums button').all_inner_texts()]
        i,j=next((i,j) for i,j in itertools.combinations(range(6),2) if figures[i]+figures[j]==target)
        a.op('pointPick'+str(i))
        assert not p.locator('[data-card-op=pointAnswer]').is_enabled()
        a.op('pointPick'+str(j))
        a.show('pointAnswer')
        a.photo('08-puzzle')
        assert p.locator('.pw-nums [aria-pressed=true]').count()==2
        a.op('pointAnswer')
        a.balances(10,0)
        assert p.inner_text('[data-pt-xp]')=='4 XP' and p.locator('[data-earned=true]').count()==1
        a.show('pointStart')
        a.photo('08-badges')
        a.show('pointUse')
        assert p.inner_text('[data-pt-estimate]')=='0.0032 积分'
        assert '兑换' not in p.inner_text('.point-wallet')
        a.photo('09-estimate')
        a.mode='lost-pointUse'
        a.op('pointUse')
        assert lab.source.calls==1 and p.locator('[data-card-op=pointUse]').is_disabled()
        assert '未收到确认' in p.inner_text('.pw-alert')
        a.op('pointRetry')
        a.balances('9.9988',1)
        assert lab.source.calls==1 and lab.meter.summary()['reservedAndSpent']==120
        assert '灵搭本机模拟响应' in p.inner_text('.pw-note') and '30 Token' in p.inner_text('.pw-note')
        assert p.inner_text('[data-pt-window]')=='0.0012 / 0.2 分' and '恢复' in p.inner_text('[data-pt-time]')
        a.photo('10-used')
        p.locator('.pw-records').scroll_into_view_if_needed()
        a.photo('11-history')
        assert p.locator('[data-pt-event=redeem]').count()==0 and p.locator('[data-pt-event=use]').count()==1
        assert not any(action in a.calls for action in ('pulse','read','upload','profileUpload','profileRead'))
        assert p.evaluate("!JSON.stringify(localStorage).includes('requestId') && window.clipCount===0")
        p.evaluate("window.__onBack()")
        p.wait_for_selector('#cardBackup',state='hidden')
        p.tap('[data-tab=chat]')
        p.tap('.ch-menu')
        p.tap('.wk-drawer [data-chact=usage]')
        p.tap('[data-chpick=wallet]')
        a.balances('9.9988',1)
        assert not p.locator('[data-card-login]').count()
        a.mode='offline'
        a.op('pointLoad')
        assert '当前无法核对' in p.inner_text('.pw-alert')
        assert p.locator('[data-card-op=pointUse]').is_disabled()
        a.mode=''
        a.op('pointLoad')
        a.balances('9.9988',1)
        # A second configuration never reads or uploads the first one's local cards.
        b=client(browser,port,dest,level=9,narrow=True,points=True,cert=cert,package=pkg)
        b.rewards()
        b.login(u)
        b.balances('9.9988',1)
        assert b.pg.inner_text('[data-pt-tier]')=='Go' and b.pg.inner_text('[data-pt-xp]')=='4 XP'
        b.photo('12-dark')
        b.op('pointUse')
        b.balances('9.9976',2)
        a.op('pointUse')  # stale receipt, same account. Must return previous record, no debit.
        a.balances('9.9976',2)
        assert lab.source.calls==2
        b.op('pointUse')
        b.balances('9.9964',3)
        b.op('pointUse')
        b.balances('9.9952',4)
        assert '−0.0012' in b.pg.locator('[data-pt-event=use]').first.inner_text()
        assert b.pg.locator('[data-card-op=pointUse]').is_enabled()
        # A missing server price blocks all new use, but history is intact.
        rates=Path(lab.vault.path).parent/'model-rates.json'
        original=rates.read_bytes()
        rates.unlink()
        b.op('pointLoad')
        assert '暂时无法核对价格' in b.pg.inner_text('.pw-model')
        b.balances('9.9952',4)
        use=b.pg.locator('[data-card-op=pointUse]')
        assert use.is_disabled()
        use.scroll_into_view_if_needed()
        b.photo('13-unpriced')
        # A programmatic click on the disabled action must not reach the bridge.
        sent=b.calls.count('pointUse')
        use.evaluate('button=>button.click()')
        assert b.calls.count('pointUse')==sent and lab.source.calls==4
        assert lab.meter.summary()['confirmed']==4 and lab.meter.summary()['reservedAndSpent']==480
        rates.write_bytes(original)
        b.op('pointLoad')
        assert b.pg.locator('[data-card-op=pointUse]').is_enabled()
        print('PASS · 4 calls, exact fractional receipts, no call quota, disabled unpriced model, no fallback')
        assert p.evaluate("JSON.parse(localStorage.getItem('game.json')).level===5")
        assert b.pg.evaluate("JSON.parse(localStorage.getItem('game.json')).level===9")
        admin_award(browser,lab,a,b,dest)
        b.op('logout')
        assert not b.pg.locator('[data-pt-balance]').count()
        b.close()
        lab.vault.revoke(u['account'])
        a.op('pointLoad')
        assert not p.locator('[data-pt-balance]').count() and '已过期' in p.inner_text('.cs-status')
        a.op('signUp')
        p.fill('main[data-route=register] [name=nickname]','临时昵称')
        p.tap('[data-rg-terms]')
        assert p.evaluate('__onBack()')
        assert p.input_value('main[data-route=register] [name=nickname]')=='临时昵称'
        assert p.evaluate('__onBack()')
        p.wait_for_selector('#cardBackup')
        assert p.evaluate('__onBack()')
        p.wait_for_selector('[data-chpick=wallet]')
        print('PASS · Android Back order from AI Work: terms, signup, account, previous usage panel')
        assert not a.errors
        print('PASS · Mine > achievements > points, invitation without stats, sign, answer, direct spend, two lost responses, AI Work > usage > points, offline, two profiles, 320px dark, four metered calls, logout and revoke, private gates')
        mode='simulated JS bridge' if client is App else 'packaged Web assets + JVM bridge with Android UI fixtures'
        print('HTTPS 127.0.0.1, '+mode+', mock provider')
    except Exception:
        print('point UI test stopped; recent action names',a.calls[-8:])
        raise
    finally:
        a.close()


if __name__=='__main__':
    opts=argparse.ArgumentParser()
    opts.add_argument('--screens',type=Path)
    dest=opts.parse_args().screens
    if dest:dest.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as root:
        work=Path(root)
        cert=lab_build['issue_local_cert'](work)
        v=initialize(work/'state')
        points=Points(v)
        with running(v,tls=tls_context(cert,work/'local-server.key'),points=points) as port:
            with sync_playwright() as pw:
                b=pw.chromium.launch()
                test(b,dest,port,cert,points)
                b.close()
