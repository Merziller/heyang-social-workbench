/**
 * 禾杨推流工坊 · 通用界面工具（防 XSS 转义、格式化、轻提示、剪贴板、真图杂志灯箱）(V4.5)
 */

import { downloadCardPng, downloadRawAiImage, getExportDimensions, renderCardToPngDataUrl } from './png-exporter.js'

export function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function fmtCount(n) {
  const v = Number(n || 0)
  if (!Number.isFinite(v)) return '0'
  if (v >= 100000000) return `${(v / 100000000).toFixed(2)} 亿`
  if (v >= 10000) return `${(v / 10000).toFixed(1)} 万`
  return Math.round(v).toLocaleString('zh-CN')
}

export function fmtPct(n, digits = 1) {
  const v = Number(n || 0)
  if (!Number.isFinite(v)) return '0%'
  return `${v.toFixed(digits)}%`
}

export function fmtTime(iso) {
  if (!iso) return '刚刚'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export function shortModelName(model, maxLen = 22) {
  const raw = String(model || '').trim()
  if (!raw) return 'AI'
  const parts = raw.split('/')
  const tail = parts[parts.length - 1] || raw
  return tail.length > maxLen ? `${tail.slice(0, maxLen - 1)}…` : tail
}

export function showToast(message, tone = 'ok', durationMs = 3200) {
  const stack = document.getElementById('toast-stack')
  if (!stack) return
  const el = document.createElement('div')
  el.className = `toast is-${tone}`
  el.textContent = String(message || '')
  stack.appendChild(el)
  setTimeout(() => {
    el.style.opacity = '0'
    el.style.transform = 'translateY(-4px)'
    el.style.transition = 'opacity 180ms ease, transform 180ms ease'
    setTimeout(() => el.remove(), 200)
  }, durationMs)
}

export async function copyText(text, successMsg = '已复制到剪贴板') {
  const str = String(text || '')
  if (!str) return false
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(str)
      showToast(successMsg, 'ok')
      return true
    }
  } catch {
    // 走降级选中复制
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = str
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
    showToast(successMsg, 'ok')
    return true
  } catch {
    showToast('复制失败，请手动选中复制', 'warn')
    return false
  }
}

export const PLATFORM_LABEL_MAP = Object.freeze({
  douyin: '抖音',
  xiaohongshu: '小红书',
  zhihu: '知乎',
  bilibili: 'B站',
  wechat_mp: '公众号',
  x: 'X',
  x_twitter: 'X',
  github: 'GitHub',
  kuaishou: '快手',
  xianyu: '闲鱼',
  qq_channel: 'QQ频道',
})

export function platformLabel(code) {
  return PLATFORM_LABEL_MAP[String(code || '').toLowerCase()] || String(code || '其他')
}

export const INTENT_TAG_MAP = Object.freeze({
  netdisk_demand: '求资源',
  tool_inquiry: '问工具',
  yanyan_story_demand: '求书名',
  commercial_lead: '商单意向',
  warm_interest: '高兴趣',
  general_comment: '普通互动',
})

export function intentTagLabel(tag) {
  return INTENT_TAG_MAP[tag] || tag
}

export function formatEventSummary(ev) {
  if (!ev || typeof ev !== 'object') return null
  const p = ev.payload || ev.data || {}
  if (p.label) return { title: p.label, time: fmtTime(ev.timestamp || ev.at) }
  if (p.message) return { title: p.message, time: fmtTime(ev.timestamp || ev.at) }
  if (ev.event === 'ai_provider_change') {
    const capText = p.capability === 'image' ? '生图主模型' : '主模型'
    return { title: `已切换${capText}：${p.name || p.model_id || '新算力配置'}`, time: fmtTime(ev.timestamp) }
  }
  if (p.domain === 'douyin_metrics') {
    return { title: `已导入 ${p.imported_count || 0} 条抖音留存作品数据`, time: fmtTime(ev.timestamp) }
  }
  if (p.domain === 'douyin_diagnostic') {
    return { title: `抖音留存诊断完成 · 健康分 ${p.health_score ?? '--'}/100`, time: fmtTime(ev.timestamp) }
  }
  if (p.domain === 'comments') {
    return { title: `评论线索更新 · ${p.synced_count || 0} 条评论已打分`, time: fmtTime(ev.timestamp) }
  }
  if (p.domain === 'synergy_attribution') {
    return { title: `网盘转化记账更新 · 新增转存 ${p.transfers || 0} 次`, time: fmtTime(ev.timestamp) }
  }
  if (p.domain === 'accounts') {
    return { title: '社媒账号台账已更新', time: fmtTime(ev.timestamp) }
  }
  return null
}

export function formatPreflightWarning(w) {
  if (typeof w === 'string') return w.trim()
  if (w && typeof w === 'object') {
    return String(w.message || w.detail || w.reason || w.tip || w.code || '').trim()
  }
  return String(w || '').trim()
}

const NO_LINE_START_RE = /^[，。！？、：；）》】」』”’,.!?;:)\]—…·]+$/
const NO_LINE_END_RE = /^[（《【「『“‘(\[]+$/
const CJK_FULL_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/

function charVisualWeight(ch) {
  if (!ch) return 0
  if (ch === ' ') return 0.34
  if (CJK_FULL_RE.test(ch)) return 1.0
  if (/[A-Z]/.test(ch)) return 0.66
  return 0.54
}

function stringVisualWeight(str) {
  let w = 0
  for (const ch of Array.from(String(str || ''))) w += charVisualWeight(ch)
  return w
}

function tokenizeWeighted(text) {
  const tokens = []
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim())
  let buf = ''
  for (const ch of chars) {
    if (/[A-Za-z0-9.%+-]/.test(ch)) {
      buf += ch
    } else {
      if (buf) {
        tokens.push(buf)
        buf = ''
      }
      tokens.push(ch)
    }
  }
  if (buf) tokens.push(buf)
  return tokens
}

/**
 * 中英文加权防孤字折行算法（消除缩略卡标题最后一行 1~2 字孤行与标点孤头）
 */
export function wrapMagazineTitleLines(text, maxWeight = 10.5, maxLines = 2) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return []
  if (stringVisualWeight(clean) <= maxWeight) return [clean]

  const tokens = tokenizeWeighted(clean)
  const lines = []
  let curTokens = []
  let curW = 0
  let truncated = false

  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i]
    const w = stringVisualWeight(tk)
    if (curW + w > maxWeight && curTokens.length > 0) {
      // 避头标点优先挂在当前行末（略宽 0.6 容差）
      if (NO_LINE_START_RE.test(tk) && curW + w <= maxWeight + 0.7) {
        curTokens.push(tk)
        curW += w
        continue
      }
      // 避尾左括号随下个词下移
      if (curTokens.length > 1 && NO_LINE_END_RE.test(curTokens[curTokens.length - 1])) {
        const moved = curTokens.pop()
        lines.push(curTokens.join('').trim())
        curTokens = [moved, tk]
        curW = stringVisualWeight(moved) + w
      } else {
        lines.push(curTokens.join('').trim())
        curTokens = tk === ' ' ? [] : [tk]
        curW = tk === ' ' ? 0 : w
      }
      if (lines.length >= maxLines) {
        truncated = true
        break
      }
    } else {
      if (curTokens.length === 0 && tk === ' ') continue
      curTokens.push(tk)
      curW += w
    }
  }

  if (!truncated && curTokens.length > 0 && lines.length < maxLines) {
    lines.push(curTokens.join('').trim())
  }

  // 防孤字平衡：当恰好 2 行且未截断，第 2 行有效字重太短（<= 2.5，如落单 1~2 字），从第 1 行末尾匀 1~2 词下来
  if (!truncated && lines.length === 2) {
    const line2Core = lines[1].replace(/[，。！？、：；）》】」』”’,.!?;:)\]]/g, '')
    const w2 = stringVisualWeight(line2Core)
    if (w2 > 0 && w2 <= 2.5) {
      const t1 = tokenizeWeighted(lines[0])
      const t2 = tokenizeWeighted(lines[1])
      let shifted = 0
      while (t1.length > 4 && shifted < 2) {
        const candidate = t1[t1.length - 1]
        if (candidate === ' ') {
          t1.pop()
          continue
        }
        const nextL2 = [candidate, ...t2].join('').trim()
        const nextL1 = t1.slice(0, -1).join('').trim()
        if (
          stringVisualWeight(nextL2) <= maxWeight &&
          stringVisualWeight(nextL1) >= 4.5 &&
          !NO_LINE_START_RE.test(candidate) &&
          !NO_LINE_END_RE.test(t1[t1.length - 2] || '')
        ) {
          t1.pop()
          t2.unshift(candidate)
          shifted += 1
        } else {
          break
        }
      }
      lines[0] = t1.join('').trim()
      lines[1] = t2.join('').trim()
    }
  }

  if (truncated && lines.length >= maxLines) {
    let last = lines[maxLines - 1]
    while (last.length > 2 && stringVisualWeight(`${last}…`) > maxWeight) {
      last = last.slice(0, -1)
    }
    lines[maxLines - 1] = `${last.replace(/[，、：；\s]+$/, '')}…`
  }

  return lines.slice(0, maxLines).filter(Boolean)
}

/**
 * 渲染杂志模式（ai_magazine）的高保真图文叠层 HTML，供画廊与灯箱即时渲染
 */
export function renderMagazineStageHtml(card, { compact = true } = {}) {
  const bullets = Array.isArray(card.bullets)
    ? card.bullets.filter((b) => String(b || '').trim()).slice(0, compact ? 2 : 3)
    : []
  const tagText = card.tag || `0${card.seq_index || 1} · 光影画报`
  const titleLines = wrapMagazineTitleLines(
    card.title || card.topic || '',
    compact ? 10.6 : 13.8,
    2,
  )
  const titleHtml = titleLines.length > 0
    ? titleLines.map((ln) => `<span class="mag-title-line">${esc(ln)}</span>`).join('')
    : `<span class="mag-title-line">${esc(card.title || card.topic || '')}</span>`

  return `
    <div class="mag-poster ${compact ? 'is-compact' : 'is-large'}">
      <img class="poster-real-img" src="${esc(card.image_url)}" alt="${esc(card.title || 'AI 配图')}" decoding="async" />
      <div class="mag-overlay">
        <div class="mag-top-scrim">
          <div class="mag-tag-row">
            <span class="mag-tag-pill"><i></i>${esc(tagText)}</span>
            <span class="mag-page-pill">P${card.seq_index || 1}/${card.total_planned || 1}</span>
          </div>
          <div class="mag-title">${titleHtml}</div>
          ${!compact && card.subtitle ? `<div class="mag-sub">${esc(card.subtitle)}</div>` : ''}
        </div>
        <div class="mag-focus-window" aria-hidden="true"></div>
        <div class="mag-bottom-scrim">
          ${bullets.length > 0
            ? `<div class="mag-bullets">
                ${bullets.map((b) => `<div class="mag-bullet-line"><span></span><em>${esc(b)}</em></div>`).join('')}
              </div>`
            : ''}
          ${card.cta ? `<div class="mag-cta-bar">${esc(card.cta)}</div>` : ''}
        </div>
      </div>
    </div>
  `
}

let activeLightboxCard = null
let activeLightboxCustomImage = null
let lightboxViewMode = 'composed' // 'composed' | 'raw'
let lightboxRenderSeq = 0

function ensureLightboxRawBtn() {
  const actions = document.querySelector('#lightbox-overlay .lightbox-actions')
  const dlBtn = document.getElementById('lightbox-download-btn')
  if (!actions || !dlBtn) return null
  let rawBtn = document.getElementById('lightbox-raw-btn')
  if (!rawBtn) {
    rawBtn = document.createElement('button')
    rawBtn.type = 'button'
    rawBtn.id = 'lightbox-raw-btn'
    rawBtn.className = 'btn btn-soft btn-sm'
    rawBtn.textContent = '下载纯原图'
    rawBtn.hidden = true
    actions.insertBefore(rawBtn, dlBtn)
  }
  return rawBtn
}

export function initLightbox() {
  const overlay = document.getElementById('lightbox-overlay')
  const closeBtn = document.getElementById('lightbox-close-btn')
  const dlBtn = document.getElementById('lightbox-download-btn')
  if (!overlay) return

  const rawBtn = ensureLightboxRawBtn()

  const close = () => {
    overlay.classList.remove('is-open')
    overlay.setAttribute('aria-hidden', 'true')
    activeLightboxCard = null
    activeLightboxCustomImage = null
  }

  closeBtn?.addEventListener('click', close)
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('is-open')) {
      close()
    }
  })

  dlBtn?.addEventListener('click', async () => {
    if (activeLightboxCard) {
      try {
        const res = await downloadCardPng(activeLightboxCard)
        showToast(`已导出高清 PNG：${res.filename}`, 'ok')
      } catch (err) {
        showToast(`导出图片失败：${err.message}`, 'danger')
      }
      return
    }
    if (activeLightboxCustomImage?.src) {
      const a = document.createElement('a')
      a.href = activeLightboxCustomImage.src
      a.download = `ai-preview-${Date.now()}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      showToast('已下载实测预览图', 'ok')
    }
  })

  rawBtn?.addEventListener('click', async () => {
    if (!activeLightboxCard?.image_url) return
    try {
      const res = await downloadRawAiImage(activeLightboxCard)
      showToast(`已下载无字纯 AI 原图：${res.filename}`, 'ok')
    } catch (err) {
      showToast(`下载原图失败：${err.message}`, 'danger')
    }
  })
}

function renderLightboxMetaFooter(card) {
  const modelText = [card.image_provider_name, card.image_model].filter(Boolean).join(' · ')
  const sizeText = card.image_width && card.image_height
    ? `${card.image_width}×${card.image_height}`
    : (card.aspect_ratio || '3:4')
  const promptText = String(card.image_prompt || '').trim()

  if (!modelText && !promptText) return ''

  return `
    <div class="lightbox-meta-foot">
      <div class="lightbox-meta-row">
        ${modelText ? `<span class="badge badge-ok">生图引擎：${esc(modelText)}</span>` : ''}
        <span class="badge badge-bronze">规格：${esc(sizeText)}</span>
        ${promptText ? `<button type="button" class="btn btn-ghost btn-xs" id="lightbox-copy-prompt-btn" style="margin-left:auto;">复制画面提示词</button>` : ''}
      </div>
      ${promptText ? `<div class="lightbox-prompt-text" title="${esc(promptText)}">画面提示词：${esc(promptText)}</div>` : ''}
    </div>
  `
}

function renderCardLightboxBody(card, bodyEl) {
  const seq = ++lightboxRenderSeq
  const hasRealImg = Boolean(card.image_url)
  const isMagazine = hasRealImg && card.render_mode !== 'ai_pure'
  const isPure = hasRealImg && card.render_mode === 'ai_pure'

  if (isMagazine) {
    const switchHtml = `
      <div class="lightbox-mode-bar">
        <div class="seg-control seg-control-sm" role="tablist" aria-label="灯箱成品与原图切换">
          <button type="button" class="seg-btn ${lightboxViewMode === 'composed' ? 'is-active' : ''}" data-lb-mode="composed">杂志成品效果</button>
          <button type="button" class="seg-btn ${lightboxViewMode === 'raw' ? 'is-active' : ''}" data-lb-mode="raw">无字 AI 原图</button>
        </div>
        <span class="subtle-text" style="font-size:11.5px;">${lightboxViewMode === 'composed' ? '所见即导出成品 PNG' : '纯净无文字遮挡原图'}</span>
      </div>
    `
    const stageHtml =
      lightboxViewMode === 'raw'
        ? `<div class="lightbox-stage-wrap"><img class="lightbox-real-img" src="${esc(card.image_url)}" alt="${esc(card.title || '')}" /></div>`
        : `<div class="lightbox-stage-wrap" id="lightbox-composed-slot">
            <div class="lightbox-mag-shell" data-ratio="${esc(card.aspect_ratio || '3:4')}">${renderMagazineStageHtml(card, { compact: false })}</div>
          </div>`

    bodyEl.innerHTML = `<div class="lightbox-rich-wrap">${switchHtml}${stageHtml}${renderLightboxMetaFooter(card)}</div>`

    // 杂志成品模式下异步渲染真实 Canvas 成品 PNG，保证灯箱预览与下载成片 100% 一致
    if (lightboxViewMode === 'composed') {
      renderCardToPngDataUrl(card)
        .then((dataUrl) => {
          if (seq !== lightboxRenderSeq || !activeLightboxCard || lightboxViewMode !== 'composed') return
          const slot = document.getElementById('lightbox-composed-slot')
          if (slot && dataUrl) {
            slot.innerHTML = `<img class="lightbox-real-img" src="${dataUrl}" alt="${esc(card.title || '杂志成品')}" />`
          }
        })
        .catch(() => {
          // 保留 CSS 高保真杂志预览即可
        })
    }
  } else if (isPure) {
    bodyEl.innerHTML = `
      <div class="lightbox-rich-wrap">
        <div class="lightbox-stage-wrap">
          <img class="lightbox-real-img" src="${esc(card.image_url)}" alt="${esc(card.title || 'AI 原图')}" />
        </div>
        ${renderLightboxMetaFooter(card)}
      </div>
    `
  } else {
    bodyEl.innerHTML = `
      <div class="lightbox-rich-wrap">
        <div class="lightbox-stage-wrap">
          ${card.svg_markup || '<p class="muted-text">暂无预览画面</p>'}
        </div>
      </div>
    `
  }

  bodyEl.querySelectorAll('[data-lb-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      lightboxViewMode = btn.dataset.lbMode === 'raw' ? 'raw' : 'composed'
      renderCardLightboxBody(card, bodyEl)
    })
  })

  bodyEl.querySelector('#lightbox-copy-prompt-btn')?.addEventListener('click', () => {
    if (card.image_prompt) copyText(card.image_prompt, '已复制 AI 画面提示词')
  })
}

export function openCardLightbox(card) {
  const overlay = document.getElementById('lightbox-overlay')
  const titleEl = document.getElementById('lightbox-title')
  const subEl = document.getElementById('lightbox-sub')
  const bodyEl = document.getElementById('lightbox-body')
  const dlBtn = document.getElementById('lightbox-download-btn')
  if (!overlay || !bodyEl || !card) return

  activeLightboxCard = card
  activeLightboxCustomImage = null
  lightboxViewMode = 'composed'

  const dims = getExportDimensions(card)
  const modeLabel =
    card.image_url && card.render_mode === 'ai_pure'
      ? '纯 AI 原图直出'
      : card.image_url
        ? 'AI 配图杂志卡'
        : '纯文字快卡'

  if (titleEl) titleEl.textContent = card.title || '制片高清预览'
  if (subEl) {
    subEl.textContent = `第 ${card.seq_index || 1}/${card.total_planned || 1} 张 · ${modeLabel} · ${dims.width}×${dims.height}`
  }
  if (dlBtn) {
    dlBtn.textContent = card.image_url && card.render_mode === 'ai_pure' ? '导出高清原图 PNG' : '导出高清 PNG'
  }

  const rawBtn = ensureLightboxRawBtn()
  if (rawBtn) {
    rawBtn.hidden = !(card.image_url && card.render_mode !== 'ai_pure')
  }

  renderCardLightboxBody(card, bodyEl)
  overlay.classList.add('is-open')
  overlay.setAttribute('aria-hidden', 'false')
}

export function openImageLightbox({ src, title = 'AI 生图实测预览', sub = '', model = '', prompt = '', width = 0, height = 0 } = {}) {
  const overlay = document.getElementById('lightbox-overlay')
  const titleEl = document.getElementById('lightbox-title')
  const subEl = document.getElementById('lightbox-sub')
  const bodyEl = document.getElementById('lightbox-body')
  const dlBtn = document.getElementById('lightbox-download-btn')
  if (!overlay || !bodyEl || !src) return

  activeLightboxCard = null
  activeLightboxCustomImage = { src, title }

  if (titleEl) titleEl.textContent = title
  if (subEl) subEl.textContent = sub || (width && height ? `${width}×${height}` : '实测真图预览')
  if (dlBtn) dlBtn.textContent = '下载预览图'

  const rawBtn = ensureLightboxRawBtn()
  if (rawBtn) rawBtn.hidden = true

  bodyEl.innerHTML = `
    <div class="lightbox-rich-wrap">
      <div class="lightbox-stage-wrap">
        <img class="lightbox-real-img" src="${esc(src)}" alt="${esc(title)}" />
      </div>
      ${renderLightboxMetaFooter({
        image_model: model,
        image_width: width,
        image_height: height,
        image_prompt: prompt,
      })}
    </div>
  `

  bodyEl.querySelector('#lightbox-copy-prompt-btn')?.addEventListener('click', () => {
    if (prompt) copyText(prompt, '已复制测试画面提示词')
  })

  overlay.classList.add('is-open')
  overlay.setAttribute('aria-hidden', 'false')
}
