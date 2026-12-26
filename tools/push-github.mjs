/**
 * Push changed source files using git status and the GitHub API.
 * For a public APK, first generate latest.json with tools/sync-latest.py and fill in the release notes.
 * Requires Git, Python and Android build tools (ANDROID_BUILD_TOOLS or ANDROID_TOOLCHAIN).
 * --dry checks the prepared files locally. --verbose includes excluded paths.
 * --workflow / --no-workflow explicitly include or exclude workflow changes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { deltaAssets, releaseInfo, verifyRemoteAsset } from './delta-assets.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const OWNER = process.env.GH_OWNER || 'xuyuan985-star';
const REPO = process.env.GH_REPO || 'model-hub';
const BRANCH = process.env.GH_BRANCH || 'main';
const ARGV = process.argv.slice(2);
const DRY = ARGV.includes('--dry');
const VERBOSE = ARGV.includes('--verbose');
const FORCE_WORKFLOW = ARGV.includes('--workflow');
const NO_WORKFLOW = ARGV.includes('--no-workflow');
const TOKEN = (process.env.GITHUB_TOKEN || ARGV.find((a) => !a.startsWith('-')) || '').trim();

if (!TOKEN && !DRY) {
  console.error('❌ 请提供 GITHUB_TOKEN（环境变量或第一个非开关命令行参数）');
  process.exit(1);
}

const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'Lingda-Publisher',
  'X-GitHub-Api-Version': '2022-11-28',
};

async function ghJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { ...HEADERS, ...(opts.headers || {}) },
  });
  const txt = await res.text();
  let data = null;
  try { data = txt ? JSON.parse(txt) : null; } catch { data = { raw: txt }; }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${url}: ${(data && data.message) || txt}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Read the package, signer and digest independently using the same Android tools as sync-latest.py.
function inspectApk(apk) {
  if (!fs.lstatSync(apk).isFile()) throw Error('正式包应为普通文件 dist/modelhub.apk');
  const tc = process.env.ANDROID_TOOLCHAIN || path.join(ROOT, 'toolchain');
  const tools = path.resolve(process.env.ANDROID_BUILD_TOOLS || path.join(tc, 'build-tools'));
  const script = [
    'import json, sys, runpy, contextlib',
    'from pathlib import Path',
    'from apk_delta import identify',
    'with contextlib.redirect_stdout(sys.stderr): runpy.run_path("app-assets.py")["check_public"](Path(sys.argv[1]))',
    'print(json.dumps(identify(Path(sys.argv[1]), sys.argv[2])))',
  ].join('\n');
  const env = {...process.env};
  delete env.GITHUB_TOKEN;
  if (env.JDK_BIN) env.PATH = env.JDK_BIN + path.delimiter + (process.env.PATH || '');
  return JSON.parse(execFileSync(env.PYTHON || 'python', ['-B', '-c', script, apk, tools],
    {cwd: __dirname, encoding: 'utf8', env}));
}

async function main() {
  const versionBytes = fs.readFileSync(path.join(ROOT, 'VERSION'));
  const ver = versionBytes.toString('utf8').trim();
  const apkPath = path.join(ROOT, 'dist', 'modelhub.apk');
  const hasApk = fs.existsSync(apkPath);
  const latestPath = path.join(ROOT, 'latest.json');
  if (fs.existsSync(latestPath) && !fs.lstatSync(latestPath).isFile()) throw Error('latest.json 必须是普通文件');
  const latestBytes = fs.existsSync(latestPath) && fs.readFileSync(latestPath);
  const prepared = latestBytes ? JSON.parse(latestBytes.toString('utf8')) : {};
  const releaseFiles = new Map();
  let info, assets;
  if (hasApk) {
    if (!latestBytes) throw Error('请先生成正式版 latest.json');
    const actual = inspectApk(apkPath);
    info = releaseInfo(prepared, ver, actual);
    if (BRANCH !== 'main' || prepared.apkUrl !== `https://github.com/${OWNER}/${REPO}/releases/download/${info.tag}/modelhub.apk`) {
      throw Error('正式发布目标必须与应用内更新源一致');
    }
    const patches = await deltaAssets(path.join(ROOT, 'dist', 'delta'), prepared, ver, actual.size, actual.sha256);
    assets = [...patches, {name: 'modelhub.apk', file: apkPath, size: actual.size, sha256: actual.sha256}];
    releaseFiles.set('VERSION', versionBytes);
    releaseFiles.set('latest.json', latestBytes);
    console.log(`已核验 ${info.title} 完整包及 ${patches.length} 份增量包`);
  } else if (prepared.version === ver && prepared.patches?.length) {
    throw Error('增量发布缺少 dist/modelhub.apk');
  }

  // ───────────────────────── 清单：按 git status 自动收集 ─────────────────────────
  // 旧版是硬编码 41 条路径（tools/push-github.mjs 历史版本），会漏掉整轮改动；改为读取工作区真实状态。
  const EXCLUDE_RULES = [
    // [原因分类, 判定函数]  —— 顺序判断，先排除再收集；命中即停并计入该分类
    ['构建产物目录 build/', (p) => p.startsWith('build/')],
    ['构建产物目录 dist/', (p) => p.startsWith('dist/')],
    ['构建产物目录 build-dbg/', (p) => p.startsWith('build-dbg/')],
    ['构建产物目录 out/', (p) => p.startsWith('out/')],
    ['本地截图 shots/', (p) => p.startsWith('shots/')],
    ['本地截图 docs/shots/', (p) => p.startsWith('docs/shots/')],
    ['研究目录 research/', (p) => p.startsWith('research/')],
    ['工具链 toolchain/', (p) => p.startsWith('toolchain/')],
    ['安装包 *.apk', (p) => p.toLowerCase().endsWith('.apk')],
    ['增量文件和内测清单', (p) => /(?:\.ldp|trial-update\.json|benchmark\.json)$/i.test(p)],
    ['签名校验 *.idsig', (p) => p.toLowerCase().endsWith('.idsig')],
    ['签名密钥 tools/debug.keystore', (p) => p === 'tools/debug.keystore'],
    ['本地临时脚本 tools/_*', (p) => {
      const m = /^tools\/([^/]+)/.exec(p);
      return !!m && m[1].startsWith('_');
    }],
    ['Python 缓存 __pycache__', (p) => p.split('/').includes('__pycache__')],
    ['端侧模型 android/assets/models/*（仅保留 README.md）', (p) => p.startsWith('android/assets/models/') && p !== 'android/assets/models/README.md'],
  ];
  // .github/workflows/* 不走「排除」规则：它们是条件并入项，由 includeWorkflow 决定（保持旧语义）
  const BIG_FILE_LIMIT = 50 * 1024 * 1024; // 单文件 > 50 MB 告警并跳过，不静默丢

  function classifyExclusion(rel) {
    for (const [reason, test] of EXCLUDE_RULES) {
      if (test(rel)) return reason;
    }
    return null;
  }

  function collectFromGit() {
    const stdout = execFileSync('git', ['status', '--porcelain', '-uall', '-z'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    });
    // -z：NUL 分隔 + 路径不做 C 风格转义（中文/空格/反斜杠都安全）。
    // 改名/复制条目占两个字段：`XY 新路径\0旧路径\0`；删除条目磁盘上已无文件，一律不进清单。
    const chunks = stdout.split('\0');
    const entries = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      if (chunk.length < 4 || chunk[2] !== ' ') continue;
      const xy = chunk.slice(0, 2);
      const rel = chunk.slice(3).replace(/\\/g, '/');
      if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') i++; // 吃掉旧路径字段
      if (!rel || rel.endsWith('/')) continue; // 目录条目（未带 -uall 时的形态）由文件级条目覆盖
      if (xy[0] === 'D' || xy[1] === 'D') continue; // 删除：本脚本只新增/覆盖 blob，不做删除
      entries.push({ xy, rel });
    }
    entries.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
    return entries;
  }

  const gitEntries = collectFromGit();
  if (!hasApk && gitEntries.some(entry => entry.rel === 'latest.json')) {
    throw Error('更新清单已更改，请先准备与它一致的 dist/modelhub.apk');
  }
  // Include the exact checked bytes even if the source checkout already committed these files.
  for (const rel of releaseFiles.keys()) gitEntries.push({rel});
  const baseFiles = [];     // 一定推送的路径
  const workflowFiles = []; // .github/workflows/*：仅 includeWorkflow 时并入
  const workflowBytes = new Map();
  const excludedByReason = new Map(); // reason -> string[]
  const oversized = []; // { rel, size }
  const missing = []; // git 报了但磁盘上不存在（改名/删除残留）
  let totalBytes = 0;
  const seen = new Set();

  for (const { rel } of gitEntries) {
    if (seen.has(rel)) continue;
    seen.add(rel);

    const isWorkflow = rel.startsWith('.github/workflows/');
    // 顺序判断：先排除再收集（workflow 例外，单独走条件并入）
    const reason = isWorkflow ? null : classifyExclusion(rel);
    if (reason) {
      if (!excludedByReason.has(reason)) excludedByReason.set(reason, []);
      excludedByReason.get(reason).push(rel);
      continue;
    }

    const full = path.join(ROOT, rel);
    let st = null;
    try { st = fs.statSync(full); } catch { st = null; }
    if (!st || !st.isFile()) {
      missing.push(rel);
      continue;
    }
    if (st.size > BIG_FILE_LIMIT) {
      oversized.push({ rel, size: st.size });
      continue;
    }
    if (isWorkflow) {
      workflowFiles.push(rel);
      workflowBytes.set(rel, st.size);
      continue;
    }
    baseFiles.push(rel);
    totalBytes += st.size;
  }

  // 若 token 具备 workflow 权限也一并推送 Actions，否则自动降级跳过 workflow 文件
  const optionalWorkflow = '.github/workflows/build-apk.yml';
  const optionalWorkflowExists = fs.existsSync(path.join(ROOT, optionalWorkflow));

  let includeWorkflow = false;
  let workflowDecision = '';
  if (FORCE_WORKFLOW) {
    includeWorkflow = true;
    workflowDecision = '--workflow 强制并入';
  } else if (NO_WORKFLOW) {
    includeWorkflow = false;
    workflowDecision = '--no-workflow 强制排除';
  } else if (DRY) {
    includeWorkflow = false;
    workflowDecision = '--dry 默认按「令牌无 workflow scope」预览；加 --workflow 可预览并入后的清单';
  } else {
    const repoProbe = await fetch(API, { headers: HEADERS });
    const scopesStr = (repoProbe.headers.get('x-oauth-scopes') || '').toLowerCase();
    includeWorkflow = scopesStr.includes('workflow');
    workflowDecision = includeWorkflow ? '令牌含 workflow scope' : '令牌仅含 repo 权限，已自动跳过 .github/workflows 文件';
  }

  const filesToPush = includeWorkflow ? [...baseFiles, ...workflowFiles] : baseFiles;
  if (includeWorkflow) for (const rel of workflowFiles) totalBytes += workflowBytes.get(rel) || 0;
  if (!includeWorkflow && workflowFiles.length) {
    excludedByReason.set('GitHub Actions 工作流 .github/workflows/（本次未并入）', workflowFiles);
  }

  // 旧语义保持：includeWorkflow 时在清单尾部追加 optionalWorkflow（不存在则上传阶段 existsSync 跳过）
  const resolveList = (inc) => (inc ? [...new Set([...filesToPush, optionalWorkflow])] : filesToPush);

  function printManifest(inc) {
    const list = resolveList(inc);
    const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
    console.log(`📋 git status --porcelain -uall 收集到 ${gitEntries.length} 条（已跟踪改动/新增 + 未入库文件）`);
    console.log(`📦 本次推送文件数 = ${list.length}，总字节 = ${totalBytes}（${mb(totalBytes)}）`);
    console.log(`🔧 workflow：${workflowDecision}`);
    if (inc) {
      console.log(`   （清单尾部追加 ${optionalWorkflow}，该文件当前${optionalWorkflowExists ? '存在' : '不存在，blob 阶段自动跳过'}）`);
    }
    if (DRY || VERBOSE) {
      console.log('📁 推送清单：');
      for (const rel of list) console.log('   ' + rel);
    } else {
      console.log('📁 推送清单：逐条在 blob 上传阶段打印（加 --verbose 可在此处预览完整清单）');
    }

    if (oversized.length) {
      console.log(`⚠️ 大文件告警（单文件 > ${BIG_FILE_LIMIT} 字节 = ${mb(BIG_FILE_LIMIT)}，已跳过，未静默丢弃）：${oversized.length} 个`);
      for (const o of oversized) console.log(`   ⚠️ ${o.rel}  ${o.size} B（${mb(o.size)}）`);
    } else {
      console.log(`✅ 大文件检查：全部候选文件均 ≤ ${mb(BIG_FILE_LIMIT)}，无跳过`);
    }
    if (missing.length) {
      console.log(`⚠️ git 报告但磁盘上不存在（已跳过）：${missing.length} 个`);
      for (const rel of missing) console.log('   ⚠️ ' + rel);
    }

    const totalExcluded = [...excludedByReason.values()].reduce((n, a) => n + a.length, 0);
    console.log(`🚫 被排除路径合计 ${totalExcluded} 条，分类计数：`);
    for (const [reason, arr] of excludedByReason) {
      console.log(`   - ${reason}：${arr.length}`);
      if (VERBOSE) for (const rel of arr) console.log(`       · ${rel}`);
    }
    return list;
  }

  printManifest(includeWorkflow);

  if (DRY) {
    console.log('🧪 --dry：仅打印清单，未上传任何 blob、未创建 commit、未访问远端。');
    return;
  }

  console.log(`📡 正在读取 ${OWNER}/${REPO}@${BRANCH} 最新提交...`);
  const refData = await ghJson(`${API}/git/ref/heads/${BRANCH}`);
  const parentSha = refData.object.sha;
  const commitData = await ghJson(`${API}/git/commits/${parentSha}`);
  const baseTreeSha = commitData.tree.sha;

  async function buildAndPushCommit(includeWorkflow) {
    const list = resolveList(includeWorkflow);
    const treeItems = [];
    for (const rel of list) {
      const full = path.join(ROOT, rel);
      if (!releaseFiles.has(rel) && !fs.existsSync(full)) continue;
      const buf = releaseFiles.get(rel) || fs.readFileSync(full);
      const blob = await ghJson(`${API}/git/blobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' }),
      });
      treeItems.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha });
      console.log(`  ↑ Uploaded blob: ${rel}`);
    }

    const newTree = await ghJson(`${API}/git/trees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems }),
    });

    const newCommit = await ghJson(`${API}/git/commits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: info ? `发布 ${info.title}` : `更新灵搭 ${ver} 源码`,
        tree: newTree.sha,
        parents: [parentSha],
      }),
    });

    return newCommit.sha;
  }

  // Keep the old update manifest live until the new assets have been verified.
  const pushedSha = await buildAndPushCommit(includeWorkflow);
  if (hasApk) {
    const {tag, title, body} = info;
    let rel;
    try {
      rel = await ghJson(`${API}/releases/tags/${tag}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      // A previous interrupted run can leave a draft invisible to the by-tag endpoint.
      const drafts = (await ghJson(`${API}/releases?per_page=100`)).filter(r => r.draft && r.tag_name === tag);
      if (drafts.length > 1) throw Error('发现多个同标签草稿，请先核对发布资产');
      rel = drafts[0] || await ghJson(`${API}/releases`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({tag_name: tag, target_commitish: pushedSha, name: title, body, draft: true, prerelease: false}),
      });
    }
    // A published URL is immutable. Do not delete or replace another build sharing the tag.
    for (const asset of assets) {
      const existing = rel.assets.find(a => a.name === asset.name);
      if (existing) verifyRemoteAsset(existing, asset);
    }
    for (const asset of assets) {
      if (rel.assets.some(a => a.name === asset.name)) continue;
      const address = rel.upload_url.replace(/\{.*$/, '') + '?name=' + encodeURIComponent(asset.name);
      if (new URL(address).origin !== 'https://uploads.github.com') throw Error('发布资产上传地址异常');
      const uploaded = await fetch(address, {
        method: 'POST', duplex: 'half', redirect: 'error',
        headers: {
          ...HEADERS,
          'Content-Type': asset.name === 'modelhub.apk' ? 'application/vnd.android.package-archive' : 'application/octet-stream',
          'Content-Length': String(asset.size),
        },
        body: fs.createReadStream(asset.file),
      });
      if (!uploaded.ok) throw Error(`上传失败 ${asset.name} HTTP ${uploaded.status}`);
      verifyRemoteAsset(await uploaded.json(), asset);
    }
    await ghJson(`${API}/releases/${rel.id}`, {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name: title, body, draft: false, prerelease: false,
        ...(rel.draft ? {target_commitish: pushedSha} : {})}),
    });
    console.log(`已发布 ${title} ${prepared.apkUrl}`);
  }
  await ghJson(`${API}/git/refs/heads/${BRANCH}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: pushedSha, force: false }),
  });
  console.log(`代码已推送至 https://github.com/${OWNER}/${REPO}/commit/${pushedSha}`);
}

main().catch((err) => {
  console.error('❌ 推送失败:', err.message);
  process.exit(1);
});
