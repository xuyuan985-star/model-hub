"""Discover the optional guest through the three game entrances, using isolated saves."""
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

    def tap(cmd):
        page.tap('[data-fish-action="' + cmd + '"]')

    def fish():
        page.tap('[data-tab=game]')
        page.tap('[data-move="-1"]')
        page.wait_for_selector('[data-launch=fish][aria-current=true]')
        page.tap('[data-start]')
        page.wait_for_selector('#fishGame[open]')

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
    reload()
    page.set_viewport_size({'width': 844, 'height': 390})
    fish()
    tap('new')
    tap('go:radio')
    assert not page.is_visible('[data-fish-action="nw:reply"]')
    page.locator('#fyDial').evaluate("e=>{e.value=999;e.dispatchEvent(new Event('input',{bubbles:true}))}")
    shot('tuned')
    tap('nw:reply')
    tap('back')
    tap('sleep')
    tap('ok')
    shot('entry')
    tap('go:naiwa')
    tap('nw:ask')
    shot('door')
    page.set_viewport_size({'width': 568, 'height': 320})
    shot('narrow')
    reload()
    fish()
    tap('resume')
    tap('go:naiwa')
    tap('nw:keep')
    assert not page.locator('.nw-knock').count()
    for _ in range(3):
        for cmd in ['look','choices','allow','ok']:
            tap(cmd)
    tap('wake')
    tap('go:window')
    shot('sill')
    tap('nw:tap')
    shot('laugh')
    assert page.evaluate("""() => {
        const rec=JSON.parse(Native.readFile('fish.json')).current;
        const a=FishRules.replay(rec), b=FishRules.replay({...rec,moves:rec.moves.filter(m=>!m.startsWith('nw:'))});
        return a.naiwa==='laugh' && a.queue.length===15 && a.next===3 &&
          JSON.stringify(a.queue)===JSON.stringify(b.queue) && JSON.stringify(a.plot)===JSON.stringify(b.plot)
          && a.energy===b.energy && a.watched===b.watched && !FishRules.apply(a,'nw:tap')
    }""")
    assert not errors, errors
    print('PASS hidden signal, night visit, save/reload, window, original visitors and story')
    page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--out',type=Path)
    folder = parser.parse_args().out
    if folder:
        folder.mkdir(exist_ok=True,parents=True)
    if not all('naiwa/'+a in lab['GAME_FILES'] for a in ('side.png','hop.png','glow.png','bubble.jpg','laugh.jpg')) or not lab['HAS_FISH']:
        print('SKIP requires the optional character and apartment illustrations')
    else:
        with sync_playwright() as pw:
            chromium = pw.chromium.launch()
            run(chromium, folder)
            chromium.close()
