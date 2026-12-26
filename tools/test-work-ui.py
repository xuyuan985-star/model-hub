"""Offline UI checks for the compact launcher, Android voice input and built-in DSH."""
import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
scene = runpy.run_path(str(ROOT / 'test-offline.py'))['new_scene']
fusion = runpy.run_path(str(ROOT / 'test-chat-dsh-fusion.py'))['MOCK_JS']

MOCK = """
() => {
    window.state = {bundled:true,ready:true,relayReady:true,voice:true};
    Native.workState=()=>JSON.stringify(state);
    Native.toast=msg=>window.lastToast=String(msg);
    window.events=[];
    Native.hasPermission=name=>name!=='record_audio';
    Native.requestPermission=name=>events.push(name);
    const nativeOp=Native.workOp;
    Native.workOp=(id,op,args)=>{
        if(op!=='voice')return nativeOp && nativeOp(id,op,args);
        const action=JSON.parse(args).action;
        events.push(action);
        setTimeout(()=>__workResult(id,{value:action==='listen'?'语音草稿':true}),10);
    };
}
"""


def run(browser):
    pg = scene(browser)
    pg.set_default_timeout(5000)
    errors = []
    pg.on('pageerror', lambda error: errors.append(str(error)))
    pg.evaluate(fusion)
    pg.evaluate(MOCK)
    pg.click('[data-tab=chat]')
    pg.wait_for_selector('.ch-launch')
    for width, height in [(320, 640), (360, 760), (412, 915)]:
        pg.set_viewport_size({'width':width, 'height':height})
        assert pg.evaluate("""() => {
            const grid=document.querySelector('.ch-launch .ch-qs'), items=[...grid.children];
            const body=grid.closest('.ch-body');
            return items.length===6 && new Set(items.map(it=>it.textContent)).size===6 &&
                items.every(it=>it.clientWidth>=it.scrollWidth && it.clientHeight>=44) &&
                body.scrollWidth<=body.clientWidth && body.scrollHeight<=body.clientHeight+1 &&
                document.querySelector('.ch-composer').clientHeight<70;
        }""")
    pg.click('[data-tab=mine]')
    pg.wait_for_selector('#mineDshState >> text=运行中')
    pg.click('[data-tab=chat]')
    for target, button in [('pc', '[data-remote=scan]'), ('plugins', '.ws-query')]:
        pg.click(f'.ch-launch [data-worktab={target}]')
        if target=='plugins':
            pg.click('.ch-page [data-scope=work]')
        pg.wait_for_selector('.ch-page '+button)
        pg.evaluate('window.__onBack()')
        pg.wait_for_selector('.ch-page', state='hidden')
    pg.click('.ch-launch [data-chact=templates]')
    pg.click('.ch-sub [data-chq] >> nth=1')
    pg.wait_for_function("document.querySelector('.ch-input textarea').value.includes('周报')")
    pg.fill('.ch-input textarea', '')
    pg.click('.ch-top [data-chact=model]')
    pg.wait_for_selector('.ch-sub [data-chpick=dshModel]')
    pg.click('.ch-sub [data-chact=close]')
    pg.click('.ch-launch [data-worktab=voice]')
    pg.wait_for_selector('[data-work=mic]')
    assert '系统语音识别' in pg.inner_text('.bd-voice')
    assert pg.is_visible('[data-work=auto]')
    assert pg.evaluate('events') == []
    pg.evaluate('window.__onBack()')
    pg.evaluate('state.voice=false')
    pg.click('.ch-input [data-chact=voice]')
    assert '输入法语音输入' in pg.evaluate('lastToast')
    assert pg.evaluate('events') == []
    pg.evaluate('state.voice=true')
    pg.click('.ch-input [data-chact=voice]')
    assert pg.evaluate('events') == ['record_audio']
    pg.evaluate("__permResult('record_audio',false)")
    assert pg.input_value('.ch-input textarea') == ''
    pg.click('.ch-input [data-chact=voice]')
    pg.evaluate("__permResult('record_audio',true)")
    pg.wait_for_function("document.querySelector('.ch-input textarea').value==='语音草稿'")
    assert pg.evaluate('events') == ['record_audio', 'record_audio', 'listen']
    assert pg.evaluate('!__dshPrompts.length && !Chat._internal.isBusy()')
    pg.fill('.ch-input textarea','')
    pg.evaluate("""() => {
        const request=window.workRequest;
        window.polls=0;
        window.workRequest=(op,...args)=>op==='dsh_state' && !polls++ ?
            Promise.resolve({phase:'starting',connected:false}):request(op,...args);
    }""")
    pg.click('.ch-top [data-chact=workspace]')
    pg.wait_for_selector('#wkDshSub >> text=启动中')
    pg.wait_for_selector('#wkDshSub >> text=运行中')
    assert pg.evaluate("polls===2")
    pg.click('.wk-dsh-actions [data-chact=openDsh]')
    pg.wait_for_selector('.ch-body .ch-md')
    assert not errors, errors
    pg.close()
    print('PASS launcher, templates, system voice permissions and draft, Remote, plugins, DSH startup')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            run(browser)
        finally:
            browser.close()
