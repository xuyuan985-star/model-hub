"""Single-host SQLite reservations. Integer micro-units only, never message content."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from pathlib import Path
import re
import secrets
import sqlite3
from time import time

from fastapi import HTTPException

CST = timezone(timedelta(hours=8))
# These are deterministic test coefficients, not a quote or authorization to spend.
MAX_INPUT = 1_048_576
MAX_OUTPUT = 1024
RESERVE = 2 * MAX_INPUT + 8 * MAX_OUTPUT
LEASE = 65
MAX_BUDGET = 10**12


def digest(token):
    return sha256(token.encode('ascii')).hexdigest()


def reject(status, code):
    raise HTTPException(status, code)


class Ledger:
    # A sealed, server-priced fixture may use a smaller bound for its fixed request.
    # Normal relay clients have no control over this ceiling.
    reservation = RESERVE

    def __init__(self, root, limit=20_000_000, *, total=20_000_000, per_user=1, concurrent=4, clock=time):
        if not (all(type(n) is int for n in (limit,total,per_user,concurrent)) and
                0 <= limit <= MAX_BUDGET and 0 <= total <= MAX_BUDGET and 1 <= per_user <= concurrent <= 8):
            raise ValueError('Check daily and aggregate hard caps and concurrency')
        self.root=Path(root)
        self.root.mkdir(mode=0o700,parents=True,exist_ok=True)
        self.limit,self.total,self.per_user,self.concurrent=limit,total,per_user,concurrent
        self.clock=clock
        with self.db() as db:
            version=db.execute('PRAGMA user_version').fetchone()[0]
            if version not in (0,1):
                raise ValueError('Unsupported relay state')
            tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if tables and not {'members','meter','recent'} <= tables:
                raise ValueError('Use a separate relay state directory')
            self.create_tables(db)
            db.execute('PRAGMA user_version=1')
            self._purge(db,self.clock())

    @staticmethod
    def create_tables(db):
        db.execute("""CREATE TABLE IF NOT EXISTS members (
            uid TEXT PRIMARY KEY, hashed TEXT UNIQUE, daily INTEGER, rpm INTEGER, enabled INTEGER)""")
        db.execute("""CREATE TABLE IF NOT EXISTS meter (
            day TEXT, uid TEXT, cost INTEGER, calls INTEGER, PRIMARY KEY(day,uid))""")
        db.execute("CREATE TABLE IF NOT EXISTS recent(uid TEXT, ts REAL)")
        db.execute("""CREATE TABLE IF NOT EXISTS settled (
            day TEXT, uid TEXT, confirmed INTEGER NOT NULL, output_bytes INTEGER NOT NULL,
            PRIMARY KEY(day,uid))""")
        db.execute("""CREATE TABLE IF NOT EXISTS pending (
            ticket TEXT PRIMARY KEY, day TEXT NOT NULL, uid TEXT NOT NULL, expires REAL NOT NULL)""")
        db.execute('CREATE INDEX IF NOT EXISTS recent_per_user ON recent(uid,ts)')

    @contextmanager
    def db(self, write=True):
        db=sqlite3.connect(self.root/'meter.sqlite',timeout=2,isolation_level=None)
        try:
            db.execute('PRAGMA synchronous=FULL')
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db
            db.commit()
        finally:
            db.close()

    @staticmethod
    def _purge(db, now):
        # A crashed worker can release a slot after its lease but never refunds unknown cost.
        db.execute('DELETE FROM pending WHERE expires<=?',(now,))
        db.execute('DELETE FROM recent WHERE ts<=?',(now-60,))

    def invite(self,uid,daily=5_000_000,rpm=5):
        if not (isinstance(uid,str) and re.fullmatch(r'[a-zA-Z0-9_-]{1,48}',uid) and
                type(daily) is int and RESERVE<=daily<=MAX_BUDGET and type(rpm) is int and 1<=rpm<=60):
            raise ValueError('Invalid alias, budget below reservation or RPM outside 1-60')
        token=secrets.token_urlsafe(32)
        with self.db() as db:
            db.execute('INSERT INTO members VALUES(?,?,?,?,1)',(uid,digest(token),daily,rpm))
        return token

    def revoke(self,uid):
        with self.db() as db:
            if db.execute('UPDATE members SET enabled=0 WHERE uid=?',(uid,)).rowcount!=1:
                raise ValueError('Unknown alias')
            db.execute('DELETE FROM pending WHERE uid=?',(uid,))
            db.execute('DELETE FROM recent WHERE uid=?',(uid,))

    def stopped(self):
        return (self.root/'STOP').exists()

    def stop(self):
        (self.root/'STOP').touch(exist_ok=True)
        with self.db() as db:
            db.execute('DELETE FROM pending')

    def check(self,token,reserve=False):
        if self.stopped():
            reject(503,'paused')
        if not isinstance(token,str) or not re.fullmatch('[A-Za-z0-9_-]{43}',token):
            reject(401,'invitation_required')
        with self.db(write=reserve) as db:
            row=db.execute('SELECT uid,daily,rpm FROM members WHERE hashed=? AND enabled=1',
                           (digest(token),)).fetchone()
            if not row:
                reject(401,'invitation_required')
            if not reserve:
                return
            uid,budget,rpm=row
            return self.reserve_in(db,uid,budget,rpm)

    def reserve_in(self,db,uid,budget,rpm,*,now=None):
        """Within the caller’s write transaction after that caller authenticates the member."""
        now=self.clock() if now is None else now
        day=datetime.fromtimestamp(now,CST).date().isoformat()
        self._purge(db,now)
        if db.execute('SELECT COUNT(*) FROM recent WHERE uid=?',(uid,)).fetchone()[0]>=rpm:
            reject(429,'per_minute_limit')
        active,own=db.execute('SELECT COUNT(*),COUNT(CASE WHEN uid=? THEN 1 END) FROM pending',
                              (uid,)).fetchone()
        if active>=self.concurrent or own>=self.per_user:
            reject(429,'in_flight_limit')
        personal,today=db.execute('''SELECT COALESCE(SUM(CASE WHEN uid=? THEN cost END),0),
                     COALESCE(SUM(cost),0) FROM meter WHERE day=?''',(uid,day)).fetchone()
        lifetime=db.execute('SELECT COALESCE(SUM(cost),0) FROM meter').fetchone()[0]
        upper=self.reservation
        if type(upper) is not int or not 0<upper<=RESERVE:
            reject(503,'price_unavailable')
        if personal+upper>budget or today+upper>self.limit or lifetime+upper>self.total:
            reject(429,'budget_reserved_or_spent')
        if self.stopped():
            reject(503,'paused')
        ticket=secrets.token_hex(16)
        db.execute('INSERT INTO pending VALUES(?,?,?,?)',(ticket,day,uid,now+LEASE))
        db.execute('INSERT INTO recent VALUES(?,?)',(uid,now))
        db.execute('''INSERT INTO meter(day,uid,cost,calls) VALUES(?,?,?,1) ON CONFLICT(day,uid)
                    DO UPDATE SET cost=cost+excluded.cost,calls=calls+1''',(day,uid,upper))
        return ticket

    def active(self,ticket):
        if self.stopped():
            return False
        with self.db(write=False) as db:
            return db.execute('''SELECT 1 FROM pending p JOIN members m ON p.uid=m.uid
                       WHERE p.ticket=? AND m.enabled=1 AND p.expires>?''',(ticket,self.clock())).fetchone() is not None

    def unconfirmed(self,ticket):
        """Drop only the concurrency slot, retaining the full charge for reconciliation."""
        with self.db() as db:
            db.execute('DELETE FROM pending WHERE ticket=?',(ticket,))

    def settle(self,ticket,cost,output_bytes=0):
        with self.db() as db:
            return self.settle_in(db,ticket,cost,output_bytes)

    def settle_in(self,db,ticket,cost,output_bytes=0):
        upper=self.reservation
        if (type(upper) is not int or not 0<upper<=RESERVE or
                type(cost) is not int or not 0<=cost<=upper or
                type(output_bytes) is not int or not 0<=output_bytes<=65536):
            raise ValueError('Invalid settlement')
        row=db.execute('''SELECT p.day,p.uid FROM pending p JOIN members m ON p.uid=m.uid
                          WHERE p.ticket=? AND m.enabled=1 AND p.expires>?''',(ticket,self.clock())).fetchone()
        if not row or self.stopped():
            return False
        if db.execute('UPDATE meter SET cost=cost-? WHERE day=? AND uid=? AND cost>=?',
                      (upper-cost,*row,upper)).rowcount!=1:
            raise ValueError('Inconsistent reservation')
        db.execute('''INSERT INTO settled VALUES(?,?,1,?) ON CONFLICT(day,uid)
            DO UPDATE SET confirmed=confirmed+1,output_bytes=output_bytes+excluded.output_bytes''',(*row,output_bytes))
        db.execute('DELETE FROM pending WHERE ticket=?',(ticket,))
        return True

    def summary(self):
        with self.db() as db:
            self._purge(db,self.clock())
            calls,cost=db.execute('SELECT coalesce(sum(calls),0),coalesce(sum(cost),0) FROM meter').fetchone()
            known,amount=db.execute('SELECT coalesce(sum(confirmed),0),coalesce(sum(output_bytes),0) FROM settled').fetchone()
            active=db.execute('SELECT count(*) FROM pending').fetchone()[0]
            return dict(attempts=calls,confirmed=known,unconfirmed=calls-known-active,inFlight=active,
                        reservedAndSpent=cost,confirmedTextBytes=amount,paused=self.stopped())
