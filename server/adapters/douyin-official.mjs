/**
 * 抖音官方 CLI 适配器 (L1 · douyin-open-cli)
 * 内置 24h 会话到期前 2h 续签提醒 + preview_gate 强制确认阀门 + 三源指标归一化。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { SECURITY_INVARIANTS } from '../config.mjs'
import { BaseProviderAdapter } from './base.mjs'

export class DouyinOfficialAdapter extends BaseProviderAdapter {
  constructor(opts = {}) {
    super({
      id: 'douyin',
      name: '抖音 (官方 CLI)',
      nameEn: 'Douyin Official CLI',
      tier: 'L1_OFFICIAL_CLI',
      binaryName: 'douyin-open-cli',
      versionArgs: ['--version'],
      installCmd: '参考抖音开放平台官方二进制包安装 douyin-open-cli 并加入 PATH（见 scripts/bootstrap-deps.mjs）',
      officialUrl: 'https://open.douyin.com/',
      capabilities: [
        'qr_auth_24h',
        'draft_preflight',
        'metrics_basic_sync',
        'csv_retention_ingest',
        'comment_leads',
        'hot_trends',
      ],
      riskProfile: 'official_preview_gate',
      maxTitleLength: 55,
      maxBodyLength: 1000,
      execFileFn: opts.execFileFn,
    })
  }

  getAuthStatus(accountRow = null, now = new Date()) {
    const nowMs = now instanceof Date ? now.getTime() : Date.parse(now)
    if (!accountRow) {
      return {
        platform: 'douyin',
        connected: false,
        status: 'unbound',
        session_ttl_hours: SECURITY_INVARIANTS.DOUYIN_SESSION_TTL_HOURS,
        warn_threshold_hours: SECURITY_INVARIANTS.DOUYIN_SESSION_WARN_HOURS,
        hours_remaining: null,
        expires_at: '',
        renew_warning: false,
        expired: false,
        renew_command: 'douyin-open-cli auth login --qr',
        renew_hint: '尚未绑定抖音官方 CLI 会话，扫码登录后默认有效 24 小时（到期前 2 小时自动预警）。',
      }
    }

    const expiresAt = accountRow.auth_expires_at || ''
    let hoursRemaining = null
    if (expiresAt) {
      hoursRemaining = Number(((Date.parse(expiresAt) - nowMs) / 3600000).toFixed(2))
    }
    const expired = hoursRemaining !== null && hoursRemaining <= 0
    const renewWarning = hoursRemaining !== null && hoursRemaining <= SECURITY_INVARIANTS.DOUYIN_SESSION_WARN_HOURS

    return {
      platform: 'douyin',
      account_id: accountRow.id,
      handle: accountRow.handle,
      display_name: accountRow.display_name || accountRow.handle,
      connected: accountRow.status === 'active' && !expired,
      status: expired ? 'session_expired' : (renewWarning ? 'expiring_soon' : accountRow.status),
      session_ttl_hours: SECURITY_INVARIANTS.DOUYIN_SESSION_TTL_HOURS,
      warn_threshold_hours: SECURITY_INVARIANTS.DOUYIN_SESSION_WARN_HOURS,
      expires_at: expiresAt,
      hours_remaining: hoursRemaining,
      renew_warning: renewWarning,
      expired,
      daily_quota: accountRow.daily_quota,
      daily_used: accountRow.daily_used,
      renew_command: 'douyin-open-cli auth login --qr',
      renew_hint: expired
        ? '抖音 24h 会话已过期，请执行 `douyin-open-cli auth login --qr` 重新扫码续签'
        : (renewWarning
          ? `抖音 24h 会话仅剩 ${hoursRemaining}h，已触发到期前 2h 续签提醒！`
          : `抖音会话健康，剩余约 ${hoursRemaining ?? 24}h`),
    }
  }

  preflightPublish(draft = {}) {
    const base = super.preflightPublish(draft)
    const tags = Array.isArray(draft.tags) ? draft.tags : []
    if (tags.length > 5) {
      base.warnings.push({
        code: 'DOUYIN_TOO_MANY_HASHTAGS',
        message: `抖音话题建议 3~5 个精准标签，当前 ${tags.length} 个可能分散推荐人群`,
      })
    }
    base.douyin_preview_gate = {
      enforced: true,
      session_ttl_hours: SECURITY_INVARIANTS.DOUYIN_SESSION_TTL_HOURS,
      note: '抖音官方 CLI 对写入操作强制要求执行前预览确认，公开版恒定锁定纯草稿态。',
    }
    return base
  }
}
