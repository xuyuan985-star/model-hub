"""Real local TLS transport, no paid API calls, no persistent test credentials."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import ipaddress
from pathlib import Path
import socket
import ssl
import tempfile
import threading
import time

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
import httpx
import uvicorn

from gateway import application, Ledger, MODEL, RESERVE, simulated


def certificates(root):
    key = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME,"localhost")])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().issuer_name(subject).subject_name(subject)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now-timedelta(minutes=2)).not_valid_after(now+timedelta(hours=1))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), False)
            .sign(key, hashes.SHA256()))
    (root/"cert.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (root/"key.pem").write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                                  serialization.PrivateFormat.PKCS8,
                                                  serialization.NoEncryption()))


def exercise(root):
    certificates(root)
    state=Ledger(root, 2*RESERVE)
    first=state.invite("one",rpm=1)
    second=state.invite("two",daily=RESERVE)
    fail=state.invite("invalid")
    another=state.invite("more")
    hits=[]

    async def mock(data):
        hits.append(1)
        if data["messages"][0]["content"]=="fault":
            raise RuntimeError("internal-private-info")
        await asyncio.sleep(.08)
        return await simulated(data)

    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        base=f"https://127.0.0.1:{sock.getsockname()[1]}"
        server=uvicorn.Server(uvicorn.Config(application(state,mock), ssl_certfile=str(root/"cert.pem"),
                         ssl_keyfile=str(root/"key.pem"), access_log=False, log_level="error", ws="none",
                         proxy_headers=False))
        thread=threading.Thread(target=server.run,kwargs={"sockets":[sock]},daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started: break
                time.sleep(.05)
            assert server.started
            with httpx.Client(base_url=base,trust_env=False,verify=ssl.create_default_context(
                    cafile=str(root/"cert.pem"))) as client:
                def call(token, prompt="private-test-word", **opts):
                    data={"model":MODEL,"messages":[{"role":"user","content":prompt}],**opts}
                    return client.post("/v1/chat/completions",json=data,headers={"Authorization":"Bearer "+token})
                assert client.get("/v1/models").status_code==401
                assert call("f"*43).status_code==401
                assert call(first, stream=True).status_code==400
                assert call(first, model="unknown").status_code==400
                assert call(first, url="https://example.org").status_code==400
                assert call(first, "abc"*14000).status_code==413
                assert not hits
                assert call(first).json()["usage"]["total_tokens"]==30
                assert call(first).status_code==429
                with ThreadPoolExecutor(4) as pool:
                    codes=sorted(pool.map(lambda _:call(second).status_code,range(4)))
                assert codes==[200,429,429,429],codes
                assert call(second).status_code==429
                state.revoke("one")
                assert call(first).status_code==401
                (root/"STOP").touch()
                assert call(another).status_code==503
                (root/"STOP").unlink()
                failure=call(fail,"fault")
                assert failure.status_code==502 and "internal-private-info" not in failure.text
                assert call(another).status_code==429
                assert len(hits)==3
                with Ledger(root).db() as db:
                    assert db.execute("select sum(cost) from meter").fetchone()[0]==RESERVE+240
                raw=(root/"meter.sqlite").read_bytes()
                assert first.encode() not in raw and b"private-test-word" not in raw
        finally:
            server.should_exit=True
            thread.join(5)
    print("PASS TLS, auth, allowlist, request size, revoke, stop/resume, RPM, concurrent budget, failure reserve, privacy")


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as root:
        exercise(Path(root))
