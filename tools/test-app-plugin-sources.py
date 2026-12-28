"""Offline Playwright checks for bundled App plugins, source changes and failed writes."""
import json
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WEB = ROOT / 'web'
helpers = runpy.run_path(str(HERE / 'test-layer-stack.py'))


def check(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', helpers['local_only'])
    version = (ROOT / 'VERSION').read_text('utf8').strip()
    page.add_init_script(helpers['SHIM'] + """
        window.__COMM_NO_AUTO = true;
        Native.info = () => JSON.stringify({version: %s});
    """ % json.dumps(version))
    page.goto('https://app.test/web/index.html', wait_until='networkidle')
    page.evaluate("""async () => {
      const W = Workshop, M = Mods, C = Community;
      function check(ok, label) { if (!ok) throw Error(label); }
      const response = data => ({status:200, body:JSON.stringify(data)});
      const calls = [];
      Core.net = async url => { calls.push(url); throw Error('offline'); };
      const official = W.cached(), local = C.cached();
      check(official.length === 5 && official.every(W.local), 'missing package manifests');
      check(C.origin === 'builtin' && local.length === 3 && local.every(e => e.manifest),
            'no community plugins before first refresh');
      const enable = {theme:'enable', effect:'enableEffect', pet:'enablePet', background:'enableBackground'};
      for (const e of official.concat(local)) {
        const result = await (e.manifest ? C : W).install(e);
        check(result.ok && M[enable[result.mod.type]](e.id), 'cannot enable ' + e.id);
      }
      check(M.list().length === 8 && document.body.dataset.podium === 'bronze', 'effect not applied');
      check(M.enable('ocean-blue') && getComputedStyle(document.documentElement)
        .getPropertyValue('--zhu').trim().toUpperCase() === '#006884', 'theme not applied');
      const chat = window.Chat;
      let ai = 0;
      window.Chat = {hasKey:()=>true, complete:()=>{ ai++; return {ok:false}; }};
      const summary = await C.summary(local[0], {localOnly:true});
      window.Chat = chat;
      check(!calls.length && !ai && summary.sections.length === 4, 'local action invoked network or AI');

      const template = M.bundled['ocean-blue'];
      const theme = {...template, id:'extra', name:'Test'};
      for (const invalid of [{minApp: 7}, {version:'1.2.3x'}, {minApp:'99.0.0'},
          {type:'effect', style:['gold']}, {light:{'--zhu':'rgb(....)'},dark:{}},
          {light:{'--zhu':'url(https://example.invalid)'},dark:{}}]) {
        check(!M.install({...theme, ...invalid}).ok, 'accepted malformed or incompatible manifest');
      }
      const save = Core.store.set;
      Core.store.set = () => false;
      check(!M.install(theme).ok && !M.get(theme.id), 'failed installation appeared installed');
      check(!M.enable('rose-ink') && !M.remove('ocean-blue') && M.enabledId === 'ocean-blue' &&
          M.get('ocean-blue'), 'failed write changed settings');
      const oldRepo = C.repo();
      let failed = false;
      try { await C.setRepo('example/unsaved', 'dev'); } catch (_) { failed=true; }
      check(failed && C.repo() === oldRepo, 'failed source change appeared successful');
      Core.store.set = save;

      const row = {id:'extra', name:'Demo', version:theme.version, path:'community/extra/mod.json',
          readme:'community/extra/README.md'};
      let finish;
      Core.net = () => new Promise(resolve => {finish=resolve;});
      const slow = C.refresh();
      Core.net = async url => {
        check(url.includes('/example/repo/topic/test/community/index.json'), 'unexpected source');
        return response({plugins:[row, row, {...row,id:'bad',path:'../outside.json'},
          {...row,id:'mixed',manifest:template}, {...row,id:'broken',version:'??'}]});
      };
      const fresh = await C.setRepo('https://github.com/example/repo.git','topic/test');
      finish(response([local[0]]));
      await slow;
      check(fresh.length === 1 && C.cached()[0].id === 'extra' && C.origin === 'live', 'old request won');
      const entry = fresh[0];
      check(!(await C.install(local[0])).ok, 'accepted stale source');
      Core.net = async () => response({...theme,version:'3.0.0'});
      check(!(await C.install(entry)).ok && !M.get('extra'), 'installed unlisted version');
      Core.net = async () => response({...theme,id:'different'});
      check(!(await C.install(entry)).ok && !M.get('different'), 'installed mismatched id');
      calls.length = 0;
      Core.net = async url => { calls.push(url); return response(theme); };
      check((await C.install(entry)).ok && calls.length === 1 && calls[0].endsWith(row.path),
            'installation fetched README or failed');

      const offline = async () => { throw Error('offline'); };
      Core.net = offline;
      await C.refresh();
      check(C.origin === 'cache' && C.list[0].id === 'extra', 'same-source cache missing');
      Core.net = () => new Promise(resolve => {finish=resolve;});
      const installing = C.install(entry);
      Core.net = offline;
      await C.setRepo('example/repo','other');
      finish(response({...theme,name:'unexpected overwrite'}));
      check(!(await installing).ok && M.get('extra').name === theme.name, 'stale download overwrote local data');
      check(!C.cached().length && C.error && C.origin === 'none', 'custom source showed another branch');
      let badSource = false;
      try { await C.setRepo('example/repo', '../other'); } catch (_) { badSource=true; }
      check(badSource && Core.settings.communityBranch === 'other', 'invalid branch accepted');
      await C.setRepo('', '');
      check(C.origin === 'builtin' && C.cached().length === 3, 'lost default offline plugins');

      let attempts = 0;
      Core.net = async () => {
        if (!attempts++) throw Error('first mirror unavailable');
        return response({plugins:[{...template,version:'2.0.0',path:'plugins/ocean-blue/mod.json'}]});
      };
      const live = await W.refresh();
      check(attempts === 2 && live.find(e=>e.id==='ocean-blue').version === '2.0.0', 'mirror retry failed');
      Core.net = offline;
      await W.refresh().catch(()=>{});
      check(W.cached().every(W.local), 'cached update hid the installable version');
    }""")
    page.reload(wait_until='networkidle')
    assert page.evaluate("""Mods.list().length===9 && Mods.enabledId==='ocean-blue' &&
        Mods.effectId==='cm-brass-rank' && Workshop.cached().every(Workshop.local) &&
        Community.cached().length===3 && Community.origin==='builtin'""")
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as pw:
        edge = helpers['EDGE']
        browser = pw.chromium.launch(**({'executable_path': edge} if Path(edge).is_file() else {}))
        check(browser.new_page())
        browser.close()
    print('App plugin sources, offline activation, manifest validation and recovery OK')
