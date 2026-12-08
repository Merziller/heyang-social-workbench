/**
 * 页 2 · 复盘（抖音留存诊室 V5.0 · 锁定 1440×900 scrollHeight <= 920px）
 * - 顶部紧凑操作条：拖入 CSV/JSON + 真实抖音账号归属下拉 + 「模板与导出指引」轻弹窗 + 体验示例 + AI 留存诊断
 * - 样例数据清晰标出「演示样例」徽章与「清空样例」快捷入口
 * - 主视口紧凑 3 子页签：曲线与 AI 诊断 | 3 版前 3 秒钩子 | 作品数据明细
 */

import { api } from '../api.js'
import { renderRetentionCurveSvg, renderTrafficPoolsSvg } from '../charts.js'
import { iconSvg } from '../icons.js'
import { store, syncUrlState } from '../store.js'
import { copyText, esc, fmtCount, fmtPct, fmtTime, showToast } from '../ui.js'

function sortItems(items, mode) {
  const list = [...(items || [])]
  if (mode === 'drop2s') {
    list.sort((a, b) => Number(b.drop_2s_rate || 0) - Number(a.drop_2s_rate || 0))
  } else if (mode === 'views') {
    list.sort((a, b) => Number(b.views || 0) - Number(a.views || 0))
  } else {
    list.sort((a, b) => String(b.publish_time || b.updated_at || '').localeCompare(String(a.publish_time || a.updated_at || '')))
  }
  return list
}

function resolveDiagProviderLabel(diag) {
  if (!diag) return '等待诊断'
  if (diag.provider_name) {
    return `${diag.provider_name}${diag.model ? ` · ${diag.model}` : ''}`
  }
  if (diag.engine === 'magpie_free') return `本机 Magpie · ${diag.model || '免费文本池'}`
  if (diag.engine === 'ai_provider') return `AI 模型 · ${diag.model || '已选模型'}`
  return '本地规则引擎'
}

function isSampleMetricItem(item) {
  if (!item) return false
  const src = String(item.source_type || '').toLowerCase()
  return Boolean(item.is_demo || src === 'sample' || src === 'demo' || src === 'demo_sample')
}

export function renderDouyinView(host, ctx) {
  const data = store.douyin || { total_videos: 0, summary: {}, traffic_pools: [], items: [], latest_diagnostics: [], has_demo_data: false }
  const summary = data.summary || {}
  const sorted = sortItems(data.items || [], store.douyinSortMode)
  const hasDemo = Boolean(data.has_demo_data || sorted.some(isSampleMetricItem))

  const douyinAccounts = (store.accounts || []).filter((a) => String(a.platform || '').toLowerCase() === 'douyin')
  if (douyinAccounts.length > 0 && store.douyinImportAccountId && !douyinAccounts.some((a) => a.id === store.douyinImportAccountId)) {
    store.douyinImportAccountId = ''
  }

  const selectedMetric = sorted.find((it) => it.id === store.douyinSelectedId) || sorted[0] || null
  if (selectedMetric && !store.douyinSelectedId) {
    store.douyinSelectedId = selectedMetric.id
  }

  const activeDiag = store.douyinDiagnostic || data.latest_diagnostics?.[0] || null
  const sub = ['diag', 'hooks', 'table'].includes(store.douyinSub) ? store.douyinSub : 'diag'
  const chartMode = store.douyinChartMode === 'pools' ? 'pools' : 'curve'

  const accountNameById = new Map(douyinAccounts.map((a) => [a.id, a.display_name || a.handle || a.platform_uid]))

  host.innerHTML = `
    <div class="section-stack view-fade" style="gap:11px;">
      <!-- 顶部紧凑操作条 -->
      <section class="card toolbar-card">
        <div class="toolbar-group">
          <label class="dropzone-inline" id="dy-dropzone">
            <span class="btn-icon">${iconSvg('upload', 14)}</span>
            <span>拖入或选择抖音数据（CSV / JSON）</span>
            <input type="file" id="dy-file-input" accept=".csv,.json,.txt" />
          </label>
          ${douyinAccounts.length > 0
            ? `<select class="select" id="dy-import-acc-sel" style="width:152px;height:31px;font-size:12px;" aria-label="导入归属抖音账号" title="导入数据将归属到此抖音账号">
                <option value="">归属：全部/未指定</option>
                ${douyinAccounts
                  .map(
                    (a) =>
                      `<option value="${esc(a.id)}" ${store.douyinImportAccountId === a.id ? 'selected' : ''}>${esc(a.display_name || a.handle || a.platform_uid)}</option>`,
                  )
                  .join('')}
              </select>`
            : ''}
          <button type="button" class="btn btn-soft btn-sm" id="dy-guide-btn">
            <span class="btn-icon">${iconSvg('book', 13)}</span>
            <span>模板与导出指引</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="dy-sample-btn">体验示例</button>
        </div>

        <div class="toolbar-group">
          ${hasDemo
            ? `<span class="badge badge-warn">演示样例</span>
               <button type="button" class="btn btn-ghost btn-xs" id="dy-clear-demo-btn">清空样例</button>`
            : ''}
          <select class="select" id="dy-pick-mode" style="width:144px;height:31px;font-size:12px;" aria-label="诊断目标选择">
            <option value="selected" ${selectedMetric ? 'selected' : ''}>诊断当前选中作品</option>
            <option value="latest">复盘最近一条作品</option>
            <option value="worst_2s">排查 2 秒跳出最高</option>
          </select>
          <button type="button" class="btn btn-primary btn-sm" id="dy-diagnose-btn">
            <span class="btn-icon">${iconSvg('spark', 13)}</span>
            <span>AI 留存诊断</span>
          </button>
        </div>
      </section>

      <!-- 4 格精悍指标条 -->
      <section class="grid-4">
        <article class="kpi-card">
          <div class="kpi-label">
            <span>2 秒跳出率</span>
            <span class="badge ${(summary.avg_drop_2s_rate || 0) <= 35 ? 'badge-ok' : 'badge-danger'}">${(summary.avg_drop_2s_rate || 0) <= 35 ? '达标' : '偏高'}</span>
          </div>
          <div class="kpi-value tabular-nums" data-count-to="${Number(summary.avg_drop_2s_rate || 0)}" data-count-fmt="pct">${fmtPct(summary.avg_drop_2s_rate || 0)}</div>
          <div class="kpi-foot">健康线 ≤ 35%（越低越稳）</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-label">
            <span>5 秒留存率</span>
            <span class="badge ${(summary.avg_stay_5s_rate || 0) >= 45 ? 'badge-ok' : 'badge-warn'}">${(summary.avg_stay_5s_rate || 0) >= 45 ? '健康' : '待拉升'}</span>
          </div>
          <div class="kpi-value tabular-nums" data-count-to="${Number(summary.avg_stay_5s_rate || 0)}" data-count-fmt="pct">${fmtPct(summary.avg_stay_5s_rate || 0)}</div>
          <div class="kpi-foot">优质参考 ≥ 45%</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-label">
            <span>完整完播率</span>
            <span class="badge">${data.total_videos || 0} 条追踪</span>
          </div>
          <div class="kpi-value tabular-nums" data-count-to="${Number(summary.avg_completion_rate || 0)}" data-count-fmt="pct">${fmtPct(summary.avg_completion_rate || 0)}</div>
          <div class="kpi-foot">累计播放 ${fmtCount(summary.total_views || 0)}</div>
        </article>

        <article class="kpi-card">
          <div class="kpi-label">
            <span>赞播比</span>
            <span class="badge ${(summary.avg_like_view_ratio || 0) >= 3 ? 'badge-accent' : ''}">${(summary.avg_like_view_ratio || 0) >= 5 ? '爆款潜质' : (summary.avg_like_view_ratio || 0) >= 3 ? '优质' : '常规'}</span>
          </div>
          <div class="kpi-value tabular-nums" data-count-to="${Number(summary.avg_like_view_ratio || 0)}" data-count-fmt="pct">${fmtPct(summary.avg_like_view_ratio || 0)}</div>
          <div class="kpi-foot">评播比 ${fmtPct(summary.avg_comment_view_ratio || 0, 2)} · 分享 ${fmtCount(summary.total_shares || 0)}</div>
        </article>
      </section>

      <!-- 主视口紧凑 3 子页签切换条 -->
      <div class="subnav-bar">
        <div class="seg-control" role="tablist" aria-label="抖音诊室子视角">
          <button type="button" class="seg-btn ${sub === 'diag' ? 'is-active' : ''}" data-dy-sub="diag">曲线与 AI 诊断</button>
          <button type="button" class="seg-btn ${sub === 'hooks' ? 'is-active' : ''}" data-dy-sub="hooks">3 版前 3 秒钩子</button>
          <button type="button" class="seg-btn ${sub === 'table' ? 'is-active' : ''}" data-dy-sub="table">作品数据明细 (${sorted.length})</button>
        </div>

        ${sorted.length > 0
          ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="subtle-text" style="font-size:12px;">当前作品：</span>
              <select class="select" id="dy-quick-work-sel" style="width:240px;height:31px;font-size:12px;" aria-label="切换当前分析作品">
                ${sorted
                  .slice(0, 20)
                  .map(
                    (it) =>
                      `<option value="${esc(it.id)}" ${selectedMetric?.id === it.id ? 'selected' : ''}>${isSampleMetricItem(it) ? '[样例] ' : ''}${esc(it.title.slice(0, 22))} (${fmtPct(it.drop_2s_rate, 0)} 跳出)</option>`,
                  )
                  .join('')}
              </select>
            </div>`
          : ''}
      </div>

      ${sub === 'diag'
        ? renderDiagSubView(selectedMetric, data, activeDiag, chartMode)
        : sub === 'hooks'
          ? renderHooksSubView(activeDiag)
          : renderTableSubView(sorted, selectedMetric, accountNameById)}
    </div>

    <!-- 轻弹窗：抖音标准 CSV 模板下载与 3 步小白导出指引 -->
    <div class="press-modal-overlay ${store.douyinGuideModalOpen ? 'is-open' : ''}" id="dy-guide-modal-overlay" aria-hidden="${store.douyinGuideModalOpen ? 'false' : 'true'}">
      <div class="press-modal" role="dialog" aria-modal="true" aria-labelledby="dy-guide-modal-title" style="width:min(540px, 100%);">
        <header class="press-modal-head">
          <div>
            <h3 class="card-title" id="dy-guide-modal-title">抖音留存数据 · 标准模板与 3 步导出指引</h3>
            <p class="card-desc">小白零门槛：直接下载中文表头模板填入，或从抖音创作者后台导出表格拖入即可</p>
          </div>
          <button type="button" class="ghost-icon-btn" id="dy-guide-close-btn" aria-label="关闭弹窗">${iconSvg('close', 14)}</button>
        </header>
        <div class="press-modal-body">
          <div class="section-stack" style="gap:11px;">
            <div class="callout-banner is-accent" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <div>
                <strong>标准中文抖音留存 CSV 模板</strong>
                <div class="subtle-text" style="font-size:11.5px;margin-top:2px;">内置标准中文表头（作品标题、播放量、2秒跳出率、5秒留存率、完播率、点赞、评论等），用 Excel 或 WPS 直接打开填写。</div>
              </div>
              <a
                class="btn btn-primary btn-sm"
                href="${api.getDouyinCsvTemplateUrl()}"
                download="douyin-retention-template.csv"
                id="dy-download-template-btn"
              >
                <span class="btn-icon">${iconSvg('download', 13)}</span>
                <span>下载标准 CSV 模板</span>
              </a>
            </div>

            <div class="clean-list">
              <div class="clean-list-row" style="align-items:flex-start;">
                <span class="badge badge-bronze" style="flex-shrink:0;">第 1 步</span>
                <div style="flex:1;min-width:0;">
                  <div class="clean-list-title">打开抖音创作者服务平台</div>
                  <div class="clean-list-sub">在电脑浏览器登录抖音创作者中心，左侧进入「数据中心 → 作品数据」，选择近 7 天或近 30 天作品。</div>
                </div>
              </div>
              <div class="clean-list-row" style="align-items:flex-start;">
                <span class="badge badge-bronze" style="flex-shrink:0;">第 2 步</span>
                <div style="flex:1;min-width:0;">
                  <div class="clean-list-title">导出作品表格或对照模板抄入关键留存</div>
                  <div class="clean-list-sub">点击右上角「导出数据」得到 CSV/表格；若个别字段未导出，可打开上方标准 CSV 模板补填 2 秒跳出率与 5 秒留存率。</div>
                </div>
              </div>
              <div class="clean-list-row" style="align-items:flex-start;">
                <span class="badge badge-bronze" style="flex-shrink:0;">第 3 步</span>
                <div style="flex:1;min-width:0;">
                  <div class="clean-list-title">拖入本页立即绘曲线并 AI 诊断前 3 秒钩子</div>
                  <div class="clean-list-sub">若已在「设置 → 账号与站点」绑定真实抖音号，导入前先选归属账号，数据自动归档至对应主页。</div>
                </div>
              </div>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;border-top:1px solid var(--border);">
              <button type="button" class="btn btn-ghost btn-sm" id="dy-guide-goto-acc-btn">去设置绑定抖音主页 →</button>
              <button type="button" class="btn btn-secondary btn-sm" id="dy-guide-ok-btn">我知道了</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `

  bindDouyinEvents(host, ctx, selectedMetric, activeDiag)
}

function renderDiagSubView(selectedMetric, data, activeDiag, chartMode) {
  const previewHooks = (activeDiag?.hooks || []).slice(0, 2)

  return `
    <section class="split-asymmetric">
      <!-- 左栏：曲线 ⇄ 流量池阶梯紧凑视图 -->
      <article class="card">
        <div class="card-head" style="align-items:center;">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <h3 class="card-title">${chartMode === 'curve' ? '观众逐秒衰减曲线' : '流量池阶梯分布'}</h3>
              ${isSampleMetricItem(selectedMetric) ? '<span class="badge badge-warn" style="height:19px;font-size:10px;">演示样例</span>' : ''}
            </div>
            <p class="card-desc" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:340px;">
              ${selectedMetric ? `《${esc(selectedMetric.title)}》` : '导入真实数据或点击体验示例后查看逐秒留存'}
            </p>
          </div>
          <div class="seg-control seg-control-sm" role="tablist" aria-label="图表切换">
            <button type="button" class="seg-btn ${chartMode === 'curve' ? 'is-active' : ''}" data-dy-chart="curve">衰减曲线</button>
            <button type="button" class="seg-btn ${chartMode === 'pools' ? 'is-active' : ''}" data-dy-chart="pools">流量池</button>
          </div>
        </div>

        <div class="svg-chart-wrap">
          ${chartMode === 'curve' ? renderRetentionCurveSvg(selectedMetric) : renderTrafficPoolsSvg(data.traffic_pools)}
        </div>

        ${selectedMetric
          ? `<div class="mini-metrics-strip">
              <div class="mini-metric-cell">
                <div class="mini-metric-label">流量池层级</div>
                <div class="mini-metric-val">${esc(selectedMetric.traffic_pool)}</div>
              </div>
              <div class="mini-metric-cell">
                <div class="mini-metric-label">总播放</div>
                <div class="mini-metric-val tabular-nums">${fmtCount(selectedMetric.views)}</div>
              </div>
              <div class="mini-metric-cell">
                <div class="mini-metric-label">2 秒跳出</div>
                <div class="mini-metric-val tabular-nums" style="color:${selectedMetric.drop_2s_rate <= 35 ? 'var(--ok)' : 'var(--danger)'};">${fmtPct(selectedMetric.drop_2s_rate)}</div>
              </div>
              <div class="mini-metric-cell">
                <div class="mini-metric-label">5 秒留存</div>
                <div class="mini-metric-val tabular-nums">${fmtPct(selectedMetric.stay_5s_rate)}</div>
              </div>
            </div>`
          : ''}
      </article>

      <!-- 右栏：AI 健康分、核心结论与一键切看 3 版钩子 -->
      <article class="card">
        <div class="card-head" style="align-items:center;">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="diag-score-ring">
              <span class="diag-score-num tabular-nums">${activeDiag ? activeDiag.health_score : '--'}</span>
              <span class="diag-score-unit">健康分</span>
            </div>
            <div>
              <h3 class="card-title">AI 留存诊断结论</h3>
              <p class="card-desc">${activeDiag?.metric_title ? `《${esc(activeDiag.metric_title.slice(0, 22))}》` : '直击前 2 秒跳出卡点'}</p>
            </div>
          </div>
          <span class="badge badge-accent" id="dy-diag-engine-badge">${esc(resolveDiagProviderLabel(activeDiag))}</span>
        </div>

        ${activeDiag
          ? `<div class="section-stack" style="gap:10px;">
              <div class="callout-banner is-accent">
                <strong>核心结论：</strong>${esc(activeDiag.summary)}
              </div>

              ${previewHooks.length > 0
                ? `<div class="clean-list">
                    ${previewHooks
                      .map(
                        (h, idx) => `
                        <div class="clean-list-row" style="align-items:flex-start;">
                          <div style="min-width:0;flex:1;">
                            <div class="clean-list-title">${esc(h.version || `钩子方案 ${idx + 1}`)}</div>
                            <div class="clean-list-sub" style="color:var(--ink-primary);">「${esc(h.opening_3s)}」</div>
                          </div>
                          <div style="display:flex;gap:5px;flex-shrink:0;">
                            <button type="button" class="btn btn-soft btn-xs" data-hook-to-create="${idx}">去制片</button>
                            <button type="button" class="btn btn-ghost btn-xs" data-copy-hook="${idx}">复制</button>
                          </div>
                        </div>`,
                      )
                      .join('')}
                  </div>`
                : ''}

              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;">
                <span class="subtle-text" style="font-size:11.5px;">含 ${(activeDiag.hooks || []).length} 版重构钩子、中段节奏与转化话术</span>
                <button type="button" class="btn btn-soft btn-xs" data-dy-sub="hooks">
                  <span>查看全部 3 版钩子与话术</span>
                  ${iconSvg('arrowRight', 12)}
                </button>
              </div>
            </div>`
          : `<div class="empty-state" style="padding:26px 14px;">
              <div class="empty-state-title">尚未生成 AI 留存诊断</div>
              <div class="empty-state-desc">先导入抖音作品表（可点「模板与导出指引」下载中文模板）或载入示例，再点右上角「AI 留存诊断」。</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
                <button type="button" class="btn btn-primary btn-sm" id="dy-empty-sample-btn">载入示例并体验</button>
                <button type="button" class="btn btn-secondary btn-sm" id="dy-empty-guide-btn">下载标准 CSV 模板</button>
              </div>
            </div>`}
      </article>
    </section>
  `
}

function renderHooksSubView(activeDiag) {
  if (!activeDiag) {
    return `
      <section class="card">
        <div class="empty-state">
          <div class="empty-state-title">还没有前 3 秒钩子重构方案</div>
          <div class="empty-state-desc">请先点右上角「AI 留存诊断」，当前主模型会为你定制 3 版差异化前 3 秒开头与评论区防限流话术。</div>
          <button type="button" class="btn btn-primary btn-sm" data-dy-sub="diag">返回诊断视图</button>
        </div>
      </section>
    `
  }

  return `
    <div class="section-stack" style="gap:11px;">
      <section class="grid-3">
        ${(activeDiag.hooks || [])
          .map(
            (h, idx) => `
            <article class="card card-compact" style="display:flex;flex-direction:column;gap:7px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span class="badge badge-bronze">${esc(h.version || `版本 ${idx + 1}`)}</span>
                <span class="subtle-text" style="font-size:11px;">前 3 秒钩子</span>
              </div>
              <div class="hook-quote">「${esc(h.opening_3s)}」</div>
              <div class="hook-meta"><strong>首帧画面：</strong>${esc(h.visual_cue || '结果特写直出')}</div>
              <div class="hook-meta"><strong>预期改善：</strong>${esc(h.expected_lift || '提升前 3 秒完播')}</div>
              <div class="hook-actions">
                <button type="button" class="btn btn-soft btn-xs" data-hook-to-create="${idx}">带入视觉制片</button>
                <button type="button" class="btn btn-ghost btn-xs" data-copy-hook="${idx}">
                  <span class="btn-icon">${iconSvg('copy', 12)}</span>
                  <span>复制口播</span>
                </button>
              </div>
            </article>`,
          )
          .join('')}
      </section>

      <section class="grid-2">
        <article class="card card-compact">
          <div class="card-head" style="margin-bottom:8px;">
            <h3 class="card-title">中段节奏拆解</h3>
          </div>
          <div class="clean-list scroll-pane scroll-pane-sm">
            ${(activeDiag.breakdowns || [])
              .map(
                (b) => `
                <div class="clean-list-row">
                  <div>
                    <div class="clean-list-title">${esc(b.stage)} <span class="muted-text" style="font-weight:400;">· ${esc(b.current)}</span></div>
                    <div class="clean-list-sub">${esc(b.action)}</div>
                  </div>
                </div>`,
              )
              .join('')}
          </div>
        </article>

        <article class="card card-compact">
          <div class="card-head" style="margin-bottom:8px;">
            <h3 class="card-title">防限流转化话术</h3>
          </div>
          <div class="clean-list scroll-pane scroll-pane-sm">
            ${(activeDiag.cta_suggestions || [])
              .map(
                (c, cIdx) => `
                <div class="clean-list-row">
                  <div style="flex:1;min-width:0;">
                    <div class="clean-list-title">${esc(c.slot)}</div>
                    <div class="clean-list-sub">${esc(c.text)}</div>
                  </div>
                  <button type="button" class="btn btn-ghost btn-xs" data-copy-cta="${cIdx}">复制</button>
                </div>`,
              )
              .join('')}
          </div>
        </article>
      </section>
    </div>
  `
}

function renderTableSubView(sorted, selectedMetric, accountNameById) {
  return `
    <section class="card card-compact">
      <div class="card-head" style="align-items:center;">
        <div>
          <h3 class="card-title">抖音作品数据明细</h3>
          <p class="card-desc">点击任意一行立即切换作品并查看逐秒衰减曲线，或直接点右侧发起 AI 诊断</p>
        </div>
        <div class="seg-control seg-control-sm" role="tablist" aria-label="排序方式">
          <button type="button" class="seg-btn ${store.douyinSortMode === 'recent' ? 'is-active' : ''}" data-dy-sort="recent">按最近时间</button>
          <button type="button" class="seg-btn ${store.douyinSortMode === 'drop2s' ? 'is-active' : ''}" data-dy-sort="drop2s">按跳出率排查</button>
          <button type="button" class="seg-btn ${store.douyinSortMode === 'views' ? 'is-active' : ''}" data-dy-sort="views">按播放量</button>
        </div>
      </div>

      ${sorted.length > 0
        ? `<div class="table-scroll scroll-pane scroll-pane-table">
            <table class="press-table">
              <thead>
                <tr>
                  <th>作品标题</th>
                  <th>流量池</th>
                  <th>播放量</th>
                  <th>2 秒跳出</th>
                  <th>5 秒留存</th>
                  <th>完播率</th>
                  <th>赞播比</th>
                  <th>发布时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                ${sorted
                  .map((item) => {
                    const isSel = selectedMetric && item.id === selectedMetric.id
                    const demoFlag = isSampleMetricItem(item)
                    const accName = item.account_id ? accountNameById.get(item.account_id) : ''
                    return `
                      <tr class="${isSel ? 'is-selected' : ''}" data-dy-row="${esc(item.id)}">
                        <td class="work-title-cell">
                          <div>${esc(item.title)}</div>
                          ${demoFlag || accName
                            ? `<div style="display:flex;gap:4px;margin-top:3px;flex-wrap:wrap;">
                                ${demoFlag ? '<span class="badge badge-warn" style="height:17px;font-size:10px;padding:0 6px;">演示样例</span>' : ''}
                                ${accName ? `<span class="badge" style="height:17px;font-size:10px;padding:0 6px;">${esc(accName)}</span>` : ''}
                              </div>`
                            : ''}
                        </td>
                        <td><span class="badge">${esc(item.traffic_pool)}</span></td>
                        <td class="tabular-nums">${fmtCount(item.views)}</td>
                        <td class="tabular-nums"><span class="badge ${item.drop_2s_rate <= 35 ? 'badge-ok' : 'badge-danger'}">${fmtPct(item.drop_2s_rate)}</span></td>
                        <td class="tabular-nums">${fmtPct(item.stay_5s_rate)}</td>
                        <td class="tabular-nums">${fmtPct(item.completion_rate)}</td>
                        <td class="tabular-nums">${fmtPct(item.like_view_ratio)}</td>
                        <td class="tabular-nums subtle-text">${esc(fmtTime(item.publish_time))}</td>
                        <td>
                          <div style="display:flex;gap:5px;">
                            <button type="button" class="btn btn-soft btn-xs" data-dy-diag-row="${esc(item.id)}">AI 诊断</button>
                          </div>
                        </td>
                      </tr>
                    `
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
        : `<div class="empty-state">
            <div class="empty-state-title">暂无抖音作品数据</div>
            <div class="empty-state-desc">支持直接拖入抖音创作者后台导出的 CSV / JSON，也可点上方「模板与导出指引」下载中文标准模板。</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
              <button type="button" class="btn btn-primary btn-sm" id="dy-empty-sample-btn">一键载入体验示例</button>
              <button type="button" class="btn btn-secondary btn-sm" id="dy-empty-guide-btn">模板与导出指引</button>
            </div>
          </div>`}
    </section>
  `
}

function bindDouyinEvents(host, ctx, selectedMetric, activeDiag) {
  const rerender = () => {
    renderDouyinView(host, ctx)
    ctx.enhanceMotion?.()
  }

  document.getElementById('dy-import-acc-sel')?.addEventListener('change', (e) => {
    store.douyinImportAccountId = e.target.value
  })

  const openGuideModal = () => {
    store.douyinGuideModalOpen = true
    rerender()
  }
  const closeGuideModal = () => {
    store.douyinGuideModalOpen = false
    rerender()
  }
  document.getElementById('dy-guide-btn')?.addEventListener('click', openGuideModal)
  document.getElementById('dy-empty-guide-btn')?.addEventListener('click', openGuideModal)
  document.getElementById('dy-guide-close-btn')?.addEventListener('click', closeGuideModal)
  document.getElementById('dy-guide-ok-btn')?.addEventListener('click', closeGuideModal)
  document.getElementById('dy-guide-modal-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'dy-guide-modal-overlay') closeGuideModal()
  })
  document.getElementById('dy-guide-goto-acc-btn')?.addEventListener('click', () => {
    store.douyinGuideModalOpen = false
    store.settingsSub = 'site'
    syncUrlState()
    ctx.navigateTab('settings')
  })

  const handleFile = async (file) => {
    if (!file) return
    try {
      const text = await file.text()
      const isJson = file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('[') || text.trim().startsWith('{')
      const payload = isJson
        ? { json_text: text, source_type: 'csv_import' }
        : { csv_text: text, source_type: 'csv_import' }
      if (store.douyinImportAccountId) {
        payload.account_id = store.douyinImportAccountId
      }
      const res = await api.importDouyin(payload)
      showToast(`已成功导入 ${res.imported_count} 条作品数据`, 'ok')
      store.douyin = await api.getDouyinOverview(30)
      store.douyinSelectedId = res.items?.[0]?.id || ''
      rerender()
    } catch (err) {
      showToast(`导入失败：${err.message}`, 'danger')
    }
  }

  const fileInput = document.getElementById('dy-file-input')
  const dropzone = document.getElementById('dy-dropzone')
  fileInput?.addEventListener('change', (e) => handleFile(e.target.files?.[0]))
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault()
    dropzone.classList.add('is-dragover')
  })
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'))
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault()
    dropzone.classList.remove('is-dragover')
    handleFile(e.dataTransfer?.files?.[0])
  })

  const loadSample = async () => {
    try {
      const res = await api.importDouyin({ use_sample: true })
      showToast(`已载入 ${res.imported_count} 条体验示例作品（已标演示样例）`, 'ok')
      store.douyin = await api.getDouyinOverview(30)
      store.douyinSelectedId = store.douyin.items?.[0]?.id || ''
      rerender()
    } catch (err) {
      showToast(`载入示例失败：${err.message}`, 'danger')
    }
  }

  document.getElementById('dy-sample-btn')?.addEventListener('click', loadSample)
  document.getElementById('dy-empty-sample-btn')?.addEventListener('click', loadSample)

  document.getElementById('dy-clear-demo-btn')?.addEventListener('click', async () => {
    try {
      await api.clearDemoData()
      store.douyinDiagnostic = null
      store.douyinSelectedId = ''
      store.douyin = await api.getDouyinOverview(30)
      showToast('已清空演示样例数据', 'ok')
      rerender()
    } catch (err) {
      showToast(`清空样例失败：${err.message}`, 'danger')
    }
  })

  const runDiagnose = async (overrideMetricId = '') => {
    const btn = document.getElementById('dy-diagnose-btn')
    if (btn) {
      btn.disabled = true
      btn.innerHTML = '<span>正在 AI 深度诊断…</span>'
    }
    try {
      const modeVal = document.getElementById('dy-pick-mode')?.value || 'latest'
      const body = {}
      if (overrideMetricId) {
        body.metric_id = overrideMetricId
      } else if (modeVal === 'selected' && selectedMetric) {
        body.metric_id = selectedMetric.id
      } else if (modeVal === 'worst_2s') {
        body.pick_mode = 'worst_2s'
      } else {
        body.pick_mode = 'latest'
      }

      const res = await api.diagnoseDouyin(body)
      store.douyinDiagnostic = res.diagnostic
      store.douyin = await api.getDouyinOverview(30)
      if (res.diagnostic?.metric_id) {
        store.douyinSelectedId = res.diagnostic.metric_id
      }
      store.douyinSub = 'diag'
      syncUrlState()
      showToast(`诊断完成 · 健康分 ${res.diagnostic.health_score}/100`, 'ok')
      rerender()
    } catch (err) {
      showToast(`诊断失败：${err.message}`, 'danger')
      if (btn) {
        btn.disabled = false
        btn.innerHTML = `<span class="btn-icon">${iconSvg('spark', 13)}</span><span>AI 留存诊断</span>`
      }
    }
  }

  document.getElementById('dy-diagnose-btn')?.addEventListener('click', () => runDiagnose())

  host.querySelectorAll('[data-dy-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.douyinSub = btn.dataset.dySub
      syncUrlState()
      rerender()
    })
  })

  host.querySelectorAll('[data-dy-chart]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.douyinChartMode = btn.dataset.dyChart
      rerender()
    })
  })

  document.getElementById('dy-quick-work-sel')?.addEventListener('change', (e) => {
    store.douyinSelectedId = e.target.value
    rerender()
  })

  host.querySelectorAll('[data-dy-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.douyinSortMode = btn.dataset.dySort
      rerender()
    })
  })

  host.querySelectorAll('[data-dy-row]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return
      store.douyinSelectedId = row.dataset.dyRow
      store.douyinSub = 'diag'
      syncUrlState()
      rerender()
    })
  })

  host.querySelectorAll('[data-dy-diag-row]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const id = btn.dataset.dyDiagRow
      store.douyinSelectedId = id
      runDiagnose(id)
    })
  })

  host.querySelectorAll('[data-hook-to-create]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hook = activeDiag?.hooks?.[Number(btn.dataset.hookToCreate)]
      if (!hook) return
      store.createTopic = hook.opening_3s
      showToast('已将该钩子带入视觉制片台', 'ok')
      ctx.navigateTab('create')
    })
  })

  host.querySelectorAll('[data-copy-hook]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hook = activeDiag?.hooks?.[Number(btn.dataset.copyHook)]
      if (hook) copyText(hook.opening_3s, '已复制前 3 秒口播钩子')
    })
  })

  host.querySelectorAll('[data-copy-cta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cta = activeDiag?.cta_suggestions?.[Number(btn.dataset.copyCta)]
      if (cta) copyText(cta.text, '已复制转化话术')
    })
  })
}
