"""Mock provider boundary. Only restricted, ephemeral tickets leave this issuer."""
import json
import secrets
import threading
from friend_rooms import need

ORIGIN = 'https://provider.invalid/v1'
# Only fixture models here. A production adapter must supply its own authoritative free list.
FREE = ('fixture-chat', 'fixture-fast', 'fixture-long')


class FreeAccess:
    def __init__(self, vault):
        self.vault = vault
        self.clock = vault.clock
        self.lock = threading.RLock()
        self.history = {}
        self.tickets = {}
        self.usage = {}
        self.bindings = {}

    def _history(self, db, owner):
        grant = db.execute("""SELECT e.models,e.binding,b.claimed FROM entitlement e
            JOIN invite_access b ON b.owner=e.owner AND b.binding=e.binding WHERE e.owner=?""",
            (owner,)).fetchone()
        if not grant:
            return []
        if self.bindings.get(owner)!=grant['binding']:
            self.bindings[owner]=grant['binding']
            self.history[owner]=[dict(version=1,models=json.loads(grant['models']),issuedAt=grant['claimed'],
                                      expiresAt=grant['claimed']+3600,rollbackOf=None,revoked=False)]
        return self.history[owner]

    def publish(self, owner, models=(), *, rollback=None, ttl=3600):
        """Local operator only. Every edit invalidates all previous provider tickets."""
        with self.vault.connection() as db, self.lock:
            history = self._history(db,owner)
            need(history,'unbound',403)
            if rollback is not None:
                need(type(rollback) is int and 0 < rollback <= len(history))
                models = history[rollback-1]['models']
            need(type(models) in (list,tuple) and all(m in FREE for m in models)
                 and len(set(models))==len(models) and type(ttl) is int and ttl>0)
            now = int(self.clock())
            history.append(dict(version=len(history)+1, models=list(models), issuedAt=now,
                                expiresAt=now+ttl, rollbackOf=rollback, revoked=not models))
            self.tickets = {k:v for k,v in self.tickets.items() if v[0]!=owner}
            return len(history)

    def record(self, owner, source, unit, balance, consumed, as_of):
        """Trusted adapter only. Missing data stays unknown, never inferred from game progress."""
        need(source in ('legacy_points','provider') and unit=={'legacy_points':'points','provider':'tokens'}[source])
        need(all(type(n) is int and n>=0 for n in (balance,consumed,as_of)) and as_of<=self.clock())
        with self.lock:
            old = self.usage.get((owner,source))
            need(not old or as_of>old['asOf'], 'stale_snapshot',409)
            self.usage[owner,source] = dict(source=source,unit=unit,balance=balance,consumed=consumed,
                                           asOf=as_of, status='available')

    def request(self, db, uid, op, p):
        with self.lock:
            now = int(self.clock())
            if op=='usage':
                need(not p)
                rows=[]
                for source in ('legacy_points','provider'):
                    row = self.usage.get((uid,source),dict(source=source,unit=None,balance=None,
                                consumed=None,asOf=None,status='unavailable')).copy()
                    if row['asOf'] is not None and now-row['asOf']>300:
                        row['status']='stale'
                    rows.append(row)
                return dict(refreshedAt=now,simulation=True,entries=rows)
            history = self._history(db,uid)
            policy = dict(history[-1]) if history else dict(version=0,issuedAt=None,expiresAt=None,
                                                            models=[],rollbackOf=None,revoked=True)
            policy['models'] = list(policy['models'])
            if history and policy['expiresAt']<=now:
                policy.update(models=[],revoked=True)
            if op=='policy':
                need(not p)
                return dict(policy,refreshedAt=now,origin=ORIGIN,billing='free',fallback=False)
            need(op=='ticket' and set(p)=={'version','model'} and type(p['version']) is int)
            need(p['version']==policy['version'], 'policy_changed',409)
            need(p['model'] in policy['models'],'model_denied',403)
            expires=min(now+60,policy['expiresAt'])
            token=secrets.token_urlsafe(32)
            self.tickets={k:v for k,v in self.tickets.items() if v[2]>now}
            self.tickets[token]=(uid,p['model'],expires,self.bindings[uid])
            return dict(origin=ORIGIN,model=p['model'],credential=token,expiresAt=expires,
                        version=p['version'],billing='free')

    def mock_upstream(self, origin, token, model):
        """A direct provider call in tests, never an account-service HTTP endpoint."""
        with self.vault.connection() as db, self.lock:
            need(origin==ORIGIN, 'untrusted_origin',403)
            item=self.tickets.get(token)
            need(item and item[1]==model and item[2]>self.clock(), 'scope_denied',403)
            need(db.execute('''SELECT 1 FROM invite_access b JOIN account_info i ON i.owner=b.owner
                                  WHERE b.owner=? AND b.binding=? AND i.enabled=1''',
                            (item[0],item[3])).fetchone(), 'scope_denied',403)
            self.tickets.pop(token)
            return dict(model=model, billed=0)
