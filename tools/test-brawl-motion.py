"""Exercise all six rendered skills and their targets. Optional MP4 contact sheet."""
import base64
from pathlib import Path
import runpy
import subprocess
import sys

offline = runpy.run_path(str(Path(__file__).with_name("test-offline.py")))

INIT = """async () => {
  const cfg=Core.store.asset('web/seed/brawl.json');
  const portraits=await Promise.all(cfg.fighters.map(async spec=>{
    const img=new Image();
    img.src=Game.pxUrl(PX_MODELS[spec.model][1]);
    await img.decode();
    return img;
  }));
  const cv=document.createElement('canvas'),c=cv.getContext('2d');
  cv.width=960;cv.height=1056;
  const fx=BrawlMotion,seen=new Set(),skills=new Set(),targets=new Set();
  // Only the opening positions and cooldowns are prescribed. All hits and
  // feedback come from the production simulator and production renderer.
  let bouts;
  window.restart=()=>{
    bouts=cfg.fighters.map((spec,i)=>{
      const m=BrawlEngine.create(cfg,1,33+i,[i,(i+1)%6]);
      m.all.forEach((a,n)=>{
        a.x=116+128*n;a.y=191;a.next=1.86+n*.12;
        a.skills[0].next=n?5:.73;
        a.hp-=n?0:70;
      });
      return m;
    });
  };
  window.restart();
  window.renderFrame=(encode)=>{
    c.fillStyle='#101329';c.fillRect(0,0,cv.width,cv.height);
    bouts.forEach((m,i)=>{
      m.step();
      const now=m.time,actor=m.all[0],key=actor.spec.skills[0];
      c.save();c.translate(i%2*480+5,Math.floor(i/2)*352+5);
      c.beginPath();c.rect(0,0,470,342);c.clip();
      c.fillStyle='#292c53';c.fillRect(0,0,470,342);
      c.strokeStyle='#393e6a';c.lineWidth=1;
      for(let n=-400;n<500;n+=36){
        c.beginPath();c.moveTo(n,0);c.lineTo(n+342,342);c.stroke();
        c.beginPath();c.moveTo(n+342,0);c.lineTo(n,342);c.stroke();
      }
      c.fillStyle='#191e3b';c.fillRect(0,0,470,58);
      c.fillStyle='#8ff3e0';c.font='bold 25px sans-serif';c.fillText(actor.name,20,38);
      c.textAlign='right';c.fillStyle='#ffe792';c.fillText(cfg.skills[key].name,448,38);
      const rival=m.all[1],dx=Math.abs(actor.x-rival.x),dy=Math.abs(actor.y-rival.y);
      const scale=Math.min(1.9,440/(dx+88),264/(dy+92));
      c.beginPath();c.rect(0,58,470,284);c.clip();
      c.translate(235,209);c.scale(scale,scale);
      c.translate(-(actor.x+rival.x)/2,-(actor.y+rival.y)/2);
      for(const e of m.events){
        if(e.kind==='skill'&&now-e.at<.72){fx.cast(c,e,now-e.at);skills.add(e.skill);}
      }
      for(const a of m.all){
        c.fillStyle='#12142690';c.beginPath();c.ellipse(a.x,a.y+18,20,5,0,0,Math.PI*2);c.fill();
        if(a.shield){
          c.strokeStyle='#99e7ff';c.lineWidth=1.5;c.beginPath();c.arc(a.x,a.y-3,29,0,Math.PI*2);c.stroke();
        }
        fx.fighter(c,m,a,portraits[a.pick]);fx.status(c,a,now);
        c.fillStyle='#0a1225';c.fillRect(a.x-20,a.y+22,40,4);
        c.fillStyle=a.i?'#ff977e':'#6bf5e1';c.fillRect(a.x-20,a.y+22,40*a.hp/a.max,4);
      }
      for(const e of m.events){
        if(e.kind==='buff'||e.kind==='hit'||e.kind==='crit'){
          fx.response(c,m,e,now-e.at);
          if(e.skill)targets.add(e.skill);
          if(e.effect)seen.add(e.effect);
          if(e.stun)seen.add('stun');
        }
      }
      c.restore();
    });
    return {skills:skills.size,targets:targets.size,seen:Array.from(seen),
      frame:encode?cv.toDataURL('image/png').split(',')[1]:null};
  };
}"""


def run(page, path=None):
    page.evaluate(INIT)
    video = subprocess.Popen([
        'ffmpeg','-loglevel','error','-y','-f','image2pipe','-framerate','20',
        '-i','pipe:0','-an','-c:v','libx264','-crf','16','-pix_fmt','yuv420p',
        '-movflags','+faststart',str(path)
    ], stdin=subprocess.PIPE) if path else None
    try:
        for tick in range(75):
            result = page.evaluate("encode=>renderFrame(encode)", bool(video) or tick == 29)
            if tick == 29:
                sample = result["frame"]
            if video:
                video.stdin.write(base64.b64decode(result["frame"]))
    finally:
        if video:
            video.stdin.close()
            assert video.wait() == 0
    assert result["skills"] == result["targets"] == 6, result["skills"]
    assert {'shield','heal','stun'} <= set(result["seen"])
    page.evaluate("restart()")
    page.evaluate("()=>{for(let i=0;i<29;i++)renderFrame(false)}")
    assert page.evaluate("renderFrame(true).frame") == sample
    print("Six skill casts and target reactions rendered, shield, heal, stun and identical replay frame OK")


if __name__ == "__main__":
    with offline["sync_playwright"]() as pl:
        browser=pl.chromium.launch(headless=True)
        run(offline["new_scene"](browser), sys.argv[1] if len(sys.argv)>1 else None)
        browser.close()
