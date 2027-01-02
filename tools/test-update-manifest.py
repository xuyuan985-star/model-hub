"""Replay captured public JSON in the app's update UI. No network or APK installation."""
from argparse import ArgumentParser
from pathlib import Path
import json
import runpy

from playwright.sync_api import sync_playwright

HERE=Path(__file__).resolve().parent
scene=runpy.run_path(str(HERE/'test-offline.py'))['new_scene']


def check(browser, manifest, release, version, code, candidates, output, test_retry=False):
    info=dict(packageName=manifest['packageName'],version=version,versionCode=code,
              updateSigner=manifest['signerSha256'])
    page=scene(browser,bootstrap=";Native.info=()=>JSON.stringify("+json.dumps(info)+");")
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    # Finish the app's offline startup check before pressing the manual check button.
    page.wait_for_function("Update.error && !Update.checking")
    page.tap('[data-tab=mine]')
    page.tap('#mineUpd')
    page.evaluate("""([raw,api])=>{
        window.rawAttempts=0; window.transfers=[]; window.installs=0;
        Native.http=(id,options)=>{
          const url=new URL(JSON.parse(options).url);
          let result={status:404};
          if(url.hostname==='api.github.com' && url.pathname.endsWith('/releases/latest'))
            result={status:200,body:JSON.stringify(api)};
          if(url.hostname==='raw.githubusercontent.com' && url.pathname.endsWith('/main/latest.json')){
            rawAttempts++;
            result=rawAttempts===1 ? {status:0,error:'timeout'} : {status:200,body:JSON.stringify(raw)};
          }
          setTimeout(()=>__nativeDone(id,JSON.stringify(result)),0);
        };
        Native.updateRequest=text=>{
          const req=JSON.parse(text);
          transfers.push(req);
          window.job={sha:req.sha,delta:req.mode==='delta',auto:req.auto,state:'downloading',line:0,
            downloadSize:req.patches && req.patches[0].size,downloaded:4096};
          return true;
        };
        Native.updateState=()=>JSON.stringify(job);
        Native.updatePause=()=>{job.state='paused';};
        Native.installReady=()=>{installs++;return false;};
    }""",[manifest,release])
    page.tap('#ck')
    page.wait_for_function('Update.latest && !Update.checking')
    assert page.evaluate('rawAttempts')==2
    assert page.evaluate('Update.latest.sha256')==manifest['sha256']
    assert page.evaluate('Update.latest.versionCode')==manifest['versionCode']
    assert page.evaluate('Update.latest.at')==release['published_at']
    if candidates:
        assert page.evaluate('transfers.length')==1
        req=page.evaluate('transfers[0]')
        assert req['mode']=='delta' and req['auto'] and 'urls' not in req
        assert [p['fromSha256'] for p in req['patches']]==[p['fromSha256'] for p in candidates]
        for p,base in zip(req['patches'],candidates):
            assert p['sha256']==base['sha256'] and p['size']==base['size']
            assert p['urls'][-1]==manifest['apkUrl'].replace('modelhub.apk',base['name'])
        assert '4.0 KiB' in page.inner_text('#dlBytes') or '4 KiB' in page.inner_text('#dlBytes')
        if test_retry:
            page.evaluate("Object.assign(job,{state:'failed',recoverable:true});Update.resume()")
            page.wait_for_selector('#pauseUpdateRetry')
            if output: page.screenshot(path=output/('retry-%s.png'%code))
            page.tap('#pauseUpdateRetry')
            page.evaluate('Update.autoCheck(true);Update.resume()')
            page.wait_for_timeout(2700)
            assert page.evaluate("!Update.retryPending() && !Update.dl && transfers.length===1")
            assert '自动重试已暂停' in page.inner_text('#upcard')
        else:
            page.tap('#dl')
        page.wait_for_function('Update.record && !Update.dl && Update.record.phase==="paused"')
        assert page.evaluate("Update.record.downloaded===4096 && transfers.length===1")
        page.tap('#rn')
        assert manifest['version'] in page.locator('.sp-sheet').last.inner_text()
        page.locator('.sp-sheet #cl').last.tap()
        page.tap('#dl')
        assert page.evaluate('transfers.length===2 && transfers[1].mode==="delta" && !transfers[1].auto')
    else:
        assert '已是最新' in page.inner_text('#upcard')
        assert page.evaluate('!Update.latest.newer && !transfers.length')
    if output:
        output.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=output/('check-%s.png'%code))
    assert page.evaluate('!installs') and not errors,errors
    print('PASS UI check',version,code,'eligible delta candidates',len(candidates),'first raw timeout, no real download/install')
    page.close()


def main():
    cli=ArgumentParser()
    cli.add_argument('--manifest',type=Path,default=HERE.parent/'latest.json')
    cli.add_argument('--release',type=Path,required=True,help='Public GitHub Releases API response matching the manifest')
    cli.add_argument('--out',type=Path)
    args=cli.parse_args()
    m=json.loads(args.manifest.read_bytes())
    r=json.loads(args.release.read_bytes())
    assert r['tag_name']==m['tag'] and not r['draft'] and not r['prerelease']
    bases={}
    for p in m['patches']:
        bases.setdefault((p['fromVersion'],p['fromVersionCode']),[]).append(p)
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        try:
            for (version,code),candidates in bases.items():
                newest=code==max(c for _,c in bases)
                check(browser,m,r,version,code,candidates,args.out if newest else None,test_retry=newest)
            check(browser,m,r,m['version'],m['versionCode'],[],args.out)
        finally:
            browser.close()


if __name__=='__main__':
    main()
