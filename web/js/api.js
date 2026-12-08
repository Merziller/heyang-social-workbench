/**
 * 禾杨推流工坊 · 光影编辑室统一客户端与实时状态通道 (V4)
 * 完整覆盖：概览、抖音留存复盘、3:4 图文制片、知乎与右豹、云盘协同、
 * 一鱼多吃多平台预检/草稿分发、评论导入与 AI 回复、开放式多模型算力目录与秒切、全局设置与加密保险箱。
 */

const BASE = ''

async function request(method, path, body = undefined, { timeoutMs = 45000, allowOkFalse = false } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const opts = {
      method,
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    }
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json'
      opts.body = JSON.stringify(body)
    }
    const res = await fetch(`${BASE}${path}`, opts)
    const text = await res.text()
    let data = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = { ok: res.ok, raw: text }
    }
    if (!res.ok || (!allowOkFalse && data.ok === false)) {
      const msg = data.message || data.error || `请求失败 (${res.status})`
      const err = new Error(msg)
      err.status = res.status
      err.code = data.code || data.error || 'HTTP_ERROR'
      err.payload = data
      throw err
    }
    return data
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('请求响应超时，请稍后重试或检查模型服务状态')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export const api = {
  /* ---- 基础与总览 ---- */
  getHealth: () => request('GET', '/api/health'),
  getOverview: () => request('GET', '/api/overview'),
  clearDemoData: () => request('POST', '/api/demo/clear', {}),

  /* ---- AI 创作副驾（支持多轮 history 上下文与单次 provider_id / model_id 临时覆盖） ---- */
  chatCopilot: (payload) => request('POST', '/api/copilot/chat', payload, { timeoutMs: 60000 }),

  /* ---- 抖音留存诊室 ---- */
  getDouyinOverview: (limit = 30) => request('GET', `/api/analytics/douyin/overview?limit=${limit}`),
  importDouyin: (payload) => request('POST', '/api/analytics/douyin/import', payload),
  diagnoseDouyin: (payload) => request('POST', '/api/analytics/douyin/diagnose', payload, { timeoutMs: 60000 }),
  getDouyinCsvTemplateUrl: () => '/api/analytics/douyin/csv-template',

  /* ---- AI 图文制片与真图绘制 (Gate 2，支持异步批产与删图管理) ---- */
  listAtelierCards: (limit = 40) => request('GET', `/api/atelier/cards?limit=${limit}`),
  generateAtelier: (payload) => request('POST', '/api/atelier/generate', payload, { timeoutMs: 120000 }),
  approveAtelierGate2: (payload) => request('POST', '/api/atelier/approve-gate2', payload, { timeoutMs: 120000 }),
  getAtelierBatchStatus: (batchId) => request('GET', `/api/atelier/batches/${encodeURIComponent(batchId)}/status`),
  deleteAtelierCard: (id) => request('DELETE', `/api/atelier/cards/${encodeURIComponent(id)}`),
  deleteAtelierBatch: (id) => request('DELETE', `/api/atelier/batches/${encodeURIComponent(id)}`),

  /* ---- 知乎维护窗与右豹 2h 回填 ---- */
  listZhihuJobs: () => request('GET', '/api/zhihu/jobs'),
  recordYoubaoBackfill: (payload) => request('POST', '/api/zhihu/youbao-backfill', payload),

  /* ---- 云盘工坊协同 & 网盘拉新挂链 ---- */
  getNetdiskReport: () => request('GET', '/api/synergy/netdisk-report'),
  generateSafeGuide: (payload) => request('POST', '/api/synergy/generate-guide', payload),
  recordAttribution: (payload) => request('POST', '/api/synergy/attribution', payload),

  /* ---- 一鱼多吃改写、预检与安全草稿箱分发 ---- */
  listPublishJobs: (platform = '') =>
    request('GET', platform ? `/api/publish/jobs?platform=${encodeURIComponent(platform)}` : '/api/publish/jobs'),
  preflightPublish: (payload) => request('POST', '/api/publish/preflight', payload, { timeoutMs: 60000 }),
  dispatchPublish: (payload) => request('POST', '/api/publish/dispatch', payload, { timeoutMs: 45000 }),

  /* ---- 高意向评论收割 ---- */
  listCommentLeads: (minScore = 0) => request('GET', `/api/comments/leads?min_score=${minScore}`),
  syncComments: (payload) => request('POST', '/api/comments/sync', payload),
  generateCommentReply: (leadId, payload = {}) =>
    request('POST', `/api/comments/${encodeURIComponent(leadId)}/reply-draft`, payload, { timeoutMs: 60000 }),

  /* ---- 开放式多模型 AI 算力配置（文本 + 生图双能力）与自由选模目录 ---- */
  listAiProviders: () => request('GET', '/api/ai/providers'),
  getAiModelsCatalog: ({ refresh = false } = {}) =>
    request('GET', refresh ? '/api/ai/models-catalog?refresh=1' : '/api/ai/models-catalog', undefined, { timeoutMs: 15000 }),
  quickSwitchAiModel: (payload) => request('POST', '/api/ai/quick-switch', payload, { timeoutMs: 15000 }),
  saveAiProvider: (payload) => request('POST', '/api/ai/providers', payload),
  deleteAiProvider: (id) => request('DELETE', `/api/ai/providers/${encodeURIComponent(id)}`),
  activateAiProvider: (id) => request('POST', `/api/ai/providers/${encodeURIComponent(id)}/activate`, {}),
  probeAiModels: (payload) => request('POST', '/api/ai/providers/probe-models', payload, { timeoutMs: 25000, allowOkFalse: true }),
  testAiProvider: (id) => request('POST', `/api/ai/providers/${encodeURIComponent(id)}/test`, {}, { timeoutMs: 120000, allowOkFalse: true }),

  /* ---- 工作台设置 ---- */
  getSettings: () => request('GET', '/api/settings'),
  updateSettings: (payload) => request('PUT', '/api/settings', payload),

  /* ---- 账号台账（支持主页智能解析、编辑、同步主页、星桥窗口绑定）、7 平台官方工具、星桥插件与加密保险箱 ---- */
  listAccounts: () => request('GET', '/api/accounts'),
  resolveAccount: (payload) => request('POST', '/api/accounts/resolve', payload, { timeoutMs: 15000 }),
  createAccount: (payload) => request('POST', '/api/accounts', payload),
  updateAccount: (id, payload) => request('PUT', `/api/accounts/${encodeURIComponent(id)}`, payload),
  syncAccount: (id) => request('POST', `/api/accounts/${encodeURIComponent(id)}/sync`, {}, { timeoutMs: 15000 }),
  deleteAccount: (id) => request('DELETE', `/api/accounts/${encodeURIComponent(id)}`),
  getAdaptersStatus: () => request('GET', '/api/adapters/status'),
  probeAdapters: () => request('POST', '/api/adapters/probe', {}),
  getRelayClients: () => request('GET', '/api/relay/clients'),
  listVaultItems: () => request('GET', '/api/vault/items'),
  saveVaultItem: (payload) => request('POST', '/api/vault/items', payload),
  deleteVaultItem: (key) => request('DELETE', `/api/vault/items/${encodeURIComponent(key)}`),
}

export function subscribeEvents(handlers = {}) {
  let es = null
  let closed = false
  let retryTimer = null

  const connect = () => {
    if (closed) return
    try {
      es = new EventSource('/api/events')
    } catch {
      handlers.onStatus?.(false)
      return
    }

    es.onopen = () => {
      handlers.onStatus?.(true)
    }

    es.onerror = () => {
      handlers.onStatus?.(false)
      if (es) {
        es.close()
        es = null
      }
      if (!closed) {
        clearTimeout(retryTimer)
        retryTimer = setTimeout(connect, 4000)
      }
    }

    const listen = (eventName) => {
      es.addEventListener(eventName, (ev) => {
        let data = {}
        try {
          data = ev.data ? JSON.parse(ev.data) : {}
        } catch {
          data = {}
        }
        handlers.onEvent?.(eventName, data)
      })
    }

    ;[
      'connected',
      'stage_pulse',
      'copilot_step',
      'metric_update',
      'job_progress',
      'relay_client_change',
      'ai_provider_change',
      'settings_change',
    ].forEach(listen)
  }

  connect()

  return () => {
    closed = true
    clearTimeout(retryTimer)
    if (es) es.close()
  }
}
