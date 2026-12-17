"""Touch the actual private registration entry with an invitation-only loopback server."""
from pathlib import Path
import argparse
import json
import runpy
import tempfile
from playwright.sync_api import sync_playwright

pilot=runpy.run_path(str(Path(__file__).with_name('test-private-account.py')))
settings, running, Vault = (pilot[n] for n in ('settings','running','Vault'))


class Client(pilot['Client']):
    def transport(self,action,n,body):
        if action=='register':
            payload=json.loads(body)
            assert set(payload)=={'account','nickname','password','invite','termsVersion'}
            assert payload['termsVersion']=='test-terms-v1'
        return super().transport(action,n,body)


def check(browser,vault,port,now,target,narrow):
    c=Client(browser,port,target,7,narrow)
    pg=c.pg
    user=pilot['test_user']()
    invite=vault.issue(120)
    try:
        settings(c)
        c.op('signUp')
        main=pg.locator('main[data-route=register]')
        assert pg.locator('#cardBackup,.registration-page [role=dialog],#app .registration-page').count()==0
        assert not pg.locator('[name=stats],.registration-page details,.registration-page p').count()
        assert main.locator('input').evaluate_all("els=>els.map(x=>x.name)")==['nickname','account','password','invite','terms']
        assert not pg.is_checked('[name=terms]')
        assert main.evaluate('e=>e.parentElement===document.body && e.scrollWidth<=e.clientWidth && e.clientHeight===innerHeight')
        c.photo('01-narrow-dark' if narrow else '01-light')
        pg.tap('[data-register]')
        assert pg.inner_text('#rg-err-nickname') and not c.calls
        pg.fill('[name=nickname]','  ')
        pg.tap('[data-register]')
        assert pg.inner_text('#rg-err-nickname')
        pg.fill('[name=nickname]','林间风')
        pg.tap('[data-register]')
        assert pg.inner_text('#rg-err-account')=='请输入账号' and not c.calls
        pg.fill('[name=account]',user['account'])
        pg.fill('[name=password]','x'*6)
        pg.tap('[data-register]')
        assert '12' in pg.inner_text('#rg-err-password') and not c.calls
        pg.fill('[name=password]',user['password'])
        assert pg.evaluate('window.__onBack()')
        assert main.is_visible() and not pg.locator('input:focus').count()
        pg.fill('[name=invite]','LD-')
        pg.tap('[data-register]')
        assert pg.inner_text('#rg-err-invite') and not c.calls
        pg.fill('[name=invite]',invite)
        pg.tap('[data-register]')
        assert pg.inner_text('#rg-err-terms') and not c.calls and not pg.is_checked('[name=terms]')
        pg.tap('[data-rg-terms]')
        assert not pg.locator('main[data-route=register],#cardBackup,input[type=password]').count()
        assert '在线统计' in pg.inner_text('main[data-route=registration-terms]')
        assert pg.evaluate('window.__onBack()')
        for name,value in dict(user,invite=invite,nickname='林间风').items():
            assert pg.input_value('[name='+name+']')==value
        assert not pg.is_checked('[name=terms]')
        pg.check('[name=terms]')
        pg.tap('[data-rg-terms]')
        pg.tap('[data-rg-back]')
        assert pg.is_checked('[name=terms]')
        # Emulate the smaller visual area of an open keyboard, then close it.
        previous=pg.viewport_size
        pg.focus('[name=invite]')
        pg.set_viewport_size(dict(width=previous['width'],height=300))
        pg.wait_for_function('document.querySelector(".registration-page").clientHeight===300')
        pg.set_viewport_size(previous)
        pg.wait_for_function("document.querySelector('.registration-page').clientHeight===innerHeight")
        assert main.is_visible() and pg.input_value('[name=password]')==user['password']
        # Switching input methods and using a hardware keyboard may transiently hide
        # the IME. A resize callback must never steal focus in the middle of typing.
        pg.focus('[name=password]')
        pg.fill('[name=password]','')
        pg.set_viewport_size(dict(width=previous['width'],height=330))
        pg.wait_for_function('document.querySelector(".registration-page").clientHeight===330')
        pg.keyboard.type(user['password'][:2])
        pg.set_viewport_size(previous)
        pg.wait_for_timeout(160)
        pg.keyboard.type(user['password'][2:])
        assert pg.input_value('[name=password]')==user['password']
        assert pg.evaluate('window.__onBack()') and main.is_visible()
        now[0]+=121
        pg.tap('[data-register]')
        pg.wait_for_selector('#rg-err-invite:not(:empty)')
        assert '已过期' in pg.inner_text('#rg-err-invite') and c.calls==['register']
        assert pg.input_value('[name=nickname]')=='林间风'
        # Leave the form, then reopen. No browser history, clipboard, storage or cached password.
        pg.tap('[data-rg-back]')
        assert not main.count() and pg.input_value('#cardBackup [name=password]')==''
        c.op('signUp')
        assert not any(pg.input_value('[name='+k+']') for k in ('account','nickname','password','invite'))
        assert not pg.is_checked('[name=terms]')
        c.register(user,vault.issue(300),'林间风')
        assert not pg.locator('input[type=password],.registration-page').count()
        assert c.calls==['register','register'] and not vault.users()['online']
        assert not vault.stats(c.token)['granted']
        c.op('logout')
        c.login(user)
        assert pg.inner_text('.cs-nickname')=='林间风' and not vault.stats(c.token)['here']
        c.op('logout')
        data=pg.evaluate("JSON.stringify([localStorage,sessionStorage,history.state])")
        assert not any(x in data for x in (user['password'],invite,'林间风'))
        assert not any(x in c.calls for x in ('pulse','consent'))
        print('PASS',previous,'full page, keyboard and terms back, expiry, required fields, fresh form, login, no stats/traces')
    finally:
        c.close()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--screens',type=Path)
    path=parser.parse_args().screens
    if path:
        path.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory() as td, sync_playwright() as pw:
        now=[1797350000]
        vault=Vault(Path(td)/'isolated.sqlite',clock=lambda:now[0])
        vault.init()
        with running(vault) as port:
            browser=pw.chromium.launch()
            try:
                for narrow in (False, True):
                    check(browser,vault,port,now,path,narrow)
            finally:
                browser.close()


if __name__=='__main__':
    main()
