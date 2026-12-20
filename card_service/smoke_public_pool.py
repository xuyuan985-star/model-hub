"""Run locally: python -B card_service/smoke_public_pool.py."""
from pathlib import Path
from tempfile import TemporaryDirectory
from public_pool_staging import Pool

def reject(error, action):
    try:
        action()
    except error:
        return
    raise AssertionError('expected rejection: '+error.__name__)

with TemporaryDirectory() as root:
    path=Path(root)/'staging.db'
    pool=Pool(path)
    data={name: dict(remaining=pct,tokens=t,observedAt=999,resetAt=2000)
          for name,pct,t in (('fiveHour',20,500),('sevenDay',40,1000))}
    assert pool.snapshot(now=1000)==dict(fiveHour=None,sevenDay=None)
    reject(PermissionError,lambda:pool.set_snapshot(data,now=1000))
    reject(ValueError,lambda:pool.set_snapshot({'fiveHour':data['fiveHour']},now=1000,authorized_sync=True))
    pool.set_snapshot(data,now=1000,authorized_sync=True)
    reject(ValueError,lambda:pool.set_snapshot(data,now=1000,authorized_sync=True))
    assert not pool.snapshot(now=1000)['fiveHour']['stale']
    assert pool.snapshot(now=2000)['sevenDay']['stale']
    reject(PermissionError,lambda:pool.application(None))
    reject(PermissionError,lambda:pool.apply('alice','xp',verified_xp=15))
    assert pool.apply('alice','promo')==('promo','pending')
    assert pool.apply('alice','promo')==('promo','pending')
    assert pool.application('bob') is None
    reject(PermissionError,lambda:pool.approve_promo('alice'))
    assert not pool.approve_promo('bob',authorized_admin=True)
    assert pool.approve_promo('alice',authorized_admin=True)
    assert pool.approve_promo('alice',authorized_admin=True)
    assert pool.apply('bob','xp',verified_xp=True)==('xp','confirmed')
    assert pool.apply('charlie','promo')==('promo','pending')
    assert pool.apply('charlie','xp',verified_xp=True)==('xp','confirmed')
    assert pool.apply('charlie','promo')==('xp','confirmed')
    reopened=Pool(path)
    assert reopened.application('alice')==('promo','confirmed')
    assert reopened.snapshot(now=1000)['fiveHour']['tokens']==500
print('PASS: snapshot authority, rollback/stale, account isolation, durable idempotent promo, trusted XP only')
