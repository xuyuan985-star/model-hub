# assets/models —— 端侧模型资产位（预置已取消，2026-12-14）

本目录是 **APK assets 里的模型位**，Java 侧只认
`assets/models/<modelId>.gguf` 这一个路径（见 `android/src/app/modelhub/llm/LlmModels.java`
的 `ASSETS_DIR` / `assetName()`）。

## 当前状态：不预置任何模型

`LlmModels.BUNDLED_ID` 已置空、清单里五档的 `bundled` 全是 `false`，所以：

- 构建脚本解析不到 id，直接跳过模型段，**APK 里不含任何 `.gguf`**（约 119 MB，而不是约 590 MB）。
- 装完打开 app，`llmModels` 对每一档都报 `installed:false` + `bundled:false`，
  **所有档位一律走运行时下载**（`llmDownload`）。
- 本目录只剩这份说明，**不要往里放 `.gguf`**。

## 预置机制仍原样保留（当前不可达）

`isBundled()` 恒为 `false`，下面这套代码一行没删，只是不再被触发：

- `LlmEngine.loadModel` 的预置自愈分支（资产落盘 / 毒标记闸门 / 后台复检）。
- `LlmModels` 的 `bundledMarkFile` / `bundledBadFile` 标记位读写。
- 构建脚本的模型段与 `tools/verify-bundled-model.py` 硬门（只在打包了模型时才会跑）。

将来要恢复预置：把 `BUNDLED_ID` 填回某个 id、把该档的 `bundled` 改回 `true`、
把模型文件放进本目录，再按下面的打包要求走一遍即可。

## 打包要求（恢复预置时才需要）

1. 构建脚本要把 `android/assets/**` 整棵拷进 `$B/assets`（现在只拷了 `web/`）。
2. **必须给 `.gguf` 加 noCompress**（aapt2 `-0 gguf` 或 `--no-compress`）：
   - 不压缩时 `AssetManager.openFd()` 可用，`LlmModels.bundledAssetBytes()` 能直接拿到真实长度，
     首次落盘时可以提前判长度对不对。
   - 压缩了也**不会崩**：落盘走 `AssetManager.open()` 普通流（见 `LlmEngine.materializeBundled()`），
     只是拿不到长度、也没有可直接 mmap 的 fd。
   - 注意：原生侧只有 `initGenerateModel(String modelPath)`，**没有 fd / offset 变体**，
     所以无论如何都必须在首次载入时把模型落盘到 `<filesDir>/models/<id>.gguf` 一次；
     noCompress 省的是 APK 体积和读盘时间，省不掉这一次落盘。

## 运行时行为（预置开启时）

- `llmInit`：文件不在 filesDir（或只有一份长度对不上的残file）→ 从 assets 落盘一次
  （写 `<id>.gguf.bundled-tmp` → 长度 / GGUF 头校验 → 改名覆盖 → 写标记 `<id>.gguf.bundled`）→ 载入。
  之后直接走 filesDir，不再碰 assets。
- sha256 复检排在后台线程（`llm-bundled-verify`），**不阻塞 llmInit**；通过则标记升级成「已复检」，
  不符则写毒标记 `<id>.gguf.bundled-bad` 并停止自动预置，交给下载链路
  （下载链路落盘 / 复检通过时会清掉这两个标记，预置自动恢复）。
  复检不过时**不删** filesDir 里那份文件（复检与原生载入并排跑，删了会抽走原生层正在读的路径），
  「不许再拿它载入」由 `LlmEngine.loadModel` 开头的毒标记闸门负责，文件留给下载链路处理。
- 预置落盘与下载链路互相让路：任一方在跑时另一方不动同一份文件（`LlmDownloader.isActive()`）。

## 体积后果（恢复预置时必须重新评估）

曾评估的最小一档 Qwen2.5-0.5B-Instruct Q4_K_M 是 491,400,032 B，打进 APK 会让包体涨约 470 MB。
当前**不打包**，包体约 119 MB。
