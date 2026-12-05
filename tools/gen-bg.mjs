// 临时脚本：用 dsh-connect-doubao 的 Seedream 生图能力批量生成背景图
// 用法：node tools/gen-bg.mjs <输出目录> <清单.json>
// 清单：[{ "key": "gemini-SSR", "prompt": "..." }, ...]
import * as db from 'file:///C:/Users/xuyua/.dsh/profiles/desktop/node_modules/dsh-connect-doubao/lib/doubao-quota-DLh2lZvL.js';
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2];
const LIST = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
fs.mkdirSync(OUT, { recursive: true });

const cred = db._t();
if (!cred.ok) { console.error('credentials FAIL:', cred.reason); process.exit(2); }

let ok = 0, fail = 0;
for (const item of LIST) {
  const target = path.join(OUT, item.key + '.bin');
  if (fs.existsSync(target) && fs.statSync(target).size > 2000) { console.log('skip', item.key); continue; }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 240000);
  try {
    const r = await db.G(item.prompt, {
      skill: 'imageGen',
      modelKey: 'image-gen',
      credentials: cred,
      signal: ac.signal
    });
    const img = (r.images || [])[0];
    if (!img || !img.url) {
      console.log('NOIMAGE', item.key, '| text:', JSON.stringify(r.text || '').slice(0, 160));
      fail++;
      continue;
    }
    const res = await fetch(img.url);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(target, buf);
    console.log('ok', item.key, buf.length + 'B', (img.width || '?') + 'x' + (img.height || '?'), 'n=' + r.images.length);
    ok++;
  } catch (e) {
    console.log('ERR', item.key, e.code ?? '', e.rateLimited ? '[rateLimited]' : '', e.message);
    fail++;
    if (e.rateLimited) { console.log('--- rate limited, stop ---'); break; }
  } finally {
    clearTimeout(timer);
  }
}
console.log('done ok=' + ok + ' fail=' + fail);
