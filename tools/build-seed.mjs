// 生成随 App 打包的数据快照（首次打开/断网时秒出内容）。用法：node tools/build-seed.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const seedDir = path.join(root, 'web', 'seed');
fs.mkdirSync(seedDir, { recursive: true });
const require = createRequire(import.meta.url);
const AAParse = require(path.join(root, 'web', 'js', 'aa-parse.js'));
const { trimModelsDev } = require(path.join(root, 'web', 'js', 'norm.js'));

const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
const get = async (url, headers = {}) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  return r;
};

const loaders = {
  async aa() {
    const input = await get(AAParse.SOURCES.leaderboard.url, AAParse.SOURCES.leaderboard.headers);
    const { ok, models, evals, meta, errorMessage } = AAParse.parseAA(await input.text());
    if (!ok || !models?.length) throw new Error(errorMessage || 'Empty AA board');
    return { models, evals, meta };
  },
  async prices() {
    const result = trimModelsDev(await (await get('https://models.dev/api.json')).json());
    if (!Object.keys(result.providers).length) throw new Error('Empty prices');
    return result;
  },
  async fx() {
    const fx = await (await get('https://open.er-api.com/v6/latest/USD')).json();
    if (!(fx.rates.CNY > 0)) throw new Error('Invalid exchange rate');
    return { CNY: fx.rates.CNY, date: fx.time_last_update_utc };
  }
};

globalThis.window = globalThis;
globalThis.Core = { settings: { aaMode: 'scrape' }, defSource() {} };
require(path.join(root, 'web', 'js', 'aa-extra.js'));
for (const [id, url, fn] of [
  ['aa_providers', 'https://artificialanalysis.ai/leaderboards/providers', t => globalThis.AaExtra.parseProviders(t)],
  ['aa_t2i', 'https://artificialanalysis.ai/image/leaderboard/text-to-image', t => globalThis.AaExtra.parseMediaRsc(t, 't2i')],
  ['aa_t2v', 'https://artificialanalysis.ai/video/leaderboard/text-to-video', t => globalThis.AaExtra.parseMediaRsc(t, 't2v')]
]) {
  loaders[id] = async () => fn(await (await get(url, { RSC: '1' })).text());
}

for (const id of Object.keys(loaders)) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(id)) continue;
  try {
    const data = await loaders[id]();
    const file = path.join(seedDir, id + '.json');
    let previous;
    try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err; }
    if (JSON.stringify(previous?.data) === JSON.stringify(data)) {
      console.log(id, 'unchanged');
      continue;
    }
    fs.writeFileSync(file + '.tmp', JSON.stringify({ fetchedAt: Date.now(), data }));
    fs.renameSync(file + '.tmp', file);
    console.log(id, 'updated');
  } catch (err) {
    console.error(id, err.message);
    process.exitCode = 1;
  }
}
