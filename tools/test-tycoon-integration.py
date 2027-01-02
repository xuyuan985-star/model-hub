"""Offline touch regression via Games > Star Street. All files are synthetic.
Run python tools/test-tycoon-integration.py [--out path] with Playwright Chromium.
"""
import argparse
import json
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name("test-offline.py")))
URL = 'https://app.test/web/index.html'
LANTERN = '[data-ty=sel-dist][data-id=lantern]'
STREET = '#tycoonLayer:not([hidden])'
TITLE = '#p2Layer:not([hidden])'


class Handset:
    def __init__(self, browser, width, height, reduced=True, theme='light', files=None):
        self.errors = []
        self.label = f"{width}x{height}-{theme}-{'reduced' if reduced else 'motion'}"
        self.pg = p = browser.new_page(viewport=dict(width=width, height=height),
                                       reduced_motion='reduce' if reduced else 'no-preference',
                                       has_touch=True, is_mobile=True, color_scheme=theme)
        p.set_default_timeout(4500)
        p.on('pageerror', lambda exc: self.errors.append(str(exc)))
        p.on('requestfailed', self.failed)
        p.route('**/*', offline['local_only'])
        fixtures = {'settings.json': {'theme': theme}, 'duel.json': {'fixture': 117},
                    'game.json': {'starter': 1, 'packs': {'basic': 11, 'sr': 1, 'ssr': 1, 'ur': 1, 'v': {}},
                                  'opens': 0, 'collected': {}, 'dupe': {},
                                  'pity': {k: {'SR': 0, 'SSR': 0, 'UR': 0} for k in ('since', 'best')},
                                  'brawlStats': {'rounds': 3}}}
        fixtures.update(files or {})
        p.add_init_script(offline['SHIM'] + """if (!sessionStorage.launched) {
            sessionStorage.launched = '1';
            const fixtures = """ + json.dumps(fixtures, ensure_ascii=False) + """;
            for (const [k, value] of Object.entries(fixtures))
              localStorage.setItem(k, typeof value === 'string' ? value : JSON.stringify(value));
        }""")
        # Read the map's actual drawing transform, independently of the input handler.
        p.add_init_script("""(() => {
            const proto = CanvasRenderingContext2D.prototype, draw = proto.drawImage;
            proto.drawImage = function(img,...args) {
                if (this.canvas.id === 'tyStreetCanvas' && img.src?.includes('/town_') &&
                    args.length === 8 && args[6] === 740 && args[7] === 720) {
                    const c = this.canvas;
                    c.mapFrame = {matrix:this.getTransform(), fit:c.parentNode.classList.contains('fit-all'),
                                  width:c.clientWidth, height:c.clientHeight, src:img.src};
                }
                return draw.call(this,img,...args);
            };
        })()""")
        self.js = p.evaluate
        self.tap = p.tap
        self.find = p.locator
        p.goto(URL, wait_until='networkidle')

    def failed(self, req):
        if '/assets/tycoon/' in req.url or '/assets/px/' in req.url or '/tycoon' in req.url:
            self.errors.append(req.url)

    def launch(self, blocked=False):
        self.tap('[data-tab=game]')
        self.tap('[data-launch=tycoon]')
        if not blocked:
            self.find(STREET).wait_for()
            self.pg.wait_for_timeout(250)
            if self.find('#tyModalMask:visible').count() and '收益账本' in self.find('#tyModalBox').inner_text():
                self.back()
        else:
            self.pg.wait_for_timeout(290)
            assert not self.find(STREET).count()
        assert not self.errors, self.errors

    def back(self):
        assert self.js('window.__onBack()')
        self.pg.wait_for_timeout(236)

    def shot(self, name, delay=260):
        if args.out:
            self.pg.wait_for_timeout(delay)
            self.pg.screenshot(path=str(args.out / f'{self.label}-{name}.png'))

    def close(self):
        self.pg.close()
        assert not self.errors, self.errors

    def saved(self):
        return self.js("JSON.parse(Native.readFile('tycoon.json'))")

    def game(self):
        return self.js("""() => {
            const data = JSON.parse(Native.readFile('game.json'));
            const {packs, opens, collected, brawlStats, pity, dupe} = data;
            return {packs, opens, collected, brawlStats, pity, dupe, duel: Native.readFile('duel.json')};
        }""")

    def hittable(self, selector, count, min_height=32):
        measures = self.js("""s => [...document.querySelectorAll(s)].map(el => {
            const b = el.getBoundingClientRect();
            const hit = document.elementFromPoint(b.x+b.width/2, b.y+b.height/2);
            return [el.contains(hit), b.width, b.height, b.left, b.top, b.right, b.bottom];
        })""", selector)
        assert len(measures) == count, (selector, measures)
        v = self.pg.viewport_size
        for hit, width, height, x, y, right, bottom in measures:
            assert hit and width >= 40 and height >= min_height, (selector, measures)
            assert x >= -1 and y >= -1 and right <= v['width']+1 and bottom <= v['height']+1, measures

    def water(self):
        self.tap(LANTERN)
        self.find('#p2Entry').wait_for()
        assert self.js("Tycoon.state().currentDistrict === 'lantern'")
        assert self.js("!Tycoon.state().unlockedDist.lantern")
        assert self.js("getComputedStyle(document.querySelector('#tySideRail')).flexDirection === 'column'")

    def project(self, x, y):
        self.pg.wait_for_function("""() => {
            const c = document.querySelector('#tyStreetCanvas'), f = c.mapFrame;
            return f && f.fit === c.parentNode.classList.contains('fit-all') &&
                f.width === c.clientWidth && f.height === c.clientHeight &&
                f.src.endsWith('town_' + Tycoon.state().currentDistrict + '_map.jpg');
        }""")
        return self.js("""([x,y]) => {
            const c = document.querySelector('#tyStreetCanvas'), r = c.getBoundingClientRect();
            const p = new DOMPoint(x,y).matrixTransform(c.mapFrame.matrix);
            return [r.left+p.x*r.width/c.width, r.top+p.y*r.height/c.height];
        }""", [x, y])

    def building(self, x, y, selector):
        px, py = self.project(x, y)
        assert self.js("([x,y])=>document.elementFromPoint(x,y).id", [px, py]) == 'tyStreetCanvas'
        self.pg.touchscreen.tap(px, py)
        self.find('#tyModalBox ' + selector).first.wait_for()
        self.back()
        assert not self.find('#tyModalMask:visible').count()


def city(browser, size, theme, reduced):
    h = Handset(browser, *size, theme=theme, reduced=reduced)
    try:
        h.launch()
        h.hittable('.ty-dist-chip', 5)
        initial = h.game()
        assert h.js("TycoonData.SHOPS.length === 35 && TycoonData.MILESTONES.length === 11")
        assert h.js("TycoonData.PAYBACK_BASE_SEC === 320.9 && Tycoon.state().balance === 'festival-v1'")
        h.shot('01-shops')
        h.water()
        h.hittable('#p2Entry', 1, 44)
        h.tap('[data-ty=toggle-zoom]')
        assert h.js("""document.querySelector('#tyStreetCanvas').getBoundingClientRect().right >=
            document.querySelector('#tyWorldViewport').getBoundingClientRect().right - 1""")
        h.shot('02-water')
        for x, y, button in [(383, 205, 'lm-shrine-pick'), (126, 426, 'lm-alch-add'), (579, 453, 'lm-enter-play')]:
            h.building(x, y, f'[data-ty={button}]')
        h.tap('#tyWorldHint')
        assert h.find('#tyModalBox [data-ty=lm-open]').count() == 3
        h.tap('[data-lm=pavilion]')
        h.tap('#tyModalBox [data-ty=lm-enter-play]')
        h.hittable('[data-p2=start]', 1, 44)
        h.shot('03-embark')
        h.tap('[data-seg=perks]')
        assert h.find('.p2-perks').is_visible()
        h.back()
        h.tap('[data-p2=codex]')
        assert '羁绊' in h.find('#p2Body').inner_text()
        h.back()
        h.tap('[data-p2=start]')
        assert h.saved()['play']['dive']['lanterns'] == 4
        h.shot('04-route')
        h.tap('[data-p2=node][data-i="0"]')
        h.hittable('#p2ActBtns button', 3, 44)
        h.shot('05-combat')
        h.tap('[data-act=guard]')
        if not reduced:
            h.pg.wait_for_function("document.querySelector('#p2ActBtns[aria-busy]') !== null")
            # A second real touch while the previous turn's animation is still running.
            box = h.find('[data-act=guard]').bounding_box()
            h.pg.touchscreen.tap(box['x']+8, box['y']+10)
            h.back()
        h.pg.wait_for_function("!document.querySelector('#p2ActBtns[aria-busy]')")
        current = h.saved()['play']['dive']['run']
        assert current['nodes'][0]['turn'] == 2
        h.hittable('#p2ActBtns button', 4 if current['ult'] == 3 else 3, 44)
        h.shot('06-after-turn')
        h.back()
        h.shot('07-pause')
        assert h.find('[data-p2=resume]').is_visible()
        h.tap('[data-p2=resume]')
        h.back()
        h.back()
        h.back()
        assert not h.find(TITLE).count() and not h.find(STREET).count()
        assert h.game() == initial, (initial, h.game())
        h.pg.reload(wait_until='networkidle')
        h.launch()
        h.tap('#p2Entry')
        assert h.js('Tycoon.state().play.dive.run.nodes[0].turn') == 2
        assert h.js('Tycoon.state().play.dive.run.hp') == current['hp']
        h.back()
        h.tap('[data-p2=settle]')
        h.shot('08-result')
        dive = h.saved()['play']['dive']
        assert dive['run'] is None and dive['runs'] == 1 and dive['lanterns'] == 4 and dive['badge'] == 0
        h.back()
        h.back()
        h.back()
        assert h.game() == initial, (initial, h.game())
        print('PASS', h.label, '5 district controls / right rail / map hit x3 / fight / pause / reload / settlement / other files')
    except Exception:
        h.shot('failed')
        raise
    finally:
        h.close()


def upgrade(browser):
    # v3 without the new balance tag, plus a field written by another client.
    shops = {name: {'owned': True, 'level': 12, 'staffIds': [None, None], 'prods': ['p1']}
             for name in ('s_soy', 's_mart', 's_tako')}
    old = dict(ver=3, gold=950000, shops=shops, currentDistrict='sakura',
               unlockedDist={'sakura': True, 'akiba': True, 'harajuku': True},
               gifts={'g_ribbon': 2}, cardStars={'test-companion': 4}, keep={'mine': True})
    h = Handset(browser, 360, 760, files={'tycoon.json': old})
    try:
        h.launch()
        assert h.js("Tycoon.state().balance === 'classic' && TycoonData.PAYBACK_BASE_SEC === 58")
        assert h.js('TycoonData.SHOPS[1].buyCost === 680 && TycoonData.SHOPS[0].upgBase === 65')
        assert h.js('TycoonData.MILESTONES[0].mult === 1.45 && TycoonData.CALC.levelScale(2) === 1.28')
        assert h.js("JSON.parse(Native.readFile('app-rewards.json')).progress['tycoon.city']") == 3
        h.tap('[data-ty=rewards]')
        assert h.find('[data-achback]').is_visible()
        h.back()
        h.tap('[data-ty-drawer=shops]')
        h.tap('[data-ty=open-wonder]')
        h.tap('[data-ty=build-wonder]')
        assert h.saved()['wonders']['sakura'] == 1
        h.shot('classic-wonder')
        for _ in range(4):
            if not h.find('#tyBurstMask:visible,#tyModalMask:visible').count():
                break
            h.back()
        h.water()
        for key in ('shrine', 'alchemy', 'pavilion'):
            h.tap('#tyWorldHint')
            h.tap(f'[data-lm={key}]')
            if key == 'shrine':
                h.tap('[data-ty=lm-shrine-pick][data-i="0"]')
                assert h.saved()['lanternTickets'] == 2
            elif key == 'alchemy':
                for k in ('berry', 'moon', 'sakura'):
                    h.tap(f'[data-ty=lm-alch-add][data-id={k}]')
                h.tap('[data-ty=lm-alch-brew]')
                assert h.saved()['alchemyCodex'] == {'berry+moon+sakura': 1}
                assert h.saved()['lanternTickets'] == 1
            else:
                h.tap('[data-ty=lm-auc-bid][data-m=buyout]')
                assert h.saved()['auctionCdUntil'] > 0
            for _ in range(4):
                if not h.find('#tyBurstMask:visible,#tyModalMask:visible').count():
                    break
                h.back()
        h.back()
        h.pg.reload(wait_until='networkidle')
        h.launch()
        now = h.saved()
        assert now['balance'] == 'classic' and now['ver'] == 3 and now['keep'] == old['keep']
        assert now['cardStars'] == old['cardStars']
        for name in shops:
            assert now['shops'][name] == old['shops'][name]
        assert h.js("JSON.parse(Native.readFile('app-rewards.json')).progress['tycoon.city']") == 3
        assert h.js("TycoonData.PAYBACK_BASE_SEC === 58 && TycoonData.SHOPS[1].buyCost === 680")
        print('PASS v3 old prices, upgrades, 3/4 district achievement, 3 shops, new landmarks, restore')
    except Exception:
        h.shot('classic-failed')
        raise
    finally:
        h.close()


def unknown(browser):
    for raw in ['{"ver":3,"shops":{},"gold":100,"claimedQuests":[]}',
                '{"ver":3,"shops":{},"gold":100,"relics":{"r_tea":11}}',
                '{"ver":3,"shops":{},"gold":100,"unlockedDist":{"citadel":false,"cosmos":true}}',
                '{"ver":3,"shops":{},"gold":100,"unlockedDist":{"citadel":"false"}}',
                '{"ver":9,"keep":1}', '{"ver":3,"shops":null}', '{"ver":3,',
                '{"ver":3,"shops":{},"gold":100,"citadel":{"invested":"broken"}}',
                '{"ver":3,"shops":{},"gold":100,"diaGoldEx":{"used":-200}}']:
        h = Handset(browser, 340, 688, files={'tycoon.json': raw})
        h.launch(blocked=True)
        h.pg.reload(wait_until='networkidle')
        assert h.js("Native.readFile('tycoon.json')") == raw
        h.close()
    v = {'ver': 4, 'dive': {'lanterns': 1, 'other': 'future'}}
    h = Handset(browser, 340, 688, files={'tycoon.json': {'ver': 3, 'gold': 123, 'shops': {}, 'play': v}})
    h.launch()
    h.water()
    h.tap('#p2Entry')
    assert not h.find(TITLE).count()
    h.back()
    assert h.saved()['play'] == v
    h.close()
    print('PASS invalid / future saves are retained, no silent initialization')


def batch(browser):
    h = Handset(browser, 360, 736, reduced=False)
    try:
        h.launch()
        start = h.game()
        h.tap('#tySideRail [data-ty=goto-gacha]')
        def preview():
            h.tap('#tyModalBox [data-ty=quick-open-all]')
            h.find('#tyBatchMask').wait_for()
            assert 'UR × 1' in h.find('#tyBatchMask').inner_text()
        preview()
        h.shot('batch-review')
        h.back()
        assert h.game() == start
        preview()
        h.tap('[data-ty=cancel-batch]')
        assert h.game() == start
        preview()
        h.tap('[data-ty=open-batch]')
        assert h.find('#tyGachaStage').is_visible()
        h.back()
        h.find('#tyModalBox .ty-gcard').first.wait_for()
        opened = h.game()
        assert opened['opens'] == 10 and opened['packs']['basic'] == 4
        assert not any(opened['packs'][k] for k in ['ur', 'ssr', 'sr'])
        assert h.find('#tyModalBox .ty-gcard').count() >= 10
        h.pg.emulate_media(reduced_motion='reduce')
        assert h.find('#tyModalBox .ty-gcard').evaluate_all("els=>els.every(el=>getComputedStyle(el).opacity==='1')")
        h.shot('reduced-cards')
        assert h.js("""[...document.querySelectorAll('#tyModalBox .ty-gcard img')]
                       .every(i=>i.getAttribute('src').startsWith('assets/px/'))""")
        h.back()
        h.back()
        h.water()
        h.tap('#p2Entry')
        assert h.find('.p2-party .p2-ava').count() > 0
        h.tap('[data-p2=party][data-i="0"]')
        h.find('[data-p2=card]').first.tap()
        h.shot('batch-team')
        h.tap('[data-p2=start]')
        assert h.saved()['play']['dive']['run']['party']
        assert h.game() == opened
        print('PASS two ways to cancel, explicit 10-pack confirmation, reveal skip, pixel roster and night team')
    except Exception:
        h.shot('batch-failed')
        raise
    finally:
        h.close()


def defeat(browser):
    h = Handset(browser, 360, 724, theme='dark')
    try:
        h.launch()
        h.water()
        h.tap('#p2Entry')
        h.tap('[data-p2=start]')
        h.tap('[data-p2=node][data-i="0"]')
        h.js("""() => {
            const r = Tycoon.state().play.dive.run;
            r.hp = 1;
            r.nodes[0].intent = 0;
            r.nodes[0].atk = 500;
        }""")
        h.tap('[data-act=rush]')
        assert h.saved()['play']['dive']['run'] is None
        assert '力竭' in h.find('.p2-result').inner_text()
        assert '15%' in h.find('.p2-result').inner_text()
        h.shot('defeat')
        h.tap('[data-p2=retry]')
        dive = h.saved()['play']['dive']
        assert dive['lanterns'] == 3 and dive['runs'] == 2 and dive['run']['hp'] > 0
        print('PASS synthetic low HP, defeat, 15% retained, retry once, no zero-HP save')
    finally:
        h.close()


def twelve(browser):
    # High attack is set only in the throwaway Playwright fixture to make the
    # full progression deterministic. It is never part of the packaged game.
    h = Handset(browser, 388, 800, theme='dark')
    try:
        h.launch()
        initial = h.game()
        h.water()
        h.tap('#p2Entry')
        h.tap('[data-p2=start]')
        h.js('Tycoon.state().play.dive.run.power = 100000')
        for floor in range(1, 13):
            assert h.js('Tycoon.state().play.dive.run.floor') == floor, floor
            h.tap('[data-p2=node][data-i="0"]')
            h.tap('[data-act=rush]')
            if floor < 12:
                assert h.find('[data-p2=up]').count() == 3
                h.tap('[data-p2=up][data-i="0"]')
            else:
                assert h.saved()['play']['dive']['run']['nodes'][0]['bossPhase'] == 2
                h.shot('boss')
                h.tap('[data-act=rush]')
        state = h.saved()
        dive = state['play']['dive']
        assert dive['run'] is None and dive['badge'] == 14 and dive['clears'] == 1
        assert dive['lanterns'] == 5 and state['relicBoxes'] == 1
        assert state['diamonds'] == 0
        h.shot('complete')
        assert not h.find('#p2EnvBanner, #p2Toasts .p2-toast').count()
        h.tap('[data-seg=perks]')
        h.tap('[data-p2=perk][data-k=hp]')
        assert h.saved()['play']['dive']['perks']['hp'] == 1
        h.back()
        h.back()
        h.back()
        h.tap('#p2Entry')
        assert h.saved()['play']['dive']['clears'] == 1
        assert h.saved()['relicBoxes'] == 1
        assert h.game() == initial
        print('PASS synthetic boosted attack fixture, 12 floors, both boss phases, one clear, no duplicate payout, badge purchase')
    except Exception:
        h.shot('twelve-failed')
        raise
    finally:
        h.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path, help='Optional screenshot directory')
    parser.add_argument('--only', choices=('city', 'upgrade', 'unknown', 'batch', 'defeat', 'twelve'))
    args = parser.parse_args()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            if args.only in (None, 'city'):
                city(browser, (320, 640), 'light', True)
                city(browser, (360, 784), 'dark', False)
                city(browser, (704, 360), 'light', True)
            for test in (upgrade, batch, unknown, defeat, twelve):
                if args.only in (None, test.__name__):
                    test(browser)
        finally:
            browser.close()
