"""Staging-only public-pool storage. Not registered with any HTTP server.

Callers must supply verified account IDs/roles, never request-body claims.
Local WebView XP is display-only; no credential issuance is implemented.
"""
from contextlib import contextmanager
from sqlite3 import connect

WINDOWS = ('fiveHour', 'sevenDay')
MAX_AGE = 900

class Pool:
    def __init__(self, db_path):
        self.path = db_path
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS pool_quota (
                  name TEXT PRIMARY KEY, remaining INTEGER NOT NULL,
                  tokens INTEGER NOT NULL, observed INTEGER NOT NULL,
                  reset INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS pool_application (
                  account TEXT PRIMARY KEY, route TEXT NOT NULL,
                  status TEXT NOT NULL);
            """)

    @contextmanager
    def db(self):
        db = connect(self.path)
        try:
            with db:
                yield db
        finally:
            db.close()

    def set_snapshot(self, rows, *, now, authorized_sync=False):
        if authorized_sync is not True:
            raise PermissionError('quota sync authority required')
        if set(rows) != set(WINDOWS):
            raise ValueError('both supported windows required')
        parsed = []
        for name in WINDOWS:
            row = rows[name]
            pct, tokens, observed, reset = (row[k] for k in ('remaining','tokens','observedAt','resetAt'))
            if (any(type(n) is not int for n in (pct,tokens,observed,reset)) or
                not 0 <= pct <= 100 or not 0 <= tokens <= 2**53-1 or
                not 0 < observed <= now < reset or reset-observed > (18000 if name=='fiveHour' else 604800)):
                raise ValueError('invalid quota values')
            parsed.append((name,pct,tokens,observed,reset))
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            for row in parsed:
                old = db.execute('SELECT observed FROM pool_quota WHERE name=?',row[:1]).fetchone()
                if old and old[0] >= row[3]:
                    raise ValueError('snapshot replay or rollback')
                db.execute('INSERT OR REPLACE INTO pool_quota VALUES (?,?,?,?,?)',row)

    def snapshot(self, *, now):
        with self.db() as db:
            out = {name: None for name in WINDOWS}
            for name,pct,tokens,observed,reset in db.execute('SELECT * FROM pool_quota'):
                out[name] = dict(remaining=pct,tokens=tokens,observedAt=observed,
                                 resetAt=reset,stale=now-observed>MAX_AGE or now>=reset)
            return out

    @staticmethod
    def _account(authenticated_account):
        if not isinstance(authenticated_account,str) or not authenticated_account.strip():
            raise PermissionError('authenticated account required')
        return authenticated_account

    def apply(self, authenticated_account, route, *, verified_xp=False):
        owner = self._account(authenticated_account)
        if route not in ('xp','promo'):
            raise ValueError('unknown route')
        if route == 'xp' and verified_xp is not True:
            raise PermissionError('trusted XP verification required')
        with self.db() as db:
            db.execute('INSERT OR IGNORE INTO pool_application VALUES (?,?,?)',
                       (owner,route,'confirmed' if route=='xp' else 'pending'))
            if route == 'xp':
                # Either route can qualify the same account, even if the
                # promotional application was submitted before verified XP.
                db.execute("UPDATE pool_application SET route='xp',status='confirmed' "
                           "WHERE account=? AND status='pending'",(owner,))

            return db.execute('SELECT route,status FROM pool_application WHERE account=?',(owner,)).fetchone()

    def application(self, authenticated_account):
        owner = self._account(authenticated_account)
        with self.db() as db:
            return db.execute('SELECT route,status FROM pool_application WHERE account=?',(owner,)).fetchone()

    def approve_promo(self, target_account, *, authorized_admin=False):
        if authorized_admin is not True:
            raise PermissionError('admin verification required')
        owner = self._account(target_account)
        with self.db() as db:
            result = db.execute("UPDATE pool_application SET status='confirmed' WHERE account=? AND route='promo'",
                                (owner,))
            return result.rowcount == 1
