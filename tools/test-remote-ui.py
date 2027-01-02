"""Remote setup and pairing using the real WebView UI and a local protocol double."""
import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))
TICKET = 'https://remote.invalid/pair#v1.' + 'A' * 43
STUB = """
window.actions=[]; window.copied=[]; window.expireAt=0; window.stage='idle';
Native.copy=text=>copied.push(text);
Native.trialBuild=()=>true;
Native.workState=()=>JSON.stringify({relayReady:true,bundled:true,ready:true});
Native.workOp=(id,key,raw)=>{
    const {action,text}=JSON.parse(raw);
    if(key!=='relay')throw Error('Unexpected operation');
    actions.push(action);
    const offer={server:'https://remote.invalid',name:'Local PC',platform:'Desktop',
        fingerprint:'0123456789abcdef'.repeat(4)};
    if(action!=='status')stage=({inspect:'server',resolve:'offer',claim:'code',cancel:'idle'})[action];
    if(!stage)throw Error('Unexpected relay operation');
    if(stage==='offer')offer.expires=Date.now()+60000;
    if(stage==='code'){offer.code='01234567';offer.expires=expireAt;}
    setTimeout(()=>__workResult(id,{value:{phase:stage,...offer}}),10);
};
"""


def pairing_isolation(pg):
    # Deterministic transport race. The app panel runs unchanged, but the
    # replies below are synthetic and do not exercise a computer or Android.
    pg.evaluate("""async ticket=>{
      Native.workState=()=>JSON.stringify({relayReady:true,bundled:true,ready:true});
      const host=document.createElement('div');document.body.append(host);
      const pending=[];
      const op=(name,data)=>new Promise((resolve,reject)=>pending.push({data,resolve,reject}));
      const mount=thread=>{
        RemoteUI.leave();
        const panel=document.createElement('div');host.replaceChildren(panel);
        RemoteUI.mount(panel,{el:host,thread,toast:()=>{},refresh:()=>{}},op);
      };
      function check(ok,label){if(!ok)throw Error(label);}
      function pop(action,thread,attempt){
        const cmd=pending.shift();
        check(cmd&&cmd.data.action===action&&cmd.data.thread===thread,action+' scope');
        check(/^[0-9a-f]{32}$/.test(cmd.data.attempt),'missing attempt');
        if(attempt)check(cmd.data.attempt===attempt,'wrong attempt');
        return cmd;
      }
      const click=key=>host.querySelector('[data-remote="'+key+'"]').click();
      const fresh=()=>check(host.querySelector('#pcTicket')&&!host.querySelector('.pc-code,.pc-origin,.pc-host'),'stale panel');
      const delay=ms=>new Promise(r=>setTimeout(r,ms));
      const settle=async(cmd,result)=>{cmd.resolve(result);await delay(0);};
      const server={phase:'server',server:'https://a.invalid'};
      const offer={phase:'offer',name:'A',fingerprint:'abcdef',expires:Date.now()+100000};
      const code={phase:'code',code:'11223344',expires:Date.now()+100000};
      for(const stage of ['inspect','resolve','claim','status']){
        mount('A');fresh();RemoteUI.inspect(ticket);
        let late=pop('inspect','A'),id=late.data.attempt;
        if(stage!=='inspect'){
          await settle(late,server);click('resolve');late=pop('resolve','A',id);
        }
        if(stage==='claim'||stage==='status'){
          await settle(late,offer);click('claim');late=pop('claim','A',id);
        }
        if(stage==='status'){
          await settle(late,code);
          for(let i=0;i<60&&!pending.length;i++)await delay(50);
          late=pop('status','A',id);
        }
        mount('B');fresh();const cancel=pop('cancel','A',id);
        RemoteUI.inspect(ticket.replace('remote.invalid','b.invalid'));
        const b=pop('inspect','B');check(b.data.attempt!==id,'reused attempt');
        await settle(b,{phase:'server',server:'https://b.invalid'});
        await settle(cancel,{phase:'idle'});
        if(stage==='resolve')late.reject(Error('private failure A'));
        else late.resolve(stage==='inspect'?server:code);
        await delay(0);
        check(host.querySelector('.pc-origin')?.textContent==='https://b.invalid' &&
              !host.querySelector('.pc-code')&&!host.querySelector('.pc-error').textContent,'late '+stage);
        mount('A');fresh();
        await settle(pop('cancel','B',b.data.attempt),{phase:'idle'});
        check(!pending.length,'unexpected queued action');
      }
      RemoteUI.inspect(ticket);const started=pop('inspect','A');
      mount('B');const oldCancel=pop('cancel','A',started.data.attempt);
      mount('A');RemoteUI.inspect(ticket);const again=pop('inspect','A');
      check(again.data.attempt!==started.data.attempt,'reused thread generation');
      await settle(again,{phase:'server',server:'https://fresh.invalid'});
      await settle(started,server);await settle(oldCancel,{phase:'idle'});
      check(host.querySelector('.pc-origin')?.textContent==='https://fresh.invalid','old A overwrote new A');
      RemoteUI.leave();await settle(pop('cancel','A',again.data.attempt),{phase:'idle'});
      check(!host.textContent&&!pending.length,'detached DOM retains data');
      mount('C');RemoteUI.inspect(ticket);
      const setup=pop('inspect','C'),owner=setup.data.attempt;
      await settle(setup,server);click('resolve');
      await settle(pop('resolve','C',owner),offer);click('claim');
      await settle(pop('claim','C',owner),code);
      for(const phase of ['saving','unsaved']){
        for(let i=0;i<85&&!pending.length;i++)await delay(50);
        await settle(pop('status','C',owner),{phase});
        check(!host.querySelector('.pc-code,.pc-host,#pcTicket,[data-remote=claim]'),'stale code or binding');
      }
      check(host.innerText.includes('无需再次输入验证码'),'retry guidance');
      const retry=host.querySelector('[data-remote=retrySave]');
      retry.click();retry.click();
      const save=pop('retrySave','C',owner);
      check(!save.data.text&&!pending.length,'retry duplicates or replays ticket');
      await settle(save,{phase:'unsaved'});
      click('retrySave');
      await settle(pop('retrySave','C',owner),{phase:'failed',saved:true,auto:true,name:'Offline'});
      check(host.querySelector('[data-remote=connect]')&&host.querySelector('[data-remote=disconnect]')&&
            !host.querySelector('[data-remote=retrySave]'),'offline saved state');
      RemoteUI.leave();
      check(!pending.length,'leaving cancelled a saved binding');
      host.remove();
    }""", TICKET)
    print('PASS simulated pairing save failure, no code replay, scoped single retry and saved offline host')
    print('PASS simulated A/B and A/B/A pairing lifecycle, late inspect, resolve error, claim, status and cancel')


def check(browser):
    pg = browser.new_page(viewport={'width': 320, 'height': 630}, is_mobile=True,
                          has_touch=True, reduced_motion='reduce')
    pg.set_default_timeout(9000)
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.route('**/*', offline['local_only'])
    pg.add_init_script(offline['SHIM'] + STUB)
    pg.goto('https://app.test/web/index.html', wait_until='networkidle', timeout=45000)
    pg.click('[data-tab=chat]')
    pg.fill('.ch-input textarea', '/pc')
    pg.click('.ch-action')
    pg.wait_for_selector('#pcTicket')

    def hit(action):
        pg.click('#wkRemote [data-remote="'+action+'"]')

    def fits():
        assert pg.eval_on_selector('#wkRemote', """el=>el.scrollWidth<=el.clientWidth+1 &&
          el.getBoundingClientRect().left>=0 && el.getBoundingClientRect().right<=innerWidth+1""")

    try:
        assert not pg.locator('#wkRemote .pc-guide[open]').count()
        assert '生成配对二维码' in pg.inner_text('#wkRemote .pc-path')
        fits()
        pg.click('.pc-guide > summary')
        hit('copy-site')
        hit('copy-plugin')
        pg.click('.pc-guide details > summary')
        hit('copy-desktop')
        assert pg.evaluate('copied') == ['https://deepseek.com/harness/', 'ds-harness-remote',
                                        'dsh plugin --profile desktop add -w ds-harness-remote']
        fits()
        pg.evaluate("I18n.set('en')")
        pg.wait_for_function("document.querySelector('.pc-path').textContent.includes('Generate pairing QR code')")
        assert 'Install from npm' in pg.inner_text('.pc-guide')
        assert pg.get_attribute('#pcTicket','placeholder') == 'Paste Remote pairing link'
        fits()
        pg.evaluate("I18n.set('zh')")
        pg.wait_for_function("document.querySelector('.pc-path').textContent.includes('生成配对二维码')")
        pg.click('.pc-guide > summary')
        for wrong, hint in [('dshgo://pair?fake=1', '局域网'), ('https://remote.invalid/?token=demo', 'DSH Web'),
                            (TICKET[:-1], '完整'), (TICKET.replace('https:', 'http:'), 'HTTPS'),
                            (TICKET.replace('remote.invalid', 'fake@remote.invalid'), 'HTTPS')]:
            pg.fill('#pcTicket', wrong)
            hit('paste')
            assert hint in pg.inner_text('.pc-error')
            assert not pg.input_value('#pcTicket')
            assert not pg.evaluate('actions.length')
        pg.fill('#pcTicket', TICKET)
        pg.press('#pcTicket','Enter')
        pg.wait_for_selector('.pc-origin')
        assert pg.evaluate('actions') == ['inspect']
        pg.evaluate("text=>RemoteUI.inspect(text)", TICKET)
        assert '配对进行中' in pg.inner_text('.pc-error')
        assert pg.evaluate('actions') == ['inspect']
        hit('resolve')
        pg.wait_for_selector('.pc-host code')
        assert pg.evaluate('actions') == ['inspect','resolve']
        fits()
        pg.evaluate('expireAt=Date.now()+2000')
        hit('claim')
        pg.wait_for_selector('.pc-code')
        assert pg.text_content('.pc-code') == '01234567'
        fits()
        pg.wait_for_function("!document.querySelector('.pc-code') && document.querySelector('#wkRemote').innerText.includes('已过期')")
        assert pg.evaluate("actions.filter(x=>x==='claim').length===1")
        assert pg.evaluate('copied.length===3 && !JSON.stringify(localStorage).includes("pair#v1.")')
        assert pg.evaluate('!JSON.stringify(localStorage).includes("01234567")')
        hit('cancel')
        pg.wait_for_selector('#pcTicket')
        pg.evaluate("Native.workState=()=>JSON.stringify({relayReady:true,relaySaved:true,bundled:true})")
        pg.evaluate("text=>RemoteUI.inspect(text)", TICKET)
        assert '已保存' in pg.inner_text('.pc-error') or '保存的配对' in pg.inner_text('.pc-error')
        assert pg.evaluate("actions.filter(x=>x==='inspect').length===1")
        pairing_isolation(pg)
        assert not errors, errors
        print('PASS Remote guide, copy list, wrong-code recovery, 320px layout, receipt, expiry and privacy')
    finally:
        pg.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        try:
            check(b)
        finally:
            b.close()
