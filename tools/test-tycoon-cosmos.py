"""Real Game Hall -> Star Street taps on isolated v1.1.15 saves. No Android or live network.
Run from a checkout with tag v1.1.15. --apk replays all candidate web assets straight from a local unsigned APK.
"""
import argparse
import json
import mimetypes
from pathlib import Path
import runpy
import subprocess
from urllib.parse import unquote, urlparse
import zipfile

from playwright.sync_api import sync_playwright

suite = runpy.run_path(str(Path(__file__).with_name("test-tycoon-endgame.py")))
Handset = suite['Handset']
offline = Handset.__init__.__globals__['offline']
local_only = offline['local_only']
burst, full, painted = (suite[name] for name in ('burst', 'full', 'painted'))
SHOPS = '[data-ty-drawer="shops"]'
QUESTS = '[data-ty-drawer="quests"]'
COSMOS = '[data-ty="sel-dist"][data-id="cosmos"]'
CITADEL = '[data-ty="sel-dist"][data-id="citadel"]'
UNLOCK = '[data-ty="unlock-dist"][data-id="cosmos"]'
DISTRICTS = ['sakura', 'akiba', 'harajuku', 'skyline']
RELICS = 'neko crt tea radar ticker watch pen music ladle ribbon glow core'.split()
GALAXY = ['s_'+s for s in 'star_tea aurora_bake astral_lib nebula_silk celest_opera chrono_lab dream_palace'.split()]
# Tap within each drawn shop, clear of "招揽" hit regions and the right rail.
POINTS = [(161, 228), (311, 210), (136, 370), (363, 362), (164, 518), (346, 518), (587, 518)]
OLD = '8031a5aecf49862b6ae8ffcfcf6dc8b3f23562e0'


BASE_SHIM=offline['SHIM']

def audit_session(signed):
    offline['SHIM']=BASE_SHIM+r"""
        Native.accountConfigured=()=>true;
        Native.accountSaved=()=>""" + ('true' if signed else 'false') + r""";
        Native.accountRequest=(id,op)=>{
            sessionStorage.audit=JSON.stringify([...JSON.parse(sessionStorage.audit||'[]'),op]);
            setTimeout(()=>__accountDone(id,JSON.stringify({ok:true,account:'isolated',nickname:'离线测试',
                expiresAt:2000000000,access:{active:false}})),5);
            return true;
        };
        const priorHttp=Native.http;
        Native.http=(id,opts)=>{
            if(/\/v1\/|\/account\/|\/pool\/|\/api\/(auth|game|xp)/.test(JSON.parse(opts).url))
                sessionStorage.attemptedApi='true';
            return priorHttp(id,opts);
        };
        const writeSave=Native.writeFile;
        Native.writeFile=(name,text)=>{
            if(/account|credit|provider|api-key/i.test(name)) sessionStorage.accountWrite='true';
            return writeSave(name,text);
        };
    """

def audit(h,signed):
    ops=h.js("JSON.parse(sessionStorage.audit||'[]')")
    assert all(op in ('status','capabilities') for op in ops),ops
    assert h.js('Native.accountSaved()')==signed
    assert h.js('!sessionStorage.attemptedApi&&!sessionStorage.accountWrite')
    print('PASS blocked external transport, synthetic signed-in =',signed,'account ops',ops,'no account write, pool or model request')

def snapshot(h, name):
    if args.out:
        h.pg.wait_for_timeout(270)
        h.pg.screenshot(path=str(args.out/(name+'.png')))

class Assets:
    def __init__(self, apk):
        self.old = True
        self.apk = zipfile.ZipFile(apk) if apk else None
        self.used = set()
        self.legacy = {}
        for name in ('js/tycoon-data.js', 'js/tycoon-stage.js', 'js/tycoon-play.js', 'js/tycoon.js',
                     'css/tycoon.css', 'js/game-trophies.js', 'js/reward-center.js'):
            self.legacy['/web/'+name] = subprocess.check_output(['git', 'show', OLD+':web/'+name])

    def route(self, route):
        url = urlparse(route.request.url)
        path = unquote(url.path)
        if url.hostname != 'app.test' or not path.startswith('/web/'):
            return route.abort()
        if self.old and path in self.legacy:
            return route.fulfill(body=self.legacy[path], content_type=mimetypes.guess_type(path)[0])
        if not self.apk or self.old:
            return local_only(route)
        try:
            body = self.apk.read('assets'+path)
        except KeyError:
            return route.abort()
        self.used.add(path)
        return route.fulfill(body=body, content_type=mimetypes.guess_type(path)[0] or 'application/octet-stream')


def open_old(browser, assets, width, save):
    assets.old = True
    h = Handset(browser, width, 780, theme='light' if width == 320 else 'dark',
                files={'tycoon.json': save,
                       'app-rewards.json': dict(version=1, claimed={'tycoon.start': 1}, progress={'tycoon.start': 1})})
    # Freeze only Date. Animations and the actual touch handlers run normally.
    h.pg.clock.set_fixed_time(h.js("new Date().toISOString()"))
    h.launch()
    assert h.js("TycoonData.SHOPS.length===28 && TycoonData.QUESTS.length===37")
    assert not h.find(COSMOS).count()
    return h


def reopen(h, assets):
    h.pg.wait_for_timeout(350)
    assets.old = False
    h.pg.reload(wait_until='networkidle')
    h.js(suite['PAINT'])
    h.launch()
    assert h.js("TycoonData.SHOPS.length===35 && TycoonData.QUESTS.length===44")
    assert not h.errors, h.errors


def quest(q):
    return f'[data-ty="claim-q"][data-id="{q}"]'


def card(h, q):
    return h.find(quest(q)).locator('..').inner_text()


def read(h):
    return h.js("JSON.parse(JSON.stringify(Tycoon.state()))")


def assert_claimed(h, q, paid=None):
    b = h.find(quest(q))
    assert b.is_disabled() and b.inner_text() == '已领取', card(h, q)
    text = card(h, q)
    assert ('奖励已入账' if paid is None else '已入账 +') in text, text
    if paid is not None:
        assert h.saved()['claimedQuestGold'][q] == paid
    before, disk = read(h), h.saved()
    # An out-of-date DOM or duplicate event must not be able to pay a second time.
    b.evaluate("b=>{b.disabled=false;b.click();b.disabled=true}")
    assert not h.find('#tyBurstMask').count()
    assert_funds(before, read(h))
    assert_funds(disk, h.saved())


def assert_funds(before, after):
    for key in ('gold', 'vouchers', 'intelCards', 'relicBoxes', 'gifts', 'claimedQuests',
                'claimedQuestGold', 'fever', 'feverUntil', 'unlockedDist'):
        assert before.get(key) == after.get(key), (key, before.get(key), after.get(key))


def pay(h, q, amount, old=False):
    label = card(h, q)
    if amount < 10000:
        assert f'+{amount:,}金' in label, label
    before = read(h)
    h.tap(quest(q))
    if not old:
        rewards=h.find('#tyBurstMask .ty-burst-item')
        assert rewards.count()>0 and rewards.evaluate_all("els=>els.every(el=>getComputedStyle(el).opacity==='1')")
    burst(h)
    now = h.saved()
    assert now['claimedQuests'][q] == 1
    assert now['gold'] == before['gold'] + amount, (q, before['gold'], now['gold'], amount)
    assert_funds(now, read(h))
    print('PASS', '10121' if old else 'candidate', q, 'gold', before['gold'], '->', now['gold'], 'paid', amount)
    if not old:
        assert_claimed(h, q, amount)


def fail_write(h, selector):
    before = read(h)
    disk = h.saved()
    h.js("""()=>{const w=Native.writeFile; window.restoreWrite=()=>{Native.writeFile=w;};
        Native.writeFile=(name,text)=>name==='tycoon.json'?false:w(name,text);}""")
    try:
        h.tap(selector)
        assert not h.find('#tyBurstMask').count()
        assert_funds(before, read(h))
        assert_funds(disk, h.saved())
        assert h.find(selector).is_enabled()
    finally:
        h.js('restoreWrite()')


def close_pages(h):
    for _ in range(5):
        if not h.find('#tyModalMask:visible').count():
            return
        h.back()
    raise AssertionError('modal stack did not close')


def protected(h, initial):
    assert h.game() == initial
    app = h.js("JSON.parse(Native.readFile('app-rewards.json'))")
    assert app['claimed'] == {'tycoon.start': 1}, app
    return app

def classic(browser, assets):
    # Save A. Classic prices, old cap of five, pre-existing reward paid by the real 10121 handler.
    save = dict(ver=3, gold=2000, shops={'s_soy': dict(owned=True, level=5, staffIds=[None, None], prods=[])},
                keep={'fixture': 'classic'}, ftueDone=True, relicBoxes=59,
                relics={'r_'+r: 5 for r in RELICS}, vouchers=3, intelCards=2)
    h = open_old(browser, assets, 320, save)
    try:
        initial = h.game()
        h.tap(QUESTS)
        pay(h, 'q1', 80, old=True)
        assert '+350金' in card(h, 'q3')
        snapshot(h,'old-classic')
        before = h.saved()
        reopen(h, assets)
        assert read(h)['keep'] == save['keep']
        assert read(h)['balance'] == 'classic' and read(h)['relics'] == save['relics']
        assert read(h)['shops']['s_soy'] == before['shops']['s_soy']
        assert read(h)['gold'] == before['gold']
        assert h.js("TycoonData.SHOPS[1].buyCost===680 && TycoonData.CALC.levelScale(2)===1.28")
        h.tap(QUESTS)
        assert_claimed(h, 'q1')
        assert '+120金' not in card(h, 'q1')
        snapshot(h,'upgraded-classic')
        # 2.07 * (1 + 4*0.28) * (1 + 5*0.15 + 5*0.22). No temporary multipliers.
        value = round(2.07 * 2.12 * 2.85 * 75)
        assert h.find(quest('q40')).is_disabled()
        fail_write(h, quest('q3'))
        pay(h, 'q3', value)
        assert h.saved()['relicBoxes'] == 61 and h.saved()['intelCards'] == 3
        assert h.saved()['vouchers'] == 4
        close_pages(h)
        h.tap('[data-ty-drawer=exp]')
        assert 'Lv.5/10' in h.find('#tyModalBox').inner_text()
        h.tap('[data-ty=open-relic-all]')
        burst(h)
        assert sum(h.saved()['relics'].values()) == 110
        h.tap('[data-ty=open-relic-all]')
        burst(h)
        assert h.saved()['relics'] == {'r_'+r: 10 for r in RELICS}
        assert h.saved()['relicBoxes'] == 0 and h.saved()['vouchers'] == 5
        close_pages(h)
        h.tap(QUESTS)
        assert_claimed(h, 'q3', value)
        pay(h, 'q40', 500_000_000)
        after = h.saved()
        reopen(h, assets)
        assert_funds(after, read(h))
        assert read(h)['relics'] == after['relics']
        h.tap(QUESTS)
        for q, paid in [('q1', None), ('q3', value), ('q40', 500_000_000)]:
            assert_claimed(h, q, paid)
        protected(h, initial)
        audit(h,False)
        print('PASS A classic v3, legacy q1, failed write/real retry q3, all 12 relics Lv.5 to Lv.10, 1 overflow, q40, reload')
    finally:
        h.close()

def advanced(level=49):
    owned = {'s_'+key: dict(owned=True, level=1, prods=[]) for keys, _, _ in suite['DISTRICTS'].values()
             for key in keys.split()}
    owned['s_tower']['level'] = level
    return dict(ver=3, balance='festival-v1', gold=1_000_000_000_000_000, shops=owned,
                unlockedDist={k: True for k in DISTRICTS}, wonders={k: 5 for k in DISTRICTS},
                play=dict(ver=1, dive=dict(clears=1, hardClears=1)), ftueDone=True,
                keep={'fixture': 'festival'}, currentDistrict='skyline', vouchers=1)


def tap_shop(h, key):
    h.tap(f'[data-ty=buy-shop][data-sh={key}]')
    assert h.saved()['shops'][key]['level'] == 1, key


def no_bypass(h):
    original=read(h)['currentDistrict']
    h.tap(COSMOS)
    assert read(h)['currentDistrict']==original and h.saved()['currentDistrict']==original
    snapshot(h,'locked')
    assert '需先开启第六街区' in h.find('#tyModalBox').inner_text()
    assert h.find(UNLOCK).is_disabled()
    before = read(h)
    # Independently challenge the action handler, including a generic unlock aimed at the citadel.
    h.find(UNLOCK).evaluate("""b=>{b.disabled=false;b.click();b.dataset.id='citadel';
                               b.click();b.dataset.id='cosmos';b.disabled=true}""")
    assert not h.find('#tyBurstMask').count()
    assert_funds(before, read(h))
    assert not h.saved()['unlockedDist']['cosmos'] and not h.saved()['unlockedDist']['citadel']
    close_pages(h)


def festival(browser, assets):
    # Save B. The player has the four Lv.5 wonders and a hard clear, but is one level short.
    save = advanced()
    h = open_old(browser, assets, 360, save)
    try:
        initial = h.game()
        h.tap(QUESTS)
        pay(h, 'q3', 350, old=True)
        assert '+80金' in card(h, 'q1')
        old = h.saved()
        reopen(h, assets)
        h.hittable('.ty-dist-chip', 7)
        assert read(h)['keep'] == save['keep'] and read(h)['balance'] == 'festival-v1'
        migrated = read(h)['shops']
        assert all(migrated[k] == v for k, v in old['shops'].items())
        h.tap(QUESTS)
        assert_claimed(h, 'q3')
        assert h.find(quest('q39')).is_disabled()
        pay(h, 'q1', 120)
        assert h.saved()['vouchers'] == 2
        close_pages(h)
        no_bypass(h)
        h.tap(CITADEL)
        assert h.find(suite['SEALED']).is_disabled()
        close_pages(h)
        h.tap('[data-ty=sel-dist][data-id=skyline]')
        h.tap(SHOPS)
        h.tap('[data-ty=upg-shop][data-sh=s_tower]')
        assert h.saved()['shops']['s_tower']['level'] == 50
        close_pages(h)
        # Being eligible is still not the same as opening the sixth district.
        no_bypass(h)
        h.tap(CITADEL)
        fail_write(h, suite['SEALED'])
        h.tap(suite['SEALED'])
        burst(h)
        close_pages(h)
        assert h.saved()['unlockedDist']['citadel'] and not h.saved()['unlockedDist']['cosmos']
        assert h.saved()['citadel']['invested'] == 0
        h.tap(COSMOS)
        assert h.find(UNLOCK).is_enabled() and '5400.00亿' in h.find(UNLOCK).inner_text()
        snapshot(h,'eligible')
        fail_write(h, UNLOCK)
        assert read(h)['currentDistrict']==h.saved()['currentDistrict']=='citadel'
        cash = read(h)['gold']
        h.tap(UNLOCK)
        burst(h)
        assert h.saved()['gold'] == cash - 540_000_000_000
        assert h.saved()['unlockedDist']['cosmos']
        close_pages(h)
        h.tap(QUESTS)
        assert h.find(quest('q38')).is_disabled()
        assert '4000.00亿' in card(h, 'q39')
        pay(h, 'q39', 400_000_000_000)
        assert h.saved()['vouchers'] == 8 and h.saved()['intelCards'] == old['intelCards'] + 5
        close_pages(h)
        h.tap(SHOPS)
        for i, key in enumerate(GALAXY):
            tap_shop(h, key)
            if i == 1:
                h.tap('[data-ty=open-wonder][data-id=cosmos]')
                assert h.find('#tyModalBox button:disabled').filter(has_text='需在本街开业满 3 家').count() == 1
                h.back()
        h.tap('[data-ty=open-wonder][data-id=cosmos]')
        fail_write(h,'[data-ty=build-wonder][data-id=cosmos]')
        assert read(h)['wonders']['cosmos']==0
        h.tap('[data-ty=build-wonder][data-id=cosmos]')
        burst(h)
        close_pages(h)
        assert h.saved()['wonders']['cosmos'] == 1
        h.tap(QUESTS)
        pay(h, 'q41', 80_000_000_000_000)
        for q in ('q42', 'q43', 'q44'):
            assert h.find(quest(q)).is_disabled()
        state = h.saved()
        reopen(h, assets)
        assert_funds(state, read(h))
        assert read(h)['shops'] == state['shops'] and read(h)['wonders'] == state['wonders']
        assert read(h)['currentDistrict'] == 'cosmos'
        h.tap(QUESTS)
        for q, amt in [('q1', 120), ('q3', None), ('q39', 400_000_000_000), ('q41', 80_000_000_000_000)]:
            assert_claimed(h, q, amt)
        close_pages(h)
        full(h)
        painted(h, ['town_cosmos_map.jpg', 'wonder_cosmos.png'] + ['shop_'+k+'.png' for k in GALAXY])
        snapshot(h,'cosmos')
        for point, key in zip(POINTS, GALAXY):
            suite['tap_at'](h, point)
            assert h.find(f'#tyModalBox [data-ty=upg-shop][data-sh={key}]').count() == 1, key
            h.back()
        suite['tap_at'](h, (587, 155))
        assert '银河星穹大圣堂' in h.find('#tyModalBox').inner_text()
        h.back()
        assert protected(h, initial)['progress']['tycoon.city'] == 4
        print('PASS B Lv.49→50, gated before and after qualifying for VI, unlock VI then VII, seven shops, wonder, q39/q41, reload and all map hits')
        h.tap('#tySideRail [data-ty=fest-modal]')
        fail_write(h,'[data-ty=start-fest][data-id=f_cosmos]')
        assert not read(h)['activeFestival']
        h.tap('[data-ty=start-fest][data-id=f_cosmos]')
        painted(h, ['fest_prop_cosmos.png', 'banner_cosmos.png'])
        before = h.saved()
        point = h.project(468, 510)
        for _ in range(11):
            h.pg.touchscreen.tap(*point)
        snapshot(h,'festival')
        h.js('()=>{const w=Native.writeFile;window.restoreWrite=()=>{Native.writeFile=w;};Native.writeFile=(k,v)=>k!=="tycoon.json"&&w(k,v);}')
        try:
            h.pg.touchscreen.tap(*point)
            assert not h.find('#tyBurstMask').count()
            assert read(h)['activeFestival']['clicks']==11 and not read(h)['activeFestival']['goalDone']
            for k in ['relicBoxes','vouchers','intelCards','gifts','festWinCount']:
                assert read(h)[k]==before[k] and h.saved()[k]==before[k]
        finally:h.js('restoreWrite()')
        h.pg.touchscreen.tap(*point)
        prizes=h.find('#tyBurstMask .ty-burst-item')
        assert prizes.count()==5 and prizes.evaluate_all("els=>els.every(el=>getComputedStyle(el).opacity==='1')")
        assert h.find('#tyBurstMask .k-item b').all_text_contents()==['×3','×1','×1','×1']
        snapshot(h,'award')
        burst(h)
        won = h.saved()
        assert won['activeFestival']['goalDone'] and won['activeFestival']['clicks'] == 12
        assert won['festWinCount'] == before['festWinCount'] + 1
        for k, delta in [('vouchers', 1), ('intelCards', 1), ('relicBoxes', 3)]:
            assert won[k] == before[k] + delta, k
        reopen(h, assets)
        full(h)
        h.pg.touchscreen.tap(*h.project(468, 510))
        assert read(h)['festWinCount'] == won['festWinCount']
        assert read(h)['relicBoxes'] == won['relicBoxes']
        assert not h.find('#tyBurstMask').count()
        print('PASS Cosmos festival interrupted save, retry, one payout and no duplicate on reload')
        badge(h,initial)
        audit(h,True)
    finally:
        h.close()


def badge(h, initial):
    close_pages(h)
    h.back()
    h.tap('[data-launch=ach]')
    h.tap('[data-app-game=tycoon]')
    assert h.find('[data-wear="tycoon.start"]').count()==1
    assert not h.find('[data-app-claim="tycoon.start"]').count()
    before=h.js('RewardCenter.claimedXp()')
    h.tap('[data-app-claim="tycoon.city"]')
    assert h.js('RewardCenter.claimedXp()')==before+90
    assert h.game()==initial
    h.tap('[data-achg=tycoon]')
    assert '樱花至星穹' in h.find('.rc-dialog').inner_text()
    h.tap('[data-trophy=tycoon-city]')
    packs=h.game()['packs']
    assert packs==dict(initial['packs'],ssr=initial['packs']['ssr']+1)
    assert not h.js("Game.takeRewards('tycoon','tycoon-city')")
    h.pg.reload(wait_until='networkidle')
    h.tap('[data-tab=game]')
    h.tap('[data-launch=ach]')
    h.tap('[data-app-game=tycoon]')
    assert h.find('[data-wear="tycoon.city"]').count()==1
    assert not h.find('[data-app-claim="tycoon.city"]').count()
    assert h.js('RewardCenter.claimedXp()')==before+90
    assert h.game()['packs']==packs and not h.js("Game.takeRewards('tycoon','tycoon-city')")
    snapshot(h,'retained-badge')
    print('PASS real hall badge retained, 4-street city +90 XP and SSR pack +1 once across reload')

def late(browser, assets):
    # Additional candidate boundary fixtures, separate from the two upgraded 10121 saves.
    assets.old=False
    for lv,q,amount,label in [(1,'q42',4_500_000_000_000_000,'4500.00万亿'),
                              (50,'q43',25_000_000_000_000_000,'2.50京'),
                              (100,'q44',200_000_000_000_000_000,'20.00京')]:
        save=advanced(50)
        save.update(currentDistrict='cosmos',gold=0,citadel=dict(invested=500_000_000_000))
        save['unlockedDist'].update(citadel=True,cosmos=True)
        save['wonders']['cosmos']=5 if lv==1 else 0
        for k in GALAXY:
            save['shops'][k]=dict(owned=True,level=lv if k==GALAXY[-1] else 1,prods=[])
        h=Handset(browser,360,780,files={'tycoon.json':save})
        try:
            h.pg.clock.set_fixed_time(h.js('new Date().toISOString()'))
            h.launch()
            h.tap(QUESTS)
            assert label in card(h,q),card(h,q)
            if lv<100:assert h.find(quest('q44')).is_disabled()
            pay(h,q,amount)
            if lv==1:
                assert h.find(quest('q43')).is_disabled()
                snapshot(h,'late-receipt')
            reopen(h,assets)
            h.tap(QUESTS)
            assert_claimed(h,q,amount)
        finally:h.close()
    # An old player who had completed the tower can claim q38 without paying again.
    save=advanced(50)
    save['unlockedDist']['citadel']=True
    save.update(citadel=dict(invested=500_000_000_000),gold=0)
    h=open_old(browser,assets,360,save)
    try:
        reopen(h,assets)
        h.tap(QUESTS)
        assert '60.00万亿' in card(h,'q38'),card(h,'q38')
        pay(h,'q38',60_000_000_000_000)
        assert h.find(quest('q39')).is_disabled()
        assert h.saved()['citadel']['invested']==500_000_000_000
        reopen(h,assets)
        h.tap(QUESTS)
        assert_claimed(h,'q38',60_000_000_000_000)
    finally:h.close()
    # Contradictory access flags must never be repaired by silently unlocking VI.
    for flags in [dict(cosmos=True,citadel=False),dict(cosmos=False,citadel='false')]:
        save=advanced()
        save['unlockedDist'].update(flags)
        h=Handset(browser,320,710,files={'tycoon.json':save})
        try:
            h.launch(blocked=True)
            assert h.saved()==save
        finally:h.close()
    print('PASS q38 and q42–44 receipt boundaries, impossible unlock flags preserved without overwrite')


def main():
    global args
    parser = argparse.ArgumentParser()
    parser.add_argument('--apk', type=Path)
    parser.add_argument('--only', choices=['classic', 'festival', 'late'])
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    assets = Assets(args.apk)
    offline['local_only'] = assets.route
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            for test in (classic, festival, late):
                if args.only in (None, test.__name__):
                    audit_session(test==festival)
                    test(browser, assets)
        finally:
            browser.close()
    if assets.apk:
        assets.apk.close()
        assert all(path in assets.used for path in assets.legacy)
        if args.only != 'classic':
            assert '/web/assets/tycoon/town_cosmos_map.jpg' in assets.used
        print('PASS direct APK web replay, distinct files', len(assets.used), 'no web fallback for candidate')


if __name__ == '__main__':
    main()
