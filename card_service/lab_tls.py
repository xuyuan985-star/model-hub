"""Only for ephemeral loopback test fixtures and the isolated Android APK builder."""
import datetime
import ipaddress

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

PUBLIC = 'local-public.pem'
PRIVATE = 'local-server.key'


def issue_local_cert(private):
    cert, key = private/PUBLIC, private/PRIVATE
    if cert.exists() or key.exists():
        if not (cert.is_file() and key.is_file()):
            raise ValueError('Incomplete private TLS pair. Use a fresh --private-dir.')
        return cert
    signer = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.datetime.now(datetime.timezone.utc)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Lingda USB Card Lab')])
    signed = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
              .public_key(signer.public_key()).serial_number(x509.random_serial_number())
              .not_valid_before(now - datetime.timedelta(hours=1))
              .not_valid_after(now + datetime.timedelta(days=14))
              .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
              .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
              .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]),
                             critical=False).sign(signer, hashes.SHA256()))
    with key.open('xb') as out:
        out.write(signer.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    with cert.open('xb') as out:
        out.write(signed.public_bytes(serialization.Encoding.PEM))
    return cert
