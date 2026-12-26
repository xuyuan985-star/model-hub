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
    page.evaluate("window.orient=[];Native.duelDisplay=on=>orient.push(on);void 0")
    click('[data-launch=duel]')
    assert page.evaluate('orient')==[True]
    assert page.evaluate("document.querySelector('.duel').clientWidth") == max(width,height)
    click('[data-dl=rewards]')
    assert page.evaluate("document.querySelector('dialog.rc-dialog[open]').clientWidth")==max(width,height)
    click('[data-rc-close]')
    # Shared portraits remain part of the duel art even after removing the apartment game.
    if 'duel/harbor.png' in offline['GAME_FILES']:
        portraits = 'deepseek qwen claude gpt gemini grok kimi glm seed doubao minimax mistral llama perplexity wenxin'.split()
        assert all(f'fish/roles/{name}.jpg' in offline['GAME_FILES'] for name in portraits)
        assert page.evaluate('GamePacks.duel')
    if page.evaluate('GamePacks.duel'):
        faces = page.locator('.dl-team img[src*="/fish/roles/"]')
        assert faces.count() == 3
        faces.evaluate_all('images=>Promise.all(images.map(img=>img.decode()))')
        assert faces.evaluate_all('images=>images.every(img=>img.naturalWidth>0 && img.naturalHeight>0)')
    else:
        assert page.locator('.dl-team .dl-face.dl-legacy').count() == 3
    click('[data-dl=rivals]')
    assert page.locator('[data-dl=rival]').count()==3
    click('[data-dl=rival][data-i="1"]')
    click('[data-dl=start]')
    assert page.evaluate("Duel.state().sides[1].mode==='rush'")
    assert page.evaluate("Duel.state().sides[0].deck.length===25")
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
        delta=(i+1)*11
        touch('Move',x+delta if width<height else x,y if width<height else y-delta)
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
    click('.dl-guide [data-dl=inspect]')
    assert '本轮已触发' in page.inner_text('.dl-inspect')
    click('[data-dl=subback]')
    # A full drag uses the card exactly once. Cancelled drags leave the match unchanged.
    def drag(cancel):
        x,y=center('.dl-hand .dl-card')
        tx,ty=center('.dl-opp .dl-ch[data-i="1"]')
        touch('Start',x,y)
        touch('Move',x+18 if width<height else x,y if width<height else y-18)
        for i in range(1,8):
            touch('Move',x+(tx-x)*i/7,y+(ty-y)*i/7)
        page.wait_for_selector('.dl-dropping')
        touch('Cancel' if cancel else 'End')
        page.wait_for_timeout(120)
    page.evaluate("Duel.state().sides[0].hand[0]='sk-imagegen'")
    click('[data-dl=log]')
    click('[data-dl=subback]')
    before=page.evaluate('JSON.stringify(Duel.state().sides)')
    drag(True)
    assert page.evaluate('JSON.stringify(Duel.state().sides)')==before
    drag(False)
    assert page.evaluate("Duel.state().sides[1].chars[1].hp===9 && Duel.state().sides[0].dice.length===2")
    assert not page.locator('.dl-sheet,.dl-ghost,.dl-dropping').count()
    # Changing dimensions must retain the current turn and reflow the same logical board.
    before=page.evaluate('JSON.stringify(Duel.state().sides)')
    page.set_viewport_size({'width':height,'height':width})
    page.wait_for_timeout(160)
    click('.dl-guide [data-dl=inspect]')
    click('[data-dl=subback]')
    assert page.evaluate('JSON.stringify(Duel.state().sides)')==before
    # Four supports can bring the tray to 12. Keep all dice above the reroll button.
    page.evaluate("""() => {
      const me=Duel.state().sides[0];
      me.dice=Array(12).fill('omni');
      me.rerollAll=1;
    }""")
    click('.dl-record')
    click('[data-dl=subback]')
    assert page.evaluate("""() => {
      const dice=[...document.querySelectorAll('.dl-console .dl-die')].map(DuelBoard.rect);
      const button=DuelBoard.rect(document.querySelector('[data-dl=all]'));
      return dice.length===12 && dice.every(d=>d.bottom < button.top);
    }""")
    click('[data-dl=back]')
    assert page.evaluate('orient')==[True]
    click('[data-dl=back]')
    page.wait_for_selector('.duel',state='hidden')
    assert page.evaluate('orient')==[True,False]
    print('Landscape and restore, camera, 10-card hand, 12 dice, hold to inspect, drag, cancel, target and attack OK',width,height,reduced)


if __name__=='__main__':
    with offline['sync_playwright']() as pl:
        browser=pl.chromium.launch(headless=True)
        for opts in [(650,320,True),(844,390,False),(932,430,True),(390,844,True),(1024,768,True)]:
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
