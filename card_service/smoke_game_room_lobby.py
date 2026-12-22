"""App game lobby opt-in staging with disposable loopback pilot."""
import runpy
from pathlib import Path
from smoke_client_contract import *
WEB_TEST=runpy.run_path(str(CLIENT.parents[2]/'tools/test-offline.py'))
def test(browser, port, cert):
    a,b=Device(port,cert),Device(port,cert)
    a.connect('alice',secrets.token_hex(16),'')
    b.connect('bobby',secrets.token_hex(16),'')
    def app(enabled):
        page=browser.new_page()
        page.route('**/*',WEB_TEST['local_only'])
        page.add_init_script(WEB_TEST['SHIM'])
        if enabled:
            page.expose_function('testJoin',join)
            page.expose_function('testExchange',exchange)
            page.add_init_script("""window.epoch='staging-session-a';
            window.LingdaRoomPilotHost={
              enabled:true,session:()=>window.epoch,
              join:(epoch,game,code)=>window.testJoin(epoch,game,code),
              exchange:(epoch,request)=>window.testExchange(epoch,request)
            };""")
        page.goto('https://app.test/web/index.html')
        page.locator('[data-tab=game]').click()
        return page
    room=a.call('social/create',game='duel')['code']
    calls={'join':0,'sync':0}
    bridge=RoomExchange(b,'duel',room)
    def join(epoch,game,code):
        assert (epoch,game,code)==('staging-session-a','duel',room)
        calls['join']+=1
        b.call('social/join',code=code,rev=0)
        raise RuntimeError('simulated lost acknowledgement')
    def exchange(epoch,req):
        assert epoch=='staging-session-a' and req['kind']=='sync'
        calls['sync']+=1
        return bridge(req)
    plain=app(False)
    assert plain.locator('.lib-room-pilot').count()==0
    plain.close()
    page=app(True)
    panel=page.locator('.lib-room-pilot')
    panel.locator('summary').click()
    panel.locator('input').fill(room.upper())
    panel.get_by_text('加入房间',exact=True).click()
    panel.get_by_text('连接未确认',exact=False).wait_for()
    panel.get_by_text('重连',exact=True).click()
    panel.get_by_text('房间已连接',exact=False).wait_for()
    assert calls=={'join':1,'sync':1},calls
    # Never show the old room as connected under another code or game.
    reconnect=panel.get_by_text('重连',exact=True)
    def select_game(value):
        panel.locator('button.sel').click()
        page.locator(f'#dlg [data-pv="{value}"]').click()
    other=('0' if room[0]!='0' else '1')+room[1:]
    for change,value,original in [(panel.locator('input').fill,other,room),(select_game,'brawl','duel')]:
        change(value)
        assert not panel.get_by_text('房间已连接',exact=False).count(), value
        reconnect.click()
        assert calls=={'join':1,'sync':1},calls
        change(original)
    reconnect.click()
    panel.get_by_text('房间已连接',exact=False).wait_for()
    assert calls=={'join':1,'sync':2},calls
    page.evaluate("window.epoch='staging-session-b'")
    panel.get_by_text('重连',exact=True).click()
    panel.get_by_text('账号已更换',exact=False).wait_for()
    assert not panel.locator('input').input_value() and calls=={'join':1,'sync':2}
    page.close()
    print('PASS real lobby: opt-in, disposable join, lost acknowledgement, read-only reconnect and account invalidation')
if __name__=='__main__':
    with sandbox(time.time) as (vault,port,cert),sync_playwright() as pw:
        browser=pw.chromium.launch()
        test(browser,port,cert)
        browser.close()
