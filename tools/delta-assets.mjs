/** Offline preflight for public Release assets. Never glob dist/ or import a trial manifest. */
import { createReadStream } from 'node:fs';
import { readFile, lstat, open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';

export async function checksum(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

export function publicTag(version, code) {
  if (version === '1.1.8' && code === 10112) return version;
  if (version === '1.1.9' && code === 10114) return version;
  return 'v' + version;
}

const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const apkBytes = size => Number.isSafeInteger(size) && size > 0 && size <= 900 * 1048576;
const numericVersion = v => typeof v === 'string' && /^\d{1,9}(?:\.\d{1,9}){1,3}$/.test(v);

function checkManifest(meta, version, apkSize, apkSha) {
  const tag = publicTag(version, meta?.versionCode);
  const apkUrl = 'https://github.com/xuyuan985-star/model-hub/releases/download/' + tag + '/modelhub.apk';
  if (!numericVersion(version) || meta?.version !== version || meta.packageName !== 'app.modelhub' ||
      meta.benchmarkOnly || meta.draft || meta.prerelease || meta.tag !== tag ||
      !apkBytes(apkSize) || !sha(apkSha) || !sha(meta.signerSha256) ||
      meta.apkName !== 'modelhub.apk' || meta.apkUrl !== apkUrl || meta.size !== apkSize || meta.sha256 !== apkSha ||
      (meta.patches !== undefined && (!Array.isArray(meta.patches) || meta.patches.length > 12)) ||
      !Number.isSafeInteger(meta.versionCode) || meta.versionCode <= 0 || meta.versionCode > 2147483647) {
    throw Error('增量清单与当前公测包不一致，请重新生成');
  }
}

/** The APK identity comes from apk_delta.identify (aapt2 and apksigner), never from latest.json. */
export function releaseInfo(meta, version, actual) {
  checkManifest(meta, version, actual.size, actual.sha256);
  if (['packageName', 'version', 'versionCode', 'signerSha256'].some(k => meta[k] !== actual[k])) {
    throw Error('正式 APK 身份与清单不一致，请重新生成');
  }
  // Match both release builders, including the second public builds of 1.1.8 and 1.1.9.
  const [major, minor, patch] = version.split('.').map(Number);
  const base = major * 10000 + minor * 100 + patch;
  const code = base + (base >= 10110 ? 6 : base >= 10109 ? 5 : base >= 10108 ? 4 : base >= 10107 ? 3 : 0);
  if (version.split('.').length !== 3 || meta.versionCode !== code) {
    throw Error('正式版版本码与 VERSION 不符，请勿使用设备专用包');
  }
  const notes = typeof meta.notes === 'string' && meta.notes.trim();
  if (!notes || notes.includes('发版前手动补充发布说明')) throw Error('请在 latest.json 填写本版发布说明');
  const heading = notes.match(/^#{0,6}\s*(?:灵搭|模型行情)\s*v?(\d+\.\d+\.\d+)(?![.\d])/i);
  if (heading && heading[1] !== version) throw Error('发布说明标题仍是其他版本');
  // The installed updater reads both fields from the Release body when the raw manifest is unavailable.
  const codes = [...notes.matchAll(/\bversionCode\s*[:= ]\s*(\d+)/gi)];
  const hashes = [...notes.matchAll(/SHA256[:：\s]+([a-f0-9]{64})/gi)];
  if (codes.some(m => Number(m[1]) !== code) || hashes.some(m => m[1].toLowerCase() !== actual.sha256)) {
    throw Error('发布说明中的版本码或 SHA256 与 APK 不一致');
  }
  const fields = [];
  if (!codes.length) fields.push('versionCode ' + code);
  if (!hashes.length) fields.push('SHA256 ' + actual.sha256);
  return {tag: meta.tag, title: '灵搭 ' + version + '（' + code + '）',
    body: notes + (fields.length ? '\n\n' + fields.join('\n') : '')};
}

export function verifyRemoteAsset(remote, expected) {
  if (remote?.name !== expected.name || remote.size !== expected.size ||
      remote.digest !== 'sha256:' + expected.sha256 || remote.state !== 'uploaded') {
    throw Error('发布资产与本地校验结果不一致，已停止发布 ' + expected.name);
  }
}

async function checkHeader(file, p, meta) {
  // LDAPK01: magic, source/target lengths, source/target SHA-256, then the gzip command stream.
  const header = Buffer.alloc(90);
  const handle = await open(file, 'r');
  try {
    const {bytesRead} = await handle.read(header, 0, header.length, 0);
    if (bytesRead !== header.length || header.toString('latin1', 0, 8) !== 'LDAPK01\n' ||
        header.readBigUInt64BE(8) !== BigInt(p.fromSize) || header.readBigUInt64BE(16) !== BigInt(meta.size) ||
        header.toString('hex', 24, 56) !== p.fromSha256 || header.toString('hex', 56, 88) !== meta.sha256 ||
        header.readUInt16BE(88) !== 0x1f8b) {
      throw Error('补丁头与来源或目标 APK 不符 ' + p.name);
    }
  } finally { await handle.close(); }
}

export async function deltaAssets(folder, meta, version, apkSize, apkSha) {
  checkManifest(meta, version, apkSize, apkSha);
  if (!meta.patches?.length) return [];
  const assets = [];
  const list = path.join(folder, 'latest.json');
  if (!(await lstat(list)).isFile()) throw Error('无效的增量清单文件');
  const staged = JSON.parse(await readFile(list, 'utf8'));
  checkManifest(staged, version, apkSize, apkSha);
  if (staged.versionCode !== meta.versionCode || staged.signerSha256 !== meta.signerSha256 ||
      !isDeepStrictEqual(staged.patches, meta.patches)) {
    throw Error('公测清单与暂存的补丁列表不同');
  }
  const sources = new Set();
  for (const p of meta.patches) {
    if (!p || !numericVersion(p.fromVersion) || !apkBytes(p.fromSize) ||
        !sha(p.fromSha256) || !sha(p.sha256) || p.fromSha256 === apkSha || sources.has(p.fromSha256)) {
      throw Error('公测增量包基线无效或重复');
    }
    sources.add(p.fromSha256);
    const name = 'delta-' + p.fromVersionCode + '-' + String(p.fromSha256).slice(0, 16) + '-' + apkSha.slice(0, 16) + '.ldp';
    if (p.format !== 'ld-apk-v1' || p.name !== name ||
        !Number.isSafeInteger(p.fromVersionCode) || p.fromVersionCode < 1 || p.fromVersionCode >= meta.versionCode ||
        !Number.isSafeInteger(p.size) || p.size < 96 || p.size >= apkSize || assets.some(a => a.name === name)) {
      throw Error('公测增量包信息无效');
    }
    const file = path.join(folder, name);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size !== p.size || await checksum(file) !== p.sha256) {
      throw Error('公测增量包未通过校验 ' + name);
    }
    await checkHeader(file, p, meta);
    assets.push({ name, file, size: p.size, sha256: p.sha256 });
  }
  return assets;
}
