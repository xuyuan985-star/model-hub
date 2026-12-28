"""Replay settings tasks through the production JS with a simulated DSH model and phone."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'


def check(browser):
    page = browser.new_page()
    page.route('**/*', lambda route: route.abort())
    page.set_content('<body><div id="toast"></div></body>')
    page.evaluate("""() => {
      let active=false, owner=10;
      window.Core={settings:{},esc:String,store:{get(){},set(){}},emit(){},on(){}};
      window.LingdaIcon=()=>'';
      window.Native={
        phoneAvailable:()=>true, phoneApproval:()=> 'full', phoneTaskBegin:()=>true,
        phoneTaskVisible:()=>true, phoneBindConversation:()=>true,
        phoneTaskState:()=>JSON.stringify({active,taskId:owner,paused:false,approval:'full'}),
        phoneTools:()=>JSON.stringify(['apps','open','tap','type','screen','intent','handoff'].map(name=>({name}))),
        phoneRun:()=>'', phoneSetPolicies:()=>{throw Error('unexpected policy change')}
      };
      window.Chat={isOpen:()=>true, threadId:()=> 'demo', features:()=>({tools:true})};
      window.run = async ({goal,plan,replies,lang}) => {
        Core.settings.language=lang;
        const calls=[], models=[], stops=[], asks=[];
        let prompt='';
        Native.phoneStop=why=>{stops.push(why);active=false;};
        Native.phoneRun=(name,raw)=>{
          if(name==='task'){active=true;owner++;return '{"ok":true}'}
          calls.push(name);
          return JSON.stringify(replies.shift()||{ok:false,error:'unexpected call'});
        };
        const route={dsh:true,recheck:async()=>true,current:()=>true,model:'demo',stop(){},
          completeMessages:async(msg,opt)=>{
            prompt=msg[0].content;
            models.push(opt.tools.length);
            const cmd=plan.shift();
            if(cmd==='fail')return {ok:false,error:'network unavailable'};
            if(cmd && cmd.reject)throw Error(cmd.reject);
            if(cmd && cmd.raw)return cmd.raw;
            return {ok:true,trustedTool:true,message:cmd?{role:'assistant',content:'',tool_calls:[
              {type:'function',id:'test'+models.length,function:{name:cmd[0],arguments:JSON.stringify(cmd[1])}}
            ]}:{role:'assistant',content:'已修改并确认！'}};
          }};
        const task=PhoneAgent.converse([{role:'user',content:goal}],{
          route,current:()=>true,thread:Chat.threadId(),goal,paint:card=>{
            if(card.request==='ask'){
              asks.push([card.lookup,card.proposal]);
              setTimeout(()=>PhoneAgent.respond('allow'),0);
            }
          }
        });
        const result=await Promise.race([task,new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout')),5000))]);
        return {calls, models, stops, asks, prompt, text:result.text||result.error,status:result.task?.status};
      };
    }""")
    for script in ('phone-scenes.js', 'phone-agent.js'):
        page.add_script_tag(path=WEB / 'js' / script)

    def execute(goal, plan, replies, lang='zh'):
        return page.evaluate('spec=>run(spec)', dict(goal=goal, plan=plan, replies=replies, lang=lang))

    def opened(name, language=None):
        data = dict(verifiedPackage=True, requestedPage=name, launchedPage=name, fallback=False)
        if language:
            data.update(systemLanguage=language, systemLocales=language)
        return dict(ok=True, text='仅打开页面，未更改设置。', dataJson=json.dumps(data),
                    snapshot=dict(id='s1', text='屏幕 s1·设置\nEnglish 中文', captureComplete=True,
                                  packageName='com.iqoo.secure' if name == 'usage_time' else 'com.android.settings'))

    usage = ['intent', dict(kind='settings', page='usage_time')]
    language = ['intent', dict(kind='settings', page='language')]
    tap = ['tap', dict(screen='s1', id=1)]
    found = dict(ok=True, dataJson='[{}]')
    for goal, query in [('锁住某个APP几分钟', '某个APP'), ('限制抖音每天使用两分钟', '抖音'),
                        ('锁定计算器2分钟', '计算器'), ('禁用计算器两分钟', '计算器'), ('暂停计算器两分钟', '计算器'),
                        ('Lock only com.android.bbkcalculator for 2 minutes', 'com.android.bbkcalculator'),
                        ('Block Calculator for two minutes', 'Calculator')]:
        app = ['apps', dict(query=query)]
        x = execute(goal, [app, usage, tap], [found, opened('usage_time')])
        assert x['calls'] == ['apps', 'intent'] and x['models'] == [7, 7], x
        assert x['asks'][0][0] is False and 'page=usage_time' in x['prompt']
        assert x['stops'] == ['user'] and x['status'] != '已完成' and '未设置' in x['text']
    x = execute('Limit Calculator to 2 minutes', [usage, tap], [opened('usage_time')], 'en')
    assert x['asks'] == [[False, 'Open screen time settings']] and x['calls'] == ['intent']
    assert 'No app time limit was set' in x['text']

    initial = opened('language', 'zh-CN')
    english = opened('language', 'en-US')
    other = opened('language', 'ja-JP')
    for dest in ['en-US', 'en-GB', 'zh-CN']:
        result = dict(ok=True, dataJson=json.dumps(dict(systemLanguage=dest)))
        x = execute('Switch system language to English US', [language,tap], [initial,result])
        assert (x['stops']==['done']) == (dest=='en-US'), x
        if dest=='en-US':
            assert len(x['models'])==2 and 'zh-CN → en-US' in x['text']
    for goal in ['Switch system language to English US via system language settings. Keep Chinese.',
                 '把系统语言从中文改成英语，保留中文。']:
        x = execute(goal, [language, tap, language], [initial, dict(ok=True), english])
        assert x['stops'] == ['done'] and 'zh-CN → en-US' in x['text'], x
        x = execute(goal, [language, tap, language], [other, dict(ok=True), initial])
        assert x['stops'] == ['user'] and '未核实' in x['text'], x
    for goal in ['Switch system language to English or Chinese', '改系统语言，保留中文',
                 '把系统语言改成英语，再调整为中文']:
        x = execute(goal, [language,tap,language], [other,dict(ok=True),initial])
        assert x['stops'] == ['user'] and '未核实' in x['text'], x
    for goal in ['临时把系统语言改成英语，再恢复中文', 'Test switching system language to English',
                 'Try changing the phone language to Chinese']:
        x = execute(goal, [language], [initial])
        assert x['asks'] == [[False, '打开系统语言设置']] and 'page=language' in x['prompt'], x
        assert 'zh-CN' in x['text'] and '未核实' in x['text'] and '已修改' not in x['text']
        assert x['status'] != '已完成' and x['stops'] == ['user']
    goal = 'Temporarily change the system language to English, then restore it'
    x = execute(goal, [language, tap, language], [initial, dict(ok=True), english], 'en')
    assert x['asks'][0][1] == 'Open system language settings' and x['status'] != '已完成'
    x = execute(goal, [language, tap, language, tap, language],
                [initial, dict(ok=True), english, dict(ok=True), initial])
    assert x['stops'] == ['done'] and 'zh-CN → en-US → zh-CN' in x['text'], x
    denied = dict(ok=False,error='「设置」限制此操作（系统设置 / 权限 / 安装器页面）。')
    x = execute(goal, [language, tap, tap], [initial, denied])
    assert x['calls'] == ['intent','tap'] and '系统设置操作受限' in x['text']
    x = execute(goal, [language, 'fail'], [initial])
    assert x['stops'] == ['user'] and '中断' in x['text']
    x = execute('是否安装了抖音', [['apps', dict(query='抖音')]], [found])
    assert x['asks'][0][0] and x['calls'] == ['apps'] and not x['stops']

    # Raw model markup can appear instead of a tool or alongside an otherwise valid one.
    dsml = '<｜｜DSML｜｜calls><｜｜DSML｜｜invoke name="apps">'
    call = {'type':'function', 'id':'extra', 'function':{'name':'tap', 'arguments':'{"id":1}'}}
    for invalid in [
        dict(raw=dict(ok=True, message=dict(content=dsml))),
        dict(raw=dict(ok=True, trustedTool=True, message=dict(content=dsml, tool_calls=[call]))),
        dict(raw=dict(ok=True, trustedTool=True, message=dict(content='', reasoning_content=dsml, tool_calls=[call]))),
        dict(raw=dict(ok=False, error='<||DSML||calls>')),
        dict(reject=dsml)
    ]:
        x = execute('查看当前页面', [invalid], [])
        assert x['calls'] == [] and not x['asks'] and '未解析' in x['text'] and 'DSML' not in x['text']
        x = execute('查看当前页面', [['screen',{}], invalid], [dict(ok=True)])
        assert x['calls'] == ['screen'] and x['status'] == '已停止' and x['stops'] == ['user']
        assert '未解析' in x['text'] and 'DSML' not in x['text']
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            check(browser)
        finally:
            browser.close()
    print('PASS phone settings goals, time limits, language receipts and malformed model replies')
