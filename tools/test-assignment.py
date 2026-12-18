"""Exercise the private admin entry and loopback TLS assignments. All credentials are throwaway."""
from pathlib import Path
import argparse
import io
import json
import logging
import secrets
import sqlite3
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'card_service'))
from admin import HOST
from archive import Problem
from assignments import Assignments, ORIGIN
from lab_tls import issue_local_cert
from points_lab import initialize, Points
from server import running,tls_context
from smoke_admin import console
from smoke import request


def test(dest):
    with tempfile.TemporaryDirectory(prefix='dedicated-') as root,sync_playwright() as pw:
        now=[int(__import__('time').time())]
        private=Path(root)
        lab=Points(initialize(private/'lab',clock=lambda:now[0]))
        service=Assignments(lab)
        tokens=[]
        for user in ('test-one','test-two'):
            password=secrets.token_urlsafe(24)
            lab.vault.create(user,password)
            tokens.append(lab.vault.login(user,password)['token'])
        a,b=tokens
        secret=secrets.token_urlsafe(22)
        cert=issue_local_cert(private)
        logs=io.StringIO()
        logging.basicConfig(level=logging.INFO,stream=logs,force=True)
        browser=pw.chromium.launch()
        if dest:dest.mkdir(exist_ok=True,parents=True)
        with running(lab.vault,tls=tls_context(cert,private/'local-server.key'),assignments=service) as port,\
                console(lab.vault,secret,assignments=service) as srv:
            def call(token,args=None):
                return request(port,'POST' if args else 'GET','/v2/assigned'+('/resolve' if args else ''),
                            token,args,cert=cert)
            assert call(None)[0]==401 and not call(a)[1]['route'] and not call(b)[1]['route']
            assert request(port,'POST','/operator/bind',a,{},cert=cert)[0]==404
            origin='http://'+HOST+':'+str(srv.server_port)
            page=browser.new_page(viewport=dict(width=390,height=844))
            page.set_default_timeout(6000)
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            page.goto(origin+'/')
            page.fill('#password',secret)
            page.click('button')
            page.wait_for_selector('tbody .manage')
            assert page.inner_text('#environment')=='直连管理' and not page.is_visible('#invite')
            h={'Origin':origin,'X-Lingda-Operator':'1'}
            assert page.request.post(origin+'/operator/grant',headers=h,data={}).status==403
            assert page.request.post(origin+'/operator/bind',headers={**h,'Authorization':'Bearer '+a},data={}).status==401
            assert page.request.post(origin+'/operator/bind',headers=h,data=dict(owner=1,previous='',
               name='test',origin='https://example.invalid',minutes=1,models={'text':'mock-dialogue'})).status==400
            def edit(name,models,expected):
                page.locator('tbody .manage').first.click()
                page.fill('.binding input',name)
                for index,key in enumerate(('text','image','video')):
                    page.locator('.binding select').nth(index).select_option(models.get(key,''))
                if dest:page.screenshot(path=str(dest/(name+'.png')))
                page.get_by_role('button',name=expected,exact=True).click()
                page.get_by_role('button',name='确认'+expected,exact=True).click()
                page.wait_for_selector('dialog',state='hidden')
                assert not errors
            models={'text':'mock-dialogue','image':'mock-image','video':'mock-video'}
            edit('trial-test-one',models,'绑定账号')
            assigned=call(a)[1]['route']
            assert assigned['models']==models and not call(b)[1]['route']
            q=dict(binding=assigned['binding'],kind='text',model=models['text'])
            assert call(b,q)[0]==403
            assert call(a,dict(q,origin=ORIGIN))[0]==400
            assert call(a,dict(q,model='mock-dialogue-2'))[0]==403
            assert call(a,dict(q,owner=2))[0]==400
            first=call(a,q)[1]['credential']
            assert first not in page.content() and first not in str(call(a))
            assert first not in (private/'lab/points-direct.sqlite').read_bytes().decode('latin1')
            assert first not in service.issuer_db.read_bytes().decode('latin1')
            assert service.describe(1)['current']['name']=='trial-test-one'
            print('PASS operator browser, assigned account only, read-only previews, origin/model locks, separate encrypted custody')
            edit('trial-test-rotate',{'text':'mock-dialogue-2'},'更新绑定')
            assert call(a,q)[0]==403
            rotated=call(a)[1]['route']
            q.update(binding=rotated['binding'],model='mock-dialogue-2')
            other=call(a,q)[1]['credential']
            assert other!=first and not call(b)[1]['route']
            assert call(a,dict(q,kind='video',model='mock-video'))[0]==403
            now[0]=rotated['expires']
            assert call(a,q)[0]==403 and not call(a)[1]['route']
            page.locator('tbody .manage').first.click()
            page.get_by_role('button',name='解除绑定',exact=True).click()
            page.get_by_role('button',name='确认解除绑定').click()
            page.wait_for_selector('dialog',state='hidden')
            assert service.describe(1)['current'] is None
            assert not call(a)[1]['route']
            lab.vault.revoke('test-one')
            assert call(a)[0]==401 and call(a,q)[0]==401
            assert not any(value in logs.getvalue() for value in [first,other,*tokens,secret])
            with lab.vault.connection() as db:
                assert db.execute('SELECT COUNT(*) FROM point_entries').fetchone()[0]==0
                assert db.execute('SELECT COUNT(*) FROM stats_sessions').fetchone()[0]==0
            assert not errors
            assert page.evaluate('!localStorage.length&&!sessionStorage.length&&!document.cookie')
            page.close()
            print('PASS rotation, selective routes, exact expiry, removal, revoked sessions, no secrets in admin, logs or app stats')
        browser.close()


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--evidence',type=Path)
    test(p.parse_args().evidence)
