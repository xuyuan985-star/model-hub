/** Offline preflight for public Release assets. Never glob dist/ or import a trial manifest. */
import { createReadStream } from 'node:fs';
import { readFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export async function checksum(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

export function publicTag(version, code) {
  return version === '1.1.8' && code === 10112 ? version : 'v' + version;
}

export async function deltaAssets(folder, meta, version, apkSize, apkSha) {
  if (!meta?.patches?.length || meta.version !== version) return [];
  const tag = publicTag(version, meta.versionCode);
  if (meta.packageName !== 'app.modelhub' || meta.benchmarkOnly || meta.tag !== tag ||
      meta.apkName !== 'modelhub.apk' || meta.size !== apkSize || meta.sha256 !== apkSha ||
      !Array.isArray(meta.patches) || meta.patches.length > 12 || !Number.isSafeInteger(meta.versionCode)) {
    throw Error('增量清单与当前公测包不一致，请重新生成');
  }
  const assets = [];
  const staged = JSON.parse(await readFile(path.join(folder, 'latest.json'), 'utf8'));
  if (staged.packageName !== meta.packageName || staged.sha256 !== apkSha ||
      staged.versionCode !== meta.versionCode || staged.signerSha256 !== meta.signerSha256 ||
      staged.benchmarkOnly || JSON.stringify(staged.patches) !== JSON.stringify(meta.patches)) {
    throw Error('公测清单与暂存的补丁列表不同');
  }
  for (const p of meta.patches) {
    const name = 'delta-' + p.fromVersionCode + '-' + String(p.fromSha256).slice(0, 16) + '-' + apkSha.slice(0, 16) + '.ldp';
    if (p.format !== 'ld-apk-v1' || p.name !== name || !/^[a-f0-9]{64}$/.test(p.fromSha256) ||
        !Number.isSafeInteger(p.fromVersionCode) || p.fromVersionCode >= meta.versionCode ||
        p.size < 96 || p.size >= apkSize || assets.some(a => a.name === name)) {
      throw Error('公测增量包信息无效');
    }
    const file = path.join(folder, name);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size !== p.size || await checksum(file) !== p.sha256) {
      throw Error('公测增量包未通过校验 ' + name);
    }
    assets.push({ name, file, size: p.size, sha256: p.sha256 });
  }
  return assets;
}
