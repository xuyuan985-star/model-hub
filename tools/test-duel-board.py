"""Mobile camera, hands, payment previews and board targeting. No external services."""
from pathlib import Path
import runpy

offline = runpy.run_path(str(Path(__file__).with_name("test-offline.py")))


def exercise(page, width, height, reduced):
    page.set_viewport_size({'width':width, 'height':height})
    page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
    click = page.tap
    click('[data-tab=game]')
    assert page.inner_text('[data-launch=ach]') == '成就'
    click('[data-launch=ach]')
    assert page.inner_text('#rcTitle') == '成就'
    click('[data-rc-close]')
    click('[data-launch=duel]')
    click('[data-dl=start]')
    click('[data-dl=begin]')
    if not reduced:
        page.wait_for_timeout(950)
    assert page.locator('.dl-die canvas.painted').count() == 8
    assert page.evaluate("""() => {
        const world=document.querySelector('.dl-world');
        const near=document.querySelector('.dl-me .dl-ch:not(.on)').getBoundingClientRect();
        const far=document.querySelector('.dl-opp .dl-ch:not(.on)').getBoundingClientRect();
        return near.width>far.width && getComputedStyle(world).transform.startsWith('matrix3d');
    }""")
    click('[data-dl=view]')
    assert page.locator('.dl-scene.overhead').count() == 1
    click('[data-dl=back]')
    click('[data-dl=resume]')
    assert page.locator('.dl-scene.overhead').count() == 1
    click('[data-dl=view]')
    page.evaluate("""() => {
      const s=Duel.state(), [me,op]=s.sides;
      s.first=0; op.ended=true;
      me.dice=Array(10).fill('omni');
      me.hand=['sk-imagegen','mcp-memory','mcp-slack','sk-tts','sk-git','sk-kb','sk-browser','sk-git','sk-kb','sk-browser'];
      me.supports=[{key:'mcp-slack',hp:3,fx:'extraReroll'}];
      me.echo={el:'cryo',uses:2};
      op.echo={el:'hydro',uses:2};
    }""")
    click('[data-dl=keep]')
    click('[data-dl=lock][data-i="0"]')
    assert page.locator('.dl-hand .dl-card').count() == 10
    assert page.evaluate("""()=>{
      const layer=document.querySelector('.duel');
      return layer.scrollWidth<=layer.clientWidth&&layer.scrollHeight<=layer.clientHeight+1&&
        [...layer.querySelectorAll('.dl-hpn,.dl-ch-nm')].every(item=>{
          const r=item.getBoundingClientRect(),at=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          return at.closest('.dl-ch')===item.closest('.dl-ch');
        });
    }""")
    session=page.context.new_cdp_session(page)
    def touch(kind,x=0,y=0):
        points=[] if kind in ('End','Cancel') else [{'x':x,'y':y}]
        session.send('Input.dispatchTouchEvent',{'type':'touch'+kind,'touchPoints':points})
    def center(selector):
        b=page.locator(selector).first.bounding_box()
        return (b['x']+b['width']/2, b['y']+b['height']/2)
    skill='[data-t=skill]'
    before=page.evaluate('JSON.stringify(Duel.state().sides)')
    touch('Start',*center(skill))
    page.wait_for_selector('.dl-opp .forecast')
    assert page.locator('.dl-die.paying').count()==4 and not page.locator('.dl-die.mark.paying').count()
    touch('End')
    page.wait_for_timeout(180)
    assert not page.locator('.forecast,.paying,.saved').count()
    assert before==page.evaluate('JSON.stringify(Duel.state().sides)')
    x,y=center('.dl-hand .dl-card')
    touch('Start',x,y)
    for i in range(6):
        touch('Move',x,y-(i+1)*11)
    touch('End')
    page.wait_for_selector('.dl-sheet')
    assert before==page.evaluate('JSON.stringify(Duel.state().sides)')
    click('[data-dl=play]')
    assert page.locator('.dl-opp [data-dl=target]').count()==3
    click('[data-dl=subback]')
    assert page.evaluate('JSON.stringify(Duel.state().sides)')==before
    click('[data-dl=card]')
    click('[data-dl=play]')
    click('[data-dl=target][data-i="2"]')
    assert page.evaluate('Duel.state().sides[1].chars[2].hp')==9
    click(skill)
    assert page.evaluate('Duel.state().sides[0].dice.length')==4
    if not reduced:
        page.wait_for_timeout(1000)
    assert not page.locator('.dl-shard,.dl-hit,.dl-used,.dl-bolt').count()
    print('Camera, 10-card hand, 10 dice, hold to inspect, drag, cancel, target and attack OK',width,height,reduced)


if __name__=='__main__':
    with offline['sync_playwright']() as pl:
        browser=pl.chromium.launch(headless=True)
        for opts in [(320,650,True),(390,844,False),(430,932,True)]:
            page=browser.new_page(is_mobile=True,has_touch=True)
            errors=[]
            page.on('pageerror',lambda exc:errors.append(str(exc)))
            page.route('**/*',offline['local_only'])
            page.add_init_script(offline['SHIM'])
            page.goto('https://app.test/web/index.html',wait_until='networkidle')
            page.set_default_timeout(4500)
            try:
                exercise(page,*opts)
            finally:
                page.close()
                assert not errors,errors
        browser.close()
