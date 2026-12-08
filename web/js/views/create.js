/**
 * 页 3 · 制片（V5.0 纯粹 AI 视觉工坊 · 锁定 1440×900 scrollHeight <= 920px）
 * - 彻底移出网盘拉新与知乎维护（归位至「分发」页），100% 聚焦 3 模式 AI 视觉出图：
 *     1. AI 配图杂志卡（默认）：AI 真画高清配图 + 防孤字中文大字杂志排版
 *     2. 纯 AI 原图直出：生图模型直接画纯美图/封面，无文字遮挡
 *     3. 纯文字快卡：0 秒极速矢量干货清单卡，免生图
 * - 异步批产不超时：点「批准批量生成剩余 N 张」立即返回，通过 SSE batch_card_ready + 3s 轻量轮询把每画完的 1 张真图实时刷新上墙！
 * - 成片管理与多图套送：左上角勾选框（1~6 张套图）+ 右上角二次确认删除（DELETE /api/atelier/cards/:id）+ 顶栏「携已选 N 张套图送分发」主按钮！
 */

import { api } from '../api.js'
import { iconSvg } from '../icons.js'
import { openImageModelPicker } from '../image-model-picker.js'
import { downloadCardPng, downloadRawAiImage, getExportDimensions, renderCardToPngDataUrl } from '../png-exporter.js'
import { clearStalePreflight, getActiveImageAiDisplay, isUserEditingInput, store, syncUrlState } from '../store.js'
import {
  esc,
  openCardLightbox,
  renderMagazineStageHtml,
  shortModelName,
  showToast,
} from '../ui.js'

const MAX_MULTI_SELECT = 6

const RENDER_MODE_META = Object.freeze({
  ai_magazine: {
    label: 'AI 配图杂志卡',
    desc: 'AI 真画高清配图 + 清晰中文大字排版，零乱码',
    btnSingle: 'AI 绘制高清杂志封面',
    btnTrial: 'AI 配图生成第 1 张试跑卡',
  },
  ai_pure: {
    label: '纯 AI 原图直出',
    desc: '生图模型直接画纯美图/封面，无文字遮挡',
    btnSingle: '立即 AI 绘制纯原图',
    btnTrial: 'AI 绘制第 1 张试跑原图',
  },
  template_card: {
    label: '纯文字快卡',
    desc: '0 秒极速矢量干货清单卡，免生图',
    btnSingle: '极速生成 1 张纯文字卡',
    btnTrial: '极速生成第 1 张试跑卡',
  },
})

const IMAGE_STYLE_OPTIONS = Object.freeze([
  { id: 'editorial_photo', label: '编辑摄影' },
  { id: 'modern_illustration', label: '现代插画' },
  { id: 'minimal_3d', label: '极简 3D' },
  { id: 'guofeng_art', label: '国风美学' },
  { id: 'comic_cel', label: '手绘漫画' },
])

const ASPECT_RATIO_OPTIONS = Object.freeze([
  { id: '3:4', label: '3:4 竖图' },
  { id: '1:1', label: '1:1 方图' },
  { id: '16:9', label: '16:9 横图' },
])

let pollTimer = null
let activeHostRef = null
let activeCtxRef = null

function stopBatchPoll() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function mergeCardsIntoAtelier(incomingCards) {
  if (!Array.isArray(incomingCards) || incomingCards.length === 0) return
  if (!store.atelier) store.atelier = { total: 0, pending_gate2_batches: [], cards: [] }
  const existing = Array.isArray(store.atelier.cards) ? [...store.atelier.cards] : []
  const byId = new Map(existing.map((c) => [c.id, c]))
  for (const card of incomingCards) {
    if (card?.id) byId.set(card.id, card)
  }
  store.atelier.cards = Array.from(byId.values())
  store.atelier.total = store.atelier.cards.length
}

function safeRerenderCreate() {
  if (store.tab !== 'create' || !activeHostRef || !activeCtxRef) return
  if (isUserEditingInput()) {
    // 用户正在输入主题时不强刷整个表单，仅原地更新进度条文字与画廊计数
    const progText = document.getElementById('atelier-async-prog-text')
    const progBar = document.getElementById('atelier-async-prog-fill')
    const job = store.atelierAsyncJob
    if (job && progText && progBar) {
      const done = Math.min(job.total_planned || 1, Number(job.generated_count || 1))
      const total = Math.max(1, Number(job.total_planned || 1))
      const pct = Math.min(100, Math.round((done / total) * 100))
      progText.textContent = `异步并发绘图中：已完成 ${done}/${total} 张，每画完 1 张自动上墙…`
      progBar.style.width = `${pct}%`
    }
    return
  }
  renderCreateView(activeHostRef, activeCtxRef)
  activeCtxRef.enhanceMotion?.()
}

function startBatchPoll(batchId) {
  stopBatchPoll()
  if (!batchId) return

  const checkOnce = async () => {
    const job = store.atelierAsyncJob
    if (!job || job.batch_id !== batchId) {
      stopBatchPoll()
      return
    }
    try {
      const st = await api.getAtelierBatchStatus(batchId)
      const cardsFromStatus = Array.isArray(st.cards) ? st.cards : []
      if (cardsFromStatus.length > 0) {
        mergeCardsIntoAtelier(cardsFromStatus)
      }
      const totalPlanned = Number(st.total_planned || job.total_planned || 1)
      const generatedCount = Number(
        st.generated_count ?? st.completed_count ?? (cardsFromStatus.length || job.generated_count || 1),
      )
      const statusStr = String(st.status || st.batch_status || 'running').toLowerCase()

      job.total_planned = totalPlanned
      job.generated_count = generatedCount
      job.remaining_count = Math.max(0, totalPlanned - generatedCount)
      job.status = statusStr

      const isDone =
        statusStr === 'completed' ||
        statusStr === 'done' ||
        statusStr === 'approved' && generatedCount >= totalPlanned ||
        generatedCount >= totalPlanned
      const isFailed = statusStr === 'failed' || statusStr === 'error' || statusStr === 'rejected'

      if (isDone) {
        stopBatchPoll()
        store.atelierAsyncJob = null
        store.atelier = await api.listAtelierCards(40).catch(() => store.atelier)
        showToast(`整套 ${totalPlanned} 张高清成片已全部绘制上墙！`, 'ok')
        activeCtxRef?.triggerPulse?.({ stage: 'idle', label: '整套 AI 制片已完成', intensity: 0.55 })
      } else if (isFailed) {
        stopBatchPoll()
        const errMsg = st.error || st.error_message || '部分卡片生成未完成'
        store.atelierAsyncJob = null
        store.atelier = await api.listAtelierCards(40).catch(() => store.atelier)
        showToast(`批量生成提示：${errMsg}`, 'warn', 4500)
      }
      safeRerenderCreate()
    } catch {
      // 轮询偶发失败静默等待下一轮或 SSE
    }
  }

  pollTimer = setInterval(checkOnce, 3000)
}

/**
 * 接收全局 SSE job_progress (domain === 'atelier')，每画完 1 张真图立即刷新上墙
 */
export function handleAtelierSseEvent(data, host, ctx) {
  if (!data || data.domain !== 'atelier') return
  if (host) activeHostRef = host
  if (ctx) activeCtxRef = ctx

  const stage = String(data.stage || '')
  const batchId = String(data.batch_id || '')

  if (stage === 'batch_card_ready') {
    if (data.card) {
      mergeCardsIntoAtelier([data.card])
    }
    if (batchId) {
      const total = Number(data.total_planned || store.atelierAsyncJob?.total_planned || 4)
      const done = Number(data.generated_count || (store.atelierAsyncJob?.generated_count || 1) + 1)
      store.atelierAsyncJob = {
        ...(store.atelierAsyncJob || {}),
        batch_id: batchId,
        status: 'running',
        total_planned: total,
        generated_count: done,
        remaining_count: Math.max(0, total - done),
      }
      if (!pollTimer) startBatchPoll(batchId)
    }
    safeRerenderCreate()
    return
  }

  if (stage === 'gate2_approved_batch_done' || stage === 'batch_done') {
    stopBatchPoll()
    const total = Number(data.total_generated || data.total_planned || store.atelierAsyncJob?.total_planned || 0)
    store.atelierAsyncJob = null
    api
      .listAtelierCards(40)
      .then((res) => {
        store.atelier = res
        safeRerenderCreate()
      })
      .catch(() => safeRerenderCreate())
    if (total > 0) {
      showToast(`整套 ${total} 张高清成片已全部绘制上墙！`, 'ok')
    }
    ctx?.triggerPulse?.({ stage: 'idle', label: '整套 AI 制片已完成', intensity: 0.55 })
    return
  }

  if (stage === 'gate2_batch_failed' || stage === 'gate2_approved_batch_error' || stage === 'batch_error') {
    stopBatchPoll()
    store.atelierAsyncJob = null
    api
      .listAtelierCards(40)
      .then((res) => {
        store.atelier = res
        safeRerenderCreate()
      })
      .catch(() => safeRerenderCreate())
    showToast(`批量绘制出现异常：${data.error_message || data.error || data.message || '请检查生图模型状态'}`, 'warn', 4500)
  }
}

function sortGalleryCards(rawCards) {
  const list = [...(rawCards || [])]
  const batchLatest = new Map()
  for (const c of list) {
    const key = c.batch_id || c.id
    const t = String(c.created_at || '')
    if (!batchLatest.has(key) || t > batchLatest.get(key)) {
      batchLatest.set(key, t)
    }
  }
  list.sort((a, b) => {
    const btA = batchLatest.get(a.batch_id || a.id) || ''
    const btB = batchLatest.get(b.batch_id || b.id) || ''
    if (btA !== btB) return btB.localeCompare(btA)
    return Number(a.seq_index || 0) - Number(b.seq_index || 0)
  })
  return list
}

function getEffectiveImageEngine() {
  if (store.createImageOverride?.model_id) {
    const o = store.createImageOverride
    return {
      id: o.provider_id || '',
      name: o.provider_name || '生图模型',
      model: o.model_id,
      isFree: Boolean(o.is_free_or_local),
      hasKey: true,
      label: `${o.provider_name || 'AI'} · ${o.model_id}`,
    }
  }
  return getActiveImageAiDisplay()
}

function renderPosterVisual(card, idx, selOrder) {
  const ratio = ['1:1', '16:9', '3:4'].includes(card.aspect_ratio) ? card.aspect_ratio : '3:4'
  const hasRealImg = Boolean(card.image_url)
  const mode = String(card.render_mode || (hasRealImg ? 'ai_magazine' : 'template_card'))

  const controlsHtml = `
    <button
      type="button"
      class="poster-select-btn ${selOrder > 0 ? 'is-checked' : ''}"
      data-toggle-select="${esc(card.id)}"
      title="${selOrder > 0 ? '取消勾选此图' : '勾选加入套图（最多 6 张送分发）'}"
      aria-label="${selOrder > 0 ? '取消勾选' : '勾选此图'}"
    >
      ${selOrder > 0 ? `<span>${selOrder}</span>` : ''}
    </button>
    <button
      type="button"
      class="poster-del-btn"
      data-del-card="${esc(card.id)}"
      title="删除此成片"
      aria-label="删除此成片"
    >
      ${iconSvg('trash', 12)}
    </button>
  `

  if (hasRealImg && mode === 'ai_pure') {
    return `
      <div class="poster-frame is-pure-ai" data-ratio="${esc(ratio)}" data-preview-card="${idx}" title="点击放大查看纯 AI 原图与提示词">
        <img class="poster-real-img" src="${esc(card.image_url)}" alt="${esc(card.title || '纯 AI 原图')}" decoding="async" />
        ${controlsHtml}
        <span class="poster-pure-hover-pill">无字原图 · 点击放大</span>
      </div>
    `
  }

  if (hasRealImg && mode === 'ai_magazine') {
    return `
      <div class="poster-frame is-magazine-ai" data-ratio="${esc(ratio)}" data-preview-card="${idx}" title="点击放大预览杂志大片与原图">
        ${renderMagazineStageHtml(card, { compact: true })}
        ${controlsHtml}
      </div>
    `
  }

  return `
    <div class="poster-frame is-template-svg" data-ratio="3:4" data-preview-card="${idx}" title="点击放大预览">
      ${card.svg_markup || ''}
      ${controlsHtml}
    </div>
  `
}

function renderPosterSourceBadge(card) {
  const hasRealImg = Boolean(card.image_url)
  if (hasRealImg) {
    const modelShort = shortModelName(card.image_model || card.image_provider_name || 'AI', 15)
    const fullTip = [
      card.image_provider_name,
      card.image_model,
      card.image_width && card.image_height ? `${card.image_width}×${card.image_height}` : card.aspect_ratio,
    ]
      .filter(Boolean)
      .join(' · ')
    return `<span class="badge badge-ok poster-src-badge" title="${esc(fullTip)}">AI 真图 · ${esc(modelShort)}</span>`
  }
  const degraded = card.render_mode === 'ai_magazine' || card.render_mode === 'ai_pure'
  return `<span class="badge poster-src-badge" title="${degraded ? '生图接口未返回图像，已自动降级为纯文字矢量卡' : '0 秒矢量快卡'}">${degraded ? '纯文字卡 · 降级' : '纯文字卡'}</span>`
}

export function renderCreateView(host, ctx) {
  activeHostRef = host
  activeCtxRef = ctx

  const atelier = store.atelier || { total: 0, pending_gate2_batches: [], cards: [] }
  const cards = sortGalleryCards(atelier.cards || [])
  const cardIdSet = new Set(cards.map((c) => c.id))
  // 清理已不存在于画廊的勾选 ID
  store.atelierSelectedIds = (store.atelierSelectedIds || []).filter((id) => cardIdSet.has(id))
  const selectedIds = store.atelierSelectedIds
  const asyncJob = store.atelierAsyncJob

  // 过滤掉正在异步批产中的批次，避免重复展示待批准按钮
  const pendingBatches = (atelier.pending_gate2_batches || []).filter(
    (b) => !asyncJob || b.batch_id !== asyncJob.batch_id,
  )

  const mode = RENDER_MODE_META[store.createRenderMode] ? store.createRenderMode : 'ai_magazine'
  const modeInfo = RENDER_MODE_META[mode]
  const usesAiImage = mode === 'ai_magazine' || mode === 'ai_pure'
  const imgAi = getEffectiveImageEngine()
  const countVal = Number(store.createCount || 4)
  const submitLabel = countVal <= 1 ? modeInfo.btnSingle : modeInfo.btnTrial
  const busyMsg = store.createBusyMessage

  const progDone = asyncJob ? Math.min(asyncJob.total_planned || 1, Number(asyncJob.generated_count || 1)) : 0
  const progTotal = asyncJob ? Math.max(1, Number(asyncJob.total_planned || 1)) : 1
  const progPct = Math.min(100, Math.round((progDone / progTotal) * 100))

  host.innerHTML = `
    <div class="split-sidebar-left split-atelier view-fade">
      <!-- 左栏：纯粹 3 模式 AI 视觉制片控制台（严控高度 <= 760px） -->
      <article class="card atelier-control-card">
        <div class="atelier-mode-wrap">
          <div class="seg-control atelier-mode-seg" role="tablist" aria-label="制片画面模式">
            <button type="button" class="seg-btn ${mode === 'ai_magazine' ? 'is-active' : ''}" data-render-mode="ai_magazine">AI 配图杂志卡</button>
            <button type="button" class="seg-btn ${mode === 'ai_pure' ? 'is-active' : ''}" data-render-mode="ai_pure">纯 AI 原图直出</button>
            <button type="button" class="seg-btn ${mode === 'template_card' ? 'is-active' : ''}" data-render-mode="template_card">纯文字快卡</button>
          </div>
          <p class="atelier-mode-desc">${esc(modeInfo.desc)}</p>
        </div>

        ${usesAiImage
          ? `<!-- 生图引擎快捷切换条 -->
            <div class="img-engine-bar">
              <button type="button" class="img-engine-pill" id="atelier-img-engine-btn" title="点击 1 秒切换生图模型（${esc(imgAi.label)}）">
                <span class="capsule-dot ${!imgAi.isFree && !imgAi.hasKey ? 'is-warn' : ''}"></span>
                <span class="img-engine-text">${esc(shortModelName(imgAi.model, 24))} · ${esc(String(imgAi.name || '').replace(/[（(]免费[)）]/g, '').trim())}</span>
                <span class="badge ${imgAi.isFree ? 'badge-ok' : 'badge-bronze'} img-engine-tag">${imgAi.isFree ? '免费' : '云端'}</span>
                <span class="capsule-chev">${iconSvg('chevronDown', 12)}</span>
              </button>
              <button type="button" class="btn btn-ghost btn-xs img-engine-cfg-btn" id="atelier-img-config-btn" title="前往设置页配置生图模型">配置</button>
            </div>`
          : ''}

        <form id="atelier-form" class="section-stack" style="gap:9px;">
          <div class="field">
            <label class="field-label" for="atelier-topic">
              <span>${mode === 'ai_pure' ? '画面描述（想画什么场景/主体/氛围）' : '图文主题或核心钩子'}</span>
              <span class="field-hint">${mode === 'ai_pure' ? '越具体越出片' : '可从复盘页带入'}</span>
            </label>
            <textarea
              id="atelier-topic"
              class="textarea atelier-topic-ta"
              rows="${mode === 'ai_magazine' ? '2' : '3'}"
              placeholder="${mode === 'ai_pure'
                ? '例如：晨光透过百叶窗洒在木质书桌上的手冲咖啡与手账本，胶片质感浅景深摄影'
                : '例如：为什么 90% 的短视频都卡死在 500 播放？3 个直接见效的开头改法'}"
            >${esc(store.createTopic)}</textarea>
          </div>

          ${mode === 'ai_magazine'
            ? `<div class="field">
                <label class="field-label" for="atelier-custom-prompt">
                  <span>补充画面元素</span>
                  <span class="field-hint">选填，留空由 AI 自动构思配图</span>
                </label>
                <input
                  id="atelier-custom-prompt"
                  class="input input-compact"
                  value="${esc(store.createCustomPrompt)}"
                  placeholder="例如：暖阳极简书桌 / 电影感暗调工作室 / 温柔手绘氛围"
                />
              </div>`
            : ''}

          ${usesAiImage
            ? `<div class="grid-2" style="gap:8px;">
                <div class="field">
                  <label class="field-label" for="atelier-style">画面风格</label>
                  <select id="atelier-style" class="select select-compact">
                    ${IMAGE_STYLE_OPTIONS.map(
                      (s) => `<option value="${s.id}" ${store.createImageStyle === s.id ? 'selected' : ''}>${s.label}</option>`,
                    ).join('')}
                  </select>
                </div>
                <div class="field">
                  <label class="field-label" for="atelier-ratio">画面比例</label>
                  <select id="atelier-ratio" class="select select-compact">
                    ${ASPECT_RATIO_OPTIONS.map(
                      (r) => `<option value="${r.id}" ${store.createAspectRatio === r.id ? 'selected' : ''}>${r.label}</option>`,
                    ).join('')}
                  </select>
                </div>
              </div>`
            : ''}

          <div class="grid-2" style="gap:8px;">
            <div class="field">
              <label class="field-label" for="atelier-platform">目标平台</label>
              <select id="atelier-platform" class="select select-compact">
                <option value="xiaohongshu" ${store.createPlatform === 'xiaohongshu' ? 'selected' : ''}>小红书</option>
                <option value="zhihu" ${store.createPlatform === 'zhihu' ? 'selected' : ''}>知乎</option>
                <option value="douyin" ${store.createPlatform === 'douyin' ? 'selected' : ''}>抖音图文</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="atelier-count">整套张数</label>
              <select id="atelier-count" class="select select-compact">
                <option value="1" ${countVal === 1 ? 'selected' : ''}>1 张（单图直出）</option>
                <option value="2" ${countVal === 2 ? 'selected' : ''}>2 张（精简）</option>
                <option value="4" ${countVal === 4 ? 'selected' : ''}>4 张（推荐）</option>
                ${mode === 'template_card' ? `<option value="6" ${countVal === 6 ? 'selected' : ''}>6 张（深度）</option>` : ''}
              </select>
            </div>
          </div>

          <button type="submit" class="btn btn-primary" id="atelier-gen-btn" style="width:100%;" ${busyMsg ? 'disabled' : ''}>
            <span class="btn-icon">${iconSvg(usesAiImage ? 'image' : 'spark', 14)}</span>
            <span>${busyMsg ? '正在绘制首张试跑卡…' : esc(submitLabel)}</span>
          </button>

          ${busyMsg
            ? `<div class="atelier-wait-pill" id="atelier-wait-pill">
                <span class="atelier-wait-spinner"></span>
                <span>${esc(busyMsg)}</span>
              </div>`
            : ''}
        </form>

        ${pendingBatches.length > 0
          ? pendingBatches
              .slice(0, 1)
              .map(
                (b) => `
                <div class="gate2-banner" style="margin-top:10px;padding:10px 11px;">
                  <div class="gate2-banner-title">试跑首张已就绪（计划 ${b.total_planned} 张${pendingBatches.length > 1 ? ` · 共 ${pendingBatches.length} 批` : ''}）</div>
                  <div class="muted-text" style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(b.topic)}">主题：${esc(b.topic)}</div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                    <button type="button" class="btn btn-primary btn-xs" data-approve-batch="${esc(b.batch_id)}" ${busyMsg ? 'disabled' : ''}>批准批量生成剩余 ${Math.max(1, b.total_planned - 1)} 张</button>
                    <button type="button" class="btn btn-ghost btn-xs" data-reject-batch="${esc(b.batch_id)}" ${busyMsg ? 'disabled' : ''}>暂不批产</button>
                    <button type="button" class="btn btn-danger-ghost btn-xs" data-del-batch="${esc(b.batch_id)}" title="删除整个试跑批次及首张图">删批</button>
                  </div>
                </div>`,
              )
              .join('')
          : !busyMsg
            ? `<div class="callout-banner atelier-foot-tip" style="margin-top:10px;">
                <strong>${usesAiImage ? '异步批产不超时：' : '多图套送分发：'}</strong>${usesAiImage
                  ? '先试跑 1 张确认画风，批准后后台 2 路并发绘制剩余图并逐张实时上墙；勾选 1~6 张可整套送往「分发」页。'
                  : '0 秒先出 1 张确认大字版式，勾选 1~6 张可整套导出高清 PNG 并打包带入「分发」页。'}
              </div>`
            : ''}
      </article>

      <!-- 右栏：定高流畅内滚 3 列成片画廊（支持异步进度条、多图勾选套送与单图删除） -->
      <article class="card">
        <div class="card-head" style="align-items:center;margin-bottom:10px;">
          <div style="min-width:0;">
            <h3 class="card-title">AI 视觉成片画廊</h3>
            <p class="card-desc">点海报放大预览 · 勾选左上角可多选 1~6 张套图送分发 · 右上角可删图</p>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${selectedIds.length > 0
              ? `
                <button type="button" class="btn btn-primary btn-xs" id="atelier-send-multi-btn">
                  <span class="btn-icon">${iconSvg('send', 12)}</span>
                  <span>携已选 ${selectedIds.length} 张套图送分发</span>
                </button>
                <button type="button" class="btn btn-ghost btn-xs" id="atelier-clear-sel-btn">取消勾选</button>
              `
              : ''}
            <span class="badge badge-bronze tabular-nums">共 ${cards.length} 张</span>
          </div>
        </div>

        ${asyncJob
          ? `<div class="atelier-async-bar" id="atelier-async-bar">
              <div class="atelier-async-row">
                <span class="atelier-wait-spinner"></span>
                <span id="atelier-async-prog-text">异步并发绘图中：已完成 ${progDone}/${progTotal} 张，每画完 1 张自动刷新上墙…</span>
                <span class="badge badge-accent tabular-nums" style="margin-left:auto;">${progPct}%</span>
              </div>
              <div class="atelier-prog-track">
                <div class="atelier-prog-fill" id="atelier-async-prog-fill" style="width:${progPct}%;"></div>
              </div>
            </div>`
          : ''}

        ${cards.length > 0
          ? `<div class="scroll-pane scroll-pane-gallery-pure">
              <div class="card-gallery-grid">
                ${cards
                  .map((c, idx) => {
                    const hasMagRaw = Boolean(c.image_url && c.render_mode !== 'ai_pure')
                    const selOrder = selectedIds.indexOf(c.id) + 1
                    return `
                      <div class="poster-tile ${selOrder > 0 ? 'is-selected' : ''}" data-card-idx="${idx}">
                        ${renderPosterVisual(c, idx, selOrder)}
                        <div class="poster-foot">
                          <div class="poster-meta-row">
                            <span class="badge badge-bronze" style="height:19px;font-size:10.5px;flex-shrink:0;">P${c.seq_index || 1}/${c.total_planned || 1}</span>
                            ${renderPosterSourceBadge(c)}
                          </div>
                          <div class="poster-caption" title="${esc(c.title || c.topic)}">${esc(c.title || c.topic || '未命名作品')}</div>
                          <div class="poster-actions">
                            <button type="button" class="btn btn-primary btn-xs" data-export-png="${idx}" style="flex:1;">
                              <span class="btn-icon">${iconSvg('download', 11)}</span>
                              <span>导出 PNG</span>
                            </button>
                            ${hasMagRaw
                              ? `<button type="button" class="btn btn-ghost btn-xs" data-export-raw="${idx}" title="下载无文字遮挡的纯 AI 原图">纯原图</button>`
                              : ''}
                            <button type="button" class="btn btn-soft btn-xs" data-send-draft="${idx}">送分发</button>
                            <button type="button" class="btn btn-ghost btn-xs" data-preview-card="${idx}" aria-label="放大预览" style="padding:0 6px;">
                              ${iconSvg('zoom', 12)}
                            </button>
                          </div>
                        </div>
                      </div>`
                  })
                  .join('')}
              </div>
            </div>`
          : `<div class="empty-state" style="min-height:420px;justify-content:center;">
              <div class="empty-state-title">画廊还是空的</div>
              <div class="empty-state-desc">在左侧挑选「AI 配图杂志卡」「纯 AI 原图直出」或「纯文字快卡」，输入主题后点击生成即可看见高清成片。</div>
            </div>`}
      </article>
    </div>
  `

  bindCardsEvents(host, ctx, cards)
}

function buildCardBodyText(card) {
  const bulletsText =
    Array.isArray(card.bullets) && card.bullets.length > 0
      ? card.bullets.map((b, i) => `${i + 1}. ${b}`).join('\n')
      : ''
  if (card.render_mode === 'ai_pure') {
    return card.subtitle || card.topic || card.title || ''
  }
  return [card.subtitle, bulletsText, card.cta].filter(Boolean).join('\n\n')
}

function buildCardAttachmentTag(card, dims) {
  const modeTag =
    card.image_url && card.render_mode === 'ai_pure'
      ? 'AI 原图'
      : card.image_url
        ? 'AI 杂志大片'
        : '制片图文'
  return `${modeTag} P${card.seq_index || 1} (${dims.width}×${dims.height})`
}

function bindCardsEvents(host, ctx, cards) {
  const rerender = () => {
    renderCreateView(host, ctx)
    ctx.enhanceMotion?.()
  }

  const topicInput = document.getElementById('atelier-topic')
  const customPromptInput = document.getElementById('atelier-custom-prompt')
  const styleSel = document.getElementById('atelier-style')
  const ratioSel = document.getElementById('atelier-ratio')
  const platformSel = document.getElementById('atelier-platform')
  const countSel = document.getElementById('atelier-count')

  // 3 模式分段切换
  host.querySelectorAll('[data-render-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.renderMode
      if (!RENDER_MODE_META[next] || store.createRenderMode === next) return
      store.createRenderMode = next
      if (next !== 'template_card' && Number(store.createCount) > 4) {
        store.createCount = 4
      }
      rerender()
    })
  })

  // 生图引擎快捷下拉 & 配置跳转
  const engineBtn = document.getElementById('atelier-img-engine-btn')
  engineBtn?.addEventListener('click', (e) => {
    e.stopPropagation()
    openImageModelPicker({ anchor: engineBtn })
  })

  document.getElementById('atelier-img-config-btn')?.addEventListener('click', () => {
    store.settingsSub = 'ai'
    store.settingsAiTab = 'image'
    ctx.navigateTab('settings')
  })

  topicInput?.addEventListener('input', (e) => {
    store.createTopic = e.target.value
  })
  customPromptInput?.addEventListener('input', (e) => {
    store.createCustomPrompt = e.target.value
  })
  styleSel?.addEventListener('change', (e) => {
    store.createImageStyle = e.target.value
  })
  ratioSel?.addEventListener('change', (e) => {
    store.createAspectRatio = e.target.value
  })
  platformSel?.addEventListener('change', (e) => {
    store.createPlatform = e.target.value
  })
  countSel?.addEventListener('change', (e) => {
    store.createCount = Number(e.target.value || 4)
    rerender()
  })

  // 生成首张试跑卡 / 单图直出
  document.getElementById('atelier-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const topic = String(topicInput?.value || '').trim()
    const mode = store.createRenderMode || 'ai_magazine'
    if (!topic) {
      showToast(mode === 'ai_pure' ? '请先输入想绘制的画面描述' : '请先输入图文主题或核心钩子', 'warn')
      topicInput?.focus()
      return
    }
    store.createTopic = topic
    if (customPromptInput) store.createCustomPrompt = customPromptInput.value

    const usesAiImage = mode === 'ai_magazine' || mode === 'ai_pure'
    const imgAi = getEffectiveImageEngine()
    const modelShort = shortModelName(imgAi.model, 24)

    store.createBusyMessage = usesAiImage
      ? `正在调用 ${modelShort} 绘制高清画面（约 15~30 秒）…`
      : '正在极速生成矢量干货清单卡…'

    ctx.triggerPulse?.({
      stage: usesAiImage ? 'atelier_image' : 'atelier_card',
      label: usesAiImage ? `AI 绘图中 · ${modelShort}` : '极速排版矢量卡片…',
      intensity: 1.0,
    })
    rerender()

    try {
      const payload = {
        topic,
        platform_target: store.createPlatform,
        count: Number(store.createCount || 4),
        render_mode: mode,
        image_style: store.createImageStyle,
        aspect_ratio: store.createAspectRatio,
      }
      if (mode === 'ai_magazine' && store.createCustomPrompt.trim()) {
        payload.custom_image_prompt = store.createCustomPrompt.trim()
      } else if (mode === 'ai_pure') {
        payload.custom_image_prompt = topic
      }
      if (usesAiImage && imgAi.id) {
        payload.image_provider_id = imgAi.id
        payload.image_model_id = imgAi.model
      }

      const genRes = await api.generateAtelier(payload)
      store.atelier = await api.listAtelierCards(40)
      store.createBusyMessage = ''

      const firstCard = genRes.card || genRes.cards?.[0] || null
      if (usesAiImage && firstCard && !firstCard.image_url) {
        showToast('生图接口暂未返回画面，已自动降级生成纯文字快卡，可在设置页检查生图模型', 'warn', 4500)
      } else if (Number(store.createCount) <= 1) {
        showToast(usesAiImage ? '高清 AI 成片已绘制完成！点击即可放大或导出 PNG' : '纯文字快卡已生成！', 'ok')
      } else {
        showToast(
          usesAiImage
            ? '首张 AI 真图试跑卡已就绪，满意后点「批准批量生成」异步并发绘制剩余图'
            : '首张试跑预览卡已生成，满意后可点「批准批量生成」',
          'ok',
        )
      }
      ctx.triggerPulse?.({ stage: 'idle', label: 'AI 制片完成 · 成片已入画廊', intensity: 0.55 })
      rerender()
    } catch (err) {
      store.createBusyMessage = ''
      showToast(`生成失败：${err.message}`, 'danger', 4500)
      rerender()
    }
  })

  // 【P0 修复】异步批产：async: true 立即返回不超时，通过 SSE + 3s 轮询逐张实时上墙
  host.querySelectorAll('[data-approve-batch]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const batchId = btn.dataset.approveBatch
      const mode = store.createRenderMode || 'ai_magazine'
      const usesAiImage = mode === 'ai_magazine' || mode === 'ai_pure'
      const imgAi = getEffectiveImageEngine()
      const modelShort = shortModelName(imgAi.model, 24)

      btn.disabled = true
      btn.textContent = '提交批产中…'

      try {
        const payload = {
          batch_id: batchId,
          approve: true,
          async: true,
          render_mode: mode,
          image_style: store.createImageStyle,
          aspect_ratio: store.createAspectRatio,
        }
        if (usesAiImage && imgAi.id) {
          payload.image_provider_id = imgAi.id
          payload.image_model_id = imgAi.model
        }
        const res = await api.approveAtelierGate2(payload)

        if (res.async_job && res.status === 'running') {
          const totalPlanned = Number(res.total_planned || 4)
          const remaining = Number(res.remaining_count ?? Math.max(1, totalPlanned - 1))
          store.atelierAsyncJob = {
            batch_id: res.batch_id || batchId,
            status: 'running',
            total_planned: totalPlanned,
            generated_count: Number(res.generated_count || Math.max(1, totalPlanned - remaining)),
            remaining_count: remaining,
          }
          // 乐观从待批准队列移出该批次，避免误重复点击
          if (store.atelier?.pending_gate2_batches) {
            store.atelier.pending_gate2_batches = store.atelier.pending_gate2_batches.filter(
              (b) => b.batch_id !== batchId,
            )
          }
          ctx.triggerPulse?.({
            stage: 'atelier_batch',
            label: usesAiImage ? `后台并发 AI 绘图中 · ${modelShort}` : '后台批量生成整套卡片…',
            intensity: 0.96,
          })
          showToast(`已启动异步并发批产（剩余 ${remaining} 张），每画完 1 张将实时上墙！`, 'ok')
          startBatchPoll(res.batch_id || batchId)
          rerender()
        } else {
          // 同步返回或已全部完成的批次
          store.atelier = await api.listAtelierCards(40)
          showToast(`整套 ${res.total_generated || res.generated_count || res.cards?.length || ''} 张差异化高清成片已就绪！`, 'ok')
          ctx.triggerPulse?.({ stage: 'idle', label: '整套制片已完成', intensity: 0.55 })
          rerender()
        }
      } catch (err) {
        showToast(`启动批量生成失败：${err.message}`, 'danger', 4500)
        rerender()
      }
    })
  })

  host.querySelectorAll('[data-reject-batch]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.approveAtelierGate2({ batch_id: btn.dataset.rejectBatch, approve: false })
        store.atelier = await api.listAtelierCards(40)
        showToast('已标记暂不批产，可修改主题重新试跑', 'ok')
        rerender()
      } catch (err) {
        showToast(`操作失败：${err.message}`, 'danger')
      }
    })
  })

  host.querySelectorAll('[data-del-batch]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const batchId = btn.dataset.delBatch
      if (!batchId) return
      if (!window.confirm('确认删除该批次及已生成的成片吗？删除后无法恢复。')) return
      try {
        await api.deleteAtelierBatch(batchId)
        store.atelier = await api.listAtelierCards(40)
        showToast('已删除该试跑批次及对应成片', 'ok')
        rerender()
      } catch (err) {
        showToast(`删除批次失败：${err.message}`, 'danger')
      }
    })
  })

  // 左上角多图勾选（最多 6 张）
  host.querySelectorAll('[data-toggle-select]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      const id = btn.dataset.toggleSelect
      if (!id) return
      const idx = store.atelierSelectedIds.indexOf(id)
      if (idx >= 0) {
        store.atelierSelectedIds.splice(idx, 1)
      } else {
        if (store.atelierSelectedIds.length >= MAX_MULTI_SELECT) {
          showToast(`最多可同时勾选 ${MAX_MULTI_SELECT} 张套图送分发`, 'warn')
          return
        }
        store.atelierSelectedIds.push(id)
      }
      rerender()
    })
  })

  document.getElementById('atelier-clear-sel-btn')?.addEventListener('click', () => {
    store.atelierSelectedIds = []
    rerender()
  })

  // 携已选 N 张套图批量合成高清 PNG 送往「分发」页
  document.getElementById('atelier-send-multi-btn')?.addEventListener('click', async () => {
    const selectedCards = store.atelierSelectedIds
      .map((id) => cards.find((c) => c.id === id))
      .filter(Boolean)
    if (selectedCards.length === 0) return

    const btn = document.getElementById('atelier-send-multi-btn')
    if (btn) {
      btn.disabled = true
      btn.textContent = `正在打包 ${selectedCards.length} 张高清 PNG…`
    }

    try {
      const pngs = []
      const metas = []
      for (const card of selectedCards) {
        const dims = getExportDimensions(card)
        const dataUrl = await renderCardToPngDataUrl(card, dims)
        pngs.push(dataUrl)
        metas.push(buildCardAttachmentTag(card, dims))
      }

      const first = selectedCards[0]
      store.draftEditor.platform = ['xiaohongshu', 'zhihu', 'douyin'].includes(first.platform_target)
        ? first.platform_target
        : 'xiaohongshu'
      store.draftEditor.title = first.title || first.topic || ''
      store.draftEditor.body = buildCardBodyText(first)
      store.draftEditor.imagesBase64 = pngs
      store.draftEditor.imagesMeta = metas
      store.draftEditor.attachmentLabel = `已携 ${pngs.length} 张套图（${metas[0]} 等）`
      store.publishMainTab = 'draft'
      store.publishSub = 'editor'
      clearStalePreflight()
      syncUrlState()

      showToast(`已打包 ${pngs.length} 张高清套图送入「分发」页附图槽`, 'ok')
      ctx.navigateTab('publish')
    } catch (err) {
      showToast(`批量打包套图失败：${err.message}`, 'danger')
      rerender()
    }
  })

  // 右上角单张成片删除（二次确认防误删）
  host.querySelectorAll('[data-del-card]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const id = btn.dataset.delCard
      if (!id) return
      if (!window.confirm('确认删除这张成片吗？对应本地图片文件也将一并清理。')) return
      try {
        await api.deleteAtelierCard(id)
        store.atelierSelectedIds = store.atelierSelectedIds.filter((sid) => sid !== id)
        store.atelier = await api.listAtelierCards(40)
        showToast('已删除该成片', 'ok')
        rerender()
      } catch (err) {
        showToast(`删除失败：${err.message}`, 'danger')
      }
    })
  })

  host.querySelectorAll('[data-export-png]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const card = cards[Number(btn.dataset.exportPng)]
      if (!card) return
      btn.disabled = true
      try {
        const res = await downloadCardPng(card)
        showToast(`已导出高清 PNG：${res.filename}`, 'ok')
      } catch (err) {
        showToast(`PNG 导出失败：${err.message}`, 'danger')
      } finally {
        btn.disabled = false
      }
    })
  })

  host.querySelectorAll('[data-export-raw]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const card = cards[Number(btn.dataset.exportRaw)]
      if (!card) return
      btn.disabled = true
      try {
        const res = await downloadRawAiImage(card)
        showToast(`已下载无字纯 AI 原图：${res.filename}`, 'ok')
      } catch (err) {
        showToast(`下载纯原图失败：${err.message}`, 'danger')
      } finally {
        btn.disabled = false
      }
    })
  })

  host.querySelectorAll('[data-send-draft]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      const card = cards[Number(btn.dataset.sendDraft)]
      if (!card) return
      btn.disabled = true
      btn.textContent = '合成中…'
      try {
        const dims = getExportDimensions(card)
        const pngDataUrl = await renderCardToPngDataUrl(card, dims)
        store.draftEditor.platform = ['xiaohongshu', 'zhihu', 'douyin'].includes(card.platform_target)
          ? card.platform_target
          : 'xiaohongshu'
        store.draftEditor.title = card.title || card.topic || ''
        store.draftEditor.body = buildCardBodyText(card)
        store.draftEditor.imagesBase64 = [pngDataUrl]
        store.draftEditor.imagesMeta = [buildCardAttachmentTag(card, dims)]
        store.draftEditor.attachmentLabel = `${buildCardAttachmentTag(card, dims)} 高清 PNG`
        store.publishMainTab = 'draft'
        store.publishSub = 'editor'
        clearStalePreflight()
        syncUrlState()
        showToast(`已携带 ${dims.width}×${dims.height} 高清 PNG 附图送入「分发」页`, 'ok')
        ctx.navigateTab('publish')
      } catch (err) {
        showToast(`带入分发失败：${err.message}`, 'danger')
        btn.disabled = false
        btn.textContent = '送分发'
      }
    })
  })

  host.querySelectorAll('[data-preview-card]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button')) return
      const card = cards[Number(el.dataset.previewCard)]
      if (card) openCardLightbox(card)
    })
  })
}
