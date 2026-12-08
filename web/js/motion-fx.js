/**
 * 禾杨推流工坊 · 物理微交互、弹性滑块、数字滚动与全局快捷键引擎 (V4)
 * - 严格遵守宪法：绝不给满屏静止卡片套扎眼框光；仅在鼠标真正移入单张卡片时产生极克制的局部光学折射高光
 * - 按钮水波纹 Ripple、分段胶囊弹性滑块 Spring Pill、KPI 数字平滑递增
 * - 三档动效强度：vibrant（澎湃默认）/ calm（舒缓）/ still（静谧零动效）
 * - 全局快捷键：Ctrl+K 呼出副驾、非输入态按 1~5 切主舱、Esc 分层关闭所有弹层/弹窗/抽屉
 */

import { isUserEditingInput, store } from './store.js'

const TAB_HOTKEYS = {
  '1': 'home',
  '2': 'douyin',
  '3': 'create',
  '4': 'publish',
  '5': 'settings',
}

let motionHooks = {
  navigateTab: null,
  toggleCopilot: null,
  closeTopOverlay: null,
  onMotionChange: null,
}

let pointerRaf = 0
let pendingCard = null
let pendingX = 0
let pendingY = 0

export function applyMotionLevel(level, { silent = false } = {}) {
  const valid = level === 'calm' || level === 'still' ? level : 'vibrant'
  store.motionLevel = valid
  document.documentElement.setAttribute('data-motion', valid)
  localStorage.setItem('lumina_motion_level', valid)
  if (!silent) {
    motionHooks.onMotionChange?.(valid)
  }
}

function attachCardSheenTracking() {
  const SELECTOR = '.card, .kpi-card, .action-step-card, .provider-card, .poster-tile, .hero-copy-card'

  document.addEventListener(
    'pointermove',
    (e) => {
      if (store.motionLevel === 'still') return
      const card = e.target?.closest?.(SELECTOR)
      if (!card) return
      pendingCard = card
      pendingX = e.clientX
      pendingY = e.clientY
      if (pointerRaf) return
      pointerRaf = requestAnimationFrame(() => {
        pointerRaf = 0
        if (!pendingCard || !pendingCard.isConnected) return
        const rect = pendingCard.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        const x = pendingX - rect.left
        const y = pendingY - rect.top
        pendingCard.style.setProperty('--mx', `${x.toFixed(1)}px`)
        pendingCard.style.setProperty('--my', `${y.toFixed(1)}px`)
      })
    },
    { passive: true },
  )
}

function attachButtonRipple() {
  document.addEventListener('pointerdown', (e) => {
    if (store.motionLevel === 'still') return
    if (e.button !== 0) return
    const target = e.target?.closest?.('.btn:not(:disabled), .platform-pill, .copilot-trigger-btn, .model-capsule')
    if (!target) return
    const rect = target.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const size = Math.max(rect.width, rect.height) * 1.45
    const ripple = document.createElement('span')
    ripple.className = 'press-ripple'
    ripple.style.width = `${size}px`
    ripple.style.height = `${size}px`
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`

    target.appendChild(ripple)
    setTimeout(() => ripple.remove(), 520)
  })
}

function attachGlobalHotkeys() {
  document.addEventListener('keydown', (e) => {
    // Ctrl+K / Cmd+K 随时呼出或关闭 AI 副驾
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      motionHooks.toggleCopilot?.()
      return
    }

    // Esc 按层级优先关闭顶部弹层 / 弹窗 / 灯箱 / 抽屉
    if (e.key === 'Escape') {
      const handled = motionHooks.closeTopOverlay?.()
      if (handled) {
        e.preventDefault()
      }
      return
    }

    // 非输入态按 1~5 秒切 5 主舱（无修饰键且无弹层打开）
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    if (isUserEditingInput()) return
    const tab = TAB_HOTKEYS[e.key]
    if (!tab) return
    const hasOpenModal = document.querySelector('.press-modal-overlay.is-open, .lightbox-overlay.is-open, .model-picker-popover.is-open')
    if (hasOpenModal || store.copilotOpen) return
    e.preventDefault()
    motionHooks.navigateTab?.(tab)
  })
}

/**
 * 为分段胶囊控制器挂载丝滑弹性滑块指示条
 */
export function syncSegmentedIndicators(root = document) {
  const controls = root.querySelectorAll('.seg-control')
  controls.forEach((ctrl) => {
    const activeBtn = ctrl.querySelector('.seg-btn.is-active')
    let indicator = ctrl.querySelector('.seg-indicator')
    if (!activeBtn) {
      if (indicator) indicator.style.opacity = '0'
      return
    }
    if (!indicator) {
      indicator = document.createElement('span')
      indicator.className = 'seg-indicator'
      indicator.setAttribute('aria-hidden', 'true')
      ctrl.prepend(indicator)
    }

    const updatePos = () => {
      if (!activeBtn.isConnected) return
      const w = activeBtn.offsetWidth
      const h = activeBtn.offsetHeight
      const x = activeBtn.offsetLeft
      const y = activeBtn.offsetTop
      if (w <= 0) return
      indicator.style.width = `${w}px`
      indicator.style.height = `${h}px`
      indicator.style.transform = `translate3d(${x}px, ${y}px, 0)`
      indicator.style.opacity = '1'
    }

    requestAnimationFrame(updatePos)
  })
}

/**
 * KPI 数字平滑递增动画（遵循动效档位，静谧档直接展示终值）
 */
export function animateKpiNumbers(root = document) {
  const nodes = root.querySelectorAll('[data-count-to]')
  nodes.forEach((el) => {
    const target = Number(el.dataset.countTo)
    const fmt = el.dataset.countFmt || 'int'
    if (!Number.isFinite(target)) return

    const formatVal = (val) => {
      if (fmt === 'pct') return `${val.toFixed(1)}%`
      if (fmt === 'cny') return `¥${Math.round(val).toLocaleString('zh-CN')}`
      if (fmt === 'count') {
        if (val >= 100000000) return `${(val / 100000000).toFixed(2)} 亿`
        if (val >= 10000) return `${(val / 10000).toFixed(1)} 万`
        return Math.round(val).toLocaleString('zh-CN')
      }
      return Math.round(val).toLocaleString('zh-CN')
    }

    if (store.motionLevel === 'still' || target === 0) {
      el.textContent = formatVal(target)
      return
    }

    const duration = store.motionLevel === 'calm' ? 320 : 520
    const startTs = performance.now()
    const tick = (now) => {
      if (!el.isConnected) return
      const p = Math.min(1, (now - startTs) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      el.textContent = formatVal(target * eased)
      if (p < 1) {
        requestAnimationFrame(tick)
      } else {
        el.textContent = formatVal(target)
      }
    }
    requestAnimationFrame(tick)
  })
}

export function enhanceViewMotion(root = document) {
  syncSegmentedIndicators(root)
  animateKpiNumbers(root)
}

export function initMotionFx(hooks = {}) {
  motionHooks = { ...motionHooks, ...hooks }
  applyMotionLevel(store.motionLevel, { silent: true })
  attachCardSheenTracking()
  attachButtonRipple()
  attachGlobalHotkeys()

  window.addEventListener(
    'resize',
    () => {
      syncSegmentedIndicators(document)
    },
    { passive: true },
  )
}
