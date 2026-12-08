/**
 * 禾杨推流工坊 · 制片页「生图引擎快捷切换」高定毛玻璃 Popover (V4.5)
 * - 复用全局自由选模弹层视觉体系，专注展示 image_providers 与已拉取生图模型
 * - 点击任意生图模型即调用 POST /api/ai/quick-switch ({ provider_id, model_id, capability: 'image' })
 *   1 秒切换生图主模型，绝不影响对话文本主模型
 * - 支持实时搜索、刷新目录、手动输入模型名直用，以及直达「算力 → AI 生图模型」
 */

import { api } from './api.js'
import { iconSvg } from './icons.js'
import { getActiveImageAiDisplay, store } from './store.js'
import { esc, showToast } from './ui.js'

let imgPickerEl = null
let isOpen = false
let anchorEl = null
let searchQuery = ''
let loading = false
let manualProviderId = ''
let manualModelInput = ''

let hooks = {
  onImageModelChanged: null,
  navigateTab: null,
}

function getRawImageProviders() {
  const fromCatalog = store.aiModelsCatalog?.image_providers
  if (Array.isArray(fromCatalog) && fromCatalog.length > 0) return fromCatalog
  const fromProv = store.aiProviders?.image_providers
  if (Array.isArray(fromProv) && fromProv.length > 0) {
    return fromProv.map((p) => ({
      ...p,
      online: Boolean(p.online ?? (p.is_free_or_local || p.has_api_key)),
      models: Array.isArray(p.models) && p.models.length > 0
        ? p.models
        : [{ id: p.model_id || 'auto', free: Boolean(p.is_free_or_local) }],
    }))
  }
  return []
}

async function fetchImageCatalog({ refresh = false } = {}) {
  loading = true
  renderContent()
  try {
    const [catRes, provRes] = await Promise.allSettled([
      api.getAiModelsCatalog({ refresh }),
      refresh ? api.listAiProviders() : Promise.resolve(null),
    ])
    if (catRes.status === 'fulfilled' && catRes.value) {
      store.aiModelsCatalog = catRes.value
    }
    if (provRes.status === 'fulfilled' && provRes.value) {
      store.aiProviders = provRes.value
    }
  } catch {
    // 兜底保留现有列表
  } finally {
    loading = false
    renderContent()
  }
}

function positionPopover() {
  if (!imgPickerEl || !anchorEl) return
  const rect = anchorEl.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const popW = Math.min(392, vw - 20)
  imgPickerEl.style.width = `${popW}px`

  const popH = Math.min(imgPickerEl.offsetHeight || 460, vh - 24)
  let left = rect.left
  if (left + popW > vw - 10) left = Math.max(10, vw - popW - 10)
  if (left < 10) left = 10

  let top = rect.bottom + 8
  if (top + popH > vh - 10) {
    top = Math.max(10, rect.top - popH - 8)
  }
  if (top < 10) top = 10

  imgPickerEl.style.left = `${Math.round(left)}px`
  imgPickerEl.style.top = `${Math.round(top)}px`
}

function getFilteredGroups() {
  const providers = getRawImageProviders()
  const q = searchQuery.trim().toLowerCase()

  return providers
    .map((p) => {
      const rawModels = Array.isArray(p.models) && p.models.length > 0
        ? p.models
        : [{ id: p.model_id || 'auto', free: Boolean(p.is_free_or_local) }]

      const seen = new Set()
      const merged = []
      if (p.model_id) {
        const hit = rawModels.find((m) => (typeof m === 'string' ? m : m.id) === p.model_id)
        seen.add(p.model_id)
        merged.push({
          id: p.model_id,
          free: typeof hit === 'object' ? Boolean(hit.free ?? hit.is_free_guess ?? p.is_free_or_local) : Boolean(p.is_free_or_local),
        })
      }
      for (const m of rawModels) {
        const id = typeof m === 'string' ? m : m.id
        if (!id || seen.has(id)) continue
        seen.add(id)
        merged.push({
          id,
          free: typeof m === 'object' ? Boolean(m.free ?? m.is_free_guess ?? p.is_free_or_local) : Boolean(p.is_free_or_local),
        })
      }

      const filtered = q
        ? merged.filter(
            (m) =>
              m.id.toLowerCase().includes(q) ||
              String(p.name || '').toLowerCase().includes(q) ||
              String(p.preset || '').toLowerCase().includes(q),
          )
        : merged

      return { ...p, models: filtered }
    })
    .filter((p) => p.models.length > 0 || !q)
}

async function applyImageModel(provider, modelId) {
  const cleanModel = String(modelId || '').trim()
  if (!cleanModel) {
    showToast('请输入有效的生图模型名称', 'warn')
    return
  }
  if (!provider?.id) {
    showToast('请先在「设置 → AI 模型」配置至少 1 套生图模型', 'warn')
    return
  }

  try {
    await api.quickSwitchAiModel({
      provider_id: provider.id,
      model_id: cleanModel,
      capability: 'image',
    })
    const [provRes, catRes] = await Promise.allSettled([
      api.listAiProviders(),
      api.getAiModelsCatalog({ refresh: false }),
    ])
    if (provRes.status === 'fulfilled') store.aiProviders = provRes.value
    if (catRes.status === 'fulfilled') store.aiModelsCatalog = catRes.value
    store.createImageOverride = null
    hooks.onImageModelChanged?.()
    showToast(`生图主模型已切换为 ${provider.name || ''} · ${cleanModel}`, 'ok')
    closeImageModelPicker()
  } catch (err) {
    showToast(`切换生图模型失败：${err.message}`, 'danger')
  }
}

function renderContent() {
  if (!imgPickerEl || !isOpen) return
  const groups = getFilteredGroups()
  const activeImg = getActiveImageAiDisplay()
  const totalModels = groups.reduce((acc, g) => acc + g.models.length, 0)
  const providersForManual = getRawImageProviders()

  if (!manualProviderId && providersForManual.length > 0) {
    manualProviderId = (providersForManual.find((p) => p.is_active) || providersForManual[0]).id
  }

  imgPickerEl.innerHTML = `
    <div class="mp-header">
      <div class="mp-search-box">
        <span class="mp-search-icon">${iconSvg('search', 14)}</span>
        <input
          type="text"
          id="imp-search-input"
          class="mp-search-input"
          value="${esc(searchQuery)}"
          placeholder="搜索生图供应商或模型名（如 gpt-image / flux）"
          autocomplete="off"
        />
        ${searchQuery ? `<button type="button" class="mp-clear-q" id="imp-clear-q" aria-label="清空搜索">${iconSvg('close', 12)}</button>` : ''}
      </div>
      <button type="button" class="ghost-icon-btn ${loading ? 'is-spinning' : ''}" id="imp-refresh-btn" title="刷新生图模型列表">
        ${iconSvg('refresh', 14)}
      </button>
    </div>

    <div class="mp-scope-bar">
      <span style="font-size:11.5px;font-weight:700;color:var(--ink-primary);">切换生图主模型（不影响对话文本模型）</span>
      <span class="mp-count-pill tabular-nums">${totalModels} 可选</span>
    </div>

    <div class="mp-list" id="imp-list">
      ${loading && totalModels === 0
        ? `<div class="mp-empty"><div class="boot-spinner"></div><span>正在拉取可用生图模型目录…</span></div>`
        : groups.length === 0
          ? `<div class="mp-empty"><span>${providersForManual.length === 0 ? '暂未配置生图供应商，点下方按钮前往配置' : `未匹配到「${esc(searchQuery)}」，可在下方手动输入模型名`}</span></div>`
          : groups
              .map((p) => {
                const isProviderActive = p.id === activeImg.id || p.is_active
                return `
                  <div class="mp-group">
                    <div class="mp-group-head">
                      <div class="mp-group-title">
                        <span class="mp-online-dot ${p.online === false ? 'is-off' : ''}"></span>
                        <span>${esc(p.name)}</span>
                        ${isProviderActive ? '<span class="badge badge-accent" style="height:18px;font-size:10px;padding:0 6px;">主生图</span>' : ''}
                      </div>
                      <span class="subtle-text tabular-nums" style="font-size:11px;">${p.models.length} 个模型</span>
                    </div>
                    <div class="mp-group-items">
                      ${p.models
                        .slice(0, 60)
                        .map((m) => {
                          const isSelected = isProviderActive && activeImg.model === m.id
                          return `
                            <button
                              type="button"
                              class="mp-model-row ${isSelected ? 'is-selected' : ''}"
                              data-imp-prov="${esc(p.id)}"
                              data-imp-model="${esc(m.id)}"
                            >
                              <span class="mp-model-id" title="${esc(m.id)}">${esc(m.id)}</span>
                              <span class="mp-model-right">
                                <span class="badge ${m.free ? 'badge-ok' : 'badge-bronze'}" style="height:18px;font-size:10px;padding:0 6px;">
                                  ${m.free ? '免费/本地' : '云端'}
                                </span>
                                ${isSelected ? `<span class="mp-check-icon">${iconSvg('check', 13)}</span>` : ''}
                              </span>
                            </button>
                          `
                        })
                        .join('')}
                    </div>
                  </div>
                `
              })
              .join('')}
    </div>

    <div class="mp-footer">
      ${providersForManual.length > 0
        ? `<form class="mp-manual-row" id="imp-manual-form">
            <select class="select mp-manual-prov" id="imp-manual-prov" aria-label="所属生图供应商">
              ${providersForManual
                .map((p) => `<option value="${esc(p.id)}" ${p.id === manualProviderId ? 'selected' : ''}>${esc(p.name)}</option>`)
                .join('')}
            </select>
            <input
              type="text"
              class="input mp-manual-input"
              id="imp-manual-input"
              value="${esc(manualModelInput)}"
              placeholder="手动输入任意生图模型名"
              autocomplete="off"
            />
            <button type="submit" class="btn btn-soft btn-xs" style="height:30px;">切换</button>
          </form>`
        : ''}
      <div class="mp-footer-links">
        <span class="subtle-text" style="font-size:11px;">优先本地免费生图池，随时可切云端高清引擎</span>
        <button type="button" class="mp-goto-settings" id="imp-goto-settings-btn">
          <span>去设置管理生图模型</span>
          ${iconSvg('arrowRight', 12)}
        </button>
      </div>
    </div>
  `

  bindEvents()
  requestAnimationFrame(positionPopover)
}

function bindEvents() {
  if (!imgPickerEl) return
  const providers = getRawImageProviders()

  const searchInp = imgPickerEl.querySelector('#imp-search-input')
  searchInp?.addEventListener('input', (e) => {
    searchQuery = e.target.value
    const pos = e.target.selectionStart || searchQuery.length
    renderContent()
    const nextInp = imgPickerEl?.querySelector('#imp-search-input')
    if (nextInp) {
      nextInp.focus()
      nextInp.setSelectionRange(pos, pos)
    }
  })

  searchInp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      imgPickerEl?.querySelector('.mp-model-row')?.click()
    }
  })

  imgPickerEl.querySelector('#imp-clear-q')?.addEventListener('click', () => {
    searchQuery = ''
    renderContent()
    imgPickerEl?.querySelector('#imp-search-input')?.focus()
  })

  imgPickerEl.querySelector('#imp-refresh-btn')?.addEventListener('click', () => {
    fetchImageCatalog({ refresh: true })
  })

  imgPickerEl.querySelectorAll('.mp-model-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prov = providers.find((p) => p.id === btn.dataset.impProv)
      applyImageModel(prov, btn.dataset.impModel)
    })
  })

  imgPickerEl.querySelector('#imp-manual-prov')?.addEventListener('change', (e) => {
    manualProviderId = e.target.value
  })
  imgPickerEl.querySelector('#imp-manual-input')?.addEventListener('input', (e) => {
    manualModelInput = e.target.value
  })
  imgPickerEl.querySelector('#imp-manual-form')?.addEventListener('submit', (e) => {
    e.preventDefault()
    const prov = providers.find((p) => p.id === manualProviderId) || providers[0]
    const clean = String(manualModelInput || '').trim()
    if (!clean) {
      showToast('请先输入生图模型名称', 'warn')
      return
    }
    manualModelInput = ''
    applyImageModel(prov, clean)
  })

  imgPickerEl.querySelector('#imp-goto-settings-btn')?.addEventListener('click', () => {
    closeImageModelPicker()
    store.settingsSub = 'ai'
    store.settingsAiTab = 'image'
    hooks.navigateTab?.('settings')
  })
}

export function initImageModelPicker(nextHooks = {}) {
  hooks = { ...hooks, ...nextHooks }
  if (imgPickerEl) return

  imgPickerEl = document.createElement('div')
  imgPickerEl.id = 'image-model-picker-popover'
  imgPickerEl.className = 'model-picker-popover'
  imgPickerEl.setAttribute('role', 'dialog')
  imgPickerEl.setAttribute('aria-label', '快捷切换 AI 生图模型')
  imgPickerEl.setAttribute('aria-hidden', 'true')
  document.body.appendChild(imgPickerEl)

  document.addEventListener('pointerdown', (e) => {
    if (!isOpen) return
    if (imgPickerEl.contains(e.target)) return
    if (anchorEl && anchorEl.contains(e.target)) return
    closeImageModelPicker()
  })

  window.addEventListener('resize', () => {
    if (isOpen) positionPopover()
  })
}

export function isImageModelPickerOpen() {
  return isOpen
}

export function openImageModelPicker({ anchor } = {}) {
  if (!imgPickerEl) initImageModelPicker()
  if (isOpen && anchorEl === anchor) {
    closeImageModelPicker()
    return
  }
  anchorEl = anchor || document.getElementById('atelier-img-engine-btn')
  searchQuery = ''
  isOpen = true

  imgPickerEl.classList.add('is-open')
  imgPickerEl.setAttribute('aria-hidden', 'false')

  renderContent()
  positionPopover()

  if (!store.aiModelsCatalog?.image_providers) {
    fetchImageCatalog({ refresh: false })
  }

  setTimeout(() => {
    imgPickerEl?.querySelector('#imp-search-input')?.focus()
  }, 60)
}

export function closeImageModelPicker() {
  if (!imgPickerEl || !isOpen) return
  isOpen = false
  imgPickerEl.classList.remove('is-open')
  imgPickerEl.setAttribute('aria-hidden', 'true')
}
