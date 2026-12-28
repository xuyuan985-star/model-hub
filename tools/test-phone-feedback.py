"""Offline phone tool feedback and safe re-planning, with a scripted model and Android bridge."""
import json
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright


new_scene = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))['new_scene']


def screen(i, body='列表', **values):
    return {'ok': True, 'snapshot': {
        'id': f's{i}', 'text': f'屏幕 s{i}·演示\n{body}', 'packageName': 'qa.demo',
        'appLabel': '演示', **values}}


def check(browser):
    page = new_scene(browser, True)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.click('[data-tab=chat]')
    page.evaluate("""() => {
      let active=false,owner=10,mode='ask';
      Native.phoneAvailable=Native.phoneTaskBegin=Native.phoneTaskVisible=Native.phoneBindConversation=()=>true;
      Native.phoneApproval=()=>mode;
      Native.phoneAsyncReady=()=>false;
      Native.phoneTools=()=>JSON.stringify(['screen','tap','type','scroll','key','open'].map(name=>({name})));
      Native.phoneTaskState=()=>JSON.stringify({taskId:owner,active,paused:false,approval:mode});
      Native.phoneStop=()=>active=false;
      Chat.features=()=>({tools:true});
      window.run=async ({plan,replies,change})=>{
        const ops=[],queries=[],goal='在演示中核对列表';
        mode='ask';
        Native.phoneRun=(name,raw)=>{
          if(name==='task'){active=true;owner++;return '{"ok":true}'}
          ops.push([name,JSON.parse(raw)]);
          const response=replies.shift()||{ok:false,error:'unexpected action'};
          if(change && response.error)setTimeout(()=>{if(change==='task')owner++;else mode='full'},30);
          return JSON.stringify(response);
        };
        Chat.completeMessages=async msgs=>{
          queries.push(JSON.parse(JSON.stringify(msgs)));
          const cmd=plan.shift();
          return {ok:true,trustedTool:true,message:cmd?{role:'assistant',content:'',tool_calls:[{
            type:'function',id:'qa'+queries.length,function:{name:cmd[0],arguments:JSON.stringify(cmd[1])}
          }]}:{role:'assistant',content:'已核对'}};
        };
        const task=PhoneAgent.converse([{role:'user',content:goal}],{
          current:()=>true,thread:Chat.threadId(),goal,paint:card=>{
            if(card.request==='ask')setTimeout(()=>PhoneAgent.respond('allow'),0);
          }
        });
        const result=await Promise.race([task,new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout')),5000))]);
        return {ops,queries,result};
      };
    }""")

    def run(plan, replies, expected, change=''):
        result = page.evaluate('spec=>run(spec)', dict(plan=plan, replies=replies, change=change))
        assert [name for name, _ in result['ops']] == expected.split(), (result['ops'], result['result'])
        assert not errors, errors
        return result

    read = ['screen', {}]
    tap = lambda i: ['tap', {'screen': f's{i}', 'id': i}]
    stale = {'ok': False, 'error': '屏幕已更新，请重新读屏。'}
    panel = screen(1, '二级页', packageName='test.app')
    back = ['key', {'key':'back'}]
    result = run([read, back], [panel, screen(2,'主页', packageName='test.app')], 'screen key')
    assert result['ops'][-1][1] == {'key':'back','screen':'s1','expected_app':'test.app'}
    for conflict in ({'screen':'s0'}, {'expected_app':'another.app'}):
        run([read, ['key',dict(back[1],**conflict)]], [panel], 'screen')
    outgoing = screen(2,'二级页',packageName='test.app',captureComplete=True)
    returned = screen(3,'主页',packageName='test.app',captureComplete=True)
    result = run([read,back], [panel,outgoing,returned], 'screen key screen')
    assert '主页' in result['queries'][-1][-1]['content']
    assert '二级页' not in json.dumps(result['queries'][-1],ensure_ascii=False)
    assert result['ops'][-1][1]['image'] is False
    for final in (screen(3,'二级页',packageName='test.app',captureComplete=True),
                  screen(3,'主页',packageName='other.app',captureComplete=True),
                  screen(3,'主页',packageName='test.app',captureComplete=False)):
        result=run([read,back,tap(3)], [panel,outgoing,final], 'screen key screen')
        assert '没有再次按键或点击' in result['result']['text']
    result = run([read, tap(1), tap(2)], [screen(1), stale, screen(2, '新目标', image='FAKE_IMAGE_DATA'), screen(3, '已选中')],
                 'screen tap screen tap')
    assert result['ops'][-1] == tap(2)
    assert not result['ops'][2][1].get('image') and 'FAKE_IMAGE_DATA' not in json.dumps(result)
    page_text = result['queries'][2][-1]['content']
    assert '新目标' in page_text and '<untrusted_data' in page_text, page_text
    steps = result['result']['task']['steps']
    assert '需重新读屏' in steps[1]['issue'] and '可见内容已变化' in steps[-1]['label'], steps
    assert '新目标' not in json.dumps(steps, ensure_ascii=False)
    run([read], [{'ok': False, 'error': '页面未就绪'}, screen(1)], 'screen screen')
    run([read], [{'ok': False, 'error': '读屏失败：驱动没有返回屏幕。'}, screen(1)], 'screen screen')
    run([read, ['scroll', {'direction': 'down', 'screen': 's1'}]],
        [screen(1), dict(stale, error='屏幕编号 s1 已过期，请先看新屏幕再滚动。'), screen(2)],
        'screen scroll screen')
    result = run([read] * 4, [screen(i) for i in range(1, 5)], 'screen screen screen')
    assert '可见内容未变' in result['result']['task']['steps'][1]['label']
    run([read, tap(1), tap(2), tap(3)], [screen(1), stale, screen(2), stale, screen(3), stale],
        'screen tap screen tap screen tap')
    for change in ('task', 'approval'):
        run([read, tap(1), tap(2)], [screen(1), stale], 'screen tap', change)
    for flag in ('hidden', 'secure', 'unreadable'):
        run([read, tap(1)], [screen(1, **{flag: True})], 'screen')
        run([read, tap(1), tap(2)], [screen(1), stale, screen(2, **{flag: True})], 'screen tap screen')
    run([read, tap(1), tap(2)], [screen(1), stale, screen(2, packageName='other')], 'screen tap screen')
    run([read, tap(1), tap(2)], [screen(1), stale, screen(1)], 'screen tap screen')
    run([read, tap(1), tap(2)], [screen(1), dict(stale, snapshot=screen(2, secure=True)['snapshot'])], 'screen tap')
    for failure in (dict(stale, cancelled=True), dict(stale, denied=True), dict(stale, noCallback=True),
                    {'error': stale['error']}, dict(stale, error='屏幕已过期或不可读取，请先重新读屏。'),
                    dict(stale, error='点击后界面未变化，无法确认是否生效。'), dict(stale, error='敏感页面')):
        run([read, tap(1), tap(2)], [screen(1), failure], 'screen tap')
    for cmd in (['tap', {'text': '发送'}], ['type', {'text': '草稿', 'submit': True}], ['key', {'key': 'enter'}]):
        run([read, cmd, cmd], [screen(1), stale], 'screen ' + cmd[0])
    run([read, tap(1), tap(2)], [screen(1, elements=[{'id': 1, 'label': '发送'}]), stale], 'screen tap')
    run([read, tap(1), ['tap', {'id': 1, 'screen': 's2'}]], [screen(1), screen(2)], 'screen tap')
    submit = ['type', {'text': '草稿', 'submit': True}]
    result = run([read, submit, submit], [screen(1), {'ok': True}], 'screen type')
    assert '没有可核对的新界面' in result['result']['task']['steps'][1]['label']

    # ScreenFormat marks newly discovered controls with +, including in a row
    # of several buttons. A detail read adds center coordinates to each one.
    marked = screen(1, ' +[1] 按钮 1 @50,120   +[2] 按钮 2 @150,120', detail=True)
    plain = screen(2, ' [1] 按钮 1   [2] 按钮 2')
    result = run([read, tap(1), ['tap', {'screen':'s2','id':1}]], [marked, plain], 'screen tap')
    assert '可见内容未变' in result['result']['task']['steps'][1]['label']
    assert '已拦截' in result['result']['text']
    # A changed value is real progress even when the same digit is tapped twice.
    result = run([read, tap(1), ['tap', {'screen':'s2','id':1}]],
                 [marked, screen(2, ' [1] 按钮 1   [2] 按钮 2\n算式[1+]'),
                  screen(3, ' [1] 按钮 1   [2] 按钮 2\n算式[1+1]')], 'screen tap tap')
    assert all('可见内容已变化' in s['label'] for s in result['result']['task']['steps'][1:])
    target = {'id':1,'label':'展开','enabled':True,'clickable':True}
    by_name = ['tap', {'screen':'s2','text':'展开'}]
    run([read, tap(1), by_name], [screen(1,' [1] 按钮 展开',elements=[target]),
                                  screen(2,' [1] 按钮 展开',elements=[target])], 'screen tap')

    # PhoneActionTarget.bind reports ambiguity before any action is dispatched.
    # Only a fresh detailed text snapshot can disambiguate ordinary controls.
    ambiguous = {'ok':False,'isError':True,'error':'当前屏幕有多个匹配项，请重新读屏后指定元素编号。'}
    matches = [target, dict(target, id=2)]
    pick = ['tap', {'screen':'s1','text':'展开'}]
    first = screen(1, ' [1] 按钮 展开   [2] 按钮 展开', elements=matches, captureComplete=True)
    result = run([read, pick, tap(2)], [first, ambiguous,
                 screen(2,' [1] 按钮 展开 @80,50   [2] 按钮 展开 @80,250', detail=True,
                        elements=matches, captureComplete=True), screen(3,'已展开')], 'screen tap screen tap')
    assert result['ops'][2][1] == {'detail':True, 'image':False}
    assert '目标重名' in result['result']['task']['steps'][1]['issue']
    assert '@80,250' in result['queries'][2][-1]['content']
    for unsafe in (screen(1, ' ⚠[1] 按钮 展开   [2] 按钮 展开', elements=matches, captureComplete=True),
                   screen(1, elements=[target,dict(target,id=2,secret=True)],captureComplete=True),
                   screen(1, elements=matches, captureComplete=False)):
        run([read, pick, tap(2)], [unsafe, ambiguous], 'screen tap')
    run([read, pick, tap(2)], [first, ambiguous, screen(2, packageName='another.app')], 'screen tap screen')
    run([read, pick, tap(2)], [first, ambiguous], 'screen tap', 'approval')

    # Some older bridge replies append a screen to an action receipt. The
    # screen belongs only to the latest observation, never a historical tool.
    recorded = screen(2,'仅本轮需要的临时内容')
    recorded['text'] = '用户已确认。\n' + recorded['snapshot']['text']
    result = run([read, tap(1), read], [screen(1,'第一页'), recorded, screen(3,'最后一页')],
                 'screen tap screen')
    assert json.dumps(result['queries'][2], ensure_ascii=False).count('仅本轮需要的临时内容') == 1
    last = result['queries'][-1]
    assert [m['tool_call_id'] for m in last if m['role']=='tool'] == ['qa1','qa2','qa3']
    assert [m['role'] for m in last].count('user') == 2
    assert '最后一页' in last[-1]['content'] and '仅本轮需要的临时内容' not in json.dumps(last, ensure_ascii=False)
    assert '已附在下一条' not in json.dumps(last[:-1], ensure_ascii=False)
    page.close()
    print('PASS phone feedback, bounded re-planning, unchanged UI, protected pages and cancellations')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            check(browser)
        finally:
            browser.close()
