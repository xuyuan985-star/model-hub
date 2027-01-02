"""Smoke test the local content entry. No game moves and no device claims."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re
import mimetypes

root = Path(__file__).resolve().parents[1]
web = root / 'web'
player = (root / 'android/src/app/modelhub/OfflineContent.java').read_text('utf-8')
assert 'addJavascriptInterface' not in player
for flag in ['setBlockNetworkLoads(true)', 'setAllowFileAccess(false)', 'setAllowContentAccess(false)',
             'setDomStorageEnabled(false)', 'PhoneContentSurface.detach(host)']:
    assert flag in player
patterns = [x.replace('\\\\', '\\') for x in re.findall(r'path.matches\("([^"]+)"\)', player)]
assert patterns
policy = ''.join(re.findall(r'"([^"]+)"', player.split('String POLICY = ', 1)[1].split('";',1)[0] + '"'))
assert policy.startswith("default-src 'none'")

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={'width': 860, 'height': 380})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    def respond(rt):
        url = rt.request.url
        origin = 'https://ephemeral.lingda.invalid/'
        if not url.startswith(origin):
            errors.append('off-origin')
            return rt.abort()
        path = url[len(origin):]
        if path == 'duel.html':
            path = 'assets/local/duel.html'
        elif not any(re.fullmatch(x, path) for x in patterns):
            errors.append(path)
            return rt.abort()
        target = web / path
        if not target.is_file():
            errors.append('missing ' + path)
            return rt.abort()
        content_type = 'application/javascript' if path.endswith('.js') else mimetypes.guess_type(path)[0]
        rt.fulfill(body=target.read_bytes(), content_type=content_type or 'application/octet-stream',
                   headers={'Content-Security-Policy':policy})
    page.route('**/*', respond)
    page.goto('https://ephemeral.lingda.invalid/duel.html')
    page.wait_for_timeout(380)
    assert not errors, errors
    assert page.evaluate('!window.Native && !window.NativeLlm && !window.PhoneAgent && typeof offlineBack==="function"')
    assert page.locator('.duel').is_visible()
    assert not page.locator('[data-dl=friends],[data-dl=rewards]').filter(visible=True).count()
    # Layout only. The host clips input and pixels outside the child viewport.
    for width, height in [(822, 334), (780, 320), (721, 304)]:
        page.set_viewport_size({'width':width,'height':height})
        page.wait_for_timeout(80)
        for name in ['trial','start']:
            rect = page.locator('[data-dl='+name+']').bounding_box()
            assert rect and rect['x']>=0 and rect['y']>=0
            assert rect['x']+rect['width'] <= width+1 and rect['y']+rect['height'] <= height+1, rect
    print('PASS top and bottom entry bounds across three safe viewports')
    print('PASS isolated offline entry, original menu, no app bridge, no ranked or reward controls')
    page.close()
    page = browser.new_page()
    page.set_content('<main></main>')
    page.evaluate("""() => {
        window.Core={store:{asset:()=>[]}};
        window.LingdaIcon=()=>'';window.PageMotion={quiet:()=>true};
        window.calls=[];window.waiting=false;
        window.PhoneAgent={waitingForContent:()=>window.waiting};
        window.Native={openOfflineContent:id=>{window.calls.push('isolated:'+id);return true;}};
    }""")
    page.add_script_tag(path=str(web/'js/library.js'))
    page.evaluate("""() => {
        GameLibrary.show(document.querySelector('main'),id=>calls.push('normal:'+id),()=>{});
        var tile=document.querySelector('[data-launch=duel]');
        tile.click();window.waiting=true;tile.click();window.waiting=false;tile.click();
    }""")
    assert page.evaluate('calls') == ['normal:duel','isolated:duel','normal:duel']
    print('PASS regular launch, explicit task wait, regular launch after end')
    browser.close()
