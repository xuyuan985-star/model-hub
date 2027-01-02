"""Failure-only Remote test. No real ticket, trust overrides or account.
The optional cryptography dependency is used on the test host only.
"""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import ipaddress
import json
import socket
import ssl
import subprocess
import sys
import tempfile
import threading

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID


@contextmanager
def untrusted(directory=None):
    host = '127.0.0.1'
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, host)])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(hours=1))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(host))]), False)
            .sign(key, hashes.SHA256()))
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        pem = Path(tmp)/'test.pem'
        pem.write_bytes(cert.public_bytes(serialization.Encoding.PEM) +
                        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                          serialization.NoEncryption()))
        ctx.load_cert_chain(str(pem))
    result = dict(connections=0, accepted=0, alerts=[])
    stop = threading.Event()
    with socket.socket() as listener:
        listener.bind((host, 0))
        listener.listen(2)
        listener.settimeout(.25)

        def serve():
            while not stop.is_set():
                try:
                    sock, _ = listener.accept()
                except socket.timeout:
                    continue
                result['connections'] += 1
                with sock:
                    sock.settimeout(4)
                    try:
                        with ctx.wrap_socket(sock, server_side=True):
                            result['accepted'] += 1
                    except ssl.SSLError as exc:
                        result['alerts'].append(exc.reason or type(exc).__name__)
                    except OSError as exc:
                        result['alerts'].append(type(exc).__name__)

        worker = threading.Thread(target=serve, daemon=True)
        worker.start()
        try:
            yield listener.getsockname()[1], result
        finally:
            stop.set()
            worker.join(5)


def check(executable):
    with untrusted() as (port, outcome):
        client = subprocess.Popen([str(Path(executable).resolve())], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True, encoding='utf8')
        timer = threading.Timer(35, client.kill)
        timer.start()
        def send(message):
            client.stdin.write(json.dumps(message)+'\n')
            client.stdin.flush()

        def call(op, **fields):
            send(dict(id=1, op=op, data=fields))
            while True:
                line = client.stdout.readline()
                assert line and 'A'*43 not in line, op
                msg = json.loads(line)
                if 'save' in msg:
                    send(dict(ack=msg['save'], ok=True))
                if msg.get('id') == 1:
                    return msg.get('error', msg.get('result'))
        try:
            assert call('init')['phase']=='idle'
            url = 'https://127.0.0.1:'+str(port)+'/pair#v1.'+'A'*43
            assert call('inspect', text=url)['phase']=='server'
            failure = call('resolve')
            print('Untrusted loopback:', failure if failure in ('TLS_ERROR', 'CONNECTION_FAILED') else 'unexpected result', outcome)
            assert failure=='TLS_ERROR'
            assert outcome['connections']==1 and not outcome['accepted'] and outcome['alerts']
            assert call('cancel')['phase']=='idle'
            assert call('rpc', method='session/list')=='NOT_CONNECTED'
            # Reserve a local port without listening. No TLS peer is involved,
            # so ordinary transport errors must remain distinct.
            with socket.socket() as down:
                down.bind(('127.0.0.1', 0))
                second = url.replace(':'+str(port)+'/', ':'+str(down.getsockname()[1])+'/')
                assert call('inspect', text=second)['phase']=='server'
                assert call('resolve')=='CONNECTION_FAILED'
                assert call('cancel')['phase']=='idle'
            print('PASS untrusted TLS rejected before pairing, cancellation, disconnected RPC and refused TCP')
        finally:
            client.stdin.close()
            client.wait(timeout=12)
            timer.cancel()


if __name__ == '__main__':
    check(sys.argv[1])
