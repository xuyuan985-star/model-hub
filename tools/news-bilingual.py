"""Fill missing public news translations on a CI runner. No article text ever leaves this process."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.request import Request, urlopen
from zipfile import ZipFile

# Argos Translate's public en-zh / zh-en 1.9 packages. Cache only the archives, outside web/.
MODELS = {
    'en_zh': '433e7c4f034d87fbe2353161e05f18646d7999452f801a4e1f0378522b9850ab',
    'zh_en': '62e7af5a3a48b530e47b7b3e5c78c2de79073ecd815750d2bf3ab35b4a67da2d',
}


def archive(cache, direction):
    name = 'translate-' + direction + '-1_9.argosmodel'
    target = cache / name

    def valid(file):
        if not file.is_file() or file.stat().st_size > 90000000:
            return False
        with file.open('rb') as src:
            return hashlib.file_digest(src, 'sha256').hexdigest() == MODELS[direction]

    if not valid(target):
        cache.mkdir(parents=True, exist_ok=True)
        request = Request('https://argos-net.com/v1/' + name, headers={'User-Agent': 'Lingda-News/1.0'})
        temp = target.with_suffix('.part')
        try:
            with urlopen(request, timeout=45) as src, temp.open('wb') as dst:
                while chunk := src.read(1 << 20):
                    dst.write(chunk)
                    if dst.tell() > 90000000:
                        raise ValueError('oversize model')
            if not valid(temp):
                raise ValueError('model digest mismatch')
            temp.replace(target)
        finally:
            temp.unlink(missing_ok=True)
    return target


def translate(cache, direction, texts):
    import ctranslate2
    import sentencepiece
    model = archive(cache, direction)
    with tempfile.TemporaryDirectory() as tmp:
        with ZipFile(model) as z:
            for part in ('sentencepiece.model', 'model/config.json', 'model/model.bin', 'model/shared_vocabulary.json'):
                target = Path(tmp) / part
                target.parent.mkdir(exist_ok=True)
                with z.open(model.stem + '/' + part) as src, target.open('wb') as dst:
                    shutil.copyfileobj(src, dst)
        tok = sentencepiece.SentencePieceProcessor(model_file=str(Path(tmp) / 'sentencepiece.model'))
        engine = ctranslate2.Translator(str(Path(tmp) / 'model'), device='cpu', compute_type='int8',
                                       inter_threads=1, intra_threads=2)
        results = engine.translate_batch([tok.encode(text, out_type=str) for text in texts],
                                         beam_size=3, max_batch_size=16, max_decoding_length=220,
                                         repetition_penalty=1.08)
        return [tok.decode(r.hypotheses[0]).replace('▁', ' ').strip() for r in results]


def translation_input(text, direction, field):
    # The card already links to the original. A URL in the model output would
    # invalidate the entire translation, even if the rest was usable.
    text = re.sub(r'https?://[^\s，。！；）]+', '', text, flags=re.I).strip(' \t\n—-')
    if direction == 'zh_en' and field == 'summary' and len(text) > 140:
        # A full 220-character Chinese feed excerpt can exceed the decoder
        # limit in English. Prefer a complete sentence to a cut-off paragraph.
        ends = [m.end() for m in re.finditer(r'[。！？]', text[:140]) if m.end() >= 35]
        if ends:
            text = text[:ends[-1]]
    return text


def fill(items, translator):
    for direction in MODELS:
        lang, dest = direction.split('_')
        entries = [(row, field + dest.title(), translation_input(row[field], direction, field))
                   for row in items if row.get('lang') == lang
                   and row.get('cat') in ('industry', 'model', 'tool', 'x')
                   for field in ('title', 'summary') if row.get(field) and not row.get(field + dest.title())]
        entries = [entry for entry in entries if entry[2]]
        if not entries:
            continue
        try:
            translations = translator(direction, [entry[2] for entry in entries])
            if len(translations) != len(entries):
                raise ValueError('incomplete batch')
            for (row, target, source), value in zip(entries, translations):
                if not value or len(value) > 600 or re.search(r'<[/\w]|https?://', value, re.I):
                    continue
                if dest == 'zh' and re.search(r'\bGemini\b', source):
                    value = value.replace('双子座', 'Gemini')
                if dest == 'zh' and not re.search('[\u3400-\u9fff]', value):
                    continue
                if dest == 'en' and not re.search('[a-z]', value, re.I):
                    continue
                row[target] = value
        except Exception as exc:
            print(f'::warning::News translation unavailable for {direction} ({type(exc).__name__})')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cache', type=Path, required=True)
    parser.add_argument('--input', type=Path, default=Path(__file__).resolve().parents[1] / 'web/seed/news.json')
    args = parser.parse_args()
    data = json.loads(args.input.read_text(encoding='utf-8'))
    if data.get('data', {}).get('meta', {}).get('schema') != 2:
        raise ValueError('Expected the bilingual public news snapshot')
    items = data['data']['items']
    fill(items, lambda direction, texts: translate(args.cache, direction, texts))
    count = sum(bool(row.get('titleZh') and row.get('titleEn') and
                     (not row.get('summary') or row.get('summaryZh') and row.get('summaryEn'))) for row in items)
    data['data']['meta']['bilingual'] = count
    print(f'Bilingual news {count}/{len(items)}')
    temp = args.input.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    os.replace(temp, args.input)


if __name__ == '__main__':
    main()
