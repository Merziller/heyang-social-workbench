/**
 * 禾杨推流工坊 · 光影编辑室主入口控制器 (V4)
 * - 双境艺术底图轮播氛围引擎（暗夜纸墨 Obsidian Press / 晨曦棱镜画廊 Prism Atelier）
 * - 顶栏模型胶囊 & 副驾模型标签原地弹出「自由模型选择器 Popover」
 * - 全站细腻物理微交互、弹性滑块、数字滚动与全局快捷键（Ctrl+K / 1~5 / Esc）
 * - 实时状态事件流：严禁在用户聚焦输入框时暴力重绘打断输入！
 */

import { api, subscribeEvents } from './api.js'
import { backdropCarousel } from './backdrop-carousel.js'
import { initCopilotDrawer, renderCopilotModelBadge, setCopilotOpen } from './copilot-drawer.js'
import { BRAND_APERTURE_SVG, iconSvg } from './icons.js'
import { closeImageModelPicker, initImageModelPicker, isImageModelPickerOpen } from './image-model-picker.js'
import { closeModelPicker, initModelPicker, isModelPickerOpen, openModelPicker } from './model-picker.js'
import { enhanceViewMotion, initMotionFx } from './motion-fx.js'
import { getActiveAiDisplay, isUserEditingInput, store, syncUrlState, TAB_META } from './store.js'
import { initLightbox, showToast } from './ui.js'
import { handleAtelierSseEvent, renderCreateView } from './views/create.js'
import { renderDouyinView } from './views/douyin.js'
import { pulseHomeStage, renderHomeView, syncHomeStageMotion, unmountHomeStage } from './views/home.js'
import { renderPublishView } from './views/publish.js'
import { renderSettingsView } from './views/settings.js'

const host = document.getElementById('view-host')
let sseRefreshTimer = null

function mountStaticShellIcons() {
  const brandSlot = document.getElementById('brand-mark-slot')
  if (brandSlot) brandSlot.innerHTML = BRAND_APERTURE_SVG

  document.querySelectorAll('.rail-icon[data-icon]').forEach((el) => {
    el.innerHTML = iconSvg(el.dataset.icon, 19)
  })

  const topCopilotIcon = document.getElementById('topbar-copilot-icon')
  if (topCopilotIcon) topCopilotIcon.innerHTML = iconSvg('spark', 14)

  const modelChev = document.getElementById('topbar-model-chev')
  if (modelChev) modelChev.innerHTML = iconSvg('chevronDown', 12)

  const sceneIcon = document.getElementById('scene-next-icon')
  if (sceneIcon) sceneIcon.innerHTML = iconSvg('scene', 14)
}

function applyTheme(theme, { silentUrl = false, silentScene = false } = {}) {
  store.theme = theme === 'light' ? 'light' : 'dark'
  document.documentElement.setAttribute('data-theme', store.theme)
  localStorage.setItem('lumina_press_theme', store.theme)

  const iconEl = document.getElementById('theme-toggle-icon')
  const textEl = document.getElementById('theme-toggle-text')
  if (iconEl) iconEl.innerHTML = iconSvg(store.theme === 'dark' ? 'sun' : 'moon', 14)
  if (textEl) textEl.textContent = store.theme === 'dark' ? '晨曦明境' : '暗夜纸墨'

  if (!silentScene) {
    backdropCarousel.setTheme(store.theme)
  }
  syncHomeStageMotion()

  if (!silentUrl) syncUrlState()
}

function syncHeaderBadges() {
  const meta = TAB_META[store.tab] || TAB_META.home
  const titleEl = document.getElementById('topbar-title')
  const subEl = document.getElementById('topbar-sub')
  if (titleEl) titleEl.textContent = meta.title
  if (subEl) subEl.textContent = meta.sub

  const ai = getActiveAiDisplay()
  const modelTextEl = document.getElementById('topbar-model-text')
  const modelDotEl = document.getElementById('topbar-model-dot')
  if (modelTextEl) modelTextEl.textContent = ai.label
  if (modelDotEl) {
    modelDotEl.classList.toggle('is-warn', !ai.isFree && !ai.hasKey)
  }

  document.querySelectorAll('.rail-item[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === store.tab
    btn.classList.toggle('is-active', active)
    if (active) btn.setAttribute('aria-current', 'page')
    else btn.removeAttribute('aria-current')
  })

  renderCopilotModelBadge()
}

async function fetchCoreProvidersAndSettings() {
  const [provRes, setRes] = await Promise.allSettled([
    api.listAiProviders(),
    api.getSettings(),
  ])
  if (provRes.status === 'fulfilled') store.aiProviders = provRes.value
  if (setRes.status === 'fulfilled') store.settings = setRes.value.settings || setRes.value
  syncHeaderBadges()
}

async function loadDataForTab(tab) {
  if (tab === 'home') {
    const [ovRes] = await Promise.allSettled([api.getOverview(), fetchCoreProvidersAndSettings()])
    if (ovRes.status === 'fulfilled') store.overview = ovRes.value
  } else if (tab === 'douyin') {
    const [dyRes, accRes] = await Promise.allSettled([
      api.getDouyinOverview(30),
      api.listAccounts(),
      fetchCoreProvidersAndSettings(),
    ])
    if (dyRes.status === 'fulfilled') store.douyin = dyRes.value
    if (accRes.status === 'fulfilled') store.accounts = accRes.value.accounts || []
  } else if (tab === 'create') {
    const [atRes] = await Promise.allSettled([
      api.listAtelierCards(40),
      fetchCoreProvidersAndSettings(),
    ])
    if (atRes.status === 'fulfilled') store.atelier = atRes.value
  } else if (tab === 'publish') {
    const [jbRes, cmRes, ndRes, zhRes, accRes, rlRes] = await Promise.allSettled([
      api.listPublishJobs(),
      api.listCommentLeads(0),
      api.getNetdiskReport(),
      api.listZhihuJobs(),
      api.listAccounts(),
      api.getRelayClients(),
      fetchCoreProvidersAndSettings(),
    ])
    if (jbRes.status === 'fulfilled') store.publishJobs = jbRes.value.jobs || []
    if (cmRes.status === 'fulfilled') store.commentLeads = cmRes.value.leads || []
    if (ndRes.status === 'fulfilled') store.netdisk = ndRes.value
    if (zhRes.status === 'fulfilled') store.zhihu = zhRes.value
    if (accRes.status === 'fulfilled') store.accounts = accRes.value.accounts || []
    if (rlRes.status === 'fulfilled') store.relayClients = rlRes.value
  } else if (tab === 'settings') {
    const [accRes, adRes, rlRes, vtRes, ovRes] = await Promise.allSettled([
      api.listAccounts(),
      api.getAdaptersStatus(),
      api.getRelayClients(),
      api.listVaultItems(),
      api.getOverview(),
      fetchCoreProvidersAndSettings(),
    ])
    if (accRes.status === 'fulfilled') store.accounts = accRes.value.accounts || []
    if (adRes.status === 'fulfilled') store.adapters = adRes.value
    if (rlRes.status === 'fulfilled') store.relayClients = rlRes.value
    if (vtRes.status === 'fulfilled') store.vaultItems = vtRes.value.items || []
    if (ovRes.status === 'fulfilled') store.overview = ovRes.value
  }
}

const viewContext = {
  navigateTab,
  syncHeaderBadges,
  openCopilot: (open) => setCopilotOpen(open),
  triggerPulse: (pulse) => {
    store.lastPulse = { ...store.lastPulse, ...pulse }
    pulseHomeStage(store.lastPulse)
  },
  enhanceMotion: () => enhanceViewMotion(host),
  reloadCurrentTab: async ({ force = false } = {}) => {
    if (!force && isUserEditingInput()) return
    await loadDataForTab(store.tab)
    if (!force && isUserEditingInput()) return
    renderActiveTab()
  },
}

function renderActiveTab() {
  if (!host) return
  if (store.tab !== 'home') {
    unmountHomeStage()
  }
  syncHeaderBadges()

  if (store.tab === 'home') renderHomeView(host, viewContext)
  else if (store.tab === 'douyin') renderDouyinView(host, viewContext)
  else if (store.tab === 'create') renderCreateView(host, viewContext)
  else if (store.tab === 'publish') renderPublishView(host, viewContext)
  else if (store.tab === 'settings') renderSettingsView(host, viewContext)

  enhanceViewMotion(host)
}

export async function navigateTab(tab) {
  if (!TAB_META[tab]) return
  closeModelPicker()
  closeImageModelPicker()
  store.tab = tab
  syncUrlState()
  syncHeaderBadges()
  await loadDataForTab(tab)
  renderActiveTab()
  window.scrollTo({ top: 0, behavior: 'instant' })
}

function closeTopOverlay() {
  // 按层级优先级依次关闭最顶层弹窗/弹层
  if (isImageModelPickerOpen()) {
    closeImageModelPicker()
    return true
  }
  if (isModelPickerOpen()) {
    closeModelPicker()
    return true
  }
  const lightbox = document.getElementById('lightbox-overlay')
  if (lightbox?.classList.contains('is-open')) {
    lightbox.classList.remove('is-open')
    lightbox.setAttribute('aria-hidden', 'true')
    return true
  }
  if (store.providerModalOpen) {
    store.providerModalOpen = false
    if (store.tab === 'settings') renderActiveTab()
    return true
  }
  if (store.accountModalOpen) {
    store.accountModalOpen = false
    if (store.tab === 'settings') renderActiveTab()
    return true
  }
  if (store.commentModalOpen) {
    store.commentModalOpen = false
    if (store.tab === 'publish') renderActiveTab()
    return true
  }
  if (store.relayGuideModalOpen) {
    store.relayGuideModalOpen = false
    if (store.tab === 'publish') renderActiveTab()
    return true
  }
  if (store.douyinGuideModalOpen) {
    store.douyinGuideModalOpen = false
    if (store.tab === 'douyin') renderActiveTab()
    return true
  }
  if (store.copilotOpen) {
    setCopilotOpen(false)
    return true
  }
  return false
}

function handleRealtimeEvent(eventName, data) {
  if (eventName === 'stage_pulse') {
    store.lastPulse = {
      stage: data.stage || 'active',
      label: data.label || store.lastPulse.label,
      intensity: Number(data.intensity || 0.95),
    }
    pulseHomeStage(store.lastPulse)
    return
  }

  if (eventName === 'ai_provider_change' || eventName === 'settings_change') {
    store.aiModelsCatalog = null
    fetchCoreProvidersAndSettings().then(() => {
      if (store.tab === 'settings' && !isUserEditingInput() && !store.providerModalOpen) {
        renderActiveTab()
      } else if (store.tab === 'create' && !isUserEditingInput() && !store.createBusyMessage) {
        renderActiveTab()
      }
    })
    return
  }

  if (eventName === 'job_progress' && data?.domain === 'atelier') {
    handleAtelierSseEvent(data, host, viewContext)
  }

  if (eventName === 'relay_client_change') {
    if ((store.tab === 'publish' || store.tab === 'settings') && !isUserEditingInput()) {
      api.getRelayClients().then((rlRes) => {
        if (!rlRes) return
        store.relayClients = rlRes
        if ((store.tab === 'publish' || store.tab === 'settings') && !isUserEditingInput() && !store.accountModalOpen && !store.providerModalOpen && !store.commentModalOpen) {
          renderActiveTab()
        }
      }).catch(() => {})
    }
  }

  // 防焦点打断铁律：仅在用户未聚焦任何输入控件且处于工作台页时，轻轻节流刷新概览数字
  if (eventName === 'metric_update' || eventName === 'job_progress' || eventName === 'relay_client_change') {
    if (isUserEditingInput()) return
    if (store.tab !== 'home') return
    clearTimeout(sseRefreshTimer)
    sseRefreshTimer = setTimeout(async () => {
      if (isUserEditingInput() || store.tab !== 'home') return
      const res = await api.getOverview().catch(() => null)
      if (!res || isUserEditingInput() || store.tab !== 'home') return
      store.overview = res
      renderHomeView(host, viewContext)
      enhanceViewMotion(host)
    }, 850)
  }
}

async function boot() {
  mountStaticShellIcons()
  applyTheme(store.theme, { silentUrl: true, silentScene: true })
  backdropCarousel.init({ theme: store.theme, enabled: store.bgCarouselEnabled })
  initLightbox()

  initMotionFx({
    navigateTab,
    toggleCopilot: () => setCopilotOpen(!store.copilotOpen),
    closeTopOverlay,
    onMotionChange: () => {
      backdropCarousel.syncMotionLevel()
      syncHomeStageMotion()
    },
  })

  initModelPicker({
    navigateTab,
    closeCopilot: () => setCopilotOpen(false),
    onModelChanged: () => {
      syncHeaderBadges()
      if (store.tab === 'settings' && !store.providerModalOpen) {
        renderActiveTab()
      } else if (store.tab === 'home') {
        renderActiveTab()
      }
    },
  })

  initImageModelPicker({
    navigateTab,
    onImageModelChanged: () => {
      syncHeaderBadges()
      if (store.tab === 'create' && !store.createBusyMessage) {
        renderActiveTab()
      } else if (store.tab === 'settings' && !store.providerModalOpen) {
        renderActiveTab()
      }
    },
  })

  initCopilotDrawer({
    navigateTab,
    triggerPulse: viewContext.triggerPulse,
    dataMutated: async () => {
      if (isUserEditingInput()) return
      await loadDataForTab(store.tab)
      if (!isUserEditingInput()) renderActiveTab()
    },
  })

  // 导航与顶栏交互绑定
  document.getElementById('rail-brand-btn')?.addEventListener('click', () => navigateTab('home'))

  const topModelBtn = document.getElementById('topbar-model-btn')
  topModelBtn?.addEventListener('click', (e) => {
    e.stopPropagation()
    openModelPicker({ anchor: topModelBtn, defaultScope: 'global' })
  })

  document.getElementById('scene-next-btn')?.addEventListener('click', () => {
    const scene = backdropCarousel.nextScene()
    showToast(`已切换氛围场景：${scene.name}`, 'ok', 2200)
  })

  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
    const next = store.theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    showToast(next === 'light' ? '已切至「晨曦棱镜画廊」明境' : '已切至「暗夜纸墨」暗境', 'ok', 2200)
  })

  document.querySelectorAll('.rail-item[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => navigateTab(btn.dataset.tab))
  })

  // 订阅实时事件流
  const liveDot = document.getElementById('rail-live-dot')
  subscribeEvents({
    onStatus: (online) => {
      store.sseConnected = online
      liveDot?.classList.toggle('is-offline', !online)
      if (liveDot) liveDot.title = online ? '实时状态已连接' : '正在重连实时状态…'
    },
    onEvent: handleRealtimeEvent,
  })

  syncHeaderBadges()
  await loadDataForTab(store.tab)
  renderActiveTab()
}

boot()
