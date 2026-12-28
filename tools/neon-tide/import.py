"""Rebuild only a temporary copy of the user's standalone game, then stage one offline file."""
from pathlib import Path
import argparse
import hashlib
import os
import shutil
import subprocess
import tempfile
from auto_skills import adapt

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / 'web/assets/neon-tide/index.html'


def edit(path, changes):
    text = path.read_text(encoding='utf-8')
    for old, new in changes:
        if text.count(old) != 1:
            raise ValueError(f'Unexpected upstream code in {path.name}: {old[:68]}')
        text = text.replace(old, new)
    path.write_text(text, encoding='utf-8', newline='\n')


def bundle(source, verify_only=False):
    npm = 'npm.cmd' if os.name == 'nt' else 'npm'
    original = (source / 'index.html').read_bytes()
    with tempfile.TemporaryDirectory(prefix='lingda-neon-') as tmp:
        work = Path(tmp)
        for name in ['src', 'assets', 'node_modules']:
            shutil.copytree(source/name, work/name)
        for name in ['package.json', 'build.mjs']:
            shutil.copyfile(source/name, work/name)
        (work/'studio').mkdir()
        for path in (source/'studio').glob('*test.mjs'):
            shutil.copyfile(path, work/'studio'/path.name)

        def run(*args):
            subprocess.run([npm, *args], cwd=work, check=True)

        if verify_only:
            run('test')
        run('run','build')
        html = work/'index.html'
        if html.read_bytes() != original:
            raise ValueError('Source build does not match the supplied standalone index.html')
        print('Original standalone SHA256:', hashlib.sha256(original).hexdigest(), flush=True)
        if verify_only:
            return
        src = work/'src'
        # Support WebView 91 without installing any global polyfills.
        edit(src/'ship.js', [('rings.at(-1)', 'rings[rings.length-1]')])
        edit(src/'main.js', [
            ('f.pickups.at(-1)', 'f.pickups[f.pickups.length-1]'),
            ('code.at(-1)', 'code.slice(-1)'),
            ("$('screen').inert=true", "$('screen').setAttribute('inert','')"),
            ("$('screen').inert=mode==='dock'", "$('screen').toggleAttribute('inert',mode==='dock')"),
            ("$('modalScroll').scrollTop=0;", "$('modalScroll').scrollTop=0;$('manual').scrollTop=0;"),
            ("press('auto',f.auto);", "press('auto',f.auto);$('hud').classList.toggle('cruising',f.auto);"),
            ('if(document.hidden)return;',  'if(document.hidden||hostPaused)return;'),
            ('const reduced=matchMedia', 'let hostPaused=false;\nconst reduced=matchMedia'),
            ("const a=document.createElement('a');", """if(window.TideHost){
      const reader=new FileReader();
      reader.onload=()=>TideHost.savePhoto(reader.result);
      reader.onerror=()=>toast('无法导出照片');
      reader.readAsDataURL(blob);
      return;
    }
    const a=document.createElement('a');"""),
            ("if(document.fullscreenElement)await", """if(window.TideHost){updateFull(TideHost.toggleFull());return}
    if(document.fullscreenElement)await"""),
            ("touch?'拖动旋转视角'", "touch?'拖动旋转视角 · 双指缩放'"),
            ("if(!['play','photo'].includes(mode)||drag)return;", """if(clean&&e.pointerType==='touch'){hide(false);return}
  if(!['play','photo'].includes(mode)||drag)return;"""),
            ("canvas.onpointermove=e=>{", "canvas.onpointermove=e=>{\n  if(pinching)return;"),
            ("'无法启动 3D 场景。请开启硬件加速后用新版 Edge 或 Chrome 打开。'", """'无法启动 3D 场景。请检查 Android 系统 WebView 是否支持 WebGL 2，或返回后重试。'"""),
        ])
        edit(src/'audio.js', [
            ('let ctx,master,', 'let disposed=false,ctx,master,'),
            ('const visible=()=>!document.hidden&&!away;', 'const visible=()=>!disposed&&!document.hidden&&!away;'),
            ('analyst=ctx.createAnalyser();','if(disposed){buffer=null;return}\n      analyst=ctx.createAnalyser();'),
            ('unlock,start,toggle,pause,cue,update,', """unlock,start,toggle,pause,cue,update,
    background(value){
      away=value;sync();
      if(away&&ctx&&ctx.state==='running')ctx.suspend().catch(()=>{});
    },
    dispose(){
      if(disposed)return;
      disposed=true;sync();
      if(ctx){ctx.close().catch(()=>{});buffer=null}
    },""")
        ])
        edit(src/'game.html', [
            ('按箭头转向，斜向可同时按两个方向键。提示变绿后松开。', '按住画面沿箭头拖动飞船，提示变绿后松手。'),
            ('也可按住画面拖动飞船。','长按全屏键隐藏界面，轻触画面恢复。'),
            ('按数字键或点击道具使用。','点飞行画面下方的道具使用。')
        ])
        for target, extra in [('main.js','mobile.js'),('feedback.css','mobile.css')]:
            with (src/target).open('a', encoding='utf-8', newline='\n') as f:
                f.write('\n'+(HERE/extra).read_text(encoding='utf-8')+'\n')
        run('test')
        run('run','build')
        content = adapt(html.read_bytes())
        if not all(x in content for x in (b'Permission is hereby granted', b'data:audio/', b'NeonTide', b'neon-tide.pilot.v1')):
            raise ValueError('Missing game runtime, audio, storage, or license')
        OUT.parent.mkdir(exist_ok=True, parents=True)
        OUT.write_bytes(content)
        print(f'Imported {OUT} ({len(content)} bytes, {hashlib.sha256(content).hexdigest()})')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project', type=Path)
    parser.add_argument('--verify-only',action='store_true')
    args = parser.parse_args()
    bundle(args.project.resolve(strict=True), args.verify_only)
