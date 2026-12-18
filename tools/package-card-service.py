"""Produce a deterministic, allowlisted code-only Ubuntu handoff, then smoke its extracted files."""
from pathlib import Path
from private_bundle import package

ROOT = Path(__file__).resolve().parents[1]
RELEASE = 'lingda-card-lab'
FILES = ('server.py','storage.py','features.py','archive.py','admin.py','admin.html','admin.js','admin.css','private_link.py',
         'catalog.py','smoke.py','smoke_private.py','smoke_admin.py','smoke_catalog.py',
         'deploy.sh','lingda-card-lab.service','README.md')


if __name__ == '__main__':
    files = {name: ROOT/'card_service'/name for name in FILES}
    files['card-save-v1.json'] = ROOT/'web/seed/card-save-v1.json'
    package(RELEASE,files,('smoke.py','smoke_private.py','smoke_admin.py','smoke_catalog.py'),__doc__)
