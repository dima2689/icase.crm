"""Run inside auth.sh's private Docker network only."""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import uuid
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

AUTH = 'http://auth:9999'
REST = 'http://rest:3000'


def jwt(key, role, lifetime=300):
    def enc(data):
        return base64.urlsafe_b64encode(data).rstrip(b'=')
    msg = enc(b'{"alg":"HS256","typ":"JWT"}') + b'.' + enc(json.dumps(
        {'role':role,'exp':int(time.time())+lifetime}).encode())
    return (msg + b'.' + enc(hmac.new(key,msg,hashlib.sha256).digest())).decode()


def request(url, token=None, data=None, expected=(200,201,204), method=None):
    headers = {'Content-Type':'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = Request(url, None if data is None else json.dumps(data).encode(), headers, method=method)
    try:
        with urlopen(req, timeout=8) as res:
            status, body = res.status, res.read()
    except HTTPError as err:
        status, body = err.code, err.read()
    out = json.loads(body) if body else {}
    if status not in expected:
        raise AssertionError((url.split('?')[0], status, out.get('code') if isinstance(out,dict) else None))
    return out


for endpoint in (AUTH+'/health', REST+'/'):
    for attempt in range(40):
        try:
            request(endpoint)
            break
        except (URLError, AssertionError):
            if attempt == 39:
                raise
            time.sleep(0.5)

key = os.environ['JWT_SECRET'].encode()
admin = jwt(key,'service_role')
pw = secrets.token_urlsafe(24)
creds = dict(email='owner@shop.test',password=pw)
request(AUTH+'/signup',data=creds,expected=(400,403,422))
print('PASS public registration closed')


def account(name, trusted=False):
    data = dict(email=name+'@shop.test',password=pw)
    user = request(AUTH+'/admin/users',admin,dict(**data,email_confirm=True,
        app_metadata={'icase_owner':trusted},user_metadata={'icase_owner':True}))
    login = request(AUTH+'/token?grant_type=password',data=data)
    return user['id'], login['access_token']


staff_id, staff = account('employee')
request(REST+'/rpc/claim_owner',staff,{'p_name':'Staff'},expected=(403,))
_, owner = account('owner',True)
assert request(REST+'/rpc/claim_owner',owner,{'p_name':'Owner'})=='owner'
point, other = str(uuid.uuid4()), str(uuid.uuid4())
assert request(REST+'/rpc/setup_first_point',owner,dict(p_id=point,p_company='QA',p_point='A'))
request(REST+'/points',owner,dict(id=other,name='B'))
request(REST+'/staff',owner,dict(id=staff_id,full_name='Seller',point_id=point,role='seller'))
assert len(request(REST+'/points',owner))==2
assert request(REST+'/points?select=id',staff)==[{'id':point}]
limits=['shift','view:orders']
request(REST+'/staff?id=eq.'+staff_id,owner,dict(must_change_password=True,denied_access=limits),method='PATCH')
assert request(REST+'/rpc/pos_startup_context',staff,{})['employee']['must_change_password']
assert request(REST+'/points?select=id',staff)==[]
request(REST+'/rpc/staff_password_changed',staff,{},expected=(403,))
request(AUTH+'/user',staff,dict(password='New!5'+secrets.token_urlsafe(16)),method='PUT')
request(REST+'/rpc/staff_password_changed',staff,{})
assert not request(REST+'/rpc/pos_startup_context',staff,{})['employee']['must_change_password']
print('PASS first-login role withheld until Auth password change')
request(REST+'/staff?id=eq.'+staff_id,owner,dict(denied_access=limits),method='PATCH')
assert request(REST+'/rpc/pos_startup_context',staff,{})['employee']['denied_access']==limits
request(REST+'/shifts',staff,dict(point_id=point),expected=(403,))
request(REST+'/staff?id=eq.'+staff_id,owner,dict(denied_access=[]),method='PATCH')
request(REST+'/shifts',staff,dict(point_id=point))
assert len(request(REST+'/shifts?select=id',staff))==1
print('PASS individual restrictions and restored shift access with same employee session')
request(REST+'/staff?id=eq.'+staff_id,owner,dict(point_id=other,role='master'),method='PATCH')
assert request(REST+'/points?select=id',staff)==[{'id':other}]
request(REST+'/rpc/setup_first_point',staff,dict(p_id=point,p_company='QA',p_point='A'),expected=(403,))
request(REST+'/points',jwt(secrets.token_bytes(32),'authenticated'),expected=(401,))
request(REST+'/points',jwt(key,'authenticated',-300),expected=(401,))
print('PASS GoTrue owner binding, real JWT, seller reassigned to master, changed scope, wrong issuer key and expiry')
link=request(AUTH+'/admin/generate_link',admin,dict(type='recovery',email='employee@shop.test'))
verify=dict(type='recovery',token_hash=link['hashed_token'])
session=request(AUTH+'/verify',data=verify)
request(AUTH+'/verify',data=verify,expected=(400,403,422))
new_password=secrets.token_urlsafe(24)
request(AUTH+'/user',session['access_token'],dict(password=new_password),method='PUT')
request(AUTH+'/token?grant_type=password',data=dict(email='employee@shop.test',password=new_password))
print('PASS recovery link consumed once, new password works (no SMTP)')
