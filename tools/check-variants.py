"""Verify the private distribution does not contaminate the normal build."""
from pathlib import Path
import argparse
import zipfile
import re

parser = argparse.ArgumentParser()
parser.add_argument('regular',type=Path)
parser.add_argument('trial',type=Path)
args = parser.parse_args()
for trial,apk in ((False,args.regular),(True,args.trial)):
    with zipfile.ZipFile(apk) as z:
        entries=z.namelist()
        assert len(set(entries))==len(entries)
        assert ('assets/trial.bin' in entries)==trial
        if trial:
            assert 40<len(z.read('assets/trial.bin'))<300
        assert not any(n.startswith('assets/flutter_assets/') or n.endswith('/libflutter.so') for n in entries)
        assert 'assets/runtime/linux.ldx.gz' in entries
        assert 'assets/web/js/workbench.js' in entries
        assert 'assets/web/js/trial.js' in entries
        assert 'assets/web/js/player.js' in entries
        assert 'assets/web/seed/local-lingda-text/package.json' in entries
        assert not any(n.startswith(('assets/speech/', 'assets/web/js/fish', 'assets/web/css/fish')) for n in entries)
        assert not any(n.endswith(('/liblingda_asr.so','/libsherpa-onnx-c-api.so','/libonnxruntime.so')) for n in entries)
        assert 'assets/omni.ja' in entries and 'lib/arm64-v8a/libxul.so' in entries
        assert 'assets/web/assets/lingda.svg' in entries
        assert not any(n.endswith('.gguf') for n in entries)
        for n in entries:
            if n.endswith(('.dex','.js','.html','.txt','.json','.xml','.bin')):
                data=z.read(n)
                assert not re.search(rb'sk-amr-[a-zA-Z0-9_-]{12,}',data),n
                assert b'io.github.ccch1mneyyy.dsh_app.MainActivity' not in data,n
                assert b'openWorkspace' not in data,n
    print(apk.name,'private' if trial else 'regular','OK')

with zipfile.ZipFile(args.regular) as release,zipfile.ZipFile(args.trial) as private:
    for name in ('js/workbench.js','js/trial.js','js/chat-history.js','js/chat.js','js/player.js','js/phone-agent.js',
                 'js/work-start.js','css/chat.css','js/phone-scenes.js','css/viewer.css','seed/local-lingda-text/index.js','seed/local-lingda-text/package.json'):
        path='assets/web/'+name
        assert release.read(path)==private.read(path),path
    print('Shared conversation and player files match')
