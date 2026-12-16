"""Build a disposable, USB-only Android transfer fixture beside a local Lingda checkout.
Needs a fresh private workspace outside the repository. No release inputs, no installer.
Usage: python qa_transfer.py build --root PROJECT --tc TOOLCHAIN --work PRIVATE
       python qa_transfer.py serve --root PROJECT --work PRIVATE
"""
import shutil
import argparse,datetime,hashlib,json,os,re,runpy,sys,subprocess,tempfile,zipfile
from pathlib import Path
P=argparse.ArgumentParser()
P.add_argument('mode',choices=['build','serve'])
P.add_argument('--root',type=Path,required=True)
P.add_argument('--tc',type=Path)
P.add_argument('--signer-dir',type=Path,help='Optional existing, private transfer fixture signer only')
P.add_argument('--work',type=Path,required=True)
P.add_argument('--code',type=int,default=4,choices=range(4,100))
P.add_argument('--previous',type=Path,help='Existing private fixture root, to test a different target from V3')
opt=P.parse_args()
root,home=opt.root.resolve(),opt.work.resolve()
resources=Path(__file__).resolve().parent
if home==root or root in home.parents or home==resources:raise ValueError("private area required")
src=root/'android/src/app/modelhub'
tools=root/'tools'
base=root/'android/save-lab'
previous=opt.previous.resolve() if opt.previous else None
if previous and (root==previous or root in previous.parents or previous==home or
  not all((previous/f).is_file() for f in ('private/local-public.pem','private/local-server.key','baseline.apk'))):
 raise ValueError('Previous transfer lab required outside the project')
private=(previous or home)/'private'
patchdir=home/'patches'
target=home/'target.apk'
origin=home/'baseline.apk'
app='app.modelhub.trial.transferlab'
sys.path.insert(0,str(tools))
import apk_delta
def read(p):return p.read_text('utf-8-sig')
def call(*a,**kw):
 return subprocess.run([str(x) for x in a],check=True,**kw)
if opt.mode=='serve':
 if not target.exists() or (home/'stop').exists():raise ValueError('missing fixture or stop requested')
 # This private server process accepts only the dedicated fixture identity.
 if json.loads((patchdir/'trial-update.json').read_text())['packageName']!=app:raise ValueError("foreign source")
 apk_delta.TRIAL=app
 sys.argv=[str(tools/'update-usb-lab.py'),'--private-dir',str(private),'--dir',str(patchdir),'--test-apk',str(target),'--stop-file',str(home/'stop')]
 runpy.run_path(str(tools/'update-usb-lab.py'),run_name='__main__')
 raise SystemExit
if not opt.tc or origin.exists() or target.exists():raise ValueError("fresh build output required")
tc=opt.tc.resolve()
bt,platform=tc/'build-tools',tc/'platform-35/android.jar'
home.mkdir(exist_ok=True,parents=True)
private.mkdir(exist_ok=True,parents=True)
def tool(n):return bt/(n+'.exe' if os.name=='nt' else n)
build=runpy.run_path(str(tools/'build-card-lab.py'))
certificate=build['issue_local_cert'](private)
sign=opt.signer_dir.resolve() if opt.signer_dir else private
if opt.signer_dir and (root==sign or root in sign.parents or
        not all((sign/f).is_file() for f in ('lab-only.p12','lab-only.pass'))):
 raise ValueError('Expected an existing private fixture identity outside the project')
keystore,env=build['lab_signer'](sign)
signer=['java','-jar',bt/'lib/apksigner.jar']
def identify(f):
 badging=subprocess.check_output([tool('aapt2'),'dump','badging',f]).decode('utf-8','replace')
 fields=dict(re.findall(r"(\w+)='([^']*)'",badging.splitlines()[0]))
 assert fields['name']==app and 'split' not in fields
 assert "REQUEST_INSTALL_PACKAGES" not in badging and "INSTALL_PACKAGES" not in badging
 assert re.fullmatch(r'\d+(?:\.\d+){1,3}',fields['versionName'])
 test=subprocess.check_output([*signer,'verify','--print-certs',f]).decode()
 certs=re.findall(r'Signer #\d+ certificate SHA-256 digest: ([A-Fa-f0-9]{64})',test)
 assert len(certs)==1
 with zipfile.ZipFile(f) as z:
  assert 'assets/trial.bin' not in z.namelist() and z.read('assets/usb-update-test.pem')==certificate.read_bytes()
  assert all(not s.endswith(('.p12','.jks','.key','.pass','.keystore','.db','.sqlite')) for s in z.namelist())
 return dict(packageName=app,version=fields['versionName'],versionCode=int(fields['versionCode']),signerSha256=certs[0].lower(),
   size=f.stat().st_size,sha256=apk_delta.digest(f))
def build_all(w):
 classes=w/'classes';classes.mkdir()
 trial=w/'TrialUpdates.java'
 raw=read(src/'TrialUpdates.java')
 assert raw.count('"app.modelhub.trial"')==1
 trial.write_text(raw.replace('"app.modelhub.trial"','"'+app+'"'),'utf-8')
 host=w/'MainActivity.java'
 full=read(src/'MainActivity.java')
 start=full.rindex('@JavascriptInterface',0,full.index('public boolean updateWifi()'))
 end=full.index('\n        }',full.index('public boolean setExitUpdate(String sha,boolean deferred)'))+10
 bridge=full[start:end].replace('!studio.trial ||','!"usb".equals(source) ||').replace('studio.trial ||','trialBuild() ||')
 assert 'studio.trial' not in bridge and '!"usb".equals(source)' in bridge and 'touchWithin(10000)' in bridge
 stub=read(base/'SaveLabActivity.java')
 methods=stub[stub.index('@JavascriptInterface public String readFile'):stub.index('\n    }\n\n    @Override protected void onResume')]
 back=full[full.index('    void installFeedback('):full.rindex('    @Override',0,full.index('public void onConfigurationChanged'))]
 assert 'onExplicitExit(this)' in back and 'onBackPressed()' in back
 host.write_text(read(resources/'Host.java.in').replace('/* BACK */',back).replace('/* UPDATE_BRIDGE */',bridge).replace('/* WEB_FILES */',methods),'utf-8')
 sources=[src/(name+'.java') for name in ('UpdateInstall','ApkTransfer','ApkTransferService','ApkDelta','ApkResume','ApkGuard','Store','WebFiles','CardRestore')]
 guard=read(src/'Http.java')
 a=guard.index('public static boolean isPrivateAddress(')
 b=guard.rindex('\n    }',a,guard.index('private static final OkHttpClient CLIENT'))+6
 (w/'Http.java').write_text('package app.modelhub; public final class Http {\n'+guard[a:b]+'\n}', 'utf-8')
 call('javac','--release','8','-encoding','UTF-8','-classpath',platform,'-d',classes,host,trial,w/'Http.java',*sources)
 jar=w/'fixture.jar'
 call('jar','cf',jar,'-C',classes,'.')
 call('java','-cp',bt/'lib/d8.jar','com.android.tools.r8.D8','--lib',platform,'--min-api','28','--output',w,jar)
 manifest=resources/'AndroidManifest.xml'
 web=root/'web'
 js=read(base/'bootstrap.js')
 funcs=('updateWifi','takeUpdateOpen','updateState','checkTrialUpdate','updateRequest','updatePause','updateDiscard','setExitUpdate','installReady')
 js=js.replace('  info:',''.join('  '+x+': (...args)=>LabNative.'+x+'(...args),\n' for x in funcs)+'  info:')
 inputs={p.name:apk_delta.digest(p) for p in sources+[src/'Http.java',src/'TrialUpdates.java',src/'MainActivity.java',web/'js/update.js',web/'js/views-more.js',web/'js/app.js']}
 (home/'compiled-inputs.json').write_text(json.dumps(inputs,indent=2),'utf-8')
 if previous:
  assert previous!=home and opt.code>4
  shutil.copyfile(previous/'baseline.apk',origin)
  prior=identify(origin)
  assert prior['versionCode']==3
  with zipfile.ZipFile(origin) as z:
   assert z.getinfo('assets/constant-fixture.dat').file_size==10*1024*1024
   common=z.read('assets/constant-fixture.dat')
 else:
  common=os.urandom(10*1024*1024)
 for number,dst in ([(opt.code,target)] if previous else [(3,origin),(opt.code,target)]):
  f=w/(str(number)+'.apk');aligned=w/('aligned-'+str(number)+'.apk')
  call(tool('aapt2'),'link','-I',platform,'--manifest',manifest,'--version-code',str(number),'--version-name','1.1.8','-o',f)
  with zipfile.ZipFile(f,'a',zipfile.ZIP_DEFLATED,compresslevel=4) as z:
   z.write(w/'classes.dex','classes.dex')
   z.write(certificate,'assets/usb-update-test.pem')
   z.writestr('assets/web/lab-bootstrap.js',js)
   entry=read(web/'index.html')
   z.writestr('assets/web/index.html',entry.replace('<script src=','<script src="lab-bootstrap.js"></script>\n<script src=',1))
   for folder in ('css','js','seed','vendor','assets'):
    for p in sorted((web/folder).rglob('*')):
     if not p.is_file() or p.suffix.lower() not in ('.css','.js','.json','.png','.jpg','.svg','.webp','.woff2'):continue
     if folder=='assets' and not (p.name=='icon.png' or p.suffix in ('.woff2','.svg')):continue
     if p.is_symlink() or web not in p.resolve().parents:raise ValueError("foreign asset")
     name='assets/web/'+p.relative_to(web).as_posix()
     if p==web/'js/update.js':
      z.writestr(name,read(p).replace("'app.modelhub.trial'","'"+app+"'"))
     else:z.write(p,name)
   z.writestr('assets/constant-fixture.dat',common,zipfile.ZIP_STORED)
   z.writestr('assets/changing-fixture.dat',os.urandom(6*1024*1024),zipfile.ZIP_STORED)
  call(tool('zipalign'),'-p','-f','4',f,aligned)
  call(*signer,'sign','--ks',keystore,'--ks-key-alias','cardlab','--ks-pass','env:LINGDA_CARD_LOCAL_PASS','--v4-signing-enabled','false','--out',dst,aligned,env=env)
with tempfile.TemporaryDirectory(dir=home) as tmp:build_all(Path(tmp))
old,m=identify(origin),identify(target)
assert old['signerSha256']==m['signerSha256'] and old['versionCode']==3 and m['versionCode']==opt.code
name='delta-3-'+old['sha256'][:16]+'-'+m['sha256'][:16]+'.ldp'
patchdir.mkdir()
patch=patchdir/name
copied=apk_delta.write_patch(origin,target,patch,old['sha256'],m['sha256'])
assert 96<patch.stat().st_size<m['size'] and apk_delta.digest(origin)==old['sha256'] and apk_delta.digest(target)==m['sha256']
m.update(tag='v1.1.8',notes='隔离下载测试 · 仅测试文件，不会安装更新',publishedAt=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
 patches=[dict(format=apk_delta.FORMAT,name=name,size=patch.stat().st_size,sha256=apk_delta.digest(patch),
   fromVersion=old['version'],fromVersionCode=3,fromSize=old['size'],fromSha256=old['sha256'])])
(patchdir/'trial-update.json').write_text(json.dumps(m,indent=2,ensure_ascii=False),'utf-8')
if not previous:(private/'control.json').write_text('{"rateKiB":256}','ascii')
print('QA only',app,'reused',copied,'patch',patch.stat().st_size,'target',m['size'])
