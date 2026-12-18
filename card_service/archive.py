"""Validate the card-only projection of game.json. The Android UI shares the field list."""
import datetime
import hashlib
import json
from pathlib import Path


def schema():
    here = Path(__file__).resolve().parent
    path = here / 'card-save-v1.json'
    if not path.is_file():
        path = here.parent / 'web/seed/card-save-v1.json'
    return json.loads(path.read_text(encoding='utf-8'))


SPEC = schema()
FIELDS = set(SPEC['numbers']) | set(SPEC['flags'] + SPEC['maps'] + SPEC['objects'])
MAX_BYTES = SPEC['maxBytes']
TIERS = ('SR', 'SSR', 'UR')


class Problem(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status, self.code = status, code


def require(ok):
    if not ok:
        raise Problem(422, 'invalid_save')


def decode(raw):
    def unique(items):
        obj = dict(items)
        if len(obj) != len(items):
            raise ValueError('duplicate JSON key')
        return obj

    def invalid(_):
        raise ValueError('non-finite number')

    try:
        return json.loads(raw.decode('utf-8'), object_pairs_hook=unique, parse_constant=invalid)
    except (ValueError, RecursionError, UnicodeError):
        raise Problem(400, 'bad_json') from None


def number(n, low=0, high=2147483647):
    require(type(n) is int and low <= n <= high)


def exact(obj, keys):
    require(type(obj) is dict and set(obj) == set(keys))


def text(t):
    return (isinstance(t, str) and 0 < len(t) <= 256 and
            not any(ord(c) < 32 or 0xd800 <= ord(c) <= 0xdfff for c in t))


def date(t):
    if not text(t) or len(t) != 10:
        return False
    try:
        return datetime.date.fromisoformat(t).isoformat() == t
    except ValueError:
        return False


def entries(mapping):
    require(isinstance(mapping, dict) and len(mapping) <= 10000)
    for key, value in mapping.items():
        require(text(key) and key not in SPEC['blockedKeys'])
        yield key, value


def validate(raw):
    if len(raw) > MAX_BYTES:
        raise Problem(413, 'too_large')
    data = decode(raw)
    exact(data, FIELDS)
    for key, limits in SPEC['numbers'].items():
        number(data[key], *limits)
    for key in SPEC['flags']:
        for name, value in entries(data[key]):
            require(not name.startswith(tuple(SPEC['localPrefixes'])))
            number(value, 1, 1)
    for key in SPEC['maps']:
        for name, value in entries(data[key]):
            if key == 'opensByDay':
                require(date(name))
            number(value, 0, 8640000000000000 if key == 'firstAt' else 2147483647)
    for _, name in entries(data['collected']):
        require(text(name))
    require(data['bookArt'] in ('auto', 'px', 'ill'))
    exact(data['packs'], ('basic', 'sr', 'ssr', 'ur', 'v'))
    for key in ('basic', 'sr', 'ssr', 'ur'):
        number(data['packs'][key])
    for _, qty in entries(data['packs']['v']):
        number(qty)
    exact(data['counts'], ('R', *TIERS))
    for qty in data['counts'].values():
        number(qty)
    require(sum(data['counts'].values()) == data['drawn'] and len(data['collected']) <= data['drawn'])
    for key in ('week', 'month'):
        exact(data[key], ('k', 'n'))
        number(data[key]['n'])
        label = data[key]['k']
        require(isinstance(label, str) and (not label or date(label + ('-01' if key == 'month' else ''))))
    require(isinstance(data['days'], list) and len(data['days']) <= 30 and all(map(date, data['days'])))
    exact(data['pity'], ('since', 'best'))
    for key in ('since', 'best'):
        exact(data['pity'][key], TIERS)
        for tier, maximum in zip(TIERS, (9, 44, 79)):
            number(data['pity'][key][tier], 0, maximum if key == 'since' else 2147483647)
    return data


def digest(raw):
    return hashlib.sha256(raw).hexdigest()
