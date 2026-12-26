"""Discover the optional guest in card packs and the brawl roster, using isolated saves."""
import argparse
import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright

lab = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def run(browser, out):
    page = lab['new_scene'](browser)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('response', lambda r: errors.append(r.url) if '/naiwa/' in r.url and r.status != 200 else None)

    def shot(name):
        assert not errors, errors
        if out:
            page.wait_for_timeout(350)
            page.screenshot(path=str(out / (name + '.png')))

    def reload():
        assert not errors, errors
        page.reload(wait_until='networkidle')

    assert page.evaluate('GamePacks.naiwa')
    page.tap('[data-tab=game]')
    page.tap('[data-launch=book]')
    assert not page.locator('.nw-shelf').count()
    page.tap('[data-book-back]')
    page.tap('[data-launch=pack]')
    page.wait_for_selector('#gpPack')
    page.evaluate("Game.quickOpenPack('basic',null,6)")
    assert page.evaluate("Game.status().opens===6 && !JSON.parse(Native.readFile('game.json')).naiwaPack")
    page.wait_for_timeout(700)
    box = page.locator('#gpPack').bounding_box()
    cdp = page.context.new_cdp_session(page)
    for i in range(17):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove' if i else 'touchStart',
                 'touchPoints': [{'x': box['x']+(.12+.69*i/16)*box['width'], 'y': box['y']+20}]})
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    page.wait_for_selector('#gpOv.landed')
    if not page.locator('#gpOv .gp-card.settled').count():
        page.tap('#gpTip')
        page.wait_for_selector('#gpOv .gp-card.settled')
    page.tap('#gpTip')
    page.wait_for_selector('.nw-card')
    assert page.evaluate("Game.status().drawn===7 && JSON.parse(Native.readFile('game.json')).naiwaPack===7")
    shot('card')
    page.tap('.nw-print')
    assert '捧腹大笑' in page.inner_text('.nw-print')
    shot('laugh-card')
    page.tap('.nw-card button:last-child')
    page.tap('[data-open-book]')
    page.wait_for_selector('.nw-shelf')
    shot('album')
    page.tap('.nw-shelf')
    page.wait_for_selector('.nw-card')
    assert page.evaluate('window.__onBack()')
    reload()
    assert page.evaluate("""() => {
        Game.grantPacks({basic:20});
        let r=Game.quickOpenPack('basic',null,10);
        return !r.naiwa && r.cards.length===10 && Game.status().drawn===17 &&
               JSON.parse(Native.readFile('game.json')).naiwaPack===7
    }""")
    print('PASS hidden card, album, regular count, multi-open, back and reload')
    page.tap('[data-tab=game]')
    page.click('[data-brawl]')
    assert page.locator('[data-pick]').count() == 6
    for _ in range(2):
        page.tap('[data-bf=random]')
    assert not page.locator('.nw-fighter').count()
    page.tap('[data-bf=random]')
    page.wait_for_selector('.nw-fighter')
    assert '奶蛙' in page.inner_text('.bf-detail') and page.locator('[data-pick]').count() == 7
    shot('pick')
    page.tap('[data-bf=clear]')
    page.tap('.nw-fighter')
    page.tap('[data-pick="1"]')
    page.tap('[data-pick="2"]')
    page.emulate_media(reduced_motion='no-preference')
    page.tap('[data-bf=single]')
    page.wait_for_selector('.bf-stage canvas')
    assert '奶蛙' in page.inner_text('.bf-roster')
    page.wait_for_timeout(1250)
    shot('fight')
    page.tap('[data-bf=speed]')
    page.tap('[data-bf=speed]')
    page.wait_for_selector('.bf-result:not([hidden])', timeout=32000)
    assert '奶蛙' in page.inner_text('.bf-result')
    assert not errors, errors
    page.emulate_media(reduced_motion='reduce')
    reload()
    page.tap('[data-tab=game]')
    page.click('[data-brawl]')
    assert page.locator('.nw-fighter').count() == 1
    print('PASS original 6, unlock, lineup, animated combat, results and persistence')
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--out',type=Path)
    folder = parser.parse_args().out
    if folder:
        folder.mkdir(exist_ok=True,parents=True)
    if not all('naiwa/'+a in lab['GAME_FILES'] for a in ('side.png','hop.png','glow.png','bubble.jpg','laugh.jpg')):
        print('SKIP requires the optional character illustrations')
    else:
        with sync_playwright() as pw:
            chromium = pw.chromium.launch()
            run(chromium, folder)
            chromium.close()
