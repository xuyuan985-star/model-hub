"""Offline smoke test of the packaged game. Run with Python Playwright + Chromium."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PAGE = ROOT / "web/assets/neon-tide/index.html"
TIDE = ROOT / "tools/neon-tide"
sys.path.insert(0, str(TIDE))
from auto_skills import adapt
URL = "https://neon-tide.lingda.invalid/index.html"
CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
       "img-src data: blob:; media-src data: blob:; object-src 'none'; base-uri 'none'; "
       "form-action 'none'; frame-ancestors 'none'")

def smoke(browser):
    original = PAGE.read_bytes()
    assert adapt(original) == original, "Re-run tools/neon-tide/auto_skills.py"
    marker = "window.NeonTide={"
    html = original.decode("utf8")
    assert html.count(marker) == 1 and "__tideTest" not in html
    instrumented = html.replace(marker, (
        "window.__tideTest={Flight:Ia,gate:Ri,coin:Sa,power:Ys,ring:Wt,hit:hu,"
        "current:()=>Z,skills:Kt};" + marker))
    pg = browser.new_page(viewport={"width":360,"height":732}, device_scale_factor=1,
                          has_touch=True, is_mobile=True, reduced_motion="reduce")
    pg.set_default_timeout(60000)
    errors, outside = [], []
    pg.on("pageerror", lambda e: errors.append(str(e)[:230]))
    pg.on("console", lambda m: errors.append(m.text[:230]) if m.type=="error" else None)
    def offline(r):
        if r.request.url==URL:
            r.fulfill(body=instrumented, content_type="text/html; charset=utf-8", headers={"Content-Security-Policy":CSP})
        else:
            outside.append(r.request.url[:80])
            r.abort()
    pg.route("**/*", offline)
    pg.add_init_script("""window.TideHost={toggleFull(){return false},savePhoto(data){window.photoReady=data.startsWith('data:image/png;base64,') && data.length>1000}};
      window.TideAudio=[];
      window.AudioContext=class extends AudioContext{constructor(...a){super(...a);TideAudio.push(this)}};
      delete Array.prototype.at;delete String.prototype.at;""")
    def state(mode):
        pg.wait_for_function("m=>document.body.dataset.mode===m",arg=mode)
    def tap(selector):
        pg.locator(selector).tap()
    def back(expected):
        assert pg.evaluate('NeonTide.back()') is True
        state(expected)
    def skill_display():
        panel = pg.locator('#skillButton')
        assert panel.is_visible()
        assert panel.evaluate("""el => {
            const a=el.getBoundingClientRect(), b=document.querySelector('#belt').getBoundingClientRect();
            const controls=document.querySelector('#hud .controls').getBoundingClientRect();
            const icon=getComputedStyle(el.querySelector('svg'));
            return el.tagName==='DIV' && getComputedStyle(el).pointerEvents==='none' &&
                icon.fill==='none' && icon.stroke!=='none' && a.right<=controls.left &&
                a.left>=0 && a.right<=innerWidth && a.bottom<=innerHeight &&
                (b.right<=a.left || b.bottom<=a.top || b.top>=a.bottom);
        }""")
    try:
        pg.goto(URL,wait_until="networkidle")
        pg.wait_for_function("()=>document.querySelector('#loader').hidden")
        assert pg.evaluate("!!document.querySelector('#world').getContext('webgl2')")
        state("home")
        print("PASS WebGL2, stock engine and offline WebView origin")
        assert pg.evaluate((TIDE/'test-auto.js').read_text(encoding='utf8')) is True
        print("PASS all six automatic skills in the packaged flight engine")
        tap("#helpBtn")
        back("home")
        tap("#shopBtn")
        state("dock")
        assert pg.locator("#swatches button").count()==6
        tap('[data-skin="1"]')
        assert pg.locator("#hangarSkillName").inner_text()=="蜂群"
        assert pg.locator("#hangarSkill .skillKey").inner_text()=="自动触发"
        tap("#equip")
        tap('[data-tab="items"]')
        tap("#buy-magnet")
        tap('[data-tab="jobs"]')
        assert pg.locator("#missions .mission").count()==4
        back("home")
        assert pg.evaluate("JSON.parse(localStorage.getItem('neon-tide.pilot.v1')).gold")==2
        pg.reload(wait_until="networkidle")
        pg.wait_for_function("()=>document.querySelector('#loader').hidden")
        assert pg.locator("#balance").text_content()=="2"
        print("PASS dock, skins, consumables, tasks, wallet after reload")
        tap('#cameraMode')
        state('photo')
        tap('#save')
        pg.wait_for_function('()=>window.photoReady===true')
        back('home')
        tap('#cruise')
        state('play')
        assert pg.locator('#hud.cruising #belt').is_visible()
        skill_display()
        for width in (320, 393, 412):
            pg.set_viewport_size({"width":width,"height":760})
            skill_display()
        pg.wait_for_function("()=>__tideTest.current().active(1)")
        pg.wait_for_function("()=>document.querySelector('#audio').classList.contains('playing')")
        pg.evaluate('NeonTide.pause()')
        state('pause')
        frozen = pg.evaluate("()=>__tideTest.current().cooldown")
        pg.wait_for_function("()=>TideAudio[0].state==='suspended'")
        pg.set_viewport_size({"width":732,"height":360})
        pg.evaluate('NeonTide.wake()')
        state('pause')
        assert frozen > 0 and pg.evaluate("()=>__tideTest.current().cooldown") == frozen
        tap('#resume')
        state('play')
        pg.wait_for_function("()=>TideAudio[0].state==='running'")
        skill_display()
        back('pause')
        back('home')
        tap('#start')
        state('play')
        assert pg.locator('#hud.cruising').count()==0
        skill_display()
        assert pg.evaluate("""() => {
          const f=__tideTest.current(), before=f.cooldown;
          window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyQ'}));
          document.querySelector('#skillButton').click();
          return before===f.cooldown;
        }""")
        back('pause')
        back('home')
        assert pg.evaluate('NeonTide.back()') is False
        pg.evaluate('NeonTide.close()')
        pg.wait_for_function("()=>TideAudio[0].state==='closed'")
        assert not errors and not outside, (errors[:4],outside[:3])
        print('PASS PNG export, audio suspend/resume/close, rotation, cruise, skill and back')
    except Exception:
        print('Observed errors',errors[:6],outside[:3],pg.evaluate("document.body.dataset.mode"))
        raise
    finally:
        pg.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        try: smoke(browser)
        finally: browser.close()
