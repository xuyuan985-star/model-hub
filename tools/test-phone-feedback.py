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
    page.close()
    print('PASS phone feedback, bounded re-planning, unchanged UI, protected pages and cancellations')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            check(browser)
        finally:
            browser.close()
