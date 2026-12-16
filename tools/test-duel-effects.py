"""Verify the real tutorial, sprite playback and feedback under both motion preferences."""
import runpy
from pathlib import Path

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def check(page, reduced):
    tap = page.tap
    tap('[data-tab=game]')
    tap('[data-launch=duel]')
    page.wait_for_function("window.DuelCues && ['roll','rollAlt','rollFew','rollOne','place','block'].every(k=>DuelCues.index[k])")
    page.evaluate("""() => {
      window.samples=[];
      window.rolls=[];
      const start=AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start=function(when,offset,duration){
        if(duration && this.buffer && this.buffer.duration>10){
          const name=Object.keys(DuelCues.index).find(k=>DuelCues.index[k][0]===offset);
          if(name?.startsWith('roll')){
            const event={name,at:performance.now(),ended:false};
            rolls.push(event);
            this.addEventListener('ended',()=>{event.ended=true;});
          }
        }
        return start.apply(this,arguments);
      };
      const original=GameSound.playSample;
      GameSound.playSample=(buf,off,len,...rest)=>{
        if(buf.duration+.002<off+len)throw Error('Audio sprite truncated');
        samples.push(Object.keys(DuelCues.index).find(name=>DuelCues.index[name][0]===off));
        original(buf,off,len,...rest);
      };
    }""")
    tap('[data-dl=start]')
    tap('[data-dl=coach]')
    assert page.get_attribute('[data-dl=coach]', 'aria-pressed') == 'false'
    tap('[data-dl=swap][data-i="1"]')
    tap('[data-dl=back]')
    prior=page.evaluate('Native.readFile("duel.json")')
    tap('[data-dl=practice]')
    page.wait_for_function("rolls.length && rolls[0].name==='roll'")
    tap('[data-dl=keep]')
    assert '能量记忆' in page.inner_text('.dl-advice')
    tap('[data-k=mcp-memory]')
    tap('[data-dl=play]')
    tap('[data-t=skill]')
    if not reduced:
        assert page.inner_text('.dl-opp .dl-hpn')=='10'
        page.wait_for_function("document.querySelector('.dl-opp .dl-hpn').textContent==='6'")
    page.wait_for_selector('[data-dl=end]:enabled')
    assert page.evaluate('Duel.state().sides[0].chars[0].energy===3 && Duel.state().reactions===1')
    tap('[data-dl=end]')
    page.wait_for_function("rolls.length===2 && rolls[1].name==='rollAlt'")
    tap('[data-dl=keep]')
    tap('[data-k=sk-codeinterp]')
    tap('[data-dl=play]')
    tap('[data-t=burst]')
    if not reduced:
        page.wait_for_selector('.dl-cinema')
        assert '白焰龙息' in page.inner_text('.dl-cine-title')
        page.wait_for_selector('.dl-cinema', state='detached')
        page.wait_for_function("samples.includes('win')")
        assert {'roll','place','pyro','cryo','overture','heavy','reaction','win'} <= set(page.evaluate('samples')),page.evaluate('samples')
    else:
        assert page.locator('.dl-cinema,.dl-particles,.dl-damage').count()==0
    assert page.inner_text('.dl-result>b')=='练习完成'
    assert page.evaluate('Native.readFile("duel.json")')==prior
    tap('[data-dl=menu]')
    tap('[data-dl=sound]')
    count=page.evaluate('samples.length')
    tap('[data-dl=resume]')
    assert page.get_attribute('[data-dl=swap][data-i="1"]','aria-pressed')=='true'
    assert page.get_attribute('[data-dl=coach]', 'aria-pressed')=='false'
    page.wait_for_timeout(400)
    assert page.evaluate('samples.length')==count
    tap('[data-dl=sound]')
    tap('[data-dl=coach]')
    assert page.get_attribute('[data-dl=coach]', 'aria-pressed')=='true'
    # The resumed match is at team selection. A full throw should play once at
    # first contact. With reduced motion there is no flight to wait for.
    page.evaluate("window.beginAt=performance.now()")
    tap('[data-dl=begin]')
    page.wait_for_function("rolls.length===3")
    assert page.evaluate("rolls[2].name==='roll'")
    if not reduced:
        assert page.evaluate("rolls[2].at-beginAt >= 870")
    page.wait_for_function("rolls[2].ended")
    tap('[data-dl=die][data-i="2"]')
    tap('[data-dl=reroll]')
    page.wait_for_function("rolls.length===4")
    assert page.evaluate("rolls[3].name==='rollOne'")
    page.wait_for_function("rolls[3].ended")
    # Exercise the partial reroll button with an extra chance, then mute at source.
    page.evaluate("Duel.state().sides[0].rerolls=1")
    tap('[data-dl=back]')
    tap('[data-dl=resume]')
    for i in (0,2,4):
        tap(f'[data-dl=die][data-i="{i}"]')
    tap('[data-dl=reroll]')
    page.wait_for_function("rolls.length===5")
    assert page.evaluate("rolls[4].name==='rollFew'")
    tap('[data-dl=sound]')
    page.evaluate("DuelSound.throwDice(8)")
    assert page.evaluate("!GameSound.isEnabled() && rolls.length===5")
    tap('[data-dl=sound]')
    page.wait_for_function("rolls[4].ended")
    page.evaluate("""()=>{
        samples.length=0;
        const root=document.querySelector('.duel');
        DuelStage.animate(root,[{kind:'attack',toSide:1,toIdx:0,fromSide:0,
          fromIdx:0,dmg:0,el:'phys'}],Duel.state(),'reroll','reroll');
    }""")
    page.wait_for_function("samples.includes('block')")
    assert page.evaluate("samples.at(-1)==='block' && !samples.includes('phys')"),page.evaluate("samples")
    page.evaluate("for(let i=0;i<20;i++) DuelSound.throwDice(8)")
    assert page.evaluate("rolls.length===6")
    page.evaluate("Duel.close()")
    page.wait_for_function("rolls[5].ended",timeout=600)
    assert page.evaluate("rolls.length===6 && rolls.every(r=>r.ended)")
    print('Throws, rerolls, block, rapid inputs and exit OK.')
    print('Lesson, timing, sound, mute, saved game and coach setting OK. Reduced motion',reduced)


if __name__=='__main__':
    if 'duel/cues.js' not in offline['GAME_FILES']:
        print('SKIP duel-effects requires the optional local audio pack')
        raise SystemExit(0)
    with offline['sync_playwright']() as pl:
        browser=pl.chromium.launch(headless=True)
        for reduced in (False,True):
            w,h=(390,844) if reduced else (844,390)
            page=browser.new_page(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,
                                  reduced_motion='reduce' if reduced else 'no-preference')
            errors=[]
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.route('**/*',offline['local_only'])
            page.add_init_script(offline['SHIM'])
            page.goto('https://app.test/web/index.html',wait_until='networkidle')
            page.set_default_timeout(5400)
            try:
                check(page,reduced)
            finally:
                page.close()
                assert not errors,errors
        browser.close()
