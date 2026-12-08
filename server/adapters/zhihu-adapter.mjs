/**
 * 知乎适配器 (L2 · zhihu-cli / zhihu-mcp + 盐言/条漫 + 右豹 2h 回填闭环)
 * 内置 00:00~07:00 官方维护窗自动避让检测，防漏单精准 2 小时右豹回填倒计时。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { SECURITY_INVARIANTS } from '../config.mjs'
import { BaseProviderAdapter } from './base.mjs'

export function checkZhihuMaintenanceWindow(nowInput = new Date()) {
  const date = nowInput instanceof Date ? nowInput : new Date(nowInput)
  // 使用上海时区 (UTC+8) 精确判定知乎官方 00:00~07:00 维护窗
  const utcMs = date.getTime()
  const shanghaiDate = new Date(utcMs + 8 * 3600 * 1000)
  const hour = shanghaiDate.getUTCHours()
  const minute = shanghaiDate.getUTCMinutes()
  const inWindow =
    hour >= SECURITY_INVARIANTS.ZHIHU_MAINTENANCE_START_HOUR &&
    hour < SECURITY_INVARIANTS.ZHIHU_MAINTENANCE_END_HOUR

  const nextSafe = new Date(shanghaiDate.getTime())
  if (inWindow) {
    nextSafe.setUTCHours(SECURITY_INVARIANTS.ZHIHU_MAINTENANCE_END_HOUR, 5, 0, 0)
  }
  const nextSafeIso = inWindow
    ? new Date(nextSafe.getTime() - 8 * 3600 * 1000).toISOString()
    : date.toISOString()

  return {
    in_maintenance_window: inWindow,
    in_maintenance: inWindow,
    window_label: '00:00-07:00 (Asia/Shanghai)',
    shanghai_time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    next_safe_at: nextSafeIso,
    recommendation: inWindow
      ? '当前处于知乎 00:00~07:00 官方维护与低曝光窗口，建议先落本地/MV3草稿箱，07:05 后再由主理人发布'
      : '当前处于知乎正常分发窗口，可执行预检与草稿入箱',
  }
}

export function computeYoubaoDeadline(publishedAtIso, nowInput = new Date()) {
  if (!publishedAtIso) {
    return {
      deadline_at: '',
      minutes_remaining: null,
      overdue: false,
      urgent: false,
      status: 'not_published',
    }
  }
  const pubMs = Date.parse(publishedAtIso)
  const nowMs = nowInput instanceof Date ? nowInput.getTime() : Date.parse(nowInput)
  const deadlineMs = pubMs + SECURITY_INVARIANTS.YOUBAO_BACKFILL_WINDOW_HOURS * 3600 * 1000
  const minutesRemaining = Math.round((deadlineMs - nowMs) / 60000)
  return {
    deadline_at: new Date(deadlineMs).toISOString(),
    minutes_remaining: minutesRemaining,
    overdue: minutesRemaining < 0,
    urgent: minutesRemaining >= 0 && minutesRemaining <= 30,
    status: minutesRemaining < 0 ? 'overdue' : (minutesRemaining <= 30 ? 'urgent' : 'counting'),
  }
}

export class ZhihuAdapter extends BaseProviderAdapter {
  constructor(opts = {}) {
    super({
      id: 'zhihu',
      name: '知乎 (盐言/条漫推文)',
      nameEn: 'Zhihu Creator Adapter',
      tier: 'L2_OSS_CLI_MCP',
      binaryName: 'zhihu-cli',
      versionArgs: ['--version'],
      installCmd: 'pip install zhihu-cli  # 或配合 Heyang Relay MV3 草稿预填',
      officialUrl: 'https://www.zhihu.com/creator',
      capabilities: [
        'maintenance_window_guard',
        'yanyan_comic_preflight',
        'draft_box_fill',
        'youbao_2h_backfill',
        'blue_ocean_questions',
      ],
      riskProfile: 'maintenance_window_and_draft_only',
      maxTitleLength: 50,
      maxBodyLength: 15000,
      execFileFn: opts.execFileFn,
    })
  }

  preflightPublish(draft = {}, { now = new Date() } = {}) {
    const base = super.preflightPublish(draft)
    const maintenance = checkZhihuMaintenanceWindow(now)
    const body = String(draft.body || '')
    const contentType = String(draft.content_type || 'yanyan_article')

    if (maintenance.in_maintenance_window) {
      base.warnings.push({
        code: 'ZHIHU_MAINTENANCE_WINDOW',
        message: maintenance.recommendation,
      })
    }

    if (body.length < 80) {
      base.warnings.push({
        code: 'ZHIHU_SHORT_HOOK',
        message: '知乎盐言/图文推文正文偏短（<80字），建议前 120 字埋入强冲突钩子提升点击展开率',
      })
    }

    if (draft.youbao_keyword && !body.includes(String(draft.youbao_keyword))) {
      base.warnings.push({
        code: 'YOUBAO_KEYWORD_NOT_IN_BODY',
        message: `正文未包含右豹关键词「${draft.youbao_keyword}」，请核对避免丢单`,
      })
    }

    return {
      ...base,
      content_type: contentType,
      maintenance_window: maintenance,
      youbao_policy: {
        backfill_window_hours: SECURITY_INVARIANTS.YOUBAO_BACKFILL_WINDOW_HOURS,
        keyword: String(draft.youbao_keyword || ''),
        note: '公开发布后必须在 2 小时内完成右豹作品链接回填，否则可能漏计拉新佣金',
      },
    }
  }
}
