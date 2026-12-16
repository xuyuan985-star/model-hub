"""Isolated, synthetic-only reward wallet. The regular card server never enables this module."""
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import sqlite3
import sys
import threading
import time

from archive import Problem, decode
from storage import Vault
from features import tier
from server import LocalServer, PORT, tls_context

# Use the existing test provider and the same meter SQL, not a duplicate HTTP credential store.
if not Path(__file__).with_name('meter.py').is_file():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'relay'))
from fastapi import HTTPException
from gateway import usage_info
from meter import Ledger, RESERVE, MAX_BUDGET, CST
from mock_source import MODEL, MockSource, RESPONSE

FORMAT = 'points-lab-v2'
DB = 'points-direct.sqlite'
OPS = ('sign', 'start', 'answer', 'use', 'go')
PAGE = 12
HEX = re.compile('[a-f0-9]{32}')


def require(ok, status=400, code='invalid_action'):
    if not ok:
        raise Problem(status, code)


def digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


# All monetary arithmetic is local to the service. The wire format contains only
# decimal point amounts. Never return this table or monetary costs in a response.
_PER_POINT = 100_000  # Fixed-point ledger precision, five decimal places.
_PROMPT_BOUND = 64
_OUTPUT_BOUND = 24
_DEFAULT_RATE = {'deepseek-flash': {'input': 2, 'output': 8}}
_PRICE_FILE = 'model-rates.json'


# The sample limits exist only in a fresh synthetic fixture. Missing/invalid policy
# never enables a provider. The rolling counter covers all models on the account.
_PERIOD = 5*60*60
_TIERS = ('Free', 'Go', 'Plus', 'Pro')
_TIER_FILE = 'tier-limits.json'
_GRANT_FILE = 'grant-policy.json'
_TEST_CAPS = dict(Free='0.05', Go='0.2', Plus='1', Pro='2')
_TEST_GRANTS = dict(maxEach=50, maxPerAccountDay=100, maxPerDay=500)
_REASONS = ('event', 'correction', 'trial')
_BADGES = ('pair.first', 'pair.second')


def _settings(root, name, fields):
    try:
        raw = (Path(root)/name).read_bytes()
        if len(raw) <= 2048:
            obj = decode(raw)
            if type(obj) is dict and set(obj)==set(fields):
                return obj
    except (OSError, Problem):
        pass
    return None


def limits(root):
    obj = _settings(root, _TIER_FILE, _TIERS)
    if not obj:
        return {}
    result = {}
    for key, text in obj.items():
        if type(text) is not str or not re.fullmatch(r'(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,5})?', text):
            return {}
        whole, _, tail = text.partition('.')
        result[key] = int(whole)*_PER_POINT + int(tail.ljust(5,'0'))
    return result


def grant_rules(root):
    p = _settings(root, _GRANT_FILE, _TEST_GRANTS)
    return p if p and all(type(v) is int and 1 <= v <= 1_000_000 for v in p.values()) else {}


def extend(db):
    if 'settled_at' not in {r[1] for r in db.execute('PRAGMA table_info(point_entries)')}:
        db.execute('ALTER TABLE point_entries ADD COLUMN settled_at INTEGER')
        db.execute("UPDATE point_entries SET settled_at=at WHERE action='use' AND status='ok'")
    db.execute('CREATE INDEX IF NOT EXISTS charge_window ON point_entries(owner,action,status,settled_at)')
    db.execute('''CREATE TABLE IF NOT EXISTS earned_badges(
        owner INTEGER NOT NULL, badge TEXT NOT NULL, day TEXT NOT NULL,
        proof TEXT NOT NULL UNIQUE, seq INTEGER NOT NULL, xp INTEGER NOT NULL CHECK(xp>0),
        PRIMARY KEY(owner,badge,day), UNIQUE(owner,seq),
        FOREIGN KEY(owner,seq) REFERENCES point_entries(owner,seq))''')
    db.execute('''CREATE TABLE IF NOT EXISTS operator_grants(
        request TEXT PRIMARY KEY, owner INTEGER NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL,
        seq INTEGER NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), reason TEXT NOT NULL,
        UNIQUE(owner,seq), FOREIGN KEY(owner,seq) REFERENCES point_entries(owner,seq))''')
    db.execute('CREATE INDEX IF NOT EXISTS grant_days ON operator_grants(day,owner)')


def plan_state(db, owner, now, held, caps, upper):
    info = db.execute('SELECT * FROM account_info WHERE owner=?',(owner,)).fetchone()
    current = tier(info)
    limit = caps.get(current)
    # A reservation never expires out of the account window while its result is
    # unknown. A verified charge occupies the window from settlement, not dispatch.
    entries = db.execute("""SELECT settled_at, SUM(-change) AS spent FROM point_entries
                          WHERE owner=? AND action='use' AND status='ok' AND settled_at>?
                          GROUP BY settled_at ORDER BY settled_at""", (owner,now-_PERIOD)).fetchall()
    spent = sum(e['spent'] for e in entries)
    used = held + spent
    next_at = entries[0]['settled_at']+_PERIOD if entries else None
    fits = limit is not None and upper is not None and used+upper<=limit
    resumes = None
    if not fits and limit is not None and upper is not None and held+upper<=limit:
        left = used
        for item in entries:
            left -= item['spent']
            if left+upper<=limit:
                resumes=item['settled_at']+_PERIOD
                break
    return dict(tier=current, claimable=current=='Free' and info['go_at'] is None,
                window=dict(seconds=_PERIOD, used=display(used), spent=display(spent), held=display(held),
                            limit=display(limit) if limit is not None else None, nextAt=next_at,
                            availableAt=resumes, fits=fits))


def display(units):
    """Canonical decimal string for an integer balance, no rounding through float."""
    value, remainder = divmod(abs(units), _PER_POINT)
    fraction = f'.{remainder:05d}'.rstrip('0') if remainder else ''
    return ('-' if units < 0 else '') + str(value) + fraction


@dataclass(frozen=True)
class Quote:
    prompt: int
    completion: int

    def bill(self, prompt, completion):
        if (type(prompt) is not int or type(completion) is not int or
                not 1 <= prompt <= _PROMPT_BOUND or not 1 <= completion <= _OUTPUT_BOUND):
            raise ValueError('Unknown usage')
        return prompt * self.prompt + completion * self.completion

    @property
    def upper(self):
        return self.bill(_PROMPT_BOUND, _OUTPUT_BOUND)


def read_quote(root):
    # Do not substitute an example rate for absent, invalid or ambiguous prices.
    def distinct(entries):
        if len(dict(entries)) != len(entries):
            raise ValueError('Duplicate rates')
        return dict(entries)
    try:
        rates = json.loads((Path(root)/_PRICE_FILE).read_text('utf-8'), object_pairs_hook=distinct)
        row = rates[MODEL]
        if (type(row) is not dict or set(row) != {'input','output'} or
                not all(type(v) is int and 0 < v <= RESERVE for v in row.values())):
            return None
        quote = Quote(row['input'], row['output'])
        return quote if quote.upper <= RESERVE else None
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        return None


@dataclass(frozen=True)
class Rules:
    sign: int = 6
    win: int = 4
    wins: int = 2
    starts: int = 5
    seconds: int = 180
    account_budget: int = 5_000_000
    daily_budget: int = 50_000_000
    total_budget: int = 280_000_000
    rpm: int = 4

    def __post_init__(self):
        if (any(type(n) is not int or n < 0 or n > MAX_BUDGET for n in asdict(self).values()) or
                not 1 <= self.rpm <= 60 or not 30 <= self.seconds <= 600 or
                not 0 <= self.wins <= min(self.starts, len(_BADGES)) or not 0 <= self.starts <= 50 or
                not 1 <= self.win <= 10000 or self.sign > 10000):
            raise ValueError('Invalid synthetic reward policy')


class RewardMeter(Ledger):
    """Meter and wallet use the same transaction. No bearer is created."""
    def __init__(self, vault, rules, quote):
        self.vault = vault
        self.clock = vault.clock
        self.root = Path(vault.path).parent
        self.limit, self.total = rules.daily_budget, rules.total_budget
        self.per_user, self.concurrent = 1, 4
        self.reservation = quote.upper if quote else 0

    def db(self, write=True):
        return self.vault.connection(write=write)


def initialize(root, rules=Rules(), clock=time.time):
    """Refuse any existing directory. Never upgrade an existing account/backup database."""
    root = Path(root)
    root.mkdir(mode=0o700, parents=True, exist_ok=False)
    vault = Vault(root/DB, clock=clock)
    vault.init()
    with vault.connection(write=True) as db:
        db.execute('CREATE TABLE synthetic_rewards (format TEXT PRIMARY KEY)')
        db.execute('INSERT INTO synthetic_rewards VALUES(?)', (FORMAT,))
        db.execute('''CREATE TABLE balances(
            owner INTEGER PRIMARY KEY REFERENCES accounts(id),
            available INTEGER NOT NULL CHECK(typeof(available)='integer' AND available>=0),
            revision INTEGER NOT NULL, salt TEXT NOT NULL)''')
        db.execute('''CREATE TABLE point_entries(
            owner INTEGER NOT NULL REFERENCES balances(owner), seq INTEGER NOT NULL, action TEXT NOT NULL,
            request TEXT NOT NULL, contract TEXT NOT NULL, event TEXT NOT NULL,
            day TEXT NOT NULL, at INTEGER NOT NULL, change INTEGER NOT NULL,
            after_amount INTEGER NOT NULL CHECK(after_amount>=0), status TEXT NOT NULL,
            ticket TEXT UNIQUE, held INTEGER NOT NULL DEFAULT 0 CHECK(held>=0),
            dispatched INTEGER NOT NULL DEFAULT 0, tokens INTEGER,
            PRIMARY KEY(owner,seq), UNIQUE(owner,request), UNIQUE(owner,event))''')
        db.execute('CREATE INDEX daily_entries ON point_entries(owner,day,action)')
        db.execute('CREATE INDEX outstanding ON point_entries(status,owner)')
        db.execute('''CREATE TABLE challenge(
            owner INTEGER PRIMARY KEY REFERENCES balances(owner), nonce TEXT NOT NULL UNIQUE, day TEXT NOT NULL,
            expires INTEGER NOT NULL, numbers TEXT NOT NULL, target INTEGER NOT NULL)''')
        Ledger.create_tables(db)
        extend(db)
    (root/_TIER_FILE).write_text(json.dumps(_TEST_CAPS,indent=2)+'\n',encoding='utf-8')
    (root/_GRANT_FILE).write_text(json.dumps(_TEST_GRANTS,indent=2)+'\n',encoding='utf-8')
    (root/'policy.json').write_text(json.dumps(asdict(rules), indent=2)+'\n', encoding='utf-8')
    (root/_PRICE_FILE).write_text(json.dumps(_DEFAULT_RATE,indent=2)+'\n',encoding='utf-8')
    return vault


def load(root):
    root = Path(root)
    path = root/DB
    if not path.is_file():
        raise ValueError('Initialize a new disposable points-direct database first')
    rules = Rules(**json.loads((root/'policy.json').read_text(encoding='utf-8')))
    vault = Vault(path)
    lab = Points(vault, rules)
    vault.init()
    return lab


def moment(now):
    # The lab's Asia/Shanghai accounting day uses UTC+08:00 even on a UTC host.
    local = datetime.fromtimestamp(now, CST)
    tomorrow = (local+timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return local.date().isoformat(), int(tomorrow.timestamp())


def public_entry(row):
    return dict(seq=row['seq'], action=row['action'], day=row['day'], at=row['at'],
                points=display(row['change']), balance=display(row['after_amount']),
                held=display(row['held']), status=row['status'], tokens=row['tokens'])


def history(db, owner, before=None):
    rows = db.execute('''SELECT * FROM point_entries WHERE owner=? AND seq<?
                         ORDER BY seq DESC LIMIT ?''', (owner, before or 2**62, PAGE+1)).fetchall()
    return dict(entries=[public_entry(r) for r in rows[:PAGE]], more=len(rows) > PAGE)


class Points:
    def __init__(self, vault, rules=Rules()):
        if Path(vault.path).name != DB:
            raise ValueError('Not a synthetic reward store')
        with vault.connection(write=True) as db:
            if db.execute('SELECT format FROM synthetic_rewards').fetchone()[0] != FORMAT:
                raise ValueError('Missing isolated reward marker')
            extend(db)
        self.root=Path(vault.path).parent
        self.caps=limits(self.root)
        self.grants=grant_rules(self.root)
        self.vault, self.rules = vault, rules
        self.quote = read_quote(Path(vault.path).parent)
        self.meter = RewardMeter(vault, rules, self.quote)
        self.source = MockSource()
        self.policy = digest([FORMAT, MODEL, asdict(rules), asdict(self.quote) if self.quote else None,
                              _PROMPT_BOUND, _OUTPUT_BOUND, self.caps])

    def grants_enabled(self):
        return bool(self.grants and self.grants==grant_rules(self.root))

    def grant(self, owner, request, amount, reason):
        """Only an explicitly authorised private operator can reach this method.
        Its ledger receipt and grant audit are committed together."""
        require(type(owner) is int and 0 < owner < 2**53 and type(request) is str and HEX.fullmatch(request)
                and type(amount) is int and 0 < amount <= 1_000_000 and reason in _REASONS)
        with self.vault.connection(write=True) as db:
            now = int(self.vault.clock())
            existing = db.execute('SELECT * FROM operator_grants WHERE request=?', (request,)).fetchone()
            if existing:
                require((existing['owner'],existing['amount'],existing['reason'])==(owner,amount,reason),
                        409,'request_conflict')
                return dict(seq=existing['seq'], replay=True)
            require(self.grants_enabled() and not self.meter.stopped(),503,'grants_paused')
            require(db.execute('SELECT 1 FROM account_info WHERE owner=? AND enabled=1',(owner,)).fetchone(),
                    409,'account_disabled')
            state = self._state(db,owner,now)
            require(not state['pending'],429,'in_flight_limit')
            total, own = db.execute('''SELECT coalesce(SUM(amount),0),
                coalesce(SUM(CASE WHEN owner=? THEN amount END),0) FROM operator_grants WHERE day=?''',
                                    (owner,state['day'])).fetchone()
            require(amount<=self.grants['maxEach'] and total+amount<=self.grants['maxPerDay']
                    and own+amount<=self.grants['maxPerAccountDay'],409,'grant_limit')
            seq=state['revision']+1
            change=amount*_PER_POINT
            db.execute('UPDATE balances SET revision=?,available=available+?,salt=? WHERE owner=?',
                       (seq,change,secrets.token_hex(16),owner))
            balance=db.execute('SELECT available FROM balances WHERE owner=?',(owner,)).fetchone()[0]
            db.execute("""INSERT INTO point_entries(owner,seq,action,request,contract,event,day,at,change,
                          after_amount,status) VALUES(?,?,'grant',?,?,?,?,?,?,?,'ok')""",
                       (owner,seq,'grant:'+request,digest([owner,request,amount,reason]),'grant:'+request,
                        state['day'],now,change,balance))
            db.execute('INSERT INTO operator_grants VALUES(?,?,?,?,?,?,?)',
                       (request,owner,state['day'],now,seq,amount,reason))
            return dict(seq=seq,replay=False)

    def operator_ledger(self, owner, before=None):
        require(type(owner) is int and 0 < owner < 2**53 and
                (before is None or type(before) is int and 0 < before < 2**53))
        with self.vault.connection() as db:
            require(db.execute('SELECT 1 FROM accounts WHERE id=?',(owner,)).fetchone(),404,'no_test_account')
            account=db.execute('SELECT available FROM balances WHERE owner=?',(owner,)).fetchone()
            entries=history(db,owner,before)
            for entry in entries['entries']:
                if entry['action']=='grant':
                    row=db.execute('SELECT reason FROM operator_grants WHERE owner=? AND seq=?',
                                   (owner,entry['seq'])).fetchone()
                    entry['reason']=row['reason'] if row else None
            return dict(**entries,balance=display(account['available'] if account else 0),
                        maxEach=self.grants['maxEach'] if self.grants_enabled() and not self.meter.stopped() else 0)

    @staticmethod
    def _release(db, row):
        """Only before dispatch or with a definitive no-execution acknowledgement."""
        upper, uid = row['held'], 'points-'+str(row['owner'])
        if db.execute('''UPDATE meter SET cost=cost-?,calls=calls-1
                         WHERE day=? AND uid=? AND cost>=? AND calls>0''',
                      (upper, row['day'], uid, upper)).rowcount != 1:
            raise ValueError('Missing meter reservation')
        db.execute('DELETE FROM pending WHERE ticket=?', (row['ticket'],))
        Points._post(db, row, 'released', 0)

    @staticmethod
    def _post(db, row, status, cost, tokens=None, settled_at=None):
        # No other wallet mutation can pass while this user's row is pending.
        # New salt invalidates quotes read during a hold, even if the balance is unchanged.
        refund = row['held'] - cost
        if not 0 <= refund <= row['held']:
            raise ValueError('Invalid final charge')
        if db.execute('''UPDATE balances SET available=available+?,salt=?
                         WHERE owner=? AND revision=? AND available=?''',
                      (refund, secrets.token_hex(16), row['owner'], row['seq'], row['after_amount'])).rowcount != 1:
            raise ValueError('Wallet no longer matches hold')
        if db.execute("""UPDATE point_entries SET status=?,change=?,held=0,after_amount=after_amount+?,tokens=?,settled_at=?
                         WHERE ticket=? AND status='pending'""",
                      (status, -cost, refund, tokens, settled_at, row['ticket'])).rowcount != 1:
            raise ValueError('Hold already finalized')

    @staticmethod
    def _unknown(db, row):
        db.execute('DELETE FROM pending WHERE ticket=?', (row['ticket'],))
        db.execute("""UPDATE point_entries SET status='unconfirmed'
                      WHERE ticket=? AND status='pending'""", (row['ticket'],))
        db.execute('UPDATE balances SET salt=? WHERE owner=?',(secrets.token_hex(16), row['owner']))

    def _reconcile(self, db, owner, now):
        self.meter._purge(db, now)
        stale = db.execute("""SELECT * FROM point_entries WHERE owner=? AND status='pending'
                             AND NOT EXISTS (SELECT 1 FROM pending WHERE pending.ticket=point_entries.ticket)""",
                           (owner,)).fetchall()
        for row in stale:
            if row['dispatched']:
                self._unknown(db, row)
            else:
                self._release(db, row)

    def _priced(self):
        return self.quote is not None and read_quote(Path(self.vault.path).parent)==self.quote

    def _state(self, db, owner, now):
        priced = self._priced()
        day, midnight = moment(now)
        self._reconcile(db, owner, now)
        db.execute('INSERT OR IGNORE INTO balances VALUES(?,0,0,?)', (owner, secrets.token_hex(16)))
        wallet = db.execute('SELECT * FROM balances WHERE owner=?', (owner,)).fetchone()
        change_seq=db.execute('SELECT change_seq FROM account_info WHERE owner=?',(owner,)).fetchone()[0]
        stamps = {op: digest([owner, wallet['salt'], wallet['revision'], op, day, self.policy, change_seq])[:32]
                  for op in OPS if op != 'use' or priced}
        counts = {r['action']:r['n'] for r in db.execute('''SELECT action,COUNT(*) n FROM point_entries
                      WHERE owner=? AND day=? GROUP BY action''', (owner,day))}
        stats = db.execute('''SELECT COALESCE(SUM(confirmed),0),COALESCE(SUM(CASE WHEN day=? THEN confirmed END),0)
                              FROM settled WHERE uid=?''',(day, 'points-'+str(owner))).fetchone()
        held, pending = db.execute("""SELECT COALESCE(SUM(held),0),COUNT(CASE WHEN status='pending' THEN 1 END)
                          FROM point_entries WHERE owner=? AND status IN ('pending','unconfirmed')""",(owner,)).fetchone()
        db.execute('DELETE FROM challenge WHERE owner=? AND (expires<=? OR day<>?)', (owner, now, day))
        puzzle = db.execute('SELECT * FROM challenge WHERE owner=?', (owner,)).fetchone()
        active = (dict(round=puzzle['nonce'], numbers=json.loads(puzzle['numbers']), target=puzzle['target'],
                       expires=puzzle['expires']) if puzzle else None)
        plan = plan_state(db, owner, now, held, self.caps if limits(self.root)==self.caps else {},
                          self.quote.upper if priced else None)
        badges = [dict(id=r['badge'], day=day, xp=r['xp']) for r in db.execute(
            'SELECT badge,xp FROM earned_badges WHERE owner=? AND day=? ORDER BY seq', (owner,day))]
        xp = db.execute('SELECT coalesce(sum(xp),0) FROM earned_badges WHERE owner=?',(owner,)).fetchone()[0]
        return dict(format=FORMAT, day=day, now=now, resets=midnight, revision=wallet['revision'],
                    **plan, achievementXp=xp, achievements=badges,
                    balance=display(wallet['available']), held=display(held), pending=bool(pending),
                    callsToday=stats[1], callsTotal=stats[0], signed='sign' in counts,
                    starts=counts.get('start',0), wins=counts.get('win',0),
                    estimate=display(self.quote.upper) if priced else None,
                    affordable=bool(priced and wallet['available']>=self.quote.upper),
                    rules={k:getattr(self.rules,k) for k in ('sign','win','wins','starts','seconds')},
                    puzzle=active, requests=stamps, paused=self.meter.stopped())

    def snapshot(self, token, request=None, replay=False):
        with self.vault.connection(write=True) as db:
            owner = self.vault.owner(db, token)
            state = self._state(db, owner, int(self.vault.clock()))
            state.update(history(db, owner))
            if request:
                row = db.execute('SELECT * FROM point_entries WHERE owner=? AND request=?',
                                 (owner,request)).fetchone()
                if row:
                    state['result'] = dict(public_entry(row), replay=replay)
                    if row['action']=='use' and row['status']=='ok':
                        state['result']['response'] = RESPONSE
            return state

    @staticmethod
    def _check(op, payload):
        require(op in OPS or op=='history', 404, 'not_found')
        require(type(payload) is dict)
        if op=='history':
            require(set(payload)=={'before'} and type(payload['before']) is int and 1<=payload['before']<2**53)
            return
        required = {'requestId','round','choice'} if op=='answer' else {'requestId'}
        require(set(payload)==required and isinstance(payload['requestId'],str) and HEX.fullmatch(payload['requestId']))
        if op=='answer':
            require(isinstance(payload['round'],str) and HEX.fullmatch(payload['round']))
            values = payload['choice']
            require(type(values) is list and len(values)==2 and all(type(i) is int and 0<=i<6 for i in values)
                    and values[0]!=values[1])

    def action(self, token, op, payload):
        self._check(op, payload)
        with self.vault.connection(write=True) as db:
            owner = self.vault.owner(db, token)
            if op=='history':
                self._reconcile(db, owner, int(self.vault.clock()))
                return history(db, owner, payload['before'])
            req = payload['requestId']
            contract = digest([op, payload])
            previous = db.execute('SELECT contract FROM point_entries WHERE owner=? AND request=?',
                                  (owner,req)).fetchone()
            ticket = None
            if previous:
                require(previous['contract']==contract,409,'request_conflict')
            else:
                state = self._state(db, owner, int(self.vault.clock()))
                require(not state['paused'],503,'paused')
                require(op!='use' or state['estimate'] is not None,503,'price_unavailable')
                require(not state['pending'],429,'in_flight_limit')
                require(state['requests'][op]==req,409,'stale_wallet')
                if op=='go' and not state['claimable']:
                    claimed=db.execute("SELECT request FROM point_entries WHERE owner=? AND event='plan:go'",(owner,)).fetchone()
                    require(claimed,409,'tier_unavailable')
                    req,previous=claimed[0],True
                else:
                    ticket = self._apply(db, owner, state, op, payload, contract)
        # A failed client response cannot trigger a second upstream call: the durable receipt
        # is already committed. Never hold a SQLite lock while the test provider is running.
        if ticket:
            self._invoke(ticket)
        return self.snapshot(token, req, previous is not None)

    def _apply(self, db, owner, state, op, payload, contract):
        r = self.rules
        req, day, now = payload['requestId'], state['day'], state['now']
        seq = state['revision']+1
        event = op+':'+req
        points, held, ticket = 0, 0, None
        badge = None
        if op=='go':
            require(db.execute("""UPDATE account_info SET go_at=?,change_seq=change_seq+1
                     WHERE owner=? AND go_at IS NULL AND tier_override='' AND enabled=1""",
                    (now,owner)).rowcount==1,409,'tier_unavailable')
            event='plan:go'
        elif op=='sign':
            require(not state['signed'],409,'already_signed')
            event, points = 'sign:'+day, r.sign
        elif op=='start':
            require(not state['puzzle'],409,'round_active')
            require(state['starts']<r.starts and state['wins']<r.wins,429,'daily_game_limit')
            rng = secrets.SystemRandom()
            numbers = rng.sample(range(1,30),6)
            target = sum(rng.sample(numbers,2))
            db.execute('INSERT INTO challenge VALUES(?,?,?,?,?,?)',
                       (owner,secrets.token_hex(16),day,min(state['resets'], now+r.seconds),
                        json.dumps(numbers,separators=(',',':')),target))
        elif op=='answer':
            active = state['puzzle']
            require(active and active['round']==payload['round'] and now<active['expires'],409,'round_closed')
            event = 'round:'+active['round']
            # Only indices are accepted. Never trust a score, target, date or client game file.
            correct = sum(active['numbers'][i] for i in payload['choice'])==active['target']
            if correct:
                require(state['wins']<r.wins,429,'daily_game_limit')
                # The server awards a daily badge only after validating its own
                # challenge. No client XP, badge name or imported score is accepted.
                badge = _BADGES[state['wins']]
                event = 'achievement:'+day+':'+badge
                op, points = 'win', r.win
            else:
                op = 'miss'
            require(db.execute('DELETE FROM challenge WHERE owner=? AND nonce=?',
                               (owner,active['round'])).rowcount==1,409,'round_closed')
        elif op=='use':
            require(state['window']['limit'] is not None,503,'tier_unavailable')
            require(state['affordable'],409,'not_enough_points')
            require(state['window']['fits'],429,'window_full')
            uid = 'points-'+str(owner)
            # A synthetic membership has no bearer and cannot log in to the relay.
            db.execute('INSERT OR IGNORE INTO members VALUES(?,NULL,?,?,1)',(uid,r.account_budget,r.rpm))
            member = db.execute('SELECT enabled FROM members WHERE uid=? AND hashed IS NULL',(uid,)).fetchone()
            require(member and member['enabled'],403,'member_disabled')
            try:
                ticket = self.meter.reserve_in(db,uid,r.account_budget,r.rpm,now=now)
            except HTTPException as exc:
                raise Problem(exc.status_code,exc.detail) from None
            held = self.quote.upper
        points *= _PER_POINT
        require(db.execute('''UPDATE balances SET available=available+?-?,revision=?
                              WHERE owner=? AND revision=? AND available>=?''',
                           (points,held,seq,owner,seq-1,held)).rowcount==1,409,'stale_wallet')
        available = db.execute('SELECT available FROM balances WHERE owner=?',(owner,)).fetchone()[0]
        db.execute('''INSERT INTO point_entries(owner,seq,action,request,contract,event,day,at,change,
                      after_amount,status,ticket,held) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                   (owner,seq,op,req,contract,event,day,now,points,available,
                    'pending' if ticket else 'ok',ticket,held))
        if badge:
            db.execute('INSERT INTO earned_badges(owner,badge,day,proof,seq,xp) VALUES(?,?,?,?,?,?)',
                       (owner,badge,day,active['round'],seq,r.win))
        return ticket

    def _invoke(self, ticket):
        """One fixed example. The pre-dispatch marker survives crashes and response loss."""
        lookup = "SELECT * FROM point_entries WHERE ticket=? AND status='pending'"
        with self.vault.connection(write=True) as db:
            row = db.execute(lookup,(ticket,)).fetchone()
            if not row or row['dispatched']:
                return
            live = db.execute('''SELECT 1 FROM pending p JOIN members m ON p.uid=m.uid
                               WHERE p.ticket=? AND m.enabled=1 AND p.expires>?''',
                              (ticket,self.vault.clock())).fetchone()
            account=db.execute('SELECT enabled FROM account_info WHERE owner=?',(row['owner'],)).fetchone()
            held=db.execute("""SELECT COALESCE(SUM(held),0) FROM point_entries
                             WHERE owner=? AND status IN ('pending','unconfirmed')""",(row['owner'],)).fetchone()[0]
            fits=plan_state(db,row['owner'],int(self.vault.clock()),held,self.caps,0)['window']['fits']
            if (not live or not account or not account[0] or not fits or limits(self.root)!=self.caps or
                    self.meter.stopped() or not self._priced() or
                    row['held'] != self.quote.upper):
                self._release(db,row)
                return
            db.execute('UPDATE point_entries SET dispatched=1 WHERE ticket=?',(ticket,))

        result = None
        rejected = False
        try:
            data = dict(model=MODEL,stream=False,max_tokens=_OUTPUT_BOUND,
                        messages=[{'role':'user','content':'请回复一条固定的测试文本。'}])
            raw = asyncio.run(asyncio.wait_for(self.source.complete(data), timeout=5))
            if (type(raw) is dict and raw.get('executed') is False and
                    raw=={'model':MODEL,'executed':False,'error':{'code':'rejected_before_execution'}}):
                rejected = True
            else:
                choice = raw['choices'][0]
                if (raw['model']!=MODEL or len(raw['choices'])!=1 or
                        choice['message']!={'role':'assistant','content':RESPONSE} or
                        choice['finish_reason']!='stop' or 'error' in raw or 'executed' in raw):
                    raise ValueError('Unexpected fixture response')
                size = len(RESPONSE.encode())
                usage, _ = usage_info(raw['usage'], _OUTPUT_BOUND, size)
                cost = self.quote.bill(usage['prompt_tokens'],usage['completion_tokens'])
                result = cost, usage['total_tokens'], size
        except Exception:
            # A timeout, an inconsistent receipt or missing usage cannot prove non-execution.
            pass
        with self.vault.connection(write=True) as db:
            row = db.execute(lookup,(ticket,)).fetchone()
            if not row:
                return
            if rejected:
                self._release(db,row)
                return
            if result:
                cost, tokens, size = result
                if self.meter.settle_in(db,ticket,cost,size):
                    self._post(db,row,'ok',cost,tokens,max(row['at'],int(self.vault.clock())))
                    return
            self._unknown(db,row)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', type=Path, required=True, help='Dedicated local test directory')
    cmds = parser.add_subparsers(dest='op',required=True)
    cmds.add_parser('init')
    cmds.add_parser('invite')
    cmds.add_parser('pause')
    cmds.add_parser('resume')
    cmds.add_parser('summary')
    serve = cmds.add_parser('serve')
    serve.add_argument('--cert',type=Path,required=True)
    serve.add_argument('--key',type=Path,required=True)
    serve.add_argument('--port',type=int,default=PORT)
    serve.add_argument('--stop-file',type=Path)
    serve.add_argument('--assigned-mock', action='store_true',help='Enable only the loopback mock provider')
    args = parser.parse_args()
    if args.op=='init':
        initialize(args.state)
        print('Synthetic rewards database created. No production accounts or API keys.')
        return
    lab = load(args.state)
    if args.op=='invite':
        print(lab.vault.issue(900))
    elif args.op=='summary':
        print(json.dumps(lab.meter.summary()))
    elif args.op=='pause':
        lab.meter.stop()
    elif args.op=='resume':
        (args.state/'STOP').unlink(missing_ok=True)
    else:
        stop = threading.Event()
        for sig in (signal.SIGTERM,signal.SIGINT):
            signal.signal(sig,lambda *_:stop.set())
        tls = tls_context(args.cert, args.key)
        from contextlib import ExitStack
        with ExitStack() as stack:
            bindings=None
            if args.assigned_mock:
                from assignments import Assignments
                from direct_fixture import running_mock
                bindings=Assignments(lab)
                stack.enter_context(running_mock(bindings.issuer_db,tls))
                print('Direct provider fixture on https://127.0.0.1:38121',flush=True)
            srv=stack.enter_context(LocalServer(lab.vault,args.port,tls,points=lab,assignments=bindings))
            srv.timeout = .5
            print('Synthetic rewards lab on https://127.0.0.1:'+str(srv.server_port),flush=True)
            while not stop.is_set() and not (args.stop_file and args.stop_file.exists()):
                srv.handle_request()
                srv.service_actions()


if __name__=='__main__':
    main()
