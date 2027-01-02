"""Offline Android-sized regression tests for trophies and the one-way reveal stack."""
import runpy
from pathlib import Path

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def pack_achievements(page):
    page.tap('[data-tab=game]')
    page.tap('[data-launch=pack]')
    page.tap('[data-seg=ach]')
    assert page.locator('[data-take-game=pack]').count() == 1
    assert not page.locator('.rc-dialog [data-app-game], .rc-dialog [data-rc-wall]').count()
    assert page.inner_text('#rcTitle') == '抽卡成就'
    page.tap('[data-tcat=milestone]')
    page.tap('[data-tfilter=pending]')
    assert not page.locator('.rc-dialog [data-app-game]').count()
    page.tap('[data-achback]')
    assert page.is_visible('#gpPack') and not page.locator('.rc-dialog').count()
    page.tap('[data-seg=ach]')
    page.evaluate('window.__onBack()')
    assert page.is_visible('#gpPack') and not page.locator('.rc-dialog').count()
    page.tap('[data-hall]')
    page.tap('[data-launch=ach]')
    page.tap('[data-achg=pack]')
    page.tap('[data-app-game=pack]')
    assert page.is_visible('[data-app-take=pack]')
    print('Pack achievements stay in the game, global badge navigation preserved')


def live_achievements(page):
    page.tap('[data-tab=game]')
    assert page.evaluate('GameTrophies.games.map(g=>g.id)') == ['pack','tycoon','brawl','duel']
    assert page.evaluate("""()=>{
        const unlockedDist={sakura:true,lantern:true,citadel:true,cosmos:true,unknown:true};
        if(GameTrophies.districts({unlockedDist})!==1)return false;
        Object.assign(unlockedDist,{akiba:true,harajuku:true,skyline:true});
        return GameTrophies.districts({unlockedDist})===4;
    }""")
    # A completed brawl must update the hall immediately, before opening the reward dialog.
    page.evaluate('Game.recordBrawl(1,[0,1],false,false)')
    record=page.evaluate('Game.brawlStats()')
    assert page.evaluate("JSON.parse(Native.readFile('app-rewards.json')).progress['brawl.seat']") == 1
    assert page.get_attribute('[data-launch=ach]','data-ready')
    page.tap('[data-launch=ach]')
    assert not page.locator('[data-app-game=fish], [data-achg=fish]').count()
    assert '已达成 1 / 5' in page.inner_text('[data-app-game=brawl]')
    page.tap('[data-app-game=brawl]')
    page.tap('[data-app-claim="brawl.seat"]')
    page.tap('[data-achg=brawl]')
    before=page.evaluate('Game.packCounts().basic')
    page.tap('[data-trophy=brawl-match]')
    assert page.evaluate('Game.packCounts().basic')==before+2
    assert not page.evaluate("Game.takeRewards('brawl','brawl-match')")
    for _ in range(2):
        page.reload(wait_until='networkidle')
        page.tap('[data-tab=game]')
        page.tap('[data-launch=ach]')
        page.tap('[data-app-game=brawl]')
        assert page.locator('[data-badge="brawl.seat"].claimed').count()==1
        assert '15 XP' in page.inner_text('.rc-scene')
        assert not page.locator('[data-app-claim="brawl.seat"]').count()
        assert page.evaluate('Game.packCounts().basic')==before+2
        assert page.evaluate('Game.brawlStats()')==record
        assert page.evaluate("Game.rewardBook('brawl').rows.find(r=>r.id==='brawl-match').claimed")
        assert not page.evaluate("requests.some(r=>/point|reward|wallet/.test(r))")
    print('Brawl -> live hall badge -> one claim, stable XP and packs after two restarts')


def trophies(page):
    # Simulate a save created before the trophy room existed.
    page.evaluate("""() => {
        Game.grantPacks({basic:10});
        const old=JSON.parse(Native.readFile('game.json'));
        delete old.earned;
        delete old.brawlStats;
        old.ach={'mem-first-open':1,'open-10':1};
        old.got={'first-sr':1};
        old.drawn=old.opens=55;
        old.counts.R=55;
        old.lvGift=2;
        localStorage.setItem('old',JSON.stringify(old));
        localStorage.setItem('duel.json',JSON.stringify({win:1,lose:0,draw:0}));
    }""")
    page.add_init_script("""if(localStorage.old){
        localStorage.setItem('game.json',localStorage.old);
        localStorage.removeItem('old');
    }""")
    page.reload(wait_until='networkidle')
    page.evaluate("""() => {
        const s=Tycoon.state();
        s.shops.s_soy.owned=true;
        s.shops.s_soy.level=12;
        Game.recordBrawl(1,[0,1],false,false);
    }""")
    click = page.tap
    click('[data-tab=game]')
    click('[data-launch=ach]')
    assert page.locator('[data-achg]').count() == page.evaluate('GameTrophies.games.length')
    assert not page.locator('[data-take-game]').count()
    before = page.evaluate('Game.packCounts()')
    click('[data-app-game=duel]')
    click('[data-app-claim="duel.first"]')
    click('[data-wear="duel.first"]')
    click('[data-app-filter=claimed]')
    assert page.locator('.rc-row').count()==1
    assert page.evaluate('Game.packCounts()') == before
    click('[data-achback]')
    click('[data-app-game=pack]')
    click('[data-app-take=pack]')
    badges=page.evaluate("JSON.parse(Native.readFile('app-rewards.json'))")
    assert set(badges['claimed'])=={'pack.first','pack.ten','duel.first'}
    assert badges['wearing']=='duel.first'
    assert page.evaluate('Game.packCounts()') == before
    click('[data-achback]')
    click('[data-achg=pack]')
    click('[data-tfilter=claimed]')
    assert page.locator('.tr-item').count() == 3
    click('[data-tcat=fixed]')
    assert '第一次抽到 SR' in page.inner_text('.tr-rows')
    click('[data-tcat=milestone]')
    assert '开启 10 个卡包' in page.inner_text('.tr-rows')
    click('[data-achback]')
    click('[data-achg=duel]')
    before = page.evaluate('Game.packCounts().basic')
    click('[data-trophy=duel-match]')
    assert not page.locator('.tr-prize').count()
    click('[data-take-game=duel]')
    assert page.is_disabled('[data-take-game=duel]')
    state = page.evaluate("JSON.parse(Native.readFile('game.json'))")
    assert set(state['ach']) == {'mem-first-open','open-10','duel-match','duel-win'}
    assert state['packs']['basic'] == before + 4 and state['lvGift'] == 2
    assert page.evaluate("JSON.parse(Native.readFile('app-rewards.json'))")==badges
    click('[data-achback]')
    click('[data-achg=tycoon]')
    assert page.locator('[data-trophy=tycoon-open]').count() == 1
    assert page.locator('[data-trophy=tycoon-star]').count() == 1
    click('[data-achback]')
    click('[data-achg=brawl]')
    assert page.locator('[data-trophy]').count() == 2
    click('[data-achback]')
    click('[data-achg=pack]')
    click('[data-tfilter=ready]')
    click('[data-take-game=pack]')
    assert not page.locator('[data-trophy]').count()
    state = page.evaluate("JSON.parse(Native.readFile('game.json'))")
    assert state['ach']['open-50'] and state['ach']['draw-R-50'] and state['lvGift'] == 2
    assert state['ach']['mem-first-claim'] and 'brawl-match' not in state['ach']
    assert state['got'] == {'first-sr':1,'first-open':1}
    assert 'first-open' not in state['ach']
    page.reload(wait_until='networkidle')
    click('[data-tab=game]')
    click('[data-launch=ach]')
    click('[data-achg=duel]')
    assert page.is_disabled('[data-take-game=duel]')
    # Game.packCounts() exposes draw credits only (basic/sr/ssr/ur/v). Sleeve markers
    # ('three'/'five') are bookkeeping for grouping existing basic credits (see game.js grant/frontSize)
    # and are not part of packCounts(); compare the credit keys, keeping all of them exact.
    credits = {k: state['packs'].get(k, 0) for k in ('basic', 'sr', 'ssr', 'ur')}
    credits['v'] = state['packs'].get('v', {})
    assert page.evaluate('Game.packCounts()') == credits
    click('[data-achback]')
    page.evaluate("""() => {
        for(let i=1;i<20;i++)Game.recordBrawl(i%4,[i%6,(i+1)%6],i===3,i===7);
    }""")
    page.emulate_media(reduced_motion='no-preference')
    click('[data-achg=brawl]')
    assert page.locator('[data-trophy=brawl-platinum]').count() == 1
    assert page.evaluate('''() => {
        document.querySelector('[data-take-game=brawl]').click();
        return document.querySelectorAll('.tr-prize').length===3;
    }''')
    page.wait_for_selector('.tr-prize',state='detached',timeout=2000)
    page.emulate_media(reduced_motion='reduce')
    click('[data-tfilter=claimed]')
    assert page.locator('.tr-item').count() == 9
    assert page.evaluate('Game.packCounts().ur') == state['packs']['ur']+1
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    click('[data-rc-close]')
    click('[data-launch=reward]')
    click('[data-savereset]')
    click('#gpDlg [data-act=ok]')
    state = page.evaluate("JSON.parse(Native.readFile('game.json'))")
    assert state['brawlStats']['rounds'] == 20 and state['ach']['brawl-platinum']
    assert state['ach']['duel-win'] and 'mem-first-open' not in state['ach']
    assert 'open-50' not in state['ach'] and state['opens'] == 0
    app=page.evaluate("JSON.parse(Native.readFile('app-rewards.json'))")
    assert app['claimed']==badges['claimed'] and app['progress']['pack.ten']==30
    assert app['progress']['brawl.legend']==4
    click('[data-tab=mine]')
    assert '入局者' in page.inner_text('#mineRewards')
    click('#mineRewards')
    click('[data-app-game=duel]')
    click('[data-wear="duel.first"]')
    click('[data-rc-close]')
    assert '入局者' not in page.inner_text('#mineRewards')
    print('Separate badge claims, equipment, high water marks and profile OK')
    print('Legacy trophies, filters, per-game claims, platinum, persistence and reset OK')


def hold_packs(page, reduced, tier, count):
    page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
    page.tap('[data-tab=game]')
    page.tap('[data-launch=pack]')
    page.evaluate('packs=>Game.grantPacks(packs)', {tier:count})
    if tier == 'ssr':
        # Pick the lower end of the guaranteed tier in this isolated scene.
        page.evaluate('Math.random=()=>.26')
    page.tap('[data-shelf='+tier+']')
    page.wait_for_timeout(700)
    box = page.locator('#gpPack').bounding_box()
    client = page.context.new_cdp_session(page)

    def touch(kind, x=None, y=None):
        points = [] if x is None else [{'x':x, 'y':y}]
        client.send('Input.dispatchTouchEvent', {'type':'touch'+kind, 'touchPoints':points})

    touch('Start',box['x']+box['width']/2,box['y']+box['height']/2)
    if reduced and count == 1:
        # Long hold can replace the pack under the finger before pointerup.
        page.wait_for_selector('#gpOv.landed')
    else:
        page.wait_for_timeout(1320)
    touch('End')
    page.wait_for_selector('#gpOv.landed')
    return touch


def single_ssr(page):
    page.set_viewport_size({'width':360,'height':600})
    hold_packs(page, True, 'ssr', 1)
    page.wait_for_timeout(220)
    assert not page.locator('#gpOv .gp-card.flip').count()
    assert page.inner_text('.orbit-crest') == 'SSR'
    assert page.locator('.orbit-crest').bounding_box()['y'] >= 0
    page.tap('#gpTip')
    page.wait_for_selector('#gpOv .gp-card.settled.fx-SSR')
    assert page.locator('.orbit-scene.ignited .orbit-sky').is_visible()
    assert not page.locator('#gpDetail').count()
    assert page.evaluate("document.querySelector('.orbit-scene').getAnimations({subtree:true}).length") == 0
    page.tap('#gpTip')
    page.wait_for_selector('.orbit-scene',state='detached')
    assert not page.locator('.orbit-crest').count()
    print('Single SSR stays face down after hold and keeps its static scene until collected')


def reveal(page, reduced):
    touch = hold_packs(page, reduced, 'ur', 4)
    page.evaluate('''() => {
        window.staged = [];
        new MutationObserver(records=>records.forEach(record=>record.addedNodes.forEach(node=>{
            if(node.matches && node.matches('.gp-queued')) window.staged.push(node.dataset.i);
        }))).observe(document.querySelector('#gpOv .gp-cards'),{childList:true});
    }''')
    for index, direction in enumerate([1,-1,1,-1]):
        card = '#gpOv .gp-card[data-i="'+str(index)+'"]'
        page.wait_for_selector(card)
        assert not page.locator('#gpOv .gp-queued').count()
        assert page.locator('.orbit-sky').count()==1
        assert page.inner_text('.orbit-crest') == 'UR'
        assert not page.locator('.orbit-scene.ignited').count()
        page.tap(card)
        page.wait_for_selector(card+'.settled')
        assert page.locator('.orbit-scene.ignited .orbit-trails').count() == 1
        assert not page.locator('#gpDetail').count()
        box = page.locator(card).bounding_box()
        x, y = box['x']+box['width']/2, box['y']+box['height']/2
        if not index:
            touch('Start',x,y)
            touch('Move',x+30,y)
            touch('End')
            page.wait_for_timeout(250)
            assert page.locator(card).count()==1
        if index == 2 and not reduced:
            # Native image drag must not steal a swipe started on the portrait.
            page.mouse.move(x,y)
            page.mouse.down()
            page.mouse.move(x+direction*110,y+15,steps=8)
            page.mouse.up()
        else:
            touch('Start',x,y)
            for step in range(1,6):
                touch('Move',x+direction*step*20,y)
            touch('End')
        page.wait_for_selector(card,state='detached')
    page.wait_for_selector('#gpOv',state='detached')
    assert page.evaluate('Game.packCounts().ur')==0
    assert page.evaluate('window.staged')==([] if reduced else ['1','2','3'])
    # Close keeps the last frame visible for the 180 ms fade, then releases it.
    page.wait_for_selector('.orbit-sky', state='detached', timeout=1200)
    assert not page.locator('.gp-ov.out').count()
    page.wait_for_timeout(1150)
    assert not page.locator('#gpDlg').count()
    page.evaluate('Game.grantPacks({})')  # a background redraw must keep the live level-up notice
    page.tap('#gpLvUp')
    page.wait_for_selector('#gpDlg .lu-new')
    state = page.evaluate("JSON.parse(Native.readFile('game.json'))")
    assert page.inner_text('#gpDlg .lu-old') == 'Lv.1'
    assert page.inner_text('#gpDlg .lu-new') == 'Lv.' + str(state['level'])
    assert '礼包 +' + str(state['lvGift']) in page.inner_text('#gpDlg')
    print('Right, left, right, left consumed 4 cards once, reduced motion =', reduced)


if __name__ == '__main__':
    with offline['sync_playwright']() as p:
        browser = p.chromium.launch(headless=True)
        for case in [pack_achievements, live_achievements, trophies, single_ssr, lambda page: reveal(page, False), lambda page: reveal(page, True)]:
            pg = offline['new_scene'](browser)
            pg.set_viewport_size({'width':320,'height':660})
            errors = []
            pg.on('pageerror',lambda exc:errors.append(str(exc)))
            try:
                case(pg)
            finally:
                pg.close()
                assert not errors, errors
        browser.close()
