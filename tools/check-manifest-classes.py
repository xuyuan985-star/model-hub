"""Fail packaging if R8 renamed or removed an Android entry point."""
from pathlib import Path
import sys
import xml.etree.ElementTree as ET


def check(manifest, mapping):
    root = ET.parse(manifest).getroot()
    package = root.attrib['package']
    required = set()
    for node in root.iter():
        if node.tag not in {'application', 'activity', 'service', 'receiver', 'provider'}:
            continue
        name = node.get('{http://schemas.android.com/apk/res/android}name')
        if not name:
            continue
        if name.startswith('.') or '.' not in name:
            name = package + '.' + name.lstrip('.')
        if name.startswith(package + '.'):
            required.add(f'{name} -> {name}:')
    with open(mapping, encoding='utf-8') as lines:
        missing = required.difference(line.rstrip() for line in lines)
    if missing:
        raise SystemExit('Missing or renamed manifest classes after R8: ' +
                         ', '.join(sorted(line.split()[0] for line in missing)))


if __name__ == '__main__':
    check(Path(__file__).resolve().parents[1] / 'android/AndroidManifest.xml', sys.argv[1])
