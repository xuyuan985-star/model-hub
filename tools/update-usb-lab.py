"""Opt-in trial-only QA loopback server. Normal serve-trial-delta.py never serves a full APK.

Use --init with an empty private scratch directory OUTSIDE the repository. Give only local-public.pem
to the instrumented trial build. Run with --dir, optionally --test-apk, and adb reverse 38117/38119.
An optional control.json in --private-dir sets rateKiB, stopAt (absolute byte), fault and kind.
"""
import argparse
import hashlib
import http.server
import json
from pathlib import Path
import re
import runpy
import socketserver
import ssl
import threading
import time

from apk_delta import digest

ROOT = Path(__file__).resolve().parent
TRIAL = runpy.run_path(str(ROOT/'serve-trial-delta.py'))


def note(text):
    print(f'{time.time():.3f} {text}', flush=True)


class Lab(threading.Thread):
    def __init__(self, private_dir, directory, apk):
        super().__init__(daemon=True)
        self.home = private_dir
        raw, sources = TRIAL['prepared'](directory)
        self.meta = meta = json.loads(raw)
        cert = self.home/'local-public.pem'
        self.sources = {sha: ('delta', p, n) for sha, (p, n) in sources.items()}
        if apk:
            if apk.is_symlink() or not apk.is_file() or apk.stat().st_size != meta['size'] or digest(apk) != meta['sha256']:
                raise ValueError('Full test APK must match the exact trial target')
            self.sources[meta['sha256']] = ('full', apk, meta['size'])
        meta['usbTestCertificate'] = hashlib.sha256(ssl.PEM_cert_to_DER_cert(cert.read_text())).hexdigest()
        meta['usbTestFull'] = bool(apk)
        self.active = time.monotonic()
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(cert, self.home/'local-server.key')
        self.server = http.server.ThreadingHTTPServer(('127.0.0.1',38119), Handler)
        self.server.socket = ctx.wrap_socket(self.server.socket, server_side=True)
        self.server.lab = self

    def run(self):
        self.server.serve_forever(poll_interval=.25)

    def control(self):
        self.active = time.monotonic()
        try:
            return json.loads((self.home/'control.json').read_text(encoding='utf-8-sig'))
        except (FileNotFoundError, ValueError):
            return {}

    def manifest(self):
        meta = json.loads(json.dumps(self.meta))
        fault = self.control().get('manifestFault')
        if fault == 'package':
            meta['packageName'] = 'invalid.test'
        if fault == 'signer':
            meta['signerSha256'] = '0'*64
        if fault == 'base':
            for p in meta['patches']:
                p['fromSha256'] = '0'*64
                p['name'] = 'delta-{}-{}-{}.ldp'.format(p['fromVersionCode'], '0'*16, meta['sha256'][:16])
        if fault == 'version':
            meta['versionCode'] = 1
        if fault == 'identity':
            meta['versionCode'] += 9
        return json.dumps(meta, separators=(',',':')).encode()


class Manifest(TRIAL['Handler']):
    def handle(self):
        self.server.manifest = self.server.lab.manifest()
        super().handle()


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        lab = self.server.lab
        hit = re.fullmatch(r'/content/([a-f0-9]{64})', self.path)
        if not hit or hit[1] not in lab.sources:
            return self.send_error(404)
        kind, path, size = lab.sources[hit[1]]
        settings = lab.control()
        fault = settings.get('fault','') if settings.get('kind',kind)==kind else ''
        requested = self.headers.get('Range','')
        partial = re.fullmatch(r'bytes=(\d{1,12})-', requested)
        offset = int(partial[1]) if partial else 0
        tag = '"' + hit[1] + '"'
        validator = self.headers.get('If-Range')
        if_range = 'match' if validator == tag else 'absent' if validator is None else 'different'
        if fault == 'reject' or offset >= size or (requested and not partial):
            note(f'{kind} 416 offset={offset}')
            return self.send_error(416)
        start = 0 if fault == 'ignore' or if_range == 'different' else offset
        status = 206 if start else 200
        note(f'{kind} HTTP {status} offset={offset} start={start} size={size} ifRange={if_range} fault={fault or "none"}')
        current = start
        try:
            self.send_response(status)
            self.send_header('Content-Type','application/octet-stream')
            self.send_header('Accept-Ranges','bytes')
            self.send_header('ETag',tag if fault != 'etag' else '"other-file"')
            if status == 206:
                self.send_header('Content-Range', f'bytes {start + (fault=="range")}-{size-1}/{size}')
            self.send_header('Content-Length',str(size-start))
            self.end_headers()
            next_control = report = last = time.monotonic()
            budget = 0
            with path.open('rb') as f:
                f.seek(start)
                while current < size:
                    now = time.monotonic()
                    if now >= next_control:
                        settings = lab.control()
                        next_control = now + .25
                        rate = max(0, int(settings.get('rateKiB',0))) * 1024
                        cut = int(settings.get('stopAt') or size)
                        if settings.get('kind',kind)!=kind:
                            cut = size
                    if current >= cut:
                        note(f'{kind} simulated-offline stopped={current}')
                        break
                    if rate:
                        budget = min(budget+(now-last)*rate, max(rate*.25,4096))
                        last = now
                        if budget < min(65536,max(1024,rate//12)):
                            time.sleep(.01)
                            continue
                    chunk = f.read(min(65536, int(budget) if rate else 65536, size-current, cut-current))
                    if not chunk:
                        raise ConnectionError()
                    if fault=='corrupt' and current+len(chunk)==size:
                        chunk=chunk[:-1]+bytes([chunk[-1]^1])
                    self.wfile.write(chunk)
                    current += len(chunk)
                    if rate:
                        budget -= len(chunk)
                    if now-report >= 2:
                        report=now
                        note(f'{kind} sentThrough={current} total={size}')
            note(f'{kind} complete offset={offset} end={current} total={size}')
        except (ConnectionError, TimeoutError, ssl.SSLError):
            note(f'{kind} client-closed sentThrough={current}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--private-dir', required=True, type=Path)
    parser.add_argument('--init', action='store_true')
    parser.add_argument('--dir', type=Path)
    parser.add_argument('--test-apk', type=Path)
    parser.add_argument('--stop-file', type=Path)
    args = parser.parse_args()
    home = args.private_dir.resolve()
    if home == ROOT.parent or ROOT.parent in home.parents:
        parser.error('Keep the private TLS directory outside this repository')
    if args.init:
        home.mkdir(parents=True,exist_ok=True)
        print(runpy.run_path(str(ROOT/'build-card-lab.py'))['issue_local_cert'](home))
        raise SystemExit(0)
    if not args.dir:
        parser.error('Supply --dir')
    lab = Lab(home, args.dir, args.test_apk)
    with socketserver.ThreadingTCPServer(('127.0.0.1',38117), Manifest) as control:
        control.lab, control.patches, control.timeout = lab, {}, .5
        lab.start()
        note('Trial QA only 127.0.0.1:38117 and 127.0.0.1:38119 (HTTPS)')
        try:
            while time.monotonic()-lab.active < 1800 and not (args.stop_file and args.stop_file.exists()):
                control.handle_request()
        finally:
            lab.server.shutdown()
            lab.server.server_close()
