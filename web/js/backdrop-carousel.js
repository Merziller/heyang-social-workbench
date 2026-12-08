/**
 * 禾杨推流工坊 · 双境高清艺术底图轮播氛围引擎 (V4)
 * - 明境「晨曦棱镜画廊 · Prism Atelier」3 景轮播
 * - 暗境「暗夜纸墨 · Obsidian Press」2 景轮播
 * - 每 14 秒 1.8s 丝滑 Crossfade 淡入淡出 + 轻缓 Ken Burns 缩放呼吸
 * - 100% 本地离线 WebP（零 CDN）· document.hidden 自动暂停省电
 */

import { store } from './store.js'

export const SCENE_GROUPS = Object.freeze({
  light: [
    { id: 'light-prism', name: '晨曦棱镜', url: '/assets/bg/light-01-prism.webp' },
    { id: 'light-silk', name: '冰川丝带', url: '/assets/bg/light-02-silk.webp' },
    { id: 'light-fluted', name: '长虹晨光', url: '/assets/bg/light-03-fluted.webp' },
  ],
  dark: [
    { id: 'dark-waves', name: '黑曜暗涌', url: '/assets/bg/dark-01-waves.webp' },
    { id: 'dark-beam', name: '暗房光束', url: '/assets/bg/dark-02-beam.webp' },
  ],
})

const INTERVAL_MS = 14000

class BackdropCarousel {
  constructor() {
    this.root = null
    this.layers = []
    this.activeLayerIdx = 0
    this.theme = 'dark'
    this.sceneIdx = { dark: 0, light: 0 }
    this.enabled = true
    this.timer = null
    this.preloaded = new Set()
    this.listeners = new Set()
  }

  init({ theme = 'dark', enabled = true } = {}) {
    this.theme = theme === 'light' ? 'light' : 'dark'
    this.enabled = Boolean(enabled)

    this.root = document.getElementById('press-backdrop-root')
    if (!this.root) {
      this.root = document.createElement('div')
      this.root.id = 'press-backdrop-root'
      this.root.className = 'press-backdrop-root'
      this.root.setAttribute('aria-hidden', 'true')
      this.root.innerHTML = `
        <div class="bg-slide" data-bg-layer="0"></div>
        <div class="bg-slide" data-bg-layer="1"></div>
        <div class="bg-scrim"></div>
      `
      document.body.prepend(this.root)
    }

    this.layers = Array.from(this.root.querySelectorAll('.bg-slide'))

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.stopTimer()
      } else {
        this.startTimer()
      }
    })

    this.applyEnabledClass()
    this.renderCurrentScene({ instant: true })
    this.preloadTheme(this.theme)
    this.startTimer()
  }

  preloadTheme(theme) {
    const list = SCENE_GROUPS[theme] || SCENE_GROUPS.dark
    list.forEach((s) => {
      if (this.preloaded.has(s.url)) return
      this.preloaded.add(s.url)
      const img = new Image()
      img.decoding = 'async'
      img.src = s.url
    })
  }

  getCurrentScene() {
    const list = SCENE_GROUPS[this.theme] || SCENE_GROUPS.dark
    const idx = this.sceneIdx[this.theme] % list.length
    return list[idx]
  }

  applyEnabledClass() {
    if (!this.root) return
    this.root.classList.toggle('is-disabled', !this.enabled)
  }

  renderCurrentScene({ instant = false } = {}) {
    if (!this.layers.length) return
    const scene = this.getCurrentScene()
    store.currentSceneName = scene.name

    const nextIdx = this.activeLayerIdx === 0 ? 1 : 0
    const nextLayer = this.layers[nextIdx]
    const prevLayer = this.layers[this.activeLayerIdx]

    if (instant) {
      prevLayer.classList.remove('is-active', 'is-kb')
      nextLayer.style.backgroundImage = `url("${scene.url}")`
      nextLayer.classList.add('is-active')
      if (store.motionLevel !== 'still') {
        void nextLayer.offsetWidth
        nextLayer.classList.add('is-kb')
      }
      this.activeLayerIdx = nextIdx
      this.notify(scene)
      return
    }

    nextLayer.classList.remove('is-kb')
    nextLayer.style.backgroundImage = `url("${scene.url}")`
    // 强制重排确保 Ken Burns 与 Crossfade 平滑重启
    void nextLayer.offsetWidth
    nextLayer.classList.add('is-active')
    if (store.motionLevel !== 'still') {
      nextLayer.classList.add('is-kb')
    }
    prevLayer.classList.remove('is-active')

    this.activeLayerIdx = nextIdx
    this.notify(scene)
  }

  setTheme(theme) {
    const nextTheme = theme === 'light' ? 'light' : 'dark'
    if (nextTheme === this.theme && this.layers.some((l) => l.classList.contains('is-active'))) {
      return this.getCurrentScene()
    }
    this.theme = nextTheme
    this.preloadTheme(nextTheme)
    // 暗/明主题切换立即切入对应主题清晰首景，避免暗图慢淡出造成明境短暂发灰
    this.renderCurrentScene({ instant: true })
    this.restartTimer()
    return this.getCurrentScene()
  }

  nextScene() {
    const list = SCENE_GROUPS[this.theme] || SCENE_GROUPS.dark
    this.sceneIdx[this.theme] = (this.sceneIdx[this.theme] + 1) % list.length
    if (!this.enabled) {
      this.setEnabled(true)
    } else {
      this.renderCurrentScene({ instant: false })
      this.restartTimer()
    }
    return this.getCurrentScene()
  }

  setEnabled(val) {
    this.enabled = Boolean(val)
    store.bgCarouselEnabled = this.enabled
    localStorage.setItem('lumina_bg_carousel', this.enabled ? 'true' : 'false')
    this.applyEnabledClass()
    if (this.enabled) {
      this.renderCurrentScene({ instant: false })
      this.restartTimer()
    } else {
      this.stopTimer()
    }
    this.notify(this.getCurrentScene())
  }

  syncMotionLevel() {
    const activeLayer = this.layers[this.activeLayerIdx]
    if (!activeLayer) return
    if (store.motionLevel === 'still') {
      activeLayer.classList.remove('is-kb')
      this.stopTimer()
    } else {
      activeLayer.classList.add('is-kb')
      this.restartTimer()
    }
  }

  startTimer() {
    this.stopTimer()
    if (!this.enabled || document.hidden || store.motionLevel === 'still') return
    this.timer = setInterval(() => {
      if (document.hidden || !this.enabled) return
      const list = SCENE_GROUPS[this.theme] || SCENE_GROUPS.dark
      this.sceneIdx[this.theme] = (this.sceneIdx[this.theme] + 1) % list.length
      this.renderCurrentScene({ instant: false })
    }, INTERVAL_MS)
  }

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  restartTimer() {
    this.stopTimer()
    this.startTimer()
  }

  onChange(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  notify(scene) {
    for (const fn of this.listeners) {
      try {
        fn(scene, this.enabled)
      } catch {
        // 忽略监听器异常
      }
    }
  }
}

export const backdropCarousel = new BackdropCarousel()
