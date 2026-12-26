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
    cues = 'enter cell confirm cancel claim mistake dice clash knockout winner loss'.split()
    for name in cues + ['mute', 'leave', 'background']:
        page.add_script_tag(path=mixer)
        peak, tail = page.evaluate("""async name => {
            GameSound.unlock();
            GameSound.sfx(['mute','leave','background'].includes(name)?'winner':name);
            if(name==='mute') GameSound.setEnabled(false);
            if(name==='leave') GameSound.hush();
            if(name==='background'){
                Object.defineProperty(document,'hidden',{value:true,configurable:true});
                document.dispatchEvent(new Event('visibilitychange'));
                GameSound.sfx('winner');
            }
            const wave = (await renderTarget.startRendering()).getChannelData(0);
            const max = (a,b) => wave.slice(a*24000,b*24000).reduce((p,v)=>Math.max(p,Math.abs(v)),0);
            return [max(0,2),max(.45,2)];
        }""", name)
        if name in ('mute', 'leave', 'background'):
            assert tail < 0.00001, (name, tail)
        else:
            assert 0.001 < peak < 1, (name, peak)
        if name == 'winner':
            assert tail > .001, tail  # Control for the mute, leave and background probes.
    page.close()
    print(f'PASS · {len(cues)} audible cues, no scheduled tail on mute/exit/background')


def play(browser, reduced):
    page = offline['new_scene'](browser)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_viewport_size(dict(width=568, height=320))
    page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')

    def cues():
        return page.evaluate("sounds.splice(0)")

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
    page.tap('[data-move="1"]')
    page.wait_for_selector('[data-launch=pack][aria-current=true]')
    assert 'cell' in cues()
    page.tap('[data-move="-1"]')
    page.wait_for_selector('[data-launch=neon-tide][aria-current=true]')
    page.tap('[data-move="-1"]')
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
    print('PASS · game hub, persisted mute, exits, dice without recordings, reduced',reduced)


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch()
        try:
            render(chromium)
            for reduced in (False, True):
                play(chromium, reduced)
        finally:
            chromium.close()
