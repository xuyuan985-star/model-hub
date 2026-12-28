"""Exercise account phone links on a disposable loopback service. No SMS leaves the test."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import secrets
import time

from account_server import AccountVault, running_accounts
from archive import Problem
from phone_binding import normalize
from smoke import expect, request


def smoke():
    for raw in ('', 'abc', None, True, '123', '01000000000', '+86'+'2'*11, '1234567890',
                '1'*33, '+1000000000000000', '12+34567890', '１３８００１３８０００'):
        try:
            normalize(raw)
            raise AssertionError('Invalid phone accepted')
        except Problem as exc:
            assert exc.code == 'invalid_phone'
    assert normalize('138 0013-8000') == normalize('008613800138000') == '+8613800138000'
    assert normalize('+1 (202) 555-0148') == '+12025550148'
    with TemporaryDirectory() as tmp:
        path = Path(tmp)/'account.db'
        now = [int(time.time())]
        vault = AccountVault(path, ttl=7200, clock=lambda: now[0])
        vault.init()
        password = secrets.token_urlsafe(22)
        names = ['luna0', 'luna1']
        sessions = [vault.register(dict(account=n, password=password, nickname=n, termsVersion='account-v1'))['token']
                    for n in names]
        num = '+12025550148'
        with running_accounts(vault) as port:
            def post(data, token=None, status=200):
                return expect(request(port, 'POST', '/v1/session', token=token, data=data), status)

            def action(method, idx=0, status=200, token=None, **values):
                return post(dict(phoneAction=method, forAccount=names[idx], **values),
                            token or sessions[idx], status)

            def login(account, status=200, pwd=password):
                return post(dict(account=account, password=pwd), status=status)

            def me(idx):
                return expect(request(port, 'GET', '/v1/session', token=sessions[idx]), 200)

            def caps():
                return expect(request(port, 'GET', '/v1/capabilities'), 200)

            assert 'phoneBinding' not in caps() and me(0)['phone'] is None
            action('bind', number=num, password=password, status=409)
            vault.phone_mode = 'password'
            assert caps()['phoneBinding'] == 'password'
            assert action('bind', number=num, password='wrongone', status=403)['error'] == 'wrong_password'
            assert me(0)['phone'] is None
            action('bind', number='123', password=password, status=400)
            action('bind', number=num, password=password, token=sessions[1], status=409)
            post(dict(phoneAction='bind', number=num, forAccount=names[0], password=password), status=400)
            assert login(num, 401)['error'] == login('nosuchaccount', 401)['error'] == 'invalid_login'

            def race(i):
                return request(port, 'POST', '/v1/session', token=sessions[i],
                               data=dict(phoneAction='bind', forAccount=names[i], number=num, password=password))
            with ThreadPoolExecutor(max_workers=2) as pool:
                race_results = list(pool.map(race, range(2)))
            assert sorted(row[0] for row in race_results) == [200,409]
            owner = 0 if race_results[0][0] == 200 else 1
            assert me(owner)['phone'] == dict(tail='0148', verified=False)
            assert me(1-owner)['phone'] is None and num not in str(me(owner))
            assert login(num)['account'] == names[owner]
            assert login(num,401,'invalid-password')['error'] == 'invalid_login'
            assert login(names[owner])['phone']['tail'] == '0148'
            action('bind', idx=owner, number='+12025550149', password=password, status=409)
            action('unbind', idx=owner, password='wrongone', status=403)
            assert action('unbind', idx=owner, password=password)['phone'] is None
            login(num,401)
            assert me(owner)['account'] == names[owner]
            print('PASS password recheck, no account switch, unique link race, alias login, unlink and original login')

        # A fresh server process resets the disposable rate limits but retains all account data.
        outbox = []
        vault.phone_mode = 'sms'
        vault.send_phone_code = lambda phone, code: outbox.append((phone, code))
        with running_accounts(vault) as port:
            assert caps()['phoneBinding'] == 'sms'
            assert action('send', number=num, password=password)['sent']
            assert len(outbox)==1 and outbox[0][0]==num
            action('send', number=num, password=password, status=429)
            action('bind', number=num, password=password, status=400)
            code=outbox[0][1]
            other_session=login(names[0])['token']
            assert action('bind', token=other_session, number=num, code=code, status=400)['error']=='expired_sms_code'
            action('bind', number='+12025550149', code=code, status=400)
            wrong = '%06d' % ((int(code)+1)%1000000)
            for _ in range(5):
                assert action('bind', number=num, code=wrong, status=400)['error']=='invalid_sms_code'
            assert action('bind', number=num, code=code, status=400)['error']=='expired_sms_code'
            assert me(0)['phone'] is None
            print('PASS one-minute resend limit, session and number checks, five-attempt maximum, no SMS downgrade')

        with running_accounts(vault) as port:
            now[0]+=61
            action('send', number=num, password=password)
            now[0]+=301
            assert action('bind', number=num, code=outbox[-1][1], status=400)['error']=='expired_sms_code'
            action('send', number=num, password=password)
            code=outbox[-1][1]
            assert action('bind', number=num, code=code)['phone']==dict(tail='0148', verified=True)
            action('bind', number=num, code=code, status=400)
            assert login(num)['account']==names[0]
            assert me(0)['phone']==dict(tail='0148', verified=True)
            assert num not in str(caps())+str(me(0))+str(me(1))
            print('PASS expiry, one-time verification, masked profile and phone login')

        (path.parent/'phone-mode').write_text('sms\n', encoding='ascii')
        vault = AccountVault(path, clock=lambda:now[0])
        vault.init()
        with running_accounts(vault) as port:
            assert me(0)['phone']==dict(tail='0148', verified=True)
            assert login(num)['account']==names[0]
            assert action('unbind', password=password)['phone'] is None
            vault.send_phone_code=lambda *_: (_ for _ in ()).throw(OSError('unavailable'))
            now[0]+=61
            action('send', number=num, password=password, status=503)
            action('bind', number=num, code='123456', status=400)
            assert me(0)['phone'] is None
            assert num.encode('ascii') not in path.read_bytes()
            assert password.encode('ascii') not in path.read_bytes()
            vault.revoke(names[0])
            action('send', number=num, password=password, status=401)
        print('PASS restart, failure to deliver, revocation, no cleartext phone or password stored')


if __name__=='__main__':
    smoke()
