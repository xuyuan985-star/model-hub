"""Offline sound design for the harbour table. Rebuild with numpy, scipy and ffmpeg."""
import base64, json, os, subprocess
from pathlib import Path
import numpy as np
from scipy import ndimage, signal

RATE = 32000
rng = np.random.default_rng(897)
clips = {}


def time(sec):
    return np.arange(round(RATE * sec)) / RATE


def gain(x):
    return x / max(.00001, np.max(np.abs(x)))


samples = Path(__file__).with_name('duel-samples')
# Licensed studio WAV files stay outside the source tree. See duel-samples/README.md.
dice_dir = Path(os.environ.get('DUEL_DICE_DIR', samples.resolve().parents[2] / '.tmp/model-duel/dice'))


def recording(path, trim=0, end=None):
    if not path.is_file():
        raise SystemExit(f'Missing {path}. See tools/duel-samples/README.md for sources and DUEL_DICE_DIR.')
    pcm = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path),
                                   '-ac', '1', '-ar', str(RATE), '-f', 'f32le', 'pipe:1'])
    stop = None if end is None else round(end*RATE)
    return gain(np.frombuffer(pcm, dtype='<f4')[round(trim*RATE):stop])


def felt(file, trim, end):
    # Tame the close-mic clicks without losing the much softer roll and stop.
    x = recording(dice_dir / file, trim, end)
    # Remove low table resonance that swamps the quieter rebounds on headphones.
    x = signal.sosfilt(signal.butter(2, 180, btype='highpass', fs=RATE, output='sos'), x)
    peaks = ndimage.maximum_filter1d(abs(x), size=round(.012*RATE))
    envelope = ndimage.uniform_filter1d(peaks, size=round(.004*RATE))
    return gain(x / np.maximum(.085, envelope)**.59)


def env(t, attack, decay):
    return (1-np.exp(-t/attack)) * np.exp(-t/decay)


def add(x, delay=0, level=1):
    start = round(delay*RATE)
    n = min(len(x), len(bus)-start)
    if n > 0:
        bus[start:start+n] += x[:n]*level


def tone(f, length, tail=None, speed=.08, attack=.001, decay=None):
    t = time(length)
    freq = f if tail is None else tail+(f-tail)*np.exp(-t/speed)
    ph = f*t if tail is None else np.cumsum(freq)/RATE
    return np.sin(2*np.pi*ph)*env(t, attack, decay or length*.19)


def air(length, lo, hi, attack=.002, decay=None):
    t = time(length)
    sos = signal.butter(2,[lo,hi],btype='band',fs=RATE,output='sos')
    a = signal.sosfilt(sos, rng.normal(size=len(t)))
    return gain(a)*env(t, attack, decay or length*.2)


def bell(note, at, level, length=.85):
    # Damp higher modes faster than the fundamental.
    f = 440*2**((note-69)/12)
    for ratio, weight, life in ((1,1,1),(2.003,.4,.62),(2.997,.27,.38),(4.71,.18,.15),(6.2,.1,.09)):
        add(tone(f*ratio,length*life,attack=.003),at,level*weight)


def start(sec):
    global bus
    bus=np.zeros(round(sec*RATE))


def finish(name, level, space=.16):
    # Short early reflections followed by a diffuse, high-passed decay.
    x = bus.copy()
    if space:
        ir = air(.62,400,7800,.005,.074)
        ir /= np.linalg.norm(ir)
        x += signal.fftconvolve(x,ir)[:len(x)]*space
    x = signal.sosfilt(signal.butter(2,47,fs=RATE,btype='highpass',output='sos'),x)
    x = np.tanh(1.42*gain(x)) * level
    x[-640:] *= np.linspace(1,0,640)
    x[:20] *= np.linspace(0,1,20)
    clips[name] = x


def rush(at, length, level=1, center=1200):
    t = time(length)
    u = t/length
    raw = air(length,180,center*2,decay=length*3)
    add(raw*np.sin(u*np.pi)**3,at,level)
    add(tone(center*.69,length,center*.12,length*.55,decay=length)*np.sin(u*np.pi)**5,at,.14*level)


def thump(at, level, pitch=1):
    add(tone(245*pitch,.45,54*pitch,.036),at,level)
    add(tone(440*pitch,.18,117*pitch,.012),at,level*.37)
    add(air(.18,160,3700),at,.9*level)
    add(air(.035,1600,8100,.0004),at,.7*level)


# Gesture sounds. Paper rustle includes two passes of the card edge and a felt landing.
for variant in range(3):
    start(.34)
    for i in range(21):
        add(air(.024,1200,8000,.00035), rng.uniform(0,.086),rng.uniform(.02,.12))
    rush(.0,.116,1.25,2730)
    add(air(.082,350,1820),.076,.74)
    add(tone(310+variant*22,.093,125,.02),.078,.29)
    finish('paper'+str(variant),.43,.07)

start(.22)
add(air(.06,400,5100,.0004),0,.54)
add(tone(1370,.047,680,.005),0,.65)
add(tone(459,.061,300,.028),.007,.67)
finish('tap',.31,.09)

start(.28)
add(recording(samples / 'card-place-1.ogg', .081))
finish('place', .56, space=0)
# Keep the seeded noise for the untouched synthetic cues at its original position.
rng.bit_generator.advance(36643)

start(.33)
for i,f in enumerate([1367,2261,3612,4144]):
    add(tone(f,.14-i*.018),0,.46-i*.085)
add(air(.046,910,7410),0,.6)
add(tone(660,.22),.014,.19)
finish('select',.34)

# Mix each throw down to one voice so eight dice never stack eight loud peaks.
sixteen = 'DICE on Felt, Throw and Roll, Standard, 16 Sixteen Dice, v1.wav'
five = 'DICE on Felt, Throw and Roll, Standard, 5 Five Dice, v2.wav'
large = felt(sixteen, 0, .68)
small = felt(five, .107, .71)
start(.75)
add(large)
add(small, .136, .54)
finish('roll', .80, space=0)

start(.75)
add(small, 0, .78)
add(large, .066)
finish('rollAlt', .80, space=0)

start(.603)
add(small)
finish('rollFew', .76, space=0)

start(.461)
add(felt(sixteen, .229, .69))
finish('rollOne', .60, space=0)
rng.bit_generator.advance(53199)

start(.46)
add(recording(samples / 'impactMetal_light_003.ogg'))
finish('block', .39, space=0)


for name,notes,level,beat in [
    ('ready',[62,69,74,78],.47,.076),('turn',[69,76],.32,.067),
    ('tune',[78,81,86],.42,.053),('heal',[71,74,81,86],.38,.082),
    ('win',[50,57,66,69,74,81,86],.6,.131),('loss',[59,66,62,57],.46,.19)
]:
    start(1.17+beat*len(notes))
    for j,n in enumerate(notes):
        bell(n,j*beat,.48 if j==0 else .37,1.2)
        add(tone(220*2**((n-69)/12),1.35,attack=.029,decay=.32),j*beat,.23)
    if name in ('ready','win','loss'):
        rush(.01,.4,1.3)
        thump(.01,.37)
    finish(name,level,.38)

start(.64)
rush(0,.274,1.5)
rush(.065,.22,.74,4240)
add(tone(188,.31,48,.088,.046,.19),0,.51)
finish('sweep',.46,.18)

start(1.49)
thump(0,.7,.82)
rush(.008,.41,1.7,3710)
for j,n in enumerate([54,61,66,69,73,78,81,85,90]):
    bell(n,.062+j*.048,.24,1.45)
for f in (73.41,110,164.81,277.18):
    add(tone(f,1.17,attack=.12,decay=.58),.021,.16)
t=time(1.18)
for f in [119,237,478]:
    add(np.sin(2*np.pi*f*t*(1+.57*t))*t**2*.084)
add(air(1.24,220,5800,decay=10)*np.linspace(0,1,round(1.24*RATE))**4,0,1.73)
bus[round(1.17*RATE):round(1.24*RATE)] *= np.linspace(1,0,round(1.24*RATE)-round(1.17*RATE))
bus[round(1.24*RATE):]=0
finish('overture',.61,.31)

# The elemental layer, a dry contact and the low burst are mixed separately at runtime.
start(1.33)
thump(0,.88,.9)
add(tone(129,.83,46,.062,decay=.24),.02,.53)
add(air(1.13,95,960,decay=.255),.024,1.74)
add(air(.32,1450,8100),.07,.56)
for i in range(12):
    add(air(.096,210,4000),rng.uniform(.08,.49),rng.uniform(.1,.49))
finish('heavy',.74,.34)
for element in ['pyro','hydro','cryo','electro','anemo','geo','dendro','phys']:
    start(1.12)
    thump(.012,.77,1.18 if element!='geo' else .82)
    if element=='pyro':
        add(air(.94,125,1960,decay=.225),0,1.87)
        for i in range(51):
            add(air(.041,1320,7100,.0002),rng.uniform(0,.61),rng.uniform(.06,.39))
    elif element=='hydro':
        add(air(.63,840,7110,.015,.124),.01,1.25)
        for i in range(23):
            f=rng.uniform(263,1920)
            add(tone(f,.134,f*1.88,.037,.004),rng.uniform(.024,.46),rng.uniform(.09,.31))
    elif element=='cryo':
        for i in range(22):
            add(tone(rng.choice([1046,1480,2217,2637,3322,4434])*rng.uniform(.972,1.034),.44),rng.uniform(.01,.27),rng.uniform(.08,.33))
        add(air(.13,2400,12000),.0,.94)
    elif element=='electro':
        for i in range(10):
            at=rng.uniform(.0,.27)
            add(np.tanh(5*tone(rng.uniform(270,1220),.082,49,.011)),at,.22)
            add(air(.083,980,7200,.0003),at,.86)
    elif element=='geo':
        add(air(.88,77,461,.005,.26),0,1.14)
        for i in range(12):
            thump(rng.uniform(.05,.48),rng.uniform(.08,.34),rng.uniform(.72,2.3))
    elif element=='dendro':
        for i in range(28):
            add(air(.08,650,5600),rng.uniform(0,.42),.48)
        for i,f in enumerate([440,659,880,1320]):
            add(tone(f,.68,decay=.17),.015+i*.05,.39)
    elif element=='anemo':
        rush(.0,.41,2.4,2480)
        rush(.06,.57,1.23,870)
        add(tone(628,.74,132,.18,.13,.29),0,.2)
    else:
        add(air(.093,410,9000),.0,1.27)
        for f in (716,1520,3136):add(tone(f,.38),.007,.27)
    finish(element,.64,.24)

start(1.26)
for i,n in enumerate([81,86,88,93]):
    bell(n,.02+i*.027,.16,.95)
rush(.01,.33,1.25,3200)
finish('reaction',.39,.26)

# A single audio sprite avoids file:// XHR permissions in the Android WebView.
def encode():
    index, chunks, pos = {}, [], 0
    for name, x in clips.items():
        index[name] = [round(pos/RATE,5),round(len(x)/RATE,5)]
        chunks.extend([x,time(.07)*0])
        pos += len(x)+len(chunks[-1])
    pcm = np.concatenate(chunks).astype('<f4').tobytes()
    ogg = subprocess.run(['ffmpeg','-loglevel','error','-f','f32le','-ar',str(RATE),'-ac','1',
                          '-i','pipe:0','-c:a','libvorbis','-q:a','6','-f','ogg','pipe:1'],
                         input=pcm,stdout=subprocess.PIPE,check=True).stdout
    payload = json.dumps(dict(index=index,data=base64.b64encode(ogg).decode()),separators=(',',':'))
    path=Path(__file__).resolve().parents[1]/'web/assets/duel/cues.js'
    path.write_text('// Generated by tools/make-duel-audio.py\nwindow.DuelCues='+payload+';\n',encoding='ascii',newline='\n')
    print(len(index),'cues,',len(ogg),'bytes')
if __name__=='__main__':
    encode()
