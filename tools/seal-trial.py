"""Prepare a private build input outside the project. A shared APK cannot keep a shared key secret."""
from pathlib import Path
import argparse, getpass, os, re, subprocess, hashlib
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

p = argparse.ArgumentParser()
p.add_argument('output',type=Path)
args = p.parse_args()
repo = Path(__file__).resolve().parents[1]
if args.output.resolve().is_relative_to(repo):
    raise SystemExit('Choose a private path outside the checkout')
cert = subprocess.check_output(['keytool','-exportcert','-keystore',str(repo/'tools/debug.keystore'),
                                '-alias','modelhub','-storepass','modelhub'])
key = getpass.getpass('Private test API key: ').strip()
if not re.fullmatch(r'sk-amr-[A-Za-z0-9_-]{12,180}',key):
    raise SystemExit('Invalid key format')
iv=os.urandom(12)
args.output.write_bytes(iv + AESGCM(hashlib.sha256(cert).digest()).encrypt(iv,key.encode(),b'app.modelhub.trial'))
print('Private build input prepared')
