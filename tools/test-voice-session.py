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
    page.evaluate('window.confirm = () => true')
    page.click('[data-worktab=voice]')
    page.click('[data-work=call]')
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


if __name__ == '__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        check(browser)
        browser.close()
    print('Voice input permission, thread, draft, cancellation and recognition fallback OK')
