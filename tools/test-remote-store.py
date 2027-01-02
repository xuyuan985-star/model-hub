"""Exercise the actual Remote CLI locally, with an empty synthetic store and no host credentials."""
import json
from pathlib import Path
import subprocess
import sys
from threading import Timer


def check(executable):
    child = subprocess.Popen([str(Path(executable).resolve())], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, encoding='utf8')
    timer = Timer(25, child.kill)
    timer.start()

    def send(data):
        child.stdin.write(json.dumps(data)+'\n')
        child.stdin.flush()

    def receive():
        line = child.stdout.readline()
        assert line, 'client exited'
        return json.loads(line)

    def request(number, op, **data):
        send(dict(id=number, op=op, data=data))

    def finish(number, decision):
        writes = []
        response = None
        last = {}
        while response is None or last.get('phase') == 'connecting':
            msg = receive()
            if 'save' in msg:
                writes.append(msg['vault']['target'].get('auto'))
                send(dict(ack=msg['save'], ok=decision))
            if 'state' in msg:
                last = msg['state']
            if msg.get('id') == number:
                response = msg.get('result', msg.get('error'))
        return response, last, writes

    try:
        request(1, 'init', target={'server': 'https://127.0.0.1:1', 'binding': 'fixture',
                                   'auto': False, 'name': 'Local', 'id': 'offline'})
        assert finish(1, False)[0]['phase'] == 'disconnected'
        results = []
        for n in [2, 3]:
            request(n, 'connect')
            _, state, writes = finish(n, False)
            print('Reconnect', n-1, 'auto:', state.get('auto'), 'writes:', writes,
                  'storage failure:', state.get('error') == 'STORE_FAILED')
            results.append((state, writes))
        for state, writes in results:
            assert state['saved'] and state['auto'] is False and state['phase']=='failed'
            assert state['error']=='STORE_FAILED' and writes==[True]
        request(4, 'connect')
        _, state, writes = finish(4, True)
        assert writes==[True] and state['auto'] and state['saved'] and state['phase']=='failed'
        assert state.get('error')!='STORE_FAILED'
        request(5, 'disconnect')
        _, state, writes = finish(5, False)
        assert state['phase']=='failed' and state['error']=='STORE_FAILED' and state['auto']
        assert writes==[False]
        request(6, 'disconnect')
        _, state, writes = finish(6, True)
        assert writes==[False] and state['phase']=='disconnected' and not state['auto']
        assert state['binding']=='fixture'
        request(7, 'rpc', method='session/list', binding='fixture')
        assert finish(7, False)[0]=='NOT_CONNECTED'
        print('PASS reconnect retry, acknowledged save, offline host, disconnect write failure and retry')
    finally:
        child.stdin.close()
        child.wait(timeout=10)
        timer.cancel()


if __name__=='__main__':
    check(sys.argv[1])
