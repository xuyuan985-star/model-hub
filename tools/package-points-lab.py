"""Make a deterministic, standalone local wallet archive. No state, keys or Android binaries."""
from pathlib import Path
from private_bundle import package

ROOT=Path(__file__).resolve().parents[1]
CARDS=ROOT/'card_service'
FILES={k:CARDS/k for k in ('points_lab.py','archive.py','catalog.py','features.py','storage.py',
                          'server.py','lab_tls.py','smoke.py','smoke_points.py','POINTS_LAB.md')}
FILES.update({k:ROOT/'relay'/k for k in ('meter.py','gateway.py','mock_source.py','requirements.txt')})
FILES['card-save-v1.json']=ROOT/'web/seed/card-save-v1.json'
FILES['test_points.py']=ROOT/'tools/test-points.py'

if __name__=='__main__':
    package('lingda-points-lab',FILES,('test_points.py','smoke_points.py'),__doc__)
