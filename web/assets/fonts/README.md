# web/assets/fonts —— 随包字体与许可证

本目录只有两个字体二进制 + 许可证文本。两个 woff2 都是上游发布的原样文件，**本仓库未改字形**：没有改轮廓、度量、hinting、命名表，也没有做子集化或重命名。

| 文件 | 字节 | sha256 | 字体名 | 版本（nameID 5） | 上游 | 许可证 |
|---|---|---|---|---|---|---|
| `InterTight-Variable.woff2` | 44,872 | `77fefe8ca19b9f69b5284832c519e0493127c1f091f0a8936884be7721c4e618` | Inter Tight | Version 3.004 | https://github.com/rsms/inter-tight （发布仓 googlefonts/inter-gf-tight） | SIL OFL 1.1 |
| `Newsreader-Variable.woff2` | 58,084 | `62981321d9a3cc7a61a73792729043703fd6112da86e8ec848bb57f088578757` | Newsreader | Version 1.003 | https://github.com/productiontype/Newsreader | SIL OFL 1.1 |

## 许可证

- 全文随包：`OFL.txt`（本目录）。内容 = 两份字体各自的版权声明行 + SIL Open Font License 1.1 全文。
- 版权行（与上游 `OFL.txt` 逐字一致，也与字体 nameID 0 一致）：
  - `Copyright 2022 The Inter Project Authors (https://github.com/rsms/inter-tight)`
  - `Copyright 2020 The Newsreader Project Authors (http://github.com/productiontype/Newsreader)`
- 许可证 URL（字体 nameID 14）：`https://scripts.sil.org/OFL` / `http://scripts.sil.org/OFL`；官方全文 https://openfontlicense.org/documents/OFL.txt 。
- **Reserved Font Name**：两份上游 `OFL.txt` 都没有声明 RFN，所以演绎作品不触发 RFN 限制。
- 两个字体自带的 name 表里有 nameID 0 / 5 / 14，但**都缺 nameID 13（许可证正文）** —— 这就是必须由本目录 `OFL.txt` 随包提供许可证的原因（OFL 1.1 第 2 条：随软件分发时每一份都要带上版权声明与许可证）。

## 谁在用

- `web/css/app.css:2` —— `@font-face{font-family:"Inter Tight";src:url(../assets/fonts/InterTight-Variable.woff2) format("woff2");font-weight:100 900;…}`
- `web/css/app.css:3` —— `@font-face{font-family:"Newsreader";src:url(../assets/fonts/Newsreader-Variable.woff2) format("woff2");font-weight:200 800;…}`

## 溯源与取证

- 字节数与 sha256 于 2026-12-14 用 Node `crypto` 对仓库内文件实算。
- 上游 `OFL.txt` 通过 GitHub API（`/repos/rsms/inter-tight/license`、`/repos/productiontype/Newsreader/license`）取回并 base64 解码；官方全文取自 openfontlicense.org。三份正文做空白归一化后**逐字相同**，因此 `OFL.txt` 里的全文与上游一致。
- 字体 name 表（nameID 0/5/13/14）用自写 woff2 目录解析 + brotli 解压读取。
