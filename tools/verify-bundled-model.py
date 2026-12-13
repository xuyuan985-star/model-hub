#!/usr/bin/env python3
"""校验随包预置的端侧模型与 LlmModels.java 登记值是否一致（t52 的出包闸门）。

用法：
  python tools/verify-bundled-model.py --java android/src/app/modelhub/llm/LlmModels.java --loose <模型文件>
  python tools/verify-bundled-model.py --java android/src/app/modelhub/llm/LlmModels.java --apk <apk> [--allow-missing]

口径：
  * BUNDLED_ID / bytes / sha256 一律从 LlmModels.java 解析，脚本里不另抄一份（抄了就会和 Java 侧漂）。
  * 长度或 sha256 与登记值不符 → 退出码 2：构建必须失败，不许出包。
  * 资产被压缩（打包漏了 -0 gguf）→ 只警告，不失败：t51 落盘走 AssetManager.open() 普通流，
    压缩只影响 openFd 拿得到长度与否 + 读盘时间，不影响正确性。
  * --apk 模式按 1 MiB 分块流式读，491 MB 资产不整块进内存（本机空闲内存不到 2 GB）。

退出码：0 一致 / 1 用法或 IO 错 / 2 与登记值不符 / 3 资产缺失（且没给 --allow-missing）
"""
import argparse
import hashlib
import json
import re
import sys
import zipfile

CHUNK = 1024 * 1024


def strip_quotes(s):
    s = s.strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        return s[1:-1]
    return s


def parse_call(src, open_paren):
    """从 src[open_paren] == '(' 起扫到配对的 ')'，按顶层逗号切参数（字符串里的逗号/括号不算）。"""
    if src[open_paren] != '(':
        raise ValueError('parse_call 起点不是 "("')
    i = open_paren + 1
    depth = 1
    args = []
    cur = []
    in_str = False
    while i < len(src):
        ch = src[i]
        if in_str:
            cur.append(ch)
            if ch == '\\':
                if i + 1 < len(src):
                    i += 1
                    cur.append(src[i])
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
            cur.append(ch)
        elif ch == '(':
            depth += 1
            cur.append(ch)
        elif ch == ')':
            depth -= 1
            if depth == 0:
                args.append(''.join(cur).strip())
                return args, i + 1
            cur.append(ch)
        elif ch == ',' and depth == 1:
            args.append(''.join(cur).strip())
            cur = []
        else:
            cur.append(ch)
        i += 1
    raise ValueError('new Model(...) 没有配对的 ")"')


def parse_java(path):
    """从 LlmModels.java 里取出随包预置那一档的 id / bytes / sha256 / bundled。"""
    with open(path, encoding='utf-8') as f:
        src = f.read()
    m = re.search(r'BUNDLED_ID\s*=\s*"([^"]+)"', src)
    if not m:
        raise SystemExit('[模型] 解析失败：%s 里找不到 BUNDLED_ID' % path)
    bid = m.group(1)
    call = re.search(r'new\s+Model\s*\(\s*"' + re.escape(bid) + r'"', src)
    if not call:
        raise SystemExit('[模型] 解析失败：%s 里找不到 new Model("%s", ...)' % (path, bid))
    args, _ = parse_call(src, src.index('(', call.start()))
    if len(args) < 11:
        raise SystemExit('[模型] 解析失败：new Model("%s") 只有 %d 个参数' % (bid, len(args)))
    try:
        size_bytes = int(args[4].rstrip('Ll').strip())
    except ValueError:
        raise SystemExit('[模型] 解析失败：第 5 个参数不是字节数：%r' % args[4])
    sha = strip_quotes(args[10]).lower()
    if not re.fullmatch(r'[0-9a-f]{64}', sha):
        raise SystemExit('[模型] 解析失败：第 11 个参数不是 sha256：%r' % args[10])
    bundled = len(args) >= 12 and args[11].strip() == 'true'
    return {'id': bid, 'bytes': size_bytes, 'sha256': sha, 'bundled': bundled}


def hash_file(path):
    h = hashlib.sha256()
    n = 0
    with open(path, 'rb') as f:
        for c in iter(lambda: f.read(CHUNK), b''):
            h.update(c)
            n += len(c)
    return n, h.hexdigest()


def hash_zip_entry(zf, info):
    h = hashlib.sha256()
    n = 0
    with zf.open(info, 'r') as f:
        for c in iter(lambda: f.read(CHUNK), b''):
            h.update(c)
            n += len(c)
    return n, h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--java', required=True, help='LlmModels.java 路径（登记值的唯一来源）')
    ap.add_argument('--loose', help='校验一个散装模型文件（打包前闸门）')
    ap.add_argument('--apk', help='校验 APK 里的 assets/models/<id>.gguf（打包后闸门）')
    ap.add_argument('--allow-missing', action='store_true', help='资产缺失时只警告不失败')
    ap.add_argument('--json-out', help='把结论另存一份 JSON（报告留证）')
    a = ap.parse_args()
    if not a.loose and not a.apk:
        ap.error('必须给 --loose 或 --apk')

    reg = parse_java(a.java)
    print('[模型] 登记值：id=%s bytes=%d sha256=%s bundled=%s' % (reg['id'], reg['bytes'], reg['sha256'], reg['bundled']))
    if not reg['bundled']:
        print('[模型] 失败：LlmModels.java 里这一档没带 bundled=true，打进 APK 也不会被认成预置', file=sys.stderr)
        return 2

    asset = 'assets/models/%s.gguf' % reg['id']
    result = {'registered': reg, 'asset': asset}
    rc = 0

    if a.loose:
        n, sha = hash_file(a.loose)
        result['mode'] = 'loose'
        result['path'] = a.loose
        result['bytes'] = n
        result['sha256'] = sha
        print('[模型] 落盘文件：%s  %d B  sha256=%s' % (a.loose, n, sha))
        if n != reg['bytes']:
            print('[模型] 失败：长度 %d 与登记值 %d 不符' % (n, reg['bytes']), file=sys.stderr)
            rc = 2
        elif sha != reg['sha256']:
            print('[模型] 失败：sha256 与登记值不符', file=sys.stderr)
            rc = 2
        else:
            print('[模型] 长度与 sha256 均与登记值一致')

    if a.apk and rc == 0:
        with zipfile.ZipFile(a.apk) as zf:
            names = zf.namelist()
            if asset not in names:
                result['mode'] = 'apk'
                result['apk'] = a.apk
                result['present'] = False
                msg = '[模型] %s 里没有 %s' % (a.apk, asset)
                if a.allow_missing:
                    print('[模型] 警告：%s（--allow-missing，放行）' % msg)
                else:
                    print('[模型] 失败：%s' % msg, file=sys.stderr)
                    rc = 3
            else:
                info = zf.getinfo(asset)
                stored = info.compress_type == zipfile.ZIP_STORED
                n, sha = hash_zip_entry(zf, info)
                result['mode'] = 'apk'
                result['apk'] = a.apk
                result['present'] = True
                result['bytes'] = n
                result['sha256'] = sha
                result['stored'] = stored
                result['compress_type'] = info.compress_type
                result['compressed_size'] = info.compress_size
                print('[模型] APK 资产：%s  %s  %d B（压缩后 %d B）  sha256=%s'
                      % (asset, 'STORED' if stored else 'DEFLATE', n, info.compress_size, sha))
                if n != reg['bytes']:
                    print('[模型] 失败：资产长度 %d 与登记值 %d 不符' % (n, reg['bytes']), file=sys.stderr)
                    rc = 2
                elif sha != reg['sha256']:
                    print('[模型] 失败：资产 sha256 与登记值不符', file=sys.stderr)
                    rc = 2
                else:
                    print('[模型] 资产长度与 sha256 均与登记值一致')
                if not stored:
                    print('[模型] 警告：资产被压缩了（打包漏了 -0 gguf）。不影响正确性'
                          '（落盘走普通流），只是 openFd 拿不到长度、首次落盘更慢更占内存）')
                else:
                    print('[模型] 资产未压缩（noCompress 生效），AssetManager.openFd() 可用')

    result['exit'] = rc
    if a.json_out:
        with open(a.json_out, 'w', encoding='utf-8') as f:
            json.dump(result, f, ensure_ascii=False, indent=1)
    return rc


if __name__ == '__main__':
    sys.exit(main())
