"""AI 工作会话管理。使用本地模拟桥，运行 python tools/test-chat-history.py。"""
from pathlib import Path
import runpy

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def check(browser, trial):
    page = offline['new_scene'](browser, trial)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_viewport_size({'width': 320 if trial else 390, 'height': 720})
    page.evaluate("""() => {
        const rows = Array.from({length:26}, (_,i) => ({
          role:i%2 ? 'assistant' : 'user',
          content:i===3 ? '日程安排 ＡＢＣ 周会' : i===19 ? 'abc 周会 <i>讨论</i>' : '普通消息 '+i
        }));
        rows.push({role:'user',untrusted:true,content:'不会被检索'});
        Native.writeFile('chat.json', JSON.stringify({v:1,curId:'b',sessions:[
          {id:'b',at:200,manual:true,title:'当前会话',msgs:[]},
          {id:'a',at:100,manual:true,title:'旧项目',msgs:rows}
        ]}));
    }""")
    page.reload(wait_until='networkidle')
    click = page.tap
    field = '.ch-input textarea'
    click('[data-tab=chat]')
    page.fill(field, '留在当前会话')
    click('.ch-menu')
    click('[data-chside=search]')
    page.fill('#chSideQ', '不会被检索')
    assert not page.locator('.ch-srow').count()
    page.fill('#chSideQ', '周会　AbC abc')
    assert page.locator('.ch-srow').count() == 1
    assert page.locator('.ch-snippet mark').count() == 2
    assert not page.locator('.ch-snippet i').count()
    click('.ch-sopen')
    assert page.input_value(field) == ''
    assert page.get_attribute('.ch-hit', 'data-mi') == '19'
    click('[data-hit=prev]')
    assert page.get_attribute('.ch-hit', 'data-mi') == '3'
    assert page.evaluate("""() => {
      const rect = q => document.querySelector(q).getBoundingClientRect();
      return rect('.ch-hit').top >= rect('.ch-body').top && rect('.ch-hit').bottom <= rect('.ch-body').bottom;
    }""")
    page.evaluate('Core.emit("usage")')
    assert page.get_attribute('.ch-hit', 'data-mi') == '3'
    click('[data-hit=next]')
    page.evaluate('window.__onBack()')
    assert not page.is_visible('#chMatches')
    page.fill(field, '旧项目草稿')
    click('.ch-menu')
    click('[data-chside=search]')
    click('[data-chside=menu][data-chsv=a]')
    click('[data-chpick=pinned]')
    assert page.locator('.ch-sopen').first.get_attribute('data-chsv') == 'a'
    click('[data-chside=open][data-chsv=b]')
    assert page.input_value(field) == '留在当前会话'
    page.reload(wait_until='networkidle')
    click('[data-tab=chat]')
    assert page.input_value(field) == '留在当前会话'
    click('.ch-menu')
    assert page.locator('.ch-sopen').first.get_attribute('data-chsv') == 'a'
    click('[data-chside=menu][data-chsv=a]')
    click('[data-chpick=archived]')
    assert not page.locator('[data-chside=open][data-chsv=a]').count()
    click('[data-chside=search]')
    page.fill('#chSideQ', '旧项目')
    assert '已归档' in page.inner_text('.ch-sopen')
    click('.ch-sopen')
    assert page.is_visible('#chArchived') and page.input_value(field) == '旧项目草稿'
    click('.ch-menu')
    click('[data-chside=search]')
    click('[data-chact=sessions]')
    click('[data-chpv=archived]')
    click('[data-chpick=archived][data-chpv=a]')
    assert not page.is_visible('#chArchived')
    click('[data-chpv=recent]')
    assert page.is_visible('[data-chpick=open][data-chpv=a]')
    assert page.evaluate("document.querySelector('.ch-sub').scrollWidth <= innerWidth")
    click('[data-chpick=sessionMenu][data-chpv=a]')
    page.evaluate("""() => {
        window.forgot=[]; Native.phoneForgetApproval=id=>forgot.push(id);
        window.write=Native.writeFile; Native.writeFile=(k,v)=>k!=='chat.json' && write(k,v);
    }""")
    click('[data-chpick=del]')
    click('#chConfirmOk')
    assert page.evaluate("Chat.threadId()==='a' && !forgot.length")
    assert page.input_value(field) == '旧项目草稿'
    page.evaluate('Native.writeFile=write')
    click('.ch-menu')
    click('[data-chside=menu][data-chsv=a]')
    click('[data-chpick=del]')
    click('#chConfirmOk')
    assert page.evaluate("Chat.threadId()==='b' && forgot.join()==='a'")
    assert page.input_value(field) == '留在当前会话'
    assert page.evaluate("JSON.parse(Native.readFile('chat-drafts.json')).every(d=>d.id==='b')")
    page.fill(field, 'https://desktop.test/?token=offline-demo')
    click('.ch-new')
    assert page.input_value(field) == ''
    assert page.evaluate("!Native.readFile('chat-drafts.json').includes('offline-demo')")
    page.fill(field, '仅此会话')
    page.evaluate("Chat._internal.clearAllSessions()")
    click('#chConfirmOk')
    assert page.input_value(field) == ''
    assert page.evaluate("Native.readFile('chat-drafts.json')==='[]' && Chat._internal.sessions().length===1")
    assert not errors, errors
    page.close()
    print('Search, jump, pin, archive, recovery, drafts and deletion OK. Trial:', trial)


def check_composer(browser):
    page = offline['new_scene'](browser, True)
    page.tap('[data-tab=chat]')
    field = '.ch-input textarea'
    page.evaluate("""() => {
      window.sent=[];
      Core.net=async (url, opt)=>{
        if (!opt.body || !opt.body.messages) return {status:0};
        sent.push(opt.body.messages);
        return {status:200,body:JSON.stringify({choices:[{message:{content:'已收到'}}]})};
      };
      Llm.installed=()=>[{id:'demo',name:'本机测试'}];
    }""")
    cloud = page.evaluate('Chat.threadId()')
    page.fill(field, '只发这一句')
    page.evaluate("Chat.useLocal('demo')")
    local = page.evaluate('Chat.threadId()')
    assert local != cloud and not page.input_value(field)
    page.fill(field, '本机草稿')
    page.tap('.ch-menu')
    page.tap(f'[data-chside=open][data-chsv="{cloud}"]')
    assert page.input_value(field) == '只发这一句'
    page.tap('.ch-menu')
    page.tap(f'[data-chside=menu][data-chsv="{cloud}"]')
    page.tap('[data-chpick=archived]')
    page.tap('[data-chside=close]')
    assert page.is_visible('#chArchived')
    page.tap('.ch-action')
    page.wait_for_function("sent.length && !Chat._internal.isBusy()")
    assert not page.is_visible('#chArchived')
    assert page.evaluate("""sent.length===1 && sent[0].at(-1).content==='只发这一句' &&
      !JSON.stringify(sent).includes('本机草稿') &&
      !JSON.parse(Native.readFile('chat.json')).sessions.find(s=>s.id===Chat.threadId()).archived""")
    page.reload(wait_until='networkidle')
    page.tap('[data-tab=chat]')
    assert not page.input_value(field)
    page.tap('.ch-menu')
    page.tap(f'[data-chside=open][data-chsv="{local}"]')
    assert page.input_value(field) == '本机草稿'
    assert page.evaluate("""() => {
      const drafts=ChatHistory.drafts([], msg=>{throw Error(msg)});
      for(let i=0;i<32;i++) drafts.put('test'+i, '内容'+i, true);
      drafts.put('test0', '更新后的文字', true);
      drafts.put('pair', 'https://desktop.test/pair#v1.offline', true);
      drafts.put('image', 'data:image/png;base64,offline', true);
      drafts.put('insert', '外部插入', false);
      drafts.flush();
      const saved=JSON.parse(Native.readFile('chat-drafts.json'));
      return saved.length===30 && saved[0].id==='test3' && saved.at(-1).text==='更新后的文字';
    }""")
    page.close()
    print('Local and cloud drafts, archive on send, latest 30 typed drafts OK')


if __name__ == '__main__':
    with offline['sync_playwright']() as p:
        browser = p.chromium.launch(headless=True)
        try:
            for trial in (False, True):
                check(browser, trial)
            check_composer(browser)
        finally:
            browser.close()
