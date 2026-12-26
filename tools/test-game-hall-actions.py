import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright
tools=Path(__file__).resolve().parent
offline=runpy.run_path(str(tools/'test-offline.py'))

def scene():
    p=offline['new_scene'](b)
    p.on('pageerror',lambda e:print(e))
    p.tap('[data-tab=game]')
    return p
def pack(n):
    p=scene()
    p.tap('[data-launch=pack]')
    p.wait_for_selector('#gpPack')
    before=p.evaluate('Game.packCounts().basic')
    p.evaluate("""n=>{
      Game.flushForUpdate();
      const save=JSON.parse(Native.readFile('game.json'));
      save.lvGift=(n+1)/2;
      sessionStorage.setItem('fixture',JSON.stringify(save));
    }""",n)
    p.add_init_script("if(sessionStorage.fixture){localStorage.setItem('game.json',sessionStorage.fixture);sessionStorage.removeItem('fixture')}")
    p.reload(wait_until='networkidle')
    p.tap('[data-tab=game]')
    p.tap('[data-launch=pack]')
    p.wait_for_timeout(550)
    p.evaluate("""()=>{
        const random=Math.random;
        try{
            Math.random=()=>0.1;
            document.querySelector('[data-lvgift]').click();
            document.querySelector('[data-lvgift]').click();
        }finally{Math.random=random}
    }""")
    assert p.evaluate('Game.packCounts().basic')==before+n+1
    p.wait_for_selector(f'#gpPack[data-size="{n}"]')
    p.wait_for_timeout(500)
    box=p.locator('#gpPack').bounding_box()
    p.mouse.move(box['x']+box['width']*.14,box['y']+20)
    p.mouse.down()
    p.mouse.move(box['x']+box['width']*.85,box['y']+20,steps=16)
    p.mouse.up()
    p.wait_for_selector('#gpOv.landed')
    assert p.evaluate("document.querySelector('#gpOv')._res.cards.length")==n
    for i in range(n):
        p.wait_for_function(f"document.querySelector('#gpProg')?.textContent==='{i+1} / {n}'")
        p.wait_for_timeout(360)
        if not p.locator('#gpOv .gp-card.settled').count():
            p.tap('#gpOv',position={'x':12,'y':40})
            p.wait_for_selector('#gpOv .gp-card.settled')
        p.tap('#gpOv',position={'x':12,'y':40})
    p.wait_for_selector('#gpOv',state='detached')
    p.reload(wait_until='networkidle')
    p.tap('[data-tab=game]')
    p.tap('[data-launch=pack]')
    assert p.evaluate('Game.packCounts().basic')==before+1
    assert p.evaluate("JSON.parse(Native.readFile('game.json')).opens")==n
    p.close()
    print('revealed, reloaded',n)
def market():
    p=scene()
    p.tap('[data-launch=tycoon]')
    p.tap('[data-ty=ftue-skip]')
    p.evaluate('Tycoon.state().gold=10000')
    p.tap('[data-ty-drawer=invest]')
    p.tap('[data-ty=order-stk][data-side=buy]')
    p.tap('[data-ty=order-stk][data-side=cancel]')
    p.tap('[data-ty=order-stk][data-side=buy]')
    qty=p.evaluate("""()=>{const s=Tycoon.state(),m=s.stocks[s.selStock];m.order.limit=1e6;s.nextStockAt=0;return m.order.qty}""")
    p.wait_for_function("!Tycoon.state().stocks[Tycoon.state().selStock].order")
    assert p.evaluate("Tycoon.state().stocks[Tycoon.state().selStock].shares")==qty
    p.tap('[data-ty=order-stk][data-side=sell]')
    p.evaluate("""()=>{const s=Tycoon.state(),m=s.stocks[s.selStock];m.order.limit=.1;s.nextStockAt=0}""")
    p.wait_for_function("!Tycoon.state().stocks[Tycoon.state().selStock].order")
    assert p.evaluate("Tycoon.state().stocks[Tycoon.state().selStock].shares")==qty//2
    p.close()
    print('market ok')
def covers():
    p=scene()
    games=['pack','tycoon','brawl','duel']
    assert p.locator('.lib-track [data-launch]').evaluate_all('els=>els.map(e=>e.dataset.launch)') == games+['neon-tide']
    assert not p.locator('[data-launch=fish],.lib-fish').count()
    assert p.evaluate('!window.FishGame && !window.FishRules')
    p.tap('[data-launch=ach]')
    p.wait_for_selector('.rc-entry .rc-cover img')
    assert p.locator('.rc-entry [data-app-game]').evaluate_all('els=>els.map(e=>e.dataset.appGame)') == games
    # Every trophy thumbnail must decode and match the corresponding library cover.
    p.wait_for_function("""() => [...document.querySelectorAll('.rc-entry .rc-cover img')]
        .every(img=>img.complete)""")
    assert p.evaluate("""games=>games.every(id=>{
        const img=document.querySelector('.rc-cover.lib-'+id+' img');
        const lib=document.querySelector('.lib-cover.lib-'+id+' img');
        return img && lib && img.src===lib.src && img.naturalWidth>0 &&
            getComputedStyle(img).mixBlendMode===getComputedStyle(lib).mixBlendMode;
    })""", games)
    print('5 local games and 4 trophy covers OK')
    p.close()
def staff():
    p=scene()
    p.tap('[data-launch=tycoon]')
    p.tap('[data-ty=ftue-skip]')
    p.tap('#tyWorldHint')
    p.tap('[data-ty=buy-shop]')
    p.evaluate("""()=>{const s=Tycoon.state();Game.collectedMap=()=>({busy:'a',taken:'a',free:'a'});s.shops.s_soy.staffIds=['busy',null];s.shops.s_mart.staffIds=['taken',null]}""")
    p.tap('[data-ty=fill-staff]')
    assert p.evaluate("""()=>{let s=Tycoon.state();return s.shops.s_soy.staffIds.join()==='busy,free'&&s.shops.s_mart.staffIds[0]==='taken'}""")
    print('staff ok')
    p.close()
def guest():
    p=scene()
    p.evaluate("""()=>{
      const asset=Core.store.asset;
      Core.store.asset=function(path){
        const cfg=asset.apply(this,arguments);
        if(path!=='web/seed/brawl.json')return cfg;
        return {...cfg,exhibition:{
          replacements:{0:{...cfg.fighters[0],name:'嘴硬食客',trait:'guest',
            perk:'首次半血时回 65 血，立即备好技能',skills:['rice'],
            comeback:{threshold:.5,heal:65,line:'真香！'}}},
          skills:{rice:{name:'再来一碗',cooldown:6,range:190,effects:[
            {kind:'dash'},{kind:'hit',power:43,push:40}]}}
        }};
      };
      const create=BrawlEngine.create;
      BrawlEngine.create=(...args)=>{window.battle=create(...args);return battle};
    }""")
    p.tap('[data-launch=brawl]')
    p.tap('[data-mode="1"]')
    p.tap('[data-pick="0"]')
    p.tap('[data-pick="1"]')
    p.tap('[data-bf=single]')
    assert '嘴硬食客' in p.inner_text('.bf-roster')
    assert p.evaluate("""()=>{while(!battle.result && battle.frame<10000)battle.step();
      return battle.result && battle.log.filter(e=>e.text.includes('真香')).length===1}""")
    p.close()
    print('guest ok')

if __name__=='__main__':
    with sync_playwright() as pw:
        b=pw.chromium.launch()
        for check in (guest,covers,staff,market,lambda:pack(3),lambda:pack(5)):
            check()
        b.close()
