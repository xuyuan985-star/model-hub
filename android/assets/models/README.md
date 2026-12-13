# assets/models —— 随包预置端侧模型（t51）

本目录是 **APK assets 里的预置模型位**，Java 侧只认
`assets/models/<modelId>.gguf` 这一个路径（见 `android/src/app/modelhub/llm/LlmModels.java`
的 `ASSETS_DIR` / `assetName()`）。

## 谁负责放文件

- **t52（build）** 负责把已缓存的模型拷进来：
  `E:/apk/.tmp/llm-native/verify/qwen2.5-0.5b-instruct-q4_k_m.gguf`（491,400,032 B，
  sha256 `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db`）
  → `android/assets/models/qwen2.5-0.5b-instruct-q4_k_m.gguf`。
- t51（原生 llm）**不下载**这个文件，只放这份说明。

## 打包要求（必须，t52）

1. 构建脚本要把 `android/assets/**` 整棵拷进 `$B/assets`（现在只拷了 `web/`）。
2. **必须给 `.gguf` 加 noCompress**（aapt2 `-0 gguf` 或 `--no-compress`）：
   - 不压缩时 `AssetManager.openFd()` 可用，`LlmModels.bundledAssetBytes()` 能直接拿到真实长度，
     首次落盘时可以提前判长度对不对。
   - 压缩了也**不会崩**：落盘走 `AssetManager.open()` 普通流（见 `LlmEngine.materializeBundled()`），
     只是拿不到长度、也没有可直接 mmap 的 fd。
   - 注意：原生侧只有 `initGenerateModel(String modelPath)`，**没有 fd / offset 变体**，
     所以无论如何都必须在首次载入时把模型落盘到 `<filesDir>/models/<id>.gguf` 一次；
     noCompress 省的是 APK 体积和读盘时间，省不掉这一次落盘。

## 运行时行为（t51 已实现）

- 装完打开 app：`llmModels` 对这一档直接报 `installed:true` + `bundled:true`（零配置，不用下载）。
- `llmInit`：文件不在 filesDir（或只有一份长度对不上的残file）→ 从 assets 落盘一次
  （写 `<id>.gguf.bundled-tmp` → 长度 / GGUF 头校验 → 改名覆盖 → 写标记 `<id>.gguf.bundled`）→ 载入。
  之后直接走 filesDir，不再碰 assets。
- sha256 复检排在后台线程（`llm-bundled-verify`），**不阻塞 llmInit**；通过则标记升级成「已复检」，
  不符则写毒标记 `<id>.gguf.bundled-bad` 并停止自动预置，交给下载链路
  （下载链路落盘 / 复检通过时会清掉这两个标记，预置自动恢复）。
  复检不过时**不删** filesDir 里那份文件（复检与原生载入并排跑，删了会抽走原生层正在读的路径），
  「不许再拿它载入」由 `LlmEngine.loadModel` 开头的毒标记闸门负责，文件留给下载链路处理。
- 预置落盘与下载链路互相让路：任一方在跑时另一方不动同一份文件（`LlmDownloader.isActive()`）。

## 体积后果（不能隐瞒）

491,400,032 B 打进 APK → APK 从当前 94,122,361 B（约 94 MB）涨到约 **590 MB**。
实测最终 APK 字节数与安装耗时归 t52 装机验证。
