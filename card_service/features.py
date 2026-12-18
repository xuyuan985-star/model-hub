"""Additive private pilot tables. Existing card/sessions tables stay v1 compatible."""
import hashlib
import re
import secrets

from archive import Problem, decode
import catalog

TERMS_VERSION = 'test-terms-v1'
STATS_VERSION = 'online-v1'
WINDOW = 300
AUDIT_DAYS = 7
PROFILE_FORMAT = 'preferences-v1'
PROFILE_MAX = 512
PROFILE = {
    'theme': ('auto', 'dark', 'light'), 'currency': ('USD', 'CNY'),
    'textModel': ('minimax-m4', 'deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-eco', 'glm-5.4'),
}
INV_PATTERN = re.compile(r'LD-[a-f0-9]{32}')

# One row per account for consent, one timestamp per participating session. No history.
SCHEMA = (
    'CREATE TABLE IF NOT EXISTS feature_schema(id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL)',
    '''CREATE TABLE IF NOT EXISTS account_info(
        owner INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        created INTEGER, stats_version TEXT NOT NULL DEFAULT '', epoch INTEGER NOT NULL DEFAULT 1)''',
    '''CREATE TABLE IF NOT EXISTS invites(
        digest BLOB PRIMARY KEY NOT NULL, expires INTEGER NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS stats_sessions(
        key BLOB PRIMARY KEY NOT NULL REFERENCES sessions(key) ON DELETE CASCADE,
        epoch INTEGER NOT NULL, seen INTEGER)''',
    'CREATE INDEX IF NOT EXISTS stats_seen ON stats_sessions(seen)',
    '''CREATE TABLE IF NOT EXISTS profiles(
        owner INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL CHECK(revision>0), saved INTEGER NOT NULL,
        checksum TEXT NOT NULL, content BLOB NOT NULL)''',
    '''CREATE TABLE IF NOT EXISTS admin_audit(
        at INTEGER NOT NULL, action TEXT NOT NULL, result INTEGER NOT NULL)''',
    'CREATE INDEX IF NOT EXISTS audit_time ON admin_audit(at)',
    '''CREATE TABLE IF NOT EXISTS operator_changes(
        at INTEGER NOT NULL, owner INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        operation TEXT NOT NULL, before_value TEXT NOT NULL, after_value TEXT NOT NULL)''',
    'CREATE INDEX IF NOT EXISTS operator_changes_time ON operator_changes(at)',
)


def schema(db):
    db.execute(SCHEMA[0])
    db.execute('INSERT OR IGNORE INTO feature_schema VALUES (1,1)')
    if db.execute('SELECT version FROM feature_schema WHERE id=1').fetchone()[0] != 1:
        raise RuntimeError('Unsupported pilot schema')
    for sql in SCHEMA[1:]+catalog.SCHEMA:
        db.execute(sql)
    # Existing accounts remain usable. Do not manufacture acceptance or a display name.
    columns = {row[1] for row in db.execute('PRAGMA table_info(account_info)')}
    for field in ('nickname', 'terms_version'):
        if field not in columns:
            db.execute('ALTER TABLE account_info ADD COLUMN '+field+' TEXT')
    for field, spec in (
        ('enabled', 'INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))'),
        ('go_at', 'INTEGER'),
        ('tier_override', "TEXT NOT NULL DEFAULT '' CHECK(tier_override IN ('','Plus','Pro'))"),
        ('change_seq', 'INTEGER NOT NULL DEFAULT 0'),
    ):
        if field not in columns:
            db.execute('ALTER TABLE account_info ADD COLUMN '+field+' '+spec)
    # No invented creation time or consent on upgrade from the original card pilot.
    db.execute('INSERT OR IGNORE INTO account_info(owner) SELECT id FROM accounts')
    db.execute("UPDATE account_info SET stats_version='', epoch=epoch+1 WHERE stats_version NOT IN ('',?)",
               (STATS_VERSION,))
    db.execute('''DELETE FROM stats_sessions WHERE NOT EXISTS (
        SELECT 1 FROM sessions s JOIN account_info i ON i.owner=s.owner
        WHERE s.key=stats_sessions.key AND i.stats_version=? AND stats_sessions.epoch=i.epoch)''',
               (STATS_VERSION,))


def profile(raw):
    if len(raw) > PROFILE_MAX:
        raise Problem(413, 'too_large')
    obj = decode(raw)
    if (type(obj) is not dict or set(obj) != set(PROFILE) or
            any(obj[k] not in allowed for k, allowed in PROFILE.items())):
        raise Problem(422, 'invalid_profile')
    return obj


def cleanup(db, now):
    db.execute('DELETE FROM reminders WHERE expires<=?', (now,))
    db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
    db.execute('DELETE FROM invites WHERE expires<=?', (now,))
    db.execute('UPDATE stats_sessions SET seen=NULL WHERE seen<? OR seen>?', (now-WINDOW, now))
    db.execute('DELETE FROM admin_audit WHERE at<=?', (now-AUDIT_DAYS*86400,))
    db.execute('DELETE FROM operator_changes WHERE at<=?', (now-AUDIT_DAYS*86400,))


def tier(row):
    return row['tier_override'] or ('Go' if row['go_at'] is not None else 'Free')


def invite_key(code):
    if not isinstance(code, str) or not INV_PATTERN.fullmatch(code):
        raise Problem(400, 'invalid_invite')
    return hashlib.sha256(code.encode('ascii')).digest()


def consent_state(db, owner, session_key):
    row = db.execute('''SELECT i.epoch,i.stats_version,g.epoch AS joined FROM account_info i
                        LEFT JOIN stats_sessions g ON g.key=? WHERE i.owner=?''',
                     (session_key, owner)).fetchone()
    enabled = row['stats_version'] == STATS_VERSION
    return dict(version=STATS_VERSION, revision=row['epoch'], granted=enabled,
                here=enabled and row['joined'] == row['epoch'])


def join(db, owner, key, epoch):
    if not db.execute('UPDATE account_info SET stats_version=? WHERE owner=? AND epoch=?',
                      (STATS_VERSION, owner, epoch)).rowcount:
        raise Problem(409, 'stats_changed')
    db.execute('INSERT OR IGNORE INTO stats_sessions(key,epoch) VALUES(?,?)', (key, epoch))


class Features:
    def issue(self, seconds=900):
        if type(seconds) is not int or not 1 <= seconds <= 86400:
            raise Problem(400, 'bad_lifetime')
        code = 'LD-' + secrets.token_hex(16)
        with self.connection(write=True) as db:
            now = int(self.clock())
            cleanup(db, now)
            db.execute('INSERT INTO invites VALUES(?,?)', (invite_key(code), now+seconds))
        return code

    def retract(self, code):
        with self.connection(write=True) as db:
            if not db.execute('DELETE FROM invites WHERE digest=?', (invite_key(code),)).rowcount:
                raise Problem(400, 'invalid_invite')

    def purge(self):
        with self.connection(write=True) as db:
            cleanup(db, int(self.clock()))

    def stats(self, token, action='read', params=None):
        with self.connection(write=action != 'read') as db:
            owner, key = self.owner(db, token), self.key(token)
            if action == 'withdraw':
                # No version check for withdrawal. Invalidate stale enables across all devices.
                db.execute("UPDATE account_info SET stats_version='',epoch=epoch+1 WHERE owner=?", (owner,))
                db.execute('DELETE FROM stats_sessions WHERE key IN (SELECT key FROM sessions WHERE owner=?)',
                           (owner,))
            elif action in ('join', 'pulse'):
                if (type(params) is not dict or set(params) != {'version', 'revision'} or
                        params['version'] != STATS_VERSION or type(params['revision']) is not int or
                        not 1 <= params['revision'] < 2**53):
                    raise Problem(403, 'stats_inactive')
                if action == 'join':
                    join(db, owner, key, params['revision'])
                else:
                    now = int(self.clock())
                    ok = db.execute('''UPDATE stats_sessions SET seen=?
                        WHERE key=? AND epoch=? AND EXISTS(
                          SELECT 1 FROM account_info WHERE owner=? AND epoch=? AND stats_version=?)''',
                        (now, key, params['revision'], owner, params['revision'], STATS_VERSION)).rowcount
                    if not ok:
                        raise Problem(403, 'stats_inactive')
                    return dict(ok=True, window=WINDOW)
            elif action != 'read':
                raise Problem(400, 'invalid_action')
            return consent_state(db, owner, key)

    def audit(self, action, status):
        if action not in ('login', 'logout', 'users', 'summary', 'denied', 'invite', 'retract', 'account', 'grant', 'ledger', 'binding'):
            raise ValueError('Invalid audit action')
        with self.connection(write=True) as db:
            now = int(self.clock())
            db.execute('DELETE FROM admin_audit WHERE at<=?', (now-AUDIT_DAYS*86400,))
            db.execute('INSERT INTO admin_audit VALUES(?,?,?)', (now, action, status))

    @staticmethod
    def _presence_count(db, now, active, args):
        return db.execute(active + 'SELECT count(*) FROM active', args).fetchone()[0]

    @classmethod
    def _presence(cls, db, now):
        # The named rows are limited to individually opted-in sessions. The
        # account service also counts foreground sessions in its total only.
        active = '''WITH active AS (
            SELECT s.owner,MAX(p.seen) AS seen FROM stats_sessions p
            JOIN sessions s ON s.key=p.key JOIN account_info i ON s.owner=i.owner
            WHERE s.expires>? AND p.seen>=? AND p.seen<=? AND p.epoch=i.epoch
                AND i.stats_version=? AND i.enabled=1
            GROUP BY s.owner) '''
        args = (now, now-WINDOW, now, STATS_VERSION)
        return active, args, cls._presence_count(db, now, active, args)

    def online_count(self):
        with self.connection() as db:
            now = int(self.clock())
            return dict(asOf=now, online=self._presence(db, now)[2], window=WINDOW)

    def users(self, page=1, limit=20, *, search='', dashboard=False):
        if type(page) is not int or not 1 <= page <= 1000000 or type(limit) is not int or not 1 <= limit <= 50:
            raise Problem(400, 'invalid_page')
        if type(search) is not str or len(search) > 64 or (search and not search.isprintable()):
            raise Problem(400, 'invalid_search')
        term = search.strip()
        with self.connection() as db:
            now = int(self.clock())
            active, args, online = self._presence(db, now)
            today = (now + 28800) // 86400 * 86400 - 28800
            summary = db.execute('''SELECT count(*) total, count(*) FILTER(WHERE enabled) enabled,
                count(*) FILTER(WHERE created BETWEEN ? AND ?) today,
                count(*) FILTER(WHERE enabled AND stats_version=?) opted
                FROM account_info''', (today, now, STATS_VERSION)).fetchone()
            tables = ' FROM accounts a JOIN account_info i ON a.id=i.owner '
            where = ''' WHERE a.id=? OR instr(lower(a.name),lower(?)) OR
                        instr(lower(coalesce(i.nickname,'')),lower(?))''' if term else ''
            values = (term.lstrip('#'), term, term) if term else ()
            total = summary['total']
            matches = db.execute('SELECT count(*)'+tables+where, values).fetchone()[0] if term else total
            rows = db.execute(active + '''SELECT a.id,a.name,i.created,i.stats_version,t.seen,i.nickname,
                i.enabled,i.tier_override,i.go_at,i.change_seq''' + tables +
                ' LEFT JOIN active t ON t.owner=a.id '+where+' ORDER BY a.id LIMIT ? OFFSET ?',
                args + values + (limit, (page-1)*limit))
            users = []
            for r in rows:
                item = dict(accountId=r['name'], createdAt=r['created'], lastActive=r['seen'],
                            status=('online' if r['seen'] is not None else
                                    'offline' if r['stats_version'] == STATS_VERSION else 'not_opted_in'))
                if r['nickname']:
                    item['displayName'] = r['nickname']
                if dashboard:
                    item.update(id=r['id'], enabled=bool(r['enabled']), tier=tier(r),
                                baseTier='Go' if r['go_at'] is not None else 'Free',
                                revision=r['change_seq'])
                users.append(item)
            result = dict(asOf=now, online=online, window=WINDOW, total=total, page=page, limit=limit, users=users)
            if dashboard:
                result.update(enabled=summary['enabled'], disabled=total-summary['enabled'],
                              optedIn=summary['opted'], today=summary['today'], matched=matches)
                if not summary['opted'] and not getattr(self, 'account_console', False):
                    result['online'] = None
            return result

    def operator_change(self, owner, revision, change, value):
        """Private operator capability, never routed by the application listener."""
        if type(owner) is not int or not 0 < owner < 2**53 or type(revision) is not int or not 0 <= revision < 2**53:
            raise Problem(400, 'invalid_change')
        if not ((change == 'enabled' and type(value) is bool) or
                (change == 'tier' and value in ('base', 'Plus', 'Pro'))):
            raise Problem(400, 'invalid_change')
        with self.connection(write=True) as db:
            r = db.execute('SELECT * FROM account_info WHERE owner=? AND change_seq=?',
                           (owner, revision)).fetchone()
            if not r:
                raise Problem(409, 'account_changed')
            if change == 'enabled':
                if bool(r['enabled']) == value:
                    raise Problem(409, 'account_changed')
                db.execute('UPDATE account_info SET enabled=?, change_seq=change_seq+1 WHERE owner=?', (int(value), owner))
                if not value:
                    db.execute('UPDATE accounts SET generation=generation+1 WHERE id=?', (owner,))
                    db.execute('DELETE FROM sessions WHERE owner=?', (owner,))
                before, after = str(r['enabled']), str(int(value))
            else:
                before, after = r['tier_override'] or 'base', value
                if before == after:
                    raise Problem(409, 'account_changed')
                db.execute('UPDATE account_info SET tier_override=?, change_seq=change_seq+1 WHERE owner=?',
                           ('' if value == 'base' else value, owner))
            db.execute('INSERT INTO operator_changes(at,owner,operation,before_value,after_value) VALUES(?,?,?,?,?)',
                       (int(self.clock()), owner, change, before, after))
        return dict(ok=True)

    def open_invites(self):
        # Only opaque handles made from the high-entropy invite digest. No second read
        # of a usable code, even by another operator.
        with self.connection() as db:
            return [dict(handle=row[0], expires=row[1]) for row in db.execute(
                'SELECT lower(hex(digest)),expires FROM invites WHERE expires>? ORDER BY expires DESC,rowid DESC LIMIT 20',
                (int(self.clock()),))]

    def cancel_invite(self, handle):
        if not isinstance(handle, str) or not re.fullmatch('[0-9a-f]{64}', handle):
            raise Problem(400, 'invalid_invite')
        with self.connection(write=True) as db:
            if not db.execute('DELETE FROM invites WHERE digest=? AND expires>?',
                              (bytes.fromhex(handle), int(self.clock()))).rowcount:
                raise Problem(409, 'invalid_invite')
        return dict(ok=True)
