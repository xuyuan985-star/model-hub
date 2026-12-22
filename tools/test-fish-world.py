"""Play the first-person WebGL game through the normal game hall and save bridge.

Run with python -B tools/test-fish-world.py [--out <screenshots>]. Use --short
to stop after visiting all rooms and restoring the first overnight save.
"""
import argparse
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright


OFFLINE = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))
STAGE = '.tide-stage'
SAVE = "JSON.parse(Native.readFile('fish.json')).current"


def gestures(page):
    """Simultaneous joystick and look touches must move the same camera."""
    cdp = page.context.new_cdp_session(page)

    def touch(what, *points):
        cdp.send('Input.dispatchTouchEvent', dict(type='touch'+what, touchPoints=[
            dict(id=i, x=x, y=y, radiusX=3, radiusY=3, force=.65)
            for i, (x, y) in enumerate(points)]))

    def pose():
        return page.eval_on_selector(STAGE, """s => {
          const {x,z,yaw,pitch}=s.dataset; return [x,z,yaw,pitch].map(Number)
        }""")

    page.wait_for_selector(STAGE+'[data-x]')
    start = pose()
    b = page.locator('.tide-stick').bounding_box()
    x, y = b['x']+b['width']/2, b['y']+b['height']/2
    forward = (x, y-b['height']*.335)
    touch('Start', (x, y))
    touch('Move', forward)
    touch('Start', forward, (440, 180))
    for i in range(1, 9):
        touch('Move', forward, (440+12*i, 180+3*i))
        page.wait_for_timeout(65)
    touch('End')
    page.wait_for_timeout(480)
    moved = pose()
    assert abs(moved[1]-start[1]) > .17 and abs(moved[2]-start[2]) > .20, (start, moved)
    assert abs(moved[3]-start[3]) > .04, (start, moved)
    page.wait_for_timeout(380)
    assert pose() == moved, 'stick stuck on release'
    page.evaluate("""() => {
      const trace = window.roomTrace = {running:true, frames:0, outside:0};
      const stage = document.querySelector('.tide-stage');
      function watch() {
        const {x, z} = stage.dataset;
        if (!(Math.abs(+x)<=4.93 && Math.abs(+z)<=3.09)) trace.outside++;
        trace.frames++;
        if (trace.running) requestAnimationFrame(watch);
      }
      watch();
    }""")
    page.keyboard.down('s')
    # Walk diagonally into the back wall. Sliding along it should continue
    # until the second axis reaches furniture or the corner as well.
    page.wait_for_timeout(2100)
    stopped = pose()
    for _ in range(26):
        blocked = stopped
        page.wait_for_timeout(470)
        stopped = pose()
        assert -4.93 <= stopped[0] <= 4.93 and -3.09 <= stopped[1] <= 3.09, stopped
        if stopped == blocked and stopped != moved:
            break
    page.keyboard.up('s')
    trace = page.evaluate('() => {roomTrace.running=false; return roomTrace}')
    assert trace['outside'] == 0 and trace['frames'] > 10, trace
    assert moved != stopped and blocked == stopped, (moved, blocked, stopped)
    page.keyboard.press('f')
    page.wait_for_selector(STAGE+'[data-beam="on"]')
    page.keyboard.press('f')
    page.wait_for_selector(STAGE+'[data-beam="off"]')
    cdp.detach()
    print('PASS multi-touch, release, keyboard, collision and torch', start, moved, stopped)


def play(page, out, short):
    errors = []
    page.on('pageerror', lambda err: errors.append(err.message))
    page.on('console', lambda msg: errors.append(msg.text[:256])
            if msg.type == 'error' and 'THREE.WebGL' in msg.text else None)
    page.set_viewport_size({'width': 800, 'height': 384})
    page.set_default_timeout(36000)

    def shot(name):
        if out:
            out.mkdir(parents=True, exist_ok=True)
            page.wait_for_timeout(480)
            page.screenshot(path=out/(name+'.png'))

    def tap(key):
        page.locator('[data-fish-action="'+key+'"]:visible').first.tap()

    def go(key):
        page.tap('[data-map]')
        page.tap('[data-goto="'+key+'"]')

    def place(k):
        page.wait_for_selector(STAGE+'[data-place="'+str(k)+'"]')

    def back():
        assert page.evaluate('window.__onBack()')

    def replay():
        return page.evaluate('FishRules.replay('+SAVE+')')

    def launch():
        page.tap('[data-launch=fish]')
        page.wait_for_selector(STAGE+'[data-rendered]')
        assert page.locator('canvas.tide-world').count() == 1
        tap('resume')

    try:
        page.tap('[data-tab=game]')
        # A legitimate, empty record with a known first guest. All later moves
        # must be performed on screen, including every nightly decision.
        seed = page.evaluate("""() => {
          if(!GamePacks.fish) throw Error('Install the original visitor pack for the visual test');
          for(let seed=0;seed<1000;seed++) {
            const current={v:5,seed,moves:[]};
            const first=FishRules.replay(current).queue[0];
            if(first.id!==0||first.fake)continue;
            Native.writeFile('fish.json',JSON.stringify({v:1,current,tea:null,sound:false}));
            return seed;
          }
        }""")
        assert isinstance(seed, int)
        launch()
        place('office')
        shot('01-office')
        gestures(page)
        for control in ('fridge', 'phone', 'radio', 'tv'):
            go(control)
            page.wait_for_selector('#fishGame[data-view='+control+']')
            back()
        assert page.evaluate(SAVE+'.moves') == ['tv']
        go('hall')
        place('hall')
        shot('02-hall')
        for i, controls in enumerate([[], [], ['kettle', 'water'], ['chest'], ['bath']]):
            go('room-'+str(i))
            place(i)
            for control in controls:
                go(control)
                page.wait_for_selector(STAGE+'[data-'+control+'="on"]')
                shot('03-'+control)
                page.keyboard.press('e')
                page.wait_for_selector(STAGE+'[data-'+control+'="off"]')
            back()
            place('hall')
        go('exit')
        place('office')
        print('PASS five rooms and interactive objects')

        for day in range(1, 15):
            place('office')
            go('bed')
            tap('ok')
            if day == 14:
                page.wait_for_selector('[data-fish-action="go:log"]')
                break
            for i in range(3 if day == 1 else 1):
                place('entry')
                if day == 1 and i == 0:
                    shot('04-entry')
                page.tap('.tide-use')
                page.wait_for_selector(STAGE+'[data-place=lens][data-visitors=neutral]')
                if day == 1 and i == 0:
                    shot('05-lens')
                    tap('ask')
                    page.wait_for_selector(STAGE+'[data-visitors]:not([data-visitors=neutral])')
                    shot('06-ask')
                    tap('press')
                    tap('go:sheet-0')
                    page.tap('.fy-sheet')
                    page.wait_for_selector('.ld-photo.ld-loaded')
                    shot('06-sheet')
                    back()
                    back()
                    tap('allow')
                    page.wait_for_selector(STAGE+'[data-mode=assign]')
                    go('room-0')
                    page.wait_for_selector('.tide-accept:has-text("入住客厅")')
                    tap('ok')
                    place('entry')
                    before = page.evaluate(SAVE)
                    assert before['moves'] == ['tv', 'sleep', 'ask', 'press', 'allow:0'], before
                    back()
                    if page.locator('[data-fish-action=resume]:visible').count():
                        back()
                    page.wait_for_selector('[data-launch=fish]')
                    launch()
                    place('entry')
                    assert before == page.evaluate(SAVE)
                    print('PASS dialogue, zoom, admission, exit and resume', before)
                else:
                    tap('deny')
                    tap('ok')
            page.wait_for_selector('[data-fish-action=wake]')
            tap('wake')
            place('office')
            state = replay()
            assert state['day'] == day+1 and state['phase'] == 'day'
            print('PASS sunrise', state['day'])
            if day == 1:
                go('hall')
                place('hall')
                go('room-0')
                place(0)
                page.wait_for_selector(STAGE+'[data-visitors]:not([data-visitors=missing])')
                shot('07-room')
                go('guest-0')
                page.wait_for_selector('.fy-guest')
                shot('08-resident')
                tap('inspect:0:0')
                page.wait_for_selector('#fishGame[data-view=detail]')
                shot('09-inspection')
                back()
                page.wait_for_selector('.fy-guest')
                back()
                place(0)
                back()
                place('hall')
                go('exit')
                place('office')
                if short:
                    break
        if not short:
            final = replay()
            assert (final['day'], final['next'], final['result']) == (14, 15, 'clear'), final['log'][:2]
            assert page.locator('.fy-list li').count() == 15
            shot('10-clear')
            print('PASS day 14, all 15 guests, cleared with one real resident')
        assert not errors, errors
    except Exception:
        print(page.evaluate('document.querySelector("#fishGame")?.innerText.slice(0,270)'))
        print(page.eval_on_selector(STAGE, 's=>({...s.dataset})') if page.locator(STAGE).count() else 'no WebGL')
        print(errors[:4])
        shot('error')
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path)
    parser.add_argument('--short', action='store_true')
    opts = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--enable-unsafe-swiftshader'])
        try:
            play(OFFLINE['new_scene'](browser), opts.out, opts.short)
        finally:
            browser.close()
