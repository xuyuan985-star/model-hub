"""Loopback invitation pilot. All costs in integer millionths of a yuan."""
import argparse
import asyncio
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
from time import time

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
import httpx
import uvicorn

MODEL = "deepseek-flash"
ENDPOINT = "https://api.deepseek.com/chat/completions"
CST = timezone(timedelta(hours=8))
# Reserve the whole provider context even for short prompts. Refund only verified usage.
MAX_INPUT = 1_048_576
MAX_OUTPUT = 1024
RESERVE = 2 * MAX_INPUT + 8 * MAX_OUTPUT
BODY_LIMIT = 32 * 1024


def reject(code, message):
    raise HTTPException(code, message)


def digest(token):
    return sha256(token.encode()).hexdigest()


class Ledger:
    def __init__(self, root, limit=20_000_000):
        self.root = Path(root)
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.limit = limit
        with self.db() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS members (
                uid TEXT PRIMARY KEY, hashed TEXT UNIQUE, daily INTEGER, rpm INTEGER, enabled INTEGER)""")
            db.execute("""CREATE TABLE IF NOT EXISTS meter (
                day TEXT, uid TEXT, cost INTEGER, calls INTEGER, PRIMARY KEY(day,uid))""")
            db.execute("CREATE TABLE IF NOT EXISTS recent(uid TEXT, ts REAL)")

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.root / 'meter.sqlite', timeout=2)
        try:
            with db:
                db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    def invite(self, uid, daily=5_000_000, rpm=5):
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,48}', uid) or daily < RESERVE or not 1 <= rpm <= 60:
            raise ValueError("Invalid alias, budget below reservation or RPM outside 1-60")
        token = secrets.token_urlsafe(32)
        with self.db() as db:
            db.execute("INSERT INTO members VALUES(?,?,?,?,1)", (uid, digest(token), daily, rpm))
        return token

    def revoke(self, uid):
        with self.db() as db:
            if db.execute("UPDATE members SET enabled=0 WHERE uid=?", (uid,)).rowcount != 1:
                raise ValueError("Unknown alias")

    def stopped(self):
        return (self.root / "STOP").exists()

    def check(self, token, reserve=False):
        if self.stopped():
            reject(503, "paused")
        with self.db() as db:
            row = db.execute("SELECT uid,daily,rpm FROM members WHERE hashed=? AND enabled=1",
                             (digest(token),)).fetchone()
            if not row:
                reject(401, "invitation_required")
            uid, limit, rpm = row
            if not reserve:
                return
            now = time()
            day = datetime.fromtimestamp(now, CST).date().isoformat()
            db.execute("DELETE FROM recent WHERE ts<=?", (now - 60,))
            if db.execute("SELECT COUNT(*) FROM recent WHERE uid=?", (uid,)).fetchone()[0] >= rpm:
                reject(429, "per_minute_limit")
            personal, total = db.execute("""SELECT COALESCE(SUM(CASE WHEN uid=? THEN cost END),0),
                    COALESCE(SUM(cost),0) FROM meter WHERE day=?""", (uid, day)).fetchone()
            if personal + RESERVE > limit or total + RESERVE > self.limit:
                reject(429, "budget_reserved_or_spent")
            db.execute("INSERT INTO recent VALUES(?,?)", (uid, now))
            db.execute("""INSERT INTO meter VALUES(?,?,?,1) ON CONFLICT(day,uid)
                        DO UPDATE SET cost=cost+excluded.cost, calls=calls+1""", (day, uid, RESERVE))
            return day, uid

    def settle(self, booking, cost):
        if not 0 <= cost <= RESERVE:
            raise ValueError("Invalid cost")
        with self.db() as db:
            db.execute("UPDATE meter SET cost=cost-? WHERE day=? AND uid=?", (RESERVE-cost, *booking))


async def parse(request):
    if request.headers.get('content-type', '').split(';')[0].strip() != 'application/json':
        reject(415, "json_only")
    raw = bytearray()
    async for piece in request.stream():
        if len(raw)+len(piece) > BODY_LIMIT:
            reject(413, "body_too_large")
        raw.extend(piece)
    try:
        data = json.loads(raw.decode())
        if not isinstance(data, dict) or set(data) - {'model','messages','stream','max_tokens','temperature'}:
            raise ValueError()
        if data['model'] != MODEL or data.get('stream', False) is not False:
            raise ValueError()
        messages = data['messages']
        if not isinstance(messages, list) or not 1 <= len(messages) <= 24:
            raise ValueError()
        for msg in messages:
            if not isinstance(msg,dict) or set(msg) != {'role','content'}:
                raise ValueError()
            if msg['role'] not in ('system','user','assistant') or not isinstance(msg['content'],str):
                raise ValueError()
            if not msg['content'].strip() or len(msg['content'].encode()) > 16384:
                raise ValueError()
        n, temp = data.get('max_tokens',512), data.get('temperature',1)
        if type(n) is not int or not 1 <= n <= MAX_OUTPUT or type(temp) not in (int,float) or not 0 <= temp <= 2:
            raise ValueError()
        return dict(model=MODEL, messages=messages, max_tokens=n, temperature=temp, stream=False)
    except (ValueError, TypeError, KeyError, RecursionError):
        reject(400, "unsupported_text_request")


async def simulated(data):
    return {"choices":[{"message":{"content":"灵搭本机模拟响应"}}],
            "usage":{"prompt_tokens":20, "completion_tokens":10}}


def provider():
    key = os.environ.get("LINGDA_DEEPSEEK_KEY")
    if not key or os.getenv("LINGDA_APPROVED") != "yes":
        raise SystemExit("Upstream disabled. Approved server key and billing review required.")

    async def call(data):
        async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=30) as client:
            async with client.stream("POST", ENDPOINT, json=data, headers={
                    "Authorization": "Bearer " + key, "Accept-Encoding":"identity"}) as response:
                response.raise_for_status()
                raw = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(raw)+len(chunk) > 524288:
                        raise ValueError()
                    raw.extend(chunk)
                return json.loads(raw)
    return call


def application(ledger, upstream):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)

    @app.middleware("http")
    async def protect(request, next_handler):
        if request.url.scheme != "https":
            return JSONResponse({"error":"tls_required"}, 400)
        try:
            response = await next_handler(request)
        except Exception:
            # Never log payloads, keys, upstream bodies or exceptions with URLs.
            response = JSONResponse({"error":"unavailable"}, 503)
        response.headers["Cache-Control"] = "no-store"
        return response

    def authenticate(request):
        matches = request.headers.getlist('authorization')
        if len(matches)!=1 or not re.fullmatch(r'Bearer [A-Za-z0-9_-]{43}',matches[0]):
            reject(401, "invitation_required")
        token = matches[0][7:]
        ledger.check(token)
        return token

    @app.get('/v1/models')
    async def models(request:Request):
        authenticate(request)
        return {"object":"list","data":[{"id":MODEL,"object":"model"}]}

    @app.post('/v1/chat/completions')
    async def complete(request:Request):
        token = authenticate(request)
        async with asyncio.timeout(10):
            data = await parse(request)
        booking = ledger.check(token, reserve=True)
        try:
            async with asyncio.timeout(45):
                result = await upstream(data)
            usage = result["usage"]
            a, b = usage["prompt_tokens"], usage["completion_tokens"]
            choice = result["choices"][0]
            answer = choice["message"]["content"]
            if (type(a) is not int or type(b) is not int or not 1 <= a <= MAX_INPUT or
                    not 0 <= b <= data["max_tokens"] or not isinstance(answer,str)):
                raise ValueError()
            answer.encode()
            ledger.settle(booking, a*2+b*8)
        except Exception:
            # Even a timeout may be billed. Keep the reservation until reconciliation.
            reject(502, "upstream_unconfirmed")
        return {"id":"chatcmpl-"+secrets.token_hex(12),"object":"chat.completion","model":MODEL,
                "created":int(time()),"choices":[{"index":0,"message":{"role":"assistant","content":answer},
                "finish_reason":"length" if choice.get("finish_reason")=="length" else "stop"}],
                "usage":{"prompt_tokens":a,"completion_tokens":b,"total_tokens":a+b}}

    return app


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--state", default=str(Path.home()/".lingda-relay"))
    sub=parser.add_subparsers(dest="cmd", required=True)
    invite=sub.add_parser("invite")
    invite.add_argument("alias")
    invite.add_argument("--daily",type=int,default=5,help="yuan")
    invite.add_argument("--rpm",type=int,default=5)
    sub.add_parser("revoke").add_argument("alias")
    sub.add_parser("stop")
    sub.add_parser("resume")
    serve=sub.add_parser("serve")
    serve.add_argument("--cert",required=True)
    serve.add_argument("--key",required=True)
    serve.add_argument("--daily",type=int,default=20,help="total yuan")
    serve.add_argument("--live",action="store_true")
    args=parser.parse_args()
    store=Ledger(args.state, getattr(args,'daily',20)*1000000)
    if args.cmd=="invite":
        print(store.invite(args.alias,args.daily*1000000,args.rpm))
    elif args.cmd=="revoke":
        store.revoke(args.alias)
    elif args.cmd=="stop":
        (store.root/"STOP").touch()
    elif args.cmd=="resume":
        (store.root/"STOP").unlink(missing_ok=True)
    else:
        uvicorn.run(application(store,provider() if args.live else simulated), host="127.0.0.1",
                    port=8443, ssl_certfile=args.cert, ssl_keyfile=args.key, access_log=False,
                    proxy_headers=False, limit_concurrency=16, server_header=False, ws="none")
