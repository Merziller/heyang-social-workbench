/**
 * 禾杨推流工坊 · 全站自由模型选择器高定毛玻璃 Popover (V4)
 * - 点击顶栏模型胶囊或 AI 副驾抽屉模型标签，原地平滑弹出，不再强跳算力页
 * - 实时搜索框秒滤 66+ 模型
 * - 作用范围切换胶囊：「仅本次副驾对话」（单次覆盖不改全局默认） vs 「设为全站默认」（持久化切换）
 * - 按供应商分组展示 + 免费/本地 vs 云端角标 + 在线指示 + 刷新列表
 * - 底部支持手动输入任意模型 ID 直用 + 快捷跳转算力中心新增供应商
 */

import { api } from './api.js'
import { iconSvg } from './icons.js'
import { getActiveAiDisplay, getCopilotActiveModelDisplay, store } from './store.js'
import { esc, showToast } from './ui.js'

let pickerEl = null
let isOpen = false
let currentScope = 'global' // 'copilot' | 'global'
let anchorElement = null
let searchQuery = ''
let loading = false
let manualProviderId = ''
let manualModelInput = ''

let pickerHooks = {
  onModelChanged: null,
  navigateTab: null,
  closeCopilot: null,
}

function normalizeCatalogFromProviders(provData) {
  const list = provData?.providers || []
  const active = list.find((p) => p.is_active) || list[0]
  return {
    ok: true,
    active_provider_id: active?.id || '',
    active_model_id: active?.model_id || '',
    auto_batch_free_only: Boolean(provData?.auto_batch_free_only ?? true),
    providers: list.map((p) => ({
      id: p.id,
      name: p.name || p.preset || 'AI 供应商',
      preset: p.preset || 'custom',
      base_url: p.base_url || '',
      model_id: p.model_id || 'auto',
      is_active: Boolean(p.is_active),
      is_free_or_local: Boolean(p.is_free_or_local),
      has_api_key: Boolean(p.has_api_key),
      online: Boolean(p.is_free_or_local || p.has_api_key),
      models: [{ id: p.model_id || 'auto', free: Boolean(p.is_free_or_local) }],
    })),
  }
}

async function fetchCatalog({ refresh = false } = {}) {
  loading = true
  renderPopoverContent()
  try {
    const res = await api.getAiModelsCatalog({ refresh })
    if (res && Array.isArray(res.providers)) {
      store.aiModelsCatalog = res
    }
  } catch {
    // 优雅兜底：若新接口尚未就绪，自动基于 /api/ai/providers 构造完整目录
    try {
      const provRes = await api.listAiProviders()
      store.aiProviders = provRes
      store.aiModelsCatalog = normalizeCatalogFromProviders(provRes)
    } catch {
      if (!store.aiModelsCatalog) {
        store.aiModelsCatalog = normalizeCatalogFromProviders(store.aiProviders)
      }
    }
  } finally {
    loading = false
    renderPopoverContent()
  }
}

function positionPopover() {
  if (!pickerEl || !anchorElement) return
  const rect = anchorElement.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const popW = Math.min(410, vw - 20)
  pickerEl.style.width = `${popW}px`

  // 先测量高度
  const popH = Math.min(pickerEl.offsetHeight || 500, vh - 24)
  let left = rect.right - popW
  if (left < 10) left = Math.max(10, rect.left)
  if (left + popW > vw - 10) left = vw - popW - 10

  let top = rect.bottom + 8
  if (top + popH > vh - 10) {
    top = Math.max(10, vh - popH - 10)
  }

  pickerEl.style.left = `${Math.round(left)}px`
  pickerEl.style.top = `${Math.round(top)}px`
}

function getFilteredGroups() {
  const catalog = store.aiModelsCatalog || normalizeCatalogFromProviders(store.aiProviders)
  const providers = Array.isArray(catalog.providers) ? catalog.providers : []
  const q = searchQuery.trim().toLowerCase()

  return providers
    .map((p) => {
      const rawModels = Array.isArray(p.models) && p.models.length > 0
        ? p.models
        : [{ id: p.model_id || 'auto', free: Boolean(p.is_free_or_local) }]

      // 去重并确保当前配置的主 model_id 排在前面
      const seen = new Set()
      const merged = []
      if (p.model_id) {
        const hit = rawModels.find((m) => (typeof m === 'string' ? m : m.id) === p.model_id)
        seen.add(p.model_id)
        merged.push({
          id: p.model_id,
          free: typeof hit === 'object' ? Boolean(hit.free ?? hit.is_free_guess ?? p.is_free_or_local) : Boolean(p.is_free_or_local),
          isConfiguredDefault: true,
        })
      }
      for (const m of rawModels) {
        const id = typeof m === 'string' ? m : m.id
        if (!id || seen.has(id)) continue
        seen.add(id)
        merged.push({
          id,
          free: typeof m === 'object' ? Boolean(m.free ?? m.is_free_guess ?? p.is_free_or_local) : Boolean(p.is_free_or_local),
          isConfiguredDefault: false,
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

async function applyModelSelection(provider, modelId, isFreeGuess) {
  const cleanModel = String(modelId || '').trim()
  if (!cleanModel) {
    showToast('请输入有效的模型名称', 'warn')
    return
  }

  if (currentScope === 'copilot') {
    store.copilotModelOverride = {
      provider_id: provider?.id || '',
      provider_name: provider?.name || '自定义模型',
      model_id: cleanModel,
      is_free_or_local: Boolean(isFreeGuess ?? provider?.is_free_or_local),
    }
    pickerHooks.onModelChanged?.()
    showToast(`副驾本次对话已切换为 ${cleanModel}（不影响全站默认）`, 'ok')
    closeModelPicker()
    return
  }

  // 设为全站默认
  try {
    if (provider?.id) {
      await api.quickSwitchAiModel({
        provider_id: provider.id,
        model_id: cleanModel,
      })
    }
    // 若与临时覆盖重合，可顺手清理旧临时覆盖让全站保持清爽统一
    const [provRes] = await Promise.allSettled([api.listAiProviders()])
    if (provRes.status === 'fulfilled') store.aiProviders = provRes.value
    store.aiModelsCatalog = null
    pickerHooks.onModelChanged?.()
    showToast(`全站主模型已切换为 ${provider?.name || ''} · ${cleanModel}`, 'ok')
    closeModelPicker()
  } catch (err) {
    // 兜底尝试老接口（activate 或 save）
    try {
      if (provider?.id) {
        await api.saveAiProvider({
          id: provider.id,
          name: provider.name,
          preset: provider.preset || 'custom',
          base_url: provider.base_url,
          model_id: cleanModel,
          is_free_or_local: Boolean(isFreeGuess ?? provider.is_free_or_local),
          activate: true,
        })
        store.aiProviders = await api.listAiProviders()
        store.aiModelsCatalog = null
        pickerHooks.onModelChanged?.()
        showToast(`全站主模型已切换为 ${cleanModel}`, 'ok')
        closeModelPicker()
        return
      }
    } catch {
      // 忽略二次错误
    }
    showToast(`切换全站模型失败：${err.message}`, 'danger')
  }
}

function renderPopoverContent() {
  if (!pickerEl || !isOpen) return
  const groups = getFilteredGroups()
  const activeGlobal = getActiveAiDisplay()
  const copilotDisp = getCopilotActiveModelDisplay()
  const totalModels = groups.reduce((acc, g) => acc + g.models.length, 0)

  const providersForManual = (store.aiModelsCatalog?.providers || store.aiProviders?.providers || [])
  if (!manualProviderId && providersForManual.length > 0) {
    manualProviderId = (providersForManual.find((p) => p.is_active) || providersForManual[0]).id
  }

  pickerEl.innerHTML = `
    <div class="mp-header">
      <div class="mp-search-box">
        <span class="mp-search-icon">${iconSvg('search', 14)}</span>
        <input
          type="text"
          id="mp-search-input"
          class="mp-search-input"
          value="${esc(searchQuery)}"
          placeholder="搜索供应商或模型名（如 deepseek / gemini）"
          autocomplete="off"
        />
        ${searchQuery ? `<button type="button" class="mp-clear-q" id="mp-clear-q" aria-label="清空搜索">${iconSvg('close', 12)}</button>` : ''}
      </div>
      <button type="button" class="ghost-icon-btn ${loading ? 'is-spinning' : ''}" id="mp-refresh-btn" title="实时刷新模型列表">
        ${iconSvg('refresh', 14)}
      </button>
    </div>

    <div class="mp-scope-bar">
      <div class="seg-control mp-scope-seg" role="tablist" aria-label="切换模型作用范围">
        <button type="button" class="seg-btn ${currentScope === 'copilot' ? 'is-active' : ''}" data-mp-scope="copilot">仅本次副驾对话</button>
        <button type="button" class="seg-btn ${currentScope === 'global' ? 'is-active' : ''}" data-mp-scope="global">设为全站默认</button>
      </div>
      <span class="mp-count-pill tabular-nums">${totalModels} 可选</span>
    </div>

    ${store.copilotModelOverride
      ? `<div class="mp-override-banner">
          <span>副驾临时模型：<strong>${esc(store.copilotModelOverride.model_id)}</strong></span>
          <button type="button" class="btn btn-ghost btn-xs" id="mp-reset-override-btn" style="height:22px;padding:0 8px;">恢复跟随默认</button>
        </div>`
      : ''}

    <div class="mp-list" id="mp-list">
      ${loading && totalModels === 0
        ? `<div class="mp-empty"><div class="boot-spinner"></div><span>正在拉取各供应商实时模型目录…</span></div>`
        : groups.length === 0
          ? `<div class="mp-empty"><span>未匹配到「${esc(searchQuery)}」，可在下方手动输入模型 ID 直用</span></div>`
          : groups
              .map((p) => {
                const isProviderActive = p.id === activeGlobal.id || p.is_active
                return `
                  <div class="mp-group">
                    <div class="mp-group-head">
                      <div class="mp-group-title">
                        <span class="mp-online-dot ${p.online === false ? 'is-off' : ''}"></span>
                        <span>${esc(p.name)}</span>
                        ${isProviderActive ? '<span class="badge badge-accent" style="height:18px;font-size:10px;padding:0 6px;">默认</span>' : ''}
                      </div>
                      <span class="subtle-text tabular-nums" style="font-size:11px;">${p.models.length} 个模型</span>
                    </div>
                    <div class="mp-group-items">
                      ${p.models
                        .slice(0, 80)
                        .map((m) => {
                          const isSelected = currentScope === 'copilot'
                            ? (copilotDisp.providerId === p.id && copilotDisp.model === m.id)
                            : (isProviderActive && activeGlobal.model === m.id)
                          return `
                            <button
                              type="button"
                              class="mp-model-row ${isSelected ? 'is-selected' : ''}"
                              data-mp-prov="${esc(p.id)}"
                              data-mp-model="${esc(m.id)}"
                              data-mp-free="${m.free ? '1' : '0'}"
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
      <form class="mp-manual-row" id="mp-manual-form">
        <select class="select mp-manual-prov" id="mp-manual-prov" aria-label="所属供应商">
          ${providersForManual
            .map((p) => `<option value="${esc(p.id)}" ${p.id === manualProviderId ? 'selected' : ''}>${esc(p.name)}</option>`)
            .join('')}
        </select>
        <input
          type="text"
          class="input mp-manual-input"
          id="mp-manual-input"
          value="${esc(manualModelInput)}"
          placeholder="手动输入任意模型 ID 直用"
          autocomplete="off"
        />
        <button type="submit" class="btn btn-soft btn-xs" style="height:30px;">直用</button>
      </form>
      <div class="mp-footer-links">
        <span class="subtle-text" style="font-size:11px;">支持秒切本地免费池与任意云端接口</span>
        <button type="button" class="mp-goto-settings" id="mp-goto-settings-btn">
          <span>去设置页新增模型</span>
          ${iconSvg('arrowRight', 12)}
        </button>
      </div>
    </div>
  `

  bindPopoverEvents()
  requestAnimationFrame(positionPopover)
}

function bindPopoverEvents() {
  if (!pickerEl) return
  const providers = store.aiModelsCatalog?.providers || store.aiProviders?.providers || []

  const searchInp = pickerEl.querySelector('#mp-search-input')
  searchInp?.addEventListener('input', (e) => {
    searchQuery = e.target.value
    const pos = e.target.selectionStart || searchQuery.length
    renderPopoverContent()
    const nextInp = pickerEl?.querySelector('#mp-search-input')
    if (nextInp) {
      nextInp.focus()
      nextInp.setSelectionRange(pos, pos)
    }
  })

  searchInp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      const firstBtn = pickerEl?.querySelector('.mp-model-row')
      if (firstBtn) firstBtn.click()
    }
  })

  pickerEl.querySelector('#mp-clear-q')?.addEventListener('click', () => {
    searchQuery = ''
    renderPopoverContent()
    pickerEl?.querySelector('#mp-search-input')?.focus()
  })

  pickerEl.querySelector('#mp-refresh-btn')?.addEventListener('click', () => {
    fetchCatalog({ refresh: true })
  })

  pickerEl.querySelectorAll('[data-mp-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentScope = btn.dataset.mpScope === 'copilot' ? 'copilot' : 'global'
      renderPopoverContent()
    })
  })

  pickerEl.querySelector('#mp-reset-override-btn')?.addEventListener('click', () => {
    store.copilotModelOverride = null
    pickerHooks.onModelChanged?.()
    showToast('AI 副驾已恢复跟随全站默认主模型', 'ok')
    renderPopoverContent()
  })

  pickerEl.querySelectorAll('.mp-model-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prov = providers.find((p) => p.id === btn.dataset.mpProv)
      const modelId = btn.dataset.mpModel
      const isFree = btn.dataset.mpFree === '1'
      applyModelSelection(prov, modelId, isFree)
    })
  })

  pickerEl.querySelector('#mp-manual-prov')?.addEventListener('change', (e) => {
    manualProviderId = e.target.value
  })
  pickerEl.querySelector('#mp-manual-input')?.addEventListener('input', (e) => {
    manualModelInput = e.target.value
  })

  pickerEl.querySelector('#mp-manual-form')?.addEventListener('submit', (e) => {
    e.preventDefault()
    const prov = providers.find((p) => p.id === manualProviderId) || providers[0]
    const clean = String(manualModelInput || '').trim()
    if (!clean) {
      showToast('请先输入模型名称，例如 deepseek-chat 或 gpt-4o-mini', 'warn')
      return
    }
    manualModelInput = ''
    applyModelSelection(prov, clean, prov?.is_free_or_local)
  })

  pickerEl.querySelector('#mp-goto-settings-btn')?.addEventListener('click', () => {
    closeModelPicker()
    pickerHooks.closeCopilot?.()
    store.settingsSub = 'ai'
    store.settingsAiTab = 'text'
    store.providerForm.capability = 'text'
    store.providerForm.editingId = ''
    store.providerModalOpen = true
    pickerHooks.navigateTab?.('settings')
  })
}

export function initModelPicker(hooks = {}) {
  pickerHooks = { ...pickerHooks, ...hooks }
  if (pickerEl) return

  pickerEl = document.createElement('div')
  pickerEl.id = 'model-picker-popover'
  pickerEl.className = 'model-picker-popover'
  pickerEl.setAttribute('role', 'dialog')
  pickerEl.setAttribute('aria-label', '自由选择 AI 模型')
  pickerEl.setAttribute('aria-hidden', 'true')
  document.body.appendChild(pickerEl)

  document.addEventListener('pointerdown', (e) => {
    if (!isOpen) return
    if (pickerEl.contains(e.target)) return
    if (anchorElement && anchorElement.contains(e.target)) return
    closeModelPicker()
  })

  window.addEventListener('resize', () => {
    if (isOpen) positionPopover()
  })
}

export function isModelPickerOpen() {
  return isOpen
}

export function openModelPicker({ anchor, defaultScope = 'global' } = {}) {
  if (!pickerEl) initModelPicker()
  if (isOpen && anchorElement === anchor) {
    closeModelPicker()
    return
  }
  anchorElement = anchor || document.getElementById('topbar-model-btn')
  currentScope = defaultScope === 'copilot' ? 'copilot' : 'global'
  searchQuery = ''
  isOpen = true

  pickerEl.classList.add('is-open')
  pickerEl.setAttribute('aria-hidden', 'false')

  renderPopoverContent()
  positionPopover()

  if (!store.aiModelsCatalog) {
    fetchCatalog({ refresh: false })
  }

  setTimeout(() => {
    pickerEl?.querySelector('#mp-search-input')?.focus()
  }, 60)
}

export function closeModelPicker() {
  if (!pickerEl || !isOpen) return
  isOpen = false
  pickerEl.classList.remove('is-open')
  pickerEl.setAttribute('aria-hidden', 'true')
}
