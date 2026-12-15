// tools/gen-bg.mjs — 用 open-design 的 Seedream / Nano Banana 生图能力批量生成卡面背景
//   · 28 张卡面 / 详情页卡图区背景（7 家族 × 4 稀有度）
//   · 4 张卡背底纹（back-R / back-SR / back-SSR / back-UR）
//
// 用法：
//   node tools/gen-bg.mjs                      # 全量 32 张（已存在且 >2000B 的自动跳过）
//   node tools/gen-bg.mjs --only gemini-SSR,back-UR
//   node tools/gen-bg.mjs --dry                # 只打印计划，不请求
//   node tools/gen-bg.mjs --convert-only       # 不请求网络，只用 raw/ 里已有的候选图重新挑选 + 压 webp
//   node tools/gen-bg.mjs --variants 3         # 每个 key 生成几张候选（默认 3），按「中央留白度」自动挑最好的一张
//   node tools/gen-bg.mjs --models seedream-5.5,seedream-5.0-pro
//   node tools/gen-bg.mjs --concurrency 3
//   node tools/gen-bg.mjs --out web/assets/bg --no-backfill
//   node tools/gen-bg.mjs --raw web/assets/bg/raw   # 候选原图改放仓库里（默认 E:/apk/.tmp/art-bg/raw）
//
// key 规则与 web/js/game.js 的 bgImg(m) / detailBg(m) 完全一致：
//     卡面 / 详情：key = pxFamily(m).toLowerCase() + '-' + m.rarity
//     卡背底纹：   key = 'back-' + m.rarity
// 共 7 家族 × 4 稀有度 + 4 张卡背底纹 = 32 张。
// 落盘扩展名按真实字节判定（png / jpg / webp），因为 game.js 拼的是
// 'assets/bg/' + key + '.' + PX_BG[key]（PX_BG 存的就是扩展名）。
//
// 生成通道：POST https://amr-link.open-design.ai/v1/images/generations
//   （API key 从 C:/Users/xuyua/.dsh/.credentials.yaml 的 refs 段读，只在内存里用，不打印、不落盘）
//   模型白名单（1080x1440 实测可用）：seedream-5.5（约 28s/张，首选）/ seedream-5.0-pro（约 51s）/ seedream-5.0-flash（约 16s）
//   1080x1440 下实测不可用：nano-banana-3 / nano-banana-3-lite（model_unpriced / tier_model_not_entitled）、
//                             nano-banana-2 / nano-banana-2-lite（invalid_request）、seedream-5.0（provider_error）
//   硬性禁用：任何 id 以 gpt- / claude- 开头的模型（8 折那一档）。
//
// 断点续跑：目标文件已存在且 >2000B 就跳过；raw/ 里已下载的候选图（<key>__vN.<ext>）也直接复用，
//           不会重复烧配额。
// 体积：原图先落在 web/assets/bg/raw/，再用本机 Chromium（Playwright）画到 canvas
//       统一转成 webp（1080×1440，quality 0.88 起，单张 ≤500KB 目标循环降 quality）。
// 挑选：每张候选算「中央留白度」= 中央区域边缘能量 / 外圈边缘能量，取比值最小的那张
//       （卡面人物会叠在正中间，中央越空越好）。
//
// 回填：每落一张就立刻把 web/js/px-bg.js 里 PX_BG:BEGIN/END 与 PX_BG_BACK:BEGIN/END 之间的登记表
//       同步成实际存在的文件（全部跑完再补一次），中途被打断也不会出现「图生成了但没登记」。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// ---------- 参数 ----------
const argv = process.argv.slice(2);
function argOf(name, dflt) {
  const i = argv.indexOf(name);
  if (i < 0) return dflt;
  const v = argv[i + 1];
  return v == null || v.slice(0, 2) === '--' ? true : v;
}
const OUT = path.resolve(ROOT, String(argOf('--out', 'web/assets/bg')));
const TMP = 'E:/apk/.tmp/art-bg';
// 候选原图（每张 2~3MB 的 png）默认放工作区外，避免把上百 MB 原始图打进仓库 / APK；
// 需要留在仓库里时用 --raw web/assets/bg/raw 覆盖。
const RAW = path.resolve(ROOT, String(argOf('--raw', path.join(TMP, 'raw'))));
const REPORT = path.join(TMP, 'report.json');
const ONLY = argOf('--only', '') === true ? '' : String(argOf('--only', ''));
const DRY = argv.indexOf('--dry') >= 0;
const CONVERT_ONLY = argv.indexOf('--convert-only') >= 0;
const BACKFILL = argv.indexOf('--no-backfill') < 0;
const VARIANTS = Math.max(1, parseInt(String(argOf('--variants', '3')), 10) || 3);
const CONCURRENCY = Math.max(1, parseInt(String(argOf('--concurrency', '3')), 10) || 3);
const MODELS = String(argOf('--models', 'seedream-5.5')).split(',')
  .map(function (s) { return s.trim(); }).filter(Boolean);
const MIN_BYTES = 2000;
const MAX_BYTES = 500 * 1024;        // 单张上限 500KB（清晰度优先）
const SIZE = '1080x1440';            // 原生请求尺寸（3:4），卡面与卡背同尺寸
const W = 1080, H = 1440;
const QUALITIES = [0.88, 0.84, 0.8, 0.74, 0.68, 0.6, 0.5];

// 禁用模型（8 折那一档）
const BANNED = /^(gpt-|claude-)/i;
for (const m of MODELS) {
  if (BANNED.test(m)) { console.error('模型被禁用（gpt- / claude- 开头）：' + m); process.exit(2); }
}

// ---------- 凭据（只读内存，不打印、不落盘）----------
const CRED_FILE = 'C:/Users/xuyua/.dsh/.credentials.yaml';
function readKey(name) {
  const txt = fs.readFileSync(CRED_FILE, 'utf8');
  const re = new RegExp('^\\s{2}' + name + ':\\s*(\\S+)\\s*$', 'gm');
  const m = re.exec(txt);
  if (!m) throw new Error('credentials.yaml 里找不到 ' + name);
  return m[1];
}
const API_KEY = readKey('OPEN_DESIGN_API_KEY');
const ENDPOINT = 'https://amr-link.open-design.ai/v1/images/generations';

// ---------- 内置清单 ----------
const FAMS = ['ChatGPT', 'Claude', 'DeepSeek', 'Doubao', 'GPT', 'Gemini', 'Qwen'];
const RARS = ['R', 'SR', 'SSR', 'UR'];

// 家族主题：每家一个只属于它的场景（画面中央必须留白，卡图中央要压人物 / logo）
const FAM_THEME = {
  ChatGPT: '白金色的云顶书库，层叠的拱形书架与悬浮的纸页，柔和的晨光从高窗斜射',
  Claude: '赭石与墨色交织的旧书房，摊开的手稿、羽毛笔与暖色台灯，纸纤维质感',
  DeepSeek: '深海的鲸群与珊瑚峡谷，气泡上升，海面透下来的光柱',
  Doubao: '暖橙色的小厨房，灶台上的番茄汤锅冒着热气，窗外是黄昏的街灯',
  Gemini: '星夜宇宙，深蓝到紫色的渐变星空，漂浮的星云与柔和光带，底部有淡淡的云海',
  GPT: '翡翠色的织机工坊，丝线交织成网，远处是几何形的城市剪影',
  Qwen: '紫云缭绕的山水楼阁，远山层叠，云雾流动，天边有飞檐'
};
// 稀有度：同一场景的四种气氛（越稀有越亮、越有金属 / 虹光感）
const RAR_TONE = {
  R: '整体偏冷灰与雾面，色彩克制，对比度低，安静',
  SR: '加入清澈的蓝色光晕，局部有冷色高光，层次更分明',
  SSR: '加入金色光芒与细碎的金箔粒子，暖金与主色对比，有华丽感',
  UR: '加入粉紫色的极光与虹彩薄膜，散落的星芒与光斑，最为绚烂'
};
const TAIL = '像素风游戏卡牌插画背景，画面中央留出大片空白区域，' +
  '所有细节只分布在画面四周的边缘地带，正中央是柔和的纯色渐变留白，' +
  '不要人物，不要文字，不要字母，不要水印，不要边框，' +
  '扁平卡通插画，色彩柔和，竖构图，3:4 画幅';
// 卡背底纹：深色实物卡纸，只按稀有度分档
const BACK_THEME = {
  R: '深靛蓝卡纸底纹，极细的斜向压纹与稀疏网点，几乎没有高光，低调哑光',
  SR: '深靛蓝卡纸底纹，带清澈的蓝色细光纹与规则几何压印，中等亮度',
  SSR: '深靛蓝卡纸底纹，带金色细线几何花纹与金箔颗粒，金属光泽',
  UR: '深靛蓝卡纸底纹，带粉紫虹彩薄膜与金线星芒纹样，最为华丽'
};
const BACK_TAIL = '游戏卡牌卡背的满版底纹，无缝平铺感，' +
  '不要人物，不要文字，不要字母，不要水印，不要边框，不要中间图案，' +
  '深色卡纸质感，竖构图，3:4 画幅';

function buildManifest() {
  const list = [];
  FAMS.forEach(function (fam) {
    RARS.forEach(function (rar) {
      list.push({
        key: fam.toLowerCase() + '-' + rar,
        kind: 'face',
        fam: fam,
        rarity: rar,
        w: W, h: H,
        prompt: FAM_THEME[fam] + '。' + RAR_TONE[rar] + '。' + TAIL
      });
    });
  });
  RARS.forEach(function (rar) {
    list.push({
      key: 'back-' + rar,
      kind: 'back',
      fam: '',
      rarity: rar,
      w: W, h: H,
      prompt: BACK_THEME[rar] + '。' + BACK_TAIL
    });
  });
  return list;
}

// ---------- 目录 ----------
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

let LIST = buildManifest();
if (ONLY) {
  const want = ONLY.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  LIST = LIST.filter(function (it) { return want.indexOf(it.key) >= 0; });
  console.log('--only 过滤后剩', LIST.length, '条');
}

// ---------- 落盘工具 ----------
const EXTS = ['png', 'jpg', 'webp'];
function findExisting(key) {
  for (const ext of EXTS) {
    const f = path.join(OUT, key + '.' + ext);
    if (fs.existsSync(f)) {
      let size = 0;
      try { size = fs.statSync(f).size; } catch (e) {}
      return { ext: ext, file: f, size: size };
    }
  }
  return null;
}
function isDone(key) {
  const hit = findExisting(key);
  return !!(hit && hit.size > MIN_BYTES);
}
function extOf(buf, contentType) {
  // 魔数优先，Content-Type 兜底
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  const ct = String(contentType || '').toLowerCase();
  if (ct.indexOf('png') >= 0) return 'png';
  if (ct.indexOf('jpeg') >= 0 || ct.indexOf('jpg') >= 0) return 'jpg';
  if (ct.indexOf('webp') >= 0) return 'webp';
  return 'png';
}
function findRaw(key, v) {
  for (const ext of EXTS) {
    const f = path.join(RAW, key + '__v' + v + '.' + ext);
    if (fs.existsSync(f)) {
      let size = 0;
      try { size = fs.statSync(f).size; } catch (e) {}
      if (size > MIN_BYTES) return { ext: ext, file: f, size: size };
    }
  }
  return null;
}

// ---------- webp 压缩 + 中央留白度评分（借本机 Chromium 的 canvas）----------
function loadPlaywright() {
  const tries = ['C:/Users/xuyua/tools/pw-mcp/', ROOT + '/', process.cwd() + '/'];
  for (const base of tries) {
    try { return createRequire(base)('playwright'); } catch (e) { /* 下一个 */ }
  }
  return null;
}
function findChrome(pw) {
  if (process.env.PW_CHROME && fs.existsSync(process.env.PW_CHROME)) return process.env.PW_CHROME;
  const cache = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\xuyua\\AppData\\Local', 'ms-playwright');
  const cands = [];
  try {
    for (const d of fs.readdirSync(cache)) {
      if (/^chromium_headless_shell-/.test(d)) cands.push(path.join(cache, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'));
      else if (/^chromium-/.test(d)) cands.push(path.join(cache, d, 'chrome-win64', 'chrome.exe'));
    }
  } catch (e) { /* 没有缓存目录 */ }
  for (const c of cands) if (fs.existsSync(c)) return c;
  return undefined;
}
let conv = null;   // { browser, page }
async function openConverter() {
  if (conv) return conv;
  const pw = loadPlaywright();
  if (!pw) { console.error('找不到 playwright，无法转 webp'); return null; }
  try {
    const browser = await pw.chromium.launch({ headless: true, executablePath: findChrome(pw) });
    const page = await browser.newPage();
    conv = { browser: browser, page: page };
    return conv;
  } catch (e) {
    console.error('Chromium 起不来：', e.message);
    return null;
  }
}
async function closeConverter() {
  if (!conv) return;
  try { await conv.browser.close(); } catch (e) {}
  conv = null;
}
/** 把 buf 画进 (w×h) 的 canvas，按 ≤MAX_BYTES 循环降 quality 导出 webp */
async function toWebp(buf, srcExt, w, h) {
  const c = await openConverter();
  if (!c) return null;
  const mime = srcExt === 'jpg' ? 'image/jpeg' : (srcExt === 'webp' ? 'image/webp' : 'image/png');
  const dataUrl = 'data:' + mime + ';base64,' + buf.toString('base64');
  let best = null;
  for (const q of QUALITIES) {
    const out = await c.page.evaluate(async (a) => {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = a.src; });
      const cv = document.createElement('canvas');
      cv.width = a.w; cv.height = a.h;
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.drawImage(img, 0, 0, a.w, a.h);
      return cv.toDataURL('image/webp', a.q);
    }, { src: dataUrl, w: w, h: h, q: q });
    const b64 = out.slice(out.indexOf(',') + 1);
    const outBuf = Buffer.from(b64, 'base64');
    best = { buf: outBuf, q: q };
    if (outBuf.length <= MAX_BYTES) break;
  }
  return best;
}
/** 中央留白度：中央区域边缘能量 / 外圈边缘能量，越小说明中央越空 */
async function blankScore(buf, srcExt, w, h) {
  const c = await openConverter();
  if (!c) return null;
  const mime = srcExt === 'jpg' ? 'image/jpeg' : (srcExt === 'webp' ? 'image/webp' : 'image/png');
  const dataUrl = 'data:' + mime + ';base64,' + buf.toString('base64');
  return await c.page.evaluate(async (a) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = a.src; });
    const sw = 270, sh = 360;                 // 缩小到 270×360 再算，快
    const cv = document.createElement('canvas');
    cv.width = sw; cv.height = sh;
    const g = cv.getContext('2d');
    g.drawImage(img, 0, 0, sw, sh);
    const d = g.getImageData(0, 0, sw, sh).data;
    function lum(i) { return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
    function edge(x0, y0, x1, y1) {
      let s = 0, n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1 - 1; x++) {
          const i = (y * sw + x) * 4;
          s += Math.abs(lum(i) - lum(i + 4));
          n++;
        }
      }
      return n ? s / n : 0;
    }
    const cx0 = Math.round(sw * 0.27), cx1 = Math.round(sw * 0.73);
    const cy0 = Math.round(sh * 0.25), cy1 = Math.round(sh * 0.75);
    const center = edge(cx0, cy0, cx1, cy1);
    const band = 18;                          // 外圈带宽（像素）
    let outer = 0, on = 0;
    outer += edge(0, 0, sw, band); on += 1;
    outer += edge(0, sh - band, sw, sh); on += 1;
    outer += edge(0, band, band, sh - band); on += 1;
    outer += edge(sw - band, band, sw, sh - band); on += 1;
    outer = outer / on;
    return { center: center, outer: outer, ratio: center / Math.max(outer, 0.5) };
  }, { src: dataUrl });
}

// ---------- 回填 px-bg.js ----------
function backfill() {
  const f = path.join(ROOT, 'web/js/px-bg.js');
  if (!fs.existsSync(f)) { console.log('px-bg.js 不存在，跳过回填'); return; }
  const src = fs.readFileSync(f, 'utf8');
  const all = buildManifest();
  function entriesOf(kind) {
    const out = [];
    all.filter(function (it) { return it.kind === kind; }).forEach(function (it) {
      const hit = findExisting(it.key);
      if (hit && hit.size > MIN_BYTES) out.push("    '" + it.key + "': '" + hit.ext + "'");
    });
    return out;
  }
  function splice(text, beginMark, endMark, name, entries) {
    const a = text.indexOf(beginMark), b = text.indexOf(endMark);
    if (a < 0 || b < 0 || b < a) { console.log('px-bg.js 里找不到 ' + beginMark + ' / ' + endMark + ' 标记，跳过'); return text; }
    const body = beginMark + ' —— 由 tools/gen-bg.mjs 回填，手改会被覆盖 */\n' +
      '  w.' + name + ' = {\n' + entries.join(',\n') + (entries.length ? '\n' : '') + '  };\n  ';
    return text.slice(0, a) + body + text.slice(b);
  }
  let next = src;
  next = splice(next, '/* PX_BG:BEGIN', '/* PX_BG:END */', 'PX_BG', entriesOf('face'));
  next = splice(next, '/* PX_BG_BACK:BEGIN', '/* PX_BG_BACK:END */', 'PX_BG_BACK', entriesOf('back'));
  fs.writeFileSync(f, next);
  console.log('已回填 web/js/px-bg.js：卡面/详情', entriesOf('face').length, '张，卡背底纹', entriesOf('back').length, '张');
}

// 退出前先把 stdout 冲干净：管道里 process.exit() 会把还没 flush 的 console.log 吃掉。
async function flushExit(code) {
  try { await new Promise(function (res) { process.stdout.write('', res); }); } catch (e) { /* 忽略 */ }
  process.exit(code);
}

// ---------- 生图通道 ----------
const stats = { retries: 0, fails: 0, errors: [] };
async function genOnce(prompt, model) {
  const t0 = Date.now();
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ model: model, prompt: prompt, size: SIZE, n: 1 })
  });
  const text = await res.text();
  if (res.status !== 200) {
    const e = new Error('HTTP ' + res.status + ' ' + text.slice(0, 200));
    e.status = res.status;
    throw e;
  }
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new Error('响应不是 JSON：' + text.slice(0, 200)); }
  const url = j && j.data && j.data[0] && j.data[0].url;
  if (!url) throw new Error('响应里没有 data[0].url：' + text.slice(0, 200));
  return { url: url, model: (j.model || model), ms: Date.now() - t0 };
}
async function genWithRetry(prompt, model, key, v) {
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await genOnce(prompt, model);
    } catch (e) {
      last = e;
      stats.retries++;
      const wait = e.status === 429 ? 15000 : 4000;
      console.log('  retry', key, 'v' + v, model, 'attempt ' + (attempt + 1), (e && e.message) || String(e));
      await new Promise(function (r) { setTimeout(r, wait); });
    }
  }
  stats.fails++;
  stats.errors.push({ key: key, v: v, model: model, err: (last && last.message) || String(last) });
  return null;
}
async function download(url) {
  // TOS 直链不稳定：空 UA 会 ECONNRESET，偶发 CONNECT_TIMEOUT，必须带 UA / Accept 并重试
  let last = null;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': '*/*' } });
      if (!res.ok) throw new Error('下载失败 HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length <= MIN_BYTES) throw new Error('下载内容过小 ' + buf.length + 'B');
      const ct = res.headers && res.headers.get ? res.headers.get('content-type') : '';
      return { buf: buf, ct: ct };
    } catch (e) {
      last = e;
      stats.retries++;
      await new Promise(function (r) { setTimeout(r, 1500 * (i + 1)); });
    }
  }
  throw last;
}

// ---------- 主流程 ----------
const total = LIST.length;
const todo = LIST.filter(function (it) { return !isDone(it.key); });
console.log('清单', total, '条，已完成', total - todo.length, '条，待生成', todo.length, '条 → 输出目录', OUT);
console.log('模型', MODELS.join(', '), '| 每 key 候选', VARIANTS, '张 | 并发', CONCURRENCY, '| 尺寸', W + 'x' + H);
if (DRY) {
  todo.forEach(function (it) { console.log('  TODO', it.key, '(' + it.kind + ')'); });
  console.log('dry-run 结束');
  await flushExit(0);
}

const report = {};
let picked = 0;

async function handle(item) {
  const cands = [];
  for (let v = 1; v <= VARIANTS; v++) {
    const hit = findRaw(item.key, v);
    if (hit) { cands.push({ v: v, file: hit.file, ext: hit.ext, model: 'cached', ms: 0 }); continue; }
    if (CONVERT_ONLY) continue;
    const model = MODELS[(v - 1) % MODELS.length];
    const g = await genWithRetry(item.prompt, model, item.key, v);
    if (!g) continue;
    try {
      const dl = await download(g.url);
      if (dl.buf.length <= MIN_BYTES) { console.log('  TOOSMALL', item.key, 'v' + v, dl.buf.length + 'B'); continue; }
      const ext = extOf(dl.buf, dl.ct);
      const rawFile = path.join(RAW, item.key + '__v' + v + '.' + ext);
      fs.writeFileSync(rawFile, dl.buf);
      cands.push({ v: v, file: rawFile, ext: ext, model: g.model, ms: g.ms, raw: dl.buf.length });
      console.log('  gen', item.key, 'v' + v, model, (g.ms / 1000).toFixed(1) + 's', dl.buf.length + 'B');
    } catch (e) {
      console.log('  DLERR', item.key, 'v' + v, (e && e.message) || String(e));
    }
  }
  if (!cands.length) { console.log('FAIL', item.key, '没有可用候选'); return; }

  // 转 webp + 评分，挑中央最空的那张
  let best = null;
  for (const c of cands) {
    const buf = fs.readFileSync(c.file);
    const sc = await blankScore(buf, c.ext, item.w, item.h);
    const wb = await toWebp(buf, c.ext, item.w, item.h);
    if (!wb) { console.log('FAIL', item.key, 'Chromium 不可用'); return; }
    c.score = sc ? sc.ratio : null;
    c.center = sc ? sc.center : null;
    c.outer = sc ? sc.outer : null;
    c.webp = wb.buf;
    c.q = wb.q;
    c.outBytes = wb.buf.length;
    if (!best || (c.score != null && (best.score == null || c.score < best.score))) best = c;
  }
  const target = path.join(OUT, item.key + '.webp');
  fs.writeFileSync(target, best.webp);
  picked++;
  // 每落一张就立刻回填登记表：中途被打断 / 手动 kill 时，已经生成的图也能被 game.js 的 bgImg() 查到
  if (BACKFILL) backfill();
  report[item.key] = {
    kind: item.kind, file: path.basename(target), bytes: best.outBytes, q: best.q,
    model: best.model, variant: best.v, ms: best.ms, rawBytes: best.raw || null,
    blankRatio: best.score == null ? null : Number(best.score.toFixed(4)),
    candidates: cands.map(function (c) {
      return { v: c.v, model: c.model, score: c.score == null ? null : Number(c.score.toFixed(4)), outBytes: c.outBytes, q: c.q };
    })
  };
  console.log('ok', item.key, 'v' + best.v, best.model, best.outBytes + 'B', 'q=' + best.q,
    'blank=' + (best.score == null ? '?' : best.score.toFixed(3)),
    best.score == null ? '' : ('(center ' + best.center.toFixed(2) + ' / outer ' + best.outer.toFixed(2) + ')'));
}

if (!todo.length) {
  if (BACKFILL) backfill();
  console.log('全部已存在，无需生成');
  await flushExit(0);
}

// 并发池
let idx = 0;
async function worker() {
  while (idx < todo.length) {
    const item = todo[idx++];
    try { await handle(item); } catch (e) {
      console.log('ERR', item.key, (e && e.message) || String(e));
    }
  }
}
const workers = [];
for (let i = 0; i < Math.min(CONCURRENCY, todo.length); i++) workers.push(worker());
await Promise.all(workers);

await closeConverter();
if (BACKFILL) backfill();
try {
  let prev = {};
  if (fs.existsSync(REPORT)) { try { prev = JSON.parse(fs.readFileSync(REPORT, 'utf8')); } catch (e) {} }
  fs.writeFileSync(REPORT, JSON.stringify(Object.assign({}, prev, report), null, 2) + '\n');
} catch (e) { console.log('报告写盘失败：', e.message); }
console.log('done picked=' + picked + ' retries=' + stats.retries + ' fails=' + stats.fails +
  (stats.errors.length ? ' errors=' + JSON.stringify(stats.errors).slice(0, 600) : ''));
await flushExit(0);
