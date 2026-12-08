/**
 * 禾杨推流工坊 · 开放式多模型 AI 算力路由引擎 (Model Router)
 *
 * 设计原则：
 * 1. 完全开放：支持本机 Magpie / Ollama，以及 DeepSeek / OpenAI / 通义千问 / 智谱 GLM /
 *    硅基流动 / OpenRouter / New API(One API) 中转站 / 任意 OpenAI 兼容接口。
 * 2. 精准防烧钱护栏：
 *    - 手动交互 (executionContext === 'interactive')：始终尊重用户亲选的当前激活主模型，绝不瞎拦。
 *    - 无人值守后台批跑 (executionContext === 'auto_batch')：当 app_settings.auto_batch_free_only === true 时，
 *      严格拦截收费供应商，只允许 is_free_or_local === 1 的本地/免费模型，杜绝后台静默扣费！
 * 3. AES-256-GCM 零明文托管：所有 API Key 经 CredentialVault 密文落库，接口 0 明文回显、Prompt 0 注入。
 *
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { BRAND_COPYRIGHT, SECURITY_INVARIANTS } from '../config.mjs'
import { nowIso, safeJsonParse } from '../db.mjs'
import {
  cleanModelOutputText,
  discoverFreeMagpieModels,
  extractTextFromMagpiePayload,
  isStrictlyFreeTextModel,
} from './magpie-free-client.mjs'

export const DEFAULT_LOCAL_MAGPIE_ID = 'prov_local_magpie'
export const DEFAULT_LOCAL_MAGPIE_IMAGE_ID = 'prov_local_magpie_image'

export const AI_PROVIDER_PRESETS = Object.freeze([
  {
    preset: 'deepseek',
    name: 'DeepSeek 官方',
    base_url: 'https://api.deepseek.com/v1',
    model_id: 'deepseek-chat',
    default_model: 'deepseek-chat',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_compat',
    description: '高性价比中文深度推理与爆款文案主力接口',
  },
  {
    preset: 'openai',
    name: 'OpenAI 官方',
    base_url: 'https://api.openai.com/v1',
    model_id: 'gpt-4o-mini',
    default_model: 'gpt-4o-mini',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_compat',
    description: 'OpenAI 官方 GPT 系列稳定接口',
  },
  {
    preset: 'qwen',
    name: '通义千问 (阿里云百炼)',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model_id: 'qwen-plus',
    default_model: 'qwen-plus',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_compat',
    description: '阿里云百炼 DashScope OpenAI 兼容接口',
  },
  {
    preset: 'zhipu',
    name: '智谱 GLM',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    model_id: 'glm-4-flash',
    default_model: 'glm-4-flash',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_compat',
    description: '智谱开放平台 GLM 系列（支持免费 Flash 档与旗舰档）',
  },
  {
    preset: 'siliconflow',
    name: '硅基流动 (SiliconFlow)',
    base_url: 'https://api.siliconflow.cn/v1',
    model_id: 'deepseek-ai/DeepSeek-V3',
    default_model: 'deepseek-ai/DeepSeek-V3',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_compat',
    description: '国内高速 DeepSeek / Qwen 聚合推理平台',
  },
  {
    preset: 'openrouter',
    name: 'OpenRouter 聚合',
    base_url: 'https://openrouter.ai/api/v1',
    model_id: 'google/gemini-2.5-flash',
    default_model: 'google/gemini-2.5-flash',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_compat',
    description: '全球主流模型统一路由（Gemini / Claude / GPT / DeepSeek）',
  },
  {
    preset: 'newapi',
    name: 'New API / One API 中转站',
    base_url: 'https://api.heyangai.com/v1',
    model_id: 'gpt-4o-mini',
    default_model: 'gpt-4o-mini',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_compat',
    description: '兼容任意自建或第三方 New API / One API 中转站地址',
  },
  {
    preset: 'ollama',
    name: 'Ollama 本机大模型',
    base_url: 'http://127.0.0.1:11434/v1',
    model_id: 'qwen2.5:7b',
    default_model: 'qwen2.5:7b',
    is_free_or_local: true,
    requires_api_key: false,
    protocol: 'openai_compat',
    description: '本机离线 Ollama 免费推理，零额外费用且数据不出本机',
  },
  {
    preset: 'magpie',
    name: '本机 Magpie 聚合',
    base_url: 'http://127.0.0.1:3425/v1',
    model_id: 'auto',
    default_model: 'auto',
    is_free_or_local: true,
    requires_api_key: false,
    protocol: 'openai_compat',
    description: '默认自动发现免费池，也可一键拉取并自由指定 Magpie 上挂载的任意强模型',
  },
  {
    preset: 'custom',
    name: '自定义 OpenAI 兼容接口',
    base_url: '',
    model_id: '',
    default_model: '',
    is_free_or_local: false,
    requires_api_key: false,
    protocol: 'openai_compat',
    description: '填写任意 OpenAI 兼容 Base URL 与任意模型 ID',
  },
])

export const AI_IMAGE_PROVIDER_PRESETS = Object.freeze([
  {
    preset: 'magpie_image',
    name: '本机 Magpie 生图池',
    base_url: 'http://127.0.0.1:3425/v1',
    model_id: 'gptfree-pool/gpt-image-2',
    default_model: 'gptfree-pool/gpt-image-2',
    is_free_or_local: true,
    requires_api_key: false,
    protocol: 'openai_images',
    capability: 'image',
    description: '默认零费用本机 Magpie 生图号池，支持一键拉取 gpt-image-2 / 2.6 等多款生图模型',
  },
  {
    preset: 'openai_image',
    name: 'OpenAI 官方生图',
    base_url: 'https://api.openai.com/v1',
    model_id: 'gpt-image-1',
    default_model: 'gpt-image-1',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_images',
    capability: 'image',
    description: 'OpenAI 官方 GPT Image 1 / DALL·E 3 高清商业生图接口',
  },
  {
    preset: 'siliconflow_image',
    name: '硅基流动 Flux / Kolors',
    base_url: 'https://api.siliconflow.cn/v1',
    model_id: 'black-forest-labs/FLUX.1-schnell',
    default_model: 'black-forest-labs/FLUX.1-schnell',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_images',
    capability: 'image',
    description: '国内高速 Flux / 可图 Kolors 商业配图接口，出图快且稳定',
  },
  {
    preset: 'zhipu_image',
    name: '智谱 CogView',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    model_id: 'cogview-3-flash',
    default_model: 'cogview-3-flash',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_images',
    capability: 'image',
    description: '智谱开放平台 CogView 系列中文审美生图模型（含免费 Flash 档）',
  },
  {
    preset: 'newapi_image',
    name: 'New API / One API 生图',
    base_url: 'https://api.heyangai.com/v1',
    model_id: 'gpt-image-1',
    default_model: 'gpt-image-1',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_images',
    capability: 'image',
    description: '兼容任意自建或第三方 New API / One API 中转站生图接口',
  },
  {
    preset: 'gemini_image',
    name: 'Gemini 多模态生图',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model_id: 'gemini-2.5-flash-image-preview',
    default_model: 'gemini-2.5-flash-image-preview',
    is_free_or_local: false,
    requires_api_key: true,
    protocol: 'openai_chat_image',
    capability: 'image',
    description: 'Google Gemini 原生多模态对话生图接口（自动解析内联图片）',
  },
  {
    preset: 'custom_image',
    name: '自定义生图接口',
    base_url: '',
    model_id: '',
    default_model: '',
    is_free_or_local: false,
    requires_api_key: false,
    protocol: 'openai_images',
    capability: 'image',
    description: '填写任意 OpenAI Images 兼容或对话返图 Base URL 与模型 ID',
  },
])

const PRESET_MAP = new Map(AI_PROVIDER_PRESETS.map((p) => [p.preset, p]))
const IMAGE_PRESET_MAP = new Map(AI_IMAGE_PROVIDER_PRESETS.map((p) => [p.preset, p]))
const ALL_PRESET_MAP = new Map([...PRESET_MAP.entries(), ...IMAGE_PRESET_MAP.entries()])

const PRESET_RECOMMENDED_MODELS = Object.freeze({
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
  qwen: ['qwen-plus', 'qwen-max', 'qwen-turbo'],
  zhipu: ['glm-4-flash', 'glm-4-plus', 'glm-4-air'],
  siliconflow: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-72B-Instruct'],
  openrouter: ['google/gemini-2.5-flash', 'anthropic/claude-3.7-sonnet', 'deepseek/deepseek-chat:free'],
  newapi: ['gpt-4o-mini', 'deepseek-chat', 'claude-3-7-sonnet'],
  ollama: ['qwen2.5:7b', 'deepseek-r1:8b', 'llama3.1:8b'],
  magpie: ['auto', 'gptfree-pool/auto'],
  custom: [],
  magpie_image: [
    'gptfree-pool/gpt-image-2',
    'gptfree-pool/gpt-image-2.6',
    'gptfree-pool/gpt-image-2.6-flare',
    'gptfree-pool/gpt-image-2.6-sunburst',
  ],
  openai_image: ['gpt-image-1', 'dall-e-3'],
  siliconflow_image: ['black-forest-labs/FLUX.1-schnell', 'Kwai-Kolors/Kolors', 'black-forest-labs/FLUX.1-dev'],
  zhipu_image: ['cogview-3-flash', 'cogview-4'],
  newapi_image: ['gpt-image-1', 'dall-e-3', 'flux-pro'],
  gemini_image: ['gemini-2.5-flash-image-preview', 'gemini-2.0-flash-preview-image-generation'],
  custom_image: [],
})

const IMAGE_MODEL_ID_RE = /image|flux|dall|imagen|cogview|kolors|seedream|wanx|recraft|ideogram|midjourney|sdxl|stable-diffusion/i
const IMAGE_ASPECT_SIZES = Object.freeze({
  '3:4': '1024x1536',
  '1:1': '1024x1024',
  '16:9': '1536x1024',
})
const PAID_RELAY_OWNERS = new Set([
  'tokenshop', 'fengbao-api', 'deepseek', 'sub2api', 'neko-api', 'bonsai-27b',
  'gemini', 'openai', 'anthropic', 'claude', 'google', 'xai', 'moonshot', 'zhipu', 'aliyun', 'volcengine',
])

const CATALOG_CACHE_TTL_MS = 90_000
const CATALOG_PROBE_TIMEOUT_MS = 2500
const catalogProbeCacheByDb = new WeakMap()

function getDbCatalogCache(db) {
  if (!db || typeof db !== 'object') return null
  let cache = catalogProbeCacheByDb.get(db)
  if (!cache) {
    cache = new Map()
    catalogProbeCacheByDb.set(db, cache)
  }
  return cache
}

export function invalidateAiModelsCatalogCache(db, providerId = '') {
  const cache = getDbCatalogCache(db)
  if (!cache) return
  if (!providerId) {
    cache.clear()
    return
  }
  const prefix = `${providerId}|`
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key)
  }
}

function buildDefaultSettings(config = {}) {
  return {
    auto_batch_free_only: true,
    so_guide_url: String(config?.soGuideUrl || 'https://so.heyangai.com').replace(/\/+$/, ''),
    community_contact: `QQ群 ${BRAND_COPYRIGHT.qqGroup}`,
    brand_signature: '禾杨推流工坊',
  }
}

export function normalizeBaseUrl(rawUrl) {
  const s = String(rawUrl || '').trim().replace(/\/+$/, '')
  if (!s) return ''
  let parsed
  try {
    parsed = new URL(s)
  } catch {
    const err = new Error('INVALID_BASE_URL: 接口地址必须是合法的 http:// 或 https:// URL')
    err.statusCode = 400
    err.code = 'INVALID_BASE_URL'
    throw err
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    const err = new Error('INVALID_BASE_URL: 接口地址仅支持 http:// 或 https:// 协议')
    err.statusCode = 400
    err.code = 'INVALID_BASE_URL'
    throw err
  }
  return s
}

/**
 * 智能拼接 OpenAI 兼容端点，兼容：
 * - https://api.deepseek.com      -> https://api.deepseek.com/v1/chat/completions
 * - https://api.deepseek.com/v1   -> https://api.deepseek.com/v1/chat/completions
 * - https://open.bigmodel.cn/api/paas/v4 -> https://open.bigmodel.cn/api/paas/v4/chat/completions
 * - http://127.0.0.1:3425         -> http://127.0.0.1:3425/v1/models
 */
export function buildProviderEndpointUrl(baseUrl, suffix = '/chat/completions') {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '')
  const cleanSuffix = suffix.startsWith('/') ? suffix : `/${suffix}`
  if (!cleanBase) return ''
  if (cleanBase.toLowerCase().endsWith(cleanSuffix.toLowerCase())) {
    return cleanBase
  }
  // 去掉误填的端点后缀再重拼
  const strippedEndpoint = cleanBase.replace(/\/(chat\/completions|responses|images\/generations|models)$/i, '')
  if (/\/v\d+(?:alpha|beta)?(?:\/openai)?$/i.test(strippedEndpoint)) {
    return `${strippedEndpoint}${cleanSuffix}`
  }
  return `${strippedEndpoint}/v1${cleanSuffix}`
}

function isLocalhostUrl(urlStr = '') {
  try {
    const u = new URL(urlStr)
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1'
  } catch {
    return false
  }
}

export function normalizeCapability(rawCapability = '', preset = '', protocol = '') {
  const cleanCap = String(rawCapability || '').trim().toLowerCase()
  if (cleanCap === 'image' || cleanCap === 'text') return cleanCap
  const cleanPreset = String(preset || '').trim().toLowerCase()
  if (IMAGE_PRESET_MAP.has(cleanPreset)) return 'image'
  const cleanProto = String(protocol || '').trim().toLowerCase()
  if (cleanProto === 'openai_images' || cleanProto === 'openai_chat_image') return 'image'
  return 'text'
}

export function isImageCapableModel(modelObj) {
  if (!modelObj || typeof modelObj !== 'object') return false
  const outputs = modelObj?.modalities?.output
  if (Array.isArray(outputs) && outputs.some((o) => String(o || '').toLowerCase() === 'image')) {
    return true
  }
  const id = String(modelObj?.id || modelObj?.name || '').trim()
  if (!id) return false
  return IMAGE_MODEL_ID_RE.test(id)
}

function hasPositiveModelPricing(pricing) {
  if (!pricing || typeof pricing !== 'object') return false
  for (const val of Object.values(pricing)) {
    const n = Number(val)
    if (Number.isFinite(n) && n > 0) return true
  }
  return false
}

function hasZeroModelPricing(pricing) {
  if (!pricing || typeof pricing !== 'object') return false
  const vals = Object.values(pricing)
  if (vals.length === 0) return false
  return vals.every((v) => {
    const n = Number(v)
    return Number.isFinite(n) && n === 0
  })
}

export function isStrictlyFreeImageModel(modelObj) {
  if (!modelObj || typeof modelObj !== 'object') return false
  const id = String(modelObj.id || '').trim()
  if (!id) return false
  if (hasPositiveModelPricing(modelObj.pricing)) return false

  const owner = String(modelObj.owned_by || '').trim().toLowerCase()
  if (owner === 'gptfree-pool' || id.toLowerCase().startsWith('gptfree-pool/')) {
    return true
  }
  if (owner && PAID_RELAY_OWNERS.has(owner)) {
    return false
  }
  if (hasZeroModelPricing(modelObj.pricing)) {
    return true
  }
  if (/(^|[\/:_-])(free|local|ollama)([\/:_-]|$)/i.test(id) || owner.includes('free') || owner === 'local') {
    return true
  }
  return false
}

function inferFreeOrLocal({ preset, baseUrl, modelId, capability = 'text', explicitValue }) {
  if (explicitValue !== undefined && explicitValue !== null && explicitValue !== '') {
    return Boolean(explicitValue === true || explicitValue === 1 || explicitValue === '1' || explicitValue === 'true')
  }
  const cleanPreset = String(preset || '').toLowerCase()
  const cleanModel = String(modelId || '').trim()
  const cap = normalizeCapability(capability, cleanPreset)

  if (cap === 'image') {
    if (cleanPreset === 'magpie_image') {
      if (!cleanModel || cleanModel.toLowerCase() === 'auto') return true
      return isStrictlyFreeImageModel({ id: cleanModel, owned_by: cleanModel.includes('/') ? cleanModel.split('/')[0] : '' })
    }
    if (/:free$/i.test(cleanModel)) return true
    if (cleanPreset === 'custom_image' && isLocalhostUrl(baseUrl)) return true
    const imgPresetMeta = IMAGE_PRESET_MAP.get(cleanPreset)
    return Boolean(imgPresetMeta?.is_free_or_local)
  }

  if (cleanPreset === 'ollama') return true
  if (cleanPreset === 'magpie') {
    if (!cleanModel || cleanModel.toLowerCase() === 'auto') return true
    return isStrictlyFreeTextModel({ id: cleanModel, owned_by: cleanModel.includes('/') ? cleanModel.split('/')[0] : '' })
  }
  if (/:free$/i.test(cleanModel)) {
    return true
  }
  if (cleanPreset === 'custom' && isLocalhostUrl(baseUrl)) {
    return true
  }
  const presetMeta = ALL_PRESET_MAP.get(cleanPreset)
  return Boolean(presetMeta?.is_free_or_local)
}

function isNonTextOnlyModel(modelObj) {
  const id = String(modelObj?.id || '').toLowerCase()
  if (/(^|[\/:_-])(dall-e|flux|midjourney|whisper|tts|embedding|text-embedding|bge-|rerank|sora|seedance|gpt-image|imagen|cogview|kolors|seedream|wanx|recraft|ideogram|sdxl|stable-diffusion)/i.test(id)) {
    return true
  }
  const outputs = modelObj?.modalities?.output
  if (Array.isArray(outputs) && outputs.length > 0 && !outputs.includes('text')) {
    return true
  }
  return false
}

function guessModelIsFree(modelObj, preset = '', baseUrl = '', capability = 'text') {
  const cleanPreset = String(preset || '').toLowerCase()
  const cap = normalizeCapability(capability, cleanPreset)
  const id = String(modelObj?.id || '').toLowerCase()

  if (cap === 'image') {
    if (cleanPreset === 'magpie_image' || cleanPreset === 'magpie') {
      return isStrictlyFreeImageModel(modelObj)
    }
    if (isStrictlyFreeImageModel(modelObj)) return true
    if (/:free$/i.test(id) || /^cogview-3-flash/i.test(id)) return true
    if (isLocalhostUrl(baseUrl) && (cleanPreset === 'custom_image' || cleanPreset === 'custom')) return true
    return false
  }

  if (cleanPreset === 'ollama') return true
  if (cleanPreset === 'magpie') {
    return isStrictlyFreeTextModel(modelObj)
  }
  if (isStrictlyFreeTextModel(modelObj)) return true
  if (/:free$/i.test(id) || /^glm-4-flash/i.test(id)) return true
  if (isLocalhostUrl(baseUrl) && cleanPreset === 'custom') return true
  return false
}

export function ensureAiAndSettingsDefaults(db, config = {}) {
  if (!db) return
  const ts = nowIso()
  const defaults = buildDefaultSettings(config)

  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO app_settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
  `)
  for (const [k, v] of Object.entries(defaults)) {
    insertSetting.run(k, JSON.stringify(v), ts)
  }

  const rawMagpieBase = String(config?.magpieBaseUrl || 'http://127.0.0.1:3425').replace(/\/+$/, '')
  const defaultBaseUrl = /\/v\d+$/i.test(rawMagpieBase) ? rawMagpieBase : `${rawMagpieBase}/v1`

  const seededRow = db.prepare("SELECT value_json FROM app_settings WHERE key = '_ai_providers_seeded'").get()
  const textCountRow = db.prepare("SELECT COUNT(*) AS c FROM ai_providers WHERE capability = 'text'").get()
  const textCount = Number(textCountRow?.c || 0)

  if (textCount === 0 && !seededRow) {
    const defaultModel = String(config?.magpieModel || '').trim() || 'auto'

    db.prepare(`
      INSERT OR IGNORE INTO ai_providers (
        id, name, preset, base_url, model_id, api_key_vault_key,
        is_active, is_free_or_local, protocol, capability, extra_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '', 1, 1, 'openai_compat', 'text', '{}', ?, ?)
    `).run(
      DEFAULT_LOCAL_MAGPIE_ID,
      '本机 Magpie 聚合（自动发现）',
      'magpie',
      defaultBaseUrl,
      defaultModel,
      ts,
      ts,
    )
    insertSetting.run('_ai_providers_seeded', JSON.stringify(true), ts)
  }

  const imageSeededRow = db.prepare("SELECT value_json FROM app_settings WHERE key = '_ai_image_providers_seeded'").get()
  const imageCountRow = db.prepare("SELECT COUNT(*) AS c FROM ai_providers WHERE capability = 'image'").get()
  const imageCount = Number(imageCountRow?.c || 0)

  if (imageCount === 0 && !imageSeededRow) {
    const defaultImageModel = String(config?.magpieImageModel || '').trim() || 'gptfree-pool/gpt-image-2'

    db.prepare(`
      INSERT OR IGNORE INTO ai_providers (
        id, name, preset, base_url, model_id, api_key_vault_key,
        is_active, is_free_or_local, protocol, capability, extra_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '', 1, 1, 'openai_images', 'image', '{}', ?, ?)
    `).run(
      DEFAULT_LOCAL_MAGPIE_IMAGE_ID,
      '本机 Magpie 生图池（免费）',
      'magpie_image',
      defaultBaseUrl,
      defaultImageModel,
      ts,
      ts,
    )
    insertSetting.run('_ai_image_providers_seeded', JSON.stringify(true), ts)
  }
}

/* ==================== 1. 应用设置 CRUD ==================== */

export function getAppSettings(db, config = {}) {
  const defaults = buildDefaultSettings(config)
  if (!db) return defaults
  ensureAiAndSettingsDefaults(db, config)

  const rows = db.prepare("SELECT key, value_json FROM app_settings WHERE key NOT LIKE '\\_%' ESCAPE '\\'").all()
  const out = { ...defaults }
  for (const row of rows) {
    if (Object.prototype.hasOwnProperty.call(defaults, row.key)) {
      out[row.key] = safeJsonParse(row.value_json, defaults[row.key])
    }
  }
  out.auto_batch_free_only = Boolean(out.auto_batch_free_only)
  out.so_guide_url = String(out.so_guide_url || defaults.so_guide_url).trim().replace(/\/+$/, '')
  out.community_contact = String(out.community_contact || defaults.community_contact).trim()
  out.brand_signature = String(out.brand_signature || defaults.brand_signature).trim()
  return out
}

export function updateAppSettings(db, patch = {}, { config = {}, sseBus = null } = {}) {
  ensureAiAndSettingsDefaults(db, config)
  const current = getAppSettings(db, config)
  const next = { ...current }

  if (patch.auto_batch_free_only !== undefined) {
    next.auto_batch_free_only = Boolean(patch.auto_batch_free_only)
  }
  if (patch.so_guide_url !== undefined) {
    const val = String(patch.so_guide_url || '').trim().replace(/\/+$/, '')
    if (val) {
      normalizeBaseUrl(val)
      next.so_guide_url = val
    } else {
      next.so_guide_url = buildDefaultSettings(config).so_guide_url
    }
  }
  if (patch.community_contact !== undefined) {
    next.community_contact = String(patch.community_contact || '').trim().slice(0, 120)
  }
  if (patch.brand_signature !== undefined) {
    next.brand_signature = String(patch.brand_signature || '').trim().slice(0, 60) || '禾杨推流工坊'
  }

  const ts = nowIso()
  const stmt = db.prepare(`
    INSERT INTO app_settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = excluded.updated_at
  `)

  for (const key of ['auto_batch_free_only', 'so_guide_url', 'community_contact', 'brand_signature']) {
    stmt.run(key, JSON.stringify(next[key]), ts)
  }

  if (sseBus) {
    sseBus.emit('settings_change', { settings: next, updated_at: ts })
  }

  return next
}

/* ==================== 2. AI 供应商 CRUD（0 明文回显） ==================== */

function getVaultMaskedPreview(db, vaultKey) {
  if (!db || !vaultKey) return null
  const row = db.prepare('SELECT masked_preview FROM vault_secrets WHERE key_name = ?').get(vaultKey)
  return row ? String(row.masked_preview || '***') : null
}

function formatProviderRow(db, row) {
  if (!row) return null
  const masked = getVaultMaskedPreview(db, row.api_key_vault_key)
  const capability = normalizeCapability(row.capability, row.preset, row.protocol)
  return {
    id: row.id,
    name: row.name,
    preset: row.preset,
    base_url: row.base_url,
    model_id: row.model_id,
    capability,
    is_active: Boolean(row.is_active),
    is_free_or_local: Boolean(row.is_free_or_local),
    has_api_key: Boolean(masked),
    api_key_masked: masked || '',
    protocol: row.protocol || (capability === 'image' ? 'openai_images' : 'openai_compat'),
    extra: safeJsonParse(row.extra_json, {}),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function listAiProviders(db, { config = {}, capability = '' } = {}) {
  ensureAiAndSettingsDefaults(db, config)
  const settings = getAppSettings(db, config)
  const rows = db.prepare(`
    SELECT * FROM ai_providers
    ORDER BY is_active DESC, updated_at DESC, created_at ASC
  `).all()
  const formatted = rows.map((r) => formatProviderRow(db, r))
  const textProviders = formatted.filter((p) => p.capability !== 'image')
  const imageProviders = formatted.filter((p) => p.capability === 'image')
  const activeText = textProviders.find((p) => p.is_active) || textProviders[0] || null
  const activeImage = imageProviders.find((p) => p.is_active) || imageProviders[0] || null
  const filterCap = String(capability || '').trim().toLowerCase()

  return {
    presets: AI_PROVIDER_PRESETS,
    image_presets: AI_IMAGE_PROVIDER_PRESETS,
    active_provider_id: activeText ? activeText.id : '',
    active_provider: activeText,
    active_image_provider_id: activeImage ? activeImage.id : '',
    active_image_provider: activeImage,
    auto_batch_free_only: settings.auto_batch_free_only,
    providers: textProviders,
    image_providers: imageProviders,
    ...(filterCap === 'image' ? { items: imageProviders } : filterCap === 'text' ? { items: textProviders } : {}),
  }
}

export function getActiveAiProviderRow(db, { config = {}, providerId = '', capability = 'text' } = {}) {
  if (!db) return null
  ensureAiAndSettingsDefaults(db, config)
  if (providerId) {
    const byId = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(String(providerId).trim())
    if (byId) return byId
  }
  const cap = capability === 'image' ? 'image' : 'text'
  const active = db.prepare('SELECT * FROM ai_providers WHERE capability = ? AND is_active = 1 ORDER BY updated_at DESC LIMIT 1').get(cap)
  if (active) return active
  return db.prepare('SELECT * FROM ai_providers WHERE capability = ? ORDER BY updated_at DESC LIMIT 1').get(cap) || null
}

export function getActiveAiImageRow(db, { config = {}, providerId = '' } = {}) {
  return getActiveAiProviderRow(db, { config, providerId, capability: 'image' })
}

export function getActiveAiSummary(db, { config = {} } = {}) {
  if (!db) return null
  ensureAiAndSettingsDefaults(db, config)
  const row = getActiveAiProviderRow(db, { config, capability: 'text' })
  const settings = getAppSettings(db, config)
  if (!row) {
    return {
      configured: false,
      id: '',
      name: '未配置模型（本地规则引擎）',
      preset: 'none',
      capability: 'text',
      base_url: '',
      model_id: 'local-rule-engine',
      is_free_or_local: true,
      has_api_key: false,
      api_key_masked: '',
      auto_batch_free_only: settings.auto_batch_free_only,
    }
  }
  const formatted = formatProviderRow(db, row)
  return {
    configured: true,
    id: formatted.id,
    name: formatted.name,
    preset: formatted.preset,
    capability: 'text',
    base_url: formatted.base_url,
    model_id: formatted.model_id,
    is_free_or_local: formatted.is_free_or_local,
    has_api_key: formatted.has_api_key,
    api_key_masked: formatted.api_key_masked,
    auto_batch_free_only: settings.auto_batch_free_only,
  }
}

export function getActiveAiImageSummary(db, { config = {} } = {}) {
  if (!db) return null
  ensureAiAndSettingsDefaults(db, config)
  const row = getActiveAiImageRow(db, { config })
  const settings = getAppSettings(db, config)
  if (!row) {
    return {
      configured: false,
      id: '',
      name: '未配置生图模型（纯矢量模板）',
      preset: 'none',
      capability: 'image',
      protocol: 'openai_images',
      base_url: '',
      model_id: '',
      is_free_or_local: true,
      has_api_key: false,
      api_key_masked: '',
      auto_batch_free_only: settings.auto_batch_free_only,
    }
  }
  const formatted = formatProviderRow(db, row)
  return {
    configured: true,
    id: formatted.id,
    name: formatted.name,
    preset: formatted.preset,
    capability: 'image',
    protocol: formatted.protocol,
    base_url: formatted.base_url,
    model_id: formatted.model_id,
    is_free_or_local: formatted.is_free_or_local,
    has_api_key: formatted.has_api_key,
    api_key_masked: formatted.api_key_masked,
    auto_batch_free_only: settings.auto_batch_free_only,
  }
}

export function upsertAiProvider(db, payload = {}, { config = {}, vault = null, sseBus = null } = {}) {
  ensureAiAndSettingsDefaults(db, config)

  const existingId = String(payload.id || '').trim()
  let existing = existingId
    ? db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(existingId)
    : null

  const rawPreset = String(payload.preset || existing?.preset || (payload.capability === 'image' ? 'custom_image' : 'custom')).trim().toLowerCase()
  const capability = normalizeCapability(
    payload.capability || existing?.capability,
    rawPreset,
    payload.protocol || existing?.protocol,
  )

  const preset = capability === 'image'
    ? (IMAGE_PRESET_MAP.has(rawPreset) ? rawPreset : 'custom_image')
    : (PRESET_MAP.has(rawPreset) ? rawPreset : 'custom')
  const presetDefaults = ALL_PRESET_MAP.get(preset) || (capability === 'image' ? IMAGE_PRESET_MAP.get('custom_image') : PRESET_MAP.get('custom'))

  const name = String(payload.name || existing?.name || presetDefaults.name || (capability === 'image' ? '自定义生图模型' : '自定义模型')).trim().slice(0, 80)
  const rawBaseUrl = payload.base_url !== undefined
    ? payload.base_url
    : (existing?.base_url || presetDefaults.base_url)
  const baseUrl = normalizeBaseUrl(rawBaseUrl)
  if (!baseUrl) {
    const err = new Error('MISSING_BASE_URL: 请填写供应商接口地址 (base_url)')
    err.statusCode = 400
    err.code = 'MISSING_BASE_URL'
    throw err
  }

  const modelId = String(
    payload.model_id !== undefined ? payload.model_id : (existing?.model_id || presetDefaults.model_id || ''),
  ).trim()
  if (!modelId) {
    const err = new Error('MISSING_MODEL_ID: 请填写或拉取选择模型 ID (model_id)')
    err.statusCode = 400
    err.code = 'MISSING_MODEL_ID'
    throw err
  }

  // 无 id 新增时按 (capability, base_url, model_id, name) 幂等防重：命中则就地更新而非重复插入垃圾记录
  if (!existing && !existingId) {
    existing = db.prepare(`
      SELECT * FROM ai_providers
      WHERE capability = ?
        AND lower(base_url) = lower(?)
        AND lower(model_id) = lower(?)
        AND lower(name) = lower(?)
      ORDER BY updated_at DESC
      LIMIT 1
    `).get(capability, baseUrl, modelId, name) || null
  }

  const id = existing
    ? existing.id
    : (existingId && /^[A-Za-z0-9_-]{3,48}$/.test(existingId)
      ? existingId
      : `prov_${preset}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`)

  const validProtocols = capability === 'image'
    ? ['openai_images', 'openai_chat_image']
    : ['openai_compat', 'openai_responses']
  const defaultProtocol = presetDefaults?.protocol || (capability === 'image' ? 'openai_images' : 'openai_compat')
  const protocol = validProtocols.includes(String(payload.protocol || ''))
    ? String(payload.protocol)
    : (validProtocols.includes(String(existing?.protocol || '')) ? String(existing.protocol) : defaultProtocol)

  const isFreeOrLocal = inferFreeOrLocal({
    preset,
    baseUrl,
    modelId,
    capability,
    explicitValue: payload.is_free_or_local,
  }) ? 1 : 0

  const extra = payload.extra && typeof payload.extra === 'object'
    ? payload.extra
    : (existing ? safeJsonParse(existing.extra_json, {}) : {})

  // API Key 密文托管（仅经 AES-256-GCM 写入 vault_secrets）
  let vaultKey = existing?.api_key_vault_key || ''
  const rawApiKey = typeof payload.api_key === 'string' ? payload.api_key.trim() : ''
  if (payload.clear_api_key === true && vaultKey && vault) {
    vault.deleteItem(vaultKey)
    vaultKey = ''
  } else if (rawApiKey) {
    if (!vault) {
      const err = new Error('VAULT_UNAVAILABLE: 加密金库未初始化')
      err.statusCode = 500
      throw err
    }
    vaultKey = `ai_key_${id}`
    vault.setItem({
      key: vaultKey,
      value: rawApiKey,
      label: `${name} API Key`,
      provider: preset,
    })
  }

  const ts = nowIso()
  const activeCount = Number(
    db.prepare('SELECT COUNT(*) AS c FROM ai_providers WHERE capability = ? AND is_active = 1').get(capability)?.c || 0,
  )
  const shouldActivate = payload.activate === true || payload.is_active === true || (activeCount === 0)

  if (shouldActivate) {
    db.prepare('UPDATE ai_providers SET is_active = 0 WHERE capability = ?').run(capability)
  }

  const isActiveVal = shouldActivate ? 1 : (existing ? existing.is_active : 0)

  if (existing) {
    db.prepare(`
      UPDATE ai_providers SET
        name = ?,
        preset = ?,
        base_url = ?,
        model_id = ?,
        api_key_vault_key = ?,
        is_active = ?,
        is_free_or_local = ?,
        protocol = ?,
        capability = ?,
        extra_json = ?,
        updated_at = ?
      WHERE id = ?
    `).run(name, preset, baseUrl, modelId, vaultKey, isActiveVal, isFreeOrLocal, protocol, capability, JSON.stringify(extra), ts, id)
  } else {
    db.prepare(`
      INSERT INTO ai_providers (
        id, name, preset, base_url, model_id, api_key_vault_key,
        is_active, is_free_or_local, protocol, capability, extra_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, name, preset, baseUrl, modelId, vaultKey, isActiveVal, isFreeOrLocal, protocol, capability, JSON.stringify(extra), ts, ts)
  }

  const saved = formatProviderRow(db, db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(id))
  invalidateAiModelsCatalogCache(db, id)

  if (sseBus && (shouldActivate || isActiveVal === 1)) {
    const activeTextRow = getActiveAiProviderRow(db, { config, capability: 'text' })
    const activeImgRow = getActiveAiImageRow(db, { config })
    sseBus.emit('ai_provider_change', {
      action: existing ? 'updated' : 'created',
      capability,
      active_provider_id: activeTextRow ? activeTextRow.id : '',
      active_image_provider_id: activeImgRow ? activeImgRow.id : '',
      provider: saved,
    })
  }

  return saved
}

export function deleteAiProvider(db, id, { config = {}, vault = null, sseBus = null } = {}) {
  ensureAiAndSettingsDefaults(db, config)
  const cleanId = String(id || '').trim()
  const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(cleanId)
  if (!row) {
    return { deleted: false, id: cleanId, active_provider_id: '', active_image_provider_id: '' }
  }

  const capability = normalizeCapability(row.capability, row.preset, row.protocol)

  if (row.api_key_vault_key && vault) {
    vault.deleteItem(row.api_key_vault_key)
  }
  db.prepare('DELETE FROM ai_providers WHERE id = ?').run(cleanId)
  invalidateAiModelsCatalogCache(db, cleanId)

  // 同类独立兜底激活，绝不跨 text / image 污染
  let nextActiveSameCap = db.prepare('SELECT * FROM ai_providers WHERE capability = ? AND is_active = 1 LIMIT 1').get(capability)
  if (!nextActiveSameCap) {
    const candidate = db.prepare('SELECT * FROM ai_providers WHERE capability = ? ORDER BY updated_at DESC LIMIT 1').get(capability)
    if (candidate) {
      db.prepare('UPDATE ai_providers SET is_active = 1, updated_at = ? WHERE id = ?').run(nowIso(), candidate.id)
      nextActiveSameCap = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(candidate.id)
    }
  }

  const nextActiveFormatted = nextActiveSameCap ? formatProviderRow(db, nextActiveSameCap) : null
  const activeTextRow = getActiveAiProviderRow(db, { config, capability: 'text' })
  const activeImgRow = getActiveAiImageRow(db, { config })

  if (sseBus) {
    sseBus.emit('ai_provider_change', {
      action: 'deleted',
      capability,
      deleted_id: cleanId,
      active_provider_id: activeTextRow ? activeTextRow.id : '',
      active_image_provider_id: activeImgRow ? activeImgRow.id : '',
      provider: nextActiveFormatted,
    })
  }

  return {
    deleted: true,
    id: cleanId,
    capability,
    active_provider_id: activeTextRow ? activeTextRow.id : '',
    active_provider: activeTextRow ? formatProviderRow(db, activeTextRow) : null,
    active_image_provider_id: activeImgRow ? activeImgRow.id : '',
    active_image_provider: activeImgRow ? formatProviderRow(db, activeImgRow) : null,
  }
}

export function activateAiProvider(db, id, { config = {}, sseBus = null } = {}) {
  ensureAiAndSettingsDefaults(db, config)
  const cleanId = String(id || '').trim()
  const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(cleanId)
  if (!row) {
    const err = new Error(`PROVIDER_NOT_FOUND: 未找到 AI 供应商 ${cleanId}`)
    err.statusCode = 404
    err.code = 'PROVIDER_NOT_FOUND'
    throw err
  }

  const capability = normalizeCapability(row.capability, row.preset, row.protocol)
  const ts = nowIso()
  // 严格只取消同类 capability 的激活态，绝不干扰另一类槽位
  db.prepare('UPDATE ai_providers SET is_active = 0 WHERE capability = ?').run(capability)
  db.prepare('UPDATE ai_providers SET is_active = 1, updated_at = ? WHERE id = ?').run(ts, cleanId)

  const activated = formatProviderRow(db, db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(cleanId))
  const activeTextRow = getActiveAiProviderRow(db, { config, capability: 'text' })
  const activeImgRow = getActiveAiImageRow(db, { config })

  if (sseBus) {
    sseBus.emit('ai_provider_change', {
      action: 'activated',
      capability,
      active_provider_id: activeTextRow ? activeTextRow.id : '',
      active_image_provider_id: activeImgRow ? activeImgRow.id : '',
      provider: activated,
    })
  }

  return {
    capability,
    active_provider_id: capability === 'text' ? activated.id : (activeTextRow ? activeTextRow.id : ''),
    active_image_provider_id: capability === 'image' ? activated.id : (activeImgRow ? activeImgRow.id : ''),
    provider: activated,
  }
}

/**
 * 一键持久化切换指定供应商的模型并设为当前激活主模型（按 capability 独立激活，同时智能维护 is_free_or_local 并通过 SSE 广播）
 */
export function quickSwitchAiModel(
  db,
  { provider_id = '', model_id = '', auto_activate = true, capability = '' } = {},
  { config = {}, sseBus = null } = {},
) {
  ensureAiAndSettingsDefaults(db, config)
  const cleanProviderId = String(provider_id || '').trim()
  const requestedCap = String(capability || '').trim().toLowerCase() === 'image' ? 'image' : 'text'

  let row = null
  if (cleanProviderId) {
    row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(cleanProviderId)
    if (!row) {
      const err = new Error(`PROVIDER_NOT_FOUND: 未找到 AI 供应商 ${cleanProviderId}`)
      err.statusCode = 404
      err.code = 'PROVIDER_NOT_FOUND'
      throw err
    }
  } else {
    row = getActiveAiProviderRow(db, { config, capability: requestedCap })
    if (!row) {
      const err = new Error('MISSING_PROVIDER_ID: 请先配置并指定要切换的 AI 供应商 (provider_id)')
      err.statusCode = 400
      err.code = 'MISSING_PROVIDER_ID'
      throw err
    }
  }

  const rowCapability = normalizeCapability(row.capability || capability, row.preset, row.protocol)

  const nextModelId = String(model_id !== undefined && model_id !== null ? model_id : row.model_id).trim()
  if (!nextModelId) {
    const err = new Error('MISSING_MODEL_ID: 请指定要切换的模型 ID (model_id)')
    err.statusCode = 400
    err.code = 'MISSING_MODEL_ID'
    throw err
  }

  const nextIsFreeOrLocal = inferFreeOrLocal({
    preset: row.preset,
    baseUrl: row.base_url,
    modelId: nextModelId,
    capability: rowCapability,
  }) ? 1 : 0

  const shouldActivate = auto_activate !== false
  const ts = nowIso()

  if (shouldActivate) {
    db.prepare('UPDATE ai_providers SET is_active = 0 WHERE capability = ?').run(rowCapability)
    db.prepare(`
      UPDATE ai_providers SET
        model_id = ?,
        is_free_or_local = ?,
        is_active = 1,
        updated_at = ?
      WHERE id = ?
    `).run(nextModelId, nextIsFreeOrLocal, ts, row.id)
  } else {
    db.prepare(`
      UPDATE ai_providers SET
        model_id = ?,
        is_free_or_local = ?,
        updated_at = ?
      WHERE id = ?
    `).run(nextModelId, nextIsFreeOrLocal, ts, row.id)
  }

  const saved = formatProviderRow(db, db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(row.id))
  const activeTextRow = getActiveAiProviderRow(db, { config, capability: 'text' })
  const activeTextFormatted = activeTextRow ? formatProviderRow(db, activeTextRow) : null
  const activeImgRow = getActiveAiImageRow(db, { config })
  const activeImgFormatted = activeImgRow ? formatProviderRow(db, activeImgRow) : null

  if (sseBus) {
    sseBus.emit('ai_provider_change', {
      action: 'quick_switched',
      capability: rowCapability,
      active_provider_id: activeTextFormatted ? activeTextFormatted.id : '',
      active_model_id: activeTextFormatted ? activeTextFormatted.model_id : '',
      active_image_provider_id: activeImgFormatted ? activeImgFormatted.id : '',
      active_image_model_id: activeImgFormatted ? activeImgFormatted.model_id : '',
      provider: saved,
    })
  }

  return {
    ok: true,
    capability: rowCapability,
    active_provider_id: activeTextFormatted ? activeTextFormatted.id : '',
    active_model_id: activeTextFormatted ? activeTextFormatted.model_id : '',
    active_image_provider_id: activeImgFormatted ? activeImgFormatted.id : '',
    active_image_model_id: activeImgFormatted ? activeImgFormatted.model_id : '',
    provider: saved,
    active_provider: activeTextFormatted,
    active_image_provider: activeImgFormatted,
  }
}

/* ==================== 3. 实时探测远程/本机模型列表 & 聚合模型目录 ==================== */

function makeCatalogModelEntry(id, preset, baseUrl, ownedBy = '', explicitFree = undefined, capability = 'text') {
  const cleanId = String(id || '').trim()
  const cleanPreset = String(preset || 'custom').toLowerCase()
  const cap = normalizeCapability(capability, cleanPreset)
  const derivedOwner = String(
    ownedBy || (cleanId.includes('/') ? cleanId.split('/')[0] : cleanPreset),
  ).trim()
  const isFree = explicitFree !== undefined
    ? Boolean(explicitFree)
    : (cleanPreset === 'magpie' && cleanId.toLowerCase() === 'auto'
      ? true
      : guessModelIsFree({ id: cleanId, owned_by: derivedOwner }, cleanPreset, baseUrl, cap))
  return {
    id: cleanId,
    free: isFree,
    owned_by: derivedOwner,
  }
}

function buildFallbackCatalogModels(provider) {
  const cleanPreset = String(provider.preset || 'custom').toLowerCase()
  const cap = normalizeCapability(provider.capability, cleanPreset, provider.protocol)
  const presetMeta = ALL_PRESET_MAP.get(cleanPreset)
  const rawIds = []
  const seen = new Set()

  const addCandidate = (id) => {
    const clean = String(id || '').trim()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    rawIds.push(clean)
  }

  if (provider.model_id) addCandidate(provider.model_id)
  if (presetMeta?.model_id) addCandidate(presetMeta.model_id)
  for (const rec of PRESET_RECOMMENDED_MODELS[cleanPreset] || []) {
    addCandidate(rec)
  }

  return rawIds.map((id) => makeCatalogModelEntry(id, cleanPreset, provider.base_url, '', undefined, cap))
}

function mergeProviderCurrentModel(models, provider) {
  const cleanPreset = String(provider.preset || 'custom').toLowerCase()
  const cap = normalizeCapability(provider.capability, cleanPreset, provider.protocol)
  const out = []
  const seen = new Set()

  const pushUnique = (entry) => {
    if (!entry || !entry.id || seen.has(entry.id)) return
    seen.add(entry.id)
    out.push({
      id: entry.id,
      free: Boolean(entry.free),
      owned_by: String(entry.owned_by || cleanPreset),
    })
  }

  if (cleanPreset === 'magpie' && cap === 'text') {
    pushUnique({ id: 'auto', free: true, owned_by: 'magpie' })
  }
  if (provider.model_id && !models.some((m) => m.id === provider.model_id)) {
    pushUnique(makeCatalogModelEntry(provider.model_id, cleanPreset, provider.base_url, '', undefined, cap))
  }
  for (const m of models) {
    pushUnique(m)
  }

  return out.length > 0 ? out : buildFallbackCatalogModels(provider)
}

async function probeProviderWithHardTimeout(db, provider, { config, vault, fetchFn, timeoutMs, rawEndpointCache }) {
  let hardTimer = null
  try {
    const probePromise = probeProviderModels(
      db,
      {
        provider_id: provider.id,
        preset: provider.preset,
        base_url: provider.base_url,
        capability: provider.capability || 'text',
      },
      { config, vault, fetchFn, timeoutMs, rawEndpointCache },
    )
    const timeoutPromise = new Promise((resolve) => {
      hardTimer = setTimeout(() => {
        resolve({
          ok: false,
          online: false,
          models: [],
          error: `探测超时 (${timeoutMs}ms)`,
        })
      }, timeoutMs + 50)
    })
    return await Promise.race([probePromise, timeoutPromise])
  } catch (err) {
    return {
      ok: false,
      online: false,
      models: [],
      error: err?.message || 'probe_error',
    }
  } finally {
    if (hardTimer) clearTimeout(hardTimer)
  }
}

/**
 * 聚合返回所有已配置文本 + 生图供应商及其候选模型列表（内存短缓存 90s，forceRefresh=true 并发实时探针，单探针超时上限 2500ms）
 */
export async function getAiModelsCatalog(
  db,
  { config = {}, vault = null, fetchFn = globalThis.fetch, forceRefresh = false } = {},
) {
  ensureAiAndSettingsDefaults(db, config)
  const {
    providers,
    image_providers: imageProviders,
    active_provider_id,
    active_provider,
    active_image_provider_id,
    active_image_provider,
    auto_batch_free_only,
    presets,
    image_presets,
  } = listAiProviders(db, { config })
  const cache = getDbCatalogCache(db)
  const now = Date.now()
  let allFromCache = (providers.length + imageProviders.length) > 0 && !forceRefresh
  // 同一轮目录聚合中，对相同端点 + 相同鉴权的 /models 探针共享单次 HTTP 请求，避免重复探测同一服务
  const rawEndpointCache = new Map()

  const resolveCatalogList = async (list) => Promise.all(
    list.map(async (p) => {
      const cleanPreset = String(p.preset || 'custom').toLowerCase()
      const cap = normalizeCapability(p.capability, cleanPreset, p.protocol)
      const presetMeta = ALL_PRESET_MAP.get(cleanPreset)
      const fingerprint = `${p.id}|${cap}|${cleanPreset}|${p.base_url}|${p.has_api_key ? '1' : '0'}|${p.api_key_masked || ''}`

      // 无 Key 的需鉴权云端供应商无需白等 401，直接优雅回落至已配 model_id + 预设推荐模型
      const requiresKeyButMissing =
        Boolean(presetMeta?.requires_api_key) && !p.has_api_key && !isLocalhostUrl(p.base_url)

      if (requiresKeyButMissing || !p.base_url || typeof fetchFn !== 'function') {
        const fallbackModels = buildFallbackCatalogModels(p)
        return {
          id: p.id,
          name: p.name,
          preset: p.preset,
          capability: cap,
          protocol: p.protocol,
          base_url: p.base_url,
          model_id: p.model_id,
          is_active: p.is_active,
          is_free_or_local: p.is_free_or_local,
          has_api_key: p.has_api_key,
          online: false,
          models: fallbackModels,
        }
      }

      const cached = !forceRefresh && cache ? cache.get(fingerprint) : null
      if (cached && cached.expiresAt > now) {
        return {
          id: p.id,
          name: p.name,
          preset: p.preset,
          capability: cap,
          protocol: p.protocol,
          base_url: p.base_url,
          model_id: p.model_id,
          is_active: p.is_active,
          is_free_or_local: p.is_free_or_local,
          has_api_key: p.has_api_key,
          online: cached.online,
          models: mergeProviderCurrentModel(cached.models, p),
        }
      }

      allFromCache = false
      const probed = await probeProviderWithHardTimeout(db, p, {
        config,
        vault,
        fetchFn,
        timeoutMs: CATALOG_PROBE_TIMEOUT_MS,
        rawEndpointCache,
      })

      let online = false
      let rawModels = []
      if (probed && probed.ok && probed.online && Array.isArray(probed.models) && probed.models.length > 0) {
        online = true
        rawModels = probed.models.map((m) => ({
          id: String(m.id || '').trim(),
          free: Boolean(m.is_free_guess),
          owned_by: String(m.owned_by || cleanPreset),
        })).filter((m) => m.id)
      } else {
        online = Boolean(probed?.online && probed?.ok)
        rawModels = buildFallbackCatalogModels(p)
      }

      if (cache) {
        cache.set(fingerprint, {
          expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
          online,
          models: rawModels,
        })
      }

      return {
        id: p.id,
        name: p.name,
        preset: p.preset,
        capability: cap,
        protocol: p.protocol,
        base_url: p.base_url,
        model_id: p.model_id,
        is_active: p.is_active,
        is_free_or_local: p.is_free_or_local,
        has_api_key: p.has_api_key,
        online,
        models: mergeProviderCurrentModel(rawModels, p),
      }
    }),
  )

  const [catalogProviders, catalogImageProviders] = await Promise.all([
    resolveCatalogList(providers),
    resolveCatalogList(imageProviders),
  ])

  return {
    ok: true,
    active_provider_id,
    active_model_id: active_provider ? active_provider.model_id : '',
    active_image_provider_id,
    active_image_model_id: active_image_provider ? active_image_provider.model_id : '',
    auto_batch_free_only,
    cached: allFromCache,
    providers: catalogProviders,
    image_providers: catalogImageProviders,
    presets,
    image_presets,
  }
}

async function fetchRawModelsFromEndpoint({ baseUrl, apiKey, fetchFn, timeoutMs, vault }) {
  const headers = { Accept: 'application/json' }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }
  const primaryUrl = buildProviderEndpointUrl(baseUrl, '/models')
  const altUrl = `${baseUrl.replace(/\/+$/, '')}/models`
  const urlsToTry = primaryUrl === altUrl ? [primaryUrl] : [primaryUrl, altUrl]

  let lastError = '无法连接模型接口'
  for (const targetUrl of urlsToTry) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchFn(targetUrl, { method: 'GET', headers, signal: controller.signal })
      if (!res.ok) {
        lastError = `接口返回 HTTP ${res.status}`
        if (res.status === 404 && urlsToTry.length > 1) {
          continue
        }
        return { ok: false, online: false, rawList: [], error: lastError }
      }
      const data = await res.json()
      const rawList = Array.isArray(data?.data)
        ? data.data
        : (Array.isArray(data?.models) ? data.models : [])
      return { ok: true, online: true, rawList, error: '' }
    } catch (err) {
      const rawErr = err?.name === 'AbortError'
        ? `连接 ${baseUrl} 超时 (${timeoutMs}ms)`
        : `连接失败: ${err?.message || 'offline'}`
      lastError = vault ? vault.redactText(rawErr) : rawErr
      break
    } finally {
      clearTimeout(timer)
    }
  }
  return { ok: false, online: false, rawList: [], error: lastError }
}

export async function probeProviderModels(
  db,
  payload = {},
  { config = {}, vault = null, fetchFn = globalThis.fetch, timeoutMs = 6000, rawEndpointCache = null } = {},
) {
  if (typeof fetchFn !== 'function') {
    return { ok: false, online: false, models: [], error: 'fetch 不可用' }
  }

  let providerRow = null
  const providerId = String(payload.provider_id || '').trim()
  if (providerId && db) {
    ensureAiAndSettingsDefaults(db, config)
    providerRow = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(providerId)
  }

  const preset = String(payload.preset || providerRow?.preset || 'custom').trim().toLowerCase()
  const capability = normalizeCapability(
    payload.capability || providerRow?.capability,
    preset,
    payload.protocol || providerRow?.protocol,
  )
  const rawBaseUrl = String(payload.base_url || providerRow?.base_url || '').trim()
  if (!rawBaseUrl) {
    return { ok: false, online: false, capability, models: [], error: '请先填写接口地址 (base_url)' }
  }

  let baseUrl
  try {
    baseUrl = normalizeBaseUrl(rawBaseUrl)
  } catch (err) {
    return { ok: false, online: false, capability, models: [], error: err.message }
  }

  let apiKey = typeof payload.api_key === 'string' && payload.api_key.trim()
    ? payload.api_key.trim()
    : ''
  if (!apiKey && providerRow?.api_key_vault_key && vault) {
    apiKey = vault.getSecretInternal(providerRow.api_key_vault_key) || ''
  }

  const endpointKey = `${baseUrl}|${apiKey ? crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12) : ''}`
  let rawResult
  if (rawEndpointCache instanceof Map) {
    let pending = rawEndpointCache.get(endpointKey)
    if (!pending) {
      pending = fetchRawModelsFromEndpoint({ baseUrl, apiKey, fetchFn, timeoutMs, vault })
      rawEndpointCache.set(endpointKey, pending)
    }
    rawResult = await pending
  } else {
    rawResult = await fetchRawModelsFromEndpoint({ baseUrl, apiKey, fetchFn, timeoutMs, vault })
  }

  if (!rawResult.ok) {
    return {
      ok: false,
      online: false,
      capability,
      base_url: baseUrl,
      total: 0,
      free_count: 0,
      models: [],
      error: rawResult.error,
    }
  }

  const mapped = rawResult.rawList
    .map((m) => {
      if (typeof m === 'string') {
        const obj = { id: m, owned_by: preset }
        return {
          id: m,
          display_name: m,
          owned_by: preset,
          is_free_guess: guessModelIsFree(obj, preset, baseUrl, capability),
          is_text_model: !isNonTextOnlyModel(obj),
          is_image_model: isImageCapableModel(obj),
        }
      }
      const id = String(m?.id || m?.name || '').trim()
      if (!id) return null
      return {
        id,
        display_name: String(m?.display_name || m?.name || id),
        owned_by: String(m?.owned_by || m?.provider || ''),
        is_free_guess: guessModelIsFree(m, preset, baseUrl, capability),
        is_text_model: !isNonTextOnlyModel(m),
        is_image_model: isImageCapableModel(m),
      }
    })
    .filter(Boolean)

  let filtered
  if (capability === 'image') {
    const imageModels = mapped.filter((m) => m.is_image_model)
    filtered = (imageModels.length > 0 ? imageModels : mapped).sort((a, b) => {
      const imgDiff = Number(b.is_image_model) - Number(a.is_image_model)
      if (imgDiff !== 0) return imgDiff
      const freeDiff = Number(b.is_free_guess) - Number(a.is_free_guess)
      if (freeDiff !== 0) return freeDiff
      return a.id.localeCompare(b.id)
    })
  } else {
    const textModels = mapped.filter((m) => m.is_text_model)
    filtered = (textModels.length > 0 ? textModels : mapped).sort(
      (a, b) => Number(b.is_free_guess) - Number(a.is_free_guess) || a.id.localeCompare(b.id),
    )
  }

  const finalModels = filtered.map(({ id, display_name, owned_by, is_free_guess }) => ({
    id,
    display_name,
    owned_by,
    is_free_guess,
  }))

  return {
    ok: true,
    online: true,
    capability,
    base_url: baseUrl,
    total: finalModels.length,
    free_count: finalModels.filter((m) => m.is_free_guess).length,
    models: finalModels,
    error: '',
  }
}

/* ==================== 4. 统一 AI 文本 / JSON 调用核心 ==================== */

async function invokeOpenAiCompatible({
  baseUrl,
  endpointSuffix,
  apiKey,
  modelId,
  systemPrompt,
  messages,
  temperature,
  maxTokens,
  fetchFn,
  timeoutMs,
  vault,
}) {
  const url = buildProviderEndpointUrl(baseUrl, endpointSuffix)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const isGptFreePool = String(modelId || '').toLowerCase().startsWith('gptfree-pool/')

  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  let body
  if (endpointSuffix === '/responses') {
    const transcript = messages
      .map((m) => `${m.role === 'assistant' ? '助手' : '用户'}：${m.content}`)
      .join('\n\n')
    body = {
      model: modelId,
      instructions: systemPrompt,
      input: transcript,
      ...(isGptFreePool ? {} : { max_output_tokens: maxTokens }),
    }
  } else {
    body = {
      model: modelId,
      ...(isGptFreePool ? {} : { temperature, max_tokens: maxTokens }),
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages,
      ],
    }
  }

  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      let detail = `HTTP ${res.status}`
      try {
        const errText = await res.text()
        if (errText) detail += `: ${errText.slice(0, 140)}`
      } catch {}
      const safeDetail = vault ? vault.redactText(detail) : detail
      return { ok: false, status: res.status, timeout: false, reason: `${endpointSuffix} 返回 ${safeDetail}` }
    }

    const data = await res.json()
    const text = extractTextFromMagpiePayload(data)
    if (!text) {
      return { ok: false, status: 200, timeout: false, reason: `${endpointSuffix} 返回空内容` }
    }
    return {
      ok: true,
      text,
      model: String(data?.model || modelId),
      endpoint: endpointSuffix,
      usage: data?.usage || null,
    }
  } catch (err) {
    const isTimeout = err?.name === 'AbortError'
    const rawMsg = isTimeout
      ? `模型响应超时 (${timeoutMs}ms)`
      : `模型请求失败 (${err?.message || 'network_error'})`
    return {
      ok: false,
      status: 0,
      timeout: isTimeout,
      reason: vault ? vault.redactText(rawMsg) : rawMsg,
    }
  } finally {
    clearTimeout(timer)
  }
}

function buildSafeMessages({ messages, userPrompt, redactFn }) {
  const redact = typeof redactFn === 'function' ? redactFn : (t) => String(t || '')
  const out = []

  if (Array.isArray(messages) && messages.length > 0) {
    for (const item of messages) {
      if (!item || typeof item !== 'object') continue
      const role = item.role === 'assistant' ? 'assistant' : 'user'
      const content = redact(String(item.content || '')).trim()
      if (!content) continue
      out.push({ role, content })
    }
  }

  const cleanUser = redact(String(userPrompt || '')).trim()
  if (cleanUser) {
    const last = out[out.length - 1]
    if (!last || last.role !== 'user' || last.content !== cleanUser) {
      out.push({ role: 'user', content: cleanUser })
    }
  }

  return out
}

/**
 * 统一 AI 文本推理入口（自动路由至当前激活主模型；后台批跑受 auto_batch_free_only 精准保护）
 */
export async function callAiText({
  db = null,
  config = {},
  vault = null,
  fetchFn = globalThis.fetch,
  providerId = '',
  provider_id = '',
  modelId = '',
  modelOverride = '',
  model_id = '',
  executionContext = 'interactive',
  systemPrompt = '你是专业的中文新媒体与内容增长顾问，请直接、简洁、落地地用简体中文回答。',
  userPrompt = '',
  messages = null,
  temperature = 0.5,
  maxTokens = 1000,
  timeoutMs = 26000,
  skipAi = false,
} = {}) {
  const ctx = executionContext === 'auto_batch' ? 'auto_batch' : 'interactive'
  const settings = getAppSettings(db, config)
  const autoBatchFreeOnly = Boolean(settings.auto_batch_free_only)
  const effectiveProviderId = String(providerId || provider_id || '').trim()
  let effectiveModelOverride = String(modelId || modelOverride || model_id || '').trim()

  if (skipAi || typeof fetchFn !== 'function') {
    return {
      ok: false,
      engine: 'local_rule_engine',
      provider_id: '',
      provider_name: '本地规则引擎',
      preset: 'local',
      model: '',
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: skipAi ? '请求指定本地快速模式' : 'fetch 不可用',
    }
  }

  let provider = db ? getActiveAiProviderRow(db, { config, providerId: effectiveProviderId }) : null

  // 无 db 时兼容旧调用：构造虚拟本机 Magpie 配置
  if (!provider && config?.magpieBaseUrl) {
    provider = {
      id: DEFAULT_LOCAL_MAGPIE_ID,
      name: '本机 Magpie 聚合（自动发现）',
      preset: 'magpie',
      base_url: config.magpieBaseUrl,
      model_id: config.magpieModel || 'auto',
      api_key_vault_key: '',
      is_active: 1,
      is_free_or_local: 1,
      protocol: 'openai_compat',
    }
  }

  if (!provider) {
    return {
      ok: false,
      engine: 'local_rule_engine',
      provider_id: '',
      provider_name: '本地规则引擎',
      preset: 'none',
      model: '',
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: '尚未配置可用 AI 供应商，请前往「算力」中心添加模型接口',
    }
  }

  // 核心精准防烧钱机制：仅对无人值守后台批跑生效！手动交互完全尊重用户亲选的主模型或单次临时覆盖模型。
  const isOverrideFreeForProvider = (prov, mod) => {
    const presetLower = String(prov.preset || 'custom').toLowerCase()
    const cleanMod = String(mod || '').trim()
    if (presetLower === 'ollama') return true
    if (presetLower === 'magpie') {
      if (!cleanMod || cleanMod.toLowerCase() === 'auto') return true
      return isStrictlyFreeTextModel({ id: cleanMod, owned_by: cleanMod.includes('/') ? cleanMod.split('/')[0] : '' })
    }
    if (presetLower === 'custom' && isLocalhostUrl(prov.base_url)) return true
    if (/:free$/i.test(cleanMod)) return true
    return Boolean(prov.is_free_or_local)
  }

  const initialRequestedModel = effectiveModelOverride || String(provider.model_id || '').trim()
  const requestAllowedInAutoBatch = effectiveModelOverride
    ? isOverrideFreeForProvider(provider, effectiveModelOverride)
    : (String(provider.preset || '').toLowerCase() === 'magpie'
      ? isOverrideFreeForProvider(provider, initialRequestedModel)
      : Boolean(provider.is_free_or_local))

  if (ctx === 'auto_batch' && autoBatchFreeOnly && !requestAllowedInAutoBatch) {
    // 若用户针对本机/免费供应商显式覆盖了收费模型，直接拦截该单次覆盖
    if (effectiveModelOverride && provider.is_free_or_local) {
      return {
        ok: false,
        engine: 'local_rule_engine',
        provider_id: provider.id,
        provider_name: provider.name,
        preset: provider.preset,
        model: effectiveModelOverride,
        execution_context: ctx,
        auto_batch_free_only: true,
        allow_paid_fallback: false,
        blocked_by_auto_batch_guard: true,
        reason: `后台自动批跑已开启「仅用本地/免费模型」保护，已拦截非免费模型「${effectiveModelOverride}」，防止无人值守静默扣费`,
      }
    }

    const freeFallback = db
      ? db.prepare("SELECT * FROM ai_providers WHERE capability = 'text' AND is_free_or_local = 1 ORDER BY is_active DESC, updated_at DESC LIMIT 1").get()
      : null

    if (!freeFallback) {
      return {
        ok: false,
        engine: 'local_rule_engine',
        provider_id: provider.id,
        provider_name: provider.name,
        preset: provider.preset,
        model: initialRequestedModel,
        execution_context: ctx,
        auto_batch_free_only: true,
        allow_paid_fallback: false,
        blocked_by_auto_batch_guard: true,
        reason: `后台自动批跑已开启「仅用本地/免费模型」保护，已拦截收费供应商「${provider.name}」，防止无人值守静默扣费`,
      }
    }
    provider = freeFallback
    // 切换至本地免费回退供应商后，丢弃原针对收费供应商的模型覆盖
    effectiveModelOverride = ''
  }

  const redactFn = vault ? (t) => vault.redactText(t) : null
  const safeSystem = redactFn ? redactFn(systemPrompt) : String(systemPrompt || '')
  const safeMessages = buildSafeMessages({ messages, userPrompt, redactFn })
  if (safeMessages.length === 0) {
    return {
      ok: false,
      engine: 'local_rule_engine',
      provider_id: provider.id,
      provider_name: provider.name,
      preset: provider.preset,
      model: effectiveModelOverride || provider.model_id,
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: '缺少提问内容',
    }
  }

  const apiKey = provider.api_key_vault_key && vault
    ? (vault.getSecretInternal(provider.api_key_vault_key) || '')
    : ''

  const cleanPreset = String(provider.preset || 'custom').toLowerCase()
  const requestedModelId = effectiveModelOverride || String(provider.model_id || '').trim()

  // 情况 A：本机 Magpie 自动发现模式（仅在未指定具体模型/auto 时，或后台批跑强制免费池模式）
  // 在 interactive 上下文中，只要传入了非空且非 auto 的具体 modelId（含单次覆盖），直接走情况 B 直连该挂载模型！
  const forceMagpieFreeDiscovery =
    cleanPreset === 'magpie' &&
    (!requestedModelId ||
      requestedModelId.toLowerCase() === 'auto' ||
      (ctx === 'auto_batch' && autoBatchFreeOnly && !isStrictlyFreeTextModel({ id: requestedModelId, owned_by: requestedModelId.includes('/') ? requestedModelId.split('/')[0] : '' })))

  if (forceMagpieFreeDiscovery) {
    const magpieRoot = provider.base_url.replace(/\/v\d+$/i, '')
    const discovery = await discoverFreeMagpieModels({
      magpieBaseUrl: magpieRoot,
      preferredModel: requestedModelId.toLowerCase() === 'auto' ? '' : requestedModelId,
      fetchFn,
      timeoutMs: Math.min(4000, timeoutMs),
    })

    if (!discovery.online || !discovery.selected) {
      return {
        ok: false,
        engine: 'local_rule_engine',
        provider_id: provider.id,
        provider_name: provider.name,
        preset: cleanPreset,
        model: '',
        execution_context: ctx,
        auto_batch_free_only: autoBatchFreeOnly,
        allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
        blocked_by_auto_batch_guard: false,
        reason: discovery.reason || '本机 Magpie 暂不可达，已切至本地规则引擎（可在「算力」中心切换 DeepSeek / OpenAI / Ollama 等任意模型）',
      }
    }

    const candidates = [
      discovery.selected,
      ...discovery.models.filter((m) => m.id !== discovery.selected.id).slice(0, 1),
    ]

    let lastReason = '本机 Magpie 免费模型调用失败'
    for (const candidate of candidates) {
      const attempt = await invokeOpenAiCompatible({
        baseUrl: provider.base_url,
        endpointSuffix: '/chat/completions',
        apiKey,
        modelId: candidate.id,
        systemPrompt: safeSystem,
        messages: safeMessages,
        temperature,
        maxTokens,
        fetchFn,
        timeoutMs,
        vault,
      })

      if (attempt.ok) {
        return {
          ok: true,
          engine: 'magpie_free',
          provider_id: provider.id,
          provider_name: provider.name,
          preset: cleanPreset,
          model: attempt.model,
          endpoint: attempt.endpoint,
          text: attempt.text,
          usage: attempt.usage,
          execution_context: ctx,
          auto_batch_free_only: autoBatchFreeOnly,
          allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
          blocked_by_auto_batch_guard: false,
          reason: '',
        }
      }

      lastReason = `${candidate.id} ${attempt.reason}`

      const supportsResponses = Array.isArray(candidate.native_endpoints) && candidate.native_endpoints.includes('/v1/responses')
      if (!attempt.timeout && supportsResponses && [400, 404, 405, 422, 501].includes(attempt.status)) {
        const respAttempt = await invokeOpenAiCompatible({
          baseUrl: provider.base_url,
          endpointSuffix: '/responses',
          apiKey,
          modelId: candidate.id,
          systemPrompt: safeSystem,
          messages: safeMessages,
          temperature,
          maxTokens,
          fetchFn,
          timeoutMs,
          vault,
        })
        if (respAttempt.ok) {
          return {
            ok: true,
            engine: 'magpie_free',
            provider_id: provider.id,
            provider_name: provider.name,
            preset: cleanPreset,
            model: respAttempt.model,
            endpoint: respAttempt.endpoint,
            text: respAttempt.text,
            usage: respAttempt.usage,
            execution_context: ctx,
            auto_batch_free_only: autoBatchFreeOnly,
            allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
            blocked_by_auto_batch_guard: false,
            reason: '',
          }
        }
        lastReason = `${candidate.id} ${respAttempt.reason}`
      }
      if (attempt.timeout) break
    }

    return {
      ok: false,
      engine: 'local_rule_engine',
      provider_id: provider.id,
      provider_name: provider.name,
      preset: cleanPreset,
      model: '',
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: lastReason,
    }
  }

  // 情况 B：直连用户亲选的具体模型（DeepSeek / OpenAI / Qwen / Zhipu / SiliconFlow / OpenRouter / New API / Ollama / Magpie 指定模型 / Custom）
  const preferredSuffix = provider.protocol === 'openai_responses' ? '/responses' : '/chat/completions'
  const fallbackSuffix = preferredSuffix === '/responses' ? '/chat/completions' : '/responses'

  let attempt = await invokeOpenAiCompatible({
    baseUrl: provider.base_url,
    endpointSuffix: preferredSuffix,
    apiKey,
    modelId: requestedModelId,
    systemPrompt: safeSystem,
    messages: safeMessages,
    temperature,
    maxTokens,
    fetchFn,
    timeoutMs,
    vault,
  })

  if (!attempt.ok && !attempt.timeout && [400, 404, 405, 422, 501].includes(attempt.status)) {
    const second = await invokeOpenAiCompatible({
      baseUrl: provider.base_url,
      endpointSuffix: fallbackSuffix,
      apiKey,
      modelId: requestedModelId,
      systemPrompt: safeSystem,
      messages: safeMessages,
      temperature,
      maxTokens,
      fetchFn,
      timeoutMs,
      vault,
    })
    if (second.ok) {
      attempt = second
    }
  }

  if (attempt.ok) {
    const isMagpieFreeModel =
      cleanPreset === 'magpie' &&
      isStrictlyFreeTextModel({
        id: attempt.model,
        owned_by: attempt.model.includes('/') ? attempt.model.split('/')[0] : '',
      })
    return {
      ok: true,
      engine: isMagpieFreeModel ? 'magpie_free' : 'ai_provider',
      provider_id: provider.id,
      provider_name: provider.name,
      preset: cleanPreset,
      model: attempt.model,
      endpoint: attempt.endpoint,
      text: attempt.text,
      usage: attempt.usage,
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: '',
    }
  }

  return {
    ok: false,
    engine: 'local_rule_engine',
    provider_id: provider.id,
    provider_name: provider.name,
    preset: cleanPreset,
    model: requestedModelId,
    execution_context: ctx,
    auto_batch_free_only: autoBatchFreeOnly,
    allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
    blocked_by_auto_batch_guard: false,
    reason: `${provider.name} (${requestedModelId}) ${attempt.reason}`,
  }
}

export function parseJsonFlexible(rawText) {
  const cleaned = cleanModelOutputText(rawText)
  if (!cleaned) return null
  try {
    return JSON.parse(cleaned)
  } catch {
    const firstObj = cleaned.indexOf('{')
    const lastObj = cleaned.lastIndexOf('}')
    if (firstObj !== -1 && lastObj > firstObj) {
      try {
        return JSON.parse(cleaned.slice(firstObj, lastObj + 1))
      } catch {}
    }
    const firstArr = cleaned.indexOf('[')
    const lastArr = cleaned.lastIndexOf(']')
    if (firstArr !== -1 && lastArr > firstArr) {
      try {
        return JSON.parse(cleaned.slice(firstArr, lastArr + 1))
      } catch {}
    }
    return null
  }
}

/**
 * 统一 AI 结构化 JSON 推理入口
 */
export async function callAiJson(options = {}) {
  const res = await callAiText({
    ...options,
    systemPrompt: `${options.systemPrompt || '你是资深新媒体专家。'} 请严格只输出合法 JSON，不要使用 Markdown 代码块，不要输出任何额外解释。`,
  })
  if (!res.ok) return res

  const parsed = parseJsonFlexible(res.text)
  if (!parsed || typeof parsed !== 'object') {
    return {
      ...res,
      ok: false,
      engine: 'local_rule_engine',
      reason: `模型 (${res.provider_name} / ${res.model}) 返回内容无法解析为合法 JSON`,
    }
  }

  return {
    ...res,
    json: parsed,
  }
}

/* ==================== 5. 开放式多模型真 AI 生图核心 (双协议 + 魔数/尺寸解析) ==================== */

/**
 * 零依赖校验二进制图片魔数（PNG / JPEG / WebP）并解析真实宽高与 MIME
 */
export function inspectImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null

  // 1. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4E &&
    buf[3] === 0x47 &&
    buf[4] === 0x0D &&
    buf[5] === 0x0A &&
    buf[6] === 0x1A &&
    buf[7] === 0x0A
  ) {
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    return { mimeType: 'image/png', ext: 'png', width, height }
  }

  // 2. JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    let width = 0
    let height = 0
    let offset = 2
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xFF) {
        offset += 1
        continue
      }
      while (offset < buf.length && buf[offset] === 0xFF) offset += 1
      if (offset >= buf.length) break
      const marker = buf[offset]
      if (marker === 0xD9 || marker === 0xDA) break
      if ((marker >= 0xD0 && marker <= 0xD8) || marker === 0x01) {
        offset += 1
        continue
      }
      if (offset + 2 >= buf.length) break
      const segLen = buf.readUInt16BE(offset + 1)
      if (segLen < 2) break
      if (
        marker >= 0xC0 &&
        marker <= 0xCF &&
        marker !== 0xC4 &&
        marker !== 0xC8 &&
        marker !== 0xCC &&
        offset + 8 < buf.length
      ) {
        height = buf.readUInt16BE(offset + 4)
        width = buf.readUInt16BE(offset + 6)
        break
      }
      offset += 1 + segLen
    }
    return { mimeType: 'image/jpeg', ext: 'jpg', width, height }
  }

  // 3. WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    let width = 0
    let height = 0
    const chunk = buf.toString('ascii', 12, 16)
    if (chunk === 'VP8X' && buf.length >= 30) {
      width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
      height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
    } else if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2F) {
      const bits = buf.readUInt32LE(21)
      width = (bits & 0x3FFF) + 1
      height = ((bits >> 14) & 0x3FFF) + 1
    } else if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9D && buf[24] === 0x01 && buf[25] === 0x2A) {
      width = buf.readUInt16LE(26) & 0x3FFF
      height = buf.readUInt16LE(28) & 0x3FFF
    }
    return { mimeType: 'image/webp', ext: 'webp', width, height }
  }

  return null
}

function decodeBase64Image(rawStr) {
  const s = String(rawStr || '').trim()
  if (!s) return null
  const stripped = s.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '').replace(/\s+/g, '')
  if (!stripped) return null
  try {
    const buf = Buffer.from(stripped, 'base64')
    return buf.length >= 16 ? buf : null
  } catch {
    return null
  }
}

async function downloadImageUrlToBuffer(imageUrl, { fetchFn, timeoutMs = 30000, apiKey = '', sameOrigin = false }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const headers = {}
    if (sameOrigin && apiKey) {
      headers.Authorization = `Bearer ${apiKey}`
    }
    const res = await fetchFn(imageUrl, { method: 'GET', headers, signal: controller.signal })
    if (!res.ok) {
      return { ok: false, reason: `下载生成图片失败 HTTP ${res.status}` }
    }
    const ab = await res.arrayBuffer()
    return { ok: true, buffer: Buffer.from(ab) }
  } catch (err) {
    return { ok: false, reason: `下载生成图片失败 (${err?.message || 'network_error'})` }
  } finally {
    clearTimeout(timer)
  }
}

async function resolveImageSourceToBuffer(srcObj, { fetchFn, timeoutMs, apiKey, baseUrl }) {
  if (!srcObj) return { ok: false, reason: '未在响应中找到图片数据' }

  if (typeof srcObj === 'string') {
    const s = srcObj.trim()
    if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(s)) {
      const buf = decodeBase64Image(s)
      return buf ? { ok: true, buffer: buf } : { ok: false, reason: 'Base64 图片解码失败' }
    }
    if (/^https?:\/\//i.test(s)) {
      let sameOrigin = false
      try {
        sameOrigin = new URL(s).origin === new URL(baseUrl).origin
      } catch {}
      return downloadImageUrlToBuffer(s, { fetchFn, timeoutMs: Math.min(35000, timeoutMs), apiKey, sameOrigin })
    }
    const rawBuf = decodeBase64Image(s)
    return rawBuf ? { ok: true, buffer: rawBuf } : { ok: false, reason: '无法识别的图片字段内容' }
  }

  if (typeof srcObj === 'object') {
    if (srcObj.b64_json) {
      const buf = decodeBase64Image(srcObj.b64_json)
      return buf ? { ok: true, buffer: buf } : { ok: false, reason: 'b64_json 解码失败' }
    }
    if (srcObj.image_url?.url) {
      return resolveImageSourceToBuffer(srcObj.image_url.url, { fetchFn, timeoutMs, apiKey, baseUrl })
    }
    if (typeof srcObj.image_url === 'string') {
      return resolveImageSourceToBuffer(srcObj.image_url, { fetchFn, timeoutMs, apiKey, baseUrl })
    }
    if (srcObj.inline_data?.data) {
      const buf = decodeBase64Image(srcObj.inline_data.data)
      return buf ? { ok: true, buffer: buf } : { ok: false, reason: 'inline_data 解码失败' }
    }
    if (srcObj.url) {
      return resolveImageSourceToBuffer(srcObj.url, { fetchFn, timeoutMs, apiKey, baseUrl })
    }
    if (srcObj.data && typeof srcObj.data === 'string') {
      const buf = decodeBase64Image(srcObj.data)
      return buf ? { ok: true, buffer: buf } : { ok: false, reason: '图片 data 解码失败' }
    }
  }

  return { ok: false, reason: '响应中未包含可解析的图片负载' }
}

async function invokeOpenAiImagesGeneration({
  baseUrl,
  apiKey,
  modelId,
  prompt,
  size,
  fetchFn,
  timeoutMs,
  vault,
}) {
  const url = buildProviderEndpointUrl(baseUrl, '/images/generations')
  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const attemptRequest = async (includeResponseFormat) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const body = {
      model: modelId,
      prompt,
      size,
      n: 1,
      ...(includeResponseFormat ? { response_format: 'b64_json' } : {}),
    }
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        let detail = `HTTP ${res.status}`
        try {
          const errText = await res.text()
          if (errText) detail += `: ${errText.slice(0, 160)}`
        } catch {}
        const safeDetail = vault ? vault.redactText(detail) : detail
        return { ok: false, status: res.status, timeout: false, reason: `/images/generations 返回 ${safeDetail}` }
      }
      const data = await res.json()
      const firstCandidate =
        (Array.isArray(data?.data) && data.data[0]) ||
        (Array.isArray(data?.images) && data.images[0]) ||
        (data?.image_base64 ? { b64_json: data.image_base64 } : null)

      const resolved = await resolveImageSourceToBuffer(firstCandidate, {
        fetchFn,
        timeoutMs,
        apiKey,
        baseUrl,
      })
      if (!resolved.ok || !resolved.buffer) {
        return { ok: false, status: 200, timeout: false, reason: resolved.reason || '/images/generations 未返回有效图片' }
      }
      const meta = inspectImageBuffer(resolved.buffer)
      if (!meta) {
        return { ok: false, status: 200, timeout: false, reason: '返回二进制未通过 PNG/JPEG/WebP 魔数校验' }
      }
      return {
        ok: true,
        buffer: resolved.buffer,
        meta,
        model: String(data?.model || modelId),
        endpoint: '/images/generations',
      }
    } catch (err) {
      const isTimeout = err?.name === 'AbortError'
      const rawMsg = isTimeout
        ? `生图响应超时 (${timeoutMs}ms)`
        : `生图请求失败 (${err?.message || 'network_error'})`
      return {
        ok: false,
        status: 0,
        timeout: isTimeout,
        reason: vault ? vault.redactText(rawMsg) : rawMsg,
      }
    } finally {
      clearTimeout(timer)
    }
  }

  let res = await attemptRequest(true)
  // 部分 OpenAI / 中转站（如 gpt-image-1 / 硅基流动 / 智谱）不支持 response_format 参数，遇到 400/422 自动去掉重试一次
  if (!res.ok && !res.timeout && (res.status === 400 || res.status === 422)) {
    const retry = await attemptRequest(false)
    if (retry.ok) return retry
    res = retry
  }
  return res
}

function extractImageCandidateFromChatPayload(data) {
  const msg = data?.choices?.[0]?.message
  if (!msg) return null

  // 1. choices[0].message.images 数组（OpenRouter / Gemini / Magpie 等常用格式）
  if (Array.isArray(msg.images) && msg.images.length > 0) {
    return msg.images[0]
  }

  // 2. choices[0].message.content 为多模态数组
  if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (!part) continue
      if (part.type === 'image_url' && part.image_url) return part
      if (part.inline_data?.data) return part
      if (part.b64_json) return part
      if (typeof part.text === 'string') {
        const fromText = extractImageStringFromText(part.text)
        if (fromText) return fromText
      }
    }
  }

  // 3. choices[0].message.content 为字符串（data:image/...;base64,... 或 Markdown 图片链接）
  if (typeof msg.content === 'string') {
    const fromText = extractImageStringFromText(msg.content)
    if (fromText) return fromText
  }

  // 4. 顶层 data[0] 兼容
  if (Array.isArray(data?.data) && data.data[0]) {
    return data.data[0]
  }

  return null
}

function extractImageStringFromText(text) {
  const s = String(text || '')
  if (!s) return null
  const dataUriMatch = s.match(/data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\r\n]+/i)
  if (dataUriMatch) return dataUriMatch[0]
  const mdImgMatch = s.match(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i)
  if (mdImgMatch && mdImgMatch[1]) return mdImgMatch[1]
  const rawImgUrlMatch = s.match(/https?:\/\/[^\s"'<>]+\.(?:png|jpe?g|webp)(?:\?[^\s"'<>]*)?/i)
  if (rawImgUrlMatch) return rawImgUrlMatch[0]
  return null
}

async function invokeChatImageGeneration({
  baseUrl,
  apiKey,
  modelId,
  prompt,
  size,
  aspectRatio,
  fetchFn,
  timeoutMs,
  vault,
}) {
  const url = buildProviderEndpointUrl(baseUrl, '/chat/completions')
  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const userMsg = `Generate a high-resolution image (aspect ratio ${aspectRatio}, target resolution ${size}). ${prompt}`

  const attemptChat = async (withModalities) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const body = {
      model: modelId,
      messages: [{ role: 'user', content: userMsg }],
      ...(withModalities ? { modalities: ['image', 'text'] } : {}),
    }
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        let detail = `HTTP ${res.status}`
        try {
          const errText = await res.text()
          if (errText) detail += `: ${errText.slice(0, 160)}`
        } catch {}
        const safeDetail = vault ? vault.redactText(detail) : detail
        return { ok: false, status: res.status, timeout: false, reason: `/chat/completions 生图返回 ${safeDetail}` }
      }
      const data = await res.json()
      const candidate = extractImageCandidateFromChatPayload(data)
      const resolved = await resolveImageSourceToBuffer(candidate, {
        fetchFn,
        timeoutMs,
        apiKey,
        baseUrl,
      })
      if (!resolved.ok || !resolved.buffer) {
        return { ok: false, status: 200, timeout: false, reason: resolved.reason || '多模态对话响应中未提取到图片' }
      }
      const meta = inspectImageBuffer(resolved.buffer)
      if (!meta) {
        return { ok: false, status: 200, timeout: false, reason: '多模态对话返回图片未通过 PNG/JPEG/WebP 魔数校验' }
      }
      return {
        ok: true,
        buffer: resolved.buffer,
        meta,
        model: String(data?.model || modelId),
        endpoint: '/chat/completions',
      }
    } catch (err) {
      const isTimeout = err?.name === 'AbortError'
      const rawMsg = isTimeout
        ? `多模态生图超时 (${timeoutMs}ms)`
        : `多模态生图请求失败 (${err?.message || 'network_error'})`
      return {
        ok: false,
        status: 0,
        timeout: isTimeout,
        reason: vault ? vault.redactText(rawMsg) : rawMsg,
      }
    } finally {
      clearTimeout(timer)
    }
  }

  let res = await attemptChat(false)
  if (!res.ok && !res.timeout && (res.status === 400 || res.status === 200)) {
    const retry = await attemptChat(true)
    if (retry.ok) return retry
  }
  return res
}

/**
 * 统一多模型真 AI 生图入口（双协议自动兼容 + 魔数/尺寸校验 + 后台批跑精准防烧钱拦截）
 */
export async function callAiImage({
  db = null,
  config = {},
  vault = null,
  fetchFn = globalThis.fetch,
  providerId = '',
  provider_id = '',
  modelId = '',
  modelOverride = '',
  model_id = '',
  prompt = '',
  aspectRatio = '3:4',
  aspect_ratio = '',
  executionContext = 'interactive',
  timeoutMs = 95000,
  skipImage = false,
} = {}) {
  const ctx = executionContext === 'auto_batch' ? 'auto_batch' : 'interactive'
  const settings = getAppSettings(db, config)
  const autoBatchFreeOnly = Boolean(settings.auto_batch_free_only)
  const effectiveProviderId = String(providerId || provider_id || '').trim()
  let effectiveModelOverride = String(modelId || modelOverride || model_id || '').trim()
  const rawRatio = String(aspect_ratio || aspectRatio || '3:4').trim()
  const ratio = Object.prototype.hasOwnProperty.call(IMAGE_ASPECT_SIZES, rawRatio) ? rawRatio : '3:4'
  const size = IMAGE_ASPECT_SIZES[ratio]

  if (skipImage || typeof fetchFn !== 'function') {
    return {
      ok: false,
      engine: 'local_template_engine',
      provider_id: '',
      provider_name: '',
      model: '',
      aspect_ratio: ratio,
      size,
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: skipImage ? '已指定跳过 AI 生图' : 'fetch 不可用',
    }
  }

  const redactFn = vault ? (t) => vault.redactText(t) : null
  const safePrompt = (redactFn ? redactFn(String(prompt || '')) : String(prompt || '')).trim()
  if (!safePrompt) {
    return {
      ok: false,
      engine: 'local_template_engine',
      provider_id: '',
      provider_name: '',
      model: '',
      aspect_ratio: ratio,
      size,
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: '缺少生图提示词 (prompt)',
    }
  }

  let provider = db ? getActiveAiImageRow(db, { config, providerId: effectiveProviderId }) : null
  if (!provider && !db && config?.magpieBaseUrl) {
    const rawMagpieBase = String(config.magpieBaseUrl).replace(/\/+$/, '')
    provider = {
      id: DEFAULT_LOCAL_MAGPIE_IMAGE_ID,
      name: '本机 Magpie 生图池（免费）',
      preset: 'magpie_image',
      base_url: /\/v\d+$/i.test(rawMagpieBase) ? rawMagpieBase : `${rawMagpieBase}/v1`,
      model_id: String(config.magpieImageModel || 'gptfree-pool/gpt-image-2'),
      api_key_vault_key: '',
      is_active: 1,
      is_free_or_local: 1,
      protocol: 'openai_images',
      capability: 'image',
    }
  }

  if (!provider) {
    return {
      ok: false,
      engine: 'local_template_engine',
      provider_id: '',
      provider_name: '',
      model: '',
      aspect_ratio: ratio,
      size,
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: '尚未配置可用 AI 生图供应商，请前往「算力」中心添加生图模型',
    }
  }

  const isImageRequestFree = (prov, mod) => {
    const presetLower = String(prov.preset || 'custom_image').toLowerCase()
    const cleanMod = String(mod || '').trim()
    if (presetLower === 'magpie_image') {
      if (!cleanMod || cleanMod.toLowerCase() === 'auto') return true
      return isStrictlyFreeImageModel({ id: cleanMod, owned_by: cleanMod.includes('/') ? cleanMod.split('/')[0] : '' })
    }
    if (presetLower === 'custom_image' && isLocalhostUrl(prov.base_url)) return true
    if (/:free$/i.test(cleanMod)) return true
    return Boolean(prov.is_free_or_local)
  }

  const initialRequestedModel = effectiveModelOverride || String(provider.model_id || '').trim()
  const requestAllowedInAutoBatch = effectiveModelOverride
    ? isImageRequestFree(provider, effectiveModelOverride)
    : (String(provider.preset || '').toLowerCase() === 'magpie_image'
      ? isImageRequestFree(provider, initialRequestedModel)
      : Boolean(provider.is_free_or_local))

  if (ctx === 'auto_batch' && autoBatchFreeOnly && !requestAllowedInAutoBatch) {
    if (effectiveModelOverride && provider.is_free_or_local) {
      return {
        ok: false,
        engine: 'local_template_engine',
        provider_id: provider.id,
        provider_name: provider.name,
        preset: provider.preset,
        model: effectiveModelOverride,
        aspect_ratio: ratio,
        size,
        execution_context: ctx,
        auto_batch_free_only: true,
        allow_paid_fallback: false,
        blocked_by_auto_batch_guard: true,
        reason: `后台自动批跑已开启「仅用本地/免费模型」保护，已拦截非免费生图模型「${effectiveModelOverride}」`,
      }
    }

    const freeFallback = db
      ? db.prepare("SELECT * FROM ai_providers WHERE capability = 'image' AND is_free_or_local = 1 ORDER BY is_active DESC, updated_at DESC LIMIT 1").get()
      : null

    if (!freeFallback) {
      return {
        ok: false,
        engine: 'local_template_engine',
        provider_id: provider.id,
        provider_name: provider.name,
        preset: provider.preset,
        model: initialRequestedModel,
        aspect_ratio: ratio,
        size,
        execution_context: ctx,
        auto_batch_free_only: true,
        allow_paid_fallback: false,
        blocked_by_auto_batch_guard: true,
        reason: `后台自动批跑已开启「仅用本地/免费模型」保护，已拦截收费生图供应商「${provider.name}」，防止静默扣费`,
      }
    }
    provider = freeFallback
    effectiveModelOverride = ''
  }

  const apiKey = provider.api_key_vault_key && vault
    ? (vault.getSecretInternal(provider.api_key_vault_key) || '')
    : ''

  const cleanPreset = String(provider.preset || 'custom_image').toLowerCase()
  const requestedModelId = effectiveModelOverride || String(provider.model_id || '').trim()
  const protocol = String(provider.protocol || 'openai_images').toLowerCase()

  let attempt
  if (protocol === 'openai_chat_image') {
    attempt = await invokeChatImageGeneration({
      baseUrl: provider.base_url,
      apiKey,
      modelId: requestedModelId,
      prompt: safePrompt,
      size,
      aspectRatio: ratio,
      fetchFn,
      timeoutMs,
      vault,
    })
  } else {
    attempt = await invokeOpenAiImagesGeneration({
      baseUrl: provider.base_url,
      apiKey,
      modelId: requestedModelId,
      prompt: safePrompt,
      size,
      fetchFn,
      timeoutMs,
      vault,
    })
    // 若目标站点未实现 /images/generations（返回 404/405/501），自动回退至多模态 /chat/completions 生图协议
    if (!attempt.ok && !attempt.timeout && [404, 405, 501].includes(attempt.status)) {
      const chatFallback = await invokeChatImageGeneration({
        baseUrl: provider.base_url,
        apiKey,
        modelId: requestedModelId,
        prompt: safePrompt,
        size,
        aspectRatio: ratio,
        fetchFn,
        timeoutMs,
        vault,
      })
      if (chatFallback.ok) {
        attempt = chatFallback
      } else {
        attempt = {
          ...attempt,
          reason: `${attempt.reason}；回退对话生图亦失败: ${chatFallback.reason}`,
        }
      }
    }
  }

  if (attempt.ok && attempt.buffer && attempt.meta) {
    const isMagpieFreeImg =
      cleanPreset === 'magpie_image' &&
      isStrictlyFreeImageModel({
        id: attempt.model || requestedModelId,
        owned_by: String(attempt.model || requestedModelId).includes('/')
          ? String(attempt.model || requestedModelId).split('/')[0]
          : '',
      })
    return {
      ok: true,
      buffer: attempt.buffer,
      mimeType: attempt.meta.mimeType,
      ext: attempt.meta.ext,
      width: attempt.meta.width,
      height: attempt.meta.height,
      bytes: attempt.buffer.length,
      engine: isMagpieFreeImg ? 'magpie_free_image' : 'ai_image_provider',
      provider_id: provider.id,
      provider_name: provider.name,
      preset: cleanPreset,
      model: attempt.model || requestedModelId,
      endpoint: attempt.endpoint,
      aspect_ratio: ratio,
      size,
      execution_context: ctx,
      auto_batch_free_only: autoBatchFreeOnly,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      blocked_by_auto_batch_guard: false,
      reason: '',
    }
  }

  return {
    ok: false,
    engine: 'local_template_engine',
    provider_id: provider.id,
    provider_name: provider.name,
    preset: cleanPreset,
    model: requestedModelId,
    aspect_ratio: ratio,
    size,
    execution_context: ctx,
    auto_batch_free_only: autoBatchFreeOnly,
    allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
    blocked_by_auto_batch_guard: false,
    reason: `${provider.name} (${requestedModelId}) ${attempt?.reason || '生图失败'}`,
  }
}

/**
 * 真实发一条连通性测试请求（文本源测速对话，生图源测速生成一张轻量样图并落盘返回 preview_url）
 */
export async function testAiProvider(
  db,
  providerId,
  { config = {}, vault = null, fetchFn = globalThis.fetch, timeoutMs = undefined } = {},
) {
  ensureAiAndSettingsDefaults(db, config)
  const cleanId = String(providerId || '').trim()
  const row = db.prepare('SELECT * FROM ai_providers WHERE id = ?').get(cleanId)
  if (!row) {
    const err = new Error(`PROVIDER_NOT_FOUND: 未找到 AI 供应商 ${cleanId}`)
    err.statusCode = 404
    err.code = 'PROVIDER_NOT_FOUND'
    throw err
  }

  const capability = normalizeCapability(row.capability, row.preset, row.protocol)
  const started = Date.now()

  if (capability === 'image') {
    const imgRes = await callAiImage({
      db,
      config,
      vault,
      fetchFn,
      providerId: cleanId,
      prompt: 'Minimalist warm sunlit ceramic vase on pale travertine stone desk, clean editorial photography, soft natural light, negative space, no text, no watermark',
      aspectRatio: '1:1',
      executionContext: 'interactive',
      timeoutMs: Number(timeoutMs || 65000),
    })
    const latencyMs = Date.now() - started

    let previewUrl = ''
    if (imgRes.ok && imgRes.buffer) {
      const safeId = cleanId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48)
      const filename = `test_${safeId}.${imgRes.ext}`
      if (config?.dataDir) {
        const cardsDir = path.join(config.dataDir, 'media', 'cards')
        fs.mkdirSync(cardsDir, { recursive: true })
        fs.writeFileSync(path.join(cardsDir, filename), imgRes.buffer)
        previewUrl = `/api/media/cards/${filename}`
      }
    }

    return {
      ok: imgRes.ok,
      latency_ms: latencyMs,
      capability: 'image',
      provider_id: cleanId,
      provider_name: row.name,
      preset: row.preset,
      engine: imgRes.engine,
      model: imgRes.model || row.model_id,
      width: imgRes.width || 0,
      height: imgRes.height || 0,
      bytes: imgRes.bytes || 0,
      mime_type: imgRes.mimeType || '',
      preview_url: previewUrl,
      reply_preview: imgRes.ok
        ? `生图连通正常 (${imgRes.width}x${imgRes.height}, ${(imgRes.bytes / 1024).toFixed(1)} KB)`
        : '',
      error: imgRes.ok ? '' : (imgRes.reason || '生图连通测试失败'),
    }
  }

  const res = await callAiText({
    db,
    config,
    vault,
    fetchFn,
    providerId: cleanId,
    executionContext: 'interactive',
    systemPrompt: '你是连通性测试助手，请用不超过 16 个中文字简短回复。',
    userPrompt: '请简短回复一句中文确认连通正常。',
    temperature: 0.2,
    maxTokens: 60,
    timeoutMs: Number(timeoutMs || 15000),
  })
  const latencyMs = Date.now() - started

  return {
    ok: res.ok,
    latency_ms: latencyMs,
    capability: 'text',
    provider_id: cleanId,
    provider_name: row.name,
    preset: row.preset,
    engine: res.engine,
    model: res.model || row.model_id,
    reply_preview: res.ok ? String(res.text || '').slice(0, 120) : '',
    error: res.ok ? '' : (res.reason || '连通测试失败'),
  }
}
