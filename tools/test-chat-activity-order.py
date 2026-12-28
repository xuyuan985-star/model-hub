"""Replay only public, synthetic chat events. No backend or connected device."""
from pathlib import Path
import runpy
import tempfile

from playwright.sync_api import sync_playwright


TOOLS = Path(__file__).resolve().parent
SCENE = runpy.run_path(str(TOOLS / 'test-offline.py'))['new_scene']
MOCK = runpy.run_path(str(TOOLS / 'test-chat-dsh-fusion.py'))['MOCK_JS']


def check(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.evaluate(MOCK)
    page.click('[data-tab=chat]')
    page.evaluate(r"""() => {
      window.h = Chat._internal.dshHost;
      window.thread = h.cur();
      window.row = () => document.querySelector('.ch-body .ch-a');
      window.panel = () => row().querySelector('.ch-progress');
      window.items = () => [...row().querySelectorAll('.ch-think,.ch-dtool')].map(el =>
        el.dataset.toolId || el.querySelector('.ch-md').textContent.trim());
      window.send = (...events) => ChatDshFusion.handlePayload(events);
      window.seq = (kind, num, data) => __evWrap('events',__rec(kind,num,{turn:8,...data}));
      window.chunk = (n,part) => __chunk('events','live',n,part);
      Object.assign(thread,{engine:'dsh',dshSessionId:'events',msgs:[]});
      send(__evWrap('events',__usrMsg(1,'ask','检查文件是否准备好了')),
        seq('turn/start',2,{}),
        __streamWrap('events',{type:'start',attemptId:'live',turn:8,step:1,startedAfterSeq:2}),
        chunk(0,{type:'reasoning-chunks',texts:['正在','核对文件目录。']}),
        chunk(1,{type:'tool-call-chunks',id:'a',name:'read',args:['{"path":"','notes.md"}']}),
        chunk(2,{type:'reasoning-delta',text:'核对下一项。'}));
    }""")
    page.wait_for_selector('.ch-body .ch-progress[open]')
    assert page.evaluate('items()') == ['正在核对文件目录。', 'a', '核对下一项。']
    main = page.locator('.ch-body .ch-progress > summary')
    first = page.locator('.ch-body .ch-think > summary').first
    tool = page.locator('.ch-body .ch-dtool > summary').first
    first.click()
    tool.click()
    main.click()
    page.evaluate("""() => send(chunk(3,{type:'reasoning-delta',text:'检查版本。'}),
      seq('tool/call',4,{callId:'a',name:'read',arguments:{path:'notes.md'}}),
      seq('tool/result',5,{toolCallId:'a',output:'文档已找到'}))""")
    page.wait_for_function("row().textContent.includes('文档已找到')")
    assert page.evaluate('!panel().open')
    main.click()
    assert page.locator('.ch-body .ch-dt-body').is_visible()
    assert page.evaluate('items()') == ['正在核对文件目录。', 'a', '核对下一项。检查版本。']
    page.evaluate("""() => {
      const r = text => ({type:'reasoning',text});
      const t = (id,name) => ({type:'tool-call',id,name});
      send(seq('assistant/message',3,{step:1,content:[
          r('正在核对文件目录。'),t('a','read'),r('核对下一项。检查版本。')]}),
        seq('assistant/message',6,{step:2,content:[t('b','search'),r('核对检查结果。')]}),
        seq('tool/call',7,{callId:'b',name:'search',arguments:{query:'版本记录'}}),
        seq('tool/result',8,{callId:'b',isError:true,output:'文件不存在 <script>bad()</script>'}),
        seq('assistant/message',9,{step:3,content:[{type:'text',text:'已找到笔记，缺少版本记录。'}]}),
        seq('turn/end',10,{reason:{kind:'completed'}}));
    }""")
    page.wait_for_function("row().textContent.includes('已找到笔记')")
    expected = ['正在核对文件目录。', 'a', '核对下一项。检查版本。', 'b', '核对检查结果。']
    assert page.evaluate('items()') == expected
    assert page.evaluate("panel().open && panel().querySelectorAll('details[open]').length===2")
    assert page.evaluate("!row().querySelector('script') && !row().querySelector('.ch-typing')")
    assert '1 次失败' in main.inner_text()
    first.click()
    tool.click()
    assert page.evaluate("!panel().querySelector('details[open]')")
    png = Path(tempfile.gettempdir()) / 'lingda-visible-activity.png'
    page.screenshot(path=str(png))
    print('Preview', png)
    main.click()
    assert page.locator('.ch-body .ch-bub > .ch-md').is_visible()
    assert not page.locator('.ch-body .ch-dtool').first.is_visible()
    page.evaluate("""() => {
      const stored=JSON.parse(Native.readFile('chat.json')).sessions.find(s=>s.id===thread.id);
      thread.msgs=stored.msgs;
      h.renderList();
    }""")
    assert page.evaluate('items()') == expected
    assert not page.evaluate('panel().open')
    main.click()
    page.locator('.ch-body .ch-dtool > summary').last.click()
    assert '文件不存在' in page.locator('.ch-body .ch-dt-body').last.inner_text()
    assert page.evaluate("""[320,360,412].every(width=>{
      const bubble=row().querySelector('.ch-bub');
      bubble.style.maxWidth=(width-70)+'px';
      return bubble.scrollWidth<=bubble.clientWidth+1;
    })""")
    # Old history without the index and plain chat without any DSH tool list.
    page.evaluate("""() => {
      const m=thread.msgs.find(m=>m.role==='assistant');
      delete m.activityOrder;
      h.renderList();
    }""")
    assert page.evaluate("items().length===3 && items()[0].includes('检查版本')")
    page.evaluate("""() => {
      send({kind:'follow',sessionId:'events',data:{type:'snapshot',records:[
        __usrMsg(1,'next','按顺序检查'),__rec('turn/start',2,{turn:9}),
        __rec('tool/call',3,{turn:9,callId:'early',name:'read'}),
        __rec('assistant/message',4,{turn:9,step:1,content:[
          {type:'reasoning',text:'第一项'},{type:'tool-call',id:'early',name:'read'},
          {type:'reasoning',text:'第二项'}]}),
        __rec('turn/end',5,{turn:9})
      ]}});
    }""")
    page.wait_for_function("row().textContent.includes('第二项')")
    assert page.evaluate('items()') == ['第一项','early','第二项']
    assert page.evaluate("!row().querySelector('[data-st=run]') && row().textContent.includes('未确认')")
    page.evaluate("""() => {
      thread.engine='';
      thread.msgs=[{role:'assistant',reason:'公开的进度说明',content:'完成',at:1}];
      h.renderList();
    }""")
    first.click()
    page.evaluate('h.renderList()')
    assert page.evaluate("row().querySelector('.ch-think').open && !panel()")
    first.click()
    assert page.evaluate("!row().querySelector('.ch-think').open")
    page.evaluate(r"""() => {
      const parts = [{reasoning_content:'第一'},{reasoning_content:'部分'},{content:'正文中的进度。'},
        {reasoning_content:'第二部分'},{content:'已经完成。'}];
      const stream=parts.map(delta=>'data: '+JSON.stringify({choices:[{delta}]})).join('\n');
      const reply=Chat._internal.parseSse(stream);
      thread.msgs=[{role:'assistant',reason:reply.reason,activityOrder:reply.activityOrder,content:reply.text,at:2}];
      h.renderList();
    }""")
    assert page.evaluate('items()') == ['第一部分','第二部分']
    assert page.locator('.ch-body .ch-bub > .ch-md').inner_text() == '正文中的进度。已经完成。'
    main.click()
    first.click()
    assert page.locator('.ch-body .ch-think .ch-md').first.is_visible()
    assert not errors, errors
    print('PASS ordered activity, stream updates, folding, replay, saved and legacy history, regular chat')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            check(SCENE(browser))
        finally:
            browser.close()
