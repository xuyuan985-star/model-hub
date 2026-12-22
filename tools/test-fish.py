"""Offline game simulation and touch tests with a fresh, isolated user profile."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def simulate(page):
    page.evaluate("""() => {
        const F=FishRules
        function ok(v,what){if(!v)throw Error(what)}
        const initial=seed=>({v:5,seed,moves:[]})
        for(let seed=0;seed<256;seed++){
            const record=initial(seed),s=F.replay(record)
            function play(cmd){ok(F.apply(s,cmd),cmd); record.moves.push(cmd)}
            ok(new Set(s.queue.map(g=>g.id)).size===15,'all portraits')
            ok(new Set(s.queue.slice(0,3).map(g=>g.room)).size===3,'first rooms')
            for(let d=1;d<=14;d++){
                ok(s.day===d && s.phase==='day','day')
                if(d<=10)play('tv')
                ok(!F.apply(s,'tv'),'no double broadcast')
                if(d===1){
                    play('supply:1')
                    ok(!F.apply(s,'supply:1')&&!F.apply(s,'use:1'),'limits')
                    play('use:0')
                    ok(s.energy===4,'coffee')
                }
                play('sleep')
                while(s.phase==='night'){
                    const g=s.queue[s.next]
                    ok(!F.apply(s,'press'),'no early pressure')
                    play('ask')
                    ok(!F.apply(s,'ask'),'duplicate')
                    play('press')
                    ok(!F.apply(s,'press'),'no duplicate pressure')
                    ok(!g.checked,'door clue independent of inspection')
                    play(g.fake?'deny':'allow:'+g.room)
                }
                if(d<14){ok(s.phase==='dawn','dawn');play('wake')}
                ok(JSON.stringify(F.replay(record))===JSON.stringify(s),'replay')
                ok(F.rooms.every((_,k)=>F.inRoom(s,k).length<=F.seats),'capacity')
            }
            ok(s.result==='clear'&&!F.apply(s,'sleep'),'end')
        }
        const swaps=['sleep','allow','allow','allow',...Array(5).fill(['wake','sleep','deny']).flat(),'wake','sleep','swap']
        const oldRooms=F.replay({v:2,seed:0,moves:swaps})
        ok(oldRooms.queue[2].status==='out'&&oldRooms.queue[8].status==='in','old replacement')
        const migrated=F.replay({v:3,seed:0,moves:swaps.concat('wake','sleep','allow:2')})
        ok(migrated.queue[2].status==='out'&&migrated.queue[9].room===2,'migration')
        for(let k=0;k<F.rooms.length;k++){
            const moves=['sleep','allow:'+k,'allow:'+k,'allow:'+k,'wake','sleep']
            const s=F.replay({v:5,seed:80,moves})
            ok(F.inRoom(s,k).length===3,'shared room')
            const before=JSON.stringify(s)
            for(const cmd of ['allow:'+k,'allow:6','allow:-1','swap'])
                ok(!F.apply(s,cmd)&&JSON.stringify(s)===before,'must not evict '+cmd)
            ok(F.apply(s,'allow:'+((k+1)%F.rooms.length)),'alternative room')
        }
        const old=F.replay({v:1,seed:80,moves:['tv','sleep','ask','allow','allow','allow','tv','inspect:0:1']})
        ok(old.phase==='day'&&old.day===2&&old.energy===2&&old.queue[0].checked===3,'old save')
        const legacy=JSON.stringify(old)
        for(const cmd of ['rooms:00','rooms:666','rooms:0123'])
            ok(!F.apply(old,cmd)&&JSON.stringify(old)===legacy,'invalid room change')
        ok(F.apply(old,'rooms:222')&&F.inRoom(old,2).length===3&&old.energy===2&&old.queue[0].checked===3,'move')
        const many=F.replay({v:3,seed:0,moves:['sleep','allow','allow','allow','wake','sleep','allow','wake','sleep','allow','wake']})
        ok(F.residents(many).length===4&&!F.apply(many,'rooms:1111'),'no crowding')
        const deferred=F.replay({v:2,seed:80,moves:['tv','sleep','allow','allow','allow','wake']})
        const good=deferred.queue.findIndex(g=>!g.fake)
        ok(F.apply(deferred,'remove:'+good)&&deferred.sanity===4,'deferred')
        ok(F.apply(deferred,'sleep')&&F.apply(deferred,'deny')&&deferred.sanity===3,'resolve mistake')
        ok(deferred.phase==='dawn'&&F.apply(deferred,'wake')&&!F.apply(deferred,'wake'),'single settlement')
        let overlap=false
        for(let seed=0;seed<160;seed++){
            let s=F.replay(initial(seed)),c=s.queue.find(g=>g.id===2)
            ok(c.fake===!!(c.flags&4),'Claude')
            overlap=overlap||s.queue.some(g=>!g.fake&&(g.flags&1))&&s.queue.some(g=>g.fake&&!(g.flags&1))
        }
        ok(overlap,'ambiguous evidence')
        const empty=F.replay(initial(8))
        for(const cmd of ['sleep','deny','deny','deny'])ok(F.apply(empty,cmd),cmd)
        ok(empty.result==='alone','empty')
        const s=F.replay(initial(80))
        for(const cmd of ['tv','sleep','allow','allow','allow','wake','tv','inspect:0:0'])ok(F.apply(s,cmd),cmd)
        ok(!F.apply(s,'inspect:0:0')&&!F.apply(s,'inspect:1:10')&&s.energy===2,'checks')
        ok(F.apply(s,'use:1')&&s.energy===3,'energy')
        ok(F.apply(s,'send:0')&&!F.apply(s,'send:1'),'single letter')
        const night=F.replay(initial(28))
        for(const cmd of ['sleep','allow','allow','allow','wake','sleep'])ok(F.apply(night,cmd),cmd)
        night.queue[3].fake=true
        const fed=JSON.parse(JSON.stringify(night));fed.fed=true
        ok(F.apply(fed,'allow')&&fed.day===3&&!fed.queue.some(g=>g.status==='lost')
            &&fed.queue.filter(g=>g.status==='taken').length===1,'cat and day 3 collection')
        ok(F.apply(night,'allow')&&F.residents(night).length===3&&night.result==='overrun','two fakes')
    }""")


def full_body(pg):
    # Exercise the actual texture decoder, with its own mount to leave the game alone.
    pg.evaluate("""async () => {
        const target=document.createElement('div')
        target.hidden=true
        document.body.appendChild(target)
        try{
            for(const mood of ['neutral','masking','sly','proud','angry','joy']){
                for(const [role] of FishContent.roles){
                    target.replaceChildren()
                    FishLens.mount(target,role,mood)
                    let canvas
                    for(let i=0;i<240 && !canvas;i++){
                        await new Promise(resolve=>setTimeout(resolve,10))
                        canvas=target.querySelector('canvas[data-pose="'+mood+'"]')
                    }
                    if(!canvas)throw Error('missing '+role+' '+mood)
                    if(mood==='neutral' && canvas.dataset.sampling!=='native')
                        throw Error('incorrect sampling '+role)
                    const {width:w,height:h}=canvas
                    const a=canvas.getContext('2d').getImageData(0,0,w,h).data
                    let top=h,bottom=0,bright=0
                    for(let k=3;k<a.length;k+=4)if(a[k]>150){
                        if(a[k-2]>96)bright++
                        const y=Math.floor(k/(w*4))
                        top=Math.min(top,y)
                        bottom=Math.max(bottom,y)
                    }
                    if(top<h*.02 || bottom>=h*.98 || bottom-top<h*.8 || bright<w*h*.01)
                        throw Error('framing '+role+' '+mood+' '+top+' '+bottom)
                }
            }
        }finally{target.remove()}
    }""")
    print('PASS · full-length framing for 15 visitors × 6 poses')


def hd_door(browser):
    pg=browser.new_page(viewport={'width':360,'height':803},device_scale_factor=3,
                        reduced_motion='reduce',is_mobile=True,has_touch=True)
    pg.route('**/*',offline['local_only'])
    pg.route('**/assets/tide/hall.js',lambda route:route.abort())
    pg.add_init_script(offline['SHIM'])
    pg.goto('https://app.test/web/index.html',wait_until='networkidle')
    pg.tap('[data-tab=game]')
    pg.tap('[data-move="-1"]')
    pg.wait_for_function("document.querySelector('[data-launch=fish]').ariaCurrent==='true'")
    pg.tap('[data-start]')
    pg.set_viewport_size({'width':803,'height':360})
    def tap(cmd):
        pg.tap('[data-fish-action="'+cmd+'"]')
    def wait_frame(h):
        pg.wait_for_function("""h=>{
            const el=document.querySelector('.fy-image')
            const c=el.querySelector('canvas')
            return c && c.height===Math.round(h*1.21) && c.dataset.pose===el.dataset.mood
                && c.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom*1.18
        }""",arg=h,timeout=7000)
        return pg.get_attribute('.fy-image canvas','data-sampling')
    for cmd in ['new','sleep','ok','look']:
        tap(cmd)
    assert wait_frame(1080)=='native'
    tap('choices')
    tap('ask')
    mode=wait_frame(1080)
    assert mode in ('x2','canvas')
    pg.evaluate("window.askFrame=document.querySelector('.fy-image canvas')")
    tap('allow')
    assert wait_frame(1080)==mode
    tap('cancel')
    assert pg.evaluate("document.querySelector('.fy-image canvas')===window.askFrame")
    pg.set_viewport_size({'width':960,'height':480})
    assert wait_frame(1440)==mode
    # Simulate a device without the optional GPU path.
    pg.evaluate('FishUpscale.clear();window.FishUpscale=null')
    tap('press')
    assert wait_frame(1440)=='canvas'
    pg.close()
    print('PASS · 3x DPR, 1080p → 1440p, cancelled action, CPU fallback, sampling',mode)


def seated_cast(pg):
    # Five first-night queues cover the entire cast and their indoor actions.
    pg.set_viewport_size({'width':568,'height':320})
    seen=set()
    for room,seed in enumerate([0,1,19,53,1141]):
        expected=pg.evaluate("""([room,seed])=>{
            const current={v:5,seed,moves:['sleep',...Array(3).fill('allow:'+room),'wake']}
            Native.writeFile('fish.json',JSON.stringify({v:1,current,tea:null,sound:false}))
            return FishRules.inRoom(FishRules.replay(current),room).map(g=>FishContent.roles[g.id][1])
        }""",[room,seed])
        pg.tap('[data-start]')
        for cmd in ['resume','go:rooms','go:room-'+str(room)]:
            pg.tap('[data-fish-action="'+cmd+'"]')
        pg.wait_for_function("""() => [...document.querySelectorAll('.fy-cut img')]
            .every(i=>i.complete&&i.naturalWidth>0)""")
        assert pg.locator('.fy-sitter b').all_text_contents()==expected
        seen.update(expected)
        for i,name in enumerate(expected):
            pg.tap('[data-fish-action="go:person-'+str(i)+'"]')
            pg.wait_for_selector('.fy-standing canvas')
            assert pg.inner_text('.fy-person h2')==name
            assert pg.evaluate('window.__onBack()')
        for _ in range(4):
            assert pg.evaluate('window.__onBack()')
    assert len(seen)==15
    print('PASS · all 15 residents, character selection and return')


def indoor_scenes(pg):
    # Exercise real room markup and hit targets, without modifying a device save.
    for seed in (333, 5557, 844):
        for k in range(5):
            pg.evaluate("""([seed,k])=>{
                const current={v:5,seed,moves:['sleep',...Array(3).fill('allow:'+k),'wake']}
                Native.writeFile('fish.json',JSON.stringify({v:1,current,tea:null,sound:false}))
            }""",[seed,k])
            before=pg.evaluate("Native.readFile('fish.json')")
            pg.tap('[data-start]')
            for cmd in ['resume','go:rooms','go:room-'+str(k)]:
                pg.tap('[data-fish-action="'+cmd+'"]')
            pg.wait_for_function("""() => {
                const all=[...document.querySelectorAll('.fy-sitter')]
                return all.length===3 && all.every(b=>b.querySelector('img')?.naturalWidth||b.querySelector('canvas'))
            }""")
            assert pg.locator('.fy-resting').count()==int(k==1)
            assert pg.locator('.fy-seated').count()==[2,1,0,0,0][k]
            assert pg.locator('.fy-wheel').count()==int(seed==844)
            assert pg.evaluate("""() => [...document.querySelectorAll('.fy-sitter')].every(b=>{
                const r=b.getBoundingClientRect(),l=b.querySelector('b').getBoundingClientRect()
                return r.width>40 && r.height>40 && r.top>=40 && r.right<=innerWidth && r.left>=0
                    && l.top>=40 && l.bottom<=innerHeight && l.left>=0 && l.right<=innerWidth
                    && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===b
            })"""), (seed,k)
            if seed==333 and k in [0,2]:
                labels=pg.locator('.fy-sitter').evaluate_all("els=>els.map(e=>e.getAttribute('aria-label'))")
                assert labels==['DeepSeek · 吃白米饭','Qwen · 喝珍珠奶茶','Claude · 翻阅厚书']
            if k==1:
                who=pg.inner_text('.fy-resting b')
                assert who=={333:'Claude',5557:'Llama',844:'Gemini'}[seed]
                pg.tap('.fy-resting')
                assert pg.inner_text('.fy-person h2')==who
                assert pg.evaluate('window.__onBack()')
            if k==4:
                assert not pg.locator('.fy-sitter img[src$="favorites.png"]').count()
            for _ in range(4):
                assert pg.evaluate('window.__onBack()')
            assert before==pg.evaluate("Native.readFile('fish.json')")
    print('PASS · indoor placement, sofa, bed, wheelchair, activities and unchanged saves')


def legacy_room_change(pg):
    # The last move of an older record may itself be an arrangement. A new
    # layout must not replace that move across the five-room migration boundary.
    pg.set_viewport_size(dict(width=720,height=360))
    original=pg.evaluate("""() => {
        const slot={v:1,sound:false,current:{v:4,seed:80,moves:[
            'tv','sleep','allow:3','allow:4','allow:5','wake','inspect:0:0','rooms:345'
        ]}}
        slot.tea=slot.current
        Native.writeFile('fish.json',JSON.stringify(slot))
        return slot
    }""")

    def tap(key):
        pg.tap('[data-fish-action="'+key+'"]')

    def reopen():
        pg.tap('[data-tab=game]')
        pg.tap('[data-move="-1"]')
        pg.wait_for_function("document.querySelector('[data-launch=fish]').ariaCurrent==='true'")
        pg.tap('[data-start]')
        tap('resume')
        tap('go:rooms')
        tap('go:room-0')

    def saved():
        return pg.evaluate("JSON.parse(Native.readFile('fish.json'))")

    reopen()
    assert saved()==original and pg.locator('.fy-sitter').count()==1
    tap('arrange')
    tap('guest:1')
    tap('ok')
    tap('arrange-ok')
    changed=saved()
    assert changed['current']['v']==5 and changed['current']['roomLegacy']==8
    assert changed['current']['moves']==original['current']['moves']+['rooms:004']
    assert changed['tea']==original['tea']
    pg.reload(wait_until='networkidle')
    reopen()
    assert pg.locator('.fy-sitter').count()==2 and saved()==changed
    tap('go:person-0')
    assert pg.is_visible('[data-fish-action="go:detail-0-0"]')
    print('PASS · old hallway residents, first rearrangement, tea, evidence and reload')


def television(pg, out=None):
    """A fresh profile on day nine cannot collect earlier broadcasts by opening the TV."""
    def tap(action):
        pg.tap('[data-fish-action="'+action+'"]')

    def launch():
        pg.tap('[data-tab=game]')
        pg.tap('[data-move="-1"]')
        pg.wait_for_function("document.querySelector('[data-launch=fish]').ariaCurrent==='true'")
        pg.tap('[data-start]')

    def photo(name):
        if out:
            pg.wait_for_timeout(400)
            pg.screenshot(path=out/(name+'-'+str(pg.viewport_size['width'])+'.png'))

    def enter():
        tap('resume')
        tap('go:rooms')
        tap('go:room-'+str(room))
        tap('go:person-'+str(index))

    def checks():
        return sorted(pg.locator('.fy-checks button').evaluate_all(
            "buttons=>buttons.map(b=>Number(b.dataset.fishAction.split(':').pop()))"))

    launch()
    tap('new')
    tap('go:tv')
    assert '看脸' in pg.inner_text('.fy-list') and pg.locator('.fy-list li').count()==1
    photo('tv-first')
    index,room=pg.evaluate("""() => {
        const F=FishRules, slot=JSON.parse(Native.readFile('fish.json'))
        slot.current={v:5,seed:0,moves:['tv']}
        const s=F.replay(slot.current)
        function play(cmd){
            if(!F.apply(s,cmd))throw Error(cmd)
            slot.current.moves.push(cmd)
        }
        while(s.day<9){
            play('sleep')
            while(s.phase==='night'){
                const g=s.queue[s.next]
                play(g.fake?'deny':'allow:'+g.room)
            }
            play('wake')
        }
        const i=s.queue.findIndex(g=>g.status==='in')
        Native.writeFile('fish.json',JSON.stringify(slot))
        return [i,s.queue[i].room]
    }""")
    pg.reload(wait_until='networkidle')
    launch()
    enter()
    assert checks()==[0] and '通用查验' not in pg.inner_text('.fy-tests')
    photo('before-tv')
    tap('go:tv')
    assert '指甲' in pg.inner_text('.fy-list') and pg.inner_text('.fy-list').count('未收看')==7
    assert not pg.locator('[data-fish-action="replay:10"]').count()
    photo('tv-ninth')
    assert pg.evaluate('window.__onBack()')
    assert checks()==[0,8]
    tap('go:tv')
    tap('replay:5')
    assert '脚' in pg.inner_text('.fy-list') and pg.inner_text('.fy-list').count('未收看')==6
    photo('tv-replay')
    assert pg.evaluate('window.__onBack()')
    assert checks()==[0,4,8]
    pg.reload(wait_until='networkidle')
    launch()
    enter()
    assert checks()==[0,4,8]
    photo('after-tv')
    print('PASS · day 1, missed broadcasts, day 9, replay of day 5 and reload',pg.viewport_size)


def controls(pg,width=360,height=760):
    errors=[]
    pg.on('pageerror',lambda e:errors.append(str(e)))
    def tap(name):
        pg.tap('[data-fish-action="'+name+'"]')
    def back():
        assert pg.evaluate('window.__onBack()')
    def launch():
        pg.tap('[data-tab=game]')
        pg.tap('[data-move="-1"]')
        pg.wait_for_function("document.querySelector('[data-launch=fish]').ariaCurrent==='true'")
        pg.tap('[data-start]')
        pg.wait_for_selector('#fishGame[open]')
    def save():
        return pg.evaluate("JSON.parse(Native.readFile('fish.json'))")

    # Use a full reward timer in the isolated gacha profile. Its normal 15s auto-save
    # can otherwise change game.json while the slower GPU checks are running.
    pg.add_init_script("""if(!sessionStorage.getItem('fishClockSet')){
        const data=JSON.parse(localStorage.getItem('game.json')||'{}')
        localStorage.setItem('game.json', JSON.stringify({...data,timeAcc:0,timePending:6}))
        sessionStorage.setItem('fishClockSet','1')
    }""")
    pg.reload(wait_until='networkidle')
    pg.evaluate('Game.flushForUpdate()')
    assert pg.evaluate("JSON.parse(Native.readFile('game.json')).timePending") == 6
    simulate(pg)
    launch()
    def other_games():
        return pg.evaluate("['game.json','tycoon.json','duel.json'].map(k=>Native.readFile(k))")
    other=other_games()
    for w,h in [(320,568),(360,803),(390,844),(790,420)]:
        pg.set_viewport_size({'width':w,'height':h})
        assert pg.evaluate("""() => {
            const b=document.querySelector('.fy-body')
            return b.scrollWidth===Math.max(innerWidth,innerHeight) && b.scrollHeight<=b.clientHeight+1
        }""")
    pg.set_viewport_size({'width':height,'height':width})
    tap('go:help')
    back()
    tap('new')
    tap('go:tv')
    assert pg.locator('.fy-list li').count()==1
    back()
    tap('go:radio')
    pg.locator('#fyDial').fill('963')
    assert '轮廓' in pg.inner_text('#fySignal')
    back()
    tap('go:phone')
    tap('supply:0')
    assert pg.is_disabled('[data-fish-action="supply:1"]')
    back()
    tap('go:fridge')
    tap('use:3')
    saved=save()['tea']
    back()
    tap('sleep')
    back()
    assert pg.locator('.fy-room').count()==1
    tap('sleep')
    tap('ok')
    tap('look')
    pg.wait_for_selector('.fy-image canvas[data-pose="neutral"]')
    if width==320:
        full_body(pg)
    assert pg.inner_text('.fy-dialogue').strip()
    assert not pg.locator('.fy-decide').count()
    pg.tap('.fy-dialogue')
    tap('ask')
    first=pg.inner_text('.fy-dialogue b')
    def pose():
        mood=pg.get_attribute('.fy-image','data-mood')
        pg.wait_for_selector('.fy-image canvas[data-pose="'+mood+'"]')
        return mood
    asked=pose()
    assert asked in ['masking','angry','sly']
    tap('press')
    pressed=pose()
    assert pressed in ['masking','angry','sly','proud'] and pressed!=asked
    before=save()
    tap('deny')
    assert pose()=='angry'
    assert pg.evaluate("""document.querySelector('.fy-image canvas').getBoundingClientRect().right <
                          document.querySelector('.fy-confirm>div').getBoundingClientRect().left""")
    back()
    assert pose()==pressed and before==save()
    pg.tap('[data-fish-action^="go:sheet-"]')
    pg.tap('.fy-sheet')
    pg.wait_for_selector('.ld-photo.ld-loaded')
    back()
    back()
    assert pg.inner_text('.fy-dialogue b')==first
    snapshot=save()
    # The base app flushes its own game.json on pagehide, even in an empty profile.
    assert other_games()==other
    pg.reload(wait_until='networkidle')
    launch()
    other=other_games()
    tap('resume')
    assert pg.inner_text('.fy-dialogue b')==first and snapshot==save()
    assert pose()==pressed
    for i in range(3):
        if i:
            tap('look')
            tap('choices')
        before=save()
        tap('allow')
        assert pose() in ['joy','proud']
        assert pg.locator('.fy-allot .fw-target').count()==5
        assert not pg.locator('.fy-pick,[data-fish-action="place:5"]').count()
        tap('place:0')
        assert pg.get_attribute('[data-fish-action="place:0"]','aria-pressed')=='true'
        assert before==save()
        if i==0:
            back()
            assert before==save()
            tap('allow')
            tap('place:0')
        tap('ok')
        assert save()['current']['moves'][-1]=='allow:0'
    assert pg.locator('.fy-dawn').count()==1
    tap('wake')
    tap('go:tv')
    back()
    tap('go:rooms')
    assert pg.locator('.fw-scene .fw-target').count()==5
    assert '3 / 3' in pg.inner_text('[data-fish-action="go:room-0"]')
    for k in range(4,0,-1):
        tap('go:room-'+str(k))
        pg.wait_for_selector('.fy-vacant')
        assert not pg.locator('.fy-sitter').count()
        if k==1:
            before=save()
            for attempt in range(2):
                tap('arrange')
                assert pg.is_disabled('[data-fish-action="ok"]')
                for idx in range(3):
                    tap('guest:'+str(idx))
                tap('ok')
                assert pg.locator('.fy-sitter:disabled').count()==3 and save()==before
                if not attempt:
                    back()
                    assert pg.locator('.fy-vacant').count()==1 and save()==before
            tap('arrange-ok')
            assert save()['current']['moves'][-1]=='rooms:111'
            assert save()['tea']==before['tea']
        back()
    tap('go:room-0')
    tap('arrange')
    for idx in range(3):
        tap('guest:'+str(idx))
    tap('ok')
    tap('arrange-ok')
    assert save()['current']['moves'][-1]=='rooms:000'
    assert save()['current']['moves'][-2]!='rooms:111'
    assert not pg.locator('[data-fish-action="arrange"]').count()
    assert pg.evaluate("FishRules.replay(JSON.parse(Native.readFile('fish.json')).current).energy") == 3
    pg.wait_for_function("""() => {
        const images=[...document.querySelectorAll('.fy-cut img')]
        return images.length===4 && images.every(i=>i.complete&&i.naturalWidth>0)
    }""")
    assert pg.evaluate("""() => {
        const seats=[...document.querySelectorAll('.fy-sitter')].map(b=>b.getBoundingClientRect()).sort((a,b)=>a.left-b.left)
        return document.querySelectorAll('.fy-seated').length===2 && seats.length===3 &&
            seats.every((r,i)=>r.width>44 && r.height>110 && r.top>40
            && r.bottom<innerHeight && r.left>=0 && r.right<innerWidth && (!i||r.left>=seats[i-1].right-2))
    }""")
    tap('go:person-0')
    pg.wait_for_selector('.fy-standing canvas')
    assert pg.evaluate("document.querySelector('.fy-standing canvas').getBoundingClientRect().bottom<=innerHeight")
    assert pg.locator('.fy-tests .fy-checks button').count()==2
    assert '通用查验' not in pg.inner_text('.fy-tests')
    for j in range(2,10):
        assert not pg.locator('[data-fish-action="inspect:0:'+str(j)+'"]').count()
    tap('inspect:0:1')
    assert pg.evaluate("""() => new Set([...document.querySelectorAll('.fy-specimen .fy-crop img')]
                                  .map(image=>image.src)).size===1""")
    tap('compare')
    back()
    inspected=save()
    tap('go:detail-0-1')
    assert save()==inspected
    tap('remove:0')
    tap('cancel')
    back()
    back()
    assert pg.locator('.fy-sitter').count()==3
    back()
    back()
    tap('sleep')
    tap('ok')
    tap('look')
    tap('choices')
    tap('allow')
    assert pg.is_disabled('[data-fish-action="place:0"]')
    tap('cancel')
    tap('deny')
    tap('ok')
    assert '应急中心' in pg.inner_text('.fy-dawn')
    dawn=save()
    back()
    tap('resume')
    assert save()==dawn
    tap('wake')
    tap('go:rooms')
    tap('go:room-0')
    assert pg.locator('.fy-sitter').count()==2
    tap('go:person-1')
    tap('send:1')
    tap('ok')
    assert pg.locator('.fy-sitter').count()==1
    back()
    back()
    back()
    tap('restore')
    tap('ok')
    assert save()['current']==saved
    tap('sleep')
    tap('ok')
    for _ in range(3):
        tap('look')
        tap('choices')
        tap('deny')
        tap('ok')
    assert '孤立无援' in pg.inner_text('.fy-panel')
    back()
    back()
    assert not pg.locator('#fishGame').count()
    assert pg.locator('[data-launch=fish][aria-current=true]').count()==1
    assert other_games()==other
    pg.evaluate("Native.writeFile('fish.json','invalid')")
    pg.tap('[data-start]')
    pg.locator('#fishGame').get_by_text('保留原文件', exact=False).wait_for()
    assert pg.evaluate("Native.readFile('fish.json')")=='invalid'
    back()
    if width==320:
        seated_cast(pg)
        indoor_scenes(pg)
    assert not errors,errors
    print('PASS · 256 full runs, guest checks, pressure, food, tea, 4 sizes, portraits, reload and isolation')


if __name__=='__main__':
    if not offline['HAS_FISH']:
        print('SKIP fish requires the optional local illustrations')
        raise SystemExit(0)
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        hd_door(browser)
        migrated=offline['illustrated_scene'](browser)
        legacy_room_change(migrated)
        migrated.close()
        for w,h in [(320,568),(390,844)]:
            page=offline['illustrated_scene'](browser)
            controls(page,w,h)
            page.close()
            page=offline['illustrated_scene'](browser)
            page.set_viewport_size({'width':h,'height':w})
            television(page)
            print('PASS · two nights, morning consequences and isolation ending',w,h)
            page.close()
        browser.close()
