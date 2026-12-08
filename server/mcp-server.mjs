/**
 * 禾杨推流工坊 · 双模 MCP Server (Stdio + Streamable HTTP :43131/mcp)
 * 零第三方依赖纯原生 JSON-RPC 2.0 实现，兼容 Antigravity / Claude Code / Codex / Cursor / DSH。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import http from 'node:http'
import readline from 'node:readline'
import { getAppSettings, listAiProviders } from './ai/model-router.mjs'
import { diagnoseDouyinRetention } from './analytics/ai-diagnostician.mjs'
import { getDouyinOverview, importDouyinPayload } from './analytics/douyin-retention.mjs'
import { approveAtelierGate2, generateAtelierBatch } from './atelier/card-factory.mjs'
import { APP_NAME_EN, APP_VERSION, SECURITY_INVARIANTS } from './config.mjs'
import { runCopilotChat } from './copilot/copilot-service.mjs'
import { createAppRuntime } from './runtime.mjs'
import {
  dispatchContent,
  listCommentLeads,
  preflightContent,
  recordYoubaoBackfill,
  syncCommentLeads,
} from './services/content-service.mjs'
import { generateSafeGuideCard, getNetdiskSynergyReport, recordAttribution } from './synergy/netdisk-synergy.mjs'

export const MCP_PROTOCOL_VERSION = '2025-03-26'

export const MCP_TOOLS = [
  {
    name: 'social_probe_and_sync_metrics',
    description: '探测 7 大平台官方/开源 CLI 安装态并同步或导入抖音三源留存指标（支持 use_sample 一键载入样例数据）。',
    inputSchema: {
      type: 'object',
      properties: {
        force_probe: { type: 'boolean', description: '是否强制重新探测本机 CLI' },
        use_sample: { type: 'boolean', description: '是否导入高拟真抖音样例数据集' },
        csv_text: { type: 'string', description: '可选抖音创作者后台导出 CSV 文本' },
      },
    },
  },
  {
    name: 'social_diagnose_douyin_retention',
    description: '抖音 2s 跳出率 / 5s 留存率 / 流量池阶梯免费 AI 诊断官（硬锁 allow_paid_fallback=false，输出 3 版开场钩子 + 断层定位 + 评论 CTA）。',
    inputSchema: {
      type: 'object',
      properties: {
        metric_id: { type: 'string', description: '指定作品指标 ID（留空自动挑最需优化作品）' },
        skip_magpie: { type: 'boolean', description: '是否跳过 Magpie 直接走本地规则诊断' },
      },
    },
  },
  {
    name: 'social_dispatch_cross_platform',
    description: '跨平台合规预检（含知乎 00:00-07:00 维护窗避让）与草稿箱安全分发（公开版强锁 draft_only，禁止自动硬发）。',
    inputSchema: {
      type: 'object',
      required: ['platform', 'title'],
      properties: {
        platform: { type: 'string', enum: ['douyin', 'zhihu', 'x', 'github', 'bilibili', 'xiaohongshu', 'kuaishou'] },
        title: { type: 'string' },
        body: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        mode: { type: 'string', enum: ['preview_gate', 'auto_draft'] },
        preview_gate_token: { type: 'string' },
        idempotency_key: { type: 'string' },
        youbao_keyword: { type: 'string' },
        push_to_relay: { type: 'boolean' },
      },
    },
  },
  {
    name: 'social_capture_comment_leads',
    description: '同步并评分多平台高意向评论线索（求链接/求工具/盐言书名/商业合作），自动生成合规防折叠回复草稿。',
    inputSchema: {
      type: 'object',
      properties: {
        sync_sample: { type: 'boolean', description: '是否同步样例/最新评论' },
        min_score: { type: 'number', description: '最低意向分过滤（默认 0）' },
      },
    },
  },
  {
    name: 'social_generate_cards',
    description: '开放式多模型 3 模式图文卡片工厂（支持 ai_magazine 杂志大片 / ai_pure 纯 AI 配图 / template_card 极速矢量卡，强制 Gate 2 首篇试跑审批制，恒定 allow_paid_fallback=false）。',
    inputSchema: {
      type: 'object',
      required: ['topic'],
      properties: {
        topic: { type: 'string', description: '图文主题' },
        count: { type: 'number', description: '计划总篇数（1-8，默认 4）' },
        platform_target: { type: 'string', description: '目标平台（默认 xiaohongshu）' },
        render_mode: { type: 'string', enum: ['ai_magazine', 'ai_pure', 'template_card'], description: '制片模式（默认 ai_magazine）' },
        aspect_ratio: { type: 'string', enum: ['3:4', '1:1', '16:9'], description: '画幅比例（默认 3:4）' },
        image_style: { type: 'string', enum: ['editorial_photo', 'modern_illustration', 'minimal_3d', 'guofeng_art', 'comic_cel'], description: '生图视觉风格' },
        custom_image_prompt: { type: 'string', description: '可选自定义画面描述' },
        image_provider_id: { type: 'string', description: '可选指定生图供应商 ID' },
        image_model_id: { type: 'string', description: '可选指定生图模型 ID' },
      },
    },
  },
  {
    name: 'social_approve_gate2_cards',
    description: '批准或驳回 3:4 图文工厂 Gate 2 首篇试跑门禁；批准后自动批产剩余差异化去重卡片。',
    inputSchema: {
      type: 'object',
      properties: {
        batch_id: { type: 'string' },
        approve: { type: 'boolean' },
      },
    },
  },
  {
    name: 'social_netdisk_synergy',
    description: '探测本机《禾杨云盘工坊 :43120》高转存合集，生成夸克 3-5 字搜词 / 百度中文口令 / so.heyangai.com 安全引导卡，或记录转化归因。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['report', 'generate_guide', 'record_attribution'] },
        package_title: { type: 'string' },
        quark_keyword: { type: 'string' },
        platform: { type: 'string' },
        content_title: { type: 'string' },
        clicks: { type: 'number' },
        transfers: { type: 'number' },
        github_stars_delta: { type: 'number' },
      },
    },
  },
  {
    name: 'social_run_agent_team',
    description: '触发 6 席 AI Agent 推流战队全链路协同（radar → diagnostic → atelier → sentinel → dispatch → synergy）或指定单席执行。',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', enum: ['all', 'radar', 'diagnostic', 'atelier', 'sentinel', 'dispatch', 'synergy'] },
        topic: { type: 'string' },
        fast_mode: { type: 'boolean' },
      },
    },
  },
  {
    name: 'social_zhihu_preflight_and_backfill',
    description: '知乎盐言/条漫 00:00-07:00 维护窗避让预检，或记录发布后 2 小时内右豹作品回填防漏单。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['preflight', 'backfill'] },
        title: { type: 'string' },
        body: { type: 'string' },
        youbao_keyword: { type: 'string' },
        job_id: { type: 'string' },
        external_url: { type: 'string' },
      },
    },
  },
  {
    name: 'social_relay_enqueue_draft',
    description: '向共用洁净室扩展《Heyang Relay MV3》入队草稿箱预填任务（硬锁 draft_only，严禁自动点击发布）。',
    inputSchema: {
      type: 'object',
      required: ['platform', 'title'],
      properties: {
        platform: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        target_window_id: { type: 'string' },
      },
    },
  },
  {
    name: 'social_copilot_run',
    description: '小白「AI 创作副驾」统一实战入口（支持 diagnose_latest / create_cards / pick_pan_guide / prepare_draft / chat、多轮 history 上下文与当前主模型路由）。',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: '自然中文指令或运营问题' },
        action: { type: 'string', enum: ['diagnose_latest', 'create_cards', 'pick_pan_guide', 'prepare_draft', 'chat'] },
        topic: { type: 'string', description: '可选主题' },
        platform: { type: 'string', description: '可选目标平台' },
        history: {
          type: 'array',
          description: '可选多轮对话历史 [{ role: "user"|"assistant", content }]',
          items: { type: 'object' },
        },
        context: { type: 'object', description: '可选上下文对象' },
      },
    },
  },
  {
    name: 'social_ai_providers_status',
    description: '查询当前开放式多模型 AI 算力路由状态：已配置供应商（0 明文 API Key）、当前激活主模型、预设模板列表及后台批跑省钱设置。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
]

export class SocialMcpEngine {
  constructor(runtime) {
    this.runtime = runtime
  }

  async executeTool(name, args = {}) {
    const { db, registry, sseBus, config, vault, relayService, orchestrator, fetchFn } = this.runtime
    switch (name) {
      case 'social_probe_and_sync_metrics': {
        const adapters = await registry.probeAll({ force: Boolean(args.force_probe) })
        let imported = null
        if (args.use_sample || args.csv_text) {
          imported = importDouyinPayload(db, args)
        }
        const overview = getDouyinOverview(db, { limit: 15 })
        return { adapters, imported, douyin_overview: overview }
      }
      case 'social_diagnose_douyin_retention': {
        return diagnoseDouyinRetention(db, args, { config, vault, fetchFn })
      }
      case 'social_dispatch_cross_platform': {
        if (!args.preview_gate_token && args.mode !== 'auto_draft') {
          const pre = await preflightContent(registry, args, { runtime: this.runtime })
          return {
            stage: 'preflight_only',
            message: '已生成预检预览包，请主理人核对后携带 preview_gate_token 再次调用完成草稿分发',
            preflight: pre,
          }
        }
        return dispatchContent(db, registry, args, { sseBus, relayService })
      }
      case 'social_capture_comment_leads': {
        let syncResult = null
        if (args.raw_text || (Array.isArray(args.comments) && args.comments.length > 0)) {
          syncResult = syncCommentLeads(db, args, { sseBus, config })
        } else if (args.use_sample === true || args.sync_sample === true) {
          syncResult = syncCommentLeads(db, { use_sample: true }, { sseBus, config })
        }
        const leads = listCommentLeads(db, { minScore: Number(args.min_score || 0) })
        return { sync: syncResult, total: leads.length, leads }
      }
      case 'social_generate_cards': {
        return generateAtelierBatch(db, args, { sseBus, config, vault, fetchFn })
      }
      case 'social_approve_gate2_cards': {
        return approveAtelierGate2(db, args, { sseBus, config, vault, fetchFn })
      }
      case 'social_netdisk_synergy': {
        const action = String(args.action || 'report')
        if (action === 'generate_guide') {
          return generateSafeGuideCard(args, { config, db })
        }
        if (action === 'record_attribution') {
          return recordAttribution(db, args)
        }
        return getNetdiskSynergyReport(db, { config, fetchFn })
      }
      case 'social_run_agent_team': {
        return orchestrator.dispatch({ ...args, trigger_type: 'mcp' })
      }
      case 'social_zhihu_preflight_and_backfill': {
        if (args.action === 'backfill') {
          return recordYoubaoBackfill(db, args, { sseBus })
        }
        return preflightContent(registry, { ...args, platform: 'zhihu' }, { runtime: this.runtime })
      }
      case 'social_relay_enqueue_draft': {
        return relayService.enqueueTask(args)
      }
      case 'social_copilot_run': {
        return runCopilotChat(this.runtime, args)
      }
      case 'social_ai_providers_status': {
        const status = listAiProviders(db, { config })
        const settings = getAppSettings(db, config)
        return { ...status, settings }
      }
      default: {
        const err = new Error(`Unknown MCP tool: ${name}`)
        err.rpcCode = -32601
        throw err
      }
    }
  }

  async handleJsonRpc(msg) {
    if (!msg || typeof msg !== 'object') {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      }
    }

    const { id = null, method, params = {} } = msg

    // 通知类消息无需响应体
    if (method === 'notifications/initialized') {
      return null
    }

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
            },
            serverInfo: {
              name: 'heyang-social-workbench',
              title: APP_NAME_EN,
              version: APP_VERSION,
            },
            instructions: 'Heyang Social CLI Workbench MCP Server. Public edition enforces draft_only and allow_paid_fallback=false.',
          },
        }
      }

      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: { ok: true, server_mode: SECURITY_INVARIANTS.SERVER_MODE } }
      }

      if (method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: { tools: MCP_TOOLS },
        }
      }

      if (method === 'tools/call') {
        const toolName = String(params?.name || '')
        const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
        const result = await this.executeTool(toolName, toolArgs)
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(result, null, 2),
              },
            ],
            structuredContent: result,
            isError: false,
          },
        }
      }

      if (method === 'resources/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: 'heyang-social://overview',
                name: 'Workbench Overview Snapshot',
                mimeType: 'application/json',
              },
              {
                uri: 'heyang-social://adapters',
                name: 'Platform CLI Adapters Status',
                mimeType: 'application/json',
              },
            ],
          },
        }
      }

      if (method === 'resources/read') {
        const uri = String(params?.uri || '')
        if (uri === 'heyang-social://overview') {
          const overview = await this.runtime.buildOverview()
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(overview, null, 2) }],
            },
          }
        }
        if (uri === 'heyang-social://adapters') {
          const status = await this.runtime.registry.probeAll()
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(status, null, 2) }],
            },
          }
        }
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown resource URI: ${uri}` },
        }
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      }
    } catch (err) {
      if (method === 'tools/call') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: false,
                  code: err?.code || 'TOOL_ERROR',
                  message: err?.message || String(err),
                }),
              },
            ],
          },
        }
      }
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: err?.rpcCode || -32603,
          message: err?.message || String(err),
        },
      }
    }
  }
}

export function createMcpHttpServer(runtimeOrOptions = {}) {
  const ownsRuntime = !runtimeOrOptions.db
  const runtime = ownsRuntime ? createAppRuntime(runtimeOrOptions) : runtimeOrOptions
  const engine = new SocialMcpEngine(runtime)

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    const method = (req.method || 'GET').toUpperCase()

    res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id')

    if (method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    if (method === 'GET' && (urlObj.pathname === '/health' || urlObj.pathname === '/mcp/health')) {
      const payload = JSON.stringify({
        ok: true,
        transport: 'streamable-http',
        endpoint: '/mcp',
        protocolVersion: MCP_PROTOCOL_VERSION,
        tools_count: MCP_TOOLS.length,
        server_mode: SECURITY_INVARIANTS.SERVER_MODE,
        allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      })
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(payload)
      return
    }

    if (method === 'POST' && urlObj.pathname === '/mcp') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
          const reply = await engine.handleJsonRpc(parsed)
          if (reply === null) {
            res.writeHead(202)
            res.end()
            return
          }
          const body = JSON.stringify(reply)
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(body),
          })
          res.end(body)
        } catch (err) {
          const errBody = JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: err?.message || 'Parse error' },
          })
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(errBody)
        }
      })
      return
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND', hint: 'POST /mcp' }))
  })

  async function start({ host = runtime.config.host, port = runtime.config.mcpPort } = {}) {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => {
        server.off('error', reject)
        resolve()
      })
    })
    const addr = server.address()
    return {
      host: addr.address,
      port: addr.port,
      url: `http://${addr.address}:${addr.port}/mcp`,
    }
  }

  async function stop() {
    await new Promise((resolve) => server.close(() => resolve()))
    if (ownsRuntime) {
      runtime.close()
    }
  }

  return { server, engine, runtime, start, stop }
}

export function startMcpStdio(runtimeOrOptions = {}) {
  const ownsRuntime = !runtimeOrOptions.db
  const runtime = ownsRuntime ? createAppRuntime(runtimeOrOptions) : runtimeOrOptions
  const engine = new SocialMcpEngine(runtime)

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  })

  rl.on('line', async (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    try {
      const msg = JSON.parse(trimmed)
      const reply = await engine.handleJsonRpc(msg)
      if (reply !== null) {
        process.stdout.write(`${JSON.stringify(reply)}\n`)
      }
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: err?.message || 'Parse error' },
        })}\n`,
      )
    }
  })

  rl.on('close', () => {
    if (ownsRuntime) {
      runtime.close()
    }
  })

  return { rl, engine, runtime }
}
