"""Extract and exercise a synthetic-only text relay in a new private directory."""
from pathlib import Path
from private_bundle import package

ROOT = Path(__file__).resolve().parents[1]/'relay'
TESTS = ('test_gateway.py','test_stream.py','test_cli.py')
FILES = ('gateway.py','meter.py','mock_source.py','requirements.txt','README.md')+TESTS

if __name__=='__main__':
    package('lingda-relay-lab',{name:ROOT/name for name in FILES},TESTS,__doc__)
