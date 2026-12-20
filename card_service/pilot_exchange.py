"""Local native-side contract for GameRoomClient.exchange. One instance per login and room."""
from copy import deepcopy

from friend_rooms import need


class RoomExchange:
    def __init__(self, device, game, code):
        need(game in ('duel', 'brawl') and device.session and code)
        self.device, self.scope = device, device.session
        self.game, self.code = game, code
        self.current = None

    def __call__(self, request):
        need(self.device.session == self.scope, 'account_changed', 409)
        need(set(request) == {'game', 'room', 'revision', 'kind', 'payload'})
        need((request['game'], request['room']) == (self.game, self.code))
        rev, kind, payload = request['revision'], request['kind'], request['payload']
        need(type(rev) is int and rev >= -1)
        args = dict(code=self.code, _scope=self.scope)
        if kind == 'sync':
            need(payload is None)
            op = 'social/view'
        else:
            prior = self.current
            need(prior and rev == prior['revision'], 'revision_conflict', 409)
            if self.game == 'brawl':
                need(kind == 'lock' and type(payload) is list and len(payload) == 1)
                payload = payload[0]
            else:
                need(kind == 'act')
            need(payload in prior['actions'], 'illegal_move', 422)
            args.update(rev=rev, choice=prior['actions'].index(payload))
            op = 'social/move'
        # An uncertain response forces a read. Never replay the command on reconnect.
        self.current = None
        reply = self.device.call(op, **args)
        need((reply['game'], reply['code']) == (self.game, self.code))
        need(reply['rev'] >= rev if kind == 'sync' else reply['rev'] == rev + 1,
             'revision_conflict', 409)
        state, seat = reply['state'], reply['seat']
        choices = state.get('choices', []) if state.get('turn') == seat else []
        ids = [f"{self.code}/{reply['rev']}/{seat}/{i}" for i in range(len(choices))]
        result = {'winner': state['winner']} if 'winner' in state else None
        view = dict(game=self.game, room=self.code, revision=reply['rev'], seat=seat,
                    phase=reply['phase'], actions=ids, options=dict(zip(ids, choices)),
                    events=[], result=result)
        if self.game == 'brawl':
            # Solo uses one pick per player. Waiting for the first pick is not a lock.
            view.update(slots=1, locked=result is not None or (seat == 0 and state.get('turn') == 1))
        self.current = deepcopy(view)
        return view
