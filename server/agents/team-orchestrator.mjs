/**
 * 禾杨推流工坊 · 6 席 AI Agent 推流战队编排器
 * 6 席角色 ID 严格锁定：radar / diagnostic / atelier / sentinel / dispatch / synergy
 * 通过 SSE 实时广播 agent_pulse 与 agent_handoff 脉冲交接，驱动首页活体星图作战大屏。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import { SECURITY_INVARIANTS } from '../config.mjs'
import { nowIso, safeJsonParse } from '../db.mjs'
import { diagnoseDouyinRetention } from '../analytics/ai-diagnostician.mjs'
import { importDouyinPayload } from '../analytics/douyin-retention.mjs'
import { generateAtelierBatch } from '../atelier/card-factory.mjs'
import { preflightContent, reshapeForPlatforms } from '../services/content-service.mjs'
import { fetchPanPackages, generateSafeGuideCard } from '../synergy/netdisk-synergy.mjs'

export const AGENT_ROSTER = Object.freeze([
  {
    id: 'radar',
    code: 'RADAR',
    name: '热点侦察官',
    role: '选题雷达 · 蓝海提问与缺货词挖掘',
    accent: 'cyan',
  },
  {
    id: 'diagnostic',
    code: 'DIAGNOSTIC',
    name: '抖音留存复盘官',
    role: '2s/5s 留存建模 · 免费 Magpie 诊断',
    accent: 'amber',
  },
  {
    id: 'atelier',
    code: 'ATELIER',
    name: '3:4 图文主笔',
    role: '差异化去重卡片 · Gate 2 首篇试跑',
    accent: 'coral',
  },
  {
    id: 'sentinel',
    code: 'SENTINEL',
    name: '合规去重审查官',
    role: '敏感词拦截 · 维护窗避让 · 草稿箱硬锁',
    accent: 'emerald',
  },
  {
    id: 'dispatch',
    code: 'DISPATCH',
    name: '多端草稿调度官',
    role: '一鱼多吃文案 · preview_gate · MV3 预填',
    accent: 'cobalt',
  },
  {
    id: 'synergy',
    code: 'SYNERGY',
    name: '网盘右豹归因官',
    role: '云盘 :43120 联动 · 右豹 2h · GitHub Star',
    accent: 'violet',
  },
])

export class AgentTeamOrchestrator {
  constructor({ db, registry, sseBus, config, vault, relayService, fetchFn = globalThis.fetch }) {
    this.db = db
    this.registry = registry
    this.sseBus = sseBus
    this.config = config
    this.vault = vault
    this.relayService = relayService
    this.fetchFn = fetchFn

    this.liveStates = new Map(
      AGENT_ROSTER.map((seat) => [
        seat.id,
        {
          ...seat,
          status: 'standby',
          last_action: '待命 · 随时接入推流协同管线',
          last_run_at: '',
          runs_count: 0,
        },
      ]),
    )
  }

  getRosterSnapshot() {
    const recentRuns = this.db.prepare(`
      SELECT * FROM agent_runs ORDER BY started_at DESC LIMIT 8
    `).all().map((r) => ({
      id: r.id,
      trigger_type: r.trigger_type,
      agent_target: r.agent_target,
      topic: r.topic,
      status: r.status,
      steps: safeJsonParse(r.steps_json, []),
      summary: r.summary,
      started_at: r.started_at,
      finished_at: r.finished_at,
    }))

    return {
      agents: AGENT_ROSTER.map((s) => this.liveStates.get(s.id)),
      recent_runs: recentRuns,
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
    }
  }

  _pulse(agentId, status, message, extra = {}) {
    const cur = this.liveStates.get(agentId)
    const ts = nowIso()
    if (cur) {
      cur.status = status
      cur.last_action = message
      cur.last_run_at = ts
      if (status === 'done') cur.runs_count += 1
    }
    this.sseBus.emit('agent_pulse', {
      agent_id: agentId,
      code: cur?.code || agentId.toUpperCase(),
      name: cur?.name || agentId,
      status,
      message,
      ts,
      ...extra,
    })
  }

  _handoff(fromId, toId, summary, payload = {}) {
    this.sseBus.emit('agent_handoff', {
      from: fromId,
      to: toId,
      summary,
      payload,
      ts: nowIso(),
    })
  }

  async dispatch(options = {}) {
    const requestedTarget = String(options.agent_id || options.agent || 'all').trim().toLowerCase()
    const topic = String(options.topic || '抖音官方 CLI 留存复盘与高转存网盘合集闭环').trim()
    const platform = String(options.platform || 'douyin').trim().toLowerCase()
    const runId = `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
    const startedAt = nowIso()

    const validIds = new Set(AGENT_ROSTER.map((a) => a.id))
    const sequence = requestedTarget === 'all' || requestedTarget === 'full_pipeline'
      ? AGENT_ROSTER.map((a) => a.id)
      : (validIds.has(requestedTarget) ? [requestedTarget] : null)

    if (!sequence) {
      const err = new Error(`UNKNOWN_AGENT_ID: 无效的席位 ID "${requestedTarget}"，允许值：all, ${[...validIds].join(', ')}`)
      err.statusCode = 400
      throw err
    }

    this.db.prepare(`
      INSERT INTO agent_runs (id, trigger_type, agent_target, topic, status, steps_json, summary, started_at, finished_at)
      VALUES (?, ?, ?, ?, 'running', '[]', '', ?, '')
    `).run(runId, String(options.trigger_type || 'manual'), requestedTarget, topic, startedAt)

    const steps = []
    const sharedCtx = {
      topic,
      platform,
      radarTopic: topic,
      diagnosticReport: null,
      pilotBatch: null,
      preflightReport: null,
      panPackage: null,
      guideCard: null,
      variants: null,
    }

    const paceMs = Math.max(0, Math.min(250, Number(options.pace_ms ?? 35)))
    const pause = () => (paceMs > 0 ? new Promise((r) => setTimeout(r, paceMs)) : Promise.resolve())

    for (let i = 0; i < sequence.length; i += 1) {
      const seatId = sequence[i]
      const nextSeatId = sequence[i + 1] || null
      let stepResult = null

      if (seatId === 'radar') {
        this._pulse('radar', 'working', `正在侦察「${topic.slice(0, 20)}」热点与评论缺货词...`, { run_id: runId })
        await pause()
        const leadCount = this.db.prepare('SELECT COUNT(*) AS c FROM comment_leads WHERE intent_score >= 50').get()?.c || 0
        stepResult = {
          agent_id: 'radar',
          status: 'done',
          output: {
            recommended_topic: topic,
            blue_ocean_angle: '结果前置 + 2s/5s 留存可视化 + 零依赖免安装开源体验',
            high_intent_leads_detected: leadCount,
            zhihu_question_hook: `为什么多数自媒体人总卡在 500 播放池？用官方 CLI 拆解真实留存曲线`,
          },
          summary: `锁定高转化选题角度与 ${leadCount} 条高意向评论线索`,
        }
        this._pulse('radar', 'done', stepResult.summary, { run_id: runId })
      } else if (seatId === 'diagnostic') {
        this._pulse('diagnostic', 'working', '正在执行抖音 2s/5s 留存建模与免费 AI 诊断 (allow_paid_fallback=false)...', { run_id: runId })
        await pause()
        const existingCount = this.db.prepare("SELECT COUNT(*) AS c FROM content_metrics WHERE platform = 'douyin'").get()?.c || 0
        if (existingCount === 0) {
          importDouyinPayload(this.db, { use_sample: true })
        }
        const diag = await diagnoseDouyinRetention(
          this.db,
          {
            skip_magpie: Boolean(options.fast_mode),
            execution_context: options.execution_context || 'auto_batch',
            timeout_ms: 2500,
          },
          { config: this.config, vault: this.vault, fetchFn: this.fetchFn },
        )
        sharedCtx.diagnosticReport = diag
        stepResult = {
          agent_id: 'diagnostic',
          status: 'done',
          output: {
            diagnostic_id: diag.id,
            engine: diag.engine,
            allow_paid_fallback: false,
            health_score: diag.health_score,
            bottleneck_stage: diag.bottleneck_stage,
            top_hook: diag.hooks?.[0]?.opening_3s || '',
          },
          summary: `诊断完成（健康分 ${diag.health_score}/100 · 瓶颈 ${diag.bottleneck_stage} · 0 元算力）`,
        }
        this._pulse('diagnostic', 'done', stepResult.summary, { run_id: runId })
      } else if (seatId === 'atelier') {
        this._pulse('atelier', 'working', `正在产出「${topic.slice(0, 18)}」3:4 差异化试跑首篇 (Gate 2)...`, { run_id: runId })
        await pause()
        const batch = await generateAtelierBatch(
          this.db,
          {
            topic,
            count: Number(options.card_count || 4),
            platform_target: 'xiaohongshu',
            render_mode: options.render_mode || 'template_card',
            skip_image: options.render_mode ? false : true,
            skip_magpie: Boolean(options.fast_mode),
            execution_context: options.execution_context || 'auto_batch',
          },
          { sseBus: this.sseBus, config: this.config, vault: this.vault, fetchFn: this.fetchFn },
        )
        sharedCtx.pilotBatch = batch
        stepResult = {
          agent_id: 'atelier',
          status: 'done',
          output: {
            batch_id: batch.batch_id,
            pilot_card_id: batch.pilot_card.id,
            gate2_status: batch.gate2_status,
            total_planned: batch.total_planned,
            allow_paid_fallback: false,
          },
          summary: `已产出第 1/${batch.total_planned} 篇 3:4 去重试跑卡，等待 Gate 2 主理人批准`,
        }
        this._pulse('atelier', 'done', stepResult.summary, { run_id: runId })
      } else if (seatId === 'sentinel') {
        this._pulse('sentinel', 'working', '正在执行合规敏感词、知乎维护窗与草稿箱硬锁复核...', { run_id: runId })
        await pause()
        const checkBody = sharedCtx.diagnosticReport?.hooks?.[0]?.opening_3s || `${topic} 零依赖开源工具实操复盘`
        const preflight = await preflightContent(this.registry, {
          platform: platform === 'douyin' ? 'zhihu' : platform,
          title: topic,
          body: `${checkBody}\n通过官方 CLI 与三源数据摄取，完整复盘前 3 秒留存与中段节奏断层，并严格遵循纯草稿箱预填策略保护主号安全。`,
          tags: ['抖音复盘', '开源工具', 'AI运营'],
          use_ai: false,
        })
        sharedCtx.preflightReport = preflight
        stepResult = {
          agent_id: 'sentinel',
          status: 'done',
          output: {
            passed: preflight.passed,
            warnings_count: preflight.warnings.length,
            blockers_count: preflight.blockers.length,
            safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
            preview_gate_token: preflight.preview_gate_token,
            maintenance_window: preflight.maintenance_window || null,
          },
          summary: `合规审查${preflight.passed ? '通过' : '发现阻断'}（${preflight.warnings.length} 条提示 · 硬锁 draft_only）`,
        }
        this._pulse('sentinel', 'done', stepResult.summary, { run_id: runId })
      } else if (seatId === 'dispatch') {
        this._pulse('dispatch', 'working', '正在生成多平台一鱼多吃文案与草稿箱预填包...', { run_id: runId })
        await pause()
        const variants = reshapeForPlatforms({
          title: topic,
          body: sharedCtx.diagnosticReport?.summary || '三源抖音留存复盘与知乎网盘协同闭环实战。',
          tags: ['禾杨推流工坊', '抖音CLI', '开源工具', '网盘拉新'],
        })
        sharedCtx.variants = variants
        const relaySummary = this.relayService ? this.relayService.listClients() : { online_count: 0 }
        stepResult = {
          agent_id: 'dispatch',
          status: 'done',
          output: {
            platforms_prepared: Object.keys(variants),
            preview_gate_token: sharedCtx.preflightReport?.preview_gate_token || '',
            relay_online_windows: relaySummary.online_count,
            safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
          },
          summary: `已重塑 5 端原生文案（在线 MV3 窗口 ${relaySummary.online_count} · 强锁草稿箱）`,
        }
        this._pulse('dispatch', 'done', stepResult.summary, { run_id: runId })
      } else if (seatId === 'synergy') {
        this._pulse('synergy', 'working', '正在探测《禾杨云盘工坊 :43120》并生成安全口令与归因引导...', { run_id: runId })
        await pause()
        const panRes = await fetchPanPackages({ config: this.config, fetchFn: this.fetchFn, timeoutMs: 1500 })
        const topPkg = panRes.packages[0] || null
        const guideCard = generateSafeGuideCard(
          {
            package_id: topPkg?.id || '',
            package_title: topPkg?.title || topic,
          },
          { config: this.config, db: this.db },
        )
        sharedCtx.panPackage = topPkg
        sharedCtx.guideCard = guideCard
        stepResult = {
          agent_id: 'synergy',
          status: 'done',
          output: {
            pan_online: panRes.online,
            pan_source: panRes.source,
            selected_package: topPkg ? { id: topPkg.id, title: topPkg.title, size_text: topPkg.size_text } : null,
            quark_keyword: guideCard.quark_keyword,
            so_url: guideCard.so_url,
          },
          summary: `云盘协同就绪（${panRes.online ? '实时连入 :43120' : '离线演示降级'} · 夸克搜词「${guideCard.quark_keyword}」）`,
        }
        this._pulse('synergy', 'done', stepResult.summary, { run_id: runId })
      }

      if (stepResult) {
        steps.push(stepResult)
        if (nextSeatId) {
          this._handoff(seatId, nextSeatId, stepResult.summary, stepResult.output)
        }
      }
    }

    const finishedAt = nowIso()
    const summaryText = `已完成 ${steps.length} 席 AI Agent 实战协同（主题：${topic.slice(0, 26)}，0 付费算力回退，纯草稿箱锁止）`

    this.db.prepare(`
      UPDATE agent_runs SET status = 'completed', steps_json = ?, summary = ?, finished_at = ?
      WHERE id = ?
    `).run(JSON.stringify(steps), summaryText, finishedAt, runId)

    this.sseBus.emit('metric_update', {
      domain: 'agents',
      run_id: runId,
      steps_completed: steps.length,
      summary: summaryText,
    })

    return {
      run_id: runId,
      agent_target: requestedTarget,
      topic,
      status: 'completed',
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      summary: summaryText,
      started_at: startedAt,
      finished_at: finishedAt,
      steps,
    }
  }
}
