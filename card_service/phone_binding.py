"""Private phone association for the public account service. No raw numbers in SQLite."""
import hmac
import json
import logging
import socket
import os
from pathlib import Path
import re
import secrets
import sqlite3

from archive import Problem
from storage import derive


def normalize(value):
    """Local mainland mobile numbers, or explicit + international format."""
    if not isinstance(value, str) or len(value) > 32:
        raise Problem(400, 'invalid_phone')
    phone = re.sub(r'[\s()-]', '', value)
    if phone.startswith('0086'):
        phone = '+' + phone[2:]
    if re.fullmatch(r'1[3-9][0-9]{9}', phone):
        phone = '+86' + phone
    if not re.fullmatch(r'\+[1-9][0-9]{7,14}', phone):
        raise Problem(400, 'invalid_phone')
    if phone.startswith('+86') and not re.fullmatch(r'\+861[3-9][0-9]{9}', phone):
        raise Problem(400, 'invalid_phone')
    return phone


def initialize(db, path):
    db.execute('''CREATE TABLE IF NOT EXISTS account_phones(
        owner INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        lookup BLOB NOT NULL UNIQUE, tail TEXT NOT NULL CHECK(length(tail)=4),
        verified INTEGER NOT NULL CHECK(verified IN (0,1)), changed INTEGER NOT NULL)''')
    db.execute('''CREATE TABLE IF NOT EXISTS phone_key_check(
        id INTEGER PRIMARY KEY CHECK(id=1), fingerprint BLOB NOT NULL)''')
    db.execute('''CREATE TABLE IF NOT EXISTS phone_challenges(
        owner INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        session BLOB NOT NULL REFERENCES sessions(key) ON DELETE CASCADE,
        lookup BLOB NOT NULL, challenge BLOB NOT NULL, proof BLOB NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL)''')
    db.execute('''CREATE TABLE IF NOT EXISTS phone_deliveries(
        owner INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        lookup BLOB NOT NULL, sent INTEGER NOT NULL)''')
    db.execute('CREATE INDEX IF NOT EXISTS phone_sent ON phone_deliveries(sent)')
    try:
        return _load_key(db, Path(str(path) + '.phone-key'))
    except (OSError, RuntimeError):
        # Never replace a lost key or strand existing users outside their accounts.
        logging.error('Phone sign-in disabled. Restore the original private phone key and check permissions.')
        return None


def _load_key(db, key_file):
    prior = db.execute('SELECT fingerprint FROM phone_key_check WHERE id=1').fetchone()
    if key_file.is_symlink() or (key_file.exists() and not key_file.is_file()):
        raise RuntimeError('Unsafe phone key path')
    if not key_file.exists():
        if prior or db.execute('SELECT 1 FROM account_phones LIMIT 1').fetchone():
            raise RuntimeError('Restore the original phone key before starting the account service')
        fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as key_stream:
            key_stream.write(secrets.token_bytes(32))
            key_stream.flush()
            os.fsync(key_stream.fileno())
    attrs = key_file.stat()
    if attrs.st_size != 32 or (os.name == 'posix' and
                                  (attrs.st_uid != os.geteuid() or attrs.st_mode & 0o077)):
        raise RuntimeError('Invalid phone key or permissions')
    key = key_file.read_bytes()
    if len(key) != 32:
        raise RuntimeError('Incomplete phone key')
    fingerprint = hmac.digest(key, b'lingda/phone-key/v1', 'sha256')
    if prior is None:
        db.execute('INSERT INTO phone_key_check VALUES(1,?)', (fingerprint,))
    elif not hmac.compare_digest(prior[0], fingerprint):
        raise RuntimeError('Phone key does not match this account database')
    return key


def lookup(key, number):
    return hmac.digest(key, b'lingda/phone/v1\0' + number.encode('ascii'), 'sha256')


def summary(db, owner):
    row = db.execute('SELECT tail,verified FROM account_phones WHERE owner=?', (owner,)).fetchone()
    return dict(tail=row[0], verified=bool(row[1])) if row else None


def reauthenticate(vault, token, password):
    """Check the account password outside the write transaction, then recheck the session."""
    with vault.connection() as db:
        owner = vault.owner(db, token)
        account = db.execute('SELECT salt,verifier FROM accounts WHERE id=?', (owner,)).fetchone()
    if not (type(password) is str and vault.password_min <= len(password) <= 128 and
            password.isprintable() and password.strip() and
            hmac.compare_digest(derive(password, account['salt']), account['verifier'])):
        # Not a stale session. Do not make native clients discard their valid token.
        raise Problem(403, 'wrong_password')
    return owner


def attach(db, owner, tag, number, verified, now):
    try:
        db.execute('INSERT INTO account_phones(owner,lookup,tail,verified,changed) VALUES(?,?,?,?,?)',
                   (owner, tag, number[-4:], int(verified), now))
    except sqlite3.IntegrityError:
        raise Problem(409, 'phone_unavailable') from None


def clean(db, now):
    db.execute('DELETE FROM phone_challenges WHERE expires<=?', (now,))
    db.execute('DELETE FROM phone_deliveries WHERE sent<=?', (now - 86400,))


def configuration(path):
    setting = Path(path).with_name('phone-mode')
    if not setting.is_file() or setting.is_symlink():
        return ''
    value = setting.read_text(encoding='ascii').strip()
    if value not in ('sms', 'password', 'off'):
        raise RuntimeError('Unknown phone binding mode')
    return '' if value == 'off' else value


def mode(vault):
    return vault.phone_mode if vault.phone_key else ''


def deliver(vault, number, code):
    # The account service has no internet access. Only the local SMS relay
    # receives the destination and the short-lived code. No credentials or tokens.
    sender = getattr(vault, 'send_phone_code', None)
    if sender:
        return sender(number, code)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(4)
        conn.connect(str(Path(vault.path).with_name('phone-sms.sock')))
        conn.sendall((json.dumps(dict(number=number, code=code)) + '\n').encode('ascii'))
        with conn.makefile('rb') as stream:
            if stream.readline(16) != b'OK\n':
                raise OSError('SMS not accepted')


def _proof(key, challenge, code):
    return hmac.digest(key, b'lingda/phone-code/v1\0' + challenge + code.encode('ascii'), 'sha256')


def _confirm_owner(vault, db, token, expected, name):
    if (vault.owner(db, token) != expected or
            not db.execute('SELECT 1 FROM accounts WHERE id=? AND name=?', (expected, name)).fetchone()):
        raise Problem(409, 'account_changed')


def send_code(vault, token, owner, name, number, tag):
    code = '%06d' % secrets.randbelow(1000000)
    challenge = secrets.token_bytes(16)
    now = int(vault.clock())
    with vault.connection(write=True) as db:
        _confirm_owner(vault, db, token, owner, name)
        clean(db, now)
        if db.execute('SELECT 1 FROM account_phones WHERE owner=? OR lookup=?', (owner, tag)).fetchone():
            raise Problem(409, 'phone_unavailable')
        count, latest = db.execute('SELECT count(*),max(sent) FROM phone_deliveries WHERE owner=? OR lookup=?',
                                   (owner, tag)).fetchone()
        if count >= 5 or (latest is not None and now - latest < 60):
            raise Problem(429, 'slow_down')
        db.execute('INSERT INTO phone_deliveries VALUES(?,?,?)', (owner, tag, now))
        db.execute('''INSERT OR REPLACE INTO phone_challenges
                      (owner,session,lookup,challenge,proof,expires) VALUES(?,?,?,?,?,?)''',
                   (owner, vault.key(token), tag, challenge, b'', now + 300))
    try:
        deliver(vault, number, code)
    except Exception:
        with vault.connection(write=True) as db:
            db.execute('DELETE FROM phone_challenges WHERE challenge=?', (challenge,))
        raise Problem(503, 'sms_unavailable') from None
    # A queued challenge cannot be redeemed before the relay accepts the message.
    with vault.connection(write=True) as db:
        _confirm_owner(vault, db, token, owner, name)
        if not db.execute('''UPDATE phone_challenges SET proof=?
                             WHERE owner=? AND challenge=? AND expires>?''',
                          (_proof(vault.phone_key, challenge, code), owner, challenge, int(vault.clock()))).rowcount:
            raise Problem(409, 'phone_changed')
    return dict(sent=True, retryAfter=60)


def change(vault, token, data):
    action, name = data.get('phoneAction'), data.get('forAccount')
    proof = mode(vault)
    if not isinstance(name, str) or not vault.account_pattern.fullmatch(name):
        raise Problem(400, 'invalid_phone_request')
    if action not in ('bind', 'unbind', 'send'):
        raise Problem(400, 'invalid_phone_request')
    if action != 'unbind' and (not proof or action == 'send' and proof != 'sms'):
        raise Problem(409, 'phone_unsupported')
    verify = action == 'bind' and proof == 'sms'
    fields = {'phoneAction', 'forAccount', 'code' if verify else 'password'}
    if action != 'unbind':
        fields.add('number')
    if set(data) != fields:
        raise Problem(400, 'invalid_phone_request')
    if verify:
        if not isinstance(data['code'], str) or not re.fullmatch(r'[0-9]{6}', data['code']):
            raise Problem(400, 'invalid_sms_code')
        with vault.connection() as db:
            owner = vault.owner(db, token)
    else:
        owner = reauthenticate(vault, token, data['password'])
    if action != 'unbind':
        number = normalize(data['number'])
        tag = lookup(vault.phone_key, number)
        if action == 'send':
            return send_code(vault, token, owner, name, number, tag)
    incorrect = False
    with vault.connection(write=True) as db:
        _confirm_owner(vault, db, token, owner, name)
        now = int(vault.clock())
        clean(db, now)
        if action == 'unbind':
            if not db.execute('DELETE FROM account_phones WHERE owner=?', (owner,)).rowcount:
                raise Problem(409, 'phone_changed')
        else:
            if verify:
                row = db.execute('''SELECT challenge,proof,attempts FROM phone_challenges
                                    WHERE owner=? AND session=? AND lookup=? AND expires>?''',
                                 (owner, vault.key(token), tag, now)).fetchone()
                if not row or not row[1]:
                    raise Problem(400, 'expired_sms_code')
                if not hmac.compare_digest(_proof(vault.phone_key, row[0], data['code']), row[1]):
                    incorrect = True
                    if row[2] >= 4:
                        db.execute('DELETE FROM phone_challenges WHERE owner=?', (owner,))
                    else:
                        db.execute('UPDATE phone_challenges SET attempts=attempts+1 WHERE owner=?', (owner,))
            if not incorrect:
                attach(db, owner, tag, number, verify, now)
        if not incorrect:
            db.execute('DELETE FROM phone_challenges WHERE owner=?', (owner,))
            # Reject login attempts that began before the change, including a quick
            # bind/unbind/rebind of the same number. Existing signed-in devices keep their sessions.
            db.execute('UPDATE accounts SET generation=generation+1 WHERE id=?', (owner,))
            return dict(changed=True, phone=summary(db, owner))
    # Commit the failed attempt before returning an error.
    raise Problem(400, 'invalid_sms_code')
