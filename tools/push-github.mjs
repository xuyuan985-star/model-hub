/**
 * push-github.mjs — 无需本机安装 git.exe，直接通过 GitHub 官方 REST API：
 * 1) 将本地新增/修改的《星樱商业街》代码原子提交推送到 xuyuan985-star/model-hub
 * 2) 自动创建/更新 GitHub Release (v1.1.6) 并上传本地编译好的 dist/modelhub.apk
 * 3) 自动更新 latest.json（含真实 APK 大小与 SHA-256），让手机端应用内「检查更新」可直接升级！
 *
 * 用法：
 *   $env:GITHUB_TOKEN="ghp_你的Token"; node tools/push-github.mjs
 *   node tools/push-github.mjs --dry            # 只打印清单与汇总，不上传、不改写 latest.json、不访问远端
 *   node tools/push-github.mjs --dry --verbose  # 同上，并打印每一条被排除的路径
 *   开关：--workflow / --no-workflow 强制决定是否并入 .github/workflows 文件（默认按令牌 scope 自动判定）
 *
 * 清单来源：`git status --porcelain -uall -z`（需要本机 git；旧版硬编码 41 条路径会漏掉整轮改动）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { checksum, deltaAssets, publicTag } from './delta-assets.mjs';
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
  'User-Agent': 'ModelHub-Tycoon-Publisher',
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

const RELEASE_NOTES = `### 模型行情 v1.1.6 · 星樱商业街全屏 2.5D 小镇 × 新版抽卡整合版

> 本次更新已将临时 \`v1.1.7\` 内容完整回退并整合至 \`v1.1.6\`（已兼容旧版 1.1.6 / 1.1.7 免卸载直接覆盖安装）。

#### 1. 合并 dev 分支新版抽卡演出与概率重平衡
- **合并新版抽卡体验**：完整合入 3D 卡包撕裂、WebAudio 五声音阶合成音效、SSR 破晓 / UR 专属横幅特写、叠卡飞滑、星尘商店与保底继承。
- **抽卡概率随等级平滑成长**：取消极端低概率，改为随抽卡等级平滑提升（Lv.1 → 满级：\`UR 0.25% → 1.80%\`、\`SSR 1.60% → 8.00%\`、\`SR 10.5% → 27.0%\`），配套 **10 抽必出 SR / 45 抽必出 SSR / 80 抽必出 UR** 跨包保底。

#### 2. 《星樱商业街》全屏 2.5D 互动小镇重构（4 大街区 × 28 间商铺）
- **告别网页列表，升级全屏 2.5D 互动小镇**：支持手机竖屏手指自由拖拽逛街（带防误触）与右侧一键 **「🗺️ 全景 / 🔍 近景」** 缩放切换，点击地图建筑即可直接开业、升级、揽客与派遣看板娘。
- **四大街区独立空间格局与专属风格**：
  - **🌸 樱花通学街**：双层樱花台阶商业街 + 圆润白瓷樱花 HUD + 飘樱花瓣；
  - **⚡ 秋叶霓虹街**：斜向赛博十字路口与高架电车 + 暗黑赛博切角玻璃 HUD + 霓虹像素光点；
  - **🎀 原宿潮玩大道**（新增街区）：S 形曲径摩天轮游园会花园 + 波普虚线贴纸 HUD + 彩带纸屑；
  - **👑 星穹中央CBD**：云端大理石星阵露台与浑天仪喷泉 + 黑金奢华 HUD + 四芒星金尘。
- **手绘建筑立绘与环境光融合**：8 套独立手绘透明底二次元商铺立绘（和风町家茶寮、24H 便利店、移动餐车、洋果子屋、赤提灯拉面馆、赛博电玩城、法式高定馆、双尖塔地标），配合离屏环境光统一着色（Ambient Color Grading）与地面反光晕染，自然融入各街区天色。
- **商铺扩充至 28 间**：全面补齐四大街区各 7 家特色二次元商铺，兼容旧存档。

#### 3. 数值重平衡、抽卡全联动与互动玩法升级
- **彻底解决数值膨胀**：采用加法收益池 + 单店店员软上限（\`+240%\`）+ 28 店长周期平滑回本曲线，无临时 Buff 基准秒产锚定所有事件与离线结算，杜绝“左脚踩右脚登天”。
- **商业街 × 抽卡 100% 打通**：在「✨ 事务所」内置 **模型抽卡总控台**，无需退出游戏即可实时查看等级/出率/保底、**一键全领**抽卡成就/每日首登/等级礼与 5 分钟冷却包、星尘直兑与十连开包，重复卡自动折算店员潜能星级。
- **全新互动体验 & 后台满速挂机**：新增街景顾客心愿气泡连击招待、店前揽客、招牌菜 **「🍳 火候手调仪」** 甜区定格小游戏、远征二选一奇遇，并支持切后台 / 锁屏 / 关 App **100% 满速离线结算**。

#### 4. 应用 Bug 修复与动效优化
- **修复「商铺总览」卡片堆叠重叠 Bug**：修复多张商铺卡片在抽屉内被压缩重叠导致无法点击的问题。
- **快讯页清爽化**：移除「讯 / 快讯」外层列表右侧多余的三个点（\`⋯\`）菜单按钮。
- **修复「话 / 对话」多项 Bug**：修复与「用量」页密钥 ID 不同步、未验证锁死发言、自定义中转地址缺少 \`/v1\` 自动补全、部分接口因 \`stream_options\` 报 400、\`<think>\` 深度思考标签解析，以及 Android WebView 下原生 \`prompt / confirm\` 弹窗失效问题（已全部替换为应用内抽屉面板）。
- **全局动效升级**：优化页面过渡、底栏弹性切换、抽卡长按蓄力光环与飞币抛物线粒子特效。`;

async function main() {
  const ver = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  const apkPath = path.join(ROOT, 'dist', 'modelhub.apk');
  const hasApk = fs.existsSync(apkPath);
  const latestPath = path.join(ROOT, 'latest.json');
  const prepared = fs.existsSync(latestPath) ? JSON.parse(fs.readFileSync(latestPath, 'utf8')) : {};
  const tag = publicTag(ver, prepared.versionCode);
  const ready = hasApk && prepared.version === ver && prepared.tag === tag &&
    prepared.packageName === 'app.modelhub' && Number.isSafeInteger(prepared.versionCode) &&
    !prepared.benchmarkOnly && prepared.size === fs.statSync(apkPath).size &&
    prepared.sha256 === await checksum(apkPath);
  if (hasApk && ver === '1.1.8' && (!ready || prepared.versionCode !== 10112)) {
    throw Error('请先生成 1.1.8（10112）公测清单，保留原 v1.1.8 发布文件');
  }
  if (hasApk && ver === '1.1.9' && (!ready || prepared.versionCode !== 10114)) {
    throw Error('请先生成 1.1.9（10114）公测清单，保留原 v1.1.9 发布文件');
  }
  let patches = [];
  if (prepared.version === ver && prepared.patches?.length) {
    if (!hasApk) throw Error('增量发布缺少 dist/modelhub.apk');
    patches = await deltaAssets(path.join(ROOT, 'dist', 'delta'), prepared, ver,
      fs.statSync(apkPath).size, await checksum(apkPath));
    console.log(`公测增量资产已核验，共 ${patches.length} 份`);
  }
  const releaseNotes = ready || patches.length ? prepared.notes : RELEASE_NOTES;
  const title = tag === '1.1.8' ? '灵搭 1.1.8（10112）· 更新检测修复与隐藏来客'
    : tag === '1.1.9' ? '灵搭 1.1.9（10114）公测版' : `模型行情 ${tag} · 星樱商业街整合版`;

  if (hasApk && DRY) {
    console.log('ℹ️ --dry：跳过 latest.json 改写，保持工作区原样（清单按当前工作区状态统计）');
  } else if (hasApk && !patches.length && !ready) {
    const sha256 = await checksum(apkPath);
    const latestDoc = {
      version: ver,
      tag,
      apkName: 'modelhub.apk',
      apkUrl: `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/modelhub.apk`,
      size: fs.statSync(apkPath).size,
      sha256,
      publishedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      notes: RELEASE_NOTES,
    };
    fs.writeFileSync(path.join(ROOT, 'latest.json'), JSON.stringify(latestDoc, null, 2) + '\n', 'utf8');
    console.log(`✅ 已更新 latest.json (${tag}, ${(latestDoc.size / 1048576).toFixed(2)} MiB, sha256=${sha256.slice(0, 12)}...)`);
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
  const resolveList = (inc) => (inc ? [...filesToPush, optionalWorkflow] : filesToPush);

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
      if (!fs.existsSync(full)) continue;
      const buf = fs.readFileSync(full);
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
        message: `chore: 合并 dev 抽卡优化、修复体验与数值平衡并回退整合至 ${tag}`,
        tree: newTree.sha,
        parents: [parentSha],
      }),
    });

    await ghJson(`${API}/git/refs/heads/${BRANCH}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha: newCommit.sha, force: false }),
    });
    return newCommit.sha;
  }

  const pushedSha = await buildAndPushCommit(includeWorkflow);
  if (!includeWorkflow) {
    console.log('ℹ️ 当前令牌仅含 repo 权限，已自动跳过 .github/workflows 文件，直接推送全部应用代码与 Release。');
  }
  console.log(`🎉 代码已推送至 https://github.com/${OWNER}/${REPO}/commit/${pushedSha}`);

  // 清理多余的临时 v1.1.7 Release 与 Tag（回退合并至 v1.1.6）
  if (tag === 'v1.1.6') {
    try {
      const oldRel = await ghJson(`${API}/releases/tags/v1.1.7`);
      if (oldRel && oldRel.id) {
        await fetch(`${API}/releases/${oldRel.id}`, { method: 'DELETE', headers: HEADERS });
        console.log('🧹 已移除临时 Release v1.1.7');
      }
    } catch (e) {
      if (e.status !== 404) console.warn('清理 v1.1.7 Release 提示:', e.message);
    }
    try {
      await fetch(`${API}/git/refs/tags/v1.1.7`, { method: 'DELETE', headers: HEADERS });
      console.log('🧹 已移除临时 Tag v1.1.7');
    } catch (e) {}
    try {
      await fetch(`${API}/git/refs/tags/${tag}`, {
        method: 'PATCH',
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha: pushedSha, force: true }),
      });
      console.log(`🔖 已将 Tag ${tag} 同步至最新合并提交 ${pushedSha.slice(0, 8)}`);
    } catch (e) {}
  }

  // 上传编译好的 modelhub.apk 到 GitHub Release
  if (hasApk) {
    console.log(`📦 正在更新 GitHub Release ${tag} 并上传 modelhub.apk...`);
    let rel;
    try {
      rel = await ghJson(`${API}/releases/tags/${tag}`);
      rel = await ghJson(`${API}/releases/${rel.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: title,
          body: releaseNotes,
          draft: false,
          prerelease: false,
        }),
      });
    } catch (e) {
      if (e.status === 404) {
        rel = await ghJson(`${API}/releases`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tag_name: tag,
            target_commitish: BRANCH,
            name: title,
            body: releaseNotes,
            draft: false,
            prerelease: false,
          }),
        });
      } else {
        throw e;
      }
    }

    // Only verified public deltas listed in latest.json. Never scan for private assets.
    for (const patch of patches) {
      const old = (rel.assets || []).find(a => a.name === patch.name);
      if (old) {
        if (old.size === patch.size && old.digest === 'sha256:' + patch.sha256) continue;
        throw Error('已有同名补丁，无法确认摘要一致 ' + patch.name);
      }
      const address = rel.upload_url.replace(/\{.*$/, '') + '?name=' + encodeURIComponent(patch.name);
      const uploaded = await fetch(address, {
        method: 'POST', duplex: 'half',
        headers: { ...HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': String(patch.size) },
        body: fs.createReadStream(patch.file),
      });
      if (!uploaded.ok) throw Error(`增量包上传失败 ${patch.name} HTTP ${uploaded.status}`);
      const result = await uploaded.json();
      if (result.size !== patch.size || (result.digest && result.digest !== 'sha256:' + patch.sha256))
        throw Error('服务器的增量包校验失败 ' + patch.name);
    }
    // 若同名 asset 已存在先删除
    for (const ast of rel.assets || []) {
      if (ast.name === 'modelhub.apk') {
        await fetch(`${API}/releases/assets/${ast.id}`, { method: 'DELETE', headers: HEADERS });
      }
    }

    const uploadUrl = rel.upload_url.replace(/\{.*$/, '') + '?name=modelhub.apk';
    const upRes = await fetch(uploadUrl, {
      method: 'POST', duplex: 'half',
      headers: {
        ...HEADERS,
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': String(fs.statSync(apkPath).size),
      },
      body: fs.createReadStream(apkPath),
    });
    if (!upRes.ok) {
      throw new Error(`APK 上传失败 HTTP ${upRes.status}: ${await upRes.text()}`);
    }
    const upAsset = await upRes.json();
    console.log(`🚀 APK 已发布至 GitHub Release：${upAsset.browser_download_url}`);
  }
}

main().catch((err) => {
  console.error('❌ 推送失败:', err.message);
  process.exit(1);
});
