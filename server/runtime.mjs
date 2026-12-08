/**
 * 禾杨推流工坊 · 统一应用运行时装配器
 * 聚合 SQLite、AES 金库、SSE 总线、7 平台适配器、MV3 桥接与 6 席 AI 战队编排器。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { AgentTeamOrchestrator } from './agents/team-orchestrator.mjs'
import { createAdapterRegistry } from './adapters/registry.mjs'
import { checkZhihuMaintenanceWindow } from './adapters/zhihu-adapter.mjs'
import { ensureAiAndSettingsDefaults, getActiveAiImageSummary, getActiveAiSummary, getAppSettings } from './ai/model-router.mjs'
import { getDouyinOverview } from './analytics/douyin-retention.mjs'
import { listAtelierCards } from './atelier/card-factory.mjs'
import { APP_NAME_EN, APP_NAME_ZH, APP_VERSION, BRAND_COPYRIGHT, resolveConfig, SECURITY_INVARIANTS } from './config.mjs'
import { openDatabase } from './db.mjs'
import { SseBus } from './events/sse-bus.mjs'
import { RelayService } from './relay/relay-service.mjs'
import { detectDemoDataStatus, listAccounts, listCommentLeads, listPublishJobs } from './services/content-service.mjs'
import { fetchPanPackages } from './synergy/netdisk-synergy.mjs'
import { CredentialVault } from './vault.mjs'

export function createAppRuntime(options = {}) {
  const config = resolveConfig(options)
  const dbPath = options.dbPath || config.dbPath
  const db = openDatabase(dbPath)
  ensureAiAndSettingsDefaults(db, config)
  const vault = new CredentialVault(db, {
    vaultKeyPath: options.dbPath === ':memory:' ? '' : config.vaultKeyPath,
    masterKeyHex: options.masterKeyHex || '',
  })
  const sseBus = new SseBus({ heartbeatMs: options.heartbeatMs || 15000 })
  const registry = createAdapterRegistry({ execFileFn: options.execFileFn })
  const relayService = new RelayService(db, { sseBus })
  const fetchFn = options.fetchFn || globalThis.fetch
  const orchestrator = new AgentTeamOrchestrator({
    db,
    registry,
    sseBus,
    config,
    vault,
    relayService,
    fetchFn,
  })

  async function buildOverview() {
    const [adapters, panStatus] = await Promise.all([
      registry.probeAll(),
      fetchPanPackages({ config, fetchFn, timeoutMs: 1200 }),
    ])
    const accounts = listAccounts(db, registry)
    const douyin = getDouyinOverview(db, { limit: 20 })
    const jobs = listPublishJobs(db, { limit: 30 })
    const leads = listCommentLeads(db, { limit: 30 })
    const atelier = listAtelierCards(db, { limit: 20 })
    const relay = relayService.listClients()
    const demoStatus = detectDemoDataStatus(db)
    const zhihuWindow = checkZhihuMaintenanceWindow()
    const aiActive = getActiveAiSummary(db, { config })
    const aiImageActive = getActiveAiImageSummary(db, { config })
    const settings = getAppSettings(db, config)

    const douyinAccounts = accounts.filter((a) => a.platform === 'douyin')
    const douyinAdapter = registry.get('douyin')
    const douyinSentinel = douyinAccounts.length > 0
      ? douyinAccounts[0].auth_health
      : douyinAdapter.getAuthStatus(null)

    const youbaoPending = jobs.filter((j) => j.youbao_keyword && !j.youbao_backfilled_at)
    const vaultCount = vault.listItems().length

    const attrSummary = db.prepare(`
      SELECT
        COUNT(*) AS records,
        COALESCE(SUM(clicks), 0) AS clicks,
        COALESCE(SUM(transfers), 0) AS transfers,
        COALESCE(SUM(github_stars_delta), 0) AS stars,
        COALESCE(SUM(estimated_revenue_cny), 0) AS revenue
      FROM synergy_attributions
    `).get()

    return {
      has_demo_data: demoStatus.has_demo_data,
      demo_summary: demoStatus,
      product: {
        name_zh: APP_NAME_ZH,
        name_en: APP_NAME_EN,
        version: APP_VERSION,
        license: BRAND_COPYRIGHT.license,
        copyright: BRAND_COPYRIGHT,
      },
      security: {
        server_mode: SECURITY_INVARIANTS.SERVER_MODE,
        safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
        allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
        vault_items_count: vaultCount,
      },
      kpis: {
        total_accounts: accounts.length,
        douyin_videos_tracked: douyin.total_videos,
        douyin_total_views: douyin.summary.total_views,
        avg_drop_2s_rate: douyin.summary.avg_drop_2s_rate,
        avg_stay_5s_rate: douyin.summary.avg_stay_5s_rate,
        avg_like_view_ratio: douyin.summary.avg_like_view_ratio,
        publish_jobs_count: jobs.length,
        high_intent_leads_count: leads.filter((l) => l.intent_score >= 50).length,
        atelier_cards_count: atelier.total,
        pending_gate2_count: atelier.pending_gate2_batches.length,
        relay_online_windows: relay.online_count,
        synergy_transfers: Number(attrSummary?.transfers || 0),
        synergy_github_stars_delta: Number(attrSummary?.stars || 0),
        synergy_revenue_cny: Number(Number(attrSummary?.revenue || 0).toFixed(2)),
      },
      sentinels: {
        douyin_session: douyinSentinel,
        zhihu_maintenance: zhihuWindow,
        youbao_backfills: {
          pending_count: youbaoPending.length,
          items: youbaoPending.slice(0, 5),
        },
        pan_synergy: {
          online: panStatus.online,
          source: panStatus.source,
          endpoint: panStatus.endpoint,
          packages_count: panStatus.packages.length,
        },
      },
      ai_active: aiActive,
      ai_image_active: aiImageActive,
      settings,
      adapters_summary: {
        total: adapters.total,
        installed_count: adapters.installed_count,
        fallback_count: adapters.fallback_count,
      },
      relay_summary: {
        server_mode: relay.server_mode,
        safety_lock: relay.safety_lock,
        online_count: relay.online_count,
        total_clients: relay.total_clients,
      },
      recent_events: sseBus.getRecentEvents(12),
      timestamp: new Date().toISOString(),
    }
  }

  function close() {
    sseBus.close()
    try {
      db.close()
    } catch {}
  }

  return {
    config,
    db,
    vault,
    sseBus,
    registry,
    relayService,
    orchestrator,
    fetchFn,
    buildOverview,
    close,
  }
}
