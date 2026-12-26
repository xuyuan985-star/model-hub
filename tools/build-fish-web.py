"""Build the local, single-file edition of 寻找伪鱼. No server or npm needed.

Uses the same scripts and unmodified artwork as the Android WebView. Run with
the private game assets in web/assets/fish. The file contains the original
artwork and its licensing restrictions apply.
"""
from argparse import ArgumentParser
from base64 import b64encode
from html import escape
import json
from pathlib import Path
import re


HERE = Path(__file__).resolve().parent
WEB = HERE.parent / 'web'


def script(source):
    return '<script>\n' + re.sub(r'</script', r'<\\/script', source, flags=re.I) + '\n</script>\n'


def build(dest):
    source = (HERE / 'fish-browser.html').read_text('utf-8')
    # The standalone project owns its entry list independently of the Android game hall.
    css = ['css/fish.css', 'css/fish-walk.css', 'css/fish-world.css']
    js = ['js/fish-content.js', 'js/fish-checks.js', 'js/fish-story.js', 'js/fish-engine.js',
          'vendor/anime4k-x2-s.js', 'js/fish-upscale.js', 'js/fish-lens.js', 'js/fish-walk.js',
          'js/fish-materials.js', 'js/fish-models.js', 'js/fish-people.js', 'js/fish-hands.js',
          'js/fish-apartment.js', 'js/fish-world.js', 'js/fish.js']
    runtime = ['js/icons.js', 'js/game-sound.js', 'vendor/three.min.js',
               'assets/tide/hall.js', 'assets/tide/rooms.js', *js]
    fish = WEB / 'assets/fish'
    art = ['angry', 'apartment', 'bedroom', 'costume', 'court', 'cushion',
           'dental', 'entry', 'favorites', 'foot', 'hands', 'joy', 'kitchen',
           'lounge', 'masking', 'props', 'proud', 'sly', 'speakers', 'steps',
           'storage', 'tongue']
    art += [kind+'-'+suffix for kind in ('bed','busy','sofa') for suffix in 'abcde'
            if not (kind=='sofa' and suffix=='a')]
    files = [fish/(key+'.png') for key in art]
    names = re.findall(r"^\s*\['([a-z]+)',", (WEB/'js/fish-content.js').read_text('utf-8'), re.M)[:15]
    if len(set(names))!=15:
        raise ValueError('Expected 15 original character keys')
    files.extend(fish/'roles'/(key+suffix) for key in names for suffix in ('.jpg','-sheet.jpg'))
    frog = [WEB/'assets/naiwa'/(key+'.png') for key in ('glow','hop','side')]
    enabled = all(p.is_file() for p in frog)
    if enabled:
        files.extend(frog)
    for f in files + [WEB/item for item in runtime+css]:
        if not f.is_file():
            raise FileNotFoundError(f)
    source = source.replace('/* FROG */',json.dumps(enabled))
    source = source.replace('/* CSS */',json.dumps('\n'.join((WEB/path).read_text('utf-8') for path in css),ensure_ascii=False))
    start, tail = source.split('<!-- ASSETS -->')
    mid, end = tail.split('<!-- SCRIPTS -->')
    credits = '\n'.join((WEB/f).read_text('utf-8') for f in ('assets/tide/CREDITS.txt','vendor/three.LICENSE.txt'))
    dest.parent.mkdir(exist_ok=True,parents=True)
    with dest.open('w',encoding='utf-8',newline='\n') as out:
        out.write(start)
        for f in files:
            out.write('<script type="application/octet-stream" id="'+f.relative_to(WEB).as_posix()+'">')
            out.write(b64encode(f.read_bytes()).decode('ascii'))
            out.write('</script>\n')
        out.write(mid)
        for path in runtime:
            out.write(script((WEB/path).read_text('utf-8')))
        out.write(end.replace('<!-- CREDITS -->','<pre hidden id="tide-credits">'+escape(credits)+'</pre>'))
    print(f'{dest}  {dest.stat().st_size:,} bytes, {len(files)} original images, {len(runtime)} bundled scripts')


if __name__=='__main__':
    parser=ArgumentParser(description='Build the offline first-person web game')
    parser.add_argument('output',type=Path,help='destination .html')
    args=parser.parse_args()
    if args.output.suffix.lower()!='.html':
        parser.error('output must end in .html')
    build(args.output)
