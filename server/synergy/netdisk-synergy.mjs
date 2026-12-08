/**
 * 禾杨推流工坊 · 云盘工坊 (:43120) 协同 & 网盘拉新挂链归因引擎
 * 1500ms 探测本机《禾杨云盘工坊》；在线读公开脱敏合集（硬剔除私密/本机路径），
 * 离线自动优雅降级演示包绝不 500。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import { getAppSettings } from '../ai/model-router.mjs'
import { BRAND_COPYRIGHT } from '../config.mjs'
import { nowIso } from '../db.mjs'

export const ATTRIBUTION_PLATFORMS = Object.freeze({
  douyin: '抖音',
  bilibili: 'B站',
  xiaohongshu: '小红书',
  zhihu: '知乎',
  xianyu: '闲鱼',
  qq_channel: 'QQ频道',
  wechat_mp: '公众号',
  x: 'X (Twitter)',
  kuaishou: '快手',
})

const OFFLINE_DEMO_PACKAGES = [
  {
    id: 'demo_pkg_ai_suite_18gb',
    title: '2026 创作者全栈 AI 效率与剪辑素材大合集（18.6GB）',
    category: 'toolkit',
    tags: ['AI工具', '高转存合集', '零依赖'],
    summary: '涵盖 12 层清晰目录检索，适合抖音/知乎/小红书高转存拉新挂载。',
    size_bytes: 19971597926,
    size_text: '18.60 GB',
    is_large_pack: true,
    file_count: 142,
    sub_items_count: 28,
    providers: ['quark', 'baidu'],
    alive_link_count: 2,
    health_status: 'healthy',
    links: [
      { provider: 'quark', provider_name: '夸克网盘', share_url: 'https://so.heyangai.com/', passcode: '', alive: true, status: 'demo_guide' },
      { provider: 'baidu', provider_name: '百度网盘', share_url: 'https://so.heyangai.com/', passcode: 'hy26', alive: true, status: 'demo_guide' },
    ],
    source: 'offline_fallback_demo',
  },
  {
    id: 'demo_pkg_yanyan_assets_12gb',
    title: '知乎盐言条漫分镜模板与配音音效精选包（12.4GB）',
    category: 'creative',
    tags: ['漫画推文', '条漫素材', '右豹闭环'],
    summary: '适配条漫拼图、封面大字模板与无版权氛围音效，拉新转存转化率突出。',
    size_bytes: 13314398617,
    size_text: '12.40 GB',
    is_large_pack: true,
    file_count: 96,
    sub_items_count: 19,
    providers: ['quark', 'baidu'],
    alive_link_count: 2,
    health_status: 'healthy',
    links: [
      { provider: 'quark', provider_name: '夸克网盘', share_url: 'https://so.heyangai.com/', passcode: '', alive: true, status: 'demo_guide' },
      { provider: 'baidu', provider_name: '百度网盘', share_url: 'https://so.heyangai.com/', passcode: 'ym88', alive: true, status: 'demo_guide' },
    ],
    source: 'offline_fallback_demo',
  },
]

function sanitizePanItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  // 四重安全隔离硬拦截：严禁透传任何私密/机密条目
  if (raw.private_only === 1 || raw.privateOnly === true || raw.confidential === 1 || raw.isPrivate === true) {
    return null
  }
  const sizeBytes = Number(raw.sizeBytes || raw.size_bytes || 0)
  const links = Array.isArray(raw.links)
    ? raw.links.map((l) => ({
        provider: String(l.provider || ''),
        provider_name: String(l.providerName || l.provider_name || l.provider || ''),
        share_url: String(l.shareUrl || l.share_url || ''),
        passcode: String(l.passcode || ''),
        alive: Boolean(l.alive),
        status: String(l.status || ''),
      }))
    : []

  return {
    id: String(raw.id || ''),
    title: String(raw.title || '未命名资源包'),
    category: String(raw.category || 'general'),
    tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 10) : [],
    summary: String(raw.summary || '').slice(0, 260),
    size_bytes: sizeBytes,
    size_text: String(raw.sizeText || raw.meta?.sizeText || `${(sizeBytes / 1048576).toFixed(2)} MB`),
    is_large_pack: sizeBytes >= 10 * 1024 * 1024 * 1024,
    file_count: Number(raw.fileCount || 0),
    sub_items_count: Number(raw.subItemsCount || raw.collectionCount || 0),
    providers: Array.isArray(raw.providers) ? raw.providers : links.map((l) => l.provider).filter(Boolean),
    alive_link_count: Number(raw.aliveLinkCount ?? links.filter((l) => l.alive).length),
    health_status: String(raw.healthStatus || 'healthy'),
    links,
    source: 'pan_workbench_live',
  }
}

export async function fetchPanPackages({ config, fetchFn = globalThis.fetch, timeoutMs = 1500 } = {}) {
  const baseUrl = config?.panWorkbenchUrl || 'http://127.0.0.1:43120'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const [healthRes, libRes] = await Promise.all([
      fetchFn(`${baseUrl}/api/health`, { signal: controller.signal }),
      fetchFn(`${baseUrl}/api/library?limit=24`, { signal: controller.signal }),
    ])

    if (!healthRes.ok || !libRes.ok) {
      throw new Error(`HTTP ${healthRes.status}/${libRes.status}`)
    }
    const health = await healthRes.json()
    const lib = await libRes.json()
    const rawItems = Array.isArray(lib?.items) ? lib.items : []
    const packages = rawItems.map(sanitizePanItem).filter(Boolean)

    // 高转存大包优先排序
    packages.sort((a, b) => Number(b.is_large_pack) - Number(a.is_large_pack) || b.size_bytes - a.size_bytes)

    return {
      online: true,
      source: 'pan_workbench_live',
      endpoint: baseUrl,
      pan_version: String(health?.version || ''),
      pan_stats: {
        library_items: Number(health?.stats?.libraryItems ?? packages.length),
        library_links: Number(health?.stats?.libraryLinks ?? 0),
        accounts: Number(health?.stats?.accounts ?? 0),
      },
      packages: packages.length > 0 ? packages : OFFLINE_DEMO_PACKAGES,
      checked_at: nowIso(),
    }
  } catch (err) {
    return {
      online: false,
      source: 'offline_fallback_demo',
      endpoint: baseUrl,
      reason: err?.name === 'AbortError' ? '1500ms 探测超时，已自动优雅降级为演示资源包' : `云盘工坊未在线 (${err?.message || 'offline'})，已自动优雅降级`,
      pan_stats: {
        library_items: OFFLINE_DEMO_PACKAGES.length,
        library_links: 4,
        accounts: 0,
      },
      packages: OFFLINE_DEMO_PACKAGES,
      checked_at: nowIso(),
    }
  } finally {
    clearTimeout(timer)
  }
}

function buildQuarkShortKeyword(title = '', customKeyword = '') {
  const custom = String(customKeyword || '').trim()
  if (custom.length >= 2 && custom.length <= 6) return custom
  const cnOnly = String(title || '').replace(/[^\u4e00-\u9fa5]/g, '')
  if (cnOnly.length >= 4) return cnOnly.slice(0, 4)
  return '禾杨合集'
}

export function generateSafeGuideCard(payload = {}, { config, db = null } = {}) {
  const settings = getAppSettings(db, config)
  const title = String(payload.package_title || payload.title || '精选高转存合集').trim()
  const quarkKeyword = buildQuarkShortKeyword(title, payload.quark_keyword)
  const baiduCode = String(payload.baidu_code || `${settings.brand_signature.slice(0, 4)}精选包`).trim().slice(0, 12)
  const soUrl = String(payload.so_url || settings.so_guide_url || config?.soGuideUrl || 'https://so.heyangai.com')
    .trim()
    .replace(/\/+$/, '')
  const soHost = soUrl.replace(/^https?:\/\//i, '')
  const communityContact = String(payload.community_contact || settings.community_contact || `QQ群 ${BRAND_COPYRIGHT.qqGroup}`).trim()

  const quarkGuide = `夸克搜索「${quarkKeyword}」直达完整大合集（无需复杂链接，手机端转存秒得）`
  const baiduGuide = `打开百度网盘搜中文口令「${baiduCode}」或在聚合站查对应提取码`
  const soGuide = `桌面/移动端统一入口：访问聚合落地页 ${soUrl} 检索「${quarkKeyword}」`
  const communityGuide = `同好交流与补档反馈：${communityContact}`

  const safeCommentTemplate = [
    `这套「${title.slice(0, 20)}」已经整理成完整目录包啦～`,
    `夸克直接搜「${quarkKeyword}」就能定位到，桌面端也可以去 ${soHost} 搜同名关键词，亲测有效不失效。`,
  ].join('\n')

  return {
    package_id: String(payload.package_id || ''),
    package_title: title,
    quark_keyword: quarkKeyword,
    baidu_code: baiduCode,
    so_url: soUrl,
    community_contact: communityContact,
    brand_signature: settings.brand_signature,
    qq_group: BRAND_COPYRIGHT.qqGroup,
    templates: {
      quark: quarkGuide,
      baidu: baiduGuide,
      so_portal: soGuide,
      qq_community: communityGuide,
      community: communityGuide,
      comment_safe_reply: safeCommentTemplate,
    },
    compliance_note: '已自动规避直接裸链/加微等高危限流词，适配抖音/小红书/知乎安全引导。',
    generated_at: nowIso(),
  }
}

export function normalizeAttributionPlatform(rawPlatform = '') {
  const raw = String(rawPlatform || 'douyin').trim().toLowerCase()
  if (['douyin', 'dy', '抖音'].includes(raw)) return 'douyin'
  if (['bilibili', 'bili', 'b站', 'bstation'].includes(raw)) return 'bilibili'
  if (['xiaohongshu', 'xhs', 'rednote', '小红书'].includes(raw)) return 'xiaohongshu'
  if (['zhihu', '知乎'].includes(raw)) return 'zhihu'
  if (['xianyu', '闲鱼'].includes(raw)) return 'xianyu'
  if (['qq_channel', 'qq频道', 'qq', 'qq群'].includes(raw)) return 'qq_channel'
  if (['wechat_mp', 'wechat', '公众号'].includes(raw)) return 'wechat_mp'
  if (['x', 'x_twitter', 'twitter'].includes(raw)) return 'x'
  if (['kuaishou', '快手'].includes(raw)) return 'kuaishou'
  return raw || 'douyin'
}

export function recordAttribution(db, payload = {}) {
  const id = `attr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
  const ts = nowIso()
  const platform = normalizeAttributionPlatform(payload.platform)
  const contentId = String(payload.content_id || '').trim()
  const contentTitle = String(payload.content_title || '未命名引流内容').trim()
  const panPackageId = String(payload.pan_package_id || '').trim()
  const panPackageTitle = String(payload.pan_package_title || '').trim()
  const guideChannel = String(payload.guide_channel || 'so_heyangai').trim()
  const guideCode = String(payload.guide_code || '').trim()
  const clicks = Math.max(0, Math.round(Number(payload.clicks || 0)))
  const transfers = Math.max(0, Math.round(Number(payload.transfers || 0)))
  const githubStarsDelta = Math.max(0, Math.round(Number(payload.github_stars_delta || 0)))
  const estimatedRevenue = Number(Number(payload.estimated_revenue_cny ?? (transfers * 5.5)).toFixed(2))

  db.prepare(`
    INSERT INTO synergy_attributions (
      id, platform, content_id, content_title, pan_package_id, pan_package_title,
      guide_channel, guide_code, clicks, transfers, github_stars_delta,
      estimated_revenue_cny, recorded_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    platform,
    contentId,
    contentTitle,
    panPackageId,
    panPackageTitle,
    guideChannel,
    guideCode,
    clicks,
    transfers,
    githubStarsDelta,
    estimatedRevenue,
    String(payload.recorded_at || ts),
    ts,
  )

  return {
    id,
    platform,
    platform_label: ATTRIBUTION_PLATFORMS[platform] || platform,
    content_id: contentId,
    content_title: contentTitle,
    pan_package_id: panPackageId,
    pan_package_title: panPackageTitle,
    guide_channel: guideChannel,
    guide_code: guideCode,
    clicks,
    transfers,
    github_stars_delta: githubStarsDelta,
    estimated_revenue_cny: estimatedRevenue,
    recorded_at: String(payload.recorded_at || ts),
    created_at: ts,
  }
}

export async function getNetdiskSynergyReport(db, { config, fetchFn = globalThis.fetch } = {}) {
  const settings = getAppSettings(db, config)
  const panStatus = await fetchPanPackages({ config, fetchFn })
  const rows = db.prepare(`
    SELECT * FROM synergy_attributions
    ORDER BY recorded_at DESC
    LIMIT 50
  `).all()

  const byPlatform = {}
  const summary = rows.reduce(
    (acc, r) => {
      acc.total_clicks += Number(r.clicks || 0)
      acc.total_transfers += Number(r.transfers || 0)
      acc.total_github_stars_delta += Number(r.github_stars_delta || 0)
      acc.estimated_revenue_cny = Number((acc.estimated_revenue_cny + Number(r.estimated_revenue_cny || 0)).toFixed(2))
      const p = r.platform || 'douyin'
      if (!byPlatform[p]) {
        byPlatform[p] = {
          platform: p,
          label: ATTRIBUTION_PLATFORMS[p] || p,
          records: 0,
          clicks: 0,
          transfers: 0,
          revenue_cny: 0,
        }
      }
      byPlatform[p].records += 1
      byPlatform[p].clicks += Number(r.clicks || 0)
      byPlatform[p].transfers += Number(r.transfers || 0)
      byPlatform[p].revenue_cny = Number((byPlatform[p].revenue_cny + Number(r.estimated_revenue_cny || 0)).toFixed(2))
      return acc
    },
    {
      total_records: rows.length,
      total_clicks: 0,
      total_transfers: 0,
      total_github_stars_delta: 0,
      estimated_revenue_cny: 0,
    },
  )

  const youbaoPending = db.prepare(`
    SELECT id, platform, title, youbao_keyword, published_at, youbao_deadline_at, youbao_backfilled_at
    FROM publish_jobs
    WHERE youbao_keyword != '' AND youbao_backfilled_at = ''
    ORDER BY created_at DESC
    LIMIT 10
  `).all()

  return {
    pan_workbench: {
      online: panStatus.online,
      source: panStatus.source,
      endpoint: panStatus.endpoint,
      pan_version: panStatus.pan_version || '',
      reason: panStatus.reason || '',
      stats: panStatus.pan_stats,
    },
    so_portal_url: settings.so_guide_url,
    community_contact: settings.community_contact,
    brand_signature: settings.brand_signature,
    qq_group: BRAND_COPYRIGHT.qqGroup,
    supported_platforms: Object.entries(ATTRIBUTION_PLATFORMS).map(([id, label]) => ({ id, label })),
    summary,
    by_platform: Object.values(byPlatform),
    large_pack_count: panStatus.packages.filter((p) => p.is_large_pack).length,
    recommended_packages: panStatus.packages.slice(0, 8),
    attributions: rows.map((r) => ({
      ...r,
      platform_label: ATTRIBUTION_PLATFORMS[r.platform] || r.platform,
    })),
    youbao_pending_backfills: youbaoPending,
  }
}
