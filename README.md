# 草楷对比阅读器（CaoKai Reader）

> 让草书回到日常阅读里：读一段文字，认几个草字。

[![License: MIT](https://img.shields.io/badge/License-MIT-8a5a44.svg)](LICENSE)
[![CI](https://github.com/UniPeacher/caokai-reader/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/UniPeacher/caokai-reader/actions/workflows/ci.yml)
[![Build APK](https://github.com/UniPeacher/caokai-reader/actions/workflows/build-apk.yml/badge.svg?branch=main)](https://github.com/UniPeacher/caokai-reader/actions/workflows/build-apk.yml)
[![Latest Release](https://img.shields.io/github/v/release/UniPeacher/caokai-reader?label=latest%20release)](https://github.com/UniPeacher/caokai-reader/releases/latest)

## 核心理念

草楷对比阅读器把识读练习放进中文 EPUB 的日常阅读中。正文以草书呈现，轻点段落即可切换为楷书，或在旁注中查看楷书释文；遇到生字，长按单字进入放大精研，可对照草书、繁体楷书、峄山篆与诸家草书同字，并收录到生字本，供默识复习。

## 开箱即用 · 立即体验

### 在线体验（Web / iOS Safari / 电脑浏览器）

直接访问在线静态版：[https://unipeacher.github.io/caokai-reader/](https://unipeacher.github.io/caokai-reader/)

- **纯静态本地运行**：所有导入的 EPUB、阅读进度与生字本均保存在当前浏览器本机，不上传任何数据。
- **iOS / 移动端可安装为 PWA**：使用 Safari 或 Chrome 打开后点击「添加到主屏幕」，即可离线使用。

### Android 离线 APK

前往 [GitHub Releases 下载最新 APK](https://github.com/UniPeacher/caokai-reader/releases/latest)。

- **100% 本地离线运行、零云端服务、零网络权限、免登录免配置**。
- 预装三部公版古籍：《书谱》《古文名篇选》《唐宋诗词精粹》，安装后即可阅读。
- 可从本地导入任意无 DRM 的 `.epub` 电子书，也可在系统文件管理器、微信等应用中选择「用草楷阅读打开」直接导入。
- Android 独立包名：`com.unipeacher.caokaireader.local`。

首次安装后即可在书架中打开预装典籍。若下载的是 Lite 离线版，仍可在应用设置中导入自己拥有的字体文件。

## 功能一览

| 功能 | 用途 |
| --- | --- |
| 点按段落 | 在草书正文与楷书释文间还原切换，也可选择旁注释文 |
| 长按单字 | 放大精研草书、繁体楷书、峄山篆及诸家草书同字 |
| 生字本 | 收藏生字、默识自测，并从条目回跳原文 |
| 横排与竖排 | 在现代横排阅读与古卷式竖排之间切换 |
| 四套主题 | 素宣、仿古、玉版、松烟（支持跟随系统）；状态栏颜色随主题同步 |
| 草书字帖 | 9 家内置草书字帖；也可导入自定义 TTF、OTF、WOFF2 字体 |
| 屏幕常亮 | 阅读时保持屏幕常亮，减少频繁唤醒 |

## 操作速查

| 操作 | 效果 |
| --- | --- |
| 点按段落 | 切换该段草书与楷书释文 |
| 长按单字 | 打开单字精研与对照 |
| 单字精研中点按「生字」 | 收藏或取消收藏 |
| 生字本中点按条目 | 查看释读，并回到书中原文位置 |
| 阅读页打开设置 | 调整主题、横竖排、字体及屏幕常亮 |
| Android 系统返回键 | 返回上一层或关闭当前阅读面板 |

## 项目结构

这是一个 Web 前端与 Android 离线壳共置的 Monorepo。React + Vite 负责阅读界面、PWA 和 EPUB 处理；Android 使用原生 WebView 与 `WebViewAssetLoader` 从 APK 内的本地 assets 加载前端。

```text
caokai-reader/
├── .github/workflows/       # CI 与 Android APK 云端构建、发布
├── android/                 # Android WebView 离线壳与 Gradle 配置
│   └── app/src/main/assets/www/  # 构建生成的内嵌 Web 前端（忽略）
├── public/
│   ├── books/               # 公版典籍、目录与封面
│   └── fonts/               # 字体说明；第三方字体二进制不入库
├── scripts/                 # 手势测试与字体处理脚本
├── src/                     # React 阅读器、EPUB、字体和生字本逻辑
├── package.json
└── vite.config.ts
```

## 本地开发与自行构建

需要 Node.js 22。克隆仓库后，在项目根目录执行：

```bash
npm ci
npm run dev
```

常用命令：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Web 开发服务器 |
| `npm run test:gestures` | 运行阅读手势测试 |
| `npm run build` | 类型检查并构建 Web 静态站点/PWA 到 `dist/` |
| `npm run build:android` | 构建 Android WebView 使用的离线前端到 `android/app/src/main/assets/www/` |
| `npm run books` | 生成并校验内置公版书目录 |

编译 APK 还需要 JDK 17、Android SDK（API 35）与 Gradle 8.9：

```bash
npm ci
npm run books
npm run build:android
cd android
gradle assembleRelease --no-daemon
```

GitHub Actions 会在推送到 `main`、Pull Request 或手动触发时运行 CI；APK 工作流会构建离线 APK，并将其作为 Actions Artifact 提供下载。推送 `v*` 标签时，工作流还会创建 GitHub Release 并附上 APK。若没有可用的可选字体包，工作流会生成 Lite APK，用户仍可从应用中导入自己的字体。

## 字体与开源许可

- 项目代码采用 [MIT License](LICENSE)。
- 内置楷书「霞鹜文楷」采用 [SIL Open Font License 1.1](https://openfontlicense.org/)；其字体文件由 npm 依赖提供。
- 预装典籍均为公版古籍。
- 为尊重第三方字体原作者版权并保持 Git 仓库轻量，第三方草书、篆书字体二进制不提交至源码树。开发者可参阅 [`public/fonts/README.md`](public/fonts/README.md)，自行放入有权使用的字体，并使用仓库中的脚本生成分片及竖排度量修正资源。
- 普通用户可在 App 设置页导入个人拥有的 `.ttf`、`.otf` 或 `.woff2` 草书字体。

欢迎提交问题、改进建议与代码贡献。
