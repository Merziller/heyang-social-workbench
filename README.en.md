# Heyang Social CLI Workbench (`禾杨推流工坊`)

> **Official Douyin CLI + Cross-Platform Open-Source AI Social Operations Workbench**  
> Zero Runtime Dependencies · 100% Original "Lumina Press" Editorial Studio (Obsidian Ink Dark / Warm Editorial Light) · 3D Sculptural Wavefield Canvas · Open Multi-Model AI Router (10 Presets + Background Cost Guard) · Slide-Over Multi-Turn AI Copilot (`Ctrl+K`) · Douyin 2s/5s Retention Diagnostics · 3:4 Card Factory (Gate 2 Real AI Batch + HD `900×1200` PNG Export) · Zhihu Maintenance Guard & Youbao 2h Backfill · Clean-Room MV3 Draft-Only Extension · Dual-Mode MCP Server (12 Tools)

[![License: MIT](https://img.shields.io/badge/License-MIT-C85A26.svg)](./LICENSE)
[![Node.js >= 22.13](https://img.shields.io/badge/Node.js-%3E%3D22.13-E8874A.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0%20External-1E6B5C.svg)](./package.json)
[![Draft Only Enforced](https://img.shields.io/badge/Safety-draft__only%20Hard--Locked-B93822.svg)](#security--cost-control-invariants)

[中文文档](./README.md) · [Agent Skill](./SKILL.md) · [Third-Party Notice](./NOTICE)

---

## Highlights

- **Zero External Runtime Dependencies**: Built purely on native `Node.js >= 22.13` ESM, built-in `node:sqlite` (WAL mode), `node:http`, `node:crypto` (AES-256-GCM), and `child_process.execFile(..., { shell: false })`. No `npm install` bloat.
- **100% Original "Lumina Press" Studio UI (Obsidian Ink Dark & Warm Editorial Light)**:
  - Left 76px vertical icon rail (`Overview / Analytics / Studio / Drafts / AI Compute`, adaptive bottom bar on mobile) + slim 52px top status bar + spacious 90% main canvas;
  - Asymmetric editorial Hero with an interactive 60fps 3D isometric **Lumina Wavefield** Canvas stage on the overview page, and zero banner clutter on deep work pages;
  - Global slide-over **AI Copilot Drawer (`Ctrl+K`)** with multi-turn `history[]` memory (last 8 turns), quick workflow actions, and live SSE `stage_pulse`.
- **Open Multi-Model AI Compute Router (`server/ai/model-router.mjs`)**:
  - 10 one-click provider presets: **DeepSeek / OpenAI / Qwen (DashScope) / Zhipu GLM / SiliconFlow / OpenRouter / New API (One API) / Ollama / Local Magpie / Custom OpenAI-compatible**;
  - Live `/v1/models` probing, latency connectivity tests, and AES-256-GCM encrypted API key storage (zero plaintext echo, zero prompt injection);
  - **Smart Cost Guard (`auto_batch_free_only`)**: interactive clicks always respect your chosen active model; unattended `auto_batch` jobs block paid providers by default and only run on free/local models.
- **Douyin 3-Source Retention Analytics & Real AI Diagnostician**: Ingest official `douyin-open-cli` stats, real Chinese creator-center CSV exports (UTF-8 BOM, quoted commas, `%`, `万`/`千` units, `mm:ss` duration), or one-click sample datasets. Diagnoses the latest video by default (`pick_mode: 'latest'` or `'worst_2s'`) using your active AI model with local rule-engine fallback.
- **3:4 Visual Card Factory with Real AI Gate 2 Batch & HD PNG Export**: Pauses after Card #1 for human Gate 2 approval, then calls your active AI model in one shot to generate customized, non-repetitive Cards #2..N; renders clean `900×1200` vector SVGs that export directly to crisp `.png` files via browser Canvas and attach automatically when queuing drafts to MV3.
- **Real 5-Platform AI Reshaping, Real Comment Import & Safe Platform Routing**:
  - `POST /api/publish/preflight` calls your active AI model to craft native copy across Douyin, Xiaohongshu, Zhihu, Bilibili, and X;
  - `POST /api/comments/sync` imports pasted real comments (`raw_text` or `comments[]`, sample only when `use_sample: true`) and generates 3 tailored, anti-collapse AI reply drafts;
  - **Clean-Room `Heyang Relay MV3` Bridge**: supports 5 web-editor platforms (`xiaohongshu`, `zhihu`, `bilibili`, `wechat_mp`, `x` / `x_twitter`) under permanent `social_draft_only` / `draft_only` lock (`HTTP 403 DRAFT_ONLY_ENFORCED` on any publish bypass). Douyin is never pushed to browser extension injection—routed safely to `douyin-open-cli` or a one-click copy pack.
- **Dual-Mode MCP Server (12 Tools)**: Native Stdio (`--mcp-stdio`) and Streamable HTTP (`http://127.0.0.1:43131/mcp`) ready for Antigravity, Claude Code, Codex, and Cursor—including `social_copilot_run` and `social_ai_providers_status`.

---

## Quick Start (30 Seconds, No `npm install` Needed)

```bash
git clone https://github.com/Merziller/heyang-social-workbench.git
cd heyang-social-workbench

# 1. Check Node runtime & 7 platform CLIs
node scripts/bootstrap-deps.mjs --check

# 2. Launch Web UI (:43130) & Streamable HTTP MCP (:43131/mcp)
node bin/heyang-social-cli.mjs --open
```

Supports `SOCIAL_PORT` / `PORT`, `SOCIAL_HOST` / `HOST`, and `SOCIAL_MCP_PORT` / `MCP_PORT`. On Windows, double-click `start-workbench.bat` (pure ASCII + CRLF, auto-detects bundled portable Node runtime if packaged).

---

## MCP Integration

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

### Exposed MCP Tools (12 Total)
- `social_ai_providers_status` — Inspect active AI provider, configured models (0 plaintext keys), presets & settings
- `social_copilot_run` — Unified AI Copilot (`diagnose_latest`, `create_cards`, `pick_pan_guide`, `prepare_draft`, `chat` with `history[]`)
- `social_probe_and_sync_metrics` — Probe 7 platform CLIs & import/sync Douyin retention metrics
- `social_diagnose_douyin_retention` — Retention diagnosis (3 hooks + drop-off + CTA)
- `social_dispatch_cross_platform` — Compliance preflight (incl. Zhihu 00:00–07:00 maintenance guard) & draft dispatch
- `social_capture_comment_leads` — Import/score high-intent comment leads & generate compliant AI reply drafts
- `social_generate_cards` & `social_approve_gate2_cards` — 3:4 dedup card factory with Gate 2 AI batch generation
- `social_netdisk_synergy` — Local Pan Workbench (`:43120`) synergy, customizable safe guide cards & multi-platform attribution ledger
- `social_run_agent_team` — Run multi-step AI pipeline or individual stages
- `social_zhihu_preflight_and_backfill` — Zhihu preflight & Youbao 2h backfill deadline tracker
- `social_relay_enqueue_draft` — Queue `draft_only` prefill tasks to `Heyang Relay MV3`

---

## Security & Cost-Control Invariants

| Invariant | Enforcement |
| :--- | :--- |
| Public Draft-Only Lock | `server_mode = "social_draft_only"`, `safety_lock = "draft_only"`; any auto-publish request fails with `403 DRAFT_ONLY_ENFORCED`; Douyin never queued to browser extension |
| Smart Background Cost Guard | Interactive clicks use your active model; unattended `auto_batch` jobs enforce `auto_batch_free_only = true` by default to prevent silent paid spend |
| Zero Plaintext Secrets | AES-256-GCM encrypted SQLite vault (`server/vault.mjs`); APIs return masked previews only and redact values before LLM prompts |
| Release Hygiene Gate | `npm run guard` (`scripts/release-guard.mjs`) blocks leaked secrets, personal paths, local DBs, and non-ASCII `.bat` files |

---

## Verification

```bash
npm test                                       # Native node --test backend suite
node --test ./extension/tests/extension.test.mjs  # Clean-room MV3 extension suite
npm run guard                                  # Release security & compliance scanner
npm run build:portable                         # Build Win64 portable green ZIP into dist-release/
```

---

## License & Contact

- **License**: [MIT](./LICENSE)
- **Copyright**: `Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）`
- **Contact**: WeChat `Merziller` | QQ `1411574209` | Email `k26789228@gmail.com`
- **GitHub**: `https://github.com/Merziller/heyang-social-workbench`
