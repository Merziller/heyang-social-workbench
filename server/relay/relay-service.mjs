/**
 * 禾杨推流工坊 · 共用 Heyang Relay MV3 浏览器扩展桥接服务
 *
 * 【不可绕过的公开版安全铁律】
 * 1. 服务端恒定返回 server_mode = "social_draft_only", safety_lock = "draft_only"
 * 2. 所有入队任务强制锁死 safety_lock = "draft_only", action_type = "fill_draft"
 * 3. 任何请求试图携带 auto_publish / experimental_semi_auto / publish_immediately 等越权参数，
 *    直接返回 HTTP 403 DRAFT_ONLY_ENFORCED 彻底拦截！
 *
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import { SECURITY_INVARIANTS } from '../config.mjs'
import { nowIso, safeJsonParse } from '../db.mjs'

export const RELAY_SUPPORTED_PLATFORMS = Object.freeze([
  'xiaohongshu',
  'zhihu',
  'bilibili',
  'wechat_mp',
  'x_twitter',
])

const RELAY_SUPPORTED_SET = new Set(RELAY_SUPPORTED_PLATFORMS)

const PLATFORM_DEFAULT_URLS = Object.freeze({
  xiaohongshu: 'https://creator.xiaohongshu.com/publish/publish',
  rednote: 'https://www.rednote.com/',
  zhihu: 'https://zhuanlan.zhihu.com/write',
  wechat_mp: 'https://mp.weixin.qq.com/',
  x_twitter: 'https://x.com/compose/post',
  x: 'https://x.com/compose/post',
  bilibili: 'https://member.bilibili.com/platform/upload/video/frame',
})

export function normalizeRelayPlatform(rawPlatform = '') {
  const raw = String(rawPlatform || '').trim().toLowerCase()
  if (['xiaohongshu', 'xhs', 'rednote', 'redbook', '小红书'].includes(raw)) return 'xiaohongshu'
  if (['zhihu', 'zhihu_article', 'zhihu_creator', '知乎'].includes(raw)) return 'zhihu'
  if (['wechat_mp', 'wechat', 'wxmp', 'mp', 'weixin', '公众号', '微信公众号'].includes(raw)) return 'wechat_mp'
  if (['x', 'twitter', 'x_twitter', 'tweet'].includes(raw)) return 'x_twitter'
  if (['bilibili', 'bili', 'b站', 'bstation'].includes(raw)) return 'bilibili'
  if (['douyin', 'dy', '抖音'].includes(raw)) return 'douyin'
  return raw
}

export function isRelaySupportedPlatform(rawPlatform = '') {
  return RELAY_SUPPORTED_SET.has(normalizeRelayPlatform(rawPlatform))
}

const FORBIDDEN_RELAY_VALUES = new Set([
  'auto_publish',
  'experimental_semi_auto',
  'semi_auto',
  'publish',
  'publish_now',
  'publish_immediately',
  'click_publish',
  'matrix_pool',
])

export function assertRelayDraftOnly(input = {}) {
  const candidates = [
    input.safety_lock,
    input.mode,
    input.mode_override,
    input.action,
    input.action_type,
    input.publish_mode,
    input.payload?.safety_lock,
    input.payload?.action_type,
    input.payload?.mode,
  ]
    .filter(Boolean)
    .map((v) => String(v).trim().toLowerCase())

  const violated =
    candidates.some((v) => FORBIDDEN_RELAY_VALUES.has(v) || (v !== 'draft_only' && v !== 'fill_draft' && v !== 'social_draft_only' && v.includes('publish'))) ||
    input.auto_publish === true ||
    input.experimental_semi_auto === true ||
    input.publish_immediately === true ||
    input.payload?.auto_publish === true ||
    input.payload?.experimental_semi_auto === true

  if (violated) {
    const err = new Error('DRAFT_ONLY_ENFORCED: 公开版《禾杨推流工坊》强锁纯草稿箱预填 (draft_only)，拒绝任何自动发布或半自动发布指令')
    err.statusCode = 403
    err.code = 'DRAFT_ONLY_ENFORCED'
    throw err
  }
}

export class RelayService {
  constructor(db, { sseBus = null } = {}) {
    this.db = db
    this.sseBus = sseBus
  }

  registerClient(body = {}) {
    const clientId = String(body.client_id || '').trim()
    const windowId = String(body.window_id || 'default').trim()
    if (!clientId) {
      const err = new Error('INVALID_CLIENT_ID: client_id 不能为空')
      err.statusCode = 400
      throw err
    }

    const accountId = String(body.account_id || '').trim()
    const platformHints = Array.isArray(body.platform_hints) ? body.platform_hints : []
    const extVersion = String(body.ext_version || '1.0.0').trim()
    const modeHint = String(body.mode_hint || 'draft_only').trim()
    const ts = nowIso()

    this.db.prepare(`
      INSERT INTO relay_clients (
        client_id, window_id, account_id, platform_hints_json, ext_version,
        mode_hint, server_mode, safety_lock, status, last_seen_at, registered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'online', ?, ?)
      ON CONFLICT(client_id, window_id) DO UPDATE SET
        account_id = excluded.account_id,
        platform_hints_json = excluded.platform_hints_json,
        ext_version = excluded.ext_version,
        mode_hint = excluded.mode_hint,
        server_mode = 'social_draft_only',
        safety_lock = 'draft_only',
        status = 'online',
        last_seen_at = excluded.last_seen_at
    `).run(
      clientId,
      windowId,
      accountId,
      JSON.stringify(platformHints),
      extVersion,
      modeHint,
      SECURITY_INVARIANTS.SERVER_MODE,
      SECURITY_INVARIANTS.SAFETY_LOCK,
      ts,
      ts,
    )

    const client = {
      client_id: clientId,
      window_id: windowId,
      account_id: accountId,
      platform_hints: platformHints,
      ext_version: extVersion,
      mode_hint: modeHint,
      server_mode: SECURITY_INVARIANTS.SERVER_MODE,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      status: 'online',
      last_seen_at: ts,
    }

    if (this.sseBus) {
      this.sseBus.emit('relay_client_change', {
        action: 'registered',
        client,
        online_count: this.listClients().online_count,
      })
    }

    return {
      ok: true,
      server_mode: SECURITY_INVARIANTS.SERVER_MODE,
      execution_mode: SECURITY_INVARIANTS.SAFETY_LOCK,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      server_semi_auto_authorized: false,
      poll_interval_ms: 3000,
      heartbeat_interval_ms: 3000,
      client,
      notice: '已连接《禾杨推流工坊》公开版，已硬锁纯草稿箱安全态（严禁触发发布按钮）。',
    }
  }

  enqueueTask(body = {}) {
    // 铁血安全阀门：严拒任何 auto_publish / experimental_semi_auto
    assertRelayDraftOnly(body)

    const rawPlatform = String(body.platform || 'xiaohongshu').trim().toLowerCase()
    const platform = normalizeRelayPlatform(rawPlatform)
    if (!RELAY_SUPPORTED_SET.has(platform)) {
      const err = new Error(
        platform === 'douyin'
          ? 'RELAY_PLATFORM_UNSUPPORTED: 《Heyang Relay MV3》专注支持小红书/知乎/B站/公众号/X 五大平台；抖音请使用官方 CLI (douyin-open-cli) 或一键复制口播包保护主号安全'
          : `RELAY_PLATFORM_UNSUPPORTED: 《Heyang Relay MV3》仅支持 ${RELAY_SUPPORTED_PLATFORMS.join(' / ')}，不支持平台 ${rawPlatform}`,
      )
      err.statusCode = 400
      err.code = 'RELAY_PLATFORM_UNSUPPORTED'
      throw err
    }

    const targetClientId = String(body.target_client_id || body.client_id || '').trim()
    const targetWindowId = String(body.target_window_id || body.window_id || '').trim()
    const targetUrl = String(
      body.target_url ||
      (rawPlatform === 'rednote' ? PLATFORM_DEFAULT_URLS.rednote : PLATFORM_DEFAULT_URLS[platform]) ||
      '',
    ).trim()

    const rawPayload = body.payload && typeof body.payload === 'object' ? body.payload : {}
    const imagesBase64 = Array.isArray(rawPayload.images_base64)
      ? rawPayload.images_base64
      : (Array.isArray(body.images_base64)
        ? body.images_base64
        : (Array.isArray(rawPayload.images)
          ? rawPayload.images
          : (Array.isArray(body.images) ? body.images : [])))
    const mediaUrls = Array.isArray(rawPayload.media_urls)
      ? rawPayload.media_urls
      : (Array.isArray(body.media_urls)
        ? body.media_urls
        : (Array.isArray(rawPayload.media)
          ? rawPayload.media
          : (Array.isArray(body.media) ? body.media : [])))

    const normalizedContent = String(rawPayload.content ?? rawPayload.body ?? body.content ?? body.body ?? '')

    const payload = {
      ...rawPayload,
      title: String(rawPayload.title ?? body.title ?? ''),
      body: normalizedContent,
      content: normalizedContent,
      tags: Array.isArray(rawPayload.tags) ? rawPayload.tags : (Array.isArray(body.tags) ? body.tags : []),
      images: imagesBase64,
      images_base64: imagesBase64,
      media_urls: mediaUrls,
      extra: rawPayload.extra && typeof rawPayload.extra === 'object'
        ? rawPayload.extra
        : (body.extra && typeof body.extra === 'object' ? body.extra : {}),
    }

    const taskId = `rtask_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
    const ts = nowIso()

    this.db.prepare(`
      INSERT INTO relay_tasks (
        task_id, target_client_id, target_window_id, platform, target_url,
        action_type, safety_lock, payload_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'fill_draft', 'draft_only', ?, 'queued', ?, ?)
    `).run(
      taskId,
      targetClientId,
      targetWindowId,
      platform,
      targetUrl,
      JSON.stringify({
        ...payload,
        safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
        action_type: 'fill_draft',
      }),
      ts,
      ts,
    )

    const task = this._formatTask(this.db.prepare('SELECT * FROM relay_tasks WHERE task_id = ?').get(taskId))

    if (this.sseBus) {
      this.sseBus.emit('job_progress', {
        domain: 'relay',
        task_id: taskId,
        platform,
        safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
        status: 'queued',
        message: `已推入 Heyang Relay MV3 草稿箱队列（平台：${platform}，安全锁：draft_only）`,
      })
    }

    return task
  }

  pollTasks({ client_id = '', window_id = '' } = {}) {
    const clientId = String(client_id || '').trim()
    const windowId = String(window_id || 'default').trim()
    const ts = nowIso()

    if (clientId) {
      this.db.prepare(`
        UPDATE relay_clients SET status = 'online', last_seen_at = ?
        WHERE client_id = ? AND window_id = ?
      `).run(ts, clientId, windowId)
    }

    // 优先匹配指定 window_id / client_id，其次领取无定向的公开草稿任务，且强制 safety_lock = 'draft_only'
    const row = this.db.prepare(`
      SELECT * FROM relay_tasks
      WHERE status = 'queued'
        AND safety_lock = 'draft_only'
        AND (
          (target_window_id != '' AND target_window_id = ?)
          OR (target_client_id != '' AND target_client_id = ? AND (target_window_id = '' OR target_window_id = ?))
          OR (target_client_id = '' AND target_window_id = '')
        )
      ORDER BY created_at ASC
      LIMIT 1
    `).get(windowId, clientId, windowId)

    if (!row) {
      return {
        ok: true,
        server_mode: SECURITY_INVARIANTS.SERVER_MODE,
        safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
        task: null,
        tasks: [],
      }
    }

    this.db.prepare(`
      UPDATE relay_tasks SET
        status = 'dispatched',
        claimed_by_client_id = ?,
        claimed_by_window_id = ?,
        updated_at = ?
      WHERE task_id = ?
    `).run(clientId, windowId, ts, row.task_id)

    const task = this._formatTask(this.db.prepare('SELECT * FROM relay_tasks WHERE task_id = ?').get(row.task_id))

    return {
      ok: true,
      server_mode: SECURITY_INVARIANTS.SERVER_MODE,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      task,
      tasks: [task],
    }
  }

  ackTask(body = {}) {
    const taskId = String(body.task_id || '').trim()
    const clientId = String(body.client_id || '').trim()
    const windowId = String(body.window_id || 'default').trim()
    const status = String(body.status || 'completed').trim()
    const message = String(body.message || '').trim()
    const diagnostics = body.diagnostics && typeof body.diagnostics === 'object' ? body.diagnostics : {}

    if (!taskId) {
      const err = new Error('INVALID_TASK_ID: task_id 不能为空')
      err.statusCode = 400
      throw err
    }

    const row = this.db.prepare('SELECT * FROM relay_tasks WHERE task_id = ?').get(taskId)
    if (!row) {
      const err = new Error('RELAY_TASK_NOT_FOUND: 未找到对应任务')
      err.statusCode = 404
      throw err
    }

    const ts = nowIso()
    this.db.prepare(`
      UPDATE relay_tasks SET
        status = ?,
        claimed_by_client_id = COALESCE(NULLIF(?, ''), claimed_by_client_id),
        claimed_by_window_id = COALESCE(NULLIF(?, ''), claimed_by_window_id),
        ack_message = ?,
        diagnostics_json = ?,
        updated_at = ?
      WHERE task_id = ?
    `).run(status, clientId, windowId, message, JSON.stringify(diagnostics), ts, taskId)

    const updated = this._formatTask(this.db.prepare('SELECT * FROM relay_tasks WHERE task_id = ?').get(taskId))

    if (this.sseBus) {
      this.sseBus.emit('job_progress', {
        domain: 'relay',
        task_id: taskId,
        status,
        message: message || `扩展回执状态：${status}`,
        client_id: clientId,
        window_id: windowId,
      })
    }

    return {
      ok: true,
      server_mode: SECURITY_INVARIANTS.SERVER_MODE,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      task: updated,
    }
  }

  listClients() {
    const nowMs = Date.now()
    const clientRows = this.db.prepare('SELECT * FROM relay_clients ORDER BY last_seen_at DESC').all()
    const clients = clientRows.map((c) => {
      const ageMs = nowMs - Date.parse(c.last_seen_at || 0)
      const online = Number.isFinite(ageMs) && ageMs <= 60000
      return {
        client_id: c.client_id,
        window_id: c.window_id,
        account_id: c.account_id,
        platform_hints: safeJsonParse(c.platform_hints_json, []),
        ext_version: c.ext_version,
        mode_hint: c.mode_hint,
        server_mode: SECURITY_INVARIANTS.SERVER_MODE,
        safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
        status: online ? 'online' : 'offline',
        last_seen_at: c.last_seen_at,
        registered_at: c.registered_at,
      }
    })

    const recentTasks = this.db.prepare(`
      SELECT * FROM relay_tasks ORDER BY created_at DESC LIMIT 20
    `).all().map((t) => this._formatTask(t))

    return {
      server_mode: SECURITY_INVARIANTS.SERVER_MODE,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      extension_dir_path: 'extension/',
      online_count: clients.filter((c) => c.status === 'online').length,
      total_clients: clients.length,
      clients,
      recent_tasks: recentTasks,
    }
  }

  _formatTask(row) {
    if (!row) return null
    const rawPayload = safeJsonParse(row.payload_json, {})
    const textContent = String(rawPayload.content ?? rawPayload.body ?? '')
    const payload = {
      ...rawPayload,
      body: textContent,
      content: textContent,
    }
    return {
      task_id: row.task_id,
      target_client_id: row.target_client_id,
      target_window_id: row.target_window_id,
      window_id: row.target_window_id,
      client_id: row.target_client_id,
      platform: row.platform,
      target_url: row.target_url,
      action_type: 'fill_draft',
      execution_mode: SECURITY_INVARIANTS.SAFETY_LOCK,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      server_mode: SECURITY_INVARIANTS.SERVER_MODE,
      title: String(payload.title || ''),
      body: textContent,
      content: textContent,
      tags: Array.isArray(payload.tags) ? payload.tags : [],
      images_base64: Array.isArray(payload.images_base64) ? payload.images_base64 : (Array.isArray(payload.images) ? payload.images : []),
      media_urls: Array.isArray(payload.media_urls) ? payload.media_urls : (Array.isArray(payload.media) ? payload.media : []),
      payload,
      status: row.status,
      claimed_by_client_id: row.claimed_by_client_id,
      claimed_by_window_id: row.claimed_by_window_id,
      ack_message: row.ack_message,
      diagnostics: safeJsonParse(row.diagnostics_json, {}),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }
  }
}
