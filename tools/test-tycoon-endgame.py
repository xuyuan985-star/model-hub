"""Offline dev.1 compatibility tests with synthetic saves and real touch navigation."""
import argparse
import json
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

tests = runpy.run_path(str(Path(__file__).with_name("test-tycoon-integration.py")))
Handset = tests["Handset"]

# Fixed touch points in the 740 x 720 scene. Do not read slot coordinates from the app.
DISTRICTS = {
    "sakura": ("soy mart tako cafe ramen crepe matcha",
               [(104, 208), (636, 208), (112, 379), (628, 379), (108, 539), (370, 539), (632, 539)], (370, 190)),
    "akiba": ("gashapon vinyl ita maid manga voice arcade",
              [(104, 128), (285, 187), (85, 396), (296, 409), (608, 335), (137, 533), (587, 532)], (555, 141)),
    "harajuku": ("lolita souffle photo shiba nail jazz aroma",
                 [(109, 173), (370, 163), (631, 173), (94, 365), (646, 365), (167, 541), (573, 541)], (370, 353)),
    "skyline": ("couture onsen vtuber vr kaiseki arena tower",
                [(362, 191), (564, 191), (129, 358), (361, 358), (595, 358), (197, 507), (526, 507)], (145, 141)),
}
ORNAMENTS = [(173, 171), (554, 171), (82, 328), (640, 328), (162, 495), (561, 495)]
SEALED = '[data-ty="unlock-citadel"]'
CTA = '#tyFtueBar [data-ty="ftue-go"]'
MODAL = '#tyModalBox'

PAINT = """() => {
    const proto = CanvasRenderingContext2D.prototype, draw = proto.drawImage;
    const tagged = new WeakMap();
    window.painted = {};
    proto.drawImage = function(img, ...args) {
        const key = img.src ? img.src.split('/').pop() : tagged.get(img);
        if (key) {
            if (this.canvas.id === 'tyStreetCanvas') window.painted[key] = true;
            else tagged.set(this.canvas, key);
        }
        return draw.call(this, img, ...args);
    };
}"""


def fixture(browser):
    seed = Handset(browser, 360, 760)
    try:
        seed.launch()
        game = seed.js("JSON.parse(Native.readFile('game.json'))")
        cards = seed.js("""() => {
            const seen = new Set();
            return Game.catalog().list.map(item => {
                const w = TycoonStage.resolveCardWaifu(item);
                return {key:item.key, name:w.skinName, px:TycoonStage.pxUrl(w.pxFile), creator:item.creator};
            }).filter(x => x.px && !seen.has(x.px) && seen.add(x.px)).slice(0, 28);
        }""")
        shops = seed.js("TycoonData.SHOPS.filter(s=>s.district!=='cosmos').map(({id,name,slots})=>({id,name,slots}))")
        assert len(cards) == len(shops) == 28
        game['collected'] = {c['key']: c['creator'] for c in cards}
        records = {s['id']: dict(owned=True, level=4+i, staffIds=[c['key']] + [None]*(s['slots']-1),
                                 prods=['p1']) for i, (s, c) in enumerate(zip(shops, cards))}
        people = {s['id']: (s['name'], c) for s, c in zip(shops, cards)}
        save = dict(ver=3, gold=1234567890, currentDistrict='sakura', shops=records,
                    unlockedDist={k: True for k in DISTRICTS}, gifts={'g_ribbon': 2},
                    cardStars={c['key']: 2 for c in cards}, wonders={k: 1 for k in DISTRICTS},
                    keep={'v3-extra': 'fixture-only'})
        return {'tycoon.json': save, 'game.json': game}, people
    finally:
        seed.close()


def start(h):
    h.js(PAINT)
    h.launch()


def full(h):
    if '全景' in h.find('[data-ty=toggle-zoom]').inner_text():
        h.tap('[data-ty=toggle-zoom]')
    h.pg.wait_for_timeout(310)
    assert h.js("""() => {
        const a=document.querySelector('#tyStreetCanvas').getBoundingClientRect();
        const b=document.querySelector('#tyWorldViewport').getBoundingClientRect();
        return a.x >= -1 && Math.abs(a.right - b.right) <= 1 &&
            getComputedStyle(document.querySelector('#tySideRail')).flexDirection === 'column';
    }""")


def tap_at(h, point):
    x, y = point
    px, py = h.project(x, y)
    assert h.js('([x,y])=>document.elementFromPoint(x,y)?.id', [px, py]) == 'tyStreetCanvas', (point, px, py)
    h.pg.touchscreen.tap(px, py)
    h.find('#tyModalMask:visible').wait_for()


def painted(h, names):
    h.pg.wait_for_function("names=>names.every(n=>window.painted[n])", arg=names)


def verify_shops(browser, size):
    files, people = fixture(browser)
    h = Handset(browser, *size, files=files, theme='dark' if size[0] == 360 else 'light', reduced=size[0] != 360)
    try:
        start(h)
        initial = h.game()
        h.hittable('.ty-dist-chip', 7)
        for district, (names, points, monument) in DISTRICTS.items():
            h.tap(f'[data-ty=sel-dist][data-id={district}]')
            full(h)
            keys = ['s_'+name for name in names.split()]
            painted(h, [f'town_{district}_map.jpg', f'wonder_{district}.png', *[f'shop_{k}.png' for k in keys]])
            h.shot('map-'+district)
            for key, point in zip(keys, points):
                name, person = people[key]
                ref = files['tycoon.json']['shops'][key]
                tap_at(h, point)
                panel = h.find(MODAL)
                assert name in panel.locator('.ty-shop-title').inner_text(), key
                assert panel.locator('.ty-shop-lv').inner_text() == f"Lv.{ref['level']}", key
                slot = panel.locator(f'.ty-slot.filled[data-sh="{key}"][data-sl="0"]')
                assert person['name'] in slot.inner_text(), key
                img = slot.locator('img')
                assert img.get_attribute('src') == person['px'], key
                assert img.evaluate('async img => {await img.decode();return img.naturalWidth>0}'), key
                if key == 's_tower':
                    slot.scroll_into_view_if_needed()
                    h.shot('shop-tower')
                h.back()
            tap_at(h, monument)
            assert h.js("d=>TycoonData.WONDERS[d].name", district) in h.find(MODAL).inner_text()
            h.back()
        h.pg.reload(wait_until='networkidle')
        h.launch()
        assert h.game() == initial
        saved = h.saved()
        assert saved['balance'] == 'classic' and saved['ftueDone']
        assert saved['wonders'] == {**files['tycoon.json']['wonders'], 'cosmos': 0}
        original = files['tycoon.json']['shops']
        assert {k: saved['shops'][k] for k in original} == original
        new = [v for k, v in saved['shops'].items() if k not in original]
        assert len(new) == 7 and all(not st['owned'] and st['level'] == 0 for st in new)
        assert not saved['unlockedDist']['cosmos']
        for key in ('keep', 'cardStars', 'gifts'):
            assert saved[key] == files['tycoon.json'][key], key
        assert all(saved['unlockedDist'][d] for d in DISTRICTS) and not saved['unlockedDist']['citadel']
        print("PASS", h.label, "v3 / 28 stores with distinct pixel staff / 4 wonders / reload")
    finally:
        h.close()


def verify_hard(browser):
    h = Handset(browser, 320, 640, files={'tycoon.json': dict(ver=3, gold=160, shops={}, play=dict(ver=1, dive=dict(clears=1, best=12)))})
    try:
        start(h)
        h.water()
        h.tap('#p2Entry')
        h.tap('[data-p2=diff][data-v=hard]')
        assert h.saved()['play']['dive']['diff'] == 'hard'
        h.tap('[data-p2=start]')
        h.pg.wait_for_function("""() => {
            const pic = document.querySelector('[data-p2=node][data-i="0"] img.p2-node-sprite');
            return pic && pic.naturalWidth > 0 && pic.src.includes('/tycoon/foe_');
        }""")
        route_pic = h.find('[data-p2=node][data-i="0"] img.p2-node-sprite').get_attribute('src')
        h.tap('[data-p2=node][data-i="0"]')
        h.pg.wait_for_function("() => document.querySelector('img.p2-foe-sprite')?.naturalWidth > 0")
        assert h.find('img.p2-foe-sprite').get_attribute('src') == route_pic
        assert h.js("""() => {
            const box = s => document.querySelector(s).getBoundingClientRect();
            return box('.p2-intent-pill').bottom <= box('img.p2-foe-sprite').top;
        }""")
        h.shot('hard-start')
        h.hittable('#p2Foot [data-p2=oc]', 1, 40)
        h.hittable('#p2ActBtns button', 3, 44)
        run = h.saved()['play']['dive']['run']
        assert run['diff'] == 'hard' and run['nodes'][0]['sp'] == 2 and run['nodes'][0]['armor'] > 0
        assert '克制' not in h.find('#p2ActBtns').inner_text()
        # Keep a deterministic enemy alive as long as needed for two identical moves and one overclock.
        h.js("""() => {
            const r = Tycoon.state().play.dive.run;
            r.envId = 'sakura_wind'; r.envLeft = 4;
            const n = r.nodes[0];
            n.hp = n.hpMax = 5000; n.atk = 1;
        }""")
        h.tap('[data-act=guard]')
        assert h.find('.p2-fatigued[data-act=guard]').count() == 1
        first = h.saved()['play']['dive']['run']
        assert first['nodes'][0]['sp'] == 3
        h.tap('[data-act=guard]')
        repeat = h.saved()['play']['dive']['run']
        assert repeat['nodes'][0]['sp'] == 4 and repeat['ult'] == first['ult']
        h.tap('[data-p2=oc]')
        assert h.find('.p2-fatigued').count() == 0
        assert '回血12%' in h.find('#p2ActBtns').inner_text()
        assert '削甲2' in h.find('#p2ActBtns').inner_text()
        assert h.js("Array.from(document.querySelectorAll('#p2ActBtns button')).every(b => b.scrollWidth <= b.clientWidth + 1)")
        h.shot('hard-overclock')
        h.tap('[data-act=rush]')
        boosted = h.saved()['play']['dive']['run']
        assert boosted['nodes'][0]['sp'] == 3 and boosted['ult'] == 3
        assert boosted['nodes'][0]['armor'] < run['nodes'][0]['armor']
        h.shot('hard-ult')
        h.hittable('#p2ActBtns button', 4, 44)
        h.back()
        h.pg.reload(wait_until='networkidle')
        h.launch()
        h.tap('#p2Entry')
        resume = h.js('Tycoon.state().play.dive.run')
        assert resume['diff'] == 'hard' and resume['ult'] == 3
        for k in ('armor', 'sp', 'lastMove', 'turn'):
            assert resume['nodes'][0][k] == boosted['nodes'][0][k], k
        h.tap('[data-act=ult]')
        assert h.saved()['play']['dive']['run']['ult'] == 0
        print("PASS hard difficulty / armor / SP / fatigue / overclock / reload / ultimate")
    finally:
        h.close()


def burst(h):
    h.tap('#tyBurstMask [data-burst-ok]')
    h.find('#tyBurstMask').wait_for(state='detached')


def verify_citadel(browser):
    files, _ = fixture(browser)
    old = files['tycoon.json']
    old.update(gold=9_000_000_000_000, diamonds=800, wonders={k: 5 for k in DISTRICTS},
               play=dict(ver=1, dive=dict(clears=1, hardClears=1)))
    old['shops']['s_tower']['level'] = 50
    h = Handset(browser, 360, 784, files=files, theme='dark')
    try:
        start(h)
        h.tap('[data-ty=sel-dist][data-id=citadel]')
        assert h.find(SEALED).is_enabled()
        h.tap(SEALED)
        burst(h)
        assert h.saved()['unlockedDist']['citadel']
        h.tap('[data-ty=citadel-invest][data-mode="stage"]')
        assert h.saved()['citadel']['invested'] == 20_000_000_000
        h.back()
        h.pg.reload(wait_until='networkidle')
        start(h)
        full(h)
        tap_at(h, (363, 317))
        for level in (80, 200, 350, 500):
            h.tap('[data-ty=citadel-invest][data-mode="stage"]')
            assert h.saved()['citadel']['invested'] == level * 1_000_000_000
        burst(h)
        h.back()
        orns = h.js('TycoonData.CITADEL_CFG.ornaments')
        assert len(orns) == len(ORNAMENTS)
        for o, pt in zip(orns, ORNAMENTS):
            tap_at(h, pt)
            h.tap(f'#tyModalBox [data-ty=buy-orn][data-id={o["id"]}][data-modal]')
            burst(h)
            assert h.saved()['citadel']['ornaments'][o['id']] == 1
            h.back()
        painted(h, ['citadel_tower.png', 'town_citadel_map.jpg', *[o['img'].split('/')[-1] for o in orns]])
        h.shot('citadel')
        # Simulate existing stored diamonds, then require a manual collect.
        h.js('Tycoon.state().citadel.vault = 4.2')
        tap_at(h, (363, 317))
        h.tap('[data-ty=citadel-harvest]')
        burst(h)
        saved = h.saved()
        assert saved['diamonds'] == 804 and saved['citadel']['totalHarvested'] == 4
        assert 0 < saved['citadel']['vault'] < 1
        h.back()
        h.tap('.ty-pill[data-ty=open-dia-gold]')
        for key in ('large', 'large', 'large', 'medium', 'small'):
            h.tap(f'[data-ty=ex-dia-gold][data-id=dg_{key}]')
            burst(h)
        assert h.saved()['diaGoldEx']['used'] == 600 and h.saved()['diamonds'] == 204
        assert not h.find('[data-ty=ex-dia-gold]:enabled').count()
        h.pg.reload(wait_until='networkidle')
        h.launch()
        assert h.saved()['citadel']['totalHarvested'] == 4
        persisted = h.saved()
        assert persisted['diaGoldEx']['used'] == 600
        assert {k: persisted['shops'][k] for k in old['shops']} == old['shops']
        added = [v for k, v in persisted['shops'].items() if k not in old['shops']]
        assert len(added) == 7 and all(not v['owned'] and v['level'] == 0 for v in added)
        assert not persisted['unlockedDist']['cosmos']
        print("PASS citadel / staged investment / 6 ornaments / vault / daily exchange cap / reload")
    finally:
        h.close()


def verify_guide(browser):
    files, _ = fixture(browser)
    h = Handset(browser, 320, 640, files={'game.json': files['game.json']})
    try:
        start(h)
        initial = h.game()
        for step, selector in [('open_shop', '[data-ty=buy-shop][data-sh=s_soy]'),
                               ('claim_q1', '[data-ty=claim-q][data-id=q1]'),
                               ('assign_staff', '[data-ty=assign-modal][data-sl="0"]'),
                               ('open_relic', '[data-ty=open-relic]')]:
            h.tap(f'{CTA}[data-step={step}]')
            h.tap(selector)
            if step == 'claim_q1':
                burst(h)
            elif step == 'assign_staff':
                h.find('[data-ty=do-assign]').first.tap()
                assert h.saved()['shops']['s_soy']['staffIds'][0]
                before = h.saved()['vouchers']
            elif step == 'open_relic':
                h.find('.ty-relic-flip').wait_for()
                h.shot('relic')
                assert h.find('.ty-relic-flip').is_visible()
                burst(h)
            while h.find('#tyModalMask:visible').count():
                h.back()
        h.pg.wait_for_function('Tycoon.state().ftueDone')
        assert h.saved()['vouchers'] == before+1
        assert sum(h.saved()['relics'].values()) == 1
        h.pg.reload(wait_until='networkidle')
        h.launch()
        assert h.find(CTA).is_hidden() and h.saved()['vouchers'] == before+1
        assert initial == h.game()
        print("PASS guided shop / quest / assignment / relic reveal / single voucher / reload")
    finally:
        h.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path)
    parser.add_argument('--only', choices=['maps', 'citadel', 'guide', 'hard'])
    args = parser.parse_args()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
    Handset.shot.__globals__['args'] = args
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        if args.only in (None, 'maps'):
            for size in [(320, 640), (360, 784), (704, 360)]:
                verify_shops(browser, size)
        if args.only in (None, 'citadel'):
            verify_citadel(browser)
        if args.only in (None, 'hard'):
            verify_hard(browser)
        if args.only in (None, 'guide'):
            verify_guide(browser)
        browser.close()
