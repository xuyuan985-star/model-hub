"""Exercise first launch, permission restoration and the home pet directly from packaged assets."""
import argparse
import json
import mimetypes
from pathlib import Path
import runpy
from urllib.parse import urlparse
import zipfile

from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def serve_apk(apk):
    def route(req):
        url = urlparse(req.request.url)
        name = 'assets' + url.path
        if url.hostname != 'app.test' or not name.startswith('assets/web/') or name not in apk.NameToInfo:
            return req.abort()
        req.fulfill(body=apk.read(name), content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')
    return route


def test(browser, serve, out):
    cases = [
        (320, 'account', None, 'choose'),
        (390, 'permissions', dict(view='ask', index=5, ids=['retired']), 'choose'),
        (430, 'permissions', dict(view='ask', index=0, ids=['overlay'], tried=['overlay']), 'ask'),
        (360, 'permissions', dict(view='ask', index=0, ids=['camera', 'camera'], tried='x'), 'choose'),
        (350, 'permissions', dict(view='summary', ids=None), 'summary'),
        (320, 'permissions', dict(view='ask', index=-1, ids=['camera']), 'choose'),
        (375, 'permissions', dict(view='ask', index=1, ids=['overlay', 'camera']), 'ask'),
        (345, 'permissions', dict(view='ask', index=0, ids=[], tried=None), 'choose'),
    ]
    for idx, (width, step, saved, expected) in enumerate(cases):
        page = browser.new_page(viewport=dict(width=width, height=740), is_mobile=True, has_touch=True)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(9000)
        page.route('**/*', serve)
        page.add_init_script(offline['SHIM'] + """
          window.steps=[]; window.requestsToOS=[];
          Native.setupStep=()=>%s;
          Native.advanceSetup=step=>steps.push(step);
          Native.accountConfigured=()=>true;
          Native.accountSaved=Native.hasPermission=Native.canNotify=()=>false;
          Native.accountRequest=(id)=>setTimeout(()=>__accountDone(id,JSON.stringify({error:'offline'})),20);
          Native.requestPermission=Native.permissionSettings=key=>requestsToOS.push(key);
          localStorage.setItem('lingda.access.v1',JSON.stringify(%s));
        """ % (json.dumps(step), json.dumps(saved)))
        page.goto('https://app.test/web/index.html', timeout=40000)
        if step == 'account':
            page.wait_for_selector('[data-retry]')
            assert '跳过登录' in page.inner_text('.rg-status')
            page.tap('.rg-privacy summary')
            assert page.locator('.rg-privacy p').first.is_visible()
            assert '模型' in page.inner_text('.rg-privacy')
            if out:
                page.screenshot(path=out/'guest.png')
            page.tap('[data-rg-guest]')
        page.wait_for_selector('#accessGuide')
        assert page.get_attribute('#accessGuide', 'data-step').startswith(expected)
        if expected == 'ask':
            assert '悬浮确认卡' in page.inner_text('#accessGuide h1')
            page.tap('[data-guide=next]')
        page.tap('[data-guide=done]')
        assert page.evaluate('steps') == ['permissions', 'done']
        assert not page.evaluate('requestsToOS')
        page.wait_for_selector('.home-pet')
        assert page.locator('.home-pet').count() == 1
        assert page.locator('.home-pet').evaluate('e=>e.getBoundingClientRect().right<=innerWidth && e.offsetHeight>=44')
        if idx == 0:
            page.wait_for_function("document.querySelector('.home-pet img').naturalWidth>0")
            if out:
                page.screenshot(path=out/'home.png')
        for _ in range(3):
            page.tap('.home-pet')
            page.wait_for_selector('.ld-pet-wrap [data-buddy=pet]')
            page.tap('.ld-pet-wrap [data-buddy=pet]')
            assert page.evaluate('__onBack()')
            assert not page.locator('.ld-router-screen').count()
        if idx == 0:
            for mode in ['aa','prov','price','t2i','t2v','llm']:
                page.tap('[data-rm='+mode+']')
                page.wait_for_selector('[data-rm='+mode+'].on')
                assert page.locator('.home-pet').count() == 1
            assert page.evaluate("I18n.set('en')")
            page.wait_for_selector('.home-pet:has-text("Desktop pet")')
            assert page.locator('.home-pet').evaluate('e=>e.getBoundingClientRect().right<=innerWidth')
            if out:
                page.screenshot(path=out/'home-en.png')
        assert not errors, errors
        assert not page.evaluate('requestsToOS')
        print('PASS',width,step,expected,'no unsolicited permission request, pet toggle and back x3')
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apk', type=Path)
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    if args.out:
        args.out.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        if args.apk:
            with zipfile.ZipFile(args.apk) as apk:
                test(browser, serve_apk(apk), args.out)
        else:
            test(browser, offline['local_only'], args.out)
        browser.close()
