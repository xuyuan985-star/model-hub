"""Verify the public game entry, movement and story controls in a disposable WebView profile."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))

def check(browser, width, height, reduce):
    page = offline['illustrated_scene'](browser)
    page.set_default_timeout(15000)
    page.set_viewport_size(dict(width=width, height=height))
    page.emulate_media(reduced_motion='reduce' if reduce else 'no-preference')
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    def tap(action):
        page.tap('[data-fish-action="'+action+'"]')
    def back():
        assert page.evaluate('window.__onBack()')
    def save():
        return page.evaluate("Native.readFile('fish.json')")
    page.tap('[data-tab=game]')
    page.tap('[data-move="-1"]')
    page.wait_for_function("document.querySelector('[data-launch=fish]').ariaCurrent==='true'")
    page.tap('[data-start]')
    tap('new')
    tap('go:journal')
    assert '潮声公寓' in page.inner_text('.fy-story')
    back()
    tap('go:tv')
    assert page.locator('.fy-list li').count()==1
    back()
    tap('go:radio')
    tap('tune')
    before=save()
    tap('tune')
    assert save()==before and '轮廓' in page.inner_text('#fySignal')
    back()
    tap('go:rooms')
    rooms=['客厅','卧室','厨房','储藏间','浴室']
    assert page.locator('.fw-target b').all_text_contents()==rooms
    assert not page.locator('.fy-roster,[data-fish-action="go:room-5"]').count()
    def check_hall():
        assert page.locator('.fw-scene .fw-door').count()==5
        assert page.locator('.fw-scene .fw-camera').is_visible()
        assert not page.locator('.fy-sitter,.fy-vacant,[data-fish-action="arrange"]').count()
        assert page.evaluate("""() => {
          const targets=[...document.querySelectorAll('.fw-target')].sort((a,b)=>a.offsetLeft-b.offsetLeft)
          return targets.every((e,i)=>{
            const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
            return r.width>=44 && r.height>=44 && document.elementFromPoint(x,y)?.closest('button')===e &&
                 r.left>=0 && r.right<=innerWidth && (!i || targets[i-1].getBoundingClientRect().right<=r.left)
          }) && targets.map(b=>b.querySelector('b').textContent).join(',')==='客厅,浴室,储藏间,厨房,卧室'
        }""")
    check_hall()
    for _ in range(6):
        page.tap('.fw-walk button:last-child')
    assert page.locator('.fw-target:visible b').all_text_contents()==['储藏间']
    assert page.evaluate("document.querySelector('.fw-world').style.transform.includes('rotateY(90deg)')")
    page.tap('.fw-walk [aria-pressed=false]')
    tap('go:room-3')
    assert page.locator('.fw-scope .fy-interiors[data-room="3"]').count()==1
    back()
    assert not page.locator('.fw-scope').count() and save()==before
    page.tap('.fw-walk [aria-pressed=true]')
    for _ in range(6):
        page.tap('.fw-walk button:first-child')
    check_hall()
    if not reduce:
        tap('go:room-1')
        page.wait_for_selector('.fy-passage')
        page.evaluate("""document.querySelector('[data-fish-action="go:room-2"]').click()""")
        assert '卧室' in page.inner_text('.fy-passage')
        back()
        assert page.is_visible('.fw-scene') and not page.is_visible('.fy-passage')
    for k in range(5):
        page.evaluate("window.hallBefore = document.querySelector('.fw-world')")
        tap('go:room-'+str(k))
        if not reduce:
            page.wait_for_selector('.fw-open')
            assert page.inner_text('.fw-open span')==rooms[k]
            assert page.evaluate("""() => {
                window.roomBefore = document.querySelector('.fy-body>.fy-interiors')
                return !!roomBefore && hallBefore === document.querySelector('.fw-world')
            }""")
            if k!=1:tap('skip')
        else: assert not page.is_visible('.fy-passage')
        # The doorway also renders the furnished room during the walk. Wait
        # for the actual indoor route before testing the reverse journey.
        page.wait_for_selector('#fishGame[data-view=room]>.fy-body>.fy-interiors[data-room="'+str(k)+'"]')
        if not reduce:
            assert page.evaluate("roomBefore === document.querySelector('.fy-interiors')")
        back()
        if not reduce:
            page.wait_for_selector('.fw-open')
            assert page.evaluate("roomBefore === document.querySelector('.fy-interiors')")
            page.evaluate("window.returnHall = document.querySelector('.fw-world')")
            if k!=2:tap('skip')
        page.wait_for_selector('.fy-passage',state='detached')
        page.wait_for_selector('.fw-scene')
        check_hall()
        if not reduce:
            assert page.evaluate("returnHall === document.querySelector('.fw-world')")
        page.wait_for_function("!FishWalk.busy()")
        page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
    assert save()==before
    back()
    tap('sleep')
    tap('ok')
    assert '三阵' in page.inner_text('.fy-rain')
    tap('look')
    assert page.inner_text('.fy-dialogue') in page.evaluate('Object.values(FishContent.door)')
    assert not errors,errors
    page.close()
    print('PASS',width,height,'reduce',reduce)

if __name__=='__main__':
    if not offline['HAS_FISH']:
        print('SKIP fish-passage requires the optional local illustrations')
        raise SystemExit(0)
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        for case in [(568,320,False),(844,390,False),(568,320,True)]:
            check(browser,*case)
        browser.close()
