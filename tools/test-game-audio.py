"""Exercise the real game menu and render its Web Audio cues without a speaker."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright


BASE = Path(__file__).resolve().parents[1]
offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def render(browser):
    page = browser.new_page()
    # Use the production mixer as-is including the impulse, limiter and final output.
    page.evaluate("""() => {
        window.AudioContext = function(){
            return window.renderTarget = new OfflineAudioContext(2,48000,24000);
        };
    }""")
    mixer = BASE / 'web/js/game-sound.js'
    cues = 'enter cell confirm cancel claim mistake doorKnock hallStep doorHinge doorLatch fishLook broadcast fishCheck croak echo listen fishEnd dice clash knockout winner loss'.split()
    for name in cues + ['mute', 'leave', 'background']:
        page.add_script_tag(path=mixer)
        peak, tail, beats = page.evaluate("""async name => {
            GameSound.unlock();
            GameSound.sfx(['mute','leave','background'].includes(name)?'doorKnock':name);
            if(name==='mute') GameSound.setEnabled(false);
            if(name==='leave') GameSound.hush();
            if(name==='background'){
                Object.defineProperty(document,'hidden',{value:true,configurable:true});
                document.dispatchEvent(new Event('visibilitychange'));
                GameSound.sfx('winner');
            }
            const wave = (await renderTarget.startRendering()).getChannelData(0);
            const max = (a,b) => wave.slice(a*24000,b*24000).reduce((p,v)=>Math.max(p,Math.abs(v)),0);
            return [max(0,2),max(.45,2),[0,.235,.73].map(t=>max(t,t+.1))];
        }""", name)
        if name in ('mute', 'leave', 'background'):
            assert tail < 0.00001, (name, tail)
        else:
            assert 0.001 < peak < 1, (name, peak)
        if name == 'doorKnock':
            assert min(beats) > .025, beats
    page.close()
    print(f'PASS · {len(cues)} audible cues, three distinct knock impulses, no scheduled tail on mute/exit/background')


def play(browser, reduced):
    page = offline['new_scene'](browser)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_viewport_size(dict(width=568, height=320))
    page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')

    def cues():
        return page.evaluate("sounds.splice(0)")

    def back():
        assert page.evaluate("window.__onBack()")

    def fish(cmd):
        page.tap(f'[data-fish-action="{cmd}"]')

    page.tap('[data-tab=game]')
    assert not page.locator('[data-lib-sound]').count()
    assert page.evaluate("GameSound.isEnabled()")
    page.evaluate("""Native.writeFile('game-sound.json',JSON.stringify({on:false}))""")
    page.reload(wait_until='networkidle')
    page.tap('[data-tab=game]')
    assert not page.evaluate("GameSound.isEnabled()")
    page.evaluate("""()=>{
        window.sounds=[];
        const sfx=GameSound.sfx, hush=GameSound.hush;
        GameSound.sfx=(k,v)=>{if(GameSound.isEnabled()) sounds.push(k);sfx(k,v);};
        GameSound.hush=()=>{sounds.push('stop');hush();};
    }""")
    page.tap('[data-move="-1"]')
    assert 'cell' not in cues()
    assert page.evaluate("JSON.parse(Native.readFile('game-sound.json')).on === false")
    page.evaluate("GameSound.setEnabled(true)")
    if offline['HAS_FISH']:
        page.wait_for_function("document.querySelector('[data-launch=fish]').getAttribute('aria-current')==='true'")
        page.tap('[data-start]')
        fish('new')
        fish('go:tv')
        assert {'enter','broadcast'} <= set(cues())
        back()
        assert 'cancel' in cues()
        fish('go:rooms')
        assert 'doorHinge' in cues()
        fish('go:room-1')
        page.wait_for_selector('#fishGame[data-view=room]>.fy-body>.fy-interiors')
        forward = cues()
        back()
        page.wait_for_selector('.fy-passage',state='detached')
        page.wait_for_selector('.fw-scene')
        reverse = cues()
        for walk in (forward,reverse):
            if reduced:
                assert 'hallStep' not in walk, walk
            else:
                assert walk.count('hallStep') >= 2 and walk.count('doorHinge') == walk.count('doorLatch') == 1, walk
        if not reduced:
            fish('go:room-2')
            fish('skip')
            assert 'stop' in cues()
            page.wait_for_timeout(1300)
            assert not cues()
            back()
            fish('skip')
            page.wait_for_selector('.fy-passage',state='detached')
        back()
        fish('sleep')
        fish('cancel')
        assert 'cancel' in cues()
        fish('sleep')
        fish('ok')
        assert cues().count('doorKnock') == 1
        fish('sound')
        fish('look')
        assert 'fishLook' not in cues()
        back()
        back()
        page.wait_for_selector('#fishGame',state='detached')
        assert 'stop' in cues()
        page.tap('[data-move="-1"]')
        assert 'cell' in cues()
    page.wait_for_function("document.querySelector('[data-launch=duel]').getAttribute('aria-current')==='true'")
    page.evaluate("GamePacks.audio=false")
    page.tap('[data-start]')
    page.tap('[data-dl=practice]')
    page.wait_for_function("sounds.includes('dice')")
    assert 'enter' in cues()
    page.evaluate('Duel.close()')
    assert 'stop' in cues()
    page.wait_for_timeout(850)
    assert not cues() and not errors, errors
    page.close()
    print('PASS · game hub, persisted mute, exits, dice without recordings, fish',offline['HAS_FISH'],'reduced',reduced)


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch()
        try:
            render(chromium)
            for reduced in (False, True):
                play(chromium, reduced)
        finally:
            chromium.close()
