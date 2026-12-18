"""Stage only a build-selected bare HTTPS origin. The WebView cannot change it."""
import ipaddress
import os
from pathlib import Path
import re
import sys


def validate(origin):
    if not origin.startswith('https://') or len(origin) > 261:
        raise ValueError
    host = origin[8:]
    if re.fullmatch(r'[0-9.]+', host):
        ip = ipaddress.IPv4Address(host)
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise ValueError
    else:
        labels = host.split('.')
        if (len(labels) < 2 or not re.fullmatch('[a-z]{2,63}', labels[-1]) or
                labels[-1] in ('localhost','local','internal','invalid','test','example') or
                any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', s) for s in labels)):
            raise ValueError
    return origin


if __name__ == '__main__':
    try:
        value = validate(os.environ.get('LINGDA_ACCOUNT_ORIGIN', ''))
    except ValueError:
        sys.exit('Expected a bare HTTPS domain or public IPv4 origin, lowercase, without a port, path or credentials')
    with (Path(sys.argv[1])/'account-origin.txt').open('xb') as output:
        output.write(value.encode('ascii'))
