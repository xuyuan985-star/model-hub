"""One local sizing sample. No target argument, no real accounts, and no outside connections."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import platform
import statistics
import sys
import tempfile
import threading
import time

# Only used by this Windows development test. Not required by the service.
import psutil

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'card_service'))
from archive import MAX_BYTES
from features import STATS_VERSION
from server import running
from smoke import expect, request, sample
from smoke_private import test_user
from storage import Vault

N = 6


def run():
    proc = psutil.Process()
    cpus = proc.cpu_affinity()[:2]
    if len(cpus) != 2 or not __debug__:
        raise RuntimeError('Run this local test with assertions and at least two available logical processors.')
    proc.cpu_affinity(cpus)
    peak = [0]
    print(platform.system(), platform.python_version(), 'logical processors assigned:', len(proc.cpu_affinity()))
    def measure():
        while not done.wait(.01):
            peak[0] = max(peak[0], proc.memory_info().rss)

    def group(label, fn):
        barrier = threading.Barrier(N, timeout=10)
        def work(i):
            barrier.wait()
            start = time.perf_counter_ns()
            result = fn(i)
            return (time.perf_counter_ns()-start)/1000000, result
        with ThreadPoolExecutor(N) as pool:
            elapsed, items = zip(*pool.map(work, range(N)))
        print(f'PASS {label} x{len(items)}; median {statistics.median(elapsed):.1f} ms, max {max(elapsed):.1f} ms')
        return items

    done = threading.Event()
    monitor = threading.Thread(target=measure, daemon=True)
    monitor.start()
    try:
        with tempfile.TemporaryDirectory(prefix='lingda-local-sizing-') as work:
            vault = Vault(Path(work)/'temporary.sqlite3')
            vault.init()
            people = [dict(test_user(), invite=vault.issue(), nickname='小舟', termsVersion='test-terms-v1') for i in range(N)]
            with running(vault) as port:
                def invoke(method, path, token=None, data=None, version=None):
                    return expect(request(port, method, path, token, data, version), 200)
                replies = group('one-time signup', lambda i: invoke('POST','/v1/register',None,people[i]))
                assert not any(x['stats']['here'] for x in replies)
                for x in replies[::2]:
                    invoke('PUT','/v1/stats',x['token'],dict(version=STATS_VERSION,revision=1))
                assert vault.users()['online'] == 0
                tokens = [x['token'] for x in replies]
                def foreground(i):
                    if i%2:
                        return invoke('GET','/v1/cards/meta',tokens[i])
                    return invoke('POST','/v1/heartbeat',tokens[i],dict(version=STATS_VERSION, revision=1))
                group('foreground activity with 3 explicit opt-ins', foreground)
                assert vault.users()['online'] == N//2
                samples = []
                for i in range(N):
                    data = sample(10+i)
                    data.update(drawn=8500, counts=dict(R=8500, SR=0, SSR=0, UR=0),
                                collected={f'测试模型-{k}': '虚拟厂商' for k in range(8500)}, dupe={})
                    raw = json.dumps(data, ensure_ascii=False, separators=(',',':')).encode('utf8')
                    assert len(raw) <= MAX_BYTES
                    samples.append(raw.ljust(MAX_BYTES, b' '))
                uploads = group(f'write {MAX_BYTES} bytes', lambda i: invoke('PUT','/v1/cards',tokens[i],samples[i],0))
                def read(i):
                    item = invoke('GET','/v1/cards',tokens[i])
                    raw = item['payload'].encode('utf8')
                    assert raw == samples[i] and item['revision'] == 1
                    return hashlib.sha256(raw).hexdigest()
                hashes = group('read and compare snapshot', read)
                assert len(set(hashes)) == N and all(hashes[i] == uploads[i]['sha256'] for i in range(N))
                assert vault.users()['online'] == N//2
                group('logout', lambda i: invoke('DELETE','/v1/session',tokens[i]))
                assert vault.users()['online'] == 0
                with vault.connection() as db:
                    assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
                    assert db.execute('SELECT COUNT(*) FROM stats_sessions').fetchone()[0] == 0
                    print('SQLite sample size after logout', db.execute('PRAGMA page_size').fetchone()[0] *
                          db.execute('PRAGMA page_count').fetchone()[0], 'bytes')
    finally:
        done.set()
        monitor.join()
    measured = max(peak[0], getattr(proc.memory_info(), 'peak_wset', 0))
    print(f'Local fixture peak working set including server, test payloads and clients: {measured/1048576:.1f} MiB')
    print('PASS 6 distinct snapshots, 0 active after logout. Desktop sample only, no ECS estimate.')


if __name__ == '__main__':
    run()
