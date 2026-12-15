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
    click('[data-dl=pick]')
    click('[data-dl=start]')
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
        return op.chars.every((c,i)=>i===op.active ? c.hp===7 : c.aura==='pyro');
    }""")
    click('[data-dl=card]')
    click('[data-dl=all]')
    assert page.evaluate("Duel.state().sides[0].dice.length===3 && !Duel.state().sides[0].rerollAll")
    click('[data-dl=end]')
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
    stats = page.evaluate('Duel.sim(100)')
    assert stats['games'] == 100 and not stats['capped']
    print('Duel picks, rolls, switch, spread, hand, save, simulation OK', stats['avgRounds'])


def street(page):
    click = page.click
    click('[data-launch=tycoon]')
    assert '120' in page.inner_text('#tyWorldHint')
    click('#tyWorldHint')
    assert '回本' in page.inner_text('.ty-forecast')
    click('[data-ty=buy-shop]')
    assert not page.locator('[data-ty=upg-shop]').is_enabled()
    click('[data-ty=hawk-shop]')
    assert not page.locator('[data-ty=hawk-shop]').is_enabled()
    page.evaluate("""() => {
        const s=Tycoon.state();
        s.gold=1500;
        s.hawkCd.s_soy=Date.now()-1;
    }""")
    click('[data-ty=upg-shop]')
    page.wait_for_selector('[data-ty=hawk-shop]:enabled')
    assert page.evaluate("Tycoon.state().shops.s_soy.level===2")
    click('[data-m=max]')
    count = int(page.get_attribute('[data-ty=upg-shop]', 'data-count'))
    click('[data-ty=upg-shop]')
    assert page.evaluate("Tycoon.state().shops.s_soy.level") == 2 + count
    click('[data-ty=m-close]')
    click('[data-ty=sel-dist][data-id=akiba]')
    assert not page.locator('[data-ty=unlock-dist]').is_enabled()
    page.evaluate('window.__onBack()')
    click('[data-ty=sel-dist][data-id=sakura]')
    click('[data-ty=toggle-zoom]')
    assert page.locator('.ty-world-viewport.fit-all').is_visible()
    page.evaluate('window.__onBack()')
    page.wait_for_selector('#tycoonLayer', state='hidden')
    print('Street opening, live budget, cooldown, bulk upgrades, district and zoom OK')


def brawl(page):
    click = page.click
    click('[data-launch=brawl]')
    assert not page.locator('#bfArena canvas').count()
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
