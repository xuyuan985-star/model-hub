# 模型对决音频来源与重建

成品在游戏内随画面同步播放。客户端只加载 `web/assets/duel/cues.js` 里的单声道 Ogg Vorbis 音轨，共 29 段，32 kHz。无需联网。

## 绒面掷骰

作者为 Articulated Sounds。两条录音来自 [DICE SFX Party](https://sonniss.com/sound-effects/dice/) 在 [Sonniss GameAudioGDC 2017](https://sonniss.com/gameaudiogdc/) 提供的免费选段。[官方曲目表](https://docs.google.com/spreadsheets/d/1aCBw_dNba_ajYziogKdi1nL7JmdggBwbZXBFSoNCAvY/edit?usp=sharing)第 30、31 行和原文件元数据均标明标准骰落在绒面上，未标注具体赌场。两条均按 [Sonniss GDC Bundle License](https://sonniss.com/gdc-bundle-license/) 随游戏使用。请勿将原文件或加工后的声音单独发布、打包成素材库或用于训练模型。

[2017 年第 1 卷官方镜像](https://ftpmirror.your.org/pub/misc/sonniss2017/Sonniss.com%20-%20GDC%202017%20-%20Game%20Audio%20Bundle%20Part%201of9.zip) 内的 `Articulated Sounds - Dice` 目录包含这两条 96 kHz 双声道录音。仅按字节范围读取所需条目，并核验 ZIP CRC。

| 原文件 | SHA-256 | 游戏中使用的时间段 |
| --- | --- | --- |
| `DICE on Felt, Throw and Roll, Standard, 16 Sixteen Dice, v1.wav` | `07338a618a1133d9cd9cce1d00f4b575bfe204b46a40909a18fea7642afd3226` | 整把取 0 至 680 ms。单颗重掷取 229 至 690 ms 内一次突出的碰撞和滚停。 |
| `DICE on Felt, Throw and Roll, Standard, 5 Five Dice, v2.wav` | `d83266a853246ce1fa68d98ce092d1faa3b4e5fb7e2434bba3d762ebd14aa8fa` | 取 107 至 710 ms，给 2 至 4 颗重掷和整把投掷使用。 |

用 FFmpeg 混为单声道，重采样至 32 kHz。用 180 Hz 高通削弱桌体低频共振，用 12 ms 峰值包络控制尖峰，保留回弹。整把投掷有两种剪辑，第一种在 16 颗片段后延迟 136 ms 混入较轻的 5 颗片段，第二种先放 5 颗片段，66 ms 后混入 16 颗片段。每次投掷只播放一个切片，独立于画面中骰子数量。没有额外的合成撞击、混响或背景人声。

## 纸牌和格挡

| 用途 | 作者、来源与授权 | 剪辑 |
| --- | --- | --- |
| `place` 出牌落桌、换位 | Kenney Vleugels，[Casino Audio 1.1](https://kenney.nl/assets/casino-audio)，[CC0](casino-license.txt)，[card-place-1.ogg](https://raw.githubusercontent.com/receptron/mulmocast-media/dac26a4b23a06c75a6654956f222eddbc3d81222/soundeffects/kenney/casino-audio/card-place-1.ogg) | 去掉前 81 ms，取 280 ms，保留纸牌边缘触桌的声音。 |
| `block` 护盾生效、伤害被完全挡下 | Kenney，[Impact Sounds 1.0](https://kenney.nl/assets/impact-sounds)，[CC0](impact-license.txt)，[impactMetal_light_003.ogg](https://raw.githubusercontent.com/receptron/mulmocast-media/dac26a4b23a06c75a6654956f222eddbc3d81222/soundeffects/kenney/impact-sounds/impactMetal_light_003.ogg) | 取前 460 ms，游戏中按 0.84 倍速轻放，声像跟随承受攻击的角色。 |

以上两条原文件和许可随工具保存。其余 23 段由本项目合成，含原有胜负提示。各段均去除直流偏移、平滑首尾并限幅，切片之间留 70 ms 间隔。

## 重建

安装 Python、NumPy、SciPy 和带 libvorbis 的 FFmpeg。将两条授权的 WAV 保持原名放在仓库外，环境变量 `DUEL_DICE_DIR` 指向该目录。默认读取仓库同级的 `.tmp/model-duel/dice`。在仓库根目录执行 `python tools/make-duel-audio.py`。常规打包直接使用已生成的游戏音轨，无需下载任何源文件。
