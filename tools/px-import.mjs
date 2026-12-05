// 临时脚本：把像素人物素材导入 web/assets/px 并生成 web/js/px-pool.js
import fs from 'node:fs';
import path from 'node:path';

const SRC = 'C:/Users/xuyua/下载/AI拟人卡池_扩充版';
const DST = 'E:/apk/model-hub/web/assets/px';
const MANIFEST = 'E:/apk/model-hub/web/js/px-pool.js';

const j = JSON.parse(fs.readFileSync(path.join(SRC, 'cards.json'), 'utf8'));
fs.mkdirSync(DST, { recursive: true });

const slugOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const bucket = {};
const chars = {};
let copied = 0, bytes = 0;

const cards = j.cards.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
for (const c of cards) {
  const fam = c.model;
  const rar = c.rarity;
  bucket[fam] = bucket[fam] || {};
  bucket[fam][rar] = bucket[fam][rar] || [];
  chars[fam] = c.character;
  const idx = bucket[fam][rar].length + 1;
  const name = slugOf(fam) + '-' + rar + '-' + (idx < 10 ? '0' + idx : idx);
  const from = path.join(SRC, c.file.split('/').join(path.sep));
  const to = path.join(DST, name + '.png');
  const buf = fs.readFileSync(from);
  fs.writeFileSync(to, buf);
  copied++;
  bytes += buf.length;
  bucket[fam][rar].push({ f: name, n: c.name });
}

const order = ['R', 'SR', 'SSR', 'UR'];
let out = '/* 像素人物卡池清单（由 tools/px-import.mjs 生成，勿手改） */\n(function (w) {\n  w.PX_POOL = {\n';
const fams = Object.keys(bucket).sort();
fams.forEach((fam, fi) => {
  out += '    ' + JSON.stringify(fam) + ': {\n';
  order.forEach((r, ri) => {
    const arr = bucket[fam][r] || [];
    out += '      ' + r + ': [' + arr.map((x) => '{f:' + JSON.stringify(x.f) + ',n:' + JSON.stringify(x.n) + '}').join(',') + ']' + (ri < order.length - 1 ? ',' : '') + '\n';
  });
  out += '    }' + (fi < fams.length - 1 ? ',' : '') + '\n';
});
out += '  };\n  w.PX_CHAR = ' + JSON.stringify(chars, null, 2).split('\n').join('\n  ') + ';\n})(window);\n';
fs.writeFileSync(MANIFEST, out, 'utf8');

console.log('copied', copied, 'files', (bytes / 1024).toFixed(0) + 'KB');
console.log('families', fams.join(', '));
fams.forEach((f) => console.log(' ', f, order.map((r) => r + '=' + (bucket[f][r] || []).length).join(' ')));
console.log('manifest bytes', fs.statSync(MANIFEST).size);
