"""Compare the actual index from one or two isolated APKs. No live model or mobile device."""
from pathlib import Path
import argparse, collections, gzip, json, mimetypes, runpy, statistics, zipfile
from urllib.parse import unquote, urlsplit
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parent
shared=runpy.run_path(str(root/'test-shared-api.py'))
ui=shared['UI']
offline=runpy.run_path(str(root/'test-offline.py'))
BOOT=offline["SHIM"]+"""
window.filesRead=[],window.longTasks=[];
const firstRank=new MutationObserver(()=>{
 if(!document.querySelector('.ar-row'))return;
 window.rankReady=performance.now();
 performance.mark('lingda-first-rank');
 window.rankSeeds=seedReads.slice();
 firstRank.disconnect();
});
firstRank.observe(document,{subtree:true,childList:true});
const rf=Native.readFile;
Native.readFile=name=>{filesRead.push(name);return rf(name)};
new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>[e.startTime,e.duration]))).observe({entryTypes:['longtask']});
"""
INSTALL="""([count,size,n])=>{
 const c=S.cfg;
 const base=S.base,id=c.directId;
 Usage.accounts=[];
 const models=Array.from({length:size},(_,i)=>'example-model-'+String(i).padStart(3,'0'));
 models[0]=S.model;models[1]='remote-id';
 c.models=models.slice();
 c.modelShortcuts={[JSON.stringify([id,base])]:models.slice(0,n)};
 c.apiServices[1].models=models.slice();
 while(c.apiServices.length<count){
  const id='svc_more_'+c.apiServices.length;
  S.creds.add(id);
  c.apiServices.push({id,provider:'custom',base,address:base,label:'测试接口',model:S.model,models:[S.model]});
 }
 const hs=Native.hasSecret, save=Native.writeFile;
 window.glue={has:0,write:0};
 Native.hasSecret=k=>{glue.has++;return hs(k);};
 Native.writeFile=(k,v)=>{glue.write++;return save(k,v)};
 h.save();h.render();
 window.observed={};
 window.addEventListener('click',event=>{
   if(!event.isTrusted||!window.nextTag)return;
   const tag=window.nextTag;window.nextTag='';
   let gs={...glue},t=performance.now();performance.mark('lingda-'+tag+'-start');
   const list=document.querySelector('#chPinList'),old=list&&list.firstElementChild;
   let removed=0;
   const watch=new MutationObserver(records=>{for(const r of records)removed+=r.removedNodes.length;});
   if(list)watch.observe(list,{childList:true});
   requestAnimationFrame(()=>{
     watch.disconnect();
     const now=performance.now();const rows=document.querySelectorAll('#chPinList .ch-pin-row').length;
     const sample={removed,handler:window.finishedAt>=t?window.finishedAt-t:null,frame:now-t,
       has:glue.has-gs.has,write:glue.write-gs.write,rows,
       keptFirst:old?old.isConnected:null,serviceRows:document.querySelectorAll('#chApiList [data-chpick]').length};
     requestAnimationFrame(()=>{
       performance.mark('lingda-'+tag+'-frame');
       sample.draw=performance.now()-t;
       observed[tag]=sample;
     });
   });
 },true);
 for(const type of ['click','change'])window.addEventListener(type,e=>{if(e.isTrusted)window.finishedAt=performance.now()});
}"""


def measure(browser, apk, label, args, trace, verify):
    errors=[]
    pg=browser.new_page(viewport={'width':390,'height':844}, reduced_motion='reduce',is_mobile=True,has_touch=True,service_workers='block')
    pg.set_default_timeout(8500)
    pg.on('pageerror', lambda e:errors.append(str(e)[:140]))
    seen=collections.Counter()
    def serve(route):
        url=urlsplit(route.request.url)
        name='assets'+unquote(url.path)
        if url.hostname!='app.test' or not name.startswith('assets/web/') or name not in apk.NameToInfo:
            return route.abort()
        data=apk.read(name)
        seen[name]+=len(data)
        route.fulfill(body=data,content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')
    pg.route('**/*',serve)
    pg.add_init_script(BOOT)
    c=pg.context.new_cdp_session(pg)
    c.send('Performance.enable')
    marks=[]
    complete=[]
    if trace:
        c.on('Tracing.dataCollected', lambda p:marks.extend(p['value']))
        c.on('Tracing.tracingComplete', lambda _:complete.append(True))
        c.send('Tracing.start',{'categories':'devtools.timeline,blink.user_timing,loading','transferMode':'ReportEvents'})
    def metrics():
        return {e['name']:e['value'] for e in c.send('Performance.getMetrics')['metrics']}
    pg.goto('https://app.test/web/index.html',wait_until='load',timeout=30000)
    pg.wait_for_selector('.ar-row')
    pg.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1))))')
    startup=pg.evaluate("""()=>({
      loaded:performance.getEntriesByType('navigation')[0].loadEventEnd,
      dcl:performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd,
      fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
      resources:performance.getEntriesByType('resource').length,
      scripts:document.scripts.length,css:document.styleSheets.length,rankReady,rankSeeds,
      assetsRead:seedReads.slice(),fileCount:filesRead.length,
      repeatFiles:filesRead.filter((x,i)=>filesRead.indexOf(x)!==i).length,long:longTasks.slice()
    })""")
    startup.update({k:round(v*1000,3) for k,v in metrics().items() if k in ('ScriptDuration','LayoutDuration','TaskDuration','RecalcStyleDuration')})
    startup['resourceBytes']=sum(seen.values())
    if trace:
        (args.out/(label+'-resources.json')).write_text(json.dumps(dict(sorted(seen.items(),key=lambda pair:-pair[1])),indent=1))
    # Compare interactions only after the normal 400 ms offline refresh.
    pg.wait_for_function("seedReads.includes('web/seed/aa.json') && seedReads.includes('web/seed/news.json') && seedReads.includes('web/seed/fx.json')")
    assert pg.evaluate("Core.sources.news.data.items.length>0 && Core.fxRate()>0 && seedReads.filter(s=>s==='web/seed/news.json').length===1")
    for js in (ui['W']['fusion'],ui['W']['MOCK'],ui['STUB']):
        pg.evaluate(js)
    pg.click('[data-tab=chat]')
    pg.wait_for_selector('.ch-launch')
    pg.evaluate(shared['MOCK'])
    pg.evaluate(INSTALL,[args.services,args.models,3])
    pg.wait_for_timeout(100)
    def tap(tag,selector):
        pg.evaluate("tag=>window.nextTag=tag",tag)
        pg.click(selector)
        pg.wait_for_function("tag=>!!observed[tag]",arg=tag)
    tap('open','.ch-ttl')
    assert pg.locator('#chCloud [data-chpick=model]').count()==3
    tap('edit','#chPinEdit')
    assert pg.locator('[data-pin]').count()>=args.models
    tap('check','[data-pin="example-model-004"]')
    assert pg.locator('[data-pin="example-model-004"]').is_checked()
    tap('move','.ch-pin-row:has([data-pin="example-model-004"]) [data-move="-1"]')
    tap('save','#chPinSave')
    assert pg.locator('#chCloud [data-chpick=model]').evaluate_all('rows=>rows.map(x=>x.dataset.chpv)')==['shared-id','remote-id','example-model-004','example-model-002']
    tap('select','#chCloud [data-chpv=remote-id]')
    assert pg.evaluate("Chat.state().model==='remote-id'")
    tap('work','#chMode')
    pg.wait_for_function("h.cur().engine==='dsh' && !ChatDshFusion.switching(h.cur())")
    tap('workOpen','.ch-ttl')
    tap('workSwitch','#chCloud [data-chpv=shared-id]')
    pg.wait_for_function("S.selected.model==='shared-id' && !ChatDshFusion.switching(h.cur())")
    tap('back','#chMode')
    tap('reopen','.ch-ttl')
    tap('expand','#chSwitchApi')
    assert pg.locator('#chApiList [data-chpick=service]').count()==args.services
    assert pg.evaluate('!S.calls.length && !S.writes.length')
    result=dict(startup=startup,events=pg.evaluate('observed'))
    if verify:
        assert 'web/seed/news.json' not in startup['rankSeeds'] and 'web/seed/fx.json' not in startup['rankSeeds']
        for k in ('open','workOpen','reopen','save'):
            assert result['events'][k]['has']<=4 and result['events'][k]['serviceRows']==0
        for k in ('check','move'):
            assert result['events'][k]['keptFirst'] and result['events'][k]['removed']<=1
    if trace:
        c.send('Tracing.end')
        for _ in range(80):
            if complete:break
            pg.wait_for_timeout(80)
        assert complete
        with gzip.open(args.out/(label+'.trace.json.gz'),'wt') as f:json.dump({'traceEvents':marks},f,separators=(',',':'))
        cost=collections.Counter()
        for e in marks:
            if e['name']=='EvaluateScript':
                cost[e.get('args',{}).get('data',{}).get('url','').split('/')[-1]]+=e.get('dur',0)
        print(label,'top script evaluations (us)',cost.most_common(9))
    if verify and trace:
        # A revoked slot must disappear. Filtering must preserve global order,
        # arrow boundaries, manually typed choices and unsaved cancellation.
        pg.click('#chSwitchApi')
        assert pg.locator('#chApiList [data-chpick]').count()==0
        pg.evaluate("S.creds.delete('svc_one_001')")
        pg.click('#chSwitchApi')
        assert pg.locator('#chApiList [data-chpick=service]').count()==args.services-1
        assert not pg.locator('#chApiList [data-chpv=svc_one_001]').count()
        pg.click('#chSwitchApi')
        pg.click('#chPinEdit')
        search=pg.locator('#chModelSearch')
        def selected():
            return pg.locator('[data-pin]:checked').evaluate_all("xs=>xs.map(x=>x.dataset.pin)")
        saved=selected()
        search.fill('manual-id')
        pg.check('[data-pin="manual-id"]')
        assert pg.locator('#chPinList [data-move="1"]').is_disabled()
        assert pg.locator('#chPinList [data-move="-1"]').is_disabled()
        search.fill('')
        assert selected()==saved+['manual-id']
        pg.locator('.ch-pin-row').filter(has_text='manual-id').locator('[data-move="-1"]').click()
        assert selected()==saved[:-1]+['manual-id',saved[-1]]
        # A custom ID has no catalog row once deselected. Click, then check removal.
        pg.click('[data-pin="manual-id"]')
        assert not pg.locator('[data-pin="manual-id"]').count()
        assert selected()==saved
        pg.uncheck('[data-pin="remote-id"]')
        assert pg.locator('[data-pin="remote-id"]').evaluate("e=>e===document.activeElement")
        pg.check('[data-pin="remote-id"]')
        assert selected()==[saved[0],*saved[2:],saved[1]]
        pg.click('#chPinCancel')
        assert pg.locator('#chCloud [data-chpick=model]').evaluate_all("xs=>xs.map(x=>x.dataset.chpv)")==saved
        assert pg.evaluate('!S.calls.length && !S.writes.length')
        print('PASS lazy seeds, slot revocation, reordering under search, focus, undo and no key writes or model calls')
    pg.context.close()
    assert not errors,errors
    return result


def report(results):
    for label,rows in results.items():
        med=statistics.median
        print(label,'runs',len(rows))
        print('startup medians', {k:round(med(row['startup'][k] for row in rows),2) for k,v in rows[0]['startup'].items() if all(isinstance(row['startup'][k],(float,int)) for row in rows)})
        for event in rows[0]['events']:
            d=[r['events'][event] for r in rows]
            print(label,event,{k:round(med(row[k] for row in d),3) for k in d[0] if all(row[k] is not None for row in d) and (k not in ('write','rows','serviceRows') or any(row[k] for row in d))})


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('apks',nargs='+',type=Path)
    ap.add_argument('--verify-last',action='store_true',help='Assert the optimized behavior of the last APK')
    ap.add_argument('--runs',type=int,default=5)
    ap.add_argument('--services',type=int,default=24)
    ap.add_argument('--models',type=int,default=360)
    ap.add_argument('--out',type=Path,required=True)
    args=ap.parse_args()
    assert 2<=args.services<=40 and 5<=args.models<=360
    args.out.mkdir(parents=True,exist_ok=True)
    values={p.stem:[] for p in args.apks}
    with sync_playwright() as pw:
        b=pw.chromium.launch(args=['--disable-background-networking'])
        print('Chromium',b.version,'synthetic models',args.models,'services',args.services)
        for i in range(args.runs):
            for path in args.apks[::1 if i%2==0 else -1]:
                with zipfile.ZipFile(path) as z:
                    values[path.stem].append(measure(b,z,path.stem,args,i==0,args.verify_last and path==args.apks[-1]))
                (args.out/'measurements.json').write_text(json.dumps(values,indent=1))
        b.close()
    report(values)
