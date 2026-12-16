"""Serve one trial manifest and its checked patches to adb reverse. Never serve APKs."""
import argparse
import json
from pathlib import Path
import re
import socketserver
import struct
import threading
import time

from apk_delta import FORMAT, TRIAL, digest


def prepared(directory):
    directory = directory.resolve(strict=True)
    manifest = directory / 'trial-update.json'
    if manifest.is_symlink() or not 0 < manifest.stat().st_size <= 65536:
        raise ValueError('Invalid manifest')
    raw = manifest.read_bytes()
    meta = json.loads(raw)
    if meta.get('benchmarkOnly') or meta['packageName'] != TRIAL or not 1 <= len(meta['patches']) <= 12:
        raise ValueError('Only trial update manifests are accepted')
    patches = {}
    for p in meta['patches']:
        if p['format'] != FORMAT or not re.fullmatch(r'delta-\d+-[a-f0-9]{16}-[a-f0-9]{16}\.ldp', p['name']):
            raise ValueError('Unknown patch format or name')
        path = directory / p['name']
        if path.is_symlink() or path.resolve().parent != directory or not path.is_file() or \
                path.stat().st_size != p['size'] or digest(path) != p['sha256']:
            raise ValueError('Missing or damaged patch')
        patches[p['sha256']] = (path, p['size'])
    return raw, patches


class Handler(socketserver.StreamRequestHandler):
    timeout = 15

    def handle(self):
        try:
            req = re.fullmatch(rb'LD1 (manifest|[0-9a-f]{64}) ([0-9]{1,10})\n', self.rfile.readline(96))
            if req:
                self.server.last_request = time.monotonic()
                name, start = req[1].decode('ascii'), int(req[2])
                if name == 'manifest' and start == 0:
                    data = self.server.manifest
                    self.wfile.write(struct.pack('>q', len(data)) + data)
                    print('manifest', len(data), flush=True)
                    return
                path, size = self.server.patches.get(name, (None, 0))
                if path and start < size:
                    self.send_patch(path, size, start)
                    return
            self.wfile.write(struct.pack('>q', -1))
        except (ConnectionError, TimeoutError):
            print('Client disconnected', flush=True)

    def send_patch(self, path, size, start):
        end = size
        with self.server.lock:
            if self.server.interrupt_once and not start:
                self.server.interrupt_once = False
                end = size // 2
        with path.open('rb') as src:
            src.seek(start)
            self.wfile.write(struct.pack('>q', size))
            rate = getattr(self.server, 'rate', 0)
            since = mark = time.monotonic()
            print(f'{time.time():.3f} open offset={start} total={size}', flush=True)
            while src.tell() < end:
                data = src.read(min(end - src.tell(), 65536, max(1024, rate // 8) if rate else 65536))
                if not data:
                    raise ConnectionError('Truncated input')
                self.wfile.write(data)
                if rate:
                    time.sleep(max(0, (src.tell()-start)/rate - (time.monotonic()-since)))
                if time.monotonic() - mark >= 2:
                    mark = self.server.last_request = time.monotonic()
                    print(f'{time.time():.3f} sentThrough={src.tell()} total={size}', flush=True)
        print(f'{path.name} offset={start} sent={end-start} of {size}', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dir', type=Path, required=True)
    parser.add_argument('--interrupt-once', action='store_true', help='End first patch response halfway to test resume')
    parser.add_argument('--stop-file', type=Path, help='Exit when this marker exists')
    parser.add_argument('--idle-seconds', type=int, default=1800)
    parser.add_argument('--rate-kib', type=int, default=0, help='Per-client test throttle. 0 is unlimited.')
    args = parser.parse_args()
    if args.rate_kib < 0:
        parser.error('--rate-kib must be non-negative')
    manifest, patches = prepared(args.dir)
    with socketserver.ThreadingTCPServer(('127.0.0.1', 38117), Handler) as server:
        server.manifest, server.patches = manifest, patches
        server.lock = threading.Lock()
        server.interrupt_once = args.interrupt_once
        server.rate = args.rate_kib * 1024
        server.timeout = 1
        print('Trial delta only on 127.0.0.1:38117', flush=True)
        server.last_request = time.monotonic()
        while time.monotonic() - server.last_request < args.idle_seconds:
            if args.stop_file and args.stop_file.exists():
                break
            server.handle_request()


if __name__ == '__main__':
    main()
