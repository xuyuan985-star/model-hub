"""Render an IP-only Nginx virtual host for a dedicated ECS. Never changes a live site."""
import argparse
from ipaddress import IPv4Address
from pathlib import Path
import runpy


HERE = Path(__file__).resolve().parent
TEMPLATE = HERE.parent/'card_service/account-nginx.conf.example'
validate = runpy.run_path(str(HERE/'stage-account.py'))['validate']


def config(address):
    ip = str(IPv4Address(address))
    origin = validate('https://' + ip)
    challenge = '''# For an otherwise unused HTTP endpoint. No account requests here.
server {
    listen 80 default_server;
    server_name @IP@;
    access_log off;
    if ($host != @IP@) { return 404; }
    location ~ ^/\\.well-known/acme-challenge/[a-zA-Z0-9_-]+$ {
        root /var/www/lingda-acme;
        default_type text/plain;
        try_files $uri =404;
        limit_except GET { deny all; }
    }
    location / { return 404; }
}
'''.replace('@IP@',ip)
    template = TEMPLATE.read_text(encoding='utf8')
    if (template.count('account.example.com') != 2 or template.count('listen 443 ssl;') != 1
            or template.count('/etc/lingda/account/') != 2):
        raise ValueError('Review the updated HTTPS template first')
    secure = template[template.index('limit_req_zone '):].replace('account.example.com',ip)
    secure = secure.replace('listen 443 ssl;', 'listen 443 ssl default_server;')
    secure = secure.replace('/etc/lingda/account/', '/etc/letsencrypt/live/lingda-account-ip/')
    return {
        'account-origin.txt':origin,
        'account-http.conf':challenge,
        'account-https.conf':secure,
        'lingda-account-renew':'''#!/bin/sh
set -eu
[ "$RENEWED_LINEAGE" = /etc/letsencrypt/live/lingda-account-ip ] || exit 0
/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
''',
    }


def prepare(address, target):
    files = config(address)
    target.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        dest=target/name
        if dest.is_symlink() or (dest.exists() and dest.read_bytes()!=text.encode('ascii')):
            raise FileExistsError('Use a separate output directory')
    for name, text in files.items():
        dest=target/name
        if not dest.exists():
            with dest.open('xb') as out:
                out.write(text.encode('ascii'))


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ip',required=True)
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    try:
        prepare(args.ip,args.out)
    except ValueError:
        parser.error('Expected one public IPv4 address and an unchanged HTTPS template')
    print('Prepared HTTP challenge, HTTPS proxy, renewal hook and Android origin. Nothing deployed.')
