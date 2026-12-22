"""把 aapt2 在 Windows 上打出的反斜杠路径修成正斜杠（安卓只认 /），并保证 resources.arsc 不压缩。

.so 也必须 STORED（不压缩）：aapt add 默认会把 .so 压成 DEFLATE，16KB 页设备上加载会失败；
配合 zipalign -f -P 16 4 让未压缩的 .so 落在 16KB 边界上。

.gguf 同样必须 STORED（t52）：随包预置的端侧模型（491 MB）靠 aapt2 link 的 -0 gguf 保持不压缩，
这样 AssetManager.openFd() 才拿得到 fd/长度；本脚本重打包时如果把它重新压成 DEFLATE，
noCompress 就白加了（功能不会崩，落盘走普通流，只是拿不到长度、更慢更占内存）。

全程按 1 MiB 分块流式读写：预置模型有 491 MB，整块读进内存（zipfile.writestr）会把内存吃满。
"""
import shutil
import sys
import zipfile

CHUNK = 1024 * 1024
# 这些条目必须 STORED。.gguf 与 resources.arsc / .so / .png 同口径。
# Gecko's omni.ja is already an optimized archive. Keep it directly mappable.
STORED_SUFFIXES = ('.png', '.so', '.gguf', '.ja')


def main():
    src, dst = sys.argv[1], sys.argv[2]
    written = []
    with zipfile.ZipFile(src) as zi, zipfile.ZipFile(dst, 'w') as zo:
        for it in zi.infolist():
            name = it.filename.replace(chr(92), '/')
            stored = name == 'resources.arsc' or name.endswith(STORED_SUFFIXES)
            zo_info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            zo_info.compress_type = zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED
            if it.is_dir():
                zo.writestr(zo_info, b'')
                continue
            with zi.open(it, 'r') as fsrc, zo.open(zo_info, 'w') as fdst:
                shutil.copyfileobj(fsrc, fdst, CHUNK)
            written.append((name, stored, it.file_size))

    # 只查元数据（不读正文）：确认 STORED 的条目没被悄悄压回去、条目数没丢。
    with zipfile.ZipFile(dst) as zc:
        got = {i.filename: i for i in zc.infolist()}
    if len(got) != len(written):
        print('[fix] 失败：条目数对不上（写出 %d，读回 %d）' % (len(written), len(got)))
        return 1
    for name, stored, size in written:
        info = got.get(name)
        if info is None:
            print('[fix] 失败：写出后丢了条目 %s' % name)
            return 1
        if stored and info.compress_type != zipfile.ZIP_STORED:
            print('[fix] 失败：%s 应为 STORED，实际 compress_type=%d' % (name, info.compress_type))
            return 1
        if stored and info.file_size != size:
            print('[fix] 失败：%s 长度对不上（%d != %d）' % (name, info.file_size, size))
            return 1
    big = [n for n, _, s in written if n.endswith('.gguf')]
    if big:
        print('[fix] 未压缩模型条目：%s' % ', '.join(big))
    return 0


if __name__ == '__main__':
    sys.exit(main())
