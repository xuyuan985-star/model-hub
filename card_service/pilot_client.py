"""Reference native-side client for the disposable HTTPS pilot, not bundled in Android."""
from copy import deepcopy
import hashlib
import http.client
import json
import ssl

from account_pilot import encode
from archive import Problem
from friend_rooms import need
from free_access import ORIGIN
from server import HOST


class Device:
    def __init__(self, port, cert):
        self.port=port
        self.ctx=ssl.create_default_context(cafile=str(cert))
        self.session=None
        self.slots={}
        self.guest={}
        self.pending=None
        self.personal={}
        self.selected=None

    def http(self, path, body, token=None, direct=False):
        headers={'Content-Type':'application/json'}
        if token:
            headers['Authorization']='Bearer '+token
        if direct:
            headers['X-Lingda-Direct']='1'
        with_conn=http.client.HTTPSConnection(HOST,self.port,context=self.ctx,timeout=9)
        try:
            with_conn.request('POST',path,json.dumps(body),headers)
            resp=with_conn.getresponse()
            data=json.loads(resp.read())
            if resp.status!=200:
                raise Problem(resp.status,data['error'])
            return data
        finally:
            with_conn.close()

    def connect(self, account, password, invite=None):
        self.session=self.pending=self.selected=None
        data=dict(account=account,password=password)
        if invite is None:
            reply=self.http('/v1/session',data)
        else:
            reply=self.http('/v1/register',dict(data,nickname=account,invite=invite,termsVersion='account-v1'))
        need(reply['account']==account)
        self.session=(account,reply['token'])

    def call(self, op, *, _scope=None, **body):
        session=self.session
        need(_scope is None or _scope==session,'account_changed',409)
        need(session,'signed_out',401)
        result=self.http('/pilot/'+op,dict(body,target=session[0]),session[1],op=='free/ticket')
        need(self.session==session and result.pop('target')==session[0],'account_changed',409)
        return result

    def edit(self, ns, data):
        encode(ns,data)
        key=self.session[0],ns
        rev=self.slots.get(key,(0,None))[0]
        self.slots[key]=(rev,deepcopy(data))
        self.pending=None

    def push(self, ns):
        session=self.session
        key=session[0],ns
        rev,data=self.slots[key]
        ack=self.call('save/put',_scope=session,namespace=ns,expected=rev,payload=data)
        self.slots[key]=(ack['revision'],data)
        self.pending=None

    def preview(self, ns):
        self.pending=None
        session=self.session
        key=session[0],ns
        remote=self.call('save/get',_scope=session,namespace=ns)
        need(remote['revision'] and remote['namespace']==ns,'empty',404)
        need(hashlib.sha256(encode(ns,remote['payload'])).hexdigest()==remote['sha256'],'checksum',409)
        self.pending=(key,remote)
        return deepcopy(remote)

    def resolve(self, decision):
        if decision=='cancel':
            self.pending=None
            return
        session=self.session
        need(self.pending and self.pending[0][0]==session[0],'no_preview',409)
        (owner,ns),remote=self.pending
        key=owner,ns
        rev=remote['revision']
        if decision=='local':
            data=self.slots[key][1]
            rev=self.call('save/put',_scope=session,namespace=ns,expected=rev,payload=data)['revision']
        else:
            need(decision=='cloud')
            need(self.call('save/get',_scope=session,namespace=ns)['revision']==rev,'revision_conflict',409)
            data=remote['payload']
        self.slots[key]=(rev,data)
        self.pending=None

    def adopt(self, ns, target):
        session=self.session
        need(target==session[0],'wrong_account',403)
        need(ns in self.guest and (target,ns) not in self.slots,'occupied',409)
        data=self.guest[ns]
        ack=self.call('save/put',_scope=session,namespace=ns,expected=0,payload=data)
        self.slots[target,ns]=(ack['revision'],deepcopy(data))
        del self.guest[ns]
        self.pending=None

    def refresh(self):
        policy=self.call('free/policy')
        need(policy['origin']==ORIGIN and policy['billing']=='free' and policy['fallback'] is False)
        if self.selected not in policy['models']:
            self.selected=None
        return policy

    def choose(self, model):
        need(model in self.refresh()['models'],'model_denied',403)
        self.selected=model

    def send_free(self, upstream):
        session=self.session
        policy=self.refresh()
        choice=self.selected
        need(choice,'choose_again',409)
        t=self.call('free/ticket',_scope=session,version=policy['version'],model=choice)
        need(t['origin']==ORIGIN and t['model']==choice and t['billing']=='free')
        return upstream(ORIGIN,t['credential'],choice)
