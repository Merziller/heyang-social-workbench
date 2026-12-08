/**
 * 禾杨推流工坊 · 零依赖原生 HTTP API + SSE + 静态托管服务器 (:43130)
 * 严格实现双前缀等价：/api/* === /api/social-workbench/*
 * 静态托管 E:\禾杨推流工坊\web\（只读，绝不修改 web 目录）
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {
  activateAiProvider,
  deleteAiProvider,
  getActiveAiImageSummary,
  getActiveAiSummary,
  getAiModelsCatalog,
  getAppSettings,
  listAiProviders,
  probeProviderModels,
  quickSwitchAiModel,
  testAiProvider,
  updateAppSettings,
  upsertAiProvider,
} from './ai/model-router.mjs'
import { diagnoseDouyinRetention } from './analytics/ai-diagnostician.mjs'
import { buildDouyinCsvTemplate, getDouyinOverview, importDouyinPayload } from './analytics/douyin-retention.mjs'
import {
  approveAtelierGate2,
  deleteAtelierBatch,
  deleteAtelierCard,
  generateAtelierBatch,
  getAtelierBatchStatus,
  listAtelierCards,
} from './atelier/card-factory.mjs'
import { APP_NAME_EN, APP_NAME_ZH, APP_VERSION, BRAND_COPYRIGHT, SECURITY_INVARIANTS } from './config.mjs'
import { runCopilotChat } from './copilot/copilot-service.mjs'
import { createAppRuntime } from './runtime.mjs'
import { resolveAccountIdentity } from './services/account-resolver.mjs'
import {
  clearDemoData,
  createAccount,
  deleteAccount,
  dispatchContent,
  generateCommentReplyDraft,
  listAccounts,
  listCommentLeads,
  listPublishJobs,
  listZhihuJobs,
  preflightContent,
  recordYoubaoBackfill,
  syncAccountProfile,
  syncCommentLeads,
  updateAccount,
} from './services/content-service.mjs'
import {
  fetchPanPackages,
  generateSafeGuideCard,
  getNetdiskSynergyReport,
  recordAttribution,
} from './synergy/netdisk-synergy.mjs'

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
})

const MAX_BODY_BYTES = 12 * 1024 * 1024 // 12MB CSV/JSON/3:4 PNG Base64 payload

function normalizeApiPath(pathname) {
  if (pathname === '/api/social-workbench') return '/api'
  if (pathname.startsWith('/api/social-workbench/')) {
    return `/api/${pathname.slice('/api/social-workbench/'.length)}`
  }
  return pathname
}

function isAllowedOrigin(origin = '') {
  if (!origin) return true
  return (
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin) ||
    /^(chrome|moz|edge)-extension:\/\//i.test(origin)
  )
}

function setCorsHeaders(req, res) {
  const origin = String(req.headers.origin || '')
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Last-Event-ID')
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        const err = new Error('PAYLOAD_TOO_LARGE: 请求体超过 4MB 上限')
        err.statusCode = 413
        reject(err)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch {
        const err = new Error('INVALID_JSON: 请求体不是合法 JSON')
        err.statusCode = 400
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function serveStaticFile(req, res, webDir, pathname) {
  const safeSub = pathname === '/' ? '/index.html' : decodeURIComponent(pathname)
  const resolvedBase = path.resolve(webDir)
  const target = path.resolve(resolvedBase, `.${safeSub}`)

  // 严格防路径穿越
  if (!target.startsWith(resolvedBase)) {
    sendJson(res, 403, { ok: false, error: 'FORBIDDEN_PATH' })
    return
  }

  let filePath = target
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html')
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    // 仅在根路径请求且前端尚未构建时返回轻量友好页；其余静态资源缺失严格返回 404
    if (pathname === '/' || pathname === '/index.html') {
      const placeholder = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${APP_NAME_ZH} v${APP_VERSION}</title></head><body style="font-family:sans-serif;background:#09131F;color:#E8F4FA;padding:40px"><h1>${APP_NAME_ZH} (${APP_NAME_EN}) v${APP_VERSION}</h1><p>API Server is running on loopback. Waiting for web/ assets.</p></body></html>`
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(placeholder)
      return
    }
    sendJson(res, 404, { ok: false, error: 'NOT_FOUND', path: pathname })
    return
  }

  const ext = path.extname(filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] || 'application/octet-stream'
  const buf = fs.readFileSync(filePath)
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  })
  if (req.method === 'HEAD') {
    res.end()
  } else {
    res.end(buf)
  }
}

const SAFE_MEDIA_FILENAME_RE = /^[A-Za-z0-9_-]+\.(png|jpe?g|webp)$/i

function serveGeneratedCardMedia(req, res, config, apiPath) {
  const rawSegment = apiPath.slice('/api/media/cards/'.length)
  let decodedName = ''
  try {
    decodedName = decodeURIComponent(rawSegment)
  } catch {
    sendJson(res, 400, { ok: false, error: 'INVALID_MEDIA_FILENAME', code: 'INVALID_MEDIA_FILENAME', message: '非法图片文件名编码' })
    return
  }

  // 严格拒绝任意路径分隔符、相对路径或非白名单扩展名
  if (!decodedName || decodedName.includes('/') || decodedName.includes('\\') || decodedName.includes('..') || !SAFE_MEDIA_FILENAME_RE.test(decodedName)) {
    sendJson(res, 400, {
      ok: false,
      error: 'INVALID_MEDIA_FILENAME',
      code: 'INVALID_MEDIA_FILENAME',
      message: '图片文件名仅允许字母、数字、下划线、连字符及 .png/.jpg/.jpeg/.webp 后缀',
    })
    return
  }

  const cardsBaseDir = path.resolve(config.dataDir, 'media', 'cards')
  const targetPath = path.resolve(cardsBaseDir, decodedName)
  const expectedPrefix = cardsBaseDir.endsWith(path.sep) ? cardsBaseDir : `${cardsBaseDir}${path.sep}`
  if (!targetPath.startsWith(expectedPrefix)) {
    sendJson(res, 403, { ok: false, error: 'FORBIDDEN_PATH', code: 'FORBIDDEN_PATH' })
    return
  }

  if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
    sendJson(res, 404, { ok: false, error: 'MEDIA_NOT_FOUND', code: 'MEDIA_NOT_FOUND', filename: decodedName })
    return
  }

  const ext = path.extname(targetPath).toLowerCase()
  const contentType = MIME_TYPES[ext] || 'application/octet-stream'
  const buf = fs.readFileSync(targetPath)
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  })
  if (req.method === 'HEAD') {
    res.end()
  } else {
    res.end(buf)
  }
}

export function createSocialHttpServer(runtimeOrOptions = {}) {
  const ownsRuntime = !runtimeOrOptions.db
  const runtime = ownsRuntime ? createAppRuntime(runtimeOrOptions) : runtimeOrOptions
  const { config, db, vault, sseBus, registry, relayService, orchestrator, fetchFn, buildOverview } = runtime

  const server = http.createServer(async (req, res) => {
    setCorsHeaders(req, res)
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    const rawPathname = urlObj.pathname
    const apiPath = normalizeApiPath(rawPathname)
    const method = (req.method || 'GET').toUpperCase()

    // 非 API 路由走静态托管
    if (!apiPath.startsWith('/api/')) {
      if (method === 'GET' || method === 'HEAD') {
        serveStaticFile(req, res, config.webDir, rawPathname)
        return
      }
      sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
      return
    }

    // 可选 Bearer Token 鉴权（/api/health 免鉴权供探活）
    if (config.accessToken && apiPath !== '/api/health') {
      const authHeader = String(req.headers.authorization || '')
      const tokenParam = urlObj.searchParams.get('token') || ''
      const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : tokenParam
      if (provided !== config.accessToken) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '需要有效的 Bearer Token' })
        return
      }
    }

    try {
      /* ---------------- 1. 健康探活 & 概览 & SSE & 生成图静态安全托管 ---------------- */
      if ((method === 'GET' || method === 'HEAD') && apiPath.startsWith('/api/media/cards/')) {
        serveGeneratedCardMedia(req, res, config, apiPath)
        return
      }

      if (method === 'GET' && apiPath === '/api/health') {
        const relay = relayService.listClients()
        const aiActive = getActiveAiSummary(db, { config })
        const aiImageActive = getActiveAiImageSummary(db, { config })
        sendJson(res, 200, {
          ok: true,
          status: 'healthy',
          service: 'heyang-social-workbench',
          product_name: APP_NAME_ZH,
          product_name_en: APP_NAME_EN,
          version: APP_VERSION,
          server_mode: SECURITY_INVARIANTS.SERVER_MODE,
          safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
          allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
          ai_active: aiActive,
          ai_image_active: aiImageActive,
          ports: {
            http: config.port,
            mcp: config.mcpPort,
          },
          relay_online_windows: relay.online_count,
          copyright: BRAND_COPYRIGHT,
          timestamp: new Date().toISOString(),
        })
        return
      }

      if (method === 'GET' && apiPath === '/api/overview') {
        const overview = await buildOverview()
        sendJson(res, 200, { ok: true, ...overview })
        return
      }

      if (method === 'POST' && apiPath === '/api/demo/clear') {
        const cleared = clearDemoData(db, { sseBus })
        sendJson(res, 200, cleared)
        return
      }

      if (method === 'GET' && apiPath === '/api/events') {
        sseBus.attach(req, res, {
          initialSnapshot: {
            server_mode: SECURITY_INVARIANTS.SERVER_MODE,
            safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
            allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
            ai_active: getActiveAiSummary(db, { config }),
            ai_image_active: getActiveAiImageSummary(db, { config }),
            settings: getAppSettings(db, config),
          },
        })
        return
      }

      /* ---------------- 1.5 开放式多模型 AI 算力路由 & 工作台设置 ---------------- */
      if (method === 'GET' && apiPath === '/api/ai/models-catalog') {
        const refreshParam = String(urlObj.searchParams.get('refresh') || '').trim().toLowerCase()
        const forceRefresh = refreshParam === '1' || refreshParam === 'true'
        const catalog = await getAiModelsCatalog(db, { config, vault, fetchFn, forceRefresh })
        sendJson(res, 200, catalog)
        return
      }

      if (method === 'POST' && apiPath === '/api/ai/quick-switch') {
        const body = await readJsonBody(req)
        const result = quickSwitchAiModel(db, body, { config, sseBus })
        sendJson(res, 200, result)
        return
      }

      if (method === 'GET' && apiPath === '/api/ai/providers') {
        const capability = String(urlObj.searchParams.get('capability') || '').trim().toLowerCase()
        const data = listAiProviders(db, { config, capability })
        sendJson(res, 200, { ok: true, ...data })
        return
      }

      if (method === 'POST' && apiPath === '/api/ai/providers') {
        const body = await readJsonBody(req)
        const provider = upsertAiProvider(db, body, { config, vault, sseBus })
        const list = listAiProviders(db, { config })
        sendJson(res, 200, {
          ok: true,
          provider,
          active_provider_id: list.active_provider_id,
          active_image_provider_id: list.active_image_provider_id,
          auto_batch_free_only: list.auto_batch_free_only,
        })
        return
      }

      if (method === 'POST' && apiPath === '/api/ai/providers/probe-models') {
        const body = await readJsonBody(req)
        const result = await probeProviderModels(db, body, { config, vault, fetchFn })
        sendJson(res, 200, result)
        return
      }

      const aiActivateMatch = method === 'POST' && /^\/api\/ai\/providers\/([^/]+)\/activate$/.exec(apiPath)
      if (aiActivateMatch) {
        const result = activateAiProvider(db, decodeURIComponent(aiActivateMatch[1]), { config, sseBus })
        sendJson(res, 200, { ok: true, ...result })
        return
      }

      const aiTestMatch = method === 'POST' && /^\/api\/ai\/providers\/([^/]+)\/test$/.exec(apiPath)
      if (aiTestMatch) {
        const result = await testAiProvider(db, decodeURIComponent(aiTestMatch[1]), { config, vault, fetchFn })
        sendJson(res, 200, result)
        return
      }

      const aiDeleteMatch = method === 'DELETE' && /^\/api\/ai\/providers\/([^/]+)$/.exec(apiPath)
      if (aiDeleteMatch) {
        const result = deleteAiProvider(db, decodeURIComponent(aiDeleteMatch[1]), { config, vault, sseBus })
        sendJson(res, result.deleted ? 200 : 404, { ok: result.deleted, ...result })
        return
      }

      if (method === 'GET' && apiPath === '/api/settings') {
        const settings = getAppSettings(db, config)
        sendJson(res, 200, { ok: true, settings, ...settings })
        return
      }

      if (method === 'PUT' && apiPath === '/api/settings') {
        const body = await readJsonBody(req)
        const settings = updateAppSettings(db, body, { config, sseBus })
        sendJson(res, 200, { ok: true, settings, ...settings })
        return
      }

      /* ---------------- 2. 小白 AI 领航驾驶舱 & 6 席 AI Agent 推流战队 ---------------- */
      if (method === 'POST' && apiPath === '/api/copilot/chat') {
        const body = await readJsonBody(req)
        const result = await runCopilotChat(runtime, body)
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && apiPath === '/api/agents/dispatch') {
        const body = await readJsonBody(req)
        const result = await orchestrator.dispatch(body)
        sendJson(res, 200, { ok: true, ...result })
        return
      }

      /* ---------------- 3. 7 平台 CLI 适配器探针 ---------------- */
      if (method === 'GET' && apiPath === '/api/adapters/status') {
        const status = await registry.probeAll({ force: false })
        sendJson(res, 200, { ok: true, ...status })
        return
      }

      if (method === 'POST' && apiPath === '/api/adapters/probe') {
        const status = await registry.probeAll({ force: true })
        sseBus.emit('metric_update', {
          domain: 'adapters',
          installed_count: status.installed_count,
          total: status.total,
        })
        sendJson(res, 200, { ok: true, ...status })
        return
      }

      /* ---------------- 4. 多平台账号台账（真实主页解析 + 唯一 ID 防重 + 窗口绑定） ---------------- */
      if (method === 'GET' && apiPath === '/api/accounts') {
        const accounts = listAccounts(db, registry)
        sendJson(res, 200, { ok: true, total: accounts.length, accounts })
        return
      }

      if (method === 'POST' && apiPath === '/api/accounts/resolve') {
        const body = await readJsonBody(req)
        const resolved = await resolveAccountIdentity(body, { fetchFn })
        sendJson(res, 200, resolved)
        return
      }

      if (method === 'POST' && apiPath === '/api/accounts') {
        const body = await readJsonBody(req)
        const account = createAccount(db, registry, body)
        sseBus.emit('metric_update', { domain: 'accounts', action: 'created', account_id: account.id })
        sendJson(res, 201, { ok: true, account })
        return
      }

      const accSyncMatch = method === 'POST' && /^\/api\/accounts\/([^/]+)\/sync$/.exec(apiPath)
      if (accSyncMatch) {
        const body = await readJsonBody(req)
        const result = await syncAccountProfile(db, registry, decodeURIComponent(accSyncMatch[1]), {
          fetchFn,
          payload: body,
        })
        sseBus.emit('metric_update', { domain: 'accounts', action: 'synced', account_id: result.account.id })
        sendJson(res, 200, result)
        return
      }

      const accUpdateMatch = method === 'PUT' && /^\/api\/accounts\/([^/]+)$/.exec(apiPath)
      if (accUpdateMatch) {
        const body = await readJsonBody(req)
        const account = updateAccount(db, registry, decodeURIComponent(accUpdateMatch[1]), body)
        sseBus.emit('metric_update', { domain: 'accounts', action: 'updated', account_id: account.id })
        sendJson(res, 200, { ok: true, account })
        return
      }

      const accDeleteMatch = method === 'DELETE' && /^\/api\/accounts\/([^/]+)$/.exec(apiPath)
      if (accDeleteMatch) {
        const resDel = deleteAccount(db, decodeURIComponent(accDeleteMatch[1]))
        sseBus.emit('metric_update', { domain: 'accounts', action: 'deleted', account_id: resDel.id })
        sendJson(res, resDel.deleted ? 200 : 404, { ok: resDel.deleted, ...resDel })
        return
      }

      /* ---------------- 5. 抖音三源留存复盘 & 免费 AI 诊断官 ---------------- */
      if (method === 'GET' && apiPath === '/api/analytics/douyin/overview') {
        const limit = Number(urlObj.searchParams.get('limit') || 30)
        const accountId = urlObj.searchParams.get('account_id') || ''
        const data = getDouyinOverview(db, { limit, accountId })
        sendJson(res, 200, { ok: true, ...data })
        return
      }

      if ((method === 'GET' || method === 'HEAD') && apiPath === '/api/analytics/douyin/csv-template') {
        const csvContent = buildDouyinCsvTemplate()
        const buf = Buffer.from(csvContent, 'utf8')
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="douyin-retention-template.csv"',
          'Cache-Control': 'no-store',
          'Content-Length': buf.length,
        })
        if (method === 'HEAD') res.end()
        else res.end(buf)
        return
      }

      if (method === 'POST' && apiPath === '/api/analytics/douyin/import') {
        const body = await readJsonBody(req)
        const imported = importDouyinPayload(db, body)
        sseBus.emit('metric_update', {
          domain: 'douyin_metrics',
          imported_count: imported.imported_count,
          source_type: imported.source_type,
        })
        sendJson(res, 200, { ok: true, ...imported })
        return
      }

      if (method === 'POST' && apiPath === '/api/analytics/douyin/diagnose') {
        const body = await readJsonBody(req)
        sseBus.emit('stage_pulse', {
          stage: 'diagnosing',
          label: '本机免费 AI 正在分析抖音留存与前 3 秒钩子…',
          progress: 35,
          platform: 'douyin',
          intensity: 0.85,
        })
        const report = await diagnoseDouyinRetention(db, body, { config, vault, fetchFn })
        sseBus.emit('metric_update', {
          domain: 'douyin_diagnostic',
          diagnostic_id: report.id,
          health_score: report.health_score,
          engine: report.engine,
          allow_paid_fallback: false,
        })
        sseBus.emit('stage_pulse', {
          stage: 'done',
          label: `诊断完成 · 健康分 ${report.health_score}/100`,
          progress: 100,
          platform: 'douyin',
          intensity: 0.94,
        })
        sendJson(res, 200, {
          ok: true,
          provider_id: report.provider_id || '',
          provider_name: report.provider_name || '',
          model: report.model || '',
          diagnostic: report,
        })
        return
      }

      /* ---------------- 6. 免费 Magpie 3:4 批量图文工厂 (Gate 2) ---------------- */
      if (method === 'GET' && apiPath === '/api/atelier/cards') {
        const batchId = urlObj.searchParams.get('batch_id') || ''
        const limit = Number(urlObj.searchParams.get('limit') || 40)
        const data = listAtelierCards(db, { batchId, limit })
        sendJson(res, 200, { ok: true, ...data })
        return
      }

      if (method === 'POST' && apiPath === '/api/atelier/generate') {
        const body = await readJsonBody(req)
        const modeHint = String(body.render_mode || 'ai_magazine').trim().toLowerCase()
        const stageLabel = modeHint === 'template_card'
          ? '正在创作 3:4 极速排版试跑卡…'
          : (modeHint === 'ai_pure' ? '正在调用 AI 生图引擎绘制高清原创配图…' : '正在创作 AI 杂志大片底图与爆款排版卡…')
        sseBus.emit('stage_pulse', {
          stage: 'creating',
          label: stageLabel,
          progress: 35,
          platform: String(body.platform_target || 'xiaohongshu'),
          intensity: 0.85,
        })
        const batch = await generateAtelierBatch(db, body, { sseBus, config, vault, fetchFn })
        sseBus.emit('stage_pulse', {
          stage: 'done',
          label: batch.gate2_required
            ? `首张试跑卡已就绪${batch.image_generated ? '（含 AI 真生图）' : ''}，等待确认批产`
            : `${batch.aspect_ratio || '3:4'} 图文卡已生成`,
          progress: 100,
          platform: batch.platform_target,
          intensity: 0.92,
        })
        sendJson(res, 200, { ok: true, ...batch })
        return
      }

      const atelierBatchApproveMatch =
        method === 'POST' && /^\/api\/atelier\/batches\/([^/]+)\/approve-gate2$/.exec(apiPath)
      if ((method === 'POST' && apiPath === '/api/atelier/approve-gate2') || atelierBatchApproveMatch) {
        const body = await readJsonBody(req)
        const payload = atelierBatchApproveMatch
          ? { ...body, batch_id: decodeURIComponent(atelierBatchApproveMatch[1]) }
          : body
        sseBus.emit('stage_pulse', {
          stage: 'creating',
          label: '正在由 AI 批量定制差异化 3:4 图文卡…',
          progress: 55,
          platform: 'xiaohongshu',
          intensity: 0.88,
        })
        const result = await approveAtelierGate2(db, payload, { sseBus, config, vault, fetchFn })
        if (result.async_job && result.status === 'running') {
          sendJson(res, 202, { ok: true, ...result })
          return
        }
        sseBus.emit('stage_pulse', {
          stage: 'done',
          label: result.approved ? `整套 ${result.total_generated ?? result.generated_count ?? 0} 张图文卡全部就绪` : '已标记待修改',
          progress: 100,
          platform: 'xiaohongshu',
          intensity: 0.92,
        })
        sendJson(res, 200, { ok: true, ...result })
        return
      }

      const atelierBatchStatusMatch =
        method === 'GET' && /^\/api\/atelier\/batches\/([^/]+)\/status$/.exec(apiPath)
      if (atelierBatchStatusMatch) {
        const statusData = getAtelierBatchStatus(db, decodeURIComponent(atelierBatchStatusMatch[1]))
        sendJson(res, 200, { ok: true, ...statusData })
        return
      }

      const atelierCardDelMatch =
        method === 'DELETE' && /^\/api\/atelier\/cards\/([^/]+)$/.exec(apiPath)
      if (atelierCardDelMatch) {
        const delRes = deleteAtelierCard(db, decodeURIComponent(atelierCardDelMatch[1]), { config })
        if (delRes.deleted) {
          sseBus.emit('metric_update', { domain: 'atelier', action: 'card_deleted', card_id: delRes.id, batch_id: delRes.batch_id })
        }
        sendJson(res, delRes.deleted ? 200 : 404, { ok: delRes.deleted, ...delRes })
        return
      }

      const atelierBatchDelMatch =
        method === 'DELETE' && /^\/api\/atelier\/batches\/([^/]+)$/.exec(apiPath)
      if (atelierBatchDelMatch) {
        const delRes = deleteAtelierBatch(db, decodeURIComponent(atelierBatchDelMatch[1]), { config })
        if (delRes.deleted) {
          sseBus.emit('metric_update', { domain: 'atelier', action: 'batch_deleted', batch_id: delRes.batch_id, deleted_count: delRes.deleted_count })
        }
        sendJson(res, delRes.deleted ? 200 : 404, { ok: delRes.deleted, ...delRes })
        return
      }

      /* ---------------- 7. 知乎图文 & 右豹 2h 回填 ---------------- */
      if (method === 'GET' && apiPath === '/api/zhihu/jobs') {
        const data = listZhihuJobs(db)
        sendJson(res, 200, { ok: true, ...data })
        return
      }

      if (method === 'POST' && apiPath === '/api/zhihu/preflight') {
        const body = await readJsonBody(req)
        const nowOverride = body.now ? new Date(body.now) : new Date()
        const result = await preflightContent(registry, { ...body, platform: 'zhihu' }, { now: nowOverride, runtime })
        sendJson(res, 200, {
          ok: true,
          ...(result.provider_id !== undefined
            ? {
                provider_id: result.provider_id || '',
                provider_name: result.provider_name || '',
                model: result.model || '',
              }
            : {}),
          preflight: result,
        })
        return
      }

      if (method === 'POST' && apiPath === '/api/zhihu/youbao-backfill') {
        const body = await readJsonBody(req)
        const job = recordYoubaoBackfill(db, body, { sseBus })
        sendJson(res, 200, { ok: true, job })
        return
      }

      /* ---------------- 8. 云盘工坊协同 & 挂链归因 ---------------- */
      if (method === 'GET' && apiPath === '/api/synergy/netdisk-report') {
        const report = await getNetdiskSynergyReport(db, { config, fetchFn })
        sendJson(res, 200, { ok: true, ...report })
        return
      }

      if (method === 'GET' && apiPath === '/api/synergy/pan-packages') {
        const data = await fetchPanPackages({ config, fetchFn, timeoutMs: 1500 })
        sendJson(res, 200, { ok: true, ...data })
        return
      }

      if (method === 'POST' && apiPath === '/api/synergy/generate-guide') {
        const body = await readJsonBody(req)
        const guide = generateSafeGuideCard(body, { config, db })
        sseBus.emit('stage_pulse', {
          stage: 'synergy',
          label: `网盘引导口令已生成 · 夸克搜「${guide.quark_keyword}」`,
          progress: 100,
          platform: 'synergy',
          intensity: 0.86,
        })
        sendJson(res, 200, { ok: true, guide })
        return
      }

      if (method === 'POST' && apiPath === '/api/synergy/attribution') {
        const body = await readJsonBody(req)
        const record = recordAttribution(db, body)
        sseBus.emit('metric_update', {
          domain: 'synergy_attribution',
          attribution_id: record.id,
          transfers: record.transfers,
          github_stars_delta: record.github_stars_delta,
        })
        sendJson(res, 201, { ok: true, attribution: record })
        return
      }

      /* ---------------- 9. 多端发布预检与分发 ---------------- */
      if (method === 'GET' && apiPath === '/api/publish/jobs') {
        const platform = urlObj.searchParams.get('platform') || ''
        const jobs = listPublishJobs(db, { platform })
        sendJson(res, 200, {
          ok: true,
          safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
          total: jobs.length,
          jobs,
        })
        return
      }

      if (method === 'POST' && apiPath === '/api/publish/preflight') {
        const body = await readJsonBody(req)
        if (body.include_variants) {
          sseBus.emit('stage_pulse', {
            stage: 'dispatching',
            label: '正在由 AI 改写 5 平台原生态文案并执行合规预检…',
            progress: 45,
            platform: String(body.platform || 'xiaohongshu'),
            intensity: 0.85,
          })
        }
        const result = await preflightContent(registry, body, { runtime })
        if (body.include_variants) {
          sseBus.emit('stage_pulse', {
            stage: 'done',
            label: result.variants_ai_generated ? '5 平台 AI 改写与预检完成' : '5 平台模板预检完成',
            progress: 100,
            platform: String(body.platform || 'xiaohongshu'),
            intensity: 0.9,
          })
        }
        sendJson(res, 200, {
          ok: true,
          ...(result.provider_id !== undefined
            ? {
                provider_id: result.provider_id || '',
                provider_name: result.provider_name || '',
                model: result.model || '',
              }
            : {}),
          preflight: result,
        })
        return
      }

      if (method === 'POST' && apiPath === '/api/publish/dispatch') {
        const body = await readJsonBody(req)
        sseBus.emit('stage_pulse', {
          stage: 'dispatching',
          label: '正在安全存入草稿箱…',
          progress: 50,
          platform: String(body.platform || 'douyin'),
          intensity: 0.85,
        })
        const result = await dispatchContent(db, registry, body, { sseBus, relayService })
        sseBus.emit('stage_pulse', {
          stage: 'done',
          label: '已安全存入草稿箱，等待人工确认发布',
          progress: 100,
          platform: String(body.platform || 'douyin'),
          intensity: 0.92,
        })
        sendJson(res, 200, result)
        return
      }

      /* ---------------- 10. 高意向评论线索聚合收割 ---------------- */
      if (method === 'GET' && apiPath === '/api/comments/leads') {
        const minScore = Number(urlObj.searchParams.get('min_score') || 0)
        const leads = listCommentLeads(db, { minScore })
        sendJson(res, 200, { ok: true, total: leads.length, leads })
        return
      }

      if (method === 'POST' && apiPath === '/api/comments/sync') {
        const body = await readJsonBody(req)
        const result = syncCommentLeads(db, body, { sseBus, config })
        sendJson(res, 200, { ok: true, ...result })
        return
      }

      const replyDraftMatch = method === 'POST' && /^\/api\/comments\/([^/]+)\/reply-draft$/.exec(apiPath)
      if (replyDraftMatch) {
        const body = await readJsonBody(req)
        const result = await generateCommentReplyDraft(
          db,
          decodeURIComponent(replyDraftMatch[1]),
          body,
          { config, vault, fetchFn },
        )
        sendJson(res, 200, { ok: true, ...result })
        return
      }

      /* ---------------- 11. AES-256-GCM 凭据加密仓（0 明文） ---------------- */
      if (method === 'GET' && apiPath === '/api/vault/items') {
        const items = vault.listItems()
        sendJson(res, 200, {
          ok: true,
          algorithm: 'aes-256-gcm',
          plaintext_exposed: false,
          total: items.length,
          items,
        })
        return
      }

      if (method === 'POST' && apiPath === '/api/vault/items') {
        const body = await readJsonBody(req)
        const item = vault.setItem(body)
        sendJson(res, 201, { ok: true, item })
        return
      }

      const vaultDelMatch = method === 'DELETE' && /^\/api\/vault\/items\/([^/]+)$/.exec(apiPath)
      if (vaultDelMatch) {
        const result = vault.deleteItem(decodeURIComponent(vaultDelMatch[1]))
        sendJson(res, result.deleted ? 200 : 404, { ok: result.deleted, ...result })
        return
      }

      /* ---------------- 12. Heyang Relay MV3 共用桥接路由（强锁草稿箱） ---------------- */
      if (method === 'POST' && apiPath === '/api/relay/register') {
        const body = await readJsonBody(req)
        const result = relayService.registerClient(body)
        sendJson(res, 200, result)
        return
      }

      if (method === 'GET' && apiPath === '/api/relay/poll') {
        const result = relayService.pollTasks({
          client_id: urlObj.searchParams.get('client_id') || '',
          window_id: urlObj.searchParams.get('window_id') || 'default',
        })
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && apiPath === '/api/relay/ack') {
        const body = await readJsonBody(req)
        const result = relayService.ackTask(body)
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && apiPath === '/api/relay/enqueue') {
        const body = await readJsonBody(req)
        const task = relayService.enqueueTask(body)
        sendJson(res, 200, {
          ok: true,
          server_mode: SECURITY_INVARIANTS.SERVER_MODE,
          safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
          task,
        })
        return
      }

      if (method === 'GET' && apiPath === '/api/relay/clients') {
        const data = relayService.listClients()
        sendJson(res, 200, { ok: true, ...data })
        return
      }

      sendJson(res, 404, { ok: false, error: 'ROUTE_NOT_FOUND', method, path: rawPathname })
    } catch (err) {
      const statusCode = Number(err?.statusCode || 400)
      sendJson(res, statusCode, {
        ok: false,
        error: err?.code || 'REQUEST_ERROR',
        code: err?.code || 'REQUEST_ERROR',
        server_mode: SECURITY_INVARIANTS.SERVER_MODE,
        safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
        message: err?.message || String(err),
        ...(err?.existing_account ? { existing_account: err.existing_account } : {}),
      })
    }
  })

  async function start({ host = config.host, port = config.port } = {}) {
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
      url: `http://${addr.address}:${addr.port}`,
    }
  }

  async function stop() {
    await new Promise((resolve) => server.close(() => resolve()))
    if (ownsRuntime) {
      runtime.close()
    }
  }

  return {
    server,
    runtime,
    start,
    stop,
  }
}
