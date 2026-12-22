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
    """CREATE TABLE IF NOT EXISTS arena_ratings(
       owner INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, game TEXT NOT NULL,
       rating INTEGER NOT NULL DEFAULT 1000, wins INTEGER NOT NULL DEFAULT 0,
       losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY(owner,game))""",
    "CREATE INDEX IF NOT EXISTS ladder ON arena_ratings(game,rating)",
    """CREATE TABLE IF NOT EXISTS arena_sessions(
       code TEXT PRIMARY KEY REFERENCES rooms(code) ON DELETE CASCADE,
       mode TEXT NOT NULL, team0 TEXT, team1 TEXT, due INTEGER, starts INTEGER,
       reason TEXT, score0 INTEGER, score1 INTEGER, delta INTEGER)""",
    "CREATE INDEX IF NOT EXISTS arena_due ON arena_sessions(due) WHERE due IS NOT NULL",
    """CREATE TABLE IF NOT EXISTS code_rooms(
        code TEXT PRIMARY KEY REFERENCES rooms(code) ON DELETE CASCADE)""",
)


def need(ok, error='invalid_request', status=400):
    if not ok:
        raise Problem(status, error)


def rules(game, seed, moves, lineups=None):
    result = subprocess.run(['node', str(Path(__file__).with_name('room_rules.cjs'))],
                            input=json.dumps(dict(game=game, seed=seed, moves=moves, lineups=lineups)).encode(),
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
        code = new_code(db)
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


# A public session is distinguished from legacy and lab rooms by this join.
# This also lets clients with in-flight 12-character invites age out normally.
ARENA = """SELECT r.*, s.mode, s.team0, s.team1, s.due, s.starts, s.reason,
                  s.score0, s.score1, s.delta FROM rooms r JOIN arena_sessions s USING(code)"""
TURN_SECONDS = 90
ROOM_SECONDS = 900
QUEUE_SECONDS = 120


def new_code(db):
    for _ in range(48):
        code = str(100000 + secrets.randbelow(900000))
        if not db.execute('SELECT 1 FROM rooms WHERE code=?', (code,)).fetchone():
            return code
    raise Problem(503, 'room_limit')


def arena_row(db, code):
    return db.execute(ARENA+' WHERE r.code=?', (code,)).fetchone()


def standing(db, uid, game):
    row = db.execute('SELECT rating,wins,losses,draws FROM arena_ratings WHERE owner=? AND game=?',
                     (uid, game)).fetchone()
    result = dict(row) if row else dict(rating=1000, wins=0, losses=0, draws=0)
    result['position'] = 1 + db.execute('SELECT COUNT(*) FROM arena_ratings WHERE game=? AND rating>?',
                                        (game, result['rating'])).fetchone()[0] if row else 0
    return result


def settle(db, room, board, reason, now):
    """One transaction changes both ratings and seals an immutable result."""
    game, code = room['game'], room['code']
    winner = board['winner']
    players = (room['host'], room['guest'])
    points = [standing(db, u, game)['rating'] for u in players]
    expected = 1 / (1 + 10 ** (max(-2400, min(2400, points[1]-points[0])) / 400))
    actual = .5 if winner == -1 else int(winner == 0)
    delta = max(-points[0], min(points[1], round(32 * (actual-expected))))
    final = [points[0]+delta, points[1]-delta]
    saved = db.execute("""UPDATE arena_sessions SET reason=?, score0=?, score1=?, delta=?, due=NULL
                          WHERE code=? AND reason IS NULL""", (reason, *final, delta, code))
    if not saved.rowcount:
        return
    for seat, uid in enumerate(players):
        db.execute("""INSERT INTO arena_ratings(owner,game,rating,wins,losses,draws) VALUES(?,?,?,?,?,?)
                      ON CONFLICT(owner,game) DO UPDATE SET rating=excluded.rating,
                        wins=wins+excluded.wins, losses=losses+excluded.losses, draws=draws+excluded.draws""",
                   (uid, game, final[seat], int(winner==seat), int(winner==1-seat), int(winner==-1)))
    board.pop('choices', None)
    board.pop('turn', None)
    db.execute("""UPDATE rooms SET phase='finished', rev=rev+1, until=?, view=? WHERE code=?""",
               (now+ROOM_SECONDS, json.dumps(board), code))


def tick_arena(db, now):
    for row in db.execute(ARENA+""" WHERE s.due<=? AND r.phase IN ('fighting','playing')""", (now,)).fetchall():
        board = json.loads(row['view'])
        if row['phase'] == 'fighting':
            settle(db, row, board, 'victory', now)
        else:
            board['winner'] = 1-board['turn']
            settle(db, row, board, 'timeout', now)


def match_view(row, seat):
    """Explicitly serialize this seat's hand and the public state only."""
    state = json.loads(row['view'])
    fighting = row['phase']=='fighting'
    turn = state.get('turn', -1)
    actions = []
    if turn == seat:
        for i, item in enumerate(state['choices']):
            fields = dict(kind='lock', pick=i) if row['game']=='brawl' else dict(
                kind=item['type'], **{k:item[k] for k in ('t','key','to','die') if k in item})
            actions.append(dict(id=f"{row['code']}/{row['rev']}/{seat}/{i}", **fields))
    view = dict(turn=turn, actions=actions, round=state.get('round', 0),
                teams=[] if fighting else state.get('teams', []),
                recent=[] if fighting else state.get('recent', []),
                winner=-2 if fighting else state.get('winner', -2))
    if row['game']=='duel':
        view.update({k:state[k] for k in ('stage','first','nextFirst','pending','fx')})
        view['self'] = state['private'][seat]
    elif 'picks' in state:
        view.update(picks=state['picks'],seed=state['seed'],frames=state['frames'],starts=row['starts'])
    elif row['phase']=='playing' and seat==0 and turn==1:
        view['lockedPick']=json.loads(row['moves'])[0]
    if row['phase']=='finished':
        view.update(reason=row['reason'], rating=row['score1' if seat else 'score0'],
                    change=row['delta']*(-1 if seat else 1))
    return view


def team_for(data):
    if data['game']=='brawl':
        need('team' not in data)
        return None
    team = data.get('team', [3,0,4,0])
    need(type(team) is list and len(team)==4 and all(type(i) is int and 0<=i<15 for i in team)
         and len(set(team[:3]))==3 and team[3]<3)
    return json.dumps(team)


def account_room(db, uid, data, now):
    need(type(data) is dict)
    op, game = data.get('op'), data.get('game')
    need(game in ('duel','brawl') and op in ('inbox','request','accept','reject','create','queue',
                                            'join','view','move','leave','decline'))
    fields = set(data)-{'op','game'}

    def friend(other):
        need(db.execute("SELECT 1 FROM friendships WHERE lo=? AND hi=? AND state='friends'",
                        sorted([uid, other])).fetchone(), 'friends_only', 403)

    def summary(row, board=False):
        seat = int(uid != row['host'])
        other = row['host'] if seat else row['guest']
        name = db.execute('SELECT name FROM accounts WHERE id=?', (other,)).fetchone()
        result = dict(game=game, code=row['code'], phase=row['phase'], rev=row['rev'], mode=row['mode'],
                      until=row['until'], seat=seat, peer=name[0] if name else '', due=row['due'] or 0)
        if board and row['phase'] in ('playing','fighting','finished'):
            result['match'] = match_view(row, seat)
        return result

    def has_space(owner):
        count = db.execute(ARENA+""" WHERE (host=? OR guest=?) AND game=? AND until>?
                                  AND phase IN ('waiting','playing','fighting')""",
                           (owner, owner, game, now)).fetchall()
        need(len(count)<20, 'room_limit', 409)

    if op=='inbox':
        need(not fields)
        peers=db.execute("""SELECT a.name, f.state, f.sender=? outgoing FROM friendships f
            JOIN accounts a ON a.id=CASE WHEN lo=? THEN hi ELSE lo END
            JOIN account_info i ON i.owner=a.id AND i.enabled=1
            WHERE lo=? OR hi=? ORDER BY a.name""", (uid,)*4)
        result=dict(game=game, friends=[], incoming=[], outgoing=[], rooms=[], rank=standing(db,uid,game))
        for p in peers:
            key='friends' if p['state']=='friends' else ('outgoing' if p['outgoing'] else 'incoming')
            result[key].append(p['name'])
        for r in db.execute(ARENA+""" WHERE (host=? OR guest=?) AND game=? AND until>?
            AND phase IN ('waiting','playing','fighting','finished')
            AND (guest IS NULL OR EXISTS(SELECT 1 FROM account_info WHERE enabled=1 AND
                owner=CASE WHEN r.host=? THEN r.guest ELSE r.host END))
            ORDER BY phase='finished', until DESC, r.rowid DESC LIMIT 40""", (uid,uid,game,now,uid)):
            result['rooms'].append(summary(r))
        return result

    def lookup():
        name=data.get('account')
        need(type(name) is str and re.fullmatch('[a-z][a-z0-9_-]{3,23}',name))
        peer=db.execute("""SELECT id FROM accounts JOIN account_info ON owner=id
                           WHERE name=? AND enabled=1""", (name,)).fetchone()
        need(peer and peer[0]!=uid, 'no_peer', 404)
        return peer[0]

    if op in ('request','accept','reject'):
        need(fields=={'account'})
        target=lookup()
        if op=='request':
            for person in (uid,target):
                need(db.execute('SELECT count(*) FROM friendships WHERE lo=? OR hi=?',
                                (person,person)).fetchone()[0]<100, 'friend_limit', 409)
        return dict(game=game, **handle(db,uid,op,{'account':data['account']},now))

    def start(row):
        code=row['code']
        team=team_for(data)
        teams=[json.loads(row['team0']),json.loads(team)] if game=='duel' else None
        state=rules(game,row['seed'],[],teams)
        db.execute("UPDATE arena_sessions SET team1=?,due=? WHERE code=?", (team,now+TURN_SECONDS,code))
        db.execute("""UPDATE rooms SET guest=?,phase='playing',rev=1,until=?,view=? WHERE code=?""",
                   (uid,now+ROOM_SECONDS,json.dumps(state),code))
        return summary(arena_row(db,code))

    if op in ('create','queue'):
        need(fields<=({'team'} if op=='queue' else {'team','account'}))
        team=team_for(data)
        target=lookup() if 'account' in data else None
        mode='auto' if op=='queue' else 'friend' if target else 'code'
        if target:
            friend(target)
        if mode=='auto':
            prior=db.execute(ARENA+""" WHERE game=? AND s.mode='auto' AND (host=? OR guest=?)
                AND phase IN ('waiting','playing','fighting') AND until>?""", (game,uid,uid,now)).fetchone()
        else:
            prior=db.execute(ARENA+""" WHERE host=? AND game=? AND s.mode=? AND (? IS NULL OR guest=?)
                AND phase IN ('waiting','playing','fighting') AND until>?""", (uid,game,mode,target,target,now)).fetchone()
        if prior:
            return summary(prior)
        has_space(uid)
        if target:
            has_space(target)
        if mode=='auto':
            rating=standing(db,uid,game)['rating']
            other=db.execute(ARENA+""" LEFT JOIN arena_ratings rt ON rt.owner=r.host AND rt.game=r.game
                JOIN account_info a ON a.owner=r.host AND a.enabled=1
                WHERE r.game=? AND s.mode='auto' AND phase='waiting' AND host<>? AND until>?
                ORDER BY ABS(coalesce(rt.rating,1000)-?), until, r.rowid LIMIT 1""", (game,uid,now,rating)).fetchone()
            if other:
                return start(other)
        code=new_code(db)
        ttl=QUEUE_SECONDS if mode=='auto' else ROOM_SECONDS
        db.execute("""INSERT INTO rooms VALUES(?,?,?,?,'waiting',0,?,?, '[]','{}')""",
                   (code,uid,target,game,now+ttl,secrets.randbits(31)))
        db.execute('INSERT INTO arena_sessions(code,mode,team0) VALUES(?,?,?)', (code,mode,team))
        if mode=='code':
            db.execute('INSERT INTO code_rooms VALUES(?)', (code,))
        return summary(arena_row(db,code))

    required={'view':{'code'},'move':{'code','rev','action'},'join':{'code','rev'},
              'leave':{'code','rev'},'decline':{'code','rev'}}[op]
    need((fields==required or (op=='join' and fields==required|{'team'}) or
          (op=='move' and fields==required|{'mask'})) and type(data.get('code')) is str
         and re.fullmatch('[0-9]{6}',data['code']))
    code=data['code']
    row=arena_row(db,code)
    need(row and row['until']>now, 'room_unavailable', 404)
    seat=int(uid!=row['host'])
    other=row['host'] if seat else row['guest']
    need(not seat or row['guest']==uid or (op=='join' and not row['guest'] and row['mode']=='code'),
         'not_member', 403)
    if other:
        if row['mode']=='friend':
            friend(other)
        need(db.execute('SELECT 1 FROM account_info WHERE owner=? AND enabled=1',(other,)).fetchone(),
             'room_unavailable',404)
    need(row['game']==game, 'wrong_game', 409)
    if op=='view':
        return summary(row,True)
    rev=data['rev']
    if op=='join':
        need(seat and row['mode']!='auto','not_recipient',403)
        need(type(rev) is int and rev==0, 'revision_conflict',409)
        if row['phase'] in ('playing','fighting') and row['guest']==uid:
            return summary(row)
        need(row['phase']=='waiting','not_waiting',409)
        if not row['guest']:
            has_space(uid)
        return start(row)
    need(type(rev) is int and rev==row['rev'], 'revision_conflict',409)
    if op=='decline' or (op=='leave' and row['phase']=='waiting'):
        need(row['phase']=='waiting' and (op=='decline')==bool(seat),'not_recipient',403)
        db.execute("UPDATE rooms SET phase=?,rev=rev+1 WHERE code=?",('declined' if seat else 'closed',code))
        return summary(arena_row(db,code))
    need(row['phase']=='playing' and row['due']>now,'revision_conflict',409)
    board=json.loads(row['view'])
    if op=='leave':
        board['winner']=1-seat
        settle(db,row,board,'resign',now)
        return summary(arena_row(db,code),True)
    action=data['action']
    prefix=f'{code}/{rev}/{seat}/'
    need(type(action) is str and action.startswith(prefix) and
         re.fullmatch('0|[1-9][0-9]{0,2}',action[len(prefix):]), 'illegal_move',422)
    need(board['turn']==seat,'not_your_turn',409)
    choice=int(action[len(prefix):])
    need(choice<len(board['choices']), 'illegal_move',422)
    kind=board['choices'][choice]['type'] if game=='duel' else 'lock'
    mask=data.get('mask')
    if kind=='reroll':
        need(type(mask) is int and 0<mask<2**len(board['private'][seat]['dice']),'illegal_move',422)
    else:
        need('mask' not in data,'illegal_move',422)
    moves=json.loads(row['moves'])
    moves.append([choice,mask] if mask else choice)
    teams=[json.loads(row['team0']), json.loads(row['team1'])] if game=='duel' else None
    board=rules(game,row['seed'],moves,teams)
    db.execute('UPDATE rooms SET moves=? WHERE code=?', (json.dumps(moves),code))
    if 'winner' in board and game=='duel':
        settle(db,row,board,'victory',now)
    else:
        fighting=game=='brawl' and 'winner' in board
        starts=now+3 if fighting else None
        due=starts+(board['frames']+29)//30 if fighting else now+TURN_SECONDS
        if game=='duel' and kind=='lock':
            # Locking dice is reversible. It cannot keep a turn alive indefinitely.
            due=row['due']
        db.execute("UPDATE arena_sessions SET due=?, starts=? WHERE code=?",(due,starts,code))
        db.execute("""UPDATE rooms SET phase=?,rev=rev+1,until=?,view=? WHERE code=?""",
                   ('fighting' if fighting else 'playing', now+ROOM_SECONDS,json.dumps(board),code))
    return summary(arena_row(db,code),True)
