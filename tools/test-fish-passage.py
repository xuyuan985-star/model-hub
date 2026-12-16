"""Verify the public game entry, movement and story controls in a disposable WebView profile."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))

def check(browser, width, height, reduce):
    page = offline['new_scene'](browser)
    page.set_default_timeout(15000)
    page.set_viewport_size(dict(width=width, height=height))
    page.emulate_media(reduced_motion='reduce' if reduce else 'no-preference')
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    def tap(action):
        page.tap('[data-fish-action="'+action+'"]')
    def back():
        assert page.evaluate('window.__onBack()')
    def save():
        return page.evaluate("Native.readFile('fish.json')")
    page.tap('[data-tab=game]')
    page.tap('[data-move="-1"]')
    page.wait_for_function("document.querySelector('[data-launch=fish]').ariaCurrent==='true'")
    page.tap('[data-start]')
    tap('new')
    tap('go:journal')
    assert '潮声公寓' in page.inner_text('.fy-story')
    back()
    tap('go:radio')
    tap('tune')
    before=save()
    tap('tune')
    assert save()==before and '面部朝向' in page.inner_text('#fySignal')
    back()
    tap('go:rooms')
    if not reduce:
        tap('go:room-1')
        page.wait_for_selector('.fy-passage')
        page.evaluate("""document.querySelector('[data-fish-action="go:room-2"]').click()""")
        assert '卧室' in page.inner_text('.fy-passage')
        back()
        assert page.is_visible('.fy-roster') and not page.is_visible('.fy-passage')
    for k in range(6):
        tap('go:room-'+str(k))
        if not reduce:
            page.wait_for_selector('.fw-open')
            assert page.inner_text('.fw-open span')==['客厅','卧室','厨房','走廊','储藏间','浴室'][k]
            if k!=1:tap('skip')
        else: assert not page.is_visible('.fy-passage')
        page.wait_for_selector('.fy-interiors[data-room="'+str(k)+'"]')
        back()
        if not reduce:
            page.wait_for_selector('.fw-open')
            if k!=2:tap('skip')
        page.wait_for_selector('.fy-passage',state='detached')
        page.wait_for_selector('.fy-roster')
        # Allow the browser to present the room picker after removing the 3D layer.
        page.wait_for_function("!FishWalk.busy()")
        page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    assert save()==before
    back()
    tap('sleep')
    tap('ok')
    assert '三阵' in page.inner_text('.fy-rain')
    tap('look')
    assert page.inner_text('.fy-dialogue') in page.evaluate('Object.values(FishContent.door)')
    assert not errors,errors
    page.close()
    print('PASS',width,height,'reduce',reduce)

if __name__=='__main__':
    if not offline['HAS_FISH']:
        print('SKIP fish-passage requires the optional local illustrations')
        raise SystemExit(0)
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        for case in [(568,320,False),(844,390,False),(568,320,True)]:
            check(browser,*case)
        browser.close()
