"""单次语音输入的权限、会话归属和取消。复用离线 WebView 模拟器。"""
from pathlib import Path
from runpy import run_path

from playwright.sync_api import sync_playwright

new_scene = run_path(str(Path(__file__).with_name('test-offline.py')))['new_scene']


def check(browser):
    page = new_scene(browser, True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.evaluate("""() => {
        window.ops = [];
        window.allowed = true;
        Native.hasPermission = () => allowed;
        Native.requestPermission = name => ops.push({action: name});
        Native.workState = () => JSON.stringify({voice:true,bundled:true});
        Native.workOp = (id, method, args) => {
            const action = JSON.parse(args).action;
            ops.push({id, action});
            if (action !== 'listen') __workResult(id, {value:true});
        };
        window.finish = (id, text) => __workResult(id, {value:text});
        window.sent = [];
        Core.net = async (url, opt) => {
            if (opt.body && opt.body.messages) sent.push(opt.body);
            return {status:0,error:'offline'};
        };
    }""")
    page.click('[data-tab=chat]')
    field = page.locator('.ch-input textarea')
    mic = page.locator('[data-chact=voice]')

    def listen():
        mic.click()
        op = page.evaluate('ops.at(-1)')
        assert op['action'] == 'listen', op
        return op['id']

    def finish(ticket, text='已过期'):
        page.evaluate('([id, text]) => finish(id, text)', [ticket, text])

    # 页面关闭后，模拟已经进入 WebView 消息队列的旧结果。
    ticket = listen()
    page.evaluate('Chat.close()')
    finish(ticket)
    assert field.input_value() == '', '关闭后仍写入已过期的识别结果'
    assert page.evaluate("ops.at(-1).action === 'stop'")
    page.click('[data-tab=chat]')

    # 录音权限返回前已换会话，不能替新会话启动录音。
    page.evaluate('allowed = false')
    mic.click()
    assert page.evaluate("ops.at(-1).action === 'record_audio'")
    page.click('[data-chact=new]')
    page.evaluate("allowed = true; __permResult('record_audio', true)")
    assert page.evaluate("ops.at(-1).action === 'record_audio'"), '迟到的授权启动了录音'

    # 权限弹窗也会触发 Android onPause。首次授权应仍能听写，拒绝后可重试。
    page.evaluate('allowed = false')
    mic.click()
    page.evaluate("__permResult('record_audio', false)")
    assert page.evaluate("ops.at(-1).action === 'record_audio'")
    mic.click()
    page.evaluate("""() => {
        Object.defineProperty(document, 'hidden', {configurable:true, value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        __permResult('record_audio', true);
    }""")
    assert page.evaluate("ops.at(-1).action === 'record_audio'")
    mic.click()
    page.evaluate("__voiceBackground(); allowed = true; __permResult('record_audio', true)")
    assert page.evaluate("ops.at(-1).action === 'listen'")
    ticket = page.evaluate("ops.at(-1).id")
    mic.click()
    assert page.evaluate("ops.at(-1).action === 'stop'")
    finish(ticket)
    assert field.input_value() == ''

    # 从 A 切至 B 再回到 A，仅比对当前会话无法拦住旧结果。
    thread = page.evaluate('Chat.threadId()')
    ticket = listen()
    page.click('[data-chact=new]')
    page.click('[data-chact=side]')
    page.click('[data-chside=open][data-chsv="' + thread + '"]')
    finish(ticket)
    assert field.input_value() == ''

    # 创作模式变更后，原来的语音不能变成生图提示词。
    ticket = listen()
    page.click('[data-studio=nano-banana-3]')
    assert page.evaluate("ops.at(-1).action === 'stop'")
    finish(ticket)
    assert field.input_value() == ''
    page.click('[data-studio=chat]')

    # 键入后即使撤回到原值，也不能恢复这次识别。
    field.fill('草稿')
    ticket = listen()
    field.fill('手动改写')
    assert page.evaluate("ops.at(-1).action === 'stop'")
    field.fill('草稿')
    finish(ticket)
    assert field.input_value() == '草稿'
    finish(listen(), '补充')
    assert field.input_value() == '草稿 补充'
    page.wait_for_function("""() => JSON.parse(localStorage.getItem('chat-drafts.json')||'[]')
        .some(d => d.id===Chat.threadId() && d.text==='草稿 补充')""")

    # 暂停、再开始，旧结果不能提前结束新一轮。
    field.fill('')
    ticket = listen()
    page.evaluate('__voiceBackground()')
    latest = listen()
    finish(ticket)
    assert field.input_value() == ''
    finish(latest, '有效')
    assert field.input_value() == '有效'

    # 连续通话接管麦克风后，听写的旧结果不能占用输入框或发出消息。
    field.fill('')
    ticket = listen()
    page.click('[data-worktab=voice]')
    page.click('[data-work=call]')
    page.locator('.ld-ok').click()
    page.wait_for_selector('#wkCall [data-call=end]')
    assert page.evaluate("ops.at(-1).action === 'listen'")
    finish(ticket)
    page.evaluate("__speechLive(); __speechPartial('连续识别')")
    assert page.inner_text('#wkTranscript') == '连续识别'
    assert field.input_value() == ''
    page.click('#wkCall [data-call=end]')
    assert page.evaluate("ops.at(-1).action === 'stop'")

    # 浏览器语音识别也会异步结束，取消时需主动释放麦克风。
    page.evaluate("""() => {
        Native.workState = () => '{}';
        window.SpeechRecognition = class {
            start() { window.rec = this; }
            abort() { this.aborted = true; }
        };
    }""")
    mic.click()
    page.evaluate("() => {window.lateResult = rec.onresult}")
    field.fill('保留手动输入')
    assert page.evaluate('rec.aborted')
    page.evaluate("lateResult({results:[[{transcript:'已过期'}]]})")
    assert field.input_value() == '保留手动输入'
    mic.click()
    page.evaluate("rec.onresult({results:[[{transcript:'网页语音'}]]})")
    assert field.input_value() == '保留手动输入 网页语音'
    assert not page.evaluate('sent.length')
    assert not errors, errors
    page.close()


def check_host(browser):
    page = new_scene(browser, True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.evaluate("""() => {
        window.sent = [];
        Native.hasPermission = () => true;
        Native.workState = () => JSON.stringify({voice:true,bundled:true});
        Native.workOp = (id, name, args) => {
            if (JSON.parse(args).action === 'listen') window.listeningId = id;
            else __workResult(id, {value:true});
        };
        Core.net = async (url, opt) => {
            if (opt.body && opt.body.messages) sent.push(opt.body.messages);
            return {status:200,body:JSON.stringify({choices:[{message:{role:'assistant',content:'收到'}}]})};
        };
    }""")
    page.click('[data-tab=chat]')
    field = page.locator('.ch-input textarea')

    def dictate(text):
        page.click('[data-chact=voice]')
        page.wait_for_function('!!window.listeningId')
        page.evaluate("t=>{__workResult(listeningId,{value:t});listeningId=null}", text)
        assert field.input_value() == text

    def assert_host(messages, goal):
        assert [m['role'] for m in messages].count('system') == 1
        assert messages[0]['content'].count('灵搭') == 1 and '安卓' in messages[0]['content']
        assert '授权' in messages[0]['content'] and '回执' in messages[0]['content']
        assert messages[-1] == {'role':'user', 'content':goal}

    dictate('你是在什么应用里回答我的')
    page.click('.ch-action')
    page.wait_for_function('sent.length===1 && !Chat._internal.isBusy()')
    assert_host(page.evaluate('sent[0]'), '你是在什么应用里回答我的')
    assert not page.evaluate("Native.readFile('chat.json').includes('宿主应用与模型提供方')")
    page.evaluate("Chat.complete({purpose:'news',system:'只翻译',user:'hello'})")
    assert page.evaluate('sent.at(-1)') == [dict(role='system',content='只翻译'),dict(role='user',content='hello')]
    page.click('[data-chact=new]')
    page.click('[data-worktab=voice]')
    page.click('[data-work=call]')
    page.locator('.ld-ok').click()
    page.wait_for_function('!!window.listeningId')
    page.evaluate("__workResult(listeningId,{value:'跟我介绍下自己'})")
    page.wait_for_function('sent.length===3 && !Chat._internal.isBusy()')
    assert_host(page.evaluate('sent.at(-1)'), '跟我介绍下自己')
    if page.is_visible('#wkCall [data-call=end]'):
        page.click('#wkCall [data-call=end]')
    page.evaluate("""() => {
        Llm.installed=()=>[{id:'demo',name:'demo'}];
        Llm.complete=async(id,messages)=>{window.localMessages=messages;return {ok:true,text:'本机回复'};};
        Chat.useLocal('demo');
    }""")
    field.fill('这是哪里')
    page.click('.ch-action')
    page.wait_for_function('!!window.localMessages && !Chat._internal.isBusy()')
    assert_host(page.evaluate('localMessages'), '这是哪里')
    assert not errors, errors
    page.close()

    page = new_scene(browser)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.evaluate(run_path(str(Path(__file__).with_name('test-chat-dsh-fusion.py')))['MOCK_JS'])
    page.evaluate("""() => {
        Native.hasPermission=()=>true;
        Native.workState=()=>'{}';
        window.SpeechRecognition=class { start(){window.rec=this;} abort(){} };
    }""")
    page.click('[data-tab=chat]')
    page.evaluate('ChatDshFusion.enableForCurrent(true)')
    page.wait_for_function("Chat._internal.dshHost.cur().msgs.some(m=>m.dshMirror)")
    # Voice context alone must never qualify as a trusted device instruction.
    page.click('[data-chact=voice]')
    page.evaluate("rec.onresult({results:[[{transcript:'/手机 打开计算器'}]]})")
    page.click('.ch-action')
    assert page.input_value('.ch-input textarea') == '/手机 打开计算器'
    assert page.evaluate("!__dshPrompts.length && !__dshCalls.some(a=>a.op==='dsh_phone_complete')")
    page.fill('.ch-input textarea','')
    page.click('[data-chact=voice]')
    page.evaluate("rec.onresult({results:[[{transcript:'介绍下自己'}]]})")
    page.click('.ch-action')
    page.wait_for_function('__dshPrompts.length===1')
    emitted = page.evaluate('__dshPrompts[0].content')
    assert emitted[0] == dict(type='text', text='介绍下自己')
    assert len(emitted)==2 and all(word in emitted[1]['text'] for word in ('灵搭','本机 DSH','授权','回执'))
    page.evaluate("""() => {
        const r=__dshPrompts[0], s=Chat._internal.dshHost.cur();
        const echo=__usrMsg(4,r.requestId,'');
        echo.event.data.message.content=r.content;
        __dshNativeEvent(__evWrap(s.dshSessionId,echo));
    }""")
    page.wait_for_function("Chat._internal.dshHost.cur().msgs.some(m=>m.content==='介绍下自己' && !m.dshOptimistic)")
    assert page.evaluate("""() => {
        const s=Chat._internal.dshHost.cur();
        return s.msgs.filter(m=>m.content==='介绍下自己').length===1 && !JSON.stringify(s.msgs).includes('本轮应用环境');
    }""")
    page.evaluate("""() => {
        const s=Chat._internal.dshHost.cur();
        ChatDshFusion.submit(s,'你是谁？');
        ChatDshFusion.submit(s,'你能不能帮我生成 hello.py');
        ChatDshFusion.submit(s,'你是谁？','plugin');
    }""")
    page.wait_for_function('__dshPrompts.length===4')
    assert page.evaluate('__dshPrompts.map(r=>r.content.length)') == [2,2,1,1]
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        check(browser)
        check_host(browser)
        browser.close()
    print('Voice input permission, thread, draft, cancellation and recognition fallback OK')
    print('Host context for dictation, voice call, local and DSH chat, isolated translation and clean echoes OK')
