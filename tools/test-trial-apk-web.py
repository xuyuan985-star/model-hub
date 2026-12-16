"""Drive Games, AI Work or private signup and online status using the candidate APK's shipped WebView files, no host asset fallback.

The launcher and native bridges are deterministic browser fixtures. Only the requested
assets/web/ entries can be read, no provider configuration, live requests or phone data.
"""
import argparse
import hashlib
import mimetypes
from pathlib import Path, PurePosixPath
import re
import runpy
import secrets
import tempfile
import time
from urllib.parse import unquote, urlsplit
import zipfile

from playwright.sync_api import sync_playwright


TYPES = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
         '.html': 'text/html', '.json': 'application/json', '.webp': 'image/webp',
         '.svg': 'image/svg+xml', '.woff2': 'font/woff2'}


def presence(browser, serve, out):
    """Two lab profiles and the admin page in separate browser storage contexts."""
    pilot = runpy.run_path(str(Path(__file__).with_name('test-private-account.py')))
    pilot['shared']['offline']['local_only'] = serve
    # The actual lab-bootstrap.js wraps LabNative as Native before Core loads.
    # Give it the fixture for that underlying Android interface.
    pilot['shared']['offline']['SHIM'] += ';window.LabNative=window.Native;'
    from admin import HOST, TITLE
    from smoke_admin import console
    from smoke_private import test_user

    now = [int(time.time())]
    with tempfile.TemporaryDirectory(prefix='ld-paired-ui-') as root:
        vault = pilot['Vault'](Path(root)/'fixtures.sqlite3', clock=lambda: now[0])
        vault.init()
        admin_password = secrets.token_urlsafe(26)
        with pilot['running'](vault) as port, console(vault, admin_password) as admin:
            origin = 'http://'+HOST+':'+str(admin.server_port)
            context = browser.new_context(
                http_credentials=dict(username='operator', password=admin_password, origin=origin),
                viewport=dict(width=870, height=640))
            panel = context.new_page()
            panel.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            a = pilot['Client'](browser, port, out, 7)
            b = pilot['Client'](browser, port, out, 19, True)
            user = test_user()

            def observe(count, label, shot):
                if panel.url == 'about:blank':
                    response = panel.goto(origin+'/')
                    assert response.status == 200 and TITLE in panel.inner_text('body')
                else:
                    panel.get_by_text('刷新', exact=True).click()
                assert panel.inner_text('strong') == str(count)
                rows = panel.locator('tbody tr')
                assert rows.count() == 1 and user['account'] in rows.inner_text()
                assert rows.locator('td').last.inner_text() == label
                if count == 0:
                    assert rows.locator('td').nth(1).inner_text() == '—'
                if out:
                    panel.screenshot(path=out/(shot+'.png'), full_page=True)

            def pulse(c):
                c.op('privacyOn')
                c.pg.wait_for_function("document.querySelector('.cs-state').innerText.includes('已开启')")
                c.pg.wait_for_timeout(160)

            try:
                pilot['settings'](a)
                pilot['signup'](a, user, vault.issue())
                pilot['settings'](b)
                b.login(user)
                assert not any(x == 'pulse' for x in a.calls + b.calls)
                observe(0, '未开启统计', '10-declined')
                pulse(a)
                observe(1, '在线', '11-consented')
                pulse(b)
                observe(1, '在线', '12-deduplicated')
                assert a.calls.count('pulse') == b.calls.count('pulse') == 1
                print('PASS app settings -> optional signup skipped -> separate admin refresh 0; 2 opt-ins, 1 account')

                for c in (a, b):
                    c.pg.evaluate('window.testInBackground=true;__privateForeground(false)')
                now[0] += 299
                observe(1, '在线', '13-before-boundary')
                now[0] += 1
                observe(0, '离线', '14-boundary')
                b.pg.evaluate('window.testInBackground=false;__privateForeground(true)')
                b.pg.wait_for_timeout(170)
                observe(1, '在线', '15-foreground')
                print('PASS simulated clock 299s online, exactly 300s offline, foreground returns online')

                b.mode='offline'
                b.op('privacyOff')
                b.status('本机已停发')
                b.photo('16-pending')
                b.pg.evaluate('__privateForeground(false)')
                b.mode=''
                b.pg.evaluate('__privateForeground(true)')
                b.pg.wait_for_function("document.querySelector('.cs-status').innerText.includes('已同步撤回')")
                b.photo('17-confirmed')
                observe(0, '未开启统计', '18-withdrawn')
                a.pg.evaluate('window.testInBackground=false;__privateForeground(true)')
                a.pg.wait_for_timeout(220)
                assert not vault.stats(a.token)['granted'] and not vault.stats(b.token)['here']
                with vault.connection() as db:
                    assert db.execute('SELECT count(*) FROM stats_sessions').fetchone()[0] == 0
                a.op('privacy')
                assert a.pg.locator('.cs-state').inner_text() == '已关闭'
                a.photo('19-other-session')
                observe(0, '未开启统计', '20-no-stale-pulse')
                print('PASS offline stop, foreground retry, admin count 0, other session cannot repopulate after withdrawal')

                pulse(a)
                observe(1, '在线', '21-explicit-again')
                a.op('logout')
                observe(0, '离线', '22-last-opted-out')
                b.op('logout')
                assert not vault.users()['online']
                with vault.connection() as db:
                    assert not db.execute('SELECT 1 FROM sessions').fetchone()
                print('PASS new explicit opt-in, active session signs out -> 0 even with a non-participating session open')
            finally:
                a.close()
                b.close()
                context.close()


def run(path, expected, out, lab=False, public=False):
    if public and lab:
        raise ValueError('Choose a single APK variant')
    if not __debug__ or not re.fullmatch('[a-fA-F0-9]{64}', expected):
        raise ValueError('Provide the signed target SHA-256 and use normal Python assertions')
    if out:
        out.mkdir(parents=True, exist_ok=True)
    late = runpy.run_path(str(Path(__file__).with_name('test-tycoon-endgame.py')))
    cases = late['tests']
    offline = cases['offline']
    modules = offline['new_scene'].__globals__
    cases['city'].__globals__['args'] = argparse.Namespace(out=out)
    used = set()
    missing = set()
    with path.open('rb') as signed:
        digest = hashlib.sha256()
        for part in iter(lambda: signed.read(1024*1024), b''):
            digest.update(part)
        if digest.hexdigest() != expected.lower():
            raise ValueError('Unexpected target package')
        print('APK SHA-256', digest.hexdigest())
        with zipfile.ZipFile(signed) as apk, sync_playwright() as playwright:
            assert ('assets/trial.bin' in apk.namelist()) == (not lab and not public)
            assert 'assets/usb-update-test.pem' not in apk.namelist()
            assert ('assets/card-save/local-public.pem' in apk.namelist()) == lab

            def serve(route):
                url = urlsplit(route.request.url)
                name = unquote(url.path)
                if (url.scheme != 'https' or url.netloc != 'app.test' or
                        route.request.method != 'GET' or not name.startswith('/web/') or
                        '..' in PurePosixPath(name).parts or '\\' in name):
                    return route.abort()
                resource = 'assets'+name
                try:
                    payload = apk.read(resource)
                except KeyError:
                    missing.add(name)
                    return route.abort()
                used.add(name)
                suffix = PurePosixPath(name).suffix.lower()
                mime = TYPES.get(suffix) or mimetypes.guess_type(name)[0] or 'application/octet-stream'
                return route.fulfill(status=200, content_type=mime, body=payload)

            # The UI tests have no access to the developer web/ tree through their network route.
            modules['local_only'] = offline['local_only'] = serve
            if not public:
                offline['SHIM'] += ';Native.trialBuild=()=>true;'
            browser = playwright.chromium.launch()
            try:
                if lab:
                    presence(browser, serve, out)
                elif public:
                    offline['check_public_account'](browser, out)
                    offline['check_work'](browser, lambda name: apk.read('assets/web/'+name))
                    offline['check_starter'](browser)
                    offline['check_preferences'](browser)
                    late['verify_shops'](browser, (360, 784))
                    cases['city'](browser, (360, 784), 'dark', False)
                    for case in ('verify_citadel', 'verify_hard', 'verify_guide'):
                        late[case](browser)
                else:
                    for check in ('check_trial', 'check_effort', 'check_phone_controls'):
                        offline[check](browser)
                    for size, theme, reduced in [((320,640),'light',True), ((360,784),'dark',False),
                                                 ((704,360),'light',True)]:
                        cases['city'](browser, size, theme, reduced)
                    for case in ('upgrade', 'batch', 'unknown', 'defeat', 'twelve'):
                        cases[case](browser)
            finally:
                browser.close()
    must = {'/web/index.html', '/web/js/chat.js', '/web/js/effort.js', '/web/js/phone-agent.js',
            '/web/assets/tycoon/town_lantern_map.jpg', '/web/assets/tycoon/shop_shrine.png',
            '/web/assets/tycoon/night-patrol.png'}
    if public:
        must.update({'/web/assets/tycoon/town_citadel_map.jpg', '/web/assets/tycoon/citadel_tower.png'})
    if lab:
        must = {'/web/index.html','/web/js/private-account.js','/web/js/card-backup.js'}
    assert must <= used, sorted(must-used)
    print('APK-only browser fixtures:', len(used), 'distinct web resources,', len(missing), 'missing')
    assert not missing, sorted(missing)[:10]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apk', type=Path, required=True)
    parser.add_argument('--sha256', required=True)
    parser.add_argument('--out', type=Path)
    variant = parser.add_mutually_exclusive_group()
    variant.add_argument('--public', action='store_true', help='Check a public build with no private configuration')
    variant.add_argument('--lab', action='store_true', help='Use an isolated save lab APK and exercise account privacy')
    cli = parser.parse_args()
    run(cli.apk, cli.sha256, cli.out, cli.lab, cli.public)
