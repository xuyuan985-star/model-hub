"""Run the packaged local-only Web entry and production CardSaveNative on a desktop JVM.

The WebView UI, Context and files are disposable fixtures. No Android device is touched.
No DEX runs. Only accepts the lab assets from this checkout and its pinned USB certificate.
"""
import argparse
import contextlib
import json
import mimetypes
import os
from pathlib import Path
import runpy
import re
import secrets
import threading
import subprocess
import tempfile
from urllib.parse import unquote, urlsplit
import zipfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
UI = runpy.run_path(str(ROOT/'tools/test-points-ui.py'))
from server import PORT, running, tls_context
from points_lab import initialize, Points
from assignments import Assignments, ORIGIN
from direct_fixture import running_mock

FIXTURES = {
    'content/Context': """
package android.content;
import java.io.File;
import android.content.res.AssetManager;
public final class Context {
    public String product;
    public static final int MODE_PRIVATE = 0;
    public final AssetManager assets;
    private final File base;
    public Context(File base, File path) { this.base=base; assets=new AssetManager(path); }
    public String getPackageName(){return product;}
    public File getFilesDir(){return base;}
    public AssetManager getAssets(){return assets;}
    public SharedPreferences getSharedPreferences(String name,int mode){return null;}
}
""",
    'content/res/AssetManager': """
package android.content.res;
import java.io.*;
public final class AssetManager {
    private final File dir;
    public boolean marked = true;
    public AssetManager(File dir){this.dir=dir;}
    public InputStream open(String name)throws IOException {
        if(!name.matches("card-save/(local-public[.]pem|points-lab-v2|assigned-mock-v1)") ||
                (!marked&&!name.endsWith(".pem")))throw new IOException();
        return new FileInputStream(new File(dir,name));
    }
}
""",
    'webkit/WebView': """
package android.webkit;
import java.util.concurrent.*;
public final class WebView {
    public final BlockingQueue<String> callbacks=new LinkedBlockingQueue<>();
    public void addJavascriptInterface(Object o,String name){}
    public void removeJavascriptInterface(String name){}
    public boolean post(Runnable r){r.run();return true;}
    public void evaluateJavascript(String s, Object unused) {
        if(s.startsWith("window.__cardBackupDone"))callbacks.add(s);
    }
}
"""
}


def compile_driver(work, android, json_jar):
    classes = work/'classes'
    classes.mkdir()
    java = ROOT/'android/src/app/modelhub'
    sources = [java/(n+'.java') for n in ('Store','CardRestore','AssignedClient','CardSaveNative')]
    sources.append(ROOT/'tools/PointsBridgeTest.java')
    for name,text in FIXTURES.items():
        path = work/'android'/(name+'.java')
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_text(text,encoding='utf-8')
        sources.append(path)
    cp = os.pathsep.join(map(str,[classes,json_jar,android]))
    subprocess.run(['javac','--release','8','-encoding','UTF-8','-cp',cp,'-d',classes,*sources],check=True)
    return cp


def pages(apk,work,cert):
    for name in ('card-save/local-public.pem','card-save/points-lab-v2','card-save/assigned-mock-v1'):
        file = work/name
        file.parent.mkdir(exist_ok=True)
        file.write_bytes(apk.read('assets/'+name))
    assert (work/'card-save/local-public.pem').read_bytes()==cert.read_bytes()
    assert (work/'card-save/points-lab-v2').read_bytes()==b'2'
    assert (work/'card-save/assigned-mock-v1').read_bytes()==b'1'
    entry = (ROOT/'web/index.html').read_text(encoding='utf-8')
    original = entry.replace('<script src=', '<script src="lab-bootstrap.js"></script>\n<script src=',1)
    assert apk.read('assets/web/index.html').decode()==original
    visited = set()
    # Check local script bytes before running the packaged web code in Playwright.
    for name in apk.namelist():
        if not name.startswith('assets/web/') or not name.endswith(('.js','.css')):continue
        path = (ROOT/name[7:]).resolve()
        if name=='assets/web/lab-bootstrap.js':path=ROOT/'android/save-lab/bootstrap.js'
        assert ROOT in path.parents and path.is_file() and apk.read(name)==path.read_bytes(),name
    def serve(route):
        url=urlsplit(route.request.url)
        path=unquote(url.path)
        if url.netloc!='app.test' or not path.startswith('/web/') or '..' in path or '\\' in path:
            route.abort()
            return
        try:content=apk.read('assets'+path)
        except KeyError:
            route.abort()
            return
        visited.add(path)
        kind='application/javascript' if path.endswith('.js') else mimetypes.guess_type(path)[0]
        route.fulfill(body=content,content_type=kind or 'application/octet-stream')
    return serve,visited


def direct_cases(browser,dest,port,cert,lab,service,upstream,client):
    first=dict(account='test-direct',password=secrets.token_urlsafe(18))
    other=dict(account='test-plain',password=secrets.token_urlsafe(18))
    for params in (first,other):
        lab.vault.create(**params)
    with lab.vault.connection() as db:
        owner=db.execute('SELECT id FROM accounts WHERE name=?',(first['account'],)).fetchone()[0]
    models={'text':'mock-dialogue','image':'mock-image','video':'mock-video'}
    binding=service.bind(owner,'','qa-three',ORIGIN,models,30)['current']['binding']
    a=client(browser,port,dest,level=7,points=True,cert=cert,package='app.modelhub.trial.pointslab')
    p=a.pg
    def enter(account):
        p.tap('[data-tab=mine]')
        p.tap('#minePoints')
        a.idle()
        a.login(account)
        a.balances(0,0)
        p.evaluate('window.__onBack()')
        p.wait_for_selector('#cardBackup',state='hidden')
        p.tap('[data-tab=chat]')
        p.wait_for_selector('.ch-ttl')
    def menu(n=3):
        p.tap('.ch-ttl')
        p.wait_for_selector('[data-chpick=assignedRefresh]')
        assert p.locator('[data-chpick=assigned]').count()==n,a.errors
    def choose(kind):
        p.tap('[data-chpick=assigned][data-chpv='+kind+']')
        p.wait_for_selector('.ch-sub',state='hidden')
        assert '专属' in p.inner_text('.ch-ttl')
    def send(text):
        p.fill('.ch-input textarea',text)
        p.tap('.ch-action')
        p.wait_for_function('!Chat._internal.isBusy()',timeout=14000)
        assert not a.errors,a.errors
    def arts(total):
        p.wait_for_function('n=>document.querySelectorAll(".ld-art [data-studio^=save-]").length===n',arg=total,timeout=16000)
        assert not a.errors and not p.locator('.gen-error').count(),a.errors
    def logout():
        p.tap('.ch-menu')
        p.tap('.wk-drawer [data-chact=usage]')
        p.tap('[data-chpick=wallet]')
        a.balances(0,0)
        a.op('logout')
        assert p.locator('[data-card-login]').count() and not p.evaluate('AccountRoutes.active()')
        p.evaluate("window.__onBack()")
        p.wait_for_selector('#cardBackup',state='hidden')
        p.evaluate("window.__onBack()")
        p.wait_for_selector('.ch-menu')
    def packet():
        return dict(kind='text',binding=binding,model=models['text'],requestId=secrets.token_hex(16),
                    messages=[{'role':'user','content':'示例'}],tool='')
    def reject(data):
        result=a.invoke('assignedText',0,json.dumps(data))
        assert result['status']!=200
    before=(lab.source.calls,lab.meter.summary()['reservedAndSpent'])
    try:
        enter(first)
        assert not p.evaluate('!!window.Trial')
        menu()
        a.photo('16-models')
        choose('text')
        send('你好，请确认收到了消息')
        assert upstream.counts['text']==1,(a.calls,upstream.counts)
        assert '专属直连已收到这条消息' in p.inner_text('body')
        a.photo('17-dialogue')
        cfg=a.save('chat.json')['cfg']
        send('生图功能多少钱')
        assert upstream.counts==dict(text=2,image=0,video=0)
        send('帮我画一张雪山风景图')
        arts(1)
        p.wait_for_function("document.querySelector('.ld-art img').naturalWidth>0")
        a.photo('18-image-tool')
        send('生成视频：海边的日落')
        arts(2)
        a.photo('19-video-tool')
        assert upstream.counts==dict(text=4,image=1,video=1) and upstream.polls==1
        menu()
        choose('image')
        send('清晨的草地')
        arts(3)
        menu()
        choose('video')
        send('山上的云')
        arts(4)
        assert upstream.counts==dict(text=4,image=2,video=2) and upstream.polls==2
        assert len(list((a.folder/'studio').glob('*.mp4')))==2
        assert len(list((a.folder/'studio').glob('*.png')))==2
        menu()
        p.tap('[data-chpick=assignedOwn]')
        assert not p.evaluate('AccountRoutes.active()')
        assert a.save('chat.json')['cfg']==cfg
        print('PASS dedicated model picker -> send -> text, structured image/video tools and two explicit modes, local files, own settings unchanged')
        n=upstream.counts.copy()
        reject(dict(packet(),model='mock-dialogue-2'))
        reject(dict(packet(),origin='https://not-a-service.invalid'))
        reject(dict(packet(),kind='video'))
        assert a.invoke('assignedList',0,'',False)['status']==403
        assert a.invoke('assignedList',0,'')['active']
        for fault in ('redirect','error','echo'):
            upstream.fault=fault
            reject(packet())
        upstream.fault=''
        assert n==upstream.counts
        original=packet()
        assert a.invoke('assignedText',0,json.dumps(original))['status']==200
        reject(original)
        assert upstream.counts['text']==5
        assert all(b'fixture_' not in f.read_bytes() for f in a.folder.rglob('*') if f.is_file())
        assert not p.evaluate("JSON.stringify(localStorage).includes('fixture_')||document.documentElement.innerHTML.includes('fixture_')")
        print('PASS foreground gate, fixed model + host, redirect refused, provider error/echo redacted, request replay blocked')
        logout()
        enter(other)
        menu(0)
        a.photo('20-plain')
        assert a.invoke('assignedList',0,'')['active'] is False
        reject(packet())
        assert upstream.counts['text']==5
        p.tap('.ch-sub [data-chact=close]')
        logout()
        enter(first)
        menu()
        choose('text')
        old=binding
        binding=service.bind(owner,binding,'qa-text',ORIGIN,{'text':'mock-dialogue-2'},10)['current']['binding']
        send('这条不应送到新模型')
        assert upstream.counts['text']==5 and '重新选择' in p.inner_text('.ch-ttl')
        reject(dict(packet(),binding=old))
        menu(1)
        choose('text')
        send('你好')
        assert upstream.counts['text']==6
        send('生成视频：海上的云')
        assert upstream.counts['text']==6 and upstream.counts['video']==2
        upstream.signal=threading.Event()
        upstream.pause=threading.Event()
        def revoke():
            if upstream.signal.wait(5):
                service.remove(owner,binding)
            upstream.pause.set()
        changes=threading.Thread(target=revoke)
        changes.start()
        send('在途撤回')
        changes.join(8)
        assert not changes.is_alive() and '重新选择' in p.inner_text('.ch-ttl')
        assert not service.describe(owner)['current']
        a.photo('21-unbound')
        lab.vault.revoke(first['account'])
        assert a.invoke('assignedList',0,'')['status']==401
        assert a.invoke('assignedList',0,'')['status']==401
        assert (lab.source.calls,lab.meter.summary()['reservedAndSpent'])==before
        assert not any(op in a.calls for op in ('pulse','profileUpload','upload','pointUse'))
        print('PASS account switch, missing route, rotation, no unassigned fallback, in-flight revocation, logout, zero wallet or upstream relay impact')
    finally:
        if upstream.pause:upstream.pause.set()
        a.close()


def exercise(opts,work,apk,stack):
    cp=compile_driver(work,opts.android,opts.json_jar)
    cert=opts.private_dir/'local-public.pem'
    route,visited=pages(apk,work,cert)
    points=Points(initialize(work/'state'))
    tls=tls_context(cert,opts.private_dir/'local-server.key')
    if opts.screens:opts.screens.mkdir(parents=True,exist_ok=True)

    class Desktop(UI['App']):
        def __init__(self,*args,**kwargs):
            folder=Path(tempfile.mkdtemp(dir=work))
            self.folder=folder
            self.bridge=subprocess.Popen(['java','-cp',cp,'app.modelhub.PointsBridgeTest',folder,work],
                                         stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                         text=True,encoding='utf-8')
            stack.callback(self.shutdown)
            assert self.invoke('points',0,'',False)==dict(status=403,error='points_unavailable')
            assert self.invoke('points',0,'')==dict(status=401,error='session_expired')
            def serve(req):
                url=urlsplit(req.request.url)
                if url.netloc!='studio.lingda.invalid':
                    return route(req)
                if not re.fullmatch(r'/[0-9a-f-]{36}[.](mp4|png)',url.path):
                    return req.abort()
                file=self.folder/'studio'/url.path[1:]
                if not file.is_file():return req.abort()
                if url.query=='cover=1':return req.fulfill(path=ROOT/'web/assets/icon.png')
                return req.fulfill(path=file,content_type='video/mp4' if file.suffix=='.mp4' else 'image/png')
            super().__init__(*args,web_handler=serve,assigned=True,**kwargs)

        def invoke(self,name,n,body,active=True):
            request=dict(action=name,version=n,body=body,foreground=active)
            self.bridge.stdin.write(json.dumps(request)+'\n')
            self.bridge.stdin.flush()
            line=self.bridge.stdout.readline()
            if not line:raise AssertionError('JVM bridge closed unexpectedly')
            result=json.loads(line)
            assert not {'credential','token','password','origin'}.intersection(result) and 'fixture_' not in json.dumps(result)
            return result

        def transport(self,action,n,body):
            self.calls.append(action)
            if self.mode=='offline':return dict(status=0,error='offline')
            if action.startswith('point') and body:
                assert set(json.loads(body)) in ({'requestId'},{'requestId','round','choice'},{'before'})
            result=self.invoke(action,n,body)
            if action in ('login','register') and result['status']==200:
                assert self.invoke('pointSign',0,'{}',False)==dict(status=403,error='points_unavailable')
                assert self.invoke('pointUse',0,'x'*2049)==dict(status=413,error='too_large')
            if self.mode=='lost-'+action:
                self.mode=''
                assert result['status']==200
                return dict(status=0,error='offline')
            return result

        def shutdown(self):
            self.bridge.stdin.close()
            try:
                if self.bridge.wait(timeout=18): raise AssertionError('JVM bridge exit failure')
            except subprocess.TimeoutExpired:
                self.bridge.kill()
                self.bridge.wait(timeout=4)
                raise
            finally:self.bridge.stdout.close()

    assigned=Assignments(points)
    upstream=stack.enter_context(running_mock(assigned.issuer_db,tls))
    with running(points.vault,port=PORT,tls=tls,points=points,assignments=assigned) as port:
        with sync_playwright() as pw:
            browser=pw.chromium.launch()
            try:
                if not opts.only_assigned:UI['test'](browser,opts.screens,port,cert,points,Desktop)
                direct_cases(browser,opts.screens,port,cert,points,assigned,upstream,Desktop)
            finally:browser.close()
    assert {'/web/index.html','/web/lab-bootstrap.js','/web/js/point-wallet.js',
            '/web/css/point-wallet.css','/web/js/card-backup.js'}<=visited
    print('PASS packaged Web entry, foreground and package gates, size check, pinned TLS, native session isolation')


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    for key in ('apk','private-dir','android','json-jar'):
        cli.add_argument('--'+key,type=Path,required=True)
    cli.add_argument('--screens',type=Path)
    cli.add_argument('--only-assigned',action='store_true')
    args=cli.parse_args()
    with tempfile.TemporaryDirectory() as folder,zipfile.ZipFile(args.apk) as package,contextlib.ExitStack() as stack:
        exercise(args,Path(folder),package,stack)
