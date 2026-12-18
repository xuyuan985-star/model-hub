"""Copy the original, optional illustrations from the supplied 奶蛙图片图鉴."""
import argparse
import hashlib
from pathlib import Path
from zipfile import ZipFile

ART = {
    'laugh.jpg': ('image12.jpg', 'e59f8c41df0ef86bbc8101b7edc658a02a1602ccc7f76b81c8e8529f36cff950'),
    'side.png': ('image2.png', '7a59fa33f2097e167edfcb98cc888870eeb40999a18dea47050892887adfbe7d'),
    'bubble.jpg': ('image8.jpg', 'dfd08a05eeca20a2346622678564b9b1398afb80789e4088ce4f962058b72033'),
    'hop.png': ('image48.png', '42823c2d6585700c4cc19e999f51f7f36479c6d81d24e6b6af4b6498e766dbea'),
    'glow.png': ('image62.png', '9c924b740d277b2f7acf96863dce9c7d6b7fcb213e89227d0c637677af0429b7'),
}


def stage(doc):
    out = Path(__file__).resolve().parents[1] / 'web/assets/naiwa'
    with ZipFile(doc) as archive:
        images = {}
        for target, (name, digest) in ART.items():
            part = archive.getinfo('word/media/' + name)
            if part.file_size > 8 * 1024 * 1024:
                raise ValueError(name)
            data = archive.read(part)
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError('Unexpected illustration in ' + name)
            images[target] = data
    out.mkdir(parents=True, exist_ok=True)
    for name, data in images.items():
        (out / name).write_bytes(data)
    print('Naiwa:', sum(map(len, images.values())), 'bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('doc', type=Path)
    stage(parser.parse_args().doc)
