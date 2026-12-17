"""Create and independently exercise the code-only, loopback account service bundle."""
from pathlib import Path

from private_bundle import package

ROOT = Path(__file__).resolve().parents[1]
SERVICE = ROOT/'card_service'
FILES = ('account_server.py','server.py','archive.py','storage.py','features.py','catalog.py',
         'admin.py','admin.html','admin.js','admin.css',
         'smoke.py','smoke_account.py','deploy.sh','lingda-account.service','account-nginx.conf.example')


if __name__ == '__main__':
    files = {name:SERVICE/name for name in FILES}
    files['card-save-v1.json'] = ROOT/'web/seed/card-save-v1.json'
    files['README.md'] = SERVICE/'ACCOUNT.md'
    package('lingda-account', files, ('smoke_account.py',), __doc__, allow_parts=True)
