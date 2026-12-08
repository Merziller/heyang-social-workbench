/**
 * 禾杨推流工坊 · 100% 原创 60fps Canvas 2D 高燃动态主视觉舞台 (V4)
 * 「声画光波场 · Lumina Wavefield V4」
 *
 * 5 重高燃动效层：
 *  1. 36 根底层全景响应频率光柱（随主波与脉冲呼吸律动 + 顶点辉光珠）
 *  2. 双层错位 3D 等距光浪丝带 + 透视曲面微渐变填充 + 前景发光波脊线
 *  3. 周期性光学扫频棱镜光束（Optical Prism Sweep）斜向横扫激发折射高亮
 *  4. 强物理交互：鼠标滑过激起三维波纹与发光拖拽微粒拖尾；点击瞬间释放扩散冲击波光环 + 粒子迸发
 *  5. AI 高能态：收到实时脉冲或副驾思考/制片/诊断时，振幅×2、光束提速、微粒加速上涌
 *
 * 双境高定配色：
 *  - 暗境「暗夜纸墨」：熔融灼铜金 + 琥珀流光 + 微靛棱镜副光
 *  - 明境「晨曦棱镜」：晶莹光学钴蓝 + 冰川青折射 + 晨曦灼金高光
 *
 * 性能铁律：严格响应三档动效（vibrant/calm/still）与 document.hidden 离屏 0 耗电休眠。
 */

import { store } from './store.js'

export class LuminaWavefieldStage {
  constructor(canvas, { statusTextEl = null, metricEl = null } = {}) {
    this.canvas = canvas
    this.ctx = canvas ? canvas.getContext('2d') : null
    this.statusTextEl = statusTextEl
    this.metricEl = metricEl

    this.width = 640
    this.height = 266
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)

    this.rafId = 0
    this.running = false
    this.time = 1.4
    this.lastTs = 0

    // 鼠标 3D 物理波纹 & 拖拽尾迹
    this.pointer = { x: 0.52, y: 0.48, active: false, energy: 0 }
    this.trail = []

    // 点击冲击波光环 + 粒子迸发
    this.shockwaves = []
    this.bursts = []

    // AI 高能脉冲
    this.pulseEnergy = 0
    this.targetPulseEnergy = 0

    // 36 根频率光柱平滑缓冲
    this.barCount = 36
    this.barHeights = new Float32Array(this.barCount)

    // 漂浮光学微粒
    this.motes = Array.from({ length: 34 }, (_, idx) => ({
      x: ((idx * 41 + 7) % 100) / 100,
      y: ((idx * 29 + 11) % 100) / 100,
      r: 0.9 + (idx % 4) * 0.55,
      vy: 0.012 + (idx % 5) * 0.005,
      phase: idx * 0.78,
      hueSlot: idx % 3,
    }))

    this._onVisibility = () => {
      if (document.hidden) {
        this.pause()
      } else {
        this.resume()
      }
    }

    this._onPointerMove = (e) => {
      if (!this.canvas || store.motionLevel === 'still') return
      const rect = this.canvas.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
      this.pointer.x = nx
      this.pointer.y = ny
      this.pointer.active = true
      this.pointer.energy = Math.min(1.25, this.pointer.energy + 0.24)

      if (this.trail.length < 28) {
        this.trail.push({
          x: nx * this.width,
          y: ny * this.height,
          vx: (Math.random() - 0.5) * 24,
          vy: -12 - Math.random() * 22,
          life: 1,
          r: 1.6 + Math.random() * 1.9,
        })
      }
    }

    this._onPointerLeave = () => {
      this.pointer.active = false
    }

    this._onPointerDown = (e) => {
      if (!this.canvas) return
      const rect = this.canvas.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const cx = e.clientX - rect.left
      const cy = e.clientY - rect.top
      this.spawnShockwave(cx, cy)
      this.targetPulseEnergy = Math.max(this.targetPulseEnergy, 0.95)
      if (!this.running && store.motionLevel !== 'still') {
        this.start()
      } else if (store.motionLevel === 'still') {
        this.renderFrame()
      }
    }

    if (this.canvas) {
      this.canvas.addEventListener('pointermove', this._onPointerMove)
      this.canvas.addEventListener('pointerleave', this._onPointerLeave)
      this.canvas.addEventListener('pointerdown', this._onPointerDown)
      this.resizeObserver = new ResizeObserver(() => this.resize())
      this.resizeObserver.observe(this.canvas.parentElement || this.canvas)
    }

    document.addEventListener('visibilitychange', this._onVisibility)
    this.resize()
    if (store.motionLevel === 'still') {
      this.renderFrame()
    } else {
      this.start()
    }
  }

  isLightTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light'
  }

  getMotionScale() {
    if (store.motionLevel === 'still') return 0
    if (store.motionLevel === 'calm') return 0.56
    return 1
  }

  spawnShockwave(cx, cy) {
    if (this.shockwaves.length >= 4) this.shockwaves.shift()
    this.shockwaves.push({
      x: cx,
      y: cy,
      nx: cx / Math.max(1, this.width),
      ny: cy / Math.max(1, this.height),
      radius: 8,
      maxRadius: Math.max(this.width, this.height) * 0.58,
      alpha: 1,
    })

    // 迸发 18 颗高光粒子
    for (let i = 0; i < 18; i += 1) {
      const ang = (Math.PI * 2 * i) / 18 + (Math.random() - 0.5) * 0.25
      const spd = 55 + Math.random() * 135
      this.bursts.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 16,
        life: 1,
        r: 1.5 + Math.random() * 2.2,
        accent: i % 3 === 0,
      })
    }
  }

  syncMotionMode() {
    if (store.motionLevel === 'still') {
      this.pause()
      this.renderFrame()
    } else if (!this.running && !document.hidden && this.canvas?.isConnected) {
      this.start()
    }
  }

  resize() {
    if (!this.canvas || !this.ctx) return
    const host = this.canvas.parentElement || this.canvas
    const rect = host.getBoundingClientRect()
    this.width = Math.max(280, Math.round(rect.width || 600))
    this.height = Math.max(210, Math.round(rect.height || 266))
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.renderFrame()
  }

  triggerPulse({ label = '', intensity = 1.0, stage = 'active' } = {}) {
    this.targetPulseEnergy = Math.max(0.45, Math.min(1.45, Number(intensity || 1.0)))
    if (label && this.statusTextEl) {
      this.statusTextEl.textContent = label
    }
    if (this.metricEl) {
      const stageMap = {
        diagnosing: '诊室高能',
        creating: '制片塑形',
        dispatching: '草稿投递',
        synergy: '合集连线',
        done: '声浪已就绪',
        idle: '待命巡航',
      }
      this.metricEl.textContent = stageMap[stage] || 'AI 高能涌动'
    }
    if (stage !== 'idle' && store.motionLevel !== 'still') {
      this.spawnShockwave(this.width * 0.56, this.height * 0.5)
    }
  }

  start() {
    if (this.running || document.hidden || !this.ctx || store.motionLevel === 'still') return
    this.running = true
    this.lastTs = performance.now()
    const loop = (now) => {
      if (!this.running) return
      const dt = Math.min(0.05, Math.max(0.008, (now - this.lastTs) / 1000))
      this.lastTs = now
      this.step(dt)
      this.renderFrame()
      this.rafId = requestAnimationFrame(loop)
    }
    this.rafId = requestAnimationFrame(loop)
  }

  pause() {
    if (!this.running) return
    this.running = false
    if (this.rafId) {
      cancelAnimationFrame(this.rafId)
      this.rafId = 0
    }
  }

  resume() {
    if (!document.hidden && this.canvas?.isConnected && store.motionLevel !== 'still') {
      this.start()
    }
  }

  destroy() {
    this.pause()
    document.removeEventListener('visibilitychange', this._onVisibility)
    if (this.canvas) {
      this.canvas.removeEventListener('pointermove', this._onPointerMove)
      this.canvas.removeEventListener('pointerleave', this._onPointerLeave)
      this.canvas.removeEventListener('pointerdown', this._onPointerDown)
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
      this.resizeObserver = null
    }
  }

  step(dt) {
    const scale = this.getMotionScale()
    const speed = (0.86 + this.pulseEnergy * 1.45) * scale
    this.time += dt * speed

    // 平滑阻尼追踪 AI 脉冲
    this.pulseEnergy += (this.targetPulseEnergy - this.pulseEnergy) * Math.min(1, dt * 4.5)
    this.targetPulseEnergy = Math.max(0, this.targetPulseEnergy - dt * 0.25)

    if (!this.pointer.active) {
      this.pointer.energy = Math.max(0, this.pointer.energy - dt * 1.15)
    } else {
      this.pointer.energy = Math.max(0.35, this.pointer.energy - dt * 0.35)
    }

    // 更新 36 根频率柱目标
    const ampBoost = 1 + this.pulseEnergy * 0.95
    for (let i = 0; i < this.barCount; i += 1) {
      const u = i / (this.barCount - 1)
      const env = Math.sin(u * Math.PI)
      const hRaw =
        (0.24 +
          0.36 * Math.abs(Math.sin(this.time * 2.2 + i * 0.44)) +
          0.24 * Math.abs(Math.cos(this.time * 1.5 - i * 0.72))) *
        (0.35 + env * 0.65) *
        ampBoost
      this.barHeights[i] += (hRaw - this.barHeights[i]) * Math.min(1, dt * 10)
    }

    // 漂浮微粒
    for (const m of this.motes) {
      m.y -= m.vy * dt * (1 + this.pulseEnergy * 2.1) * scale
      if (m.y < -0.05) {
        m.y = 1.06
        m.x = (m.x + 0.37) % 1
      }
    }

    // 拖拽拖尾微粒
    for (let i = this.trail.length - 1; i >= 0; i -= 1) {
      const p = this.trail[i]
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.life -= dt * 1.65
      if (p.life <= 0) this.trail.splice(i, 1)
    }

    // 冲击波光环
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const sw = this.shockwaves[i]
      sw.radius += (280 + this.pulseEnergy * 120) * dt
      sw.alpha = Math.max(0, 1 - sw.radius / sw.maxRadius)
      if (sw.alpha <= 0.01) this.shockwaves.splice(i, 1)
    }

    // 粒子迸发
    for (let i = this.bursts.length - 1; i >= 0; i -= 1) {
      const b = this.bursts[i]
      b.x += b.vx * dt
      b.y += b.vy * dt
      b.vx *= 0.96
      b.vy *= 0.96
      b.life -= dt * 1.35
      if (b.life <= 0) this.bursts.splice(i, 1)
    }
  }

  renderFrame() {
    const ctx = this.ctx
    if (!ctx) return
    const w = this.width
    const h = this.height
    const light = this.isLightTheme()
    const t = this.time
    const pulse = this.pulseEnergy
    const ampBoost = 1 + pulse * 0.95

    ctx.clearRect(0, 0, w, h)

    // ---------- 0. 幕布基底与多点光学氛围晕染 ----------
    if (light) {
      const bg = ctx.createLinearGradient(0, 0, w, h)
      bg.addColorStop(0, 'rgba(244, 249, 255, 0.92)')
      bg.addColorStop(0.55, 'rgba(235, 244, 254, 0.88)')
      bg.addColorStop(1, 'rgba(227, 239, 253, 0.92)')
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, w, h)

      const g1 = ctx.createRadialGradient(w * 0.64, h * 0.34, 14, w * 0.64, h * 0.34, w * 0.56)
      g1.addColorStop(0, `rgba(29, 78, 216, ${0.15 + pulse * 0.14})`)
      g1.addColorStop(0.48, `rgba(14, 165, 233, ${0.09 + pulse * 0.08})`)
      g1.addColorStop(1, 'rgba(244, 249, 255, 0)')
      ctx.fillStyle = g1
      ctx.fillRect(0, 0, w, h)

      const g2 = ctx.createRadialGradient(w * 0.24, h * 0.72, 10, w * 0.24, h * 0.72, w * 0.42)
      g2.addColorStop(0, `rgba(194, 107, 39, ${0.08 + pulse * 0.08})`)
      g2.addColorStop(1, 'rgba(244, 249, 255, 0)')
      ctx.fillStyle = g2
      ctx.fillRect(0, 0, w, h)
    } else {
      const bg = ctx.createLinearGradient(0, 0, w, h)
      bg.addColorStop(0, '#10131C')
      bg.addColorStop(0.55, '#0D0F16')
      bg.addColorStop(1, '#090B10')
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, w, h)

      const g1 = ctx.createRadialGradient(w * 0.6, h * 0.36, 10, w * 0.6, h * 0.36, w * 0.56)
      g1.addColorStop(0, `rgba(232, 135, 74, ${0.22 + pulse * 0.18})`)
      g1.addColorStop(0.45, `rgba(201, 164, 108, ${0.09 + pulse * 0.07})`)
      g1.addColorStop(1, 'rgba(9, 11, 16, 0)')
      ctx.fillStyle = g1
      ctx.fillRect(0, 0, w, h)

      // 微靛棱镜副光
      const g2 = ctx.createRadialGradient(w * 0.22, h * 0.28, 10, w * 0.22, h * 0.28, w * 0.44)
      g2.addColorStop(0, `rgba(104, 132, 235, ${0.11 + pulse * 0.08})`)
      g2.addColorStop(1, 'rgba(9, 11, 16, 0)')
      ctx.fillStyle = g2
      ctx.fillRect(0, 0, w, h)
    }

    // 刊印极细对位标线
    ctx.save()
    ctx.strokeStyle = light ? 'rgba(15, 23, 42, 0.07)' : 'rgba(255, 248, 236, 0.06)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(20, 46)
    ctx.lineTo(w - 20, 46)
    ctx.moveTo(20, h - 46)
    ctx.lineTo(w - 20, h - 46)
    ctx.stroke()

    const marks = [[20, 46], [w - 20, 46], [20, h - 46], [w - 20, h - 46]]
    ctx.strokeStyle = light ? 'rgba(29, 78, 216, 0.34)' : 'rgba(232, 135, 74, 0.38)'
    for (const [mx, my] of marks) {
      ctx.beginPath()
      ctx.moveTo(mx - 4, my)
      ctx.lineTo(mx + 4, my)
      ctx.moveTo(mx, my - 4)
      ctx.lineTo(mx, my + 4)
      ctx.stroke()
    }
    ctx.restore()

    // ---------- 1. 36 根底层全景响应频率光柱 ----------
    const barLeft = w * 0.06
    const barSpan = w * 0.88
    const barBaseY = h * 0.84
    const maxBarH = h * 0.42
    for (let i = 0; i < this.barCount; i += 1) {
      const u = i / (this.barCount - 1)
      const bx = barLeft + u * barSpan
      const bh = Math.max(8, (this.barHeights[i] || 0.25) * maxBarH)
      const grad = ctx.createLinearGradient(bx, barBaseY - bh, bx, barBaseY)
      if (light) {
        grad.addColorStop(0, `rgba(14, 165, 233, ${0.42 + pulse * 0.2})`)
        grad.addColorStop(0.55, `rgba(29, 78, 216, ${0.18 + pulse * 0.1})`)
        grad.addColorStop(1, 'rgba(29, 78, 216, 0.01)')
      } else {
        grad.addColorStop(0, `rgba(242, 164, 102, ${0.48 + pulse * 0.22})`)
        grad.addColorStop(0.55, `rgba(201, 164, 108, ${0.16 + pulse * 0.08})`)
        grad.addColorStop(1, 'rgba(232, 135, 74, 0.01)')
      }
      ctx.fillStyle = grad
      ctx.fillRect(bx - 1.4, barBaseY - bh, 2.8, bh)

      // 顶点高光微珠
      ctx.beginPath()
      ctx.arc(bx, barBaseY - bh, 1.5, 0, Math.PI * 2)
      ctx.fillStyle = light
        ? (i % 6 === 0 ? 'rgba(194, 107, 39, 0.85)' : 'rgba(29, 78, 216, 0.65)')
        : (i % 6 === 0 ? 'rgba(146, 174, 255, 0.82)' : 'rgba(255, 232, 205, 0.8)')
      ctx.fill()
    }

    // 周期性光学扫频光束位置（每 5.5 秒斜向扫过，AI 高能时提速）
    const sweepSpeed = 0.22 + pulse * 0.34
    const sweepPos = ((t * sweepSpeed) % 1.65) - 0.32 // -0.32 .. 1.33

    // ---------- 2A. 副层错位光学棱镜丝带（增加空间纵深感） ----------
    const subRows = 6
    const cols = 44
    for (let r = 0; r < subRows; r += 1) {
      const depth = r / (subRows - 1)
      const baseY = h * (0.31 + depth * 0.44)
      ctx.beginPath()
      for (let c = 0; c <= cols; c += 1) {
        const u = c / cols
        const sx = w * (0.04 + u * 0.92)
        const env = Math.sin(u * Math.PI)
        const elev =
          (Math.cos(u * Math.PI * 2.6 - t * 0.9 + depth * 2.2) * 14 +
            Math.sin(u * Math.PI * 4.8 + t * 1.35 + depth * 3.1) * 6.5) *
          env *
          ampBoost
        const sy = baseY - elev
        if (c === 0) ctx.moveTo(sx, sy)
        else ctx.lineTo(sx, sy)
      }
      ctx.strokeStyle = light
        ? `rgba(14, 165, 233, ${0.12 + depth * 0.22})`
        : `rgba(116, 146, 255, ${0.10 + depth * 0.20})`
      ctx.lineWidth = 0.85 + depth * 0.45
      ctx.stroke()
    }

    // ---------- 2B. 主层 16 线 3D 等距光浪丝带 + 曲面微渐变透视填充 + 前景发光波脊 ----------
    const rows = 16
    const px = this.pointer.x
    const py = this.pointer.y
    const pEnergy = this.pointer.energy

    for (let r = 0; r < rows; r += 1) {
      const depth = r / (rows - 1) // 0=远 1=近
      const perspScale = 0.74 + depth * 0.38
      const baseY = h * (0.26 + depth * 0.54)
      const tiltShift = (depth - 0.5) * 38

      const pts = []
      for (let c = 0; c <= cols; c += 1) {
        const u = c / cols
        const worldX = (u - 0.5) * w * 1.05 * perspScale + w * 0.5 + tiltShift
        const wave1 = Math.sin(u * Math.PI * 3.1 + t * 1.25 + depth * 2.6) * 18
        const wave2 = Math.cos(u * Math.PI * 5.8 - t * 0.92 + depth * 4.2) * 8.5
        const envelope = Math.sin(u * Math.PI)

        // 指针阻尼波纹
        const dx = u - px
        const dy = depth - py
        const dist = Math.sqrt(dx * dx + dy * dy)
        const ripple = pEnergy > 0.01
          ? Math.sin(dist * 24 - t * 5.2) * Math.exp(-dist * 3.6) * 28 * pEnergy
          : 0

        // 点击冲击波扰动
        let shockElev = 0
        for (const sw of this.shockwaves) {
          const sdx = u - sw.nx
          const sdy = depth - sw.ny
          const sdist = Math.sqrt(sdx * sdx + sdy * sdy) * Math.max(w, h)
          const ringDiff = Math.abs(sdist - sw.radius)
          if (ringDiff < 48) {
            shockElev += Math.cos((ringDiff / 48) * Math.PI * 0.5) * 26 * sw.alpha
          }
        }

        // 扫频光束局部微抬升
        const sweepDist = Math.abs(u - sweepPos)
        const sweepLift = sweepDist < 0.14 ? Math.cos((sweepDist / 0.14) * Math.PI * 0.5) * 8 : 0

        const elev = (wave1 + wave2) * envelope * ampBoost * (0.55 + depth * 0.68) + ripple + shockElev + sweepLift
        pts.push({ x: worldX, y: baseY - elev, u })
      }

      // 曲面透视微渐变填充（中前景丝带形成立体雕塑层次）
      if (r >= 4) {
        ctx.beginPath()
        ctx.moveTo(pts[0].x, pts[0].y)
        for (let i = 1; i < pts.length; i += 1) {
          ctx.lineTo(pts[i].x, pts[i].y)
        }
        ctx.lineTo(pts[pts.length - 1].x, baseY + 26)
        ctx.lineTo(pts[0].x, baseY + 26)
        ctx.closePath()
        const surfGrad = ctx.createLinearGradient(0, baseY - 26, 0, baseY + 26)
        if (light) {
          surfGrad.addColorStop(0, `rgba(29, 78, 216, ${0.04 + depth * 0.06})`)
          surfGrad.addColorStop(1, `rgba(238, 245, 255, ${0.14 + depth * 0.28})`)
        } else {
          surfGrad.addColorStop(0, `rgba(232, 135, 74, ${0.05 + depth * 0.07})`)
          surfGrad.addColorStop(1, `rgba(10, 12, 18, ${0.28 + depth * 0.42})`)
        }
        ctx.fillStyle = surfGrad
        ctx.fill()
      }

      // 主丝带发光描边
      const isHeroRidge = r >= rows - 3
      const grad = ctx.createLinearGradient(w * 0.06, 0, w * 0.94, 0)
      const alpha = Math.min(0.98, 0.16 + depth * 0.66 + pulse * 0.16)
      const sweepStop = Math.max(0.05, Math.min(0.95, sweepPos))

      if (light) {
        grad.addColorStop(0, `rgba(14, 165, 233, ${alpha * 0.3})`)
        grad.addColorStop(Math.max(0.02, sweepStop - 0.16), `rgba(29, 78, 216, ${alpha * 0.85})`)
        grad.addColorStop(sweepStop, `rgba(194, 107, 39, ${Math.min(1, alpha + 0.15)})`)
        grad.addColorStop(Math.min(0.98, sweepStop + 0.16), `rgba(14, 165, 233, ${alpha * 0.82})`)
        grad.addColorStop(1, `rgba(29, 78, 216, ${alpha * 0.22})`)
      } else {
        grad.addColorStop(0, `rgba(201, 164, 108, ${alpha * 0.24})`)
        grad.addColorStop(Math.max(0.02, sweepStop - 0.16), `rgba(232, 135, 74, ${alpha * 0.92})`)
        grad.addColorStop(sweepStop, `rgba(255, 224, 182, ${Math.min(1, alpha + 0.14)})`)
        grad.addColorStop(Math.min(0.98, sweepStop + 0.16), `rgba(201, 164, 108, ${alpha * 0.82})`)
        grad.addColorStop(1, `rgba(116, 146, 255, ${alpha * 0.26})`)
      }

      ctx.save()
      if (isHeroRidge) {
        ctx.shadowColor = light ? 'rgba(29, 78, 216, 0.42)' : 'rgba(242, 154, 97, 0.56)'
        ctx.shadowBlur = 9 + pulse * 7
      }
      ctx.beginPath()
      ctx.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i < pts.length - 1; i += 1) {
        const xc = (pts[i].x + pts[i + 1].x) * 0.5
        const yc = (pts[i].y + pts[i + 1].y) * 0.5
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc)
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y)
      ctx.strokeStyle = grad
      ctx.lineWidth = isHeroRidge ? (1.65 + (r - (rows - 3)) * 0.35) : (0.8 + depth * 0.95)
      ctx.stroke()
      ctx.restore()
    }

    // ---------- 3. 周期性光学扫频棱镜光束 (Optical Prism Sweep) ----------
    if (sweepPos > -0.25 && sweepPos < 1.25) {
      const sx = sweepPos * w
      ctx.save()
      ctx.translate(sx, h * 0.5)
      ctx.rotate(-0.28)
      const beamW = 74
      const beamGrad = ctx.createLinearGradient(-beamW, 0, beamW, 0)
      if (light) {
        beamGrad.addColorStop(0, 'rgba(255, 255, 255, 0)')
        beamGrad.addColorStop(0.45, `rgba(14, 165, 233, ${0.10 + pulse * 0.08})`)
        beamGrad.addColorStop(0.54, `rgba(255, 255, 255, ${0.28 + pulse * 0.12})`)
        beamGrad.addColorStop(0.62, `rgba(194, 107, 39, ${0.09 + pulse * 0.06})`)
        beamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      } else {
        beamGrad.addColorStop(0, 'rgba(232, 135, 74, 0)')
        beamGrad.addColorStop(0.44, `rgba(232, 135, 74, ${0.08 + pulse * 0.09})`)
        beamGrad.addColorStop(0.52, `rgba(255, 232, 198, ${0.18 + pulse * 0.12})`)
        beamGrad.addColorStop(0.62, `rgba(116, 146, 255, ${0.08 + pulse * 0.06})`)
        beamGrad.addColorStop(1, 'rgba(116, 146, 255, 0)')
      }
      ctx.fillStyle = beamGrad
      ctx.fillRect(-beamW, -h, beamW * 2, h * 2)
      ctx.restore()
    }

    // ---------- 4. 冲击波光环 & 拖拽/迸发粒子 ----------
    for (const sw of this.shockwaves) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2)
      ctx.strokeStyle = light
        ? `rgba(29, 78, 216, ${sw.alpha * 0.58})`
        : `rgba(242, 164, 102, ${sw.alpha * 0.68})`
      ctx.lineWidth = 1.8 * sw.alpha + 0.5
      ctx.shadowColor = light ? 'rgba(14, 165, 233, 0.45)' : 'rgba(232, 135, 74, 0.6)'
      ctx.shadowBlur = 10
      ctx.stroke()

      if (sw.radius > 20) {
        ctx.beginPath()
        ctx.arc(sw.x, sw.y, sw.radius * 0.72, 0, Math.PI * 2)
        ctx.strokeStyle = light
          ? `rgba(194, 107, 39, ${sw.alpha * 0.34})`
          : `rgba(130, 158, 255, ${sw.alpha * 0.34})`
        ctx.lineWidth = 1
        ctx.stroke()
      }
      ctx.restore()
    }

    for (const p of this.trail) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.r * p.life, 0, Math.PI * 2)
      ctx.fillStyle = light
        ? `rgba(14, 165, 233, ${p.life * 0.65})`
        : `rgba(255, 212, 166, ${p.life * 0.75})`
      ctx.fill()
    }

    for (const b of this.bursts) {
      ctx.beginPath()
      ctx.arc(b.x, b.y, b.r * b.life, 0, Math.PI * 2)
      ctx.fillStyle = light
        ? (b.accent ? `rgba(194, 107, 39, ${b.life * 0.9})` : `rgba(29, 78, 216, ${b.life * 0.85})`)
        : (b.accent ? `rgba(146, 174, 255, ${b.life * 0.9})` : `rgba(255, 224, 182, ${b.life * 0.92})`)
      ctx.fill()
    }

    // ---------- 5. 柔焦漂浮光学微粒 ----------
    for (const m of this.motes) {
      const mx = m.x * w + Math.sin(t * 0.95 + m.phase) * 12
      const my = m.y * h
      const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.45 + m.phase))
      ctx.beginPath()
      ctx.arc(mx, my, m.r * (1 + pulse * 0.3), 0, Math.PI * 2)
      if (light) {
        ctx.fillStyle = m.hueSlot === 0
          ? `rgba(194, 107, 39, ${0.18 + twinkle * 0.32})`
          : `rgba(29, 78, 216, ${0.16 + twinkle * 0.30})`
      } else {
        ctx.fillStyle = m.hueSlot === 0
          ? `rgba(130, 158, 255, ${0.18 + twinkle * 0.34})`
          : `rgba(242, 164, 102, ${0.20 + twinkle * 0.42})`
      }
      ctx.fill()
    }
  }
}
