/**
 * 禾杨推流工坊 · 账号台账、跨平台发布预检/分发、知乎右豹 2h 闭环与评论线索引擎
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import { BaseProviderAdapter } from '../adapters/base.mjs'
import { checkZhihuMaintenanceWindow, computeYoubaoDeadline } from '../adapters/zhihu-adapter.mjs'
import { callAiJson, getAppSettings } from '../ai/model-router.mjs'
import { SECURITY_INVARIANTS } from '../config.mjs'
import { nowIso, safeJsonParse } from '../db.mjs'
import { isRelaySupportedPlatform } from '../relay/relay-service.mjs'
import {
  normalizeAccountPlatform,
  parseAccountIdentity,
  resolveAccountIdentity,
} from './account-resolver.mjs'

const WECHAT_MP_ADAPTER = new BaseProviderAdapter({
  id: 'wechat_mp',
  name: '微信公众号 (星桥草稿箱)',
  nameEn: 'WeChat Official Account',
  tier: 'L3_RELAY_MV3',
  binaryName: 'heyang-relay-mv3',
  installCmd: '加载 extension/ 文件夹安装《禾杨星桥》浏览器扩展即可一键预填公众号草稿箱',
  officialUrl: 'https://mp.weixin.qq.com/',
  capabilities: ['draft_box_fill', 'ueditor_body', 'title_summary_author'],
  riskProfile: 'draft_only_mv3',
  maxTitleLength: 64,
  maxBodyLength: 20000,
})

function normalizeServicePlatform(rawPlatform = 'douyin') {
  const raw = String(rawPlatform || 'douyin').trim().toLowerCase()
  if (['x_twitter', 'twitter', 'tweet', 'x'].includes(raw)) return 'x'
  if (['xiaohongshu', 'xhs', 'rednote', 'redbook', '小红书'].includes(raw)) return 'xiaohongshu'
  if (['zhihu', 'zhihu_article', '知乎'].includes(raw)) return 'zhihu'
  if (['bilibili', 'bili', 'b站'].includes(raw)) return 'bilibili'
  if (['wechat_mp', 'wechat', 'wxmp', 'mp', '公众号', '微信公众号'].includes(raw)) return 'wechat_mp'
  if (['douyin', 'dy', '抖音'].includes(raw)) return 'douyin'
  return raw
}

function resolvePublishAdapter(registry, rawPlatform) {
  const platform = normalizeServicePlatform(rawPlatform)
  if (platform === 'wechat_mp') return { platform, adapter: WECHAT_MP_ADAPTER }
  return { platform, adapter: registry.get(platform) }
}

const FORBIDDEN_PUBLIC_MODES = new Set([
  'auto_publish',
  'experimental_semi_auto',
  'force_publish',
  'direct_publish',
  'publish_immediately',
])

export function assertPublicDraftLock(payload = {}) {
  const mode = String(payload.mode || '').toLowerCase()
  const safetyLock = String(payload.safety_lock || '').toLowerCase()
  if (
    FORBIDDEN_PUBLIC_MODES.has(mode) ||
    (safetyLock && safetyLock !== 'draft_only') ||
    payload.auto_publish === true ||
    payload.experimental_semi_auto === true
  ) {
    const err = new Error('公开版《禾杨推流工坊》强制锁定纯草稿箱安全态 (draft_only)，禁止越权自动公开发布')
    err.statusCode = 403
    err.code = 'DRAFT_ONLY_ENFORCED'
    throw err
  }
}

/* ==================== 1. 账号台账 ==================== */

function formatAccountRow(row, registry) {
  const { adapter } = resolvePublishAdapter(registry, row.platform)
  const auth = adapter ? adapter.getAuthStatus(row) : { connected: row.status === 'active' }
  return {
    id: row.id,
    platform: row.platform,
    handle: row.handle,
    display_name: row.display_name || row.handle,
    platform_uid: row.platform_uid || '',
    profile_url: row.profile_url || '',
    relay_window_id: row.relay_window_id || '',
    avatar_url: row.avatar_url || '',
    followers_count: Number(row.followers_count || 0),
    verified_status: row.verified_status || 'unverified',
    last_synced_at: row.last_synced_at || '',
    adapter_id: row.adapter_id,
    tier: row.tier,
    status: row.status,
    auth_expires_at: row.auth_expires_at,
    daily_quota: row.daily_quota,
    daily_used: row.daily_used,
    min_interval_sec: row.min_interval_sec,
    metadata: safeJsonParse(row.metadata_json, {}),
    auth_health: auth,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function normalizeFallbackUid(platform, rawUid = '') {
  let clean = String(rawUid || '').trim().replace(/^@+/, '')
  if (platform === 'bilibili') {
    clean = clean.replace(/^UID[:：]?\s*/i, '').trim()
  }
  if (platform === 'x' || platform === 'github') {
    clean = clean.toLowerCase()
  }
  return clean
}

function resolveAccountFields(payload = {}, existingRow = null) {
  let platform = normalizeAccountPlatform(payload.platform || existingRow?.platform || '')
  let platformUid = String(payload.platform_uid ?? '').trim()
  let profileUrl = String(payload.profile_url ?? '').trim()
  let handle = String(payload.handle ?? '').trim()
  const rawInput = String(payload.input || '').trim()

  const candidateToParse = rawInput || profileUrl || (/^https?:\/\//i.test(handle) ? handle : '')
  if (candidateToParse) {
    const parsed = parseAccountIdentity({
      input: candidateToParse,
      platform: platform || undefined,
    })
    platform = parsed.platform || platform
    if (!platformUid) platformUid = parsed.platform_uid
    profileUrl = parsed.profile_url || profileUrl
    if (!handle || /^https?:\/\//i.test(handle)) {
      handle = parsed.handle || parsed.platform_uid
    }
  } else if (platformUid && platform) {
    try {
      const parsed = parseAccountIdentity({ input: platformUid, platform })
      platform = parsed.platform
      platformUid = parsed.platform_uid
      if (!profileUrl && !existingRow?.profile_url) profileUrl = parsed.profile_url
      if (!handle && !existingRow?.handle) handle = parsed.handle
    } catch {
      platformUid = normalizeFallbackUid(platform, platformUid)
    }
  }

  if (!platform && existingRow) platform = existingRow.platform
  if (!handle && existingRow) handle = existingRow.handle
  if (!platformUid && existingRow) platformUid = existingRow.platform_uid
  if (!profileUrl && existingRow) profileUrl = existingRow.profile_url

  if (!platformUid && handle) {
    platformUid = normalizeFallbackUid(platform, handle)
  }
  if (!handle && platformUid) {
    handle = platform === 'x'
      ? `@${platformUid}`
      : (platform === 'bilibili' ? `UID:${platformUid}` : platformUid)
  }

  return {
    platform,
    platformUid,
    profileUrl,
    handle,
  }
}

function assertUniquePlatformUid(db, registry, platform, platformUid, excludeId = '') {
  if (!platform || !platformUid) return
  const dup = excludeId
    ? db.prepare(`
        SELECT * FROM social_accounts
        WHERE platform = ? AND lower(platform_uid) = lower(?) AND id != ?
        LIMIT 1
      `).get(platform, platformUid, excludeId)
    : db.prepare(`
        SELECT * FROM social_accounts
        WHERE platform = ? AND lower(platform_uid) = lower(?)
        LIMIT 1
      `).get(platform, platformUid)

  if (dup) {
    const existingAccount = formatAccountRow(dup, registry)
    const err = new Error(
      `ACCOUNT_ALREADY_EXISTS: 该平台已绑定相同唯一 ID (${platformUid}) 的账号「${existingAccount.display_name}」，请直接编辑原账号或切换唯一 ID`,
    )
    err.statusCode = 409
    err.code = 'ACCOUNT_ALREADY_EXISTS'
    err.existing_account = existingAccount
    throw err
  }
}

export function listAccounts(db, registry) {
  const rows = db.prepare('SELECT * FROM social_accounts ORDER BY updated_at DESC').all()
  return rows.map((row) => formatAccountRow(row, registry))
}

export function createAccount(db, registry, payload = {}) {
  const { platform, platformUid, profileUrl, handle } = resolveAccountFields(payload, null)
  if (!platform || (!handle && !platformUid)) {
    const err = new Error('INVALID_ACCOUNT: platform 与 handle/platform_uid/profile_url 不能为空')
    err.statusCode = 400
    err.code = 'INVALID_ACCOUNT'
    throw err
  }

  // 允许重复 display_name，严格按 (platform, platform_uid) 防重
  assertUniquePlatformUid(db, registry, platform, platformUid)

  const { adapter } = resolvePublishAdapter(registry, platform)
  const id = `acc_${platform}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`
  const ts = nowIso()

  let authExpiresAt = String(payload.auth_expires_at || '').trim()
  if (!authExpiresAt && platform === 'douyin') {
    const ttlHours = Number(payload.session_hours || SECURITY_INVARIANTS.DOUYIN_SESSION_TTL_HOURS)
    authExpiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString()
  }

  const displayName = String(payload.display_name || handle || platformUid).trim()
  const relayWindowId = String(payload.relay_window_id || '').trim()
  const avatarUrl = String(payload.avatar_url || '').trim()
  const followersCount = Math.max(0, Number(payload.followers_count || 0) || 0)
  const verifiedStatus = String(payload.verified_status || (profileUrl ? 'parsed_only' : 'unverified')).trim()
  const lastSyncedAt = String(payload.last_synced_at || '').trim()

  db.prepare(`
    INSERT INTO social_accounts (
      id, platform, handle, display_name,
      platform_uid, profile_url, relay_window_id, avatar_url, followers_count, verified_status, last_synced_at,
      adapter_id, tier, status,
      auth_expires_at, daily_quota, daily_used, min_interval_sec,
      metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    platform,
    handle,
    displayName,
    platformUid,
    profileUrl,
    relayWindowId,
    avatarUrl,
    followersCount,
    verifiedStatus,
    lastSyncedAt,
    adapter ? adapter.id : platform,
    adapter ? adapter.tier : String(payload.tier || 'L2_OSS_CLI_MCP'),
    String(payload.status || 'active'),
    authExpiresAt,
    Math.max(1, Number(payload.daily_quota || 6)),
    Math.max(0, Number(payload.daily_used || 0)),
    Math.max(60, Number(payload.min_interval_sec || 1800)),
    JSON.stringify(payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : {}),
    ts,
    ts,
  )

  return formatAccountRow(db.prepare('SELECT * FROM social_accounts WHERE id = ?').get(id), registry)
}

export function updateAccount(db, registry, id, payload = {}) {
  const cleanId = String(id || '').trim()
  const existingRow = db.prepare('SELECT * FROM social_accounts WHERE id = ?').get(cleanId)
  if (!existingRow) {
    const err = new Error('ACCOUNT_NOT_FOUND: 未找到对应账号记录')
    err.statusCode = 404
    err.code = 'ACCOUNT_NOT_FOUND'
    throw err
  }

  const { platform, platformUid, profileUrl, handle } = resolveAccountFields(payload, existingRow)
  assertUniquePlatformUid(db, registry, platform, platformUid, cleanId)

  const { adapter } = resolvePublishAdapter(registry, platform)
  const ts = nowIso()

  const displayName = payload.display_name !== undefined
    ? String(payload.display_name || handle || platformUid).trim()
    : existingRow.display_name
  const relayWindowId = payload.relay_window_id !== undefined
    ? String(payload.relay_window_id || '').trim()
    : (existingRow.relay_window_id || '')
  const avatarUrl = payload.avatar_url !== undefined
    ? String(payload.avatar_url || '').trim()
    : (existingRow.avatar_url || '')
  const followersCount = payload.followers_count !== undefined
    ? Math.max(0, Number(payload.followers_count || 0) || 0)
    : Number(existingRow.followers_count || 0)
  const verifiedStatus = payload.verified_status !== undefined
    ? String(payload.verified_status || 'unverified').trim()
    : (existingRow.verified_status || 'unverified')
  const lastSyncedAt = payload.last_synced_at !== undefined
    ? String(payload.last_synced_at || '').trim()
    : (existingRow.last_synced_at || '')
  const status = payload.status !== undefined ? String(payload.status || 'active').trim() : existingRow.status
  const authExpiresAt = payload.auth_expires_at !== undefined
    ? String(payload.auth_expires_at || '').trim()
    : existingRow.auth_expires_at
  const dailyQuota = payload.daily_quota !== undefined
    ? Math.max(1, Number(payload.daily_quota || 6))
    : existingRow.daily_quota
  const dailyUsed = payload.daily_used !== undefined
    ? Math.max(0, Number(payload.daily_used || 0))
    : existingRow.daily_used
  const minIntervalSec = payload.min_interval_sec !== undefined
    ? Math.max(60, Number(payload.min_interval_sec || 1800))
    : existingRow.min_interval_sec
  const metadataJson = payload.metadata && typeof payload.metadata === 'object'
    ? JSON.stringify(payload.metadata)
    : existingRow.metadata_json

  db.prepare(`
    UPDATE social_accounts SET
      platform = ?,
      handle = ?,
      display_name = ?,
      platform_uid = ?,
      profile_url = ?,
      relay_window_id = ?,
      avatar_url = ?,
      followers_count = ?,
      verified_status = ?,
      last_synced_at = ?,
      adapter_id = ?,
      tier = ?,
      status = ?,
      auth_expires_at = ?,
      daily_quota = ?,
      daily_used = ?,
      min_interval_sec = ?,
      metadata_json = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    platform,
    handle,
    displayName,
    platformUid,
    profileUrl,
    relayWindowId,
    avatarUrl,
    followersCount,
    verifiedStatus,
    lastSyncedAt,
    adapter ? adapter.id : platform,
    adapter ? adapter.tier : existingRow.tier,
    status,
    authExpiresAt,
    dailyQuota,
    dailyUsed,
    minIntervalSec,
    metadataJson,
    ts,
    cleanId,
  )

  return formatAccountRow(db.prepare('SELECT * FROM social_accounts WHERE id = ?').get(cleanId), registry)
}

export async function syncAccountProfile(db, registry, id, { fetchFn = globalThis.fetch, payload = {} } = {}) {
  const cleanId = String(id || '').trim()
  const row = db.prepare('SELECT * FROM social_accounts WHERE id = ?').get(cleanId)
  if (!row) {
    const err = new Error('ACCOUNT_NOT_FOUND: 未找到对应账号记录')
    err.statusCode = 404
    err.code = 'ACCOUNT_NOT_FOUND'
    throw err
  }

  const inputToResolve = String(payload.input || payload.profile_url || row.profile_url || row.platform_uid || row.handle || '').trim()
  const resolved = await resolveAccountIdentity(
    {
      input: inputToResolve,
      platform: row.platform,
      skip_network: Boolean(payload.skip_network),
    },
    { fetchFn, timeoutMs: Number(payload.timeout_ms || 3500) },
  )

  const ts = nowIso()
  const shouldUpdateName = Boolean(
    resolved.display_name &&
      (payload.overwrite_name === true || !row.display_name || row.display_name === row.handle || row.display_name === row.platform_uid),
  )

  const nextUid = resolved.platform_uid || row.platform_uid
  if (nextUid && nextUid.toLowerCase() !== String(row.platform_uid || '').toLowerCase()) {
    assertUniquePlatformUid(db, registry, row.platform, nextUid, cleanId)
  }

  db.prepare(`
    UPDATE social_accounts SET
      platform_uid = ?,
      profile_url = ?,
      display_name = ?,
      avatar_url = ?,
      verified_status = ?,
      last_synced_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    nextUid,
    resolved.profile_url || row.profile_url || '',
    shouldUpdateName ? resolved.display_name : row.display_name,
    resolved.avatar_url || row.avatar_url || '',
    resolved.verified_status || row.verified_status || 'parsed_only',
    ts,
    ts,
    cleanId,
  )

  const account = formatAccountRow(db.prepare('SELECT * FROM social_accounts WHERE id = ?').get(cleanId), registry)
  return {
    ok: true,
    account,
    resolved,
  }
}

export function deleteAccount(db, id) {
  const cleanId = String(id || '').trim()
  const info = db.prepare('DELETE FROM social_accounts WHERE id = ?').run(cleanId)
  return { deleted: info.changes > 0, id: cleanId }
}

/* ==================== 2. 一鱼多吃文案重塑与跨平台预检/发布 ==================== */

export function reshapeForPlatforms({ title = '', body = '', tags = [], panGuide = '', pan_guide = '' } = {}) {
  const cleanTitle = String(title || '实用干货实测分享').trim()
  const cleanBody = String(body || '').trim()
  const resolvedPanGuide = String(panGuide || pan_guide || '').trim()
  const tagList = Array.isArray(tags) && tags.length > 0 ? tags : ['干货分享', '实测推荐', '避坑指南']

  return {
    douyin: {
      platform: 'douyin',
      title: `${cleanTitle.slice(0, 28)}｜3 秒直看实测结论`,
      body: `前 3 秒结论：${cleanTitle}。\n${cleanBody.slice(0, 320)}\n${resolvedPanGuide ? `资源引导：${resolvedPanGuide}` : '评论区留「清单」领完整整理攻略。'}`,
      tags: tagList.slice(0, 5),
    },
    xiaohongshu: {
      platform: 'xiaohongshu',
      title: cleanTitle.slice(0, 20),
      body: `真实实测分享，建议先码住！\n核心看点：\n1) ${cleanTitle}\n2) ${cleanBody ? cleanBody.slice(0, 280) : '直接整理最省心的关键避坑要点'}\n3) 实操前先核对清单，少踩 80% 的坑${resolvedPanGuide ? `\n\n温和指路：${resolvedPanGuide}` : ''}`,
      tags: tagList.slice(0, 6),
    },
    zhihu: {
      platform: 'zhihu',
      title: `如何客观评价「${cleanTitle}」？一份可落地的实测拆解`,
      body: `先说结论：判断「${cleanTitle}」值不值得入手或照做，关键不在宣传话术，而在可复现的真实指标与场景细节。\n\n一、核心实测与痛点\n${cleanBody || cleanTitle}\n\n二、实用执行建议\n优先按关键指标逐条对比，再结合自身使用频率决策；发稿与整理资料时建议先落草稿箱二次复核关键细节。${resolvedPanGuide ? `\n\n三、延伸清单\n${resolvedPanGuide}` : ''}`,
      tags: tagList.slice(0, 5),
    },
    bilibili: {
      platform: 'bilibili',
      title: `【实测拆解】${cleanTitle}｜避坑要点与真实体验`,
      body: `本期完整拆解「${cleanTitle}」的核心表现与避坑细节。\n${cleanBody.slice(0, 420)}\n${resolvedPanGuide ? `相关资料：${resolvedPanGuide}\n` : ''}欢迎三连支持，详细清单和补充说明放在置顶评论区！`,
      tags: tagList.slice(0, 6),
    },
    x: {
      platform: 'x',
      title: `Field Notes: ${cleanTitle}`,
      body: `Practical breakdown of ${cleanTitle}. ${cleanBody.slice(0, 140)}`,
      tags: ['Creator', 'Workflow', 'Guide'],
    },
  }
}

export async function reshapeForPlatformsWithAi(runtime = {}, payload = {}) {
  const panGuide = String(payload.panGuide || payload.pan_guide || '').trim()
  const normalizedPayload = {
    title: String(payload.title || '').trim() || '实用干货实测拆解',
    body: String(payload.body || '').trim(),
    tags: Array.isArray(payload.tags) ? payload.tags : [],
    panGuide,
  }
  const fallbackVariants = reshapeForPlatforms(normalizedPayload)
  const useAi = payload.use_ai !== false && !payload.skip_ai && !payload.skip_magpie

  if (!useAi || typeof (runtime?.fetchFn || globalThis.fetch) !== 'function') {
    return {
      variants: fallbackVariants,
      ai_generated: false,
      engine: 'local_rule_engine',
      provider_id: '',
      provider_name: '本地模板引擎',
      model: 'local-reshaper-v1',
      fallback_reason: useAi ? 'fetch 不可用' : '请求指定快速模板模式',
    }
  }

  const prompt = [
    `把主题「${normalizedPayload.title}」（要点：${normalizedPayload.body || normalizedPayload.title}${panGuide ? `；自然引导：${panGuide}` : ''}）一鱼多吃改写成 5 平台紧凑原生文案（无违规引流词）：`,
    '- douyin：强钩子口播体（正文45~75字，3~4标签）',
    '- xiaohongshu：标题≤20字，真诚分点种草体（正文65~105字，4~5标签）',
    '- zhihu：结论先行理性分析体（正文90~135字，3~4标签）',
    '- bilibili：实测干货简介+置顶互动（正文55~90字，4~5标签）',
    '- x：精炼英文推文（正文≤180字符，3英文标签）',
    '严格只输出紧凑 JSON：{"douyin":{"title":"","body":"","tags":[]},"xiaohongshu":{"title":"","body":"","tags":[]},"zhihu":{"title":"","body":"","tags":[]},"bilibili":{"title":"","body":"","tags":[]},"x":{"title":"","body":"","tags":[]}}',
  ].join('\n')

  const aiRes = await callAiJson({
    db: runtime?.db || null,
    config: runtime?.config || {},
    vault: runtime?.vault || null,
    fetchFn: runtime?.fetchFn || globalThis.fetch,
    providerId: String(payload.provider_id || '').trim(),
    modelId: String(payload.model_id || payload.model_override || '').trim(),
    executionContext: payload.execution_context === 'auto_batch' ? 'auto_batch' : 'interactive',
    systemPrompt: '你是精通抖音、小红书、知乎、B站、X 五大平台原生语感的内容总监，输出简洁犀利、零废话。',
    userPrompt: prompt,
    temperature: 0.6,
    maxTokens: 1200,
    timeoutMs: Number(payload.timeout_ms || 42000),
  })

  if (!aiRes.ok || !aiRes.json) {
    return {
      variants: fallbackVariants,
      ai_generated: false,
      engine: 'local_rule_engine',
      provider_id: aiRes.provider_id || '',
      provider_name: aiRes.provider_name || '本地模板引擎',
      model: 'local-reshaper-v1',
      fallback_reason: aiRes.reason || '当前 AI 模型暂不可用，已切换本地多平台模板',
    }
  }

  const parsed = aiRes.json
  const platforms = ['douyin', 'xiaohongshu', 'zhihu', 'bilibili', 'x']
  const merged = {}
  let validPlatformCount = 0

  for (const p of platforms) {
    const raw = parsed[p] || (p === 'x' ? parsed.x_twitter || parsed.twitter : null)
    const fb = fallbackVariants[p]
    if (raw && typeof raw === 'object' && String(raw.title || '').trim() && String(raw.body || '').trim()) {
      validPlatformCount += 1
      const rawTags = Array.isArray(raw.tags)
        ? raw.tags.map((t) => String(t || '').trim().replace(/^#/, '')).filter(Boolean)
        : fb.tags
      merged[p] = {
        platform: p,
        title: String(raw.title).trim(),
        body: String(raw.body).trim(),
        tags: rawTags.length > 0 ? rawTags.slice(0, 8) : fb.tags,
      }
    } else {
      merged[p] = fb
    }
  }

  if (validPlatformCount === 0) {
    return {
      variants: fallbackVariants,
      ai_generated: false,
      engine: 'local_rule_engine',
      provider_id: aiRes.provider_id || '',
      provider_name: aiRes.provider_name || '本地模板引擎',
      model: 'local-reshaper-v1',
      fallback_reason: 'AI 返回的 5 平台文案格式不完整，已切换本地多平台模板',
    }
  }

  return {
    variants: merged,
    ai_generated: true,
    engine: aiRes.engine,
    provider_id: aiRes.provider_id || '',
    provider_name: aiRes.provider_name || aiRes.engine,
    model: aiRes.model,
    fallback_reason: '',
  }
}

export async function preflightContent(registry, payload = {}, opts = {}) {
  assertPublicDraftLock(payload)
  const { now = new Date(), runtime = null } = opts
  const { platform, adapter } = resolvePublishAdapter(registry, payload.platform || 'douyin')
  if (!adapter) {
    throw new Error(`UNSUPPORTED_PLATFORM: 暂不支持平台 ${platform}`)
  }

  const normalizedPayload = {
    ...payload,
    platform,
    panGuide: String(payload.panGuide || payload.pan_guide || '').trim(),
  }

  const result = adapter.preflightPublish(normalizedPayload, { now })
  const relaySupported = isRelaySupportedPlatform(platform)

  let variantExtra = {}
  if (normalizedPayload.include_variants) {
    const runtimeCtx = runtime || (opts.db ? opts : null)
    if (runtimeCtx && normalizedPayload.use_ai !== false && !normalizedPayload.skip_ai && !normalizedPayload.skip_magpie) {
      const reshaped = await reshapeForPlatformsWithAi(runtimeCtx, normalizedPayload)
      variantExtra = {
        platform_variants: reshaped.variants,
        ai_generated: reshaped.ai_generated,
        variants_ai_generated: reshaped.ai_generated,
        variants_engine: reshaped.engine,
        variants_provider_id: reshaped.provider_id || '',
        variants_provider_name: reshaped.provider_name,
        variants_model: reshaped.model,
        provider_id: reshaped.provider_id || '',
        provider_name: reshaped.provider_name,
        model: reshaped.model,
        variants_fallback_reason: reshaped.fallback_reason,
      }
    } else {
      variantExtra = {
        platform_variants: reshapeForPlatforms(normalizedPayload),
        ai_generated: false,
        variants_ai_generated: false,
        variants_engine: 'local_rule_engine',
        variants_provider_id: '',
        variants_provider_name: '本地模板引擎',
        variants_model: 'local-reshaper-v1',
        provider_id: '',
        provider_name: '本地模板引擎',
        model: 'local-reshaper-v1',
        variants_fallback_reason: normalizedPayload.use_ai === false ? '请求指定快速模板模式' : '',
      }
    }
  }

  return {
    ...result,
    relay_supported: relaySupported,
    ...variantExtra,
  }
}

function formatPublishJobRow(row) {
  const youbao = computeYoubaoDeadline(row.published_at)
  return {
    id: row.id,
    idempotency_key: row.idempotency_key,
    platform: row.platform,
    mode: row.mode,
    safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
    status: row.status,
    title: row.title,
    body: row.body,
    tags: safeJsonParse(row.tags_json, []),
    media: safeJsonParse(row.media_json, []),
    preview_gate_token: row.preview_gate_token,
    preview_approved: Boolean(row.preview_approved),
    preflight: safeJsonParse(row.preflight_json, {}),
    pan_package_id: row.pan_package_id,
    youbao_keyword: row.youbao_keyword,
    published_at: row.published_at,
    youbao_deadline_at: row.youbao_deadline_at || youbao.deadline_at,
    youbao_backfilled_at: row.youbao_backfilled_at,
    youbao_countdown: row.youbao_backfilled_at
      ? { status: 'backfilled', overdue: false, urgent: false, minutes_remaining: 0 }
      : youbao,
    external_url: row.external_url,
    error_message: row.error_message,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function listPublishJobs(db, { platform = '', limit = 50 } = {}) {
  const rows = platform
    ? db.prepare(`
        SELECT * FROM publish_jobs WHERE platform = ? ORDER BY created_at DESC LIMIT ?
      `).all(platform.toLowerCase(), Math.max(1, Math.min(200, Number(limit || 50))))
    : db.prepare(`
        SELECT * FROM publish_jobs ORDER BY created_at DESC LIMIT ?
      `).all(Math.max(1, Math.min(200, Number(limit || 50))))

  return rows.map(formatPublishJobRow)
}

export async function dispatchContent(db, registry, payload = {}, { sseBus = null, relayService = null } = {}) {
  assertPublicDraftLock(payload)

  const { platform, adapter } = resolvePublishAdapter(registry, payload.platform || 'douyin')
  if (!adapter) {
    throw new Error(`UNSUPPORTED_PLATFORM: 暂不支持平台 ${platform}`)
  }

  const mode = ['preview_gate', 'auto_draft'].includes(String(payload.mode || ''))
    ? String(payload.mode)
    : 'preview_gate'

  const title = String(payload.title || '').trim()
  const body = String(payload.body || '').trim()
  if (!title) {
    throw new Error('EMPTY_TITLE: title 不能为空')
  }

  const tags = Array.isArray(payload.tags) ? payload.tags : []
  const imagesBase64 = Array.isArray(payload.images_base64)
    ? payload.images_base64
    : (Array.isArray(payload.images) ? payload.images : [])
  const mediaList = Array.isArray(payload.media)
    ? payload.media
    : (Array.isArray(payload.media_urls) ? payload.media_urls : [])
  const relaySupported = isRelaySupportedPlatform(platform)

  const idempotencyKey = String(
    payload.idempotency_key ||
    `idem_${platform}_${crypto.createHash('sha1').update(`${platform}:${title}:${body}`).digest('hex').slice(0, 14)}`,
  ).trim()

  // 幂等校验：重复 idempotency_key 直接返回既有任务，避免重复发草稿
  const existing = db.prepare('SELECT * FROM publish_jobs WHERE idempotency_key = ?').get(idempotencyKey)
  if (existing) {
    return {
      ok: true,
      idempotent_replay: true,
      relay_supported: relaySupported,
      job: formatPublishJobRow(existing),
    }
  }

  const preflight = adapter.preflightPublish(payload)
  const previewGateToken = String(payload.preview_gate_token || '').trim()

  if (mode === 'preview_gate' && !previewGateToken) {
    const err = new Error('PREVIEW_GATE_REQUIRED: preview_gate 模式必须先调用 preflight 获取 preview_gate_token 并由主理人确认')
    err.statusCode = 400
    err.code = 'PREVIEW_GATE_REQUIRED'
    throw err
  }

  const dispatchRes = await adapter.dispatchPublish(
    { ...payload, platform, mode },
    { preview_gate_token: previewGateToken || preflight.preview_gate_token },
  )

  const jobId = `job_${platform}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`
  const ts = nowIso()
  const publishedAt = payload.published_at ? String(payload.published_at) : ''
  const youbaoDeadline = publishedAt
    ? computeYoubaoDeadline(publishedAt).deadline_at
    : (payload.youbao_keyword ? computeYoubaoDeadline(ts).deadline_at : '')

  db.prepare(`
    INSERT INTO publish_jobs (
      id, idempotency_key, platform, mode, safety_lock, status,
      title, body, tags_json, media_json, preview_gate_token, preview_approved,
      preflight_json, pan_package_id, youbao_keyword, published_at,
      youbao_deadline_at, youbao_backfilled_at, external_url, error_message,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    jobId,
    idempotencyKey,
    platform,
    mode,
    SECURITY_INVARIANTS.SAFETY_LOCK,
    dispatchRes.status || 'draft_ready',
    title,
    body,
    JSON.stringify(tags),
    JSON.stringify(mediaList),
    previewGateToken || preflight.preview_gate_token,
    previewGateToken ? 1 : 0,
    JSON.stringify(preflight),
    String(payload.pan_package_id || ''),
    String(payload.youbao_keyword || ''),
    publishedAt,
    youbaoDeadline,
    '',
    String(payload.external_url || ''),
    '',
    ts,
    ts,
  )

  let relayTask = null
  let douyinHandoff = null
  let finalMessage = dispatchRes.message
  let finalChannel = dispatchRes.execution_channel

  const boundAccountId = String(payload.account_id || '').trim()
  const boundAccount = boundAccountId
    ? db.prepare('SELECT id, platform, display_name, handle, platform_uid, relay_window_id FROM social_accounts WHERE id = ?').get(boundAccountId)
    : null
  const resolvedTargetWindowId = String(payload.target_window_id || boundAccount?.relay_window_id || '').trim()

  if (platform === 'douyin') {
    // 绝不把抖音塞入 MV3 导致扩展报错！统一走官方 CLI 或一键复制抖音口播/口令包保护主号
    const hashTagsStr = tags.map((t) => `#${String(t).replace(/^#/, '')}`).join(' ')
    const copyPack = [
      `【抖音标题】${title}`,
      `【正文 / 口播】\n${body}`,
      hashTagsStr ? `【话题标签】${hashTagsStr}` : '',
    ].filter(Boolean).join('\n\n')

    douyinHandoff = {
      cli_installed: Boolean(dispatchRes.cli_installed),
      cli_command: `douyin-open-cli draft create --title ${JSON.stringify(title)}`,
      install_hint: '抖音主号严禁走非官方浏览器脚本注入；请安装官方 douyin-open-cli 或直接一键复制下方抖音口播与口令包发稿。',
      copy_pack: copyPack,
    }
    finalChannel = dispatchRes.cli_installed ? 'douyin_official_cli_draft' : 'douyin_copy_pack'
    finalMessage = dispatchRes.cli_installed
      ? '抖音已通过官方 CLI (douyin-open-cli) 预检通道建草稿，不走浏览器扩展，保护主号安全。'
      : '抖音不走浏览器插件预填（保护主号）；未检测到 douyin-open-cli，已为你生成本地草稿记录 + 官方 CLI 引导与一键复制抖音口播包。'
  } else if (payload.push_to_relay && relayService && relaySupported) {
    relayTask = relayService.enqueueTask({
      platform,
      target_client_id: payload.target_client_id || '',
      target_window_id: resolvedTargetWindowId,
      target_url: payload.target_url || '',
      payload: {
        job_id: jobId,
        account_id: boundAccount?.id || boundAccountId,
        title,
        body,
        content: body,
        tags,
        images: imagesBase64,
        images_base64: imagesBase64,
        media: mediaList,
        media_urls: mediaList,
        summary: String(payload.summary || ''),
        author: String(payload.author || ''),
      },
    })
    finalChannel = 'heyang_relay_mv3_draft'
    const winHint = resolvedTargetWindowId ? `，定向窗口：${resolvedTargetWindowId}` : ''
    finalMessage = `已安全推入《禾杨星桥》草稿箱队列（平台：${relayTask.platform}，附图 ${imagesBase64.length} 张${winHint}，严锁 draft_only）`
  }

  const job = formatPublishJobRow(db.prepare('SELECT * FROM publish_jobs WHERE id = ?').get(jobId))

  if (sseBus) {
    sseBus.emit('job_progress', {
      domain: 'publish',
      job_id: jobId,
      platform,
      account_id: boundAccount?.id || boundAccountId,
      target_window_id: resolvedTargetWindowId,
      relay_supported: relaySupported,
      status: job.status,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      message: finalMessage,
    })
  }

  return {
    ok: true,
    idempotent_replay: false,
    relay_supported: relaySupported,
    execution_channel: finalChannel,
    message: finalMessage,
    account_id: boundAccount?.id || boundAccountId,
    target_window_id: resolvedTargetWindowId,
    job,
    relay_task: relayTask,
    ...(douyinHandoff ? { douyin_handoff: douyinHandoff } : {}),
  }
}

/* ==================== 3. 知乎专区与右豹 2h 回填 ==================== */

export function listZhihuJobs(db, { now = new Date() } = {}) {
  const jobs = listPublishJobs(db, { platform: 'zhihu', limit: 50 })
  const maintenance = checkZhihuMaintenanceWindow(now)
  const pendingBackfills = jobs.filter((j) => j.youbao_keyword && !j.youbao_backfilled_at)
  return {
    maintenance_window: maintenance,
    pending_backfill_count: pendingBackfills.length,
    jobs,
  }
}

export function recordYoubaoBackfill(db, payload = {}, { sseBus = null } = {}) {
  const jobId = String(payload.job_id || '').trim()
  const externalUrl = String(payload.external_url || payload.work_url || '').trim()
  const youbaoKeyword = String(payload.youbao_keyword || '').trim()
  const ts = nowIso()

  let row = null
  if (jobId) {
    row = db.prepare('SELECT * FROM publish_jobs WHERE id = ?').get(jobId)
  }

  if (!row) {
    // 支持直接登记一条已发布的知乎/盐言作品并回填右豹，开箱不卡壳
    const newId = `job_zhihu_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`
    const pubAt = String(payload.published_at || ts)
    const deadline = computeYoubaoDeadline(pubAt).deadline_at
    db.prepare(`
      INSERT INTO publish_jobs (
        id, idempotency_key, platform, mode, safety_lock, status,
        title, body, tags_json, media_json, preview_gate_token, preview_approved,
        preflight_json, pan_package_id, youbao_keyword, published_at,
        youbao_deadline_at, youbao_backfilled_at, external_url, error_message,
        created_at, updated_at
      ) VALUES (?, ?, 'zhihu', 'preview_gate', 'draft_only', ?, ?, ?, '[]', '[]', '', 1, '{}', ?, ?, ?, ?, ?, ?, '', ?, ?)
    `).run(
      newId,
      `youbao_${newId}`,
      externalUrl ? 'backfilled' : 'awaiting_backfill',
      String(payload.title || `知乎盐言推文 · ${youbaoKeyword || '未命名'}`),
      String(payload.body || ''),
      String(payload.pan_package_id || ''),
      youbaoKeyword || '盐言热推词',
      pubAt,
      deadline,
      externalUrl ? ts : '',
      externalUrl,
      ts,
      ts,
    )
    row = db.prepare('SELECT * FROM publish_jobs WHERE id = ?').get(newId)
  } else {
    const pubAt = row.published_at || String(payload.published_at || ts)
    const deadline = row.youbao_deadline_at || computeYoubaoDeadline(pubAt).deadline_at
    const nextBackfilledAt = externalUrl || payload.mark_backfilled ? ts : row.youbao_backfilled_at
    const nextStatus = nextBackfilledAt ? 'backfilled' : 'awaiting_backfill'
    db.prepare(`
      UPDATE publish_jobs SET
        youbao_keyword = COALESCE(NULLIF(?, ''), youbao_keyword),
        published_at = ?,
        youbao_deadline_at = ?,
        youbao_backfilled_at = ?,
        external_url = COALESCE(NULLIF(?, ''), external_url),
        status = ?,
        updated_at = ?
      WHERE id = ?
    `).run(youbaoKeyword, pubAt, deadline, nextBackfilledAt, externalUrl, nextStatus, ts, row.id)
    row = db.prepare('SELECT * FROM publish_jobs WHERE id = ?').get(row.id)
  }

  const formatted = formatPublishJobRow(row)
  if (sseBus) {
    sseBus.emit('job_progress', {
      domain: 'zhihu_youbao',
      job_id: formatted.id,
      status: formatted.status,
      youbao_backfilled_at: formatted.youbao_backfilled_at,
      message: formatted.youbao_backfilled_at
        ? `右豹作品回填已完成（关键词：${formatted.youbao_keyword}）`
        : `已启动右豹 2 小时防漏单倒计时（截止：${formatted.youbao_deadline_at}）`,
    })
  }
  return formatted
}

/* ==================== 4. 高意向评论线索聚合收割 ==================== */

const INTENT_RULES = [
  { regex: /(求链接|发我|求分享|资源在哪|网盘|夸克|百度云|合集)/i, tag: 'netdisk_demand', score: 35 },
  { regex: /(叫什么|什么工具|开源|github|软件名|怎么下载|安装)/i, tag: 'tool_inquiry', score: 30 },
  { regex: /(书名|盐言|后续|下一章|知乎|漫画叫啥|哪里看)/i, tag: 'yanyan_story_demand', score: 32 },
  { regex: /(多少钱|收费|免费|怎么买|合作|商单|定制)/i, tag: 'commercial_lead', score: 38 },
  { regex: /(蹲一个|马克|收藏了|求教程|带带我)/i, tag: 'warm_interest', score: 18 },
]

export function scoreCommentIntent(commentText = '') {
  const text = String(commentText || '')
  let score = 20
  const tags = []
  for (const rule of INTENT_RULES) {
    if (rule.regex.test(text)) {
      score += rule.score
      tags.push(rule.tag)
    }
  }
  return {
    intent_score: Math.min(99, score),
    intent_tags: tags.length > 0 ? tags : ['general_comment'],
  }
}

export function buildCompliantReplyVariants(lead, settings = {}) {
  const tags = Array.isArray(lead.intent_tags) ? lead.intent_tags : []
  const soUrl = String(settings.so_guide_url || 'https://so.heyangai.com').replace(/^https?:\/\//i, '')
  const community = String(settings.community_contact || '主页简介置顶说明').trim()
  const brand = String(settings.brand_signature || '禾杨推流工坊').trim()

  if (tags.includes('yanyan_story_demand')) {
    return [
      '这本在知乎盐言直接搜置顶那几个关键字就能找到完整版啦，前面几章反转很密，可以先码住慢慢看～',
      '原篇名和对应分镜合集我已经放在主页置顶说明里了，按关键词搜一下就能直达哦。',
      '谢谢追更！关键词就在首评置顶那条，顺手搜一下就能看到完整后续。',
    ]
  }
  if (tags.includes('tool_inquiry') || tags.includes('commercial_lead')) {
    return [
      `这个是开源工具「${brand}」，主页置顶写了开源仓与绿色版获取方式，有合作交流可以直接看 ${community}。`,
      `纯免费开源的哈，零依赖开箱即用，去主页置顶或聚合站 ${soUrl} 搜「${brand}」就能直达。`,
      `欢迎来试！整理好的工具包和使用说明都在 ${soUrl} 同步更新了，找不到的话回我一声我马上补档。`,
    ]
  }
  return [
    '已经打包好清晰目录啦～夸克直接搜主页置顶的 4 字关键词就能看到完整合集，省得一个个翻。',
    `完整整理包在聚合落地页 ${soUrl} 同步更新了，按这期标题里的关键词搜一下就行，亲测有效。`,
    `感谢关注！需要的合集和交流入口（${community}）都整理在首评置顶里啦，有需要随时喊我。`,
  ]
}

export function parseRawCommentText(rawText = '', { platform = 'douyin', contentTitle = '', contentItemId = '' } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const parsed = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    let authorName = `评论用户 #${i + 1}`
    let commentText = line

    // 兼容「用户名：评论内容」或「用户名: 评论内容」
    const colonMatch = line.match(/^([^：:]{1,24})[：:]\s*(.+)$/)
    if (colonMatch && colonMatch[1] && colonMatch[2]) {
      authorName = colonMatch[1].trim()
      commentText = colonMatch[2].trim()
    } else {
      // 兼容「@用户名 评论内容」
      const atMatch = line.match(/^@(\S{1,24})\s+(.+)$/)
      if (atMatch && atMatch[1] && atMatch[2]) {
        authorName = atMatch[1].trim()
        commentText = atMatch[2].trim()
      }
    }

    if (!commentText) continue
    parsed.push({
      platform,
      content_item_id: contentItemId,
      content_title: contentTitle,
      author_name: authorName,
      comment_text: commentText,
    })
  }
  return parsed
}

const SAMPLE_COMMENT_LEADS = [
  {
    platform: 'douyin',
    content_item_id: 'dy_sample_100k_01',
    content_title: '我把 28GB 零依赖 AI 工具合集塞进桌面，3 秒找齐不用再翻十几个网盘',
    author_name: '创作者阿杰',
    comment_text: '博主求链接！这个 28GB 合集怎么下载呀，夸克有吗？',
  },
  {
    platform: 'douyin',
    content_item_id: 'dy_sample_10k_02',
    content_title: '免费开源！一行官方 CLI 自动复盘抖音 2 秒跳出率',
    author_name: '前端老陈',
    comment_text: '这个工具叫什么名字？GitHub 开源免费吗，团队想了解一下商业定制合作',
  },
  {
    platform: 'zhihu',
    content_item_id: 'zh_yanyan_01',
    content_title: '知乎盐言条漫推文怎么防漏单？',
    author_name: '熬夜看小说选手',
    comment_text: '求问里面那篇盐言漫画书名是什么？哪里看下一章后续！',
  },
  {
    platform: 'xiaohongshu',
    content_item_id: 'xhs_card_01',
    content_title: '3:4 图文批量工厂实测',
    author_name: '效率控小周',
    comment_text: '蹲一个！请问软件名是什么，小白也能直接装吗？',
  },
]

function formatCommentRow(row) {
  return {
    id: row.id,
    platform: row.platform,
    content_item_id: row.content_item_id,
    content_title: row.content_title,
    author_name: row.author_name,
    comment_text: row.comment_text,
    intent_score: row.intent_score,
    intent_tags: safeJsonParse(row.intent_tags_json, []),
    status: row.status,
    reply_drafts: safeJsonParse(row.reply_drafts_json, []),
    selected_reply: row.selected_reply,
    replied_at: row.replied_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function listCommentLeads(db, { minScore = 0, limit = 50 } = {}) {
  const rows = db.prepare(`
    SELECT * FROM comment_leads
    WHERE intent_score >= ?
    ORDER BY intent_score DESC, created_at DESC
    LIMIT ?
  `).all(Number(minScore || 0), Math.max(1, Math.min(200, Number(limit || 50))))
  return rows.map(formatCommentRow)
}

export function syncCommentLeads(db, payload = {}, { sseBus = null, config = null } = {}) {
  const settings = getAppSettings(db, config)
  let rawComments = []
  let source = 'comments_array'
  let usedSample = false

  if (Array.isArray(payload.comments) && payload.comments.length > 0) {
    rawComments = payload.comments
    source = 'comments_array'
  } else if (typeof payload.raw_text === 'string' && payload.raw_text.trim()) {
    rawComments = parseRawCommentText(payload.raw_text, {
      platform: String(payload.platform || 'douyin').trim().toLowerCase(),
      contentTitle: String(payload.content_title || '').trim(),
      contentItemId: String(payload.content_item_id || '').trim(),
    })
    source = 'raw_text'
  } else if (payload.use_sample === true) {
    rawComments = SAMPLE_COMMENT_LEADS
    source = 'sample'
    usedSample = true
  } else {
    const err = new Error('EMPTY_COMMENTS: 请粘贴真实评论文本 (raw_text) 或传入 comments 数组；如需体验演示数据请显式传 use_sample: true')
    err.statusCode = 400
    err.code = 'EMPTY_COMMENTS'
    throw err
  }

  if (rawComments.length === 0) {
    const err = new Error('EMPTY_COMMENTS: 未解析到有效评论内容，请检查输入格式')
    err.statusCode = 400
    err.code = 'EMPTY_COMMENTS'
    throw err
  }

  const ts = nowIso()
  const inserted = []

  const stmt = db.prepare(`
    INSERT INTO comment_leads (
      id, platform, content_item_id, content_title, author_name, comment_text,
      intent_score, intent_tags_json, status, reply_drafts_json, selected_reply,
      replied_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      intent_score = excluded.intent_score,
      intent_tags_json = excluded.intent_tags_json,
      updated_at = excluded.updated_at
  `)

  for (const item of rawComments) {
    const platform = String(item.platform || payload.platform || 'douyin').toLowerCase()
    const commentText = String(item.comment_text || '').trim()
    if (!commentText) continue
    const authorName = String(item.author_name || '热心网友').trim()
    const id = String(
      item.id ||
      `lead_${crypto.createHash('sha1').update(`${platform}:${authorName}:${commentText}`).digest('hex').slice(0, 12)}`,
    )
    const scored = scoreCommentIntent(commentText)
    const drafts = buildCompliantReplyVariants({ intent_tags: scored.intent_tags }, settings)

    stmt.run(
      id,
      platform,
      String(item.content_item_id || payload.content_item_id || ''),
      String(item.content_title || payload.content_title || ''),
      authorName,
      commentText,
      scored.intent_score,
      JSON.stringify(scored.intent_tags),
      'new',
      JSON.stringify(drafts),
      ts,
      ts,
    )
    inserted.push(formatCommentRow(db.prepare('SELECT * FROM comment_leads WHERE id = ?').get(id)))
  }

  if (sseBus && inserted.length > 0) {
    sseBus.emit('metric_update', {
      domain: 'comments',
      synced_count: inserted.length,
      used_sample: usedSample,
      source,
      high_intent_count: inserted.filter((c) => c.intent_score >= 50).length,
    })
  }

  return {
    synced_count: inserted.length,
    used_sample: usedSample,
    source,
    high_intent_count: inserted.filter((c) => c.intent_score >= 50).length,
    leads: inserted,
  }
}

export async function generateCommentReplyDraft(
  db,
  leadId,
  payload = {},
  { config = null, vault = null, fetchFn = globalThis.fetch } = {},
) {
  const row = db.prepare('SELECT * FROM comment_leads WHERE id = ?').get(String(leadId || '').trim())
  if (!row) {
    const err = new Error('COMMENT_LEAD_NOT_FOUND: 未找到对应评论线索')
    err.statusCode = 404
    throw err
  }
  const formatted = formatCommentRow(row)
  const settings = getAppSettings(db, config)
  const fallbackDrafts = buildCompliantReplyVariants(formatted, settings)

  let drafts = fallbackDrafts
  let aiGenerated = false
  let engine = 'local_rule_engine'
  let providerId = ''
  let providerName = '本地合规模板'
  let model = 'local-reply-templates-v1'
  let fallbackReason = ''

  const useAi = payload.use_ai !== false && !payload.skip_ai && !payload.skip_magpie
  if (useAi && typeof fetchFn === 'function') {
    const soHost = String(settings.so_guide_url || 'https://so.heyangai.com').replace(/^https?:\/\//i, '')
    const prompt = [
      `请针对这条真实的「${formatted.platform}」评论，量身定制 3 条口语化、自然不重复、防平台限流折叠的回复草稿：`,
      `评论者：${formatted.author_name}`,
      `评论原话：「${formatted.comment_text}」`,
      formatted.content_title ? `所属作品：《${formatted.content_title}》` : '',
      `用户意向标签：${formatted.intent_tags.join('、')}`,
      `可用自然引导方式：聚合落地页 ${soHost} / 社群 ${settings.community_contact} / 品牌 ${settings.brand_signature}`,
      '严格合规要求：',
      '1. 严禁出现「加微信、加V、私信领链接、直接网址裸链」等易限流词汇；',
      '2. 3 条回复分别采用不同切入语气（1: 热情直给指路版；2: 细节回应+温和互动版；3: 简洁防折叠自然口语版）；',
      '3. 每条 20~65 字，必须回应对方评论里的具体细节，绝不套话！',
      '严格只返回如下 JSON：{"drafts":["回复1","回复2","回复3"]}',
    ].filter(Boolean).join('\n')

    const aiRes = await callAiJson({
      db,
      config,
      vault,
      fetchFn,
      providerId: String(payload.provider_id || '').trim(),
      modelId: String(payload.model_id || payload.model_override || '').trim(),
      executionContext: payload.execution_context === 'auto_batch' ? 'auto_batch' : 'interactive',
      systemPrompt: '你是资深自媒体评论区高转化运营顾问，擅长写出像真人一样自然、高回复率且 100% 避开平台限流的评论回复。',
      userPrompt: prompt,
      temperature: 0.7,
      maxTokens: 520,
      timeoutMs: Number(payload.timeout_ms || 20000),
    })

    if (aiRes.ok && aiRes.json) {
      const rawList = Array.isArray(aiRes.json.drafts)
        ? aiRes.json.drafts
        : (Array.isArray(aiRes.json) ? aiRes.json : [])
      const cleaned = rawList.map((s) => String(s || '').trim()).filter((s) => s.length >= 6).slice(0, 3)
      if (cleaned.length >= 2) {
        while (cleaned.length < 3) {
          cleaned.push(fallbackDrafts[cleaned.length])
        }
        drafts = cleaned
        aiGenerated = true
        engine = aiRes.engine
        providerId = aiRes.provider_id || ''
        providerName = aiRes.provider_name || aiRes.engine
        model = aiRes.model
      } else {
        providerId = aiRes.provider_id || ''
        fallbackReason = 'AI 返回回复条数不足，已切本地合规回复模板'
      }
    } else {
      providerId = aiRes.provider_id || ''
      fallbackReason = aiRes.reason || '当前 AI 模型暂不可用，已切本地合规回复模板'
    }
  } else if (!useAi) {
    fallbackReason = '请求指定本地合规模板模式'
  }

  const selected = String(payload.selected_reply || drafts[0] || '').trim()
  const ts = nowIso()

  db.prepare(`
    UPDATE comment_leads SET
      reply_drafts_json = ?,
      selected_reply = ?,
      status = 'draft_ready',
      updated_at = ?
    WHERE id = ?
  `).run(JSON.stringify(drafts), selected, ts, row.id)

  return {
    lead: formatCommentRow(db.prepare('SELECT * FROM comment_leads WHERE id = ?').get(row.id)),
    drafts,
    selected_reply: selected,
    ai_generated: aiGenerated,
    engine,
    provider_id: providerId,
    provider_name: providerName,
    model,
    fallback_reason: fallbackReason,
    safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
    note: aiGenerated
      ? `已由 ${providerName} (${model}) 定制生成 3 版防折叠合规回复草稿，需人工审核确认后再执行回复。`
      : '已生成多变体合规防折叠回复草稿，需人工审核确认后再执行回复。',
  }
}

/* ==================== 5. 演示数据状态检测与一键清空 ==================== */

const DEMO_COMMENT_ITEM_IDS = Object.freeze(SAMPLE_COMMENT_LEADS.map((c) => c.content_item_id))

export function detectDemoDataStatus(db) {
  const demoMetricsCount = Number(
    db.prepare(`
      SELECT COUNT(*) AS c FROM content_metrics
      WHERE item_id LIKE 'dy_sample_%' OR source_type = 'sample_dataset'
    `).get()?.c || 0,
  )

  const placeholders = DEMO_COMMENT_ITEM_IDS.map(() => '?').join(', ')
  const demoCommentsCount = Number(
    db.prepare(`
      SELECT COUNT(*) AS c FROM comment_leads
      WHERE content_item_id IN (${placeholders}) OR content_item_id LIKE 'dy_sample_%'
    `).get(...DEMO_COMMENT_ITEM_IDS)?.c || 0,
  )

  return {
    has_demo_data: demoMetricsCount > 0 || demoCommentsCount > 0,
    demo_metrics_count: demoMetricsCount,
    demo_comments_count: demoCommentsCount,
  }
}

export function clearDemoData(db, { sseBus = null } = {}) {
  // 1. 仅清理样例抖音指标及其关联 AI 诊断（绝不误删真实导入作品）
  const sampleMetricRows = db.prepare(`
    SELECT id FROM content_metrics
    WHERE item_id LIKE 'dy_sample_%' OR source_type = 'sample_dataset'
  `).all()
  const sampleMetricIds = sampleMetricRows.map((r) => r.id)

  let clearedDiagnostics = 0
  if (sampleMetricIds.length > 0) {
    const idPlaceholders = sampleMetricIds.map(() => '?').join(', ')
    clearedDiagnostics = db.prepare(`
      DELETE FROM ai_diagnostics WHERE metric_id IN (${idPlaceholders})
    `).run(...sampleMetricIds).changes
  }

  const clearedMetrics = db.prepare(`
    DELETE FROM content_metrics
    WHERE item_id LIKE 'dy_sample_%' OR source_type = 'sample_dataset'
  `).run().changes

  // 2. 清理样例评论线索
  const commentPlaceholders = DEMO_COMMENT_ITEM_IDS.map(() => '?').join(', ')
  const clearedComments = db.prepare(`
    DELETE FROM comment_leads
    WHERE content_item_id IN (${commentPlaceholders}) OR content_item_id LIKE 'dy_sample_%'
  `).run(...DEMO_COMMENT_ITEM_IDS).changes

  // 3. 清理旧演示草稿（仅限显式演示/样例特征草稿，不动用户正式内容）
  const clearedPublishJobs = db.prepare(`
    DELETE FROM publish_jobs
    WHERE idempotency_key LIKE 'demo_%'
      OR idempotency_key LIKE 'sample_%'
      OR title LIKE '%演示样例%'
      OR title LIKE '%样例草稿%'
      OR title = '知乎盐言图文推文'
      OR title LIKE '知乎盐言推文 · 高效工具合集%'
      OR title LIKE '零成本可直接照抄的 4 步流程%'
  `).run().changes

  // 4. 清理僵尸 queued 星桥扩展任务
  const clearedRelayTasks = db.prepare(`
    DELETE FROM relay_tasks WHERE status = 'queued'
  `).run().changes

  const cleared = {
    metrics: clearedMetrics,
    diagnostics: clearedDiagnostics,
    comments: clearedComments,
    publish_jobs: clearedPublishJobs,
    relay_tasks: clearedRelayTasks,
  }

  if (sseBus) {
    sseBus.emit('metric_update', {
      domain: 'demo_cleared',
      cleared,
      has_demo_data: false,
    })
  }

  const totalCleared =
    clearedMetrics + clearedDiagnostics + clearedComments + clearedPublishJobs + clearedRelayTasks

  return {
    ok: true,
    has_demo_data: false,
    cleared,
    total_cleared: totalCleared,
    preserved: ['ai_providers', 'vault_secrets', 'social_accounts', 'app_settings'],
    message: totalCleared > 0
      ? `已清空 ${totalCleared} 条演示样例与过期队列数据（已安全保留你的 AI 供应商、加密保险箱与真实绑定账号）。`
      : '当前已无演示样例或僵尸队列数据，你的配置与真实账号均保持完好。',
  }
}
