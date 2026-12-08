/**
 * 禾杨推流工坊 · 本机免费 Magpie (:3425) 统一零费用客户端
 *
 * 【铁血零烧钱红线】
 * 1. 代码层恒定锁死 ALLOW_PAID_FALLBACK = false，绝不调用任何 pricing > 0 的付费模型。
 * 2. 模型发现只认准纯免费池（优先 owned_by === 'gptfree-pool' 且支持文本输出的模型，
 *    绝不误调 tokenshop / fengbao-api / deepseek / gemini / openai / anthropic 等付费或中转池）。
 * 3. 自动适配 /v1/chat/completions 与 /v1/responses，自动剥离 <escape>...</escape> / <think>...</think> / Markdown 代码块。
 * 4. 任何离线、超时或格式异常均诚实返回原因供上层优雅降级至本地规则引擎。
 *
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { SECURITY_INVARIANTS } from '../config.mjs'

const ALLOW_PAID_FALLBACK = SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK // permanently false

const PAID_OR_RELAY_OWNERS = new Set([
  'tokenshop',
  'fengbao-api',
  'deepseek',
  'sub2api',
  'neko-api',
  'bonsai-27b',
  'gemini',
  'openai',
  'anthropic',
  'claude',
  'google',
  'xai',
  'moonshot',
  'zhipu',
  'aliyun',
  'volcengine',
])

const PREFERRED_FREE_MODEL_ORDER = [
  'gptfree-pool/auto',
  'gptfree-pool/gpt-6-mini',
  'gptfree-pool/gpt-5-6-mini',
  'gptfree-pool/gpt-6',
  'gptfree-pool/gpt-6-t-mini',
  'gptfree-pool/gpt-5-6-t-mini',
]

function hasPositivePricing(pricing) {
  if (!pricing || typeof pricing !== 'object') return false
  for (const val of Object.values(pricing)) {
    const n = Number(val)
    if (Number.isFinite(n) && n > 0) return true
  }
  return false
}

function hasExplicitZeroPricing(pricing) {
  if (!pricing || typeof pricing !== 'object') return false
  const vals = Object.values(pricing)
  if (vals.length === 0) return false
  return vals.every((v) => {
    const n = Number(v)
    return Number.isFinite(n) && n === 0
  })
}

function isImageOnlyModel(modelObj) {
  const id = String(modelObj?.id || '').toLowerCase()
  if (/image|dall-e|flux|midjourney|whisper|tts|embedding|rerank|video|sora|seedance/i.test(id)) {
    return true
  }
  const outputs = modelObj?.modalities?.output
  if (Array.isArray(outputs) && outputs.length > 0 && !outputs.includes('text')) {
    return true
  }
  return false
}

/**
 * 严格判定单个模型对象是否属于零费用文本推理模型
 */
export function isStrictlyFreeTextModel(modelObj) {
  if (!modelObj || typeof modelObj !== 'object') return false
  const id = String(modelObj.id || '').trim()
  if (!id) return false

  // 1. 只要有任何一项定价 > 0，直接铁血拦截
  if (hasPositivePricing(modelObj.pricing)) return false

  // 2. 排除纯生图/音频/向量模型
  if (isImageOnlyModel(modelObj)) return false

  const owner = String(modelObj.owned_by || '').trim().toLowerCase()

  // 3. Tier 1：本机 Magpie 明确标识的免费号池 (gptfree-pool) 或显式本地零费池
  if (owner === 'gptfree-pool' || id.toLowerCase().startsWith('gptfree-pool/')) {
    return true
  }

  // 4. 绝不碰已知付费中转供应商（即使其未在 /v1/models 填 pricing 字段）
  if (owner && PAID_OR_RELAY_OWNERS.has(owner)) {
    return false
  }

  // 5. Tier 2：显式零定价（pricing 全为 0）或明确标注 free/local/ollama 的免费文本模型
  if (hasExplicitZeroPricing(modelObj.pricing)) {
    return true
  }
  if (/(^|[\/:_-])(free|local|ollama)([\/:_-]|$)/i.test(id) || owner.includes('free') || owner === 'ollama' || owner === 'local') {
    return true
  }

  return false
}

function scoreFreeModel(modelObj) {
  const id = String(modelObj?.id || '')
  const exactIdx = PREFERRED_FREE_MODEL_ORDER.indexOf(id)
  if (exactIdx !== -1) return 1000 - exactIdx * 20
  const owner = String(modelObj?.owned_by || '').toLowerCase()
  let score = owner === 'gptfree-pool' ? 500 : 100
  if (/mini/i.test(id)) score += 30
  if (/auto/i.test(id)) score += 20
  if (/thinking|-t-/i.test(id)) score -= 15 // 非推理 mini 响应更快更稳
  return score
}

/**
 * 从本机 Magpie /v1/models 动态发现所有严格免费的文本模型
 */
export async function discoverFreeMagpieModels({
  magpieBaseUrl = 'http://127.0.0.1:3425',
  preferredModel = '',
  fetchFn = globalThis.fetch,
  timeoutMs = 4000,
} = {}) {
  const baseUrl = String(magpieBaseUrl || '').replace(/\/+$/, '')
  if (!baseUrl || typeof fetchFn !== 'function') {
    return {
      online: false,
      base_url: baseUrl,
      models: [],
      selected: null,
      allow_paid_fallback: ALLOW_PAID_FALLBACK,
      reason: '未配置本机 Magpie 地址',
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchFn(`${baseUrl}/v1/models`, { signal: controller.signal })
    if (!res.ok) {
      return {
        online: false,
        base_url: baseUrl,
        models: [],
        selected: null,
        allow_paid_fallback: ALLOW_PAID_FALLBACK,
        reason: `Magpie /v1/models 返回 HTTP ${res.status}`,
      }
    }
    const payload = await res.json()
    const allModels = Array.isArray(payload?.data) ? payload.data : []
    const freeModels = allModels
      .filter(isStrictlyFreeTextModel)
      .sort((a, b) => scoreFreeModel(b) - scoreFreeModel(a))

    if (freeModels.length === 0) {
      return {
        online: true,
        base_url: baseUrl,
        total_models: allModels.length,
        models: [],
        selected: null,
        allow_paid_fallback: ALLOW_PAID_FALLBACK,
        reason: '本机 Magpie 在线，但未发现符合零费用白名单的免费文本模型（已阻止调用付费模型）',
      }
    }

    let selected = freeModels[0]
    let rejectedPreferredReason = ''
    const pref = String(preferredModel || '').trim()
    if (pref) {
      const matchedFree = freeModels.find((m) => m.id === pref)
      if (matchedFree) {
        selected = matchedFree
      } else {
        rejectedPreferredReason = `指定模型 ${pref} 不在免费文本池白名单中，已自动切换为免费模型 ${selected.id}`
      }
    }

    return {
      online: true,
      base_url: baseUrl,
      total_models: allModels.length,
      free_count: freeModels.length,
      models: freeModels.map((m) => ({
        id: m.id,
        owned_by: m.owned_by || '',
        display_name: m.display_name || m.id,
        native_endpoints: Array.isArray(m.native_endpoints) ? m.native_endpoints : ['/v1/chat/completions'],
      })),
      selected: {
        id: selected.id,
        owned_by: selected.owned_by || '',
        display_name: selected.display_name || selected.id,
        native_endpoints: Array.isArray(selected.native_endpoints) ? selected.native_endpoints : ['/v1/chat/completions'],
      },
      rejected_preferred_reason: rejectedPreferredReason,
      allow_paid_fallback: ALLOW_PAID_FALLBACK,
      reason: '',
    }
  } catch (err) {
    return {
      online: false,
      base_url: baseUrl,
      models: [],
      selected: null,
      allow_paid_fallback: ALLOW_PAID_FALLBACK,
      reason: err?.name === 'AbortError'
        ? `连接本机 Magpie (${baseUrl}) 超时`
        : `本机 Magpie (${baseUrl}) 未启动或不可达 (${err?.message || 'offline'})`,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 清洗大模型输出（剥离 Magpie/GPT 免费池可能附带的 <escape>...</escape>、<think>...</think> 和代码块）
 */
export function cleanModelOutputText(rawText) {
  let text = String(rawText || '').trim()
  if (!text) return ''
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const escapeMatch = text.match(/<escape>([\s\S]*?)<\/escape>/i)
  if (escapeMatch) {
    text = escapeMatch[1].trim()
  } else {
    text = text.replace(/^<\/?escape>/gi, '').replace(/<\/?escape>$/gi, '').trim()
  }
  text = text.replace(/^```(?:json|JSON)?\s*/i, '').replace(/\s*```$/i, '').trim()
  return text
}

/**
 * 兼容 /v1/chat/completions 与 /v1/responses 两种响应格式提取纯文本
 */
export function extractTextFromMagpiePayload(data) {
  if (!data || typeof data !== 'object') return ''

  // 1. OpenAI Chat Completions 格式
  const chatContent = data?.choices?.[0]?.message?.content
  if (typeof chatContent === 'string' && chatContent.trim()) {
    return cleanModelOutputText(chatContent)
  }
  if (Array.isArray(chatContent)) {
    const joined = chatContent
      .map((part) => (typeof part === 'string' ? part : String(part?.text || '')))
      .join('\n')
    if (joined.trim()) return cleanModelOutputText(joined)
  }

  // 2. OpenAI Responses API 格式
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return cleanModelOutputText(data.output_text)
  }
  if (Array.isArray(data.output)) {
    const pieces = []
    for (const item of data.output) {
      if (typeof item?.text === 'string') pieces.push(item.text)
      if (Array.isArray(item?.content)) {
        for (const c of item.content) {
          if (typeof c?.text === 'string') pieces.push(c.text)
        }
      }
    }
    if (pieces.length > 0) return cleanModelOutputText(pieces.join('\n'))
  }

  return ''
}

/**
 * 容错提取并解析 JSON 对象
 */
export function parseJsonFromModelText(rawText) {
  const cleaned = cleanModelOutputText(rawText)
  if (!cleaned) return null
  try {
    return JSON.parse(cleaned)
  } catch {
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

async function invokeSingleEndpoint({
  baseUrl,
  endpoint,
  modelId,
  systemPrompt,
  userPrompt,
  temperature,
  maxTokens,
  fetchFn,
  timeoutMs,
}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const isGptFreePool = String(modelId || '').toLowerCase().startsWith('gptfree-pool/')
  try {
    const body = endpoint === '/v1/responses'
      ? {
          model: modelId,
          instructions: systemPrompt,
          input: userPrompt,
          ...(isGptFreePool ? {} : { max_output_tokens: maxTokens }),
        }
      : {
          model: modelId,
          ...(isGptFreePool ? {} : { temperature, max_tokens: maxTokens }),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }

    const res = await fetchFn(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const errText = await res.text()
        if (errText) detail += `: ${errText.slice(0, 120)}`
      } catch {}
      return { ok: false, status: res.status, timeout: false, reason: `${endpoint} 返回 ${detail}` }
    }

    const data = await res.json()
    const text = extractTextFromMagpiePayload(data)
    if (!text) {
      return { ok: false, status: 200, timeout: false, reason: `${endpoint} 返回空响应` }
    }
    return {
      ok: true,
      text,
      model: String(data?.model || modelId),
      endpoint,
      usage: data?.usage || null,
    }
  } catch (err) {
    const isTimeout = err?.name === 'AbortError'
    return {
      ok: false,
      status: 0,
      timeout: isTimeout,
      reason: isTimeout
        ? `${endpoint} 推理超时 (${timeoutMs}ms)`
        : `${endpoint} 请求失败 (${err?.message || 'error'})`,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 统一免费文本推理入口（自动选免费模型，优先 /v1/chat/completions，绝不触碰付费模型）
 */
export async function callMagpieFreeText({
  magpieBaseUrl = 'http://127.0.0.1:3425',
  preferredModel = '',
  systemPrompt = '你是专业的中文新媒体与内容增长顾问，请直接、简洁、落地地用简体中文回答。',
  userPrompt = '',
  temperature = 0.4,
  maxTokens = 900,
  timeoutMs = 26000,
  fetchFn = globalThis.fetch,
  redactFn = null,
} = {}) {
  const discovery = await discoverFreeMagpieModels({
    magpieBaseUrl,
    preferredModel,
    fetchFn,
    timeoutMs: Math.min(4000, timeoutMs),
  })

  if (!discovery.online || !discovery.selected) {
    return {
      ok: false,
      engine: 'local_rule_engine',
      model: '',
      allow_paid_fallback: ALLOW_PAID_FALLBACK,
      reason: discovery.reason || '未发现可用免费模型',
    }
  }

  const safeSystem = typeof redactFn === 'function' ? redactFn(systemPrompt) : systemPrompt
  const safeUser = typeof redactFn === 'function' ? redactFn(userPrompt) : userPrompt

  // 候选尝试：优先首选免费模型，若非超时类失败再试 1 个备选模型
  const candidates = [
    discovery.selected,
    ...discovery.models.filter((m) => m.id !== discovery.selected.id).slice(0, 1),
  ]

  let lastReason = '免费模型调用失败'
  for (const candidate of candidates) {
    const supportsResponses = Array.isArray(candidate.native_endpoints) && candidate.native_endpoints.includes('/v1/responses')
    const primaryAttempt = await invokeSingleEndpoint({
      baseUrl: discovery.base_url,
      endpoint: '/v1/chat/completions',
      modelId: candidate.id,
      systemPrompt: safeSystem,
      userPrompt: safeUser,
      temperature,
      maxTokens,
      fetchFn,
      timeoutMs,
    })

    if (primaryAttempt.ok) {
      return {
        ok: true,
        engine: 'magpie_free',
        model: primaryAttempt.model,
        endpoint: primaryAttempt.endpoint,
        text: primaryAttempt.text,
        usage: primaryAttempt.usage,
        allow_paid_fallback: ALLOW_PAID_FALLBACK,
        reason: '',
      }
    }

    lastReason = `${candidate.id} ${primaryAttempt.reason}`

    // 若 /v1/chat/completions 返回 400/404/405 且声明支持 /v1/responses，自动切原生端点
    if (!primaryAttempt.timeout && supportsResponses && [400, 404, 405, 422, 501].includes(primaryAttempt.status)) {
      const respAttempt = await invokeSingleEndpoint({
        baseUrl: discovery.base_url,
        endpoint: '/v1/responses',
        modelId: candidate.id,
        systemPrompt: safeSystem,
        userPrompt: safeUser,
        temperature,
        maxTokens,
        fetchFn,
        timeoutMs,
      })
      if (respAttempt.ok) {
        return {
          ok: true,
          engine: 'magpie_free',
          model: respAttempt.model,
          endpoint: respAttempt.endpoint,
          text: respAttempt.text,
          usage: respAttempt.usage,
          allow_paid_fallback: ALLOW_PAID_FALLBACK,
          reason: '',
        }
      }
      lastReason = `${candidate.id} ${respAttempt.reason}`
    }

    // 若已发生超时，不再反复串行等待过久
    if (primaryAttempt.timeout) {
      break
    }
  }

  return {
    ok: false,
    engine: 'local_rule_engine',
    model: '',
    allow_paid_fallback: ALLOW_PAID_FALLBACK,
    reason: lastReason,
  }
}

/**
 * 统一免费结构化 JSON 推理入口
 */
export async function callMagpieFreeJson(options = {}) {
  const res = await callMagpieFreeText({
    ...options,
    systemPrompt: `${options.systemPrompt || '你是资深新媒体专家。'} 请严格只输出一个合法 JSON 对象，不要使用 Markdown 代码块，不要输出额外解释。`,
  })
  if (!res.ok) return res

  const parsed = parseJsonFromModelText(res.text)
  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      engine: 'local_rule_engine',
      model: res.model,
      allow_paid_fallback: ALLOW_PAID_FALLBACK,
      reason: `免费模型 (${res.model}) 返回内容无法解析为合法 JSON`,
    }
  }

  return {
    ...res,
    json: parsed,
  }
}
