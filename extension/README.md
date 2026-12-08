# Heyang Relay MV3（禾杨星桥插件）

> **Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）**  
> **License**: MIT ｜ **100% Clean-Room 独立洁净室原创**

面向 Chrome、Edge 及 VirtualBrowser 2.4.0 (Chromium 155) 的轻量级 Manifest V3 本地回环草稿桥接扩展，统一服务公开开源的 **《禾杨推流工坊》(`:43130`)** 与私有 **《矩阵中枢》(`:47800`)**。

## 核心特性

1. **双模代码级安全硬锁 (`lib/safety-guard.js`)**：
   - **模式 1 · `social_draft_only`（默认，连接 `:43130`）**：不可绕过草稿安全态。仅允许预填标题、正文、配图、话题与点击“存草稿”按钮，代码层与 DOM 点击层双重拦截一切“发布/投稿/发推”指令并返回 `SAFETY_LOCK_DRAFT_ONLY`。
   - **模式 2 · `matrix_pool`（连接 `:47800`）**：按 `window_id` + `client_id` + `account_id` 严格多窗隔离互不踢号；默认仍是 `draft_only`，仅在服务端与本窗口双重显式授权 `experimental_semi_auto` 时才允许受控确认勾选流。
   - **回环网络铁律**：仅允许请求 `http://127.0.0.1:<port>` 与 `http://localhost:<port>`（配合 `--proxy-bypass-list=<-loopback>;127.0.0.1;localhost` 绕过 SK5 代理）。
2. **拟人化内容注入引擎 (`lib/humanizer.js`)**：
   - 随机节拍分块键入 + 分段粘贴回退 + 平滑滚屏 + React / ProseMirror / Draft.js / Quill 原生输入事件派发 + Base64 → Blob → File → DataTransfer 图片注入 + `#` 话题联想下拉选词。
3. **5 大创作平台防御性适配 (`content/platforms/`)**：
   - 小红书 (`creator.xiaohongshu.com`) & 海外 RedNote (`www.rednote.com` / `rednote.com`)
   - 知乎专栏 & 创作中心 (`zhuanlan.zhihu.com`, `www.zhihu.com/creator`)
   - 微信公众号草稿箱 (`mp.weixin.qq.com`)
   - X / Twitter 发帖框 (`x.com`, `twitter.com`)
   - B 站创作中心 (`member.bilibili.com`)

## 安装与开发命令

- 浏览器加载：打开 `chrome://extensions`（或 `edge://extensions`）→ 开启开发者模式 → 加载已解压的扩展程序 → 选择本目录。
- 命令行加载：`--load-extension="E:\禾杨推流工坊\extension"`（矩阵中枢使用同步副本 `E:\号池工作台\nexus-matrix\apps\extension`）。
- 同步至矩阵中枢：`npm run sync:nexus`
- 运行自动化测试：`npm test`
