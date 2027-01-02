"""电脑任务跨会话回归。模拟 WorkHost 回包，使用真实 Workbench、会话和界面。"""
from pathlib import Path
from runpy import run_path

offline = run_path(str(Path(__file__).with_name('test-offline.py')))
field = '.ch-input textarea'
host = 'test pc'


def connect(page, pairing):
    page.evaluate("""([remote, pairing]) => {
        window.pcLink = {remote, pairing, ready:true, bundled:true};
        window.ops = [];
        window.sent = [];
        window.notices = [];
        Native.workState = () => JSON.stringify(pcLink);
        Native.workOp = (id, name, raw) => {
            if (name.startsWith('pc_')) ops.push({id, name, data:JSON.parse(raw)});
            else __workResult(id, {value:[]});
        };
        Core.on('computerResult', (request, result) => notices.push(result.job));
        Core.net = async (url, options) => {
            if (options.body && options.body.messages) sent.push(options.body);
            return {status:0, error:'offline'};
        };
        window.historyPC = () => JSON.parse(Native.readFile('chat.json')).sessions.flatMap(s =>
            s.msgs.filter(m => m.computer).map(m => ({...m.computer, unread:!!m.workUnread})));
    }""", [host, pairing])


def request(page, index, method, thread, pairing='first', **fields):
    page.wait_for_function('index => ops.length > index', arg=index)
    op = page.evaluate('index => ops[index]', index)
    assert op['name'] == method, op
    assert op['data'] == dict(host=host, pairing=pairing, thread=thread, **fields), op
    return op['id']


def reply(page, ticket, **value):
    page.evaluate('([id, value]) => __workResult(id, {value})', [ticket, value])


def send(page, text):
    page.fill(field, '/电脑 ' + text)
    page.tap('.ch-action')
    page.locator('.ld-ok').click()


def query_status(page, index, thread, pairing='first'):
    page.evaluate("""() => {
        const action = Workbench.describe({name:'pc_status', arguments:'{}'});
        window.query = Workbench.execute(action);
    }""")
    return request(page, index, 'pc_status', thread, pairing)


def check(browser):
    page = offline['new_scene'](browser, True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    connect(page, 'first')
    page.tap('[data-tab=chat]')
    origin = page.evaluate('Chat.threadId()')
    send(page, '第一项')
    reply(page, request(page, 0, 'pc_send', origin, text='第一项'), job='one')
    old_poll = request(page, 1, 'pc_status', origin, job='one')

    # 第二次提交替换原任务编号。前一项在轮询间隔内结束，由 pc_send.previous 补回。
    send(page, '第二项')
    second = request(page, 2, 'pc_send', origin, text='第二项')
    page.tap('.ch-new')
    other = page.evaluate('Chat.threadId()')
    assert other != origin
    page.fill(field, '另一段会话的草稿')
    reply(page, second, job='two', previous=dict(job='one', done=True, state='已完成', text='第一项结果'))
    request(page, 3, 'pc_status', origin, job='two')
    reply(page, old_poll, job='one', done=False, state='迟到的旧进度', text='过期')
    assert page.evaluate('notices') == ['one']
    first, pending = page.evaluate('historyPC()')
    assert first['job'] == 'one' and first['done'] and first['text'] == '第一项结果' and first['unread']
    assert pending['job'] == 'two' and not pending['unread']
    assert page.input_value(field) == '另一段会话的草稿'
    assert page.evaluate('Chat.threadId()') == other
    assert not page.locator('#tabs [data-tab=chat].hasupd, #chResults').count()
    page.tap('.ch-menu')
    page.tap('.ch-side [data-activity=unread]')
    page.tap('[data-chside=open][data-chsv="' + origin + '"]')
    assert page.evaluate('Chat.threadId()') == origin
    assert page.inner_text('.ch-hit .wk-computer pre') == '第一项结果'
    assert not page.locator('#tabs [data-tab=chat].hasupd').count()
    assert not page.input_value(field)

    # 带回完成的回复仅生成可编辑的草稿，不能自动转发给模型或电脑。
    page.tap('.ch-hit [data-pc=insert]')
    assert '第一项结果' in page.input_value(field)
    assert not page.evaluate('sent.length')
    page.fill(field, '')
    page.evaluate('window.__onBack()')
    page.tap('[data-tab=mine]')
    page.tap('[data-tab=chat]')
    page.tap('[data-pc=refresh]')
    page.evaluate("Core.emit('computerConnected')")
    assert page.evaluate('ops.length') == 4, '重开页面或手动刷新重复派发了在途查询'

    # 重启后即使主机名相同，新配对也不能续查原任务，或将同编号的结果写进来。
    page.reload(wait_until='networkidle')
    connect(page, 'second')
    page.tap('[data-tab=chat]')
    assert not page.evaluate('ops.length')
    wrong = query_status(page, 0, origin, pairing='second')
    reply(page, wrong, job='two', done=True, state='已完成', text='另一次配对')
    assert '另一次配对' in page.evaluate('query')
    assert not page.evaluate('historyPC()[1].done || historyPC()[1].text')
    assert '另一次配对' not in page.inner_text('.ch-body')

    # 恢复原配对时只拉取未完成的一项。工具主动查询先返回，旧轮询结果不能覆盖。
    page.evaluate("pcLink.pairing='first'; Core.emit('computerConnected'); Core.emit('computerConnected')")
    poll = request(page, 1, 'pc_status', origin, job='two')
    assert page.evaluate('ops.length') == 2
    query = query_status(page, 2, origin)
    page.tap('.ch-menu')
    page.tap('[data-chside=open][data-chsv="' + other + '"]')
    assert page.input_value(field) == '另一段会话的草稿'
    reply(page, query, job='two', done=True, state='已完成', text='第二项结果')
    assert '第二项结果' in page.evaluate('query')
    reply(page, poll, job='two', done=True, state='迟到的旧结果', text='过期')
    assert page.evaluate('notices') == ['two', 'two'], '带 job 的轮询不应再次广播查询结果'
    assert page.evaluate('historyPC().map(m => m.text)') == ['第一项结果', '第二项结果']
    assert not page.locator('#tabs [data-tab=chat].hasupd, #chResults').count()
    page.tap('.ch-menu')
    page.tap('.ch-side [data-activity=unread]')
    page.tap('[data-chside=open][data-chsv="' + origin + '"]')
    assert page.inner_text('.ch-hit .wk-computer pre') == '第二项结果'
    assert not page.evaluate('historyPC().some(m => m.unread || !m.done)')
    page.evaluate("Core.emit('computerConnected')")
    assert page.evaluate('ops.length') == 3
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    with offline['sync_playwright']() as p:
        browser = p.chromium.launch(headless=True)
        try:
            check(browser)
        finally:
            browser.close()
    print('Computer handoff, polling, pairing isolation, unread navigation and draft insertion OK')
