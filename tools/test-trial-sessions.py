"""离线验证创作设置、跨会话任务恢复和删除。运行 python tools/test-trial-sessions.py。"""
from pathlib import Path
import runpy

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))
field = '.ch-input textarea'


def scene(browser):
    page = browser.new_page(viewport={'width': 360, 'height': 760}, reduced_motion='reduce',
                            is_mobile=True, has_touch=True)
    page.set_default_timeout(7000)
    page.set_default_navigation_timeout(30000)
    page.route('**/*', offline['local_only'])
    page.add_init_script(offline['SHIM'] + """
        Native.trialBuild=()=>true;
        window.jobs=[];
        Native.studio=(id,raw)=>jobs.push({id,payload:JSON.parse(raw)});
        window.thread=id=>Chat._internal.sessions().find(s=>s.id===id);
        window.art=id=>thread(id).msgs[0].studio;
        window.reply=(i,r)=>__studioDone(jobs[i].id,r);
    """)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto('https://app.test/web/index.html', wait_until='networkidle')
    assert not errors, errors
    return page, errors


def switch(page, thread):
    page.tap('.ch-menu')
    page.tap(f'[data-chside=open][data-chsv="{thread}"]')


def check_modes(browser):
    page, errors = scene(browser)
    tap = page.tap
    tap('[data-tab=chat]')
    a = page.evaluate('Chat.threadId()')
    tap('[data-studio=pick]')
    tap('[data-studio="ratio-16:9"]')
    tap('[data-studio="seedream-5.5"]')
    page.fill(field, '山间日出')
    tap('.ch-new')
    b = page.evaluate('Chat.threadId()')
    assert a != b and not page.evaluate('Trial.active()')
    assert not page.input_value(field)
    tap('[data-studio=pick]')
    assert page.get_attribute('[data-studio="ratio-1:1"]', 'aria-pressed') == 'true'
    tap('[data-studio="ratio-9:16"]')
    tap('.ch-sub [data-studio=magi-2]')
    page.fill(field, '云海翻涌')
    switch(page, a)
    assert page.input_value(field) == '山间日出'
    assert 'Seedream 5.5 · 16:9' in page.inner_text('[data-studio=pick]')
    page.reload(wait_until='networkidle')
    tap('[data-tab=chat]')
    assert page.input_value(field) == '山间日出'
    tap('.ch-action')
    assert page.evaluate("""jobs.length===1 && jobs[0].payload.prompt==='山间日出'
        && jobs[0].payload.model==='seedream-5.5' && jobs[0].payload.ratio==='16:9'""")
    assert page.is_visible('.ld-art[data-mi="1"] .gen-paint')
    switch(page, b)
    assert page.input_value(field) == '云海翻涌'
    assert 'Magi-2 · 9:16' in page.inner_text('[data-studio=pick]')
    tap('[data-studio=chat]')
    switch(page, a)
    page.evaluate("reply(0,{name:'image.png'})")
    assert page.locator('.ld-art[data-mi="1"] img').count() == 1
    switch(page, b)
    assert not page.evaluate('Trial.active()')
    assert page.input_value(field) == '云海翻涌'
    assert page.evaluate("""() => {
        const generation={model:'magi-2',ratio:'16:9'};
        for(const [session,photo] of [[{localId:'local',generation},false],
            [{generation},true],[{generation:{model:'retired'}},false]]){
          Trial.restore(session,photo);
          if(Trial.active()||session.generation)return false;
        }
        return true;
    }""")
    assert not errors, errors
    page.close()
    print('Composer modes, drafts, model and ratio restore OK')


def check_recovery(browser):
    page, errors = scene(browser)
    page.evaluate("""() => {
        const row=id=>({id,title:id,at:100,msgs:[{role:'assistant',
            studio:{model:'seedream-5.0',ratio:'16:9',id,prompt:'不可重发'}}]});
        const stale=row('stale');
        stale.msgs=['', 'bad id', 'ended', 'retired'].map(id=>({role:'assistant',
          studio:{id,model:id==='retired'?'removed':'magi-2',terminal:id==='ended'}}));
        Native.writeFile('chat.json',JSON.stringify({v:1,curId:'a',
            sessions:[row('a'),row('b'),row('c'),row('d'),stale]}));
    }""")
    page.reload(wait_until='networkidle')
    tap = page.tap
    tap('[data-tab=chat]')
    assert page.evaluate("jobs.map(j=>j.payload.id)") == ['a', 'b']
    assert page.evaluate("""['a','b','c','d'].every(id=>Trial.running(art(id))) &&
        thread('stale').msgs.every(m=>!Trial.running(m.studio))""")
    tap('[data-tab=mine]')
    tap('[data-tab=chat]')
    switch(page, 'c')
    assert '等待查询' in page.inner_text('.gen-paint')
    assert page.evaluate('jobs.length') == 2
    page.evaluate("window.removed=art('b')")
    tap('.ch-menu')
    tap('[data-chside=menu][data-chsv=b]')
    tap('[data-chpick=del]')
    tap('#chConfirmOk')
    page.wait_for_function('jobs.length===3')
    assert page.evaluate("!Trial.running(removed) && jobs[2].payload.id==='c'")
    page.evaluate("""() => {
        __studioTransfer(jobs[1].id,88);
        reply(1,{name:'late.png'});
        reply(0,{id:'a',error:'生成任务已过期',terminal:true});
    }""")
    page.wait_for_function('jobs.length===4')
    assert page.evaluate("""!removed.name && !removed.phase && !thread('b') &&
        jobs[3].payload.id==='d' && jobs.every(j=>j.payload.id&&!j.payload.prompt)
        && !Trial.running(art('a')) && art('a').terminal""")
    page.evaluate("reply(2,{id:'wrong',name:'wrong.png'})")
    assert page.is_visible('[data-studio=poll-0]') and not page.evaluate("art('c').name")
    tap('[data-studio=poll-0]')
    assert page.evaluate("jobs[4].payload.id==='c' && !jobs[4].payload.prompt")
    page.evaluate("reply(4,{name:'right.png'});reply(3,{id:'d',state:'queued'})")
    assert page.evaluate("art('c').name==='right.png' && Trial.running(art('d'))")
    page.evaluate("window.remaining=art('d');Chat._internal.clearAllSessions()")
    tap('#chConfirmOk')
    assert page.evaluate("!Trial.running(remaining) && !thread('d') && jobs.length===5")
    assert page.evaluate("""async () => {
        const t={model:'magi-2',id:'old'}, m={studio:t}, s={msgs:[m]};
        let writes=0;
        Trial.resume(s,()=>writes++);
        m.studio={model:'magi-2',id:'replacement'};
        reply(5,{name:'obsolete.mp4'});
        await Promise.resolve();
        return !Trial.running(t) && writes===1 && !t.name && !m.studio.name;
    }""")
    assert not errors, errors
    page.close()
    print('Bounded cross-session recovery, stale responses, retry and deletion OK')


if __name__ == '__main__':
    with offline['sync_playwright']() as p:
        browser = p.chromium.launch(headless=True)
        check_modes(browser)
        check_recovery(browser)
        browser.close()
