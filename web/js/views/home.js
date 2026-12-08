/**
 * 页 1 · 工作台（V5.0 一屏紧凑高定版 · 锁定 1440×900 scrollHeight <= 920px）
 * - 精炼双栏 Hero + 5 重高燃 3D 声画光波场舞台
 * - 4 格核心 KPI 横条（若含演示样例则在右上清晰标注「含演示样例」胶囊 + 一键「清空演示数据」）
 * - 今日增长 4 步接力流（01 复盘抓钩子 → 02 AI 视觉制片 → 03 多端分发与挂链 → 04 评论线索收割）
 * - 底部「今日运营巡检 ⇄ 近期创作动态」合并紧凑双态卡
 */

import { api } from '../api.js'
import { iconSvg } from '../icons.js'
import { getActiveAiDisplay, store, syncUrlState } from '../store.js'
import { esc, fmtCount, fmtPct, formatEventSummary, showToast } from '../ui.js'
import { LuminaWavefieldStage } from '../wavefield-stage.js'

let activeStage = null

export function unmountHomeStage() {
  if (activeStage) {
    activeStage.destroy()
    activeStage = null
  }
}

export function pulseHomeStage(pulse) {
  if (activeStage) {
    activeStage.triggerPulse(pulse)
  }
}

export function syncHomeStageMotion() {
  if (activeStage) {
    activeStage.syncMotionMode()
    activeStage.renderFrame()
  }
}

export function renderHomeView(host, ctx) {
  unmountHomeStage()

  const ov = store.overview || {}
  const kpis = ov.kpis || {}
  const sentinels = ov.sentinels || {}
  const zhihuWin = sentinels.zhihu_maintenance || {}
  const inZhihuMaint = Boolean(zhihuWin.in_maintenance_window ?? zhihuWin.in_maintenance)
  const youbaoPending = Number(sentinels.youbao_backfills?.pending_count || 0)
  const panSyn = sentinels.pan_synergy || {}
  const ai = getActiveAiDisplay()
  const hasDemo = Boolean(ov.has_demo_data)

  const recentFeed = (ov.recent_events || [])
    .map(formatEventSummary)
    .filter(Boolean)
    .slice(0, 4)

  const bottomTab = store.homeBottomTab === 'feed' ? 'feed' : 'sentinel'
  const trackedVideos = Number(kpis.douyin_videos_tracked || 0)
  const atelierCards = Number(kpis.atelier_cards_count || 0)
  const pendingGate2 = Number(kpis.pending_gate2_count || 0)
  const publishJobs = Number(kpis.publish_jobs_count || 0)
  const highIntentLeads = Number(kpis.high_intent_leads_count || 0)
  const totalCardsAndJobs = atelierCards + publishJobs

  host.innerHTML = `
    <div class="section-stack view-fade" style="gap:11px;">
      <!-- 精炼双栏 Hero + 5 重高燃 3D 声画光波场 -->
      <section class="editorial-hero" aria-label="今日创作台">
        <div class="hero-copy-card home-hero-tight">
          <div>
            <span class="hero-eyebrow">光影编辑室 · 创作者工作台</span>
            <h2 class="hero-headline">今日增长工作台</h2>
            <p class="hero-lead">
              从抖音留存抓钩子、AI 视觉制片、多端草稿与网盘挂链，到高意向评论收割，一条龙流转且全流程仅存草稿护号。
            </p>
          </div>

          <div class="hero-cta-row">
            <button type="button" class="btn btn-primary btn-sm" data-go-tab="douyin">
              <span class="btn-icon">${iconSvg('pulse', 14)}</span>
              <span>复盘抓钩子</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-go-tab="create">
              <span class="btn-icon">${iconSvg('frame', 14)}</span>
              <span>AI 视觉制片</span>
            </button>
            <button type="button" class="btn btn-soft btn-sm" id="home-open-copilot-btn">
              <span class="btn-icon">${iconSvg('spark', 14)}</span>
              <span>呼出 AI 副驾</span>
            </button>
          </div>

          <div class="hero-meta-strip">
            <span class="hero-meta-item" style="min-width:0;max-width:240px;">
              <span class="hero-meta-dot"></span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">主模型：<strong>${esc(ai.model)}</strong></span>
            </span>
            <span class="hero-meta-item">
              <span class="hero-meta-dot is-bronze"></span>
              <span>仅存草稿护号</span>
            </span>
            <span class="hero-meta-item">
              <span>云盘：${panSyn.online ? `已直连 ${panSyn.packages_count || 0} 包` : `演示 ${panSyn.packages_count || 2} 包`}</span>
            </span>
          </div>
        </div>

        <div class="wavefield-card home-wavefield-tight" aria-label="声画光波场动态舞台" title="移动鼠标激起 3D 波纹，点击画布释放声波冲击光环">
          <canvas class="wavefield-canvas" id="lumina-wavefield-canvas"></canvas>
          <div class="wavefield-hud-top">
            <span class="wavefield-tag">声画光波场 · LUMINA WAVEFIELD</span>
            <span class="wavefield-metric-pill" id="wavefield-stage-mode">待命巡航</span>
          </div>
          <div class="wavefield-hud-bottom">
            <div class="wavefield-status">
              <span class="wavefield-status-dot"></span>
              <span class="wavefield-status-text" id="wavefield-status-text">${esc(store.lastPulse.label)}</span>
            </div>
            <span class="wavefield-metric-pill tabular-nums">星桥在线 ${kpis.relay_online_windows || 0}</span>
          </div>
        </div>
      </section>

      <!-- 核心运营数据区（含演示样例提示与一键清空） -->
      <section aria-label="核心运营数据">
        ${hasDemo
          ? `<div class="home-kpi-bar">
              <span class="home-kpi-bar-title">核心运营指标</span>
              <div class="home-demo-strip">
                <span class="badge badge-warn">含演示样例</span>
                <button type="button" class="btn btn-ghost btn-xs" id="home-clear-demo-btn">
                  <span class="btn-icon">${iconSvg('trash', 11)}</span>
                  <span>清空演示数据</span>
                </button>
              </div>
            </div>`
          : ''}
        <div class="grid-4">
          <article class="kpi-card">
            <div class="kpi-label">
              <span>抖音追踪总播放</span>
              <span class="badge">${trackedVideos} 条</span>
            </div>
            <div class="kpi-value tabular-nums" data-count-to="${Number(kpis.douyin_total_views || 0)}" data-count-fmt="count">${fmtCount(kpis.douyin_total_views || 0)}</div>
            <div class="kpi-foot">平均赞播比 ${fmtPct(kpis.avg_like_view_ratio || 0)}</div>
          </article>

          <article class="kpi-card">
            <div class="kpi-label">
              <span>平均 2 秒跳出率</span>
              <span class="badge ${(kpis.avg_drop_2s_rate || 0) <= 35 ? 'badge-ok' : 'badge-warn'}">${(kpis.avg_drop_2s_rate || 0) <= 35 ? '健康' : '需优化'}</span>
            </div>
            <div class="kpi-value tabular-nums" data-count-to="${Number(kpis.avg_drop_2s_rate || 0)}" data-count-fmt="pct">${fmtPct(kpis.avg_drop_2s_rate || 0)}</div>
            <div class="kpi-foot">5 秒留存 ${fmtPct(kpis.avg_stay_5s_rate || 0)}（参考 ≥45%）</div>
          </article>

          <article class="kpi-card">
            <div class="kpi-label">
              <span>已制视觉卡与草稿</span>
              <span class="badge badge-bronze">纯草稿安全</span>
            </div>
            <div class="kpi-value tabular-nums" data-count-to="${totalCardsAndJobs}" data-count-fmt="int">${totalCardsAndJobs}</div>
            <div class="kpi-foot">成片 ${atelierCards} 张 · 草稿 ${publishJobs} 笔</div>
          </article>

          <article class="kpi-card">
            <div class="kpi-label">
              <span>网盘转存与预估收益</span>
              <span class="badge badge-accent">高转存闭环</span>
            </div>
            <div class="kpi-value tabular-nums" data-count-to="${Number(kpis.synergy_revenue_cny || 0)}" data-count-fmt="cny">¥${Number(kpis.synergy_revenue_cny || 0).toFixed(0)}</div>
            <div class="kpi-foot">转存 ${kpis.synergy_transfers || 0} 次 · 高意向评论 ${highIntentLeads} 条</div>
          </article>
        </div>
      </section>

      <!-- 今日增长 4 步接力流 -->
      <section aria-label="今日增长 4 步接力流">
        <div class="grid-4 relay-flow-grid">
          <button type="button" class="action-step-card relay-step-card" data-go-tab="douyin">
            <div class="relay-step-head">
              <span class="step-index">01 · 复盘抓钩子</span>
              <span class="badge ${trackedVideos > 0 ? 'badge-ok' : ''}">${trackedVideos > 0 ? `${trackedVideos} 条在轨` : '待导入'}</span>
            </div>
            <span class="step-title">揪出 2 秒流失卡点</span>
            <span class="step-desc">导入抖音数据或下载标准模板，AI 定制 3 版高留存前 3 秒开头。</span>
            <span class="step-link">进入复盘诊室 ${iconSvg('arrowRight', 12)}</span>
          </button>

          <button type="button" class="action-step-card relay-step-card" data-go-tab="create">
            <div class="relay-step-head">
              <span class="step-index">02 · AI 视觉制片</span>
              <span class="badge ${pendingGate2 > 0 ? 'badge-warn' : atelierCards > 0 ? 'badge-ok' : ''}">${pendingGate2 > 0 ? `${pendingGate2} 批待批产` : atelierCards > 0 ? `已产 ${atelierCards} 张` : '待出片'}</span>
            </div>
            <span class="step-title">先试跑再异步批产</span>
            <span class="step-desc">3 模式高清出图不超时，勾选 1~6 张套图一键打包送分发。</span>
            <span class="step-link">进入视觉制片 ${iconSvg('arrowRight', 12)}</span>
          </button>

          <button type="button" class="action-step-card relay-step-card" data-go-publish="draft">
            <div class="relay-step-head">
              <span class="step-index">03 · 多端分发与挂链</span>
              <span class="badge ${publishJobs > 0 ? 'badge-ok' : 'badge-bronze'}">${publishJobs > 0 ? `已存 ${publishJobs} 笔` : `云盘 ${panSyn.packages_count || 0} 包`}</span>
            </div>
            <span class="step-title">5 平台改写 + 网盘口令</span>
            <span class="step-desc">原生语感改写精准推草稿箱，搭配 ≥10GB 大包防屏蔽口令与知乎防漏单。</span>
            <span class="step-link">进入分发中枢 ${iconSvg('arrowRight', 12)}</span>
          </button>

          <button type="button" class="action-step-card relay-step-card" data-go-publish="leads">
            <div class="relay-step-head">
              <span class="step-index">04 · 评论线索收割</span>
              <span class="badge ${highIntentLeads > 0 ? 'badge-accent' : ''}">${highIntentLeads > 0 ? `${highIntentLeads} 条高意向` : '待同步'}</span>
            </div>
            <span class="step-title">AI 定制防折叠回复</span>
            <span class="step-desc">自动识别求资源、问工具、商单评论，生成 3 版自然口语安全回复。</span>
            <span class="step-link">去收割评论线索 ${iconSvg('arrowRight', 12)}</span>
          </button>
        </div>
      </section>

      <!-- 底部合并紧凑双态卡：今日运营巡检 ⇄ 近期创作动态 -->
      <section class="card card-compact">
        <div class="card-head" style="margin-bottom:8px;align-items:center;">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <div class="seg-control seg-control-sm" role="tablist" aria-label="底部摘要切换">
              <button type="button" class="seg-btn ${bottomTab === 'sentinel' ? 'is-active' : ''}" data-home-bottom="sentinel">今日运营巡检</button>
              <button type="button" class="seg-btn ${bottomTab === 'feed' ? 'is-active' : ''}" data-home-bottom="feed">近期创作动态 (${recentFeed.length})</button>
            </div>
            <span class="subtle-text" style="font-size:11.5px;">
              ${bottomTab === 'sentinel' ? '知乎维护时段、右豹 2h 回填与云盘协同实时守望' : '工作台各环节近期流转记录'}
            </span>
          </div>

          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn btn-ghost btn-xs" id="home-refresh-btn">
              <span class="btn-icon">${iconSvg('refresh', 12)}</span>
              <span>刷新</span>
            </button>
            <button type="button" class="btn btn-ghost btn-xs" data-go-tab="settings">模型与设置</button>
          </div>
        </div>

        ${bottomTab === 'sentinel'
          ? `<div class="grid-3" style="gap:9px;">
              <div class="clean-list-row" style="padding:8px 11px;">
                <div style="min-width:0;">
                  <div class="clean-list-title">知乎发布时段 · ${esc(zhihuWin.shanghai_time || '--:--')}</div>
                  <div class="clean-list-sub">${inZhihuMaint ? '凌晨维护窗，建议先存草稿' : '当前处于正常活跃发布窗口'}</div>
                </div>
                <span class="badge ${inZhihuMaint ? 'badge-warn' : 'badge-ok'}">${inZhihuMaint ? '维护窗' : '可发布'}</span>
              </div>

              <div class="clean-list-row" style="padding:8px 11px;">
                <div style="min-width:0;">
                  <div class="clean-list-title">右豹 2 小时防漏单回填</div>
                  <div class="clean-list-sub">${youbaoPending > 0 ? `${youbaoPending} 篇知乎推文待补填链接` : '暂无超时未回填的知乎任务'}</div>
                </div>
                <span class="badge ${youbaoPending > 0 ? 'badge-warn' : 'badge-ok'}">${youbaoPending > 0 ? `待处理 ${youbaoPending}` : '已清零'}</span>
              </div>

              <div class="clean-list-row" style="padding:8px 11px;">
                <div style="min-width:0;">
                  <div class="clean-list-title">本机云盘工坊协同</div>
                  <div class="clean-list-sub">${panSyn.online ? `实时直连 ${panSyn.packages_count || 0} 个精选合集` : '已备好演示大包随时配口令'}</div>
                </div>
                <span class="badge ${panSyn.online ? 'badge-ok' : 'badge-bronze'}">${panSyn.online ? '实时在线' : '演示模式'}</span>
              </div>
            </div>`
          : recentFeed.length > 0
            ? `<div class="grid-2" style="gap:8px;">
                ${recentFeed
                  .map(
                    (item) => `
                    <div class="clean-list-row" style="padding:8px 11px;">
                      <div class="clean-list-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(item.title)}</div>
                      <span class="subtle-text tabular-nums" style="font-size:11px;white-space:nowrap;">${esc(item.time)}</span>
                    </div>`,
                  )
                  .join('')}
              </div>`
            : `<div class="callout-banner" style="padding:8px 11px;">今天还没有新的流转记录。点上方「01 复盘抓钩子」或按 Ctrl+K 呼出 AI 副驾即可开始。</div>`}
      </section>
    </div>
  `

  // 挂载高燃 5 重动效 60fps 声画光波场舞台
  const canvas = document.getElementById('lumina-wavefield-canvas')
  const statusTextEl = document.getElementById('wavefield-status-text')
  const modeEl = document.getElementById('wavefield-stage-mode')
  if (canvas) {
    activeStage = new LuminaWavefieldStage(canvas, { statusTextEl, metricEl: modeEl })
  }

  host.querySelectorAll('[data-go-tab]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigateTab(btn.dataset.goTab))
  })

  host.querySelectorAll('[data-go-publish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.goPublish
      store.publishMainTab = 'draft'
      if (target === 'leads' && (store.commentLeads || []).length === 0) {
        store.publishSub = 'editor'
      }
      syncUrlState()
      ctx.navigateTab('publish')
    })
  })

  host.querySelectorAll('[data-home-bottom]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.homeBottomTab = btn.dataset.homeBottom
      renderHomeView(host, ctx)
      ctx.enhanceMotion?.()
    })
  })

  document.getElementById('home-open-copilot-btn')?.addEventListener('click', () => ctx.openCopilot(true))
  document.getElementById('home-refresh-btn')?.addEventListener('click', () => ctx.reloadCurrentTab({ force: true }))

  document.getElementById('home-clear-demo-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('home-clear-demo-btn')
    if (btn) {
      btn.disabled = true
      btn.textContent = '清空中…'
    }
    try {
      await api.clearDemoData()
      store.douyin = null
      store.douyinDiagnostic = null
      store.douyinSelectedId = ''
      store.commentLeads = []
      store.publishJobs = []
      store.overview = await api.getOverview()
      showToast('已清空全部演示样例数据，你的模型配置与真实账号不受影响', 'ok')
      renderHomeView(host, ctx)
      ctx.enhanceMotion?.()
    } catch (err) {
      showToast(`清空演示数据失败：${err.message}`, 'danger')
      if (btn) {
        btn.disabled = false
        btn.textContent = '清空演示数据'
      }
    }
  })
}
