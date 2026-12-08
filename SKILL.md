---
name: heyang-social-workbench
description: 禾杨推流工坊 (Heyang Social CLI Workbench) — 抖音官方 CLI + 全网开源社媒 AI 运营工作台。采用 100% 原创「光影编辑室 · Lumina Press」暗/昼双境 + 3D 声画光波场 Canvas 舞台 + 开放式多模型 AI 算力路由（DeepSeek/OpenAI/通义/智谱/硅基流动/OpenRouter/New API/Ollama/本机 Magpie + 后台批跑防烧钱护栏）+ Ctrl+K 多轮 AI 创作副驾；支持 7 平台官方/开源 CLI 探针、抖音 2s/5s 留存三源复盘、3:4 图文工厂 (Gate 2 真 AI 批产 + 高清 PNG 导出)、5 平台真 AI 改写、真实评论导入与回复、知乎 00:00~07:00 维护窗避让与右豹 2h 回填、云盘工坊 (:43120) 挂链协同与洁净室 MV3 纯草稿箱桥接。
---

# 禾杨推流工坊 (Heyang Social CLI Workbench) Skill

> **版权声明**：`Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）`  
> **协议**：MIT ｜ **仓库**：`Merziller/heyang-social-workbench`  
> **官方联系**：微信 `Merziller` ｜ QQ `1411574209` ｜ 邮箱 `k26789228@gmail.com`

## 适用场景

当用户需要执行以下社媒运营与开源增长动作时触发本 Skill：
1. **开放式多模型 AI 算力管理 (`social_ai_providers_status` / `/api/ai/providers*`)**：查看或切换当前主模型（支持 DeepSeek / OpenAI / 通义千问 / 智谱 GLM / 硅基流动 / OpenRouter / New API / Ollama / 本机 Magpie / 自定义接口），AES-256-GCM 密文托管 API Key，支持一键探测 `/v1/models` 与连通测速。
2. **AI 创作副驾一键闭环 (`social_copilot_run` / `POST /api/copilot/chat`)**：支持多轮对话 `history[]` 上下文追问与 4 大快捷动作（抖音留存诊断、3:4 图文试跑卡、≥10GB 网盘大包安全口令卡、5 平台真 AI 草稿改写与预检），通过 SSE `stage_pulse` 实时驱动光影编辑室声波场舞台。
3. **抖音深度留存复盘与 AI 诊断**：导入官方 CLI/抖音创作者后台中文 CSV（含 BOM、引号逗号、`万/千` 计数、`%` 与时长）或样例数据，按最近作品 (`latest`) 或 2s 跳出最差 (`worst_2s`) 执行诊断，输出 3 版前 3 秒钩子、中段断层定位与评论 CTA。
4. **3:4 批量图文工厂 (Gate 2 真 AI 批产 + 高清 `900×1200` PNG 导出)**：先生成第 1 张试跑卡等待确认，批准 Gate 2 后由当前主模型一次性定制剩余 2~N 张差异化视角文案，前端原生 Canvas 一键导出真实高清 PNG 并支持随草稿箱推送给 MV3 扩展。
5. **知乎图文/盐言条漫推文与右豹 2h 防漏单闭环**：自动避让知乎 `00:00~07:00` 官方维护窗（同时输出 `in_maintenance_window` / `in_maintenance`），完成合规预检、草稿入箱与发布后 2 小时精准右豹作品回填提醒。
6. **网盘拉新挂链协同 (`:43120`) 与多渠道归因**：探测本机《禾杨云盘工坊》公开高转存合集（0 私密/本机路径泄漏），使用用户自定义落地页/社群配置生成夸克搜词与防屏蔽话术，并支持抖音 / B 站 / 小红书 / 知乎 / 闲鱼 / QQ 频道转化记账。
7. **跨平台真 AI 改写、安全分流与真实评论收割**：一鱼多吃真 AI 改写 5 平台文案；小红书 / 知乎 / B 站 / 公众号 / X (`x <-> x_twitter`) 走《Heyang Relay MV3》纯草稿预填；抖音智能分流官方 `douyin-open-cli` 或一键复制口播包保护主号；评论区支持真实粘贴导入 (`raw_text` / `comments[]`) 并由 AI 定制 3 版防折叠回复。

## 安全与成本硬铁律

- **公开版强锁草稿箱 (`social_draft_only` / `draft_only`)**：严禁向任何平台触发无人值守自动公开发布，任何 `auto_publish` / `experimental_semi_auto` 请求均返回 `403 DRAFT_ONLY_ENFORCED`；严禁向 MV3 派发抖音任务。
- **精准防烧钱护栏 (`auto_batch_free_only`)**：手动交互尊重用户亲选的主模型；后台无人值守批跑 (`execution_context = 'auto_batch'`) 在 `auto_batch_free_only = true` 时严格只允许本地/免费模型，杜绝静默扣费。
- **零明文凭据**：所有 API Key 与密钥经 AES-256-GCM 存入本地加密金库，0 明文回显，外发 Prompt 前自动二次抹除。

## MCP 工具清单（Stdio / `http://127.0.0.1:43131/mcp`，共 12 项）

| MCP 工具名 | 核心职责 |
| :--- | :--- |
| `social_ai_providers_status` | 查询当前开放式多模型算力配置、激活主模型、预设列表与工作台设置（0 明文密钥） |
| `social_copilot_run` | 小白「AI 创作副驾」统一实战入口（支持多轮 `history[]`、4 大快捷动作与自然中文意图） |
| `social_probe_and_sync_metrics` | 探测 7 平台 CLI 安装态并同步/导入抖音三源留存指标 |
| `social_diagnose_douyin_retention` | 抖音 2s/5s 留存 AI 诊断官（3 版钩子 + 断层 + CTA） |
| `social_dispatch_cross_platform` | 跨平台真 AI 5 平台改写、合规预检（含知乎维护窗）与安全分流草稿分发 |
| `social_capture_comment_leads` | 导入并评分高意向评论线索，生成 AI 定制合规防折叠回复草稿 |
| `social_generate_cards` | 生成 3:4 差异化图文首篇试跑卡（触发 Gate 2 审批） |
| `social_approve_gate2_cards` | 批准 Gate 2 后由 AI 批量定制剩余 3:4 去重卡片 |
| `social_netdisk_synergy` | 云盘 `:43120` 协同报告、自定义落地页口令卡与多渠道转化归因 |
| `social_run_agent_team` | 一键驱动多步 AI 推流全链路协同（自动遵循后台批跑防烧钱护栏） |
| `social_zhihu_preflight_and_backfill` | 知乎维护窗预检与右豹 2h 回填登记 |
| `social_relay_enqueue_draft` | 向 Heyang Relay MV3 入队纯草稿箱预填任务（支持小红书/知乎/B站/公众号/X） |

## 本地快速启动

```bash
# 启动「光影编辑室」Web 控制台 (:43130) 与 Streamable HTTP MCP (:43131/mcp)
node bin/heyang-social-cli.mjs --open

# 或以纯净 Stdio MCP 模式接入 Antigravity / Claude Code / Cursor
node bin/heyang-social-cli.mjs --mcp-stdio
```
