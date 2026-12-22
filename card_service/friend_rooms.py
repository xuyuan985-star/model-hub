"""Two-seat rooms. Mutations run inside the account service's write transaction."""
import json
from pathlib import Path
import re
import secrets
import subprocess
from archive import Problem

SCHEMA = (
    """CREATE TABLE IF NOT EXISTS friendships(lo INTEGER, hi INTEGER, sender INTEGER, state TEXT,
       PRIMARY KEY(lo,hi), CHECK(lo<hi))""",
    """CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY, host INTEGER, guest INTEGER,
       game TEXT, phase TEXT, rev INTEGER, until INTEGER, seed INTEGER, moves TEXT, view TEXT)""",
    "CREATE INDEX IF NOT EXISTS room_guest ON rooms(guest,until)",
    "CREATE INDEX IF NOT EXISTS room_host ON rooms(host,game,until)",
    "CREATE INDEX IF NOT EXISTS room_expiry ON rooms(until)",
    "CREATE INDEX IF NOT EXISTS friend_hi ON friendships(hi)",
    """CREATE TABLE IF NOT EXISTS code_rooms(
        code TEXT PRIMARY KEY REFERENCES rooms(code) ON DELETE CASCADE)""",
)


def need(ok, error='invalid_request', status=400):
    if not ok:
        raise Problem(status, error)


def rules(game, seed, moves):
    result = subprocess.run(['node', str(Path(__file__).with_name('room_rules.cjs'))],
                            input=json.dumps(dict(game=game, seed=seed, moves=moves)).encode(),
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5, check=True)
    state = json.loads(result.stdout)
    need('error' not in state, 'illegal_move', 422)
    return state


def handle(db, uid, op, p, now):
    def lookup():
        need(type(p['account']) is str)
        row = db.execute('SELECT id FROM accounts JOIN account_info ON id=owner WHERE name=? AND enabled=1',
                         (p['account'],)).fetchone()
        need(row and row[0] != uid, 'no_peer', 404)
        return row[0]

    if op == 'inbox':
        need(not p)
        peers = db.execute("""SELECT a.name,f.state,f.sender=? outgoing FROM friendships f
            JOIN accounts a ON a.id=CASE WHEN lo=? THEN hi ELSE lo END
            WHERE lo=? OR hi=?""", (uid,)*4)
        rooms = db.execute("""SELECT code,game,phase,rev,until FROM rooms
            WHERE (guest=? OR host=?) AND until>? ORDER BY until DESC LIMIT 50""", (uid, uid, now))
        return dict(peers=[dict(x) for x in peers], rooms=[dict(x) for x in rooms])
    if op in ('find','request','accept','reject'):
        need(set(p)=={'account'})
        target = lookup()
        if op == 'find':
            return dict(account=p['account'])
        pair = sorted([uid, target])
        link = db.execute('SELECT * FROM friendships WHERE lo=? AND hi=?', pair).fetchone()
        if op == 'request':
            need(not link, 'already_requested', 409)
            db.execute("INSERT INTO friendships VALUES(?,?,?,'pending')", (*pair, uid))
            return dict(state='pending')
        need(link and link['sender']==target and link['state']=='pending', 'not_recipient', 403)
        if op == 'reject':
            db.execute('DELETE FROM friendships WHERE lo=? AND hi=?', pair)
            return dict(state='rejected')
        db.execute("UPDATE friendships SET state='friends' WHERE lo=? AND hi=?", pair)
        return dict(state='friends')

    if op == 'create':
        need(set(p) in ({'game'}, {'game','account'}) and p['game'] in ('duel','brawl'))
        guest = lookup() if 'account' in p else None
        if guest:
            need(db.execute("SELECT 1 FROM friendships WHERE lo=? AND hi=? AND state='friends'",
                            sorted([guest, uid])).fetchone(), 'friends_only', 403)
        code = secrets.token_hex(6)
        db.execute("INSERT INTO rooms VALUES(?,?,?,?,'waiting',0,?,?, '[]','{}')",
                   (code, uid, guest, p['game'], now+900, secrets.randbits(31)))
        return dict(code=code, rev=0, phase='waiting', until=now+900)
    fields = {'view':{'code'}, 'join':{'code','rev'}, 'decline':{'code','rev'},
              'move':{'code','rev','choice'}, 'leave':{'code','rev'}}
    need(op in fields and set(p)==fields[op] and type(p['code']) is str)
    code = p['code']
    row = db.execute("SELECT * FROM rooms WHERE code=?", (code,)).fetchone()
    need(row and row['until']>now, 'room_unavailable', 404)
    host, guest, phase, rev = (row[k] for k in ('host','guest','phase','rev'))
    seat = 0 if uid==host else 1
    need(uid in (host, guest) or (op=='join' and not guest), 'not_member', 403)
    game, seed = row['game'],row['seed']
    moves, state = json.loads(row['moves']),json.loads(row['view'])
    if op != 'view':
        need(type(p['rev']) is int and p['rev']==rev, 'revision_conflict', 409)
        if op in ('join','decline'):
            need(phase=='waiting' and uid!=host, 'not_waiting', 409)
            if op=='decline':
                phase = 'declined'
            else:
                guest, phase = uid, 'playing'
                state = rules(game, seed, moves)
        elif op=='leave':
            need(phase in ('waiting','playing'), 'finished', 409)
            state = {'winner':1-seat} if phase=='playing' else {}
            phase = 'closed'
        else:
            need(phase=='playing' and state['turn']==seat, 'not_your_turn', 409)
            choice = p['choice']
            need(type(choice) is int and 0<=choice<len(state['choices']), 'illegal_move', 422)
            moves.append(choice)
            state = rules(game, seed, moves)
            if 'winner' in state:
                phase = 'finished'
        rev += 1
        db.execute('UPDATE rooms SET guest=?,phase=?,rev=?,moves=?,view=? WHERE code=?',
                   (guest,phase,rev,json.dumps(moves),json.dumps(state),code))
    if state.get('turn')!=seat:
        state.pop('choices',None)
    return dict(code=code,game=game,phase=phase,seat=seat,rev=rev,until=row['until'],state=state)


def match_view(reply):
    """Expose common progress plus legal actions for this seat only."""
    s = reply['state']
    turn = s.get('turn', -1)
    actions = []
    if turn == reply['seat']:
        for i, item in enumerate(s['choices']):
            label, kind = (item, 'lock') if reply['game']=='brawl' else (item['label'], item['type'])
            actions.append(dict(id=f"{reply['code']}/{reply['rev']}/{turn}/{i}", kind=kind, label=label))
    return dict(turn=turn, actions=actions, round=s.get('round', 0), teams=s.get('teams', []),
                recent=s.get('recent', []), samples=s.get('samples', []), frames=s.get('frames', 0),
                winner=s.get('winner', -2))


def account_room(db, uid, data, now):
    """Public account allowlist. No global search, arbitrary seat or client state."""
    need(type(data) is dict)
    op, game = data.get('op'), data.get('game')
    need(game in ('duel', 'brawl') and op in ('inbox', 'request', 'accept', 'reject',
                                               'create', 'join', 'view', 'move'))
    fields = set(data) - {'op', 'game'}

    def friend(other):
        need(db.execute("SELECT 1 FROM friendships WHERE lo=? AND hi=? AND state='friends'",
                        sorted([uid, other])).fetchone(), 'friends_only', 403)

    def summary(row):
        return dict(game=game, code=row['code'], phase=row['phase'], rev=row['rev'],
                    until=row['until'], seat=int(uid != row['host']))

    if op == 'inbox':
        need(not fields)
        peers = db.execute("""SELECT a.name, f.state, f.sender=? outgoing FROM friendships f
            JOIN accounts a ON a.id=CASE WHEN lo=? THEN hi ELSE lo END
            JOIN account_info i ON i.owner=a.id AND i.enabled=1
            WHERE lo=? OR hi=? ORDER BY a.name""", (uid,)*4)
        result = dict(game=game, friends=[], incoming=[], outgoing=[], rooms=[])
        for p in peers:
            key = 'friends' if p['state']=='friends' else ('outgoing' if p['outgoing'] else 'incoming')
            result[key].append(p['name'])
        for r in db.execute("""SELECT r.*, a.name peer FROM rooms r LEFT JOIN accounts a
            ON a.id=CASE WHEN host=? THEN guest ELSE host END
            LEFT JOIN account_info i ON i.owner=a.id
            WHERE (host=? OR guest=?) AND game=? AND until>? AND phase IN ('waiting','playing','finished')
              AND (guest IS NULL OR i.enabled=1)
            ORDER BY phase='finished', until DESC, r.rowid DESC LIMIT 40""", (uid, uid, uid, game, now)):
            result['rooms'].append(dict(summary(r), peer=r['peer'] or ''))
        return result

    def has_space(owner):
        count = db.execute("""SELECT count(*) FROM rooms WHERE (host=? OR guest=?)
            AND game=? AND until>? AND phase IN ('waiting','playing')""",
                           (owner, owner, game, now)).fetchone()[0]
        need(count < 20, 'room_limit', 409)

    if op in ('request', 'accept', 'reject', 'create'):
        if op == 'create' and not fields:
            target = None
        else:
            need(fields == {'account'} and type(data['account']) is str and
                 re.fullmatch('[a-z][a-z0-9_-]{3,23}', data['account']))
            peer = db.execute("""SELECT id FROM accounts JOIN account_info ON owner=id
                WHERE name=? AND enabled=1""", (data['account'],)).fetchone()
            need(peer and peer[0] != uid, 'no_peer', 404)
            target = peer[0]
        args = {'account': data['account']} if target else {}
        if op != 'create':
            if op == 'request':
                for person in (uid, target):
                    need(db.execute('SELECT count(*) FROM friendships WHERE lo=? OR hi=?',
                                    (person, person)).fetchone()[0] < 100, 'friend_limit', 409)
            return dict(game=game, **handle(db, uid, op, args, now))
        if target:
            friend(target)
        # One active invitation per host, game and recipient. Repeating a lost
        # create returns the existing room without extending its lifetime.
        prior = db.execute("""SELECT r.* FROM rooms r LEFT JOIN code_rooms c ON r.code=c.code
            WHERE host=? AND game=? AND phase IN ('waiting','playing') AND until>?
            AND ((? IS NULL AND c.code IS NOT NULL) OR (guest=? AND c.code IS NULL))""",
                           (uid, game, now, target, target)).fetchone()
        if prior:
            return summary(prior)
        has_space(uid)
        if target:
            has_space(target)
        new = handle(db, uid, op, dict(args, game=game), now)
        if not target:
            db.execute('INSERT INTO code_rooms VALUES(?)', (new['code'],))
        return dict(game=game, seat=0, **new)

    need(fields == {'move':{'code','rev','action'}, 'join':{'code','rev'}, 'view':{'code'}}[op] and
         type(data['code']) is str and re.fullmatch('[a-f0-9]{12}', data['code']))
    row = db.execute('SELECT * FROM rooms WHERE code=?', (data['code'],)).fetchone()
    need(row and row['until'] > now, 'room_unavailable', 404)
    own = row['host'] == uid
    need(own or row['guest']==uid or (op=='join' and row['guest'] is None), 'not_member', 403)
    other = row['guest'] if own else row['host']
    if other:
        # Only explicitly created code rooms waive friendship. Once claimed,
        # the existing two seats remain exclusive, even if the code is shared.
        if not db.execute('SELECT 1 FROM code_rooms WHERE code=?',(row['code'],)).fetchone():
            friend(other)
        need(db.execute('SELECT 1 FROM account_info WHERE owner=? AND enabled=1', (other,)).fetchone(),
             'room_unavailable', 404)
    need(row['game']==game, 'wrong_game', 409)
    if op == 'join':
        need(not own, 'not_recipient', 403)
        need(type(data['rev']) is int and data['rev']==0, 'revision_conflict', 409)
        if row['phase']=='playing' and row['guest']==uid:
            return summary(row)
        if not row['guest']:
            has_space(uid)
    args = {k:data[k] for k in fields}
    if op == 'move':
        need(type(data['rev']) is int and data['rev']==row['rev'], 'revision_conflict', 409)
        action = args.pop('action')
        prefix = f"{row['code']}/{row['rev']}/{int(not own)}/"
        need(type(action) is str and action.startswith(prefix) and
             re.fullmatch('0|[1-9][0-9]{0,2}',action[len(prefix):]), 'illegal_move', 422)
        args['choice'] = int(action[len(prefix):])
    result = handle(db, uid, op, args, now)
    safe = {k:result[k] for k in ('game','code','seat','phase','rev','until')}
    if op in ('view','move') and result['phase'] in ('playing','finished'):
        # Lobby-only versions stored an abbreviated duel board without action labels.
        if game=='duel' and 'recent' not in result['state']:
            result['state'] = rules(game, row['seed'], json.loads(row['moves']))
        safe['match'] = match_view(result)
    return safe
