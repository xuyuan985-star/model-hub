"""Verify public JS entry points and RUNTIME annotations in the actual R8 output (no SDK emulator)."""
import zipfile,sys,struct,hashlib
from pathlib import Path
path=Path(sys.argv[1])
dex=zipfile.ZipFile(path).read('classes.dex') if path.suffix=='.apk' else path.read_bytes()
assert dex.startswith(b'dex\n')
def u4(i):return struct.unpack_from('<I',dex,i)[0]
def u2(i):return struct.unpack_from('<H',dex,i)[0]
def leb(i):
    value=0
    for pos in range(5):
        b=dex[i];i+=1
        value|=(b&127)<<(pos*7)
        if b<128:return value,i
    raise ValueError
def string(i):
    pos=leb(u4(u4(60)+i*4))[1]
    return dex[pos:dex.index(b'\0',pos)].decode('utf8','replace')
def tp(i):return string(u4(u4(68)+4*i))
def signature(i):
    p=u4(76)+i*12
    a=u4(p+8)
    return '('+(''.join(tp(u2(a+4+j*2)) for j in range(u4(a))) if a else '')+')'+tp(u4(p+4))
def ids(offset,fields):
    p=offset;last=0
    for i in range(fields):
        last=leb(p)
        p=last[1]
    return p
def methodflags(p):
    sizes=[]
    for i in range(4):
        n,p=leb(p);sizes.append(n)
    p=ids(p,2*sum(sizes[:2]))
    methods={}
    for group in sizes[2:]:
        index=0
        for i in range(group):
            diff,p=leb(p);index+=diff
            flags,p=leb(p);code,p=leb(p)
            methods[index]=(flags,code)
    return methods
target='Lapp/modelhub/MainActivity$Bridge;'
c=next(i for i in range(u4(100),u4(100)+u4(96)*32,32) if tp(u4(i))==target)
flags=methodflags(u4(c+24))
a=u4(c+20);m=a+16+u4(a+4)*8
entries={}
for i in range(u4(a+8)):
    index=u4(m+i*8);annotations=u4(m+i*8+4)
    mid=u4(92)+8*index
    for j in range(u4(annotations)):
        item=u4(annotations+4+4*j)
        if dex[item]==1 and tp(leb(item+1)[0])=='Landroid/webkit/JavascriptInterface;':
            assert flags[index][0]&1 and flags[index][1] and tp(u2(mid))==target
            entries[string(u4(mid+4))]=signature(u2(mid+2))
s='Ljava/lang/String;'
expect=dict(openOfflineContent='(S)Z',workState='()S',workOp='(SSS)V',phoneAvailable='()Z',phoneTools='()S',phoneTaskBegin='()Z',
    phoneTaskEnd='()V',phoneTaskVisible='()Z',phoneTaskState='()S',phoneApproval='(S)S',
    phoneBindConversation='(SJ)Z',phoneChooseApproval='(SZS)Z',phoneRun='(SS)S',phoneAsyncReady='()Z',
    phoneExec='(SSS)V',phoneStop='(S)V',phonePause='(Z)V',phoneRepeat='(SSSSZ)S')
for key,value in expect.items():
    assert entries.get(key)==value.replace('S',s),(key,value,entries.get(key))
    print(key,entries[key])
print('PASS',len(expect),'public JavascriptInterface signatures with bytecode and runtime annotations; DEX',hashlib.sha256(dex).hexdigest())
