"""Two-seat, account-only local pilot. All transitions run inside a write transaction."""
import json
from pathlib import Path
import secrets
import subprocess
from archive import Problem

SCHEMA = (
    """CREATE TABLE friendships(lo INTEGER, hi INTEGER, sender INTEGER, state TEXT,
       PRIMARY KEY(lo,hi), CHECK(lo<hi))""",
    """CREATE TABLE rooms(code TEXT PRIMARY KEY, host INTEGER, guest INTEGER,
       game TEXT, phase TEXT, rev INTEGER, until INTEGER, seed INTEGER, moves TEXT, view TEXT)""",
    "CREATE INDEX room_guest ON rooms(guest,until)",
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
