"""Two offline Chromium contexts, two disposable logins, one loopback HTTPS sandbox."""
from pathlib import Path
import secrets
import time

from playwright.sync_api import sync_playwright

from account_pilot import sandbox
from archive import Problem
from pilot_client import Device
from pilot_exchange import RoomExchange


CLIENT = Path(__file__).resolve().parents[1] / 'web/js/game-room-client.js'
NS = 'brawl.v1'


class Endpoint(Device):
    def __init__(self, browser, port, cert):
        super().__init__(port, cert)
        self.page = browser.new_page(offline=True)
        self.page.add_script_tag(path=CLIENT)
        self.generation = 0
        self.drop_next_ack = False
        self.commits = 0

    def exchange(self, bridge, request):
        try:
            snapshot = bridge(request)
        except Problem as exc:
            return {'error': exc.code}
        if request['kind'] != 'sync':
            self.commits += 1
            if self.drop_next_ack:
                self.drop_next_ack = False
                return {'error': 'lost_reply'}
        return snapshot

    def open_room(self, game, code):
        # A late callback must retain its original session, even for the same room code.
        bridge = RoomExchange(self, game, code)
        self.generation += 1
        binding = f'exchange{self.generation}'
        self.page.expose_function(binding, lambda req: self.exchange(bridge, req))
        self.page.evaluate("""([game,code,binding]) => {
            const exchange = window[binding];
            window.client = GameRoomClient.connect(game, code, async req => {
                const reply = await exchange(req);
                if (reply.error) throw new Error(reply.error);
                return reply;
            });
        }""", [game, code, binding])
        return self.resume()

    def resume(self):
        return self.page.evaluate('client.resume()')


def invite(host, guest, game):
    code = host.call('social/create', account='bravo', game=game)['code']
    invitation = next(r for r in guest.call('social/inbox')['rooms'] if r['code'] == code)
    guest.call('social/join', code=code, rev=invitation['rev'])
    first, other = host.open_room(game, code), guest.open_room(game, code)
    assert (first['seat'], other['seat']) == (0, 1)
    assert first['revision'] == other['revision'] == 1
    assert first['actions'] and not other['actions'] and not other['options']
    return code


def check(browser, port, cert):
    host, guest = [Endpoint(browser, port, cert) for _ in range(2)]
    alpha, bravo = secrets.token_hex(16), secrets.token_hex(16)
    host.connect('alpha', alpha, '')
    guest.connect('bravo', bravo, '')
    for device, count in ((host, 2), (guest, 8)):
        device.edit(NS, {'rounds': count})
        device.push(NS)
    host.call('social/request', account='bravo')
    assert guest.call('social/inbox')['peers'][0]['name'] == 'alpha'
    guest.call('social/accept', account='alpha')

    code = invite(host, guest, 'duel')
    acted = host.page.evaluate('client.act(client.snapshot().actions[0])')
    assert acted['revision'] == 2
    guest.call('social/leave', code=code, rev=guest.resume()['revision'])
    assert host.resume()['result'] == {'winner': 0}
    print('PASS real GameRoomClient act, friend inbox, per-seat actions and confirmed resignation')

    code = invite(host, guest, 'brawl')
    host.drop_next_ack = True
    error = host.page.evaluate('client.lock([client.snapshot().actions[0]]).catch(e => e.message)')
    assert error == 'lost_reply' and host.commits == 2
    original = host.resume()
    assert original['locked'] and original['revision'] == 2 and host.commits == 2
    assert guest.resume()['revision'] == 2

    # The second endpoint changes identity. The abandoned room adapter cannot follow it.
    guest.page.evaluate('window.previousClient = client; void 0')
    guest.connect('alpha', alpha)
    recovered = guest.open_room('brawl', code)
    assert guest.page.evaluate('previousClient.resume().catch(e=>e.message)') == 'account_changed'
    assert recovered['seat'] == 0 and recovered == original
    guest.preview(NS)
    guest.resolve('cloud')
    guest.edit(NS, {'rounds': 3})
    guest.push(NS)
    host.connect('alpha', alpha)
    assert host.open_room('brawl', code) == recovered
    host.edit(NS, {'rounds': 4})
    try:
        host.push(NS)
    except Problem as exc:
        assert exc.status == 409 and exc.code == 'revision_conflict'
    else:
        raise AssertionError('stale save replaced the other device')
    assert host.preview(NS)['revision'] == 2
    host.resolve('cancel')
    assert host.slots['alpha', NS] == (1, {'rounds': 4})
    host.preview(NS)
    host.resolve('cloud')
    assert host.slots['alpha', NS] == (2, {'rounds': 3})
    assert host.resume() == recovered
    print('PASS lost acknowledgement, account switch, rejoin from second device, independent save conflict/cancel/restore')

    guest.connect('bravo', bravo)
    other = guest.open_room('brawl', code)
    assert other['seat'] == 1 and not other['locked'] and other['slots'] == 1
    done = guest.page.evaluate('client.lock([client.snapshot().actions[1]])')
    assert done['revision'] == 3 and done['phase'] == 'finished'
    assert done['result']['winner'] in (-1, 0, 1)
    assert host.resume()['result'] == done['result']
    assert host.page.evaluate('client.replay()') == guest.page.evaluate('client.replay()')
    assert (host.commits, guest.commits) == (2, 1)
    assert guest.slots['bravo', NS] == (1, {'rounds': 8})
    for device, expected in ((host, 3), (guest, 8)):
        assert device.call('save/get', namespace=NS)['payload'] == {'rounds': expected}
    print('PASS two seats resumed, exactly one lock per seat, matching outcomes, separate saves')


if __name__ == '__main__':
    with sandbox(time.time) as (_, port, cert), sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            check(browser, port, cert)
        finally:
            browser.close()
