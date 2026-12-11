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
    'web/js/update.js',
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
