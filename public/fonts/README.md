# 草书与篆书字体资源

本目录不随 Git 提交第三方字体二进制。字体文件须由使用者自行取得，并确认其许可允许相应用途。忽略规则会保留本说明文件，同时排除原始字体及生成的分片目录。

## 字体目录与 slug

将原始字体放在 `public/fonts/` 根目录，文件名须与下表一致。`slug` 是 App 与字体分片目录使用的稳定标识。

| Slug | 字体文件 | 字帖/字体名称 |
| --- | --- | --- |
| `jf` | `caoshu-jf.ttf` | 简入繁出 |
| `zdf` | `caoshu-zdf.ttf` | 周东芬草书 |
| `hczp` | `caoshu-hczp.ttf` | 汉呈张平草书 |
| `bzfh` | `caoshu-bzfh.ttf` | 标准草书符号 |
| `swm` | `caoshu-swm.ttf` | 汉仪孙万民草书 |
| `sgc` | `caoshu-sgc.ttf` | 孙过庭草书 |
| `yrz` | `caoshu-yrz.ttf` | 于右任标准草书 |
| `yb` | `caoshu-yb.ttf` | 原版（繁体） |
| `sgt` | `caoshu-sgt.ttf` | 孙过庭《书谱》（繁体） |
| `zhuan` | `zhuan-yishanbei.ttf` | 峄山碑篆体（峄山篆） |

## 生成字体分片

在仓库根目录运行。需要 Python 3 和 `fontTools`；WOFF2 输出还需 Brotli 支持。`build-font-subsets.py` 会读取 `public/books/*.epub` 的文字频率，按内置 slug 列表处理上述字体，并生成 `public/fonts/subsets/` 下的 WOFF2 分片、预览样式与字形覆盖率元数据。

```bash
python -m pip install fonttools brotli
python scripts/build-font-subsets.py
```

9 套草书还需要竖排度量及字形墨量修正。该脚本从旧分片输入、写入新版分片目录；按脚本默认路径可这样运行：

```bash
python scripts/patch-font-metrics.py \
  --src work-fonts/subsets \
  --out work-fonts/subsets-v2
```

将生成的 9 个草书目录合并/复制到 `public/fonts/subsets-v2/`。`sgc` 需要在 v2 基础上移除源字体里的缺字黑框占位，再放入 v3 目录：

```bash
python scripts/strip-sgc-placeholders.py \
  --src public/fonts/subsets-v2/sgc \
  --out public/fonts/subsets-v3/sgc \
  --chunk-index src/data/font-chunk-index.ts
```

应用使用 `subsets-v2` 加载 9 套草书，`sgc` 例外加载 `subsets-v3`；篆书及预览 CSS、覆盖率元数据仍从 `subsets/` 读取。发布字体包时应一并保留相应目录结构和字体 CSS/元数据。

`build-font-chunk-index.py` 用分片目录中的 `font.css`（`unicode-range`）生成 `src/data/font-chunk-index.ts`，默认直接读取本地 `public/fonts/subsets/`：

```bash
python scripts/build-font-chunk-index.py --dir public/fonts/subsets
```

字体生成完成后，可将 `public/fonts/` 内所需资源打包成 `caokai-fonts-pack.tar.gz`，供 APK 工作流的可选字体包使用。工作流可通过仓库变量 `FONT_PACK_URL` 获取，也会在未配置该变量时尝试读取本仓库的 `assets-fonts-v1` Release。字体包缺失时，工作流会继续构建 Lite 离线 APK。

## 没有内置字体时

草书、篆书字体资源未放入仓库时，Git checkout 仍保持轻量。App 可使用内置楷书作释文；用户也可在应用设置中选择「导入自定义字体」，导入自己拥有的 TTF、OTF 或 WOFF2 字体。导入的自定义字体保存在本机，不需要将字体二进制提交到仓库。
