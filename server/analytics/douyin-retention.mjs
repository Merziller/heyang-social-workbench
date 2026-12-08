/**
 * 禾杨推流工坊 · 抖音三源留存数据摄取与 7 维指标建模引擎
 * 支持 official_cli / csv_import / browser_bridge / 一键样例导入。
 * 计算 drop_2s_rate, stay_5s_rate, completion_rate, like_view_ratio,
 * comment_view_ratio, share_view_ratio 与流量池阶梯 (500 / 3,000 / 10,000 / 10W+)。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import { nowIso, safeJsonParse } from '../db.mjs'
import { SAMPLE_DOUYIN_ITEMS } from './sample-douyin-data.mjs'

function round2(n) {
  const v = Number(n)
  if (!Number.isFinite(v)) return 0
  return Math.round(v * 100) / 100
}

export function parseChineseCount(val) {
  if (val === undefined || val === null || val === '') return 0
  if (typeof val === 'number') return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0
  let s = String(val).trim().replace(/,/g, '').replace(/\s+/g, '').replace(/\+$/, '')
  if (!s || s === '-' || s === '--') return 0
  let multiplier = 1
  if (/亿$/i.test(s)) {
    multiplier = 100000000
    s = s.slice(0, -1)
  } else if (/[万w]$/i.test(s)) {
    multiplier = 10000
    s = s.slice(0, -1)
  } else if (/[千k]$/i.test(s)) {
    multiplier = 1000
    s = s.slice(0, -1)
  }
  const num = Number(s)
  if (!Number.isFinite(num)) return 0
  return Math.max(0, Math.round(num * multiplier))
}

export function parseDurationSeconds(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback
  if (typeof val === 'number') return Number.isFinite(val) ? round2(Math.max(0, val)) : fallback
  const s = String(val).trim()
  if (!s || s === '-' || s === '--') return fallback
  // 兼容 01:15 / 00:45 格式
  const colonMatch = s.match(/^(\d+):(\d+(?:\.\d+)?)(?::(\d+(?:\.\d+)?))?$/)
  if (colonMatch) {
    if (colonMatch[3] !== undefined) {
      return round2(Number(colonMatch[1]) * 3600 + Number(colonMatch[2]) * 60 + Number(colonMatch[3]))
    }
    return round2(Number(colonMatch[1]) * 60 + Number(colonMatch[2]))
  }
  // 兼容 1分15秒 / 45秒 / 45.5s
  const minSecMatch = s.match(/^(?:(\d+(?:\.\d+)?)\s*分)?\s*(?:(\d+(?:\.\d+)?)\s*(?:秒|s))?$/i)
  if (minSecMatch && (minSecMatch[1] || minSecMatch[2])) {
    return round2(Number(minSecMatch[1] || 0) * 60 + Number(minSecMatch[2] || 0))
  }
  const num = Number(s.replace(/,/g, '').replace(/[秒s]$/i, ''))
  return Number.isFinite(num) ? round2(Math.max(0, num)) : fallback
}

export function normalizePercent(val) {
  if (val === undefined || val === null || val === '') return 0
  if (typeof val === 'string') {
    const clean = val.trim().replace(/,/g, '').replace(/\s+/g, '')
    if (!clean || clean === '-' || clean === '--') return 0
    if (clean.endsWith('%')) {
      return round2(Number(clean.slice(0, -1)))
    }
    const num = Number(clean)
    if (!Number.isFinite(num)) return 0
    return num > 0 && num <= 1 ? round2(num * 100) : round2(num)
  }
  const num = Number(val)
  if (!Number.isFinite(num)) return 0
  return num > 0 && num <= 1 ? round2(num * 100) : round2(num)
}

export function classifyTrafficPool(views) {
  const v = Number(views || 0)
  if (v >= 100000) return { label: '10W+', tier: 'pool_100k_plus', stage_index: 4 }
  if (v >= 10000) return { label: '10,000', tier: 'pool_10k', stage_index: 3 }
  if (v >= 3000) return { label: '3,000', tier: 'pool_3k', stage_index: 2 }
  return { label: '500', tier: 'pool_500', stage_index: 1 }
}

function buildSynthesizedCurve({ durationSec, drop2s, stay5s, completion }) {
  const dur = Math.max(15, Number(durationSec || 45))
  const s2 = Math.max(0, round2(100 - drop2s))
  const s5 = Math.max(0, Math.min(s2, round2(stay5s || Math.max(completion, s2 - 14))))
  const midSec = Math.round(dur * 0.45)
  const lateSec = Math.round(dur * 0.75)
  const midPct = round2(Math.max(completion, (s5 + completion) * 0.56))
  const latePct = round2(Math.max(completion, (midPct + completion) * 0.52))
  return [
    { sec: 0, pct: 100 },
    { sec: 2, pct: s2 },
    { sec: 5, pct: s5 },
    { sec: midSec, pct: midPct },
    { sec: lateSec, pct: latePct },
    { sec: Math.round(dur), pct: round2(completion) },
  ]
}

export function normalizeDouyinRecord(raw = {}, defaultSourceType = 'csv_import') {
  const views = parseChineseCount(raw.views ?? raw['播放量'] ?? raw['播放次数'] ?? raw['播放'] ?? raw['播放数'] ?? 0)
  const likes = parseChineseCount(raw.likes ?? raw['点赞数'] ?? raw['点赞量'] ?? raw['点赞'] ?? 0)
  const comments = parseChineseCount(raw.comments ?? raw['评论数'] ?? raw['评论量'] ?? raw['评论'] ?? 0)
  const shares = parseChineseCount(raw.shares ?? raw['分享数'] ?? raw['分享量'] ?? raw['转发数'] ?? raw['分享'] ?? raw['转发'] ?? 0)
  const saves = parseChineseCount(raw.saves ?? raw['收藏数'] ?? raw['收藏量'] ?? raw['收藏'] ?? 0)

  const durationSec = parseDurationSeconds(
    raw.duration_sec ?? raw.duration ?? raw['视频时长'] ?? raw['视频时长(秒)'] ?? raw['作品时长'] ?? raw['时长(秒)'] ?? raw['时长'],
    45,
  ) || 45
  const avgWatchSec = parseDurationSeconds(
    raw.avg_watch_sec ?? raw['平均播放时长'] ?? raw['平均播放时长(秒)'] ?? raw['人均观看时长'] ?? raw['人均播放时长'] ?? raw['平均观看时长'],
    0,
  )

  let drop2s = normalizePercent(
    raw.drop_2s_rate ?? raw['2秒跳出率'] ?? raw['2秒跳出率(%)'] ?? raw['2s跳出率'] ?? raw['2秒流失率'] ?? raw['2秒退出率'],
  )
  let stay5s = normalizePercent(
    raw.stay_5s_rate ?? raw['5秒留存率'] ?? raw['5秒留存率(%)'] ?? raw['5秒完播率'] ?? raw['5s留存率'] ?? raw['5s完播率'],
  )
  let completion = normalizePercent(
    raw.completion_rate ?? raw['完播率'] ?? raw['完播率(%)'] ?? raw['完整完播率'] ?? raw['视频完播率'],
  )

  if (drop2s === 0 && stay5s > 0) {
    drop2s = round2(Math.max(5, Math.min(85, 100 - stay5s - 12)))
  }
  if (stay5s === 0 && drop2s > 0) {
    stay5s = round2(Math.max(5, 100 - drop2s - 14))
  }
  if (completion === 0 && avgWatchSec > 0 && durationSec > 0) {
    completion = round2(Math.min(100, (avgWatchSec / durationSec) * 48))
  }

  const likeViewRatio = views > 0 ? round2((likes / views) * 100) : 0
  const commentViewRatio = views > 0 ? round2((comments / views) * 100) : 0
  const shareViewRatio = views > 0 ? round2((shares / views) * 100) : 0
  const pool = classifyTrafficPool(views)

  const title = String(raw.title ?? raw['作品标题'] ?? raw['作品名称'] ?? raw['视频标题'] ?? raw['内容标题'] ?? raw['标题'] ?? '未命名抖音作品').trim()
  const itemId = String(
    raw.item_id ?? raw.aweme_id ?? raw['作品ID'] ?? raw['视频ID'] ?? raw['内容ID'] ??
    `dy_${crypto.createHash('sha1').update(`${title}:${views}:${raw.publish_time || raw['发布时间'] || ''}`).digest('hex').slice(0, 12)}`,
  ).trim()

  const curve = Array.isArray(raw.traffic_curve) && raw.traffic_curve.length >= 2
    ? raw.traffic_curve.map((pt) => ({ sec: Number(pt.sec ?? pt.t ?? 0), pct: round2(pt.pct ?? pt.value ?? 0) }))
    : buildSynthesizedCurve({ durationSec, drop2s, stay5s, completion })

  const sourceType = ['official_cli', 'csv_import', 'browser_bridge'].includes(String(raw.source_type || ''))
    ? String(raw.source_type)
    : defaultSourceType

  return {
    id: `met_${crypto.createHash('sha1').update(`douyin:${itemId}`).digest('hex').slice(0, 14)}`,
    account_id: String(raw.account_id || ''),
    platform: 'douyin',
    item_id: itemId,
    title,
    publish_time: String(raw.publish_time ?? raw['发布时间'] ?? nowIso()),
    views,
    likes,
    comments,
    shares,
    saves,
    avg_watch_sec: avgWatchSec || round2((durationSec * Math.max(15, stay5s)) / 100 * 0.65),
    duration_sec: durationSec,
    drop_2s_rate: drop2s,
    stay_5s_rate: stay5s,
    completion_rate: completion,
    like_view_ratio: likeViewRatio,
    comment_view_ratio: commentViewRatio,
    share_view_ratio: shareViewRatio,
    traffic_pool: pool.label,
    traffic_pool_tier: pool.tier,
    traffic_curve: curve,
    source_type: sourceType,
  }
}

function splitCsvLine(line) {
  const result = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  result.push(cur.trim())
  return result
}

export function parseCsvText(csvText) {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  if (lines.length < 2) return []
  const headers = splitCsvLine(lines[0])
  const rows = []
  for (let i = 1; i < lines.length; i += 1) {
    const values = splitCsvLine(lines[i])
    const obj = {}
    for (let j = 0; j < headers.length; j += 1) {
      obj[headers[j]] = values[j] ?? ''
    }
    rows.push(obj)
  }
  return rows
}

export function evaluateHealthSignals(record) {
  const drop2sStatus = record.drop_2s_rate <= 30 ? 'good' : (record.drop_2s_rate <= 38 ? 'warn' : 'bad')
  const stay5sStatus = record.stay_5s_rate >= 50 ? 'good' : (record.stay_5s_rate >= 42 ? 'warn' : 'bad')
  const completionStatus = record.completion_rate >= 22 ? 'good' : (record.completion_rate >= 14 ? 'warn' : 'bad')
  const likeRatioStatus = record.like_view_ratio >= 5 ? 'viral' : (record.like_view_ratio >= 3 ? 'good' : 'warn')
  return {
    drop_2s: drop2sStatus,
    stay_5s: stay5sStatus,
    completion: completionStatus,
    like_view_ratio: likeRatioStatus,
  }
}

export function upsertDouyinMetrics(db, records, { accountId = '' } = {}) {
  const ts = nowIso()
  const stmt = db.prepare(`
    INSERT INTO content_metrics (
      id, account_id, platform, item_id, title, publish_time,
      views, likes, comments, shares, saves, avg_watch_sec, duration_sec,
      drop_2s_rate, stay_5s_rate, completion_rate,
      like_view_ratio, comment_view_ratio, share_view_ratio,
      traffic_pool, traffic_pool_tier, traffic_curve_json,
      source_type, raw_meta_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      account_id = excluded.account_id,
      title = excluded.title,
      publish_time = excluded.publish_time,
      views = excluded.views,
      likes = excluded.likes,
      comments = excluded.comments,
      shares = excluded.shares,
      saves = excluded.saves,
      avg_watch_sec = excluded.avg_watch_sec,
      duration_sec = excluded.duration_sec,
      drop_2s_rate = excluded.drop_2s_rate,
      stay_5s_rate = excluded.stay_5s_rate,
      completion_rate = excluded.completion_rate,
      like_view_ratio = excluded.like_view_ratio,
      comment_view_ratio = excluded.comment_view_ratio,
      share_view_ratio = excluded.share_view_ratio,
      traffic_pool = excluded.traffic_pool,
      traffic_pool_tier = excluded.traffic_pool_tier,
      traffic_curve_json = excluded.traffic_curve_json,
      source_type = excluded.source_type,
      updated_at = excluded.updated_at
  `)

  const saved = []
  for (const rec of records) {
    const finalAccountId = rec.account_id || accountId || ''
    stmt.run(
      rec.id,
      finalAccountId,
      rec.platform,
      rec.item_id,
      rec.title,
      rec.publish_time,
      rec.views,
      rec.likes,
      rec.comments,
      rec.shares,
      rec.saves,
      rec.avg_watch_sec,
      rec.duration_sec,
      rec.drop_2s_rate,
      rec.stay_5s_rate,
      rec.completion_rate,
      rec.like_view_ratio,
      rec.comment_view_ratio,
      rec.share_view_ratio,
      rec.traffic_pool,
      rec.traffic_pool_tier,
      JSON.stringify(rec.traffic_curve || []),
      rec.source_type,
      JSON.stringify({ signals: evaluateHealthSignals(rec) }),
      ts,
      ts,
    )
    saved.push({
      ...rec,
      account_id: finalAccountId,
      signals: evaluateHealthSignals(rec),
    })
  }
  return saved
}

export function importDouyinPayload(db, payload = {}) {
  const sourceType = String(payload.source_type || 'csv_import')
  let rawList = []

  if (payload.use_sample) {
    rawList = SAMPLE_DOUYIN_ITEMS
  } else if (typeof payload.csv_text === 'string' && payload.csv_text.trim()) {
    rawList = parseCsvText(payload.csv_text)
  } else if (Array.isArray(payload.items)) {
    rawList = payload.items
  } else if (typeof payload.json_text === 'string' && payload.json_text.trim()) {
    const parsed = safeJsonParse(payload.json_text, null)
    if (Array.isArray(parsed)) rawList = parsed
    else if (parsed && Array.isArray(parsed.items)) rawList = parsed.items
    else if (parsed && typeof parsed === 'object') rawList = [parsed]
  } else if (payload.title || payload.views !== undefined) {
    rawList = [payload]
  }

  if (rawList.length === 0) {
    throw new Error('EMPTY_IMPORT_PAYLOAD: 请提供 csv_text、items 数组、json_text 或设置 use_sample: true')
  }

  const normalized = rawList.map((row) => normalizeDouyinRecord(row, sourceType))
  const accountId = String(payload.account_id || '').trim()
  const saved = upsertDouyinMetrics(db, normalized, { accountId })
  return {
    imported_count: saved.length,
    account_id: accountId,
    used_sample: Boolean(payload.use_sample),
    source_type: payload.use_sample ? 'sample_dataset' : sourceType,
    items: saved,
  }
}

export function buildDouyinCsvTemplate() {
  const header = '作品标题,发布时间,播放量,点赞数,评论数,分享数,收藏数,视频时长(秒),平均播放时长(秒),2秒跳出率(%),5秒留存率(%),完播率(%)'
  const rows = [
    '示例：3秒亮结果！这套方法把跳出率压到30%以下,2026-12-06 19:30,12800,640,88,126,310,48,24.5,28.5%,56.2%,26.8%',
    '示例：零成本整理资料库，一招解决反复找文件痛点,2026-12-05 20:00,5200,210,34,45,112,55,19.8,34.0%,48.5%,18.2%',
  ]
  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`
}

export function formatMetricRow(row) {
  const curve = safeJsonParse(row.traffic_curve_json, [])
  const isDemo = String(row.item_id || '').startsWith('dy_sample_') || row.source_type === 'sample_dataset'
  const metric = {
    id: row.id,
    account_id: row.account_id,
    platform: row.platform,
    item_id: row.item_id,
    title: row.title,
    publish_time: row.publish_time,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    saves: row.saves,
    avg_watch_sec: row.avg_watch_sec,
    duration_sec: row.duration_sec,
    drop_2s_rate: row.drop_2s_rate,
    stay_5s_rate: row.stay_5s_rate,
    completion_rate: row.completion_rate,
    like_view_ratio: row.like_view_ratio,
    comment_view_ratio: row.comment_view_ratio,
    share_view_ratio: row.share_view_ratio,
    traffic_pool: row.traffic_pool,
    traffic_pool_tier: row.traffic_pool_tier,
    traffic_curve: curve,
    source_type: row.source_type,
    is_demo: isDemo,
    updated_at: row.updated_at,
  }
  metric.signals = evaluateHealthSignals(metric)
  return metric
}

export function getDouyinOverview(db, { limit = 30, accountId = '' } = {}) {
  const cleanAccId = String(accountId || '').trim()
  const safeLimit = Math.max(1, Math.min(200, Number(limit || 30)))
  const rows = cleanAccId
    ? db.prepare(`
        SELECT * FROM content_metrics
        WHERE platform = 'douyin' AND account_id = ?
        ORDER BY views DESC, updated_at DESC
        LIMIT ?
      `).all(cleanAccId, safeLimit)
    : db.prepare(`
        SELECT * FROM content_metrics
        WHERE platform = 'douyin'
        ORDER BY views DESC, updated_at DESC
        LIMIT ?
      `).all(safeLimit)

  const demoCountRow = db.prepare(`
    SELECT COUNT(*) AS c FROM content_metrics
    WHERE platform = 'douyin' AND (item_id LIKE 'dy_sample_%' OR source_type = 'sample_dataset')
  `).get()
  const hasDemoData = Number(demoCountRow?.c || 0) > 0

  const items = rows.map(formatMetricRow)
  const count = items.length

  const totals = items.reduce(
    (acc, it) => {
      acc.views += it.views
      acc.likes += it.likes
      acc.comments += it.comments
      acc.shares += it.shares
      acc.saves += it.saves
      acc.drop2s += it.drop_2s_rate
      acc.stay5s += it.stay_5s_rate
      acc.completion += it.completion_rate
      acc.likeRatio += it.like_view_ratio
      acc.commentRatio += it.comment_view_ratio
      acc.shareRatio += it.share_view_ratio
      return acc
    },
    {
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      saves: 0,
      drop2s: 0,
      stay5s: 0,
      completion: 0,
      likeRatio: 0,
      commentRatio: 0,
      shareRatio: 0,
    },
  )

  const poolBuckets = [
    { pool: '500', tier: 'pool_500', label: '500 基础池', count: 0 },
    { pool: '3,000', tier: 'pool_3k', label: '3,000 次级池', count: 0 },
    { pool: '10,000', tier: 'pool_10k', label: '10,000 放大池', count: 0 },
    { pool: '10W+', tier: 'pool_100k_plus', label: '10W+ 爆款池', count: 0 },
  ]
  const bucketMap = new Map(poolBuckets.map((b) => [b.tier, b]))
  for (const it of items) {
    const b = bucketMap.get(it.traffic_pool_tier)
    if (b) b.count += 1
  }

  const latestDiagnosticsRows = db.prepare(`
    SELECT * FROM ai_diagnostics
    WHERE platform = 'douyin'
    ORDER BY created_at DESC
    LIMIT 8
  `).all()

  const diagnostics = latestDiagnosticsRows.map((d) => ({
    id: d.id,
    metric_id: d.metric_id,
    scope: d.scope,
    engine: d.engine,
    model: d.model,
    allow_paid_fallback: false,
    health_score: d.health_score,
    bottleneck_stage: d.bottleneck_stage,
    summary: d.summary,
    hooks: safeJsonParse(d.hooks_json, []),
    breakdowns: safeJsonParse(d.breakdowns_json, []),
    cta_suggestions: safeJsonParse(d.cta_suggestions_json, []),
    created_at: d.created_at,
  }))

  return {
    total_videos: count,
    has_demo_data: hasDemoData,
    summary: {
      total_views: totals.views,
      total_likes: totals.likes,
      total_comments: totals.comments,
      total_shares: totals.shares,
      total_saves: totals.saves,
      avg_drop_2s_rate: count ? round2(totals.drop2s / count) : 0,
      avg_stay_5s_rate: count ? round2(totals.stay5s / count) : 0,
      avg_completion_rate: count ? round2(totals.completion / count) : 0,
      avg_like_view_ratio: count ? round2(totals.likeRatio / count) : 0,
      avg_comment_view_ratio: count ? round2(totals.commentRatio / count) : 0,
      avg_share_view_ratio: count ? round2(totals.shareRatio / count) : 0,
    },
    benchmarks: {
      drop_2s_healthy_max: 35,
      stay_5s_healthy_min: 45,
      like_view_good_min: 3,
      like_view_viral_min: 6,
    },
    traffic_pools: poolBuckets,
    items,
    latest_diagnostics: diagnostics,
    allow_paid_fallback: false,
  }
}
