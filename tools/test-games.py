"""Offline mobile gameplay tests. Run with python tools/test-games.py."""
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name("test-offline.py")))


def duel(page):
    click = page.click
    click('[data-launch=duel]')
    assert page.locator('.dl-slot').count() == 3
    click('[data-dl=slot][data-i="0"]')
    click('[data-el=anemo]')
    click('[data-dl=pick][data-key=duel-perplexity]')
    click('[data-dl=deck]')
    click('[data-dl=preset][data-i="1"]')
    click('[data-dl=minus][data-k=sk-calendar]')
    assert page.is_disabled('[data-dl=saveDeck]')
    click('[data-dl=filter][data-filter=事件]')
    click('[data-dl=plus][data-k=sk-shell]')
    click('[data-dl=saveDeck]')
    assert '自组牌库' in page.inner_text('.dl-deck-link')
    click('[data-dl=start]')
    assert page.locator('[data-dl=swap]').count()==5
    click('[data-dl=lead][data-i="1"]')
    click('[data-dl=swap][data-i="3"]')
    click('[data-dl=back]')
    click('[data-dl=resume]')
    assert page.evaluate('Duel.state().sides[0].active===1')
    assert page.get_attribute('[data-dl=swap][data-i="3"]','aria-pressed')=='true'
    click('[data-dl=lead][data-i="0"]')
    click('[data-dl=begin]')
    assert page.evaluate('Duel.state().sides.every(p=>p.dice.length===8 && p.hand.length===5 && p.deck.length===25)')
    page.evaluate("""() => {
        const s=Duel.state(), [me,op]=s.sides;
        me.dice=['hydro','anemo','anemo','omni','pyro','pyro','pyro','pyro'];
        op.chars[op.active].aura='pyro';
        op.ended=true;
        me.hand=['sk-dataanalysis','sk-dataanalysis'];
    }""")
    click('[data-dl=help]')
    click('[data-dl=subback]')
    click('[data-dl=suggest]')
    assert page.locator('.dl-die.mark').count() == 5
    click('[data-dl=back]')
    click('[data-dl=resume]')
    assert page.locator('.dl-die.mark').count() == 5
    click('[data-dl=reroll]')
    assert not page.locator('[data-dl=reroll]').is_enabled()
    click('[data-dl=keep]')
    assert not page.locator('.dl-me .dl-ch.on').is_enabled()
    assert '扩散' in page.inner_text('[data-t=skill]')
    click('[data-t=skill]')
    assert page.evaluate("""() => {
        const op=Duel.state().sides[1];
        return op.chars.every((c,i)=>i===op.active ? c.hp===7 : c.aura==='pyro' && c.hp===9);
    }""")
    assert page.evaluate("Duel.state().sides[0].echo.uses===2")
    # Perplexity draws a card on the first elemental skill of the round.
    assert page.evaluate('Duel.state().sides[0].hand.length===3')
    click('[data-dl=log]')
    assert '星灵' in page.inner_text('.dl-help')
    click('[data-dl=subback]')
    click('[data-dl=lock][data-i="0"]')
    click('[data-dl=card]')
    click('[data-dl=play]')
    assert page.evaluate('Duel.state().sides[0].locks.length===0')
    click('[data-dl=all]')
    assert page.evaluate("Duel.state().sides[0].dice.length===3 && !Duel.state().sides[0].rerollAll")
    page.evaluate("Duel.state().sides[0].dice[0]='pyro'")
    click('[data-dl=card]')
    click('[data-dl=tune][data-i="0"]')
    assert page.evaluate("Duel.state().sides[0].dice[0]==='anemo' && Duel.state().sides[0].hand.length===1")
    click('[data-dl=end]')
    assert page.evaluate("Duel.state().sides[0].echo.uses===1 && Duel.state().sides[1].chars[Duel.state().sides[1].active].hp===6")
    page.evaluate("Duel.close()")
    page.wait_for_selector('.duel', state='hidden')
    click('[data-launch=duel]')
    assert page.evaluate("Duel.state().round===2 && Duel.state().reactions===1")
    # Finish the resumed match and ensure human actions are counted only at settlement.
    page.evaluate("""() => {
        const s=Duel.state(), [me,op]=s.sides;
        op.ended=true;
        op.chars.forEach((c,i)=>{c.hp=i===op.active?1:0;c.dead=i!==op.active;});
        me.dice=Array(8).fill('omni');
        me.chars[me.active].energy=3;
    }""")
    click('[data-dl=keep]')
    click('[data-t=burst]')
    stat = page.evaluate("JSON.parse(Native.readFile('duel.json'))")
    assert stat['win'] == stat['flawless'] == stat['bursts'] == 1 and stat['reactions'] >= 1, stat
    page.evaluate("Duel.close()")
    page.wait_for_selector('.duel', state='hidden')
    # Import an unfinished v1 match, including the old duplicate discard.
    page.evaluate('''() => {
        const s=Duel.newGame({seed:17,first:0}), [p,o]=s.sides;
        p.dice=Array(8).fill('omni');
        p.hand=['mcp-memory'];
        p.chars[0].equip={key:'mcp-sqlite',fx:'armor',n:1};
        p.discard=['mcp-sqlite'];
        delete p.locks;
        delete s.turn;
        delete s.nextFirst;
        delete s.pool;
        s.phase='action';
        s.order=[0,1];
        s.queue=[];
        o.dice=Array(8).fill('omni');
        o.hand=[];
        const stats=JSON.parse(Native.readFile('duel.json'));
        stats.game={v:1,seed:s.rng.state(),marks:{},S:s};
        Native.writeFile('duel.json',JSON.stringify(stats));
    }''')
    click('[data-launch=duel]')
    assert page.evaluate("Duel.state().sides[0].discard.length===0 && Duel.state().turn===0")
    click('[data-dl=card]')
    click('[data-dl=play]')
    assert page.evaluate("Duel.state().turn===0 && Duel.state().sides[0].discard[0]==='mcp-sqlite'")
    click('[data-dl=switch][data-i="1"]')
    page.wait_for_function("Duel.state().turn===0 && Duel.state().sides[1].spent>0")
    assert page.evaluate("Duel.state().sides[0].active===1")
    page.evaluate("Duel.close()")
    page.wait_for_selector('.duel',state='hidden')
    assert page.evaluate("JSON.parse(Native.readFile('duel.json')).game.v===2")
    stats = page.evaluate('Duel.sim(100)')
    assert stats['games'] == 100 and not stats['capped']
    print('Duel picks, rolls, switch, spread, hand, save, simulation OK', stats['avgRounds'])


def check_street_rail(page, count):
    buttons = page.locator('#tySideRail button')
    assert buttons.count() == count
    assert buttons.evaluate_all("""buttons => {
        const top = document.querySelector('.ty-hud-top').getBoundingClientRect().bottom;
        const bottom = document.querySelector('#tyWorldHint').getBoundingClientRect().top;
        let prev = top;
        return buttons.every(b => {
            const r = b.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
            const ok = r.left > innerWidth * .75 && r.right <= innerWidth &&
                r.top > prev && r.bottom < bottom && r.width >= 44 && r.height >= 44 &&
                b.querySelector('i').offsetHeight > 0 && b.contains(hit);
            prev = r.bottom;
            return ok;
        });
    }""")


def street(page):
    click = page.click
    click('[data-launch=tycoon]')
    assert page.is_visible('#tyFtueBar') and '120' in page.inner_text('#tyFtueBar')
    click('[data-ty=ftue-skip]')
    page.wait_for_selector('#tyWorldHint:visible')
    # Night patrol is only available in Lantern, not on the opening Sakura map.
    assert not page.locator('#p2Entry').count()
    check_street_rail(page, 5)
    assert '120' in page.inner_text('#tyWorldHint')
    click('#tyWorldHint')
    assert '回本' in page.inner_text('.ty-forecast')
    click('[data-ty=buy-shop]')
    assert not page.locator('[data-ty=upg-shop]').is_enabled()
    assert not page.locator('[data-ty=hawk-shop]').count()
    click('[data-ty=m-close]')
    page.evaluate("""() => {
        const c = document.querySelector('#tyStreetCanvas'), ctx = c.getContext('2d');
        const draw = ctx.fillText;
        ctx.fillText = function(text,x,y,...rest) {
            if (text.includes('可揽客')) {
                const r = c.getBoundingClientRect();
                const p = new DOMPoint(x,y-4).matrixTransform(ctx.getTransform());
                window.hawkPoint = [r.left+p.x*r.width/c.width, r.top+p.y*r.height/c.height];
                ctx.fillText = draw;
            }
            return draw.call(this,text,x,y,...rest);
        };
    }""")
    page.wait_for_function("window.hawkPoint")
    x,y = page.evaluate("hawkPoint")
    page.touchscreen.tap(x,y)
    page.wait_for_function("Tycoon.state().hawkCd.s_soy > Date.now()")
    assert not page.is_visible('#tyModalMask')
    page.touchscreen.tap(x,y+32)
    page.wait_for_selector('[data-ty=upg-shop]')
    page.evaluate("""() => {
        const s=Tycoon.state();
        s.gold=1500;
        s.hawkCd.s_soy=Date.now()-1;
    }""")
    click('[data-ty=upg-shop]')
    assert not page.locator('[data-ty=hawk-shop]').count()
    assert page.evaluate("Tycoon.state().shops.s_soy.level===2")
    click('[data-m=max]')
    count = int(page.get_attribute('[data-ty=upg-shop]', 'data-count'))
    click('[data-ty=upg-shop]')
    assert page.evaluate("Tycoon.state().shops.s_soy.level") == 2 + count
    click('[data-ty=m-close]')
    click('[data-ty=sel-dist][data-id=akiba]')
    assert not page.locator('[data-ty=unlock-dist]').is_enabled()
    page.evaluate('window.__onBack()')
    page.evaluate('Tycoon.state().streetEvent = TycoonData.STREET_EVENTS[0]')
    click('[data-ty=sel-dist][data-id=sakura]')
    assert page.is_visible('#tySideRail [data-ty=event-modal]')
    check_street_rail(page, 6)
    pan = page.eval_on_selector('#tyWorldViewport', 'v => { v.scrollLeft = 97; return v.scrollLeft; }')
    assert pan > 0
    click('[data-ty=toggle-zoom]')
    assert page.locator('.ty-world-viewport.fit-all').is_visible()
    assert page.evaluate("""() => document.querySelector('#tyStreetCanvas').getBoundingClientRect().right
         >= document.querySelector('#tyWorldViewport').getBoundingClientRect().right - 1""")
    click('[data-ty=toggle-zoom]')
    assert abs(page.eval_on_selector('#tyWorldViewport', 'v => v.scrollLeft') - pan) <= 1
    page.evaluate('window.__onBack()')
    page.wait_for_selector('#tycoonLayer', state='hidden')
    print('Street opening, live budget, cooldown, bulk upgrades, district and zoom OK')


def brawl(page):
    click = page.click
    click('[data-launch=brawl]')
    assert not page.locator('#bfArena canvas').count()
    assert page.locator('.bf-slots .empty').count()==3
    assert page.is_disabled('[data-bf=single]') and page.is_disabled('[data-bf=series]')
    page.evaluate('window.__onBack()')
    assert not page.locator('#bfArena').count()
    click('[data-launch=brawl]')
    click('[data-mode="3"]')
    click('[data-slot="3"]')
    click('[data-pick="2"]')
    click('[data-bf=random]')
    names = page.locator('.bf-slots b').all_text_contents()
    assert names[3] == 'MiniMax' and len(set(names)) == 4
    assert page.locator('.bf-select.ready').count()==1
    assert page.evaluate('bfArena.scrollWidth<=innerWidth')
    assert not page.locator('#bfArena canvas').count()
    click('[data-bf=single]')
    assert 'MiniMax' in page.inner_text('.bf-roster section:last-child')
    click('[data-bf=pause]')
    click('[data-bf=draft]')
    click('[data-mode="1"]')
    click('[data-bf=clear]')
    page.evaluate('window.__onBack()')
    assert page.inner_text('.bf-pause') == '继续'
    assert page.locator('.bf-roster section').count() == 4
    click('[data-bf=next]')
    assert page.locator('.bf-draft').is_visible()
    click('[data-mode="1"]')
    click('[data-bf=clear]')
    click('[data-pick="5"]')
    click('[data-slot="0"]')
    click('[data-pick="1"]')
    assert page.is_disabled('[data-bf=series]')
    click('[data-pick="0"]')
    click('[data-slot="0"]')
    click('[data-pick="0"]')
    assert page.locator('.bf-slots b').all_text_contents() == ['Astra', '深潜']
    click('[data-bf=series]')
    assert page.locator('.bf-roster b').all_text_contents() == ['Astra', '深潜']
    click('[data-bf=speed]')
    click('[data-bf=speed]')
    result = '.bf-result:not([hidden])'
    page.wait_for_selector(result, timeout=27000)
    def brawl_stats():
        return page.evaluate("JSON.parse(Native.readFile('game.json')).brawlStats")
    assert brawl_stats()['rounds'] == 1
    score = page.inner_text('.bf-result p')
    damage = page.locator('.bf-result div').all_text_contents()
    click('[data-bf=replay]')
    page.wait_for_selector(result, timeout=27000)
    assert brawl_stats()['rounds'] == 1
    assert page.inner_text('.bf-result p') == score
    assert page.locator('.bf-result div').all_text_contents() == damage
    for i in [2, 3]:
        click('[data-bf=advance]')
        assert f'第 {i} / 3 局' in page.inner_text('.bf-note')
        page.wait_for_selector(result, timeout=27000)
    assert brawl_stats()['rounds'] == 3 and brawl_stats()['series'] == 1
    assert page.inner_text('[data-bf=advance]') == '赛前选人'
    click('[data-bf=advance]')
    assert page.locator('.bf-draft').is_visible()
    assert page.locator('.bf-slots b').all_text_contents() == ['Astra', '深潜']
    click('[data-tab=chat]')
    assert not page.locator('#bfArena').count()
    print('Brawl draft, scoring, deterministic replay and exit OK')


if __name__ == '__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        pg = browser.new_page(viewport={'width': 320, 'height': 660},
                              reduced_motion='reduce', is_mobile=True, has_touch=True)
        errors = []
        pg.on('pageerror', lambda exc: errors.append(str(exc)))
        pg.route('**/*', offline['local_only'])
        pg.add_init_script(offline['SHIM'])
        pg.goto('https://app.test/web/index.html', wait_until='networkidle')
        pg.set_default_timeout(6000)
        pg.click('[data-tab=game]')
        try:
            duel(pg)
            street(pg)
            brawl(pg)
        finally:
            browser.close()
            assert not errors, errors
