/**
 * 禾杨推流工坊 · 开放式多模型 AI 抖音留存诊断官
 * 支持任意配置的主模型（DeepSeek / OpenAI / 通义 / 智谱 / New API / Ollama / 本机 Magpie），
 * 后台无人值守批跑 (execution_context='auto_batch') 自动遵循 auto_batch_free_only 省钱护栏，
 * 不可用/超时时 100% 无感降级为高质量本地规则诊断引擎！
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import { callAiJson, getAppSettings } from '../ai/model-router.mjs'
import { SECURITY_INVARIANTS } from '../config.mjs'
import { nowIso } from '../db.mjs'
import { formatMetricRow } from './douyin-retention.mjs'

const ALLOW_PAID_FALLBACK = SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK // permanently false

function detectMidDropSegment(curve = []) {
  if (!Array.isArray(curve) || curve.length < 3) {
    return { from_sec: 12, to_sec: 22, drop_pct: 14.5, reason: '中段解释过长，缺少二次反转或视觉切镜' }
  }
  let worst = { from_sec: 5, to_sec: 15, drop_pct: 0 }
  for (let i = 1; i < curve.length; i += 1) {
    const prev = curve[i - 1]
    const cur = curve[i]
    if (prev.sec < 5) continue
    const delta = Number((prev.pct - cur.pct).toFixed(2))
    if (delta > worst.drop_pct) {
      worst = { from_sec: prev.sec, to_sec: cur.sec, drop_pct: delta }
    }
  }
  return {
    ...worst,
    reason: worst.drop_pct >= 15
      ? `第 ${worst.from_sec}s → ${worst.to_sec}s 断崖流失 ${worst.drop_pct}%，需删减铺垫并在此处插入实操成品演示或悬念转折`
      : `第 ${worst.from_sec}s → ${worst.to_sec}s 流失 ${worst.drop_pct}%，整体曲线较平缓，可通过快切强拍进一步拉高完播`,
  }
}

export function buildLocalRuleDiagnostic(metric) {
  const title = metric.title || '当前抖音作品'
  const drop2s = Number(metric.drop_2s_rate || 0)
  const stay5s = Number(metric.stay_5s_rate || 0)
  const completion = Number(metric.completion_rate || 0)
  const likeRatio = Number(metric.like_view_ratio || 0)
  const commentRatio = Number(metric.comment_view_ratio || 0)

  let score = 78
  if (drop2s > 40) score -= 24
  else if (drop2s > 35) score -= 14
  else if (drop2s < 28) score += 8

  if (stay5s < 38) score -= 18
  else if (stay5s < 45) score -= 8
  else if (stay5s > 55) score += 8

  if (completion < 12) score -= 14
  else if (completion > 25) score += 7

  if (likeRatio >= 5) score += 6
  else if (likeRatio < 2.5) score -= 8

  const healthScore = Math.max(20, Math.min(98, Math.round(score)))

  let bottleneckStage = 'viral_scaling'
  let summary = ''
  if (drop2s > 35) {
    bottleneckStage = 'opening_2s'
    summary = `首 2 秒跳出率 ${drop2s}% 高于 35% 警戒线，卡死在「${metric.traffic_pool}」流量池。核心病灶在首帧构图无冲击与开场废话过长，必须用“结果前置+反常识数字”重构前 3 秒。`
  } else if (stay5s < 45) {
    bottleneckStage = 'hook_5s'
    summary = `2 秒承接合格但 5 秒留存仅 ${stay5s}%（基线 >45%），观众在 3~5 秒未看到清晰利益承诺。建议第 3 秒给出可视化成果对比或明确获得路径。`
  } else if (completion < 18) {
    bottleneckStage = 'mid_pacing'
    summary = `前 5 秒留存达标 (${stay5s}%)，但完播率仅 ${completion}%，属于典型中段节奏断层。压缩铺垫并每 6~8 秒切一次真机实操特写可突破下一级流量池。`
  } else if (commentRatio < 0.8 || likeRatio < 3) {
    bottleneckStage = 'conversion_cta'
    summary = `留存与完播健康（5s ${stay5s}% / 完播 ${completion}%），但赞播比 ${likeRatio}% 或评播比 ${commentRatio}% 偏低，缺少评论区互动抓手与高转存资源引导。`
  } else {
    bottleneckStage = 'viral_scaling'
    summary = `核心 7 维全面领跑（2s 跳出 ${drop2s}% / 5s 留存 ${stay5s}% / 赞播比 ${likeRatio}%），已进入「${metric.traffic_pool}」强势推流期！建议立刻复制该选题结构做系列续集并收割评论区线索。`
  }

  const coreTopic = title.replace(/[，。！？：；]/g, ' ').slice(0, 18)
  const hooks = [
    {
      version: 'A · 结果倒置冲击版',
      opening_3s: `别再手动瞎折腾「${coreTopic}」了！看我这 3 秒直接跑出的实测结果——`,
      visual_cue: '第 0.0s 直接全屏展示最终高颜值成品界面 + 红框放大核心数字对比',
      expected_lift: '预计压低 2s 跳出率 8%~14%',
    },
    {
      version: 'B · 痛点避坑反问版',
      opening_3s: `为什么你的视频永远卡死在 500 播放？90% 的人第一步就踩了这个坑！`,
      visual_cue: '左红叉（500 播放截图）右绿勾（10W+ 曲线跃迁），配强拍音效切入',
      expected_lift: '预计拉高 5s 留存率 6%~11%',
    },
    {
      version: 'C · 免费开源/合集利益版',
      opening_3s: `一分钱 API 都不花！今天把这套零依赖开源工具和实操模板直接白送给你。`,
      visual_cue: '首帧居中超大粗体「0 元开源 · 双击即用」，第 2 秒切真实操作录屏',
      expected_lift: '预计提升收藏率与评论区意向词 2~3 倍',
    },
  ]

  const midDrop = detectMidDropSegment(metric.traffic_curve)
  const breakdowns = [
    {
      stage: '0s - 3s 黄金钩子',
      current: `2s 跳出 ${drop2s}% / 5s 留存 ${stay5s}%`,
      action: drop2s > 35
        ? '砍掉所有“大家好/今天聊聊”寒暄，0.3 秒内出核心画面与大字钩子'
        : '保留当前强开场，微调字幕对比度与前 2 秒语速提升 1.08x',
    },
    {
      stage: `${midDrop.from_sec}s - ${midDrop.to_sec}s 中段断层`,
      current: `区间流失 ${midDrop.drop_pct}%`,
      action: midDrop.reason,
    },
    {
      stage: '结尾 5 秒转化与复播',
      current: `完播 ${completion}% / 评播比 ${commentRatio}%`,
      action: '取消“点赞关注”传统口播，直接抛出二选一投票或置顶关键词引发评论区提问',
    },
  ]

  const ctaSuggestions = [
    {
      slot: '评论区首评置顶',
      text: '完整开源工具和这期用到的实操合集我都整理好了，想试用的朋友评个「工具」或者去主页聚合页直接搜对应关键词就行，纯免费不套路。',
    },
    {
      slot: '视频结尾悬念钩子',
      text: '下期我直接实测同一条文案发抖音和知乎哪边转化高，想看真实收益对比的扣个 1，满 50 条明天加更！',
    },
    {
      slot: '高意向回复合规模板',
      text: '开源仓库名和聚合搜词在简介置顶里写清楚啦，按 3~5 字搜词进去就能直接看到完整包，有问题直接评论区喊我。',
    },
  ]

  return {
    health_score: healthScore,
    bottleneck_stage: bottleneckStage,
    summary,
    hooks,
    breakdowns,
    cta_suggestions: ctaSuggestions,
  }
}

function normalizeHooks(rawHooks, fallbackHooks) {
  if (!Array.isArray(rawHooks) || rawHooks.length < 3) return fallbackHooks
  const normalized = rawHooks.slice(0, 3).map((item, idx) => {
    const fb = fallbackHooks[idx] || fallbackHooks[0]
    if (!item || typeof item !== 'object') return fb
    const opening = String(item.opening_3s || item.hook || item.text || '').trim()
    if (!opening) return fb
    return {
      version: String(item.version || fb.version).trim(),
      opening_3s: opening,
      visual_cue: String(item.visual_cue || item.visual || fb.visual_cue).trim(),
      expected_lift: String(item.expected_lift || item.lift || fb.expected_lift).trim(),
    }
  })
  return normalized.length === 3 ? normalized : fallbackHooks
}

function normalizeBreakdowns(rawBreakdowns, fallbackBreakdowns) {
  if (!Array.isArray(rawBreakdowns) || rawBreakdowns.length < 2) return fallbackBreakdowns
  const normalized = rawBreakdowns.slice(0, 3).map((item, idx) => {
    const fb = fallbackBreakdowns[idx] || fallbackBreakdowns[0]
    if (!item || typeof item !== 'object') return fb
    const action = String(item.action || item.suggestion || '').trim()
    if (!action) return fb
    return {
      stage: String(item.stage || fb.stage).trim(),
      current: String(item.current || fb.current).trim(),
      action,
    }
  })
  return normalized.length >= 2 ? normalized : fallbackBreakdowns
}

function normalizeCtas(rawCtas, fallbackCtas) {
  if (!Array.isArray(rawCtas) || rawCtas.length < 1) return fallbackCtas
  const normalized = rawCtas.slice(0, 3).map((item, idx) => {
    const fb = fallbackCtas[idx] || fallbackCtas[0]
    if (!item || typeof item !== 'object') return fb
    const text = String(item.text || item.content || '').trim()
    if (!text) return fb
    return {
      slot: String(item.slot || fb.slot).trim(),
      text,
    }
  })
  return normalized.length >= 1 ? normalized : fallbackCtas
}

async function tryAiDiagnostic(
  metric,
  baseReport,
  { db, config, vault, fetchFn, timeoutMs = 26000, executionContext = 'interactive', providerId = '', modelId = '' },
) {
  const userPrompt = [
    `抖音作品《${metric.title}》，播放 ${metric.views}（${metric.traffic_pool}池），2秒跳出 ${metric.drop_2s_rate}%，5秒留存 ${metric.stay_5s_rate}%，完播 ${metric.completion_rate}%，赞播比 ${metric.like_view_ratio}%。`,
    '请用小白能看懂的犀利中文仅输出紧凑 JSON（不要多余说明）：',
    '{"summary":"55~85字直击痛点与第一改法","hooks":[{"version":"A · 结果前置版","opening_3s":"20~30字新开头","visual_cue":"15~25字首帧画面","expected_lift":"预计降跳出8%~12%"},{"version":"B · 痛点反问版","opening_3s":"...","visual_cue":"...","expected_lift":"..."},{"version":"C · 利益承诺版","opening_3s":"...","visual_cue":"...","expected_lift":"..."}],"breakdowns":[{"stage":"0s - 3s 黄金钩子","current":"...","action":"..."},{"stage":"中段留存断层","current":"...","action":"..."},{"stage":"结尾互动转化","current":"...","action":"..."}],"cta_suggestions":[{"slot":"评论区首评置顶","text":"35字内防限流引导"},{"slot":"视频结尾悬念","text":"35字内互动钩子"}]}',
  ].join('\n')

  const aiRes = await callAiJson({
    db,
    config,
    vault,
    fetchFn,
    providerId,
    modelId,
    executionContext,
    systemPrompt: '你是资深抖音留存诊断专家，说话直击要害、通俗易懂，不使用代码黑话。',
    userPrompt,
    temperature: 0.4,
    maxTokens: 850,
    timeoutMs,
  })

  if (!aiRes.ok || !aiRes.json) {
    return {
      ok: false,
      provider_id: aiRes.provider_id || '',
      provider_name: aiRes.provider_name || '本地规则引擎',
      execution_context: aiRes.execution_context || executionContext,
      auto_batch_free_only: aiRes.auto_batch_free_only,
      blocked_by_auto_batch_guard: Boolean(aiRes.blocked_by_auto_batch_guard),
      reason: aiRes.reason || '当前 AI 模型暂不可用，已切换本地规则引擎',
    }
  }

  const parsed = aiRes.json
  return {
    ok: true,
    engine: aiRes.engine,
    provider_id: aiRes.provider_id || '',
    provider_name: aiRes.provider_name || '',
    model: aiRes.model,
    execution_context: aiRes.execution_context || executionContext,
    auto_batch_free_only: aiRes.auto_batch_free_only,
    blocked_by_auto_batch_guard: false,
    report: {
      ...baseReport,
      summary: typeof parsed.summary === 'string' && parsed.summary.trim().length >= 12
        ? parsed.summary.trim()
        : baseReport.summary,
      hooks: normalizeHooks(parsed.hooks, baseReport.hooks),
      breakdowns: normalizeBreakdowns(parsed.breakdowns, baseReport.breakdowns),
      cta_suggestions: normalizeCtas(parsed.cta_suggestions, baseReport.cta_suggestions),
    },
  }
}

export async function diagnoseDouyinRetention(
  db,
  options = {},
  { config, vault = null, fetchFn = globalThis.fetch } = {},
) {
  const paidFallbackRequested = Boolean(options.allow_paid_fallback)
  const allowPaidFallback = ALLOW_PAID_FALLBACK
  const executionContext = options.execution_context === 'auto_batch' ? 'auto_batch' : 'interactive'
  const pickMode = String(options.pick_mode || 'latest').trim().toLowerCase() === 'worst_2s' ? 'worst_2s' : 'latest'
  const settings = getAppSettings(db, config)

  let targetRow = null
  if (options.metric_id) {
    targetRow = db.prepare('SELECT * FROM content_metrics WHERE id = ? OR item_id = ?').get(
      String(options.metric_id),
      String(options.metric_id),
    )
  } else if (pickMode === 'worst_2s') {
    targetRow = db.prepare(`
      SELECT * FROM content_metrics
      WHERE platform = 'douyin'
      ORDER BY drop_2s_rate DESC, updated_at DESC
      LIMIT 1
    `).get()
  } else {
    targetRow = db.prepare(`
      SELECT * FROM content_metrics
      WHERE platform = 'douyin'
      ORDER BY created_at DESC, updated_at DESC, publish_time DESC, rowid DESC
      LIMIT 1
    `).get()
  }

  let metric
  if (targetRow) {
    metric = formatMetricRow(targetRow)
  } else {
    metric = {
      id: 'virtual_draft',
      item_id: 'virtual_draft',
      title: String(options.title || '待诊断抖音新脚本'),
      views: Number(options.views || 520),
      drop_2s_rate: Number(options.drop_2s_rate || 42.5),
      stay_5s_rate: Number(options.stay_5s_rate || 36.0),
      completion_rate: Number(options.completion_rate || 12.5),
      like_view_ratio: Number(options.like_view_ratio || 2.1),
      comment_view_ratio: Number(options.comment_view_ratio || 0.35),
      share_view_ratio: Number(options.share_view_ratio || 0.4),
      traffic_pool: '500',
      traffic_curve: [],
    }
  }

  const localReport = buildLocalRuleDiagnostic(metric)
  let engine = 'local_rule_engine'
  let providerId = ''
  let providerName = '本地规则引擎'
  let model = 'local-retention-rules-v1'
  let finalReport = localReport
  let blockedByAutoBatchGuard = false
  const skipAi = Boolean(options.skip_magpie || options.skip_ai)
  let fallbackReason = skipAi ? '请求指定快速本地规则模式' : ''

  if (!skipAi && typeof fetchFn === 'function') {
    const aiResult = await tryAiDiagnostic(metric, localReport, {
      db,
      config,
      vault,
      fetchFn,
      timeoutMs: Number(options.timeout_ms || 26000),
      executionContext,
      providerId: String(options.provider_id || '').trim(),
      modelId: String(options.model_id || options.model_override || '').trim(),
    })
    if (aiResult.ok) {
      engine = aiResult.engine
      providerId = aiResult.provider_id
      providerName = aiResult.provider_name
      model = aiResult.model
      finalReport = aiResult.report
      fallbackReason = ''
    } else {
      providerId = aiResult.provider_id || ''
      providerName = aiResult.provider_name || '本地规则引擎'
      blockedByAutoBatchGuard = Boolean(aiResult.blocked_by_auto_batch_guard)
      fallbackReason = aiResult.reason || '当前 AI 模型暂不可达，已优雅降级至本地规则诊断引擎'
    }
  }

  const diagId = `diag_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
  const ts = nowIso()

  db.prepare(`
    INSERT INTO ai_diagnostics (
      id, metric_id, platform, scope, engine, model, allow_paid_fallback,
      health_score, bottleneck_stage, summary,
      hooks_json, breakdowns_json, cta_suggestions_json, raw_report_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    diagId,
    metric.id,
    'douyin',
    options.scope || 'single',
    engine,
    model,
    0,
    finalReport.health_score,
    finalReport.bottleneck_stage,
    finalReport.summary,
    JSON.stringify(finalReport.hooks),
    JSON.stringify(finalReport.breakdowns),
    JSON.stringify(finalReport.cta_suggestions),
    JSON.stringify({
      metric_title: metric.title,
      traffic_pool: metric.traffic_pool,
      provider_id: providerId,
      provider_name: providerName,
      execution_context: executionContext,
      auto_batch_free_only: settings.auto_batch_free_only,
      pick_mode: pickMode,
      paid_fallback_blocked: paidFallbackRequested,
      blocked_by_auto_batch_guard: blockedByAutoBatchGuard,
      fallback_reason: fallbackReason,
    }),
    ts,
  )

  return {
    id: diagId,
    metric_id: metric.id,
    metric_title: metric.title,
    traffic_pool: metric.traffic_pool,
    pick_mode: pickMode,
    engine,
    provider_id: providerId,
    provider_name: providerName,
    model,
    execution_context: executionContext,
    auto_batch_free_only: settings.auto_batch_free_only,
    allow_paid_fallback: allowPaidFallback,
    paid_fallback_blocked: paidFallbackRequested,
    blocked_by_auto_batch_guard: blockedByAutoBatchGuard,
    fallback_reason: fallbackReason,
    health_score: finalReport.health_score,
    bottleneck_stage: finalReport.bottleneck_stage,
    summary: finalReport.summary,
    hooks: finalReport.hooks,
    breakdowns: finalReport.breakdowns,
    cta_suggestions: finalReport.cta_suggestions,
    created_at: ts,
  }
}
