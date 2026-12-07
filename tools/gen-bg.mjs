// tools/gen-bg.mjs — 用 dsh-connect-doubao 的 Seedream 生图能力批量生成
//   · 28 张卡面 / 详情页卡图区背景（7 家族 × 4 稀有度）
//   · 4 张卡背底纹（back-R / back-SR / back-SSR / back-UR）
//
// 用法：
//   node tools/gen-bg.mjs                      # 全量 32 张（已存在且 >2000B 的自动跳过）
//   node tools/gen-bg.mjs --only gemini-SSR,back-UR
//   node tools/gen-bg.mjs --dry                # 只打印计划，不请求
//   node tools/gen-bg.mjs --convert-only       # 只把已有原图重压成 webp（不请求生图）
//   node tools/gen-bg.mjs --out web/assets/bg --manifest tools/bg-manifest.json
//   node tools/gen-bg.mjs --no-backfill        # 不回填 web/js/px-bg.js
//
// key 规则与 web/js/game.js 的 bgImg(m) / detailBg(m) 完全一致：
//     卡面 / 详情：key = pxFamily(m).toLowerCase() + '-' + m.rarity
//     卡背底纹：   key = 'back-' + m.rarity
// 共 7 家族 × 4 稀有度 + 4 张卡背底纹 = 32 张。
// 落盘扩展名按真实字节判定（png / jpg / webp），因为 game.js 拼的是
// 'assets/bg/' + key + '.' + PX_BG[key]（PX_BG 存的就是扩展名）。
//
// 断点续跑：目标文件已存在且 >2000B 就跳过；清单文件缺失时自动按内置主题写出来。
// 风控：本地电路开着（db.W() > 0）或遇到 rateLimited 立刻停止、不重试，
//       避免白烧时间（豆包 710022004 是人机验证滑块，插件绕不过去）。
// 体积：生图原图先落在 web/assets/bg/raw/，再用本机 Chromium（Playwright）画到 canvas
//       统一转成 webp 并按 ≤60KB 目标循环降 quality；Chromium 不可用时保留原图并给出提示。
//
// 跑完自动把 web/js/px-bg.js 里 PX_BG:BEGIN/END 与 PX_BG_BACK:BEGIN/END 之间的登记表回填成实际存在的文件。
import * as db from 'file:///C:/Users/xuyua/.dsh/profiles/desktop/node_modules/dsh-connect-doubao/lib/doubao-quota-DLh2lZvL.js';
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
const RAW = path.join(OUT, 'raw');
const MANIFEST = path.resolve(ROOT, String(argOf('--manifest', 'tools/bg-manifest.json')));
const ONLY = argOf('--only', '') === true ? '' : String(argOf('--only', ''));
const DRY = argv.indexOf('--dry') >= 0;
const CONVERT_ONLY = argv.indexOf('--convert-only') >= 0;
const BACKFILL = argv.indexOf('--no-backfill') < 0;
const MIN_BYTES = 2000;
const MAX_BYTES = 60 * 1024;          // APK 体积敏感：单张压到 60KB 以内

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
        w: 720, h: 960,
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
      w: 540, h: 720,
      prompt: BACK_THEME[rar] + '。' + BACK_TAIL
    });
  });
  return list;
}

// ---------- 清单 ----------
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
let LIST;
if (fs.existsSync(MANIFEST)) {
  try { LIST = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch (e) {
    console.error('清单解析失败，改用内置清单：', e.message);
    LIST = null;
  }
}
if (!Array.isArray(LIST) || !LIST.length) {
  LIST = buildManifest();
  fs.writeFileSync(MANIFEST, JSON.stringify(LIST, null, 2) + '\n');
  console.log('已写出清单', path.relative(ROOT, MANIFEST), LIST.length + ' 条');
}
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

// ---------- webp 压缩（借本机 Chromium 的 canvas.toDataURL('image/webp')）----------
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
  if (!pw) { console.error('找不到 playwright，保留原图不压缩（体积会超 60KB，请手动压 webp）'); return null; }
  try {
    const browser = await pw.chromium.launch({ headless: true, executablePath: findChrome(pw) });
    const page = await browser.newPage();
    conv = { browser: browser, page: page };
    return conv;
  } catch (e) {
    console.error('Chromium 起不来，保留原图不压缩：', e.message);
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
  for (const q of [0.9, 0.82, 0.74, 0.66, 0.58, 0.5, 0.42, 0.34]) {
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

// 退出前先把 stdout 冲干净：管道里 process.exit() 会把还没 flush 的 console.log 吃掉，
// 外面看到的输出就是空的（实测 --dry 走管道时一行都不打印）。
async function flushExit(code) {
  try { await new Promise(function (res) { process.stdout.write('', res); }); } catch (e) { /* 忽略 */ }
  process.exit(code);
}

// ---------- 主流程 ----------
const total = LIST.length;
const todo = LIST.filter(function (it) { return !isDone(it.key); });
console.log('清单', total, '条，已完成', total - todo.length, '条，待生成', todo.length, '条 → 输出目录', OUT);
if (DRY) {
  todo.forEach(function (it) { console.log('  TODO', it.key, '(' + it.kind + ')'); });
  console.log('dry-run 结束');
  await flushExit(0);
}

// --convert-only：只把 raw/ 里的原图重压成 webp
if (CONVERT_ONLY) {
  let n = 0;
  for (const it of LIST) {
    const hit = EXTS.map(function (e) { return path.join(RAW, it.key + '.' + e); }).filter(function (f) { return fs.existsSync(f); })[0];
    if (!hit) continue;
    const buf = fs.readFileSync(hit);
    if (buf.length <= MIN_BYTES) continue;
    const ext = extOf(buf, '');
    const r = await toWebp(buf, ext, it.w, it.h);
    if (!r) break;
    const target = path.join(OUT, it.key + '.webp');
    fs.writeFileSync(target, r.buf);
    console.log('convert', it.key, buf.length + 'B →', r.buf.length + 'B', 'q=' + r.q, it.w + 'x' + it.h);
    n++;
  }
  await closeConverter();
  if (BACKFILL) backfill();
  console.log('convert-only 完成，共', n, '张');
  await flushExit(0);
}

if (!todo.length) {
  if (BACKFILL) backfill();
  console.log('全部已存在，无需生成');
  await flushExit(0);
}

// 风控电路还开着就别试了，直接退出（省时间）
try {
  const left = typeof db.W === 'function' ? db.W() : 0;
  if (left > 0) {
    console.error('本地风控电路还开着，剩余约 ' + Math.ceil(left / 60000) + ' 分钟 —— 现在重试只会白烧时间。');
    console.error('人机验证通过后可执行清除冷却的命令，或等冷却结束后再跑本脚本。');
    await flushExit(3);
  }
} catch (e) { /* 读不到就当没开 */ }

const cred = db._t();
if (!cred.ok) { console.error('credentials FAIL:', cred.reason); await flushExit(2); }

let ok = 0, fail = 0, skipped = total - todo.length, stopped = '';
for (const item of todo) {
  const ac = new AbortController();
  const timer = setTimeout(function () { ac.abort(); }, 240000);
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
    if (buf.length <= MIN_BYTES) {
      console.log('TOOSMALL', item.key, buf.length + 'B');
      fail++;
      continue;
    }
    const ext = extOf(buf, res.headers && res.headers.get ? res.headers.get('content-type') : '');
    // 原图先存 raw/，再压成 webp 落到 OUT
    const rawFile = path.join(RAW, item.key + '.' + ext);
    fs.writeFileSync(rawFile, buf);
    const conv2 = await toWebp(buf, ext, item.w, item.h);
    if (conv2) {
      const target = path.join(OUT, item.key + '.webp');
      fs.writeFileSync(target, conv2.buf);
      console.log('ok', item.key, buf.length + 'B →', conv2.buf.length + 'B', 'q=' + conv2.q,
        item.w + 'x' + item.h, 'webp', 'n=' + (r.images || []).length);
    } else {
      const target = path.join(OUT, item.key + '.' + ext);
      fs.writeFileSync(target, buf);
      console.log('ok', item.key, buf.length + 'B', (img.width || '?') + 'x' + (img.height || '?'), ext, '（未压缩）');
    }
    ok++;
  } catch (e) {
    const code = e && e.code != null ? e.code : '';
    const rl = !!(e && e.rateLimited);
    console.log('ERR', item.key, code, rl ? '[rateLimited]' : '', (e && e.message) || String(e));
    fail++;
    if (rl) {
      stopped = 'rateLimited';
      console.log('--- 触发风控，立刻停止，不重试 ---');
      try {
        const left = typeof db.W === 'function' ? db.W() : 0;
        if (left > 0) console.log('本地冷却剩余约 ' + Math.ceil(left / 60000) + ' 分钟');
      } catch (e2) {}
      break;
    }
    if (e && e.name === 'AbortError') { stopped = 'timeout'; console.log('--- 单张超时，停止 ---'); break; }
  } finally {
    clearTimeout(timer);
  }
}
await closeConverter();
if (BACKFILL) backfill();
console.log('done ok=' + ok + ' fail=' + fail + ' skipped=' + skipped + (stopped ? ' stopped=' + stopped : ''));
await flushExit(ok > 0 || !stopped ? 0 : 4);
