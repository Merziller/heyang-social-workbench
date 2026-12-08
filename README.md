# 禾杨推流工坊 (Heyang Social CLI Workbench)

> **抖音官方 CLI + 全网开源社媒 AI 运营工作台**  
> 零重型依赖 · 100% 原创「光影编辑室 · Lumina Press」暗/昼双境 · 3D 声画光波场 Canvas 舞台 · 开放式多模型 AI 算力路由（10 套一键预设 + 后台批跑防烧钱护栏）· 悬浮多轮 AI 创作副驾 (`Ctrl+K`) · 抖音 2s/5s 留存三源诊断 · 3:4 图文工厂 (Gate 2 真 AI 批产 + 高清 PNG 导出) · 知乎右豹 2h 防漏单闭环 · 网盘拉新挂链协同 · 洁净室 MV3 纯草稿箱扩展 · 双模 MCP Server (12 工具)

[![License: MIT](https://img.shields.io/badge/License-MIT-C85A26.svg)](./LICENSE)
[![Node.js >= 22.13](https://img.shields.io/badge/Node.js-%3E%3D22.13-E8874A.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0%20External-1E6B5C.svg)](./package.json)
[![Safety Lock: Draft Only](https://img.shields.io/badge/Public%20Safety-draft__only%20Enforced-B93822.svg)](#安全与精准防烧钱铁律)
[![MCP Ready](https://img.shields.io/badge/MCP-Stdio%20%2B%20Streamable%20HTTP-C9A46C.svg)](#ai-agent-与-mcp-即插即用)

[English README](./README.en.md) · [SKILL 说明书](./SKILL.md) · [开源致谢](./NOTICE)

---

## 为什么做《禾杨推流工坊》？

传统多平台运营脚本大多依赖脆弱的页面逆向爬虫或无人值守自动硬发，**极易触发风控限流甚至封号**；而市面上的商业 SaaS 既昂贵又封闭，界面堆砌杂乱指标与技术黑话，普通创作者上手门槛极高。

**《禾杨推流工坊》** 坚持「**官方 CLI 优先 + 零重型依赖 + 开放式多模型路由 + 纯草稿箱护号 + 光影编辑室高定体验**」五大工程信条：

1. **100% 原创「光影编辑室 · Lumina Press」（暗夜纸墨 / 暖宣编辑桌双境）**：
   - 采用左侧 76px 极简纵轨导航（`总览 / 复盘 / 制片 / 草稿 / 算力`，移动端优雅切换底部导航）+ 顶部 52px 轻状态条 + 90% 宽阔无遮挡主画布；
   - 首页非对称杂志级 Hero 右侧内置雕塑级 60fps Canvas 2D **「声画光波场 · Lumina Wavefield」**（3D 等距琥珀铜金立体波浪网格 + 动态留存声波光柱，支持鼠标物理波纹、SSE 实时联动与离屏休眠），切至业务页零横幅遮挡；
   - 全局滑出式 **「AI 创作副驾抽屉」(`Ctrl+K`)** 支持多轮上下文追问（最近 8 轮 `history[]`）与 4 个一键实战动作，零外部 CDN、全站 0 程序员黑话。
2. **开放式多模型 AI 算力路由 (`server/ai/model-router.mjs`)**：
   - 彻底打破单一免费池局限！内置 **10 套一键预设模板**：**DeepSeek / OpenAI / 通义千问 (阿里云百炼) / 智谱 GLM / 硅基流动 / OpenRouter / New API (One API) 中转站 / Ollama 本机 / 本机 Magpie / 自定义 OpenAI 兼容接口**；
   - 支持一键实时拉取远程/本机 `/v1/models` 模型列表、一键实测连通与延迟、AES-256-GCM 密文托管 API Key（0 明文回显、0 进日志、0 进 Prompt）；
   - **精准防烧钱机制**：手动交互始终尊重你亲选的当前激活主模型（强模型想用就用，绝不瞎拦）；后台无人值守批跑 (`execution_context='auto_batch'`) 默认开启 **`auto_batch_free_only = true`**，严格只允许本地/免费模型，杜绝静默扣费！
3. **抖音 2 秒跳出 / 5 秒留存三源复盘与真 AI 诊断官**：
   - 支持官方 `douyin-open-cli` + 抖音创作者后台中文 CSV 拖拽（自动兼容 UTF-8 BOM、引号逗号、`%`、`万/千` 计数与 `mm:ss` 时长）+ 一键样例体验，秒级绘制观众逐秒衰减曲线与流量池阶梯（`500 → 3,000 → 10,000 → 10W+`）；
   - 支持按最新作品 (`latest`) 或 2s 跳出最差作品 (`worst_2s`) 触发当前主模型深度诊断，产出 3 版前 3 秒钩子、中段断层定位与评论区转化话术，并可一键带入 3:4 制片。
4. **3:4 图文制片厂（Gate 2 真 AI 批产 + 高清 `900×1200` PNG 导出）**：
   - 先生成第 1 张试跑预览卡等待确认，批准 Gate 2 后**真实调用当前主模型一次性定制剩余 2~N 张差异化视角、标题、副标题、干货要点与 CTA**（彻底告别固定套话）；
   - 内置零外部依赖 `900×1200` 矢量排版，前端原生 Canvas 一键导出真实高清 `.png` 图片（可直接上传小红书/抖音/知乎），点击「送草稿箱」自动携带真实 PNG 附图队列预填！
5. **一鱼多吃真 AI 5 平台改写 + 评论线索真实导入 + 智能平台分流**：
   - `POST /api/publish/preflight` 真实调用当前主模型一次性生成抖音 / 小红书 / 知乎 / B 站 / X 五套原生语感文案；
   - 评论收割台支持粘贴真实评论文本（支持 `用户名：内容` / `@用户名 内容` / 逐行文本）与显式样例体验区分，并由当前主模型量身定制 3 版防折叠合规回复；
   - **主号安全分流**：小红书 / 知乎 / B 站 / 公众号 (`wechat_mp`) / X (`x <-> x_twitter` 自动互通) 走洁净室《禾杨星桥》MV3 扩展纯草稿预填；**抖音绝不强塞浏览器插件**，而是智能走 `douyin-open-cli` 官方预检或一键复制完整口播/口令包护号！
6. **知乎盐言/条漫 + 右豹 2 小时防漏单 + 网盘拉新多渠道归因 (`:43120`)**：
   - 内置知乎 `00:00~07:00` 维护窗精准检测与发布后 2 小时右豹作品回填倒计时；
   - 1500ms 探测本机《禾杨云盘工坊》公开 ≥10GB 高转存大包（0 私密/本机路径泄漏，离线优雅降级），支持自定义落地页、社群入口与品牌署名，支持抖音 / B 站 / 小红书 / 知乎 / 闲鱼 / QQ 频道多渠道转化记账！

---

## 核心架构一览

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  「光影编辑室 · Lumina Press」Web 控制台 (http://127.0.0.1:43130) · 0 CDN   │
│  左轨 5 入口：总览 / 复盘 / 制片 / 草稿 / 算力  │  暗夜纸墨 / 暖宣编辑桌双境 │
│  Hero 3D 声画光波场 Canvas  │  高清 900×1200 PNG 导出  │  Ctrl+K 多轮 AI 副驾 │
└───────────────────────────────┬───────────────────────────────┬────────────┘
                                │ HTTP Dual Prefix              │ SSE /api/events
                                │ /api/* === /api/social-workbench/*
┌───────────────────────────────▼───────────────────────────────▼────────────┐
│  零依赖原生 Node >= 22.13 ESM 后端 (0 External Dependencies)                 │
│  ├── node:sqlite (WAL 极简表 + ai_providers / app_settings)                 │
│  ├── 开放式多模型路由 (10 套预设 + AES-256-GCM 密文金库 + 后台批跑防烧钱护栏)  │
│  ├── 7 平台 CLI 探针 + 微信公众号/X 别名归一化 + 抖音安全分流                │
│  ├── 多轮 AI 创作副驾 (/api/copilot/chat) + 云盘工坊 (:43120) 实时协同        │
│  └── Heyang Relay MV3 桥接 (/api/relay/* · 硬锁 403 DRAFT_ONLY_ENFORCED)   │
└───────────────┬───────────────────────────────────────────┬────────────────┘
                │ Stdio & Streamable HTTP (:43131/mcp)      │ Loopback Poll
                ▼                                           ▼
  Antigravity / Claude Code / Cursor / DSH       Heyang Relay MV3 (extension/)
```

---

## 30 秒极速上手

### 方式 1：源码零依赖运行（Node.js >= 22.13，无需 `npm install`！）

```bash
git clone https://github.com/Merziller/heyang-social-workbench.git
cd heyang-social-workbench

# 1. 一键环境与 7 平台 CLI 体检
node scripts/bootstrap-deps.mjs --check

# 2. 启动 Web 控制台 (:43130) + Streamable HTTP MCP (:43131/mcp) 并自动打开浏览器
node bin/heyang-social-cli.mjs --open
```

支持通过 `SOCIAL_PORT` / `PORT`、`SOCIAL_HOST` / `HOST`、`SOCIAL_MCP_PORT` / `MCP_PORT` 灵活覆盖绑定地址与端口。

### 方式 2：Windows 免安装全内置绿色版

解压 `禾杨推流工坊_v1.0.0_Win64全内置免安装绿色版.zip` 后，直接双击：
- **`start-workbench.bat`**：内置便携 Node.js，零环境依赖启动工作台并自动打开 `http://127.0.0.1:43130`
- **`bootstrap-env.bat`**：一键体检 7 平台官方/开源 CLI 安装态

### 方式 3：加载洁净室浏览器扩展 (`extension/`)

1. 打开 Chrome / Edge 地址栏输入 `chrome://extensions`（或 `edge://extensions`），开启「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择仓库内的 `extension/` 目录。
3. 确认扩展弹窗连接地址为 `http://127.0.0.1:43130`，即可在小红书 / 知乎 / 公众号 / X / B 站创作页一键安全预填草稿箱（含高清 PNG 附图）。

---

## AI Agent 与 MCP 即插即用

本工作台原生兼容 **Antigravity (AGY)、Claude Code、Codex、Cursor、DSH**，内置 **12 项**即插即用工具（含一键副驾 `social_copilot_run` 与算力状态查询 `social_ai_providers_status`）：

### Stdio 模式配置（`.mcp.json`）

```json
{
  "mcpServers": {
    "heyang-social-workbench": {
      "command": "node",
      "args": ["./bin/heyang-social-cli.mjs", "--mcp-stdio"]
    }
  }
}
```

### Streamable HTTP 模式

启动主服务后，MCP 端点自动监听于 `http://127.0.0.1:43131/mcp`（健康探测：`GET http://127.0.0.1:43131/health`）。

---

## 安全与精准防烧钱铁律

1. **草稿箱硬锁 (`social_draft_only` / `draft_only`)**：公开版服务端与扩展双侧代码硬锁纯草稿预填；任何携带 `auto_publish`、`experimental_semi_auto` 或立即发布字段的请求均返回 `HTTP 403 DRAFT_ONLY_ENFORCED`；抖音通道严拒塞入浏览器插件，保护主号安全。
2. **精准防烧钱护栏 (`auto_batch_free_only`)**：手动交互随心调用你在「算力」中心亲选的 DeepSeek / OpenAI / 通义 / 智谱 / New API / Ollama / Magpie 任意强模型；无人值守后台批跑 (`auto_batch`) 默认开启「仅用本地/免费模型」拦截收费供应商，避免静默烧额；离线自动优雅降级本地引擎。
3. **AES-256-GCM 凭据隔离仓**：所有 AI API Key 与外部凭据密文落盘，HTTP API 与 MCP 仅返回脱敏掩码，并在外发 Prompt 前自动二次抹除。
4. **开源发版门禁 (`npm run guard`)**：内置 `scripts/release-guard.mjs` 扫描密钥、个人路径、本地数据库与批处理脚本编码。

---

## 本地测试与构建

```bash
# 运行全量自动化测试（零外部依赖，使用 Node 内置 test runner）
npm test
node --test ./extension/tests/extension.test.mjs

# 运行开源发版安全门禁检查
npm run guard

# 构建 Win64 全内置免安装绿色包至 dist-release/
npm run build:portable
```

---

## 版权声明与商业合作

- **开源协议**：[MIT License](./LICENSE)
- **版权归属**：`Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）`
- **官方联系**：微信 `Merziller` ｜ QQ `1411574209` ｜ 邮箱 `k26789228@gmail.com`
- **生态联动**：默认聚合搜盘门户 `https://so.heyangai.com`（支持在设置中自定义为你的落地页）｜ 开源交流 QQ 群 `1126222569`

欢迎 Star、Fork、提交 PR，或联系工作室探讨 AI 工作流定制与开源生态合作！
