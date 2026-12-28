"""Apply the Android skill rules to the pinned, self-contained mobile build."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / 'web/assets/neon-tide/index.html'
START = '/* tide-auto:begin */'
END = '/* tide-auto:end */'
CSS_START = '/* tide-status:begin */'
CSS_END = '/* tide-status:end */'


def adapt(content: bytes) -> bytes:
    text = content.decode('utf-8')
    script = (HERE / 'auto-skills.js').read_text(encoding='utf-8').strip()
    block = START + '\n' + script + '\n' + END
    style = (HERE / 'auto-skills.css').read_text(encoding='utf-8').strip()
    css = CSS_START + '\n' + style + '\n' + CSS_END

    def once(old, new):
        nonlocal text
        if text.count(old) != 1:
            raise ValueError(f'Unexpected Neon Tide build near {old[:80]!r}')
        text = text.replace(old, new)

    def section(start, stop, value):
        if text.count(start) != 1 or text.count(stop) != 1:
            raise ValueError(f'Unexpected Neon Tide section {start!r} .. {stop!r}')
        once(text[text.index(start):text.index(stop, text.index(start))], value)

    # Iterating on the readable flight policy needs no npm project. For a
    # different upstream build all hooks below must match before we write.
    if START in text:
        section(START, END, block[:-len(END)])
        section(CSS_START, CSS_END, css[:-len(CSS_END)])
        return text.encode('utf-8')

    once('castSkill(){if(!this.showGates||this.crashed||this.auto||this.cooldown>0)',
         'castSkill(){if(!this.showGates||this.crashed||this.cooldown>0)')
    once('this.auto&&(this.skillTime||this.skillFX)&&this.cancelSkill(),', '')
    once('Z.auto=!Z.auto,Z.auto&&Z.cancelSkill(),To()', 'Z.auto=!Z.auto,To()')
    once('let m=Ri(this.obstacleIndex,this.seed),D=this.hullScale',
         'let m=Ri(this.obstacleIndex,this.seed);tideApproach(this,m,i);let D=this.hullScale')
    once('let v=hu(m,{d:c,x:h,y:p,turn:l},{d:this.track,x:this.x,y:this.y,turn:this.turn},D);',
         'const startPose={d:c,x:h,y:p,turn:l};let v=hu(m,startPose,this,D);'
         'if(v!==null){v=tideContact(this,m,startPose,v,i);'
         'if(v===null&&this.skin===0){h=this.x;p=this.y}g=Hl(this.hullScale)}')
    once('function Vb(n,e){', 'function Vb(n,e){if(n==="autoSkill"){tideShowCast();return}')

    # Remove manual input and its error path. The stock animation and audio
    # now run once per successful activation via the flight event handler.
    once('Ut("skillButton",uf);', '')
    once('if(e==="KeyQ")return uf();', '')
    section('function uf(){if(Ue!=="play")', 'function Yi(n){clearTimeout(ed)', '')
    section('function hf(){let n=ye("skillButton")', 'function sd(n=!1){if(on)return;', block)
    once('<button id="skillButton" hidden>\n    <kbd>Q</kbd>', '<div id="skillButton" role="img">')
    once('</button>\n  <div id="effectNote"', '</div>\n  <div id="effectNote"')
    once('  #hud.cruising #belt { margin-left:0 }\n', '')
    once('</style>', css + '\n</style>')
    once(r'<span class="skillKey"><kbd>Q</kbd><span>\u89E6\u53D1</span></span>',
         '<span class="skillKey">自动触发</span>')
    once('<kbd>Q</kbd> / 点击技能', '根据航况自动触发')
    once('手动飞行时按 Q 或点击技能，冷却后可再次释放。',
         '手动驾驶和自动巡航时，涂装技能都会根据航况自动触发。冷却结束后重新待命。')
    section('tt("tips",n?po?', '),hd()}function go()',
            'tt("tips",n?(po?"拖动":"方向键")+"接管后金币入账":'
            '(po?"拖动":"方向键 / WASD")+"驾驶 · "+Kt[Z.skin].name+"自动触发"')
    # Keep the descriptions next to the original duration and cooldown data.
    for old, new in [
        ('瞬移对准下一道障碍的安全开口', '即将撞上障碍时，瞬移到安全开口'),
        ('自动收取全航道的金币和补给', '靠近金币串或补给时，吸取全航道的金币和补给'),
        ('机身与碰撞范围缩至原来的 45%', '接近障碍有碰撞风险时，机身与碰撞范围缩至 45%'),
        ('自动穿过所有光环，每环得 70 分', '靠近光环时开启，自动穿环，每环得 70 分'),
        ('直接穿越障碍，保留护盾和避障分', '即将撞上障碍时穿越，保留护盾和避障分'),
        ('每次成功避障得 200 分和 5 金币', '靠近障碍时开启，每次成功避障得 200 分和 5 金币'),
    ]:
        escaped = ''.join(c if c.isascii() else '\\u%04X' % ord(c) for c in old)
        once('desc:"' + escaped + '"', 'desc:"' + new + '"')
    return text.encode('utf-8')


if __name__ == '__main__':
    original = OUT.read_bytes()
    updated = adapt(original)
    if updated != original:
        OUT.write_bytes(updated)
    print('Auto skills ready:', OUT, len(updated))
