/**
 * push-github.mjs — 无需本机安装 git.exe，直接通过 GitHub 官方 REST API：
 * 1) 将本地新增/修改的《星樱商业街》代码原子提交推送到 xuyuan985-star/model-hub
 * 2) 自动创建/更新 GitHub Release (v1.1.6) 并上传本地编译好的 dist/modelhub.apk
 * 3) 自动更新 latest.json（含真实 APK 大小与 SHA-256），让手机端应用内「检查更新」可直接升级！
 *
 * 用法：
 *   $env:GITHUB_TOKEN="ghp_你的Token"; node tools/push-github.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const OWNER = process.env.GH_OWNER || 'xuyuan985-star';
const REPO = process.env.GH_REPO || 'model-hub';
const BRANCH = process.env.GH_BRANCH || 'main';
const TOKEN = (process.env.GITHUB_TOKEN || process.argv[2] || '').trim();

if (!TOKEN) {
  console.error('❌ 请提供 GITHUB_TOKEN（环境变量或第一个命令行参数）');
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

const RELEASE_NOTES = `模型行情 v1.1.6 · 星樱商业街特别版

**新增：星樱商业街（二次元挂机模拟经营 × 原生模型抽卡联动）**
- 入口：「我的 → 常用 → 星樱商业街」或「抽卡 → 🌸商业街」。
- **抽卡角色全面联动**：抽卡图鉴已收集的模型自动同步为商业街看板娘（全员搭载 632 张二次元立绘），按稀有度（R/SR/SSR/UR）、模型真实智能指数、六维省钱词条与七大拟人家族（白金龙娘/赭墨书灵/鲸语/番茄小厨/星语猫姬/翡翠织思/紫云灵）业态专精提供驻店收益加成与升级费减免。
- **星钻反哺原生卡包**：商业街赚取的星钻可直接兑换基础包、四大家族定向包、SR/SSR 保底包乃至 UR 神谕传说卡包，并支持看板娘 1★~5★ 特训升星。
- **八大玩法矩阵**：三大街区 15 家二次元商铺（含里程碑翻倍与招牌爆品研发）、首席秘书娘触摸互动与好感赠礼（Lv.3 解锁自动收小费）、九宫格十字雷达探宝彩票 & 70 秒徽章摇奖机、实时折线波段炒股 & 天使轮路演尽调、闲置看板娘次元远征团、12 件镇店奇物陈列馆、主题商业祭典评委挑战、街区突发二选一剧情与离线挂机账本汇报。`;

async function main() {
  const ver = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  const tag = `v${ver}`;
  const apkPath = path.join(ROOT, 'dist', 'modelhub.apk');
  const hasApk = fs.existsSync(apkPath);

  if (hasApk) {
    const apkBuf = fs.readFileSync(apkPath);
    const sha256 = crypto.createHash('sha256').update(apkBuf).digest('hex');
    const latestDoc = {
      version: ver,
      tag,
      apkName: 'modelhub.apk',
      apkUrl: `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/modelhub.apk`,
      size: apkBuf.length,
      sha256,
      publishedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      notes: RELEASE_NOTES,
    };
    fs.writeFileSync(path.join(ROOT, 'latest.json'), JSON.stringify(latestDoc, null, 2) + '\n', 'utf8');
    console.log(`✅ 已更新 latest.json (${tag}, ${(apkBuf.length / 1048576).toFixed(2)} MB, sha256=${sha256.slice(0, 12)}...)`);
  }

  // 待提交推送的文件清单（不含临时与构建产物）
  const filesToPush = [
    'VERSION',
    'latest.json',
    'web/index.html',
    'web/css/tycoon.css',
    'web/js/tycoon-data.js',
    'web/js/tycoon-stage.js',
    'web/js/tycoon.js',
    'web/js/game.js',
    'web/js/views-more.js',
    'web/js/app.js',
    'web/assets/tycoon/anime_sky_bg.jpg',
    'web/assets/tycoon/anime_gacha_banner.jpg',
    'tools/build-apk-win.ps1',
    'tools/FixApkPaths.java',
    'tools/push-github.mjs',
  ];
  // 若 token 具备 workflow 权限也一并推送 Actions，否则自动降级跳过 workflow 文件
  const optionalWorkflow = '.github/workflows/build-apk.yml';

  console.log(`📡 正在读取 ${OWNER}/${REPO}@${BRANCH} 最新提交...`);
  const refData = await ghJson(`${API}/git/ref/heads/${BRANCH}`);
  const parentSha = refData.object.sha;
  const commitData = await ghJson(`${API}/git/commits/${parentSha}`);
  const baseTreeSha = commitData.tree.sha;

  async function buildAndPushCommit(includeWorkflow) {
    const list = includeWorkflow ? [...filesToPush, optionalWorkflow] : filesToPush;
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
        message: `feat(tycoon): 内嵌《星樱商业街》二次元挂机经营并与模型抽卡深度联动 (${tag})`,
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

  // 检查 token 是否具备 workflow 权限（避免无 workflow 权限时 /git/trees 返回 404）
  const repoProbe = await fetch(API, { headers: HEADERS });
  const scopesStr = (repoProbe.headers.get('x-oauth-scopes') || '').toLowerCase();
  const hasWorkflowScope = scopesStr.includes('workflow');

  let pushedSha = await buildAndPushCommit(hasWorkflowScope);
  if (!hasWorkflowScope) {
    console.log('ℹ️ 当前令牌仅含 repo 权限，已自动跳过 .github/workflows 文件，直接推送全部应用代码与 Release。');
  }
  console.log(`🎉 代码已推送至 https://github.com/${OWNER}/${REPO}/commit/${pushedSha}`);

  // 上传编译好的 modelhub.apk 到 GitHub Release
  if (hasApk) {
    console.log(`📦 正在发布 GitHub Release ${tag} 并上传 modelhub.apk...`);
    let rel;
    try {
      rel = await ghJson(`${API}/releases/tags/${tag}`);
    } catch (e) {
      if (e.status === 404) {
        rel = await ghJson(`${API}/releases`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tag_name: tag,
            target_commitish: BRANCH,
            name: `模型行情 ${tag} · 星樱商业街特别版`,
            body: RELEASE_NOTES,
            draft: false,
            prerelease: false,
          }),
        });
      } else {
        throw e;
      }
    }

    // 若同名 asset 已存在先删除
    for (const ast of rel.assets || []) {
      if (ast.name === 'modelhub.apk') {
        await fetch(`${API}/releases/assets/${ast.id}`, { method: 'DELETE', headers: HEADERS });
      }
    }

    const uploadUrl = rel.upload_url.replace(/\{.*$/, '') + '?name=modelhub.apk';
    const apkBytes = fs.readFileSync(apkPath);
    const upRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        ...HEADERS,
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': String(apkBytes.length),
      },
      body: apkBytes,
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
