"""会话入口和本机文本工具的离线端到端回归。"""
from pathlib import Path
import runpy

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))
field = '.ch-input textarea'


def scene(browser, trial):
    page = offline['new_scene'](browser, trial)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_viewport_size({'width': 320, 'height': 690})
    page.evaluate("""() => {
        window.jobs=[];window.posts=[];window.local=[];
        Native.studio=(id,raw)=>jobs.push(raw);
        Native.workState=()=>JSON.stringify({ready:true,bundled:true,plugins:true});
        Native.workOp=(id,key,raw)=>{
          if(key==='linux_text')return local.push(id);
          const entry={name:'demo',enabled:true};
          if(key==='pluginConfigList')return __workResult(id,{value:[]});
          if(key==='plugin_invoke'){
            const a=JSON.parse(raw),text='处理完成 '+a.text;
            window.invocations=(window.invocations||0)+1;
            return __workResult(id,{value:invocations===1?{text}:
              {key:a.key,text,effects:[{type:'insert',text}],staticEffects:[],usedStatic:false}});
          }
          __workResult(id,{value:key==='pluginActions'?
            [{pkg:'demo',label:'整理文字',key:'demo:clean',rev:'1'}]:[entry]});
        };
        Core.net=async (url,options)=>{
            if(options?.method==='POST')posts.push(url);
            return {status:500};
        };
        window.saved=id=>JSON.parse(Native.readFile('chat-drafts.json')||'[]').find(d=>d.id===id)?.text;
    }""")
    page.tap('[data-tab=chat]')
    return page, errors


def switch(page, thread):
    page.tap('.ch-menu')
    page.tap(f'[data-chside=open][data-chsv="{thread}"]')


def check_entries(browser):
    page, errors = scene(browser, True)
    tap = page.tap
    a = page.evaluate('Chat.threadId()')
    tap('[data-studio=pick]')
    tap('[data-studio="ratio-16:9"]')
    tap('[data-studio="seedream-5.5"]')
    page.fill(field, '雪山日出')
    tap('[data-tab=rank]')
    page.locator('.ar-row').first.tap()
    tap('#sheet [data-ask-model]')
    assert page.is_visible('[data-offer=new]') and not page.is_visible('[data-offer=merge]')
    assert page.input_value(field) == '雪山日出'
    assert page.evaluate('Trial.active()')
    tap('.ch-sub [data-chact=close]')
    assert page.evaluate('Chat.threadId()') == a
    tap('.ch-top [data-chact=workspace]')
    tap('.wk-handset [data-chact=phone]')
    assert not page.input_value('#paGoal')
    page.fill('#paGoal', '查找计算器')
    tap('[data-pa="act:start"]')
    assert page.inner_text('.ch-offer-preview') == '查找计算器'
    page.evaluate('__onBack()')
    assert page.input_value('#paGoal') == '查找计算器'
    tap('[data-pa="act:start"]')
    tap('[data-offer=new]')
    assert not page.evaluate('Trial.active()') and page.input_value(field) == '查找计算器'
    assert page.evaluate('id=>saved(id)', a) == '雪山日出'
    switch(page, a)
    assert '16:9' in page.inner_text('[data-studio=pick]')
    assert page.input_value(field) == '雪山日出'
    tap('.ch-launch [data-worktab=plugins]')
    tap('.wk-shop [data-scope=work]')
    tap('[data-wfilter=installed]')
    def plugin_result():
        tap('.wk-shop [data-ws-run]')
        page.fill('#wsRunInput','示例')
        tap('[data-ws-run-go]')
        if page.evaluate('invocations') == 1:
            page.wait_for_selector('text=未收到有效的动作回执，未自动重试。')
            assert not page.is_visible('[data-ws-run-insert]')
            assert page.evaluate('invocations') == 1
            tap('[data-ws-run-go]')
        tap('[data-ws-run-insert]')
    plugin_result()
    assert page.evaluate('Trial.active()') and page.input_value(field) == '雪山日出'
    tap('[data-offer=new]')
    assert page.input_value(field)=='处理完成 示例' and not page.evaluate('Trial.active()')
    page.fill(field, '草稿原文')
    tap('.ch-top [data-chact=workspace]')
    tap('[data-work=workshop]')
    tap('.wk-shop [data-wfilter=installed]')
    plugin_result()
    tap('[data-offer=merge]')
    value = page.input_value(field)
    assert value=='草稿原文\n\n处理完成 示例'
    page.wait_for_function('value=>saved(Chat.threadId())===value', arg=value)
    assert page.evaluate('!posts.length&&!jobs.length&&!local.length')
    assert not errors, errors
    page.close()
    print('Rank, phone, both workshop entries, draft preservation and explicit merge OK')


def check_tools(browser, trial):
    page, errors = scene(browser, trial)
    tap = page.tap
    a = page.evaluate('Chat.threadId()')

    def linux():
        tap('.ch-top [data-chact=workspace]')
        tap('[data-work=tab-linux]')

    linux()
    page.select_option('#wkMode', 'unique')
    page.fill('#wkText', '香蕉\n苹果\n香蕉')
    tap('[data-work=run]')
    page.evaluate('__onBack()')
    tap('.ch-new')
    linux()
    assert not page.input_value('#wkText')
    page.fill('#wkText', '另一段文字')
    page.evaluate("__workResult(local[0],{value:'苹果 / 香蕉'})")
    assert not page.is_visible('[data-work=insert]') and page.input_value('#wkText') == '另一段文字'
    page.evaluate('__onBack()')
    switch(page, a)
    linux()
    assert page.input_value('#wkMode') == 'unique' and page.input_value('#wkText').endswith('香蕉')
    tap('[data-work=insert]')
    assert page.input_value(field) == '苹果 / 香蕉'
    assert '香蕉' not in page.evaluate("Native.readFile('chat.json')")
    if trial:
        page.fill(field, '')
        tap('.ws-example .ws-try')
        page.fill('#wsEditor textarea', '买票，拿行李，买票')
        tap('[data-ws=run]')
        tap('[data-ws-item="0"]')
        tap('[data-ws=plan]')
        assert '拿行李' in page.input_value(field) and '买票' not in page.input_value(field)
        tap('[data-ws-item="1"]')
        assert not page.is_visible('[data-ws=plan]')
    assert page.evaluate('!posts.length&&!jobs.length')
    assert not errors, errors
    page.close()
    print('Linux result isolation and checklist handoff OK', 'trial' if trial else 'regular')


if __name__ == '__main__':
    with offline['sync_playwright']() as p:
        browser = p.chromium.launch(headless=True)
        try:
            check_entries(browser)
            for trial in (False, True):
                check_tools(browser, trial)
        finally:
            browser.close()
