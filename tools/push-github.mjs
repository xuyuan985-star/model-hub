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

const RELEASE_NOTES = `模型行情 v1.1.6 · 星樱商业街 × 新版抽卡整合版

- **合并 dev 新版抽卡演出**：3D 卡包撕裂、WebAudio 五声音阶合成音效、SSR 破晓/UR 专属横幅特写、叠卡飞滑、星尘商店与保底继承（10抽必SR / 45抽必SSR / 80抽必UR），抽卡概率随等级平滑成长（Lv.1→满级：UR 0.25%→1.80%，SSR 1.60%→8.00%，SR 10.5%→27.0%）。
- **星樱商业街深度联动与数值重平衡**：加法收益池与店员软上限彻底告别数值崩坏；事务所内置「模型抽卡总控台」，无需退出游戏即可一键全领抽卡成就/每日首登/等级礼与冷却卡包、星尘兑换、十连开包，重复卡自动折算潜能星级；新增街景顾客心愿气泡连击、店头揽客与「火候手调仪」招牌菜精制小游戏，并支持 100% 满速后台离线挂机。
- **体验修复与动效升级**：移除快讯列表外层多余三点按钮；修复 AI 对话密钥同步、自定义接口 /v1 补全、流式兼容与弹窗交互；全局页面切换、抽卡蓄力光环与飞币粒子升级 60fps 流畅动效。`;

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

  // 待提交推送的文件清单（包含 dev 合并文件与全部修复，不含临时与构建产物）
  const filesToPush = [
    'VERSION',
    'latest.json',
    'web/index.html',
    'web/css/app.css',
    'web/css/game-polish.css',
    'web/css/game-polish2.css',
    'web/css/game-polish3.css',
    'web/css/tycoon.css',
    'web/js/app.js',
    'web/js/chat.js',
    'web/js/news.js',
    'web/js/game.js',
    'web/js/game-polish.js',
    'web/js/game-sound.js',
    'web/js/views-more.js',
    'web/js/tycoon-data.js',
    'web/js/tycoon-stage.js',
    'web/js/tycoon.js',
    'web/assets/tycoon/anime_sky_bg.jpg',
    'web/assets/tycoon/anime_gacha_banner.jpg',
    'web/assets/tycoon/sakura_street_bg.jpg',
    'web/assets/tycoon/akiba_neon_bg.jpg',
    'web/assets/tycoon/town_sakura_map.jpg',
    'web/assets/tycoon/town_akiba_map.jpg',
    'web/assets/tycoon/town_harajuku_map.jpg',
    'web/assets/tycoon/town_skyline_map.jpg',
    'web/assets/tycoon/shop_machiya.png',
    'web/assets/tycoon/shop_konbini.png',
    'web/assets/tycoon/shop_cart.png',
    'web/assets/tycoon/shop_patisserie.png',
    'web/assets/tycoon/shop_izakaya.png',
    'web/assets/tycoon/shop_cyber.png',
    'web/assets/tycoon/shop_atelier.png',
    'web/assets/tycoon/shop_tower.png',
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

  // 检查 token 是否具备 workflow 权限（避免无 workflow 权限时 /git/trees 返回 404）
  const repoProbe = await fetch(API, { headers: HEADERS });
  const scopesStr = (repoProbe.headers.get('x-oauth-scopes') || '').toLowerCase();
  const hasWorkflowScope = scopesStr.includes('workflow');

  let pushedSha = await buildAndPushCommit(hasWorkflowScope);
  if (!hasWorkflowScope) {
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
          name: `模型行情 ${tag} · 星樱商业街整合版`,
          body: RELEASE_NOTES,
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
            name: `模型行情 ${tag} · 星樱商业街整合版`,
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
