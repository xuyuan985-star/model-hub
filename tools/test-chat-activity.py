"""会话活动离线回归。运行 python tools/test-chat-activity.py。"""
from pathlib import Path
import runpy

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))
field = '.ch-input textarea'


def drawer_ids(page):
    return page.locator('.ch-slist [data-chside=open]').evaluate_all(
        'buttons => buttons.map(b => b.dataset.chsv)')


def check_lists(browser):
    page = offline['new_scene'](browser)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_viewport_size({'width': 320, 'height': 690})
    assert page.evaluate("""() => {
      const msgs = [
        {computer:{job:'pc'}}, {computer:{job:'ended',done:true},workUnread:true},
        {computer:{job:'lost',error:'离线'}}, {computer:{}},
        {studio:{id:4}}, {studio:{id:5,error:'失败'},workUnread:true},
        {localList:true,items:['a','b'],done:[true]}, {localList:true,items:['c'],done:[true]},
        {role:'user',localList:true,items:['a']}, {untrusted:true,workUnread:true,task:{}},
        {workUnread:true}, {workUnread:'false',task:{}}
      ].map(m => ({role:'assistant',...m}));
      const s = {id:'mixed',title:'清单',msgs}, original = JSON.stringify(s);
      const rows = ChatHistory.rows([s], row=>row.title, '清单', false, t=>t.id===4);
      const view = ChatHistory.select(rows, 'running');
      return JSON.stringify(s)===original && view.rows.length===1 && [view.rows[0].activity,view.counts];
    }""") == [{'running': [0, 4], 'pending': [6], 'unread': [1, 5]},
              {'all': 1, 'running': 1, 'pending': 1, 'unread': 1}]
    page.evaluate("""() => {
      function list(id, archived, done){
        return {id,manual:true,title:'计划 '+id,archived,msgs:[
          {role:'user',localList:true,content:'出行便签'},
          {role:'assistant',localList:true,content:'准备证件',items:['买票','准备证件'],done},
          {role:'user',content:'稍后的问题'}
        ]};
      }
      Native.writeFile('chat.json',JSON.stringify({v:1,curId:'home',sessions:[
        {id:'home',title:'当前会话',msgs:[]}, list('todo',false,[true]),
        list('past',true,[]),list('done',false,[true,true])
      ]}));
    }""")
    page.reload(wait_until='networkidle')
    tap = page.tap
    tap('[data-tab=chat]')
    page.fill(field, '原会话草稿')
    tap('.ch-menu')
    tap('.ch-side [data-activity=pending]')
    assert drawer_ids(page) == ['todo']
    tap('[data-chside=search]')
    page.fill('#chSideQ', '计划')
    assert drawer_ids(page) == ['todo', 'past']
    page.fill('#chSideQ', '准备证件')
    assert page.locator('.ch-snippet mark').count() == 2
    tap('[data-chside=search]')
    tap('[data-chside=open][data-chsv=todo]')
    assert page.is_visible('.ws-result.ch-hit[data-mi="1"]')
    assert not page.input_value(field)
    tap('[data-ws-item="1"]')
    assert not page.is_visible('#chMatches')
    assert page.evaluate("""JSON.parse(Native.readFile('chat.json')).sessions
        .find(s=>s.id==='todo').msgs[1].done.every(Boolean)""")
    tap('.ch-menu')
    tap('[data-chact=sessions]')
    tap('.ch-sub [data-chpv=archived]')
    tap('.ch-sub [data-activity=pending]')
    assert page.locator('.ch-sub [data-chpick=open]').count() == 1
    tap('[data-chpick=open][data-chpv=past]')
    assert page.is_visible('#chArchived') and page.is_visible('.ws-result.ch-hit')
    tap('.ch-menu')
    tap('[data-chside=search]')
    tap('.ch-side [data-activity=pending]')
    assert drawer_ids(page) == ['past']
    tap('.ch-side [data-activity=all]')
    tap('[data-chside=open][data-chsv=home]')
    assert page.input_value(field) == '原会话草稿'
    assert not errors, errors
    page.close()
    print('Activity projection, checklists, archive filters and per-session drafts OK')


def check_results(browser):
    page = offline['new_scene'](browser, True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.evaluate("""() => {
      Native.workState=()=>JSON.stringify({ready:true,bundled:true,remote:'test pc',pairing:'test'});
      Native.workOp=(id,name)=>{
        if(name==='pc_status') window.replyPC=()=>__workResult(id,{value:{done:true,state:'已完成',text:'结果 42'}});
        else __workResult(id,{value:name==='pc_send'?{job:'one'}:[]});
      };
      Native.studio=id=>{window.replyImage=()=>__studioDone(id,{name:'sample.png'});};
      window.unread=()=>JSON.parse(Native.readFile('chat.json')).sessions.flatMap(s=>
        s.msgs.flatMap((m,i)=>m.workUnread===true?[i]:[]));
    }""")
    tap = page.tap
    tap('[data-tab=chat]')
    thread = page.evaluate('Chat.threadId()')
    page.fill(field, '/电脑 计算样本')
    tap('.ch-action')
    page.locator('.ld-ok').click()
    page.wait_for_selector('.wk-computer')
    tap('[data-studio=nano-banana-3]')
    page.fill(field, '海边日落')
    tap('.ch-action')
    page.wait_for_selector('.gen-paint')
    tap('.ch-new')
    page.fill(field, '另一个会话')
    tap('.ch-menu')
    tap('.ch-side [data-activity=running]')
    assert drawer_ids(page) == [thread]
    assert page.inner_text('.ch-side [data-activity=running] b') == '1'
    tap('[data-chside=search]')
    page.fill('#chSideQ', '计算')
    page.evaluate('replyPC()')
    page.wait_for_function('unread().length===1')
    assert drawer_ids(page) == [thread]
    page.evaluate('replyImage()')
    page.wait_for_function('unread().length===2')
    assert drawer_ids(page) == []
    assert page.evaluate("document.activeElement.id==='chSideQ' && document.activeElement.value==='计算'")
    tap('[data-chside=search]')
    tap('.ch-side [data-activity=unread]')
    assert drawer_ids(page) == [thread]
    assert page.inner_text('.ch-side [data-activity=unread] b') == '1'
    assert not page.locator('#tabs [data-tab=chat].hasupd, #chResults, [data-result]').count()
    tap('.ch-sopen')
    assert page.is_visible('.ld-art.ch-hit[data-mi="3"]')
    assert page.evaluate('unread()') == [1]
    tap('[data-hit=prev]')
    assert page.inner_text('.ch-hit .wk-computer pre') == '结果 42'
    assert page.evaluate('unread()') == []
    assert not page.locator('#tabs [data-tab=chat].hasupd').count()
    page.evaluate('Core.emit("usage")')
    assert page.get_attribute('.ch-hit', 'data-mi') == '1'
    tap('[data-hit=next]')
    assert page.is_visible('.ld-art.ch-hit')
    page.evaluate('window.__onBack()')
    assert not page.is_visible('#chMatches')
    # A result arriving outside AI work should remain accessible across a restart.
    tap('[data-studio=nano-banana-3]')
    page.fill(field, '湖边日出')
    tap('.ch-action')
    page.wait_for_selector('.gen-paint')
    tap('[data-tab=mine]')
    page.evaluate('replyImage()')
    page.wait_for_function('unread().length===1')
    assert not page.locator('#tabs [data-tab=chat].hasupd, #chResults').count()
    page.reload(wait_until='networkidle')
    tap('[data-tab=chat]')
    assert not page.locator('#tabs [data-tab=chat].hasupd, #chResults').count()
    tap('.ch-menu')
    tap('.ch-side [data-activity=unread]')
    tap('.ch-sopen')
    assert page.is_visible('.ld-art.ch-hit[data-mi="5"]')
    assert not page.locator('#tabs [data-tab=chat].hasupd').count()
    assert not errors, errors
    page.close()
    print('Concurrent computer and image results, live filters, focus and per-result read state OK')


if __name__ == '__main__':
    with offline['sync_playwright']() as p:
        browser = p.chromium.launch(headless=True)
        try:
            check_lists(browser)
            check_results(browser)
        finally:
            browser.close()
