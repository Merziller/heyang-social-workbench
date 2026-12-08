/**
 * 禾杨推流工坊 · 前端原生 Canvas 高清 PNG 合成与导出引擎 (V4.5)
 * 零外部依赖：
 * 1. ai_magazine（AI 配图杂志卡）：同源真实 AI 配图居中 cover 铺满 + 电影感上下渐变暗幕 + 清晰中文大字/磨砂要点条/收藏引导合成导出高清 PNG；
 * 2. ai_pure（纯 AI 原图直出）：无遮挡按比例（3:4 900×1200 / 1:1 1080×1080 / 16:9 1440×810）导出高清原生 PNG；
 * 3. template_card（纯文字快卡）：原生矢量 SVG 渲染至离屏 900×1200 Canvas 导出合法 PNG；
 * 4. downloadRawAiImage(card)：一键下载无字纯 AI 底图 PNG；
 * 全链路校验 89 50 4E 47 PNG 魔数，支持下载及 Base64 随草稿推给星桥浏览器助手。
 */

import { store } from './store.js'

const pngCache = new Map()
const FONT_STACK = '"PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif'

export function getExportDimensions(card, override = {}) {
  if (override.width && override.height) {
    return { width: Number(override.width), height: Number(override.height) }
  }
  const ratio = String(card?.aspect_ratio || '3:4').trim()
  if (ratio === '1:1') return { width: 1080, height: 1080 }
  if (ratio === '16:9') return { width: 1440, height: 810 }
  return { width: 900, height: 1200 }
}

function ensureStandaloneSvg(svgMarkup) {
  let raw = String(svgMarkup || '').trim()
  if (!raw.startsWith('<svg')) return ''
  if (!/\bxmlns=/.test(raw)) {
    raw = raw.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
  }
  if (!/\bwidth=/.test(raw)) {
    raw = raw.replace('<svg', '<svg width="900" height="1200"')
  }
  return raw
}

export function hasValidPngMagic(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return false
  try {
    const b64 = dataUrl.slice('data:image/png;base64,'.length, 'data:image/png;base64,'.length + 16)
    const bin = atob(b64)
    return (
      bin.length >= 4 &&
      bin.charCodeAt(0) === 0x89 &&
      bin.charCodeAt(1) === 0x50 &&
      bin.charCodeAt(2) === 0x4e &&
      bin.charCodeAt(3) === 0x47
    )
  } catch {
    return false
  }
}

function loadImageElement(src, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    const timer = setTimeout(() => {
      reject(new Error('图片加载超时'))
    }, timeoutMs)
    img.onload = () => {
      clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      clearTimeout(timer)
      reject(new Error('图片解码或加载失败'))
    }
    img.src = src
  })
}

function drawCoverImage(ctx, img, targetW, targetH) {
  const sw = img.naturalWidth || img.width || targetW
  const sh = img.naturalHeight || img.height || targetH
  const targetRatio = targetW / targetH
  const srcRatio = sw / sh

  let sx = 0
  let sy = 0
  let cw = sw
  let ch = sh

  if (srcRatio > targetRatio) {
    cw = sh * targetRatio
    sx = (sw - cw) / 2
  } else {
    ch = sw / targetRatio
    sy = (sh - ch) / 2
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, cw, ch, 0, 0, targetW, targetH)
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function wrapTextLines(ctx, text, maxWidth, maxLines = 2) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return []
  if (ctx.measureText(clean).width <= maxWidth) return [clean]

  const noStartRe = /^[，。！？、：；）》】」』”’,.!?;:)\]—…·]+$/
  const chars = Array.from(clean)
  const lines = []
  let current = ''
  let truncated = false

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    const test = current + ch
    if (ctx.measureText(test).width > maxWidth && current) {
      if (noStartRe.test(ch) && ctx.measureText(test).width <= maxWidth * 1.04) {
        current = test
        continue
      }
      lines.push(current.trim())
      current = ch === ' ' ? '' : ch
      if (lines.length >= maxLines) {
        truncated = true
        let last = lines[maxLines - 1]
        while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1)
        }
        lines[maxLines - 1] = `${last.replace(/[，、：；\s]+$/, '')}…`
        return lines
      }
    } else {
      current = test
    }
  }
  if (current) lines.push(current.trim())

  // 2 行防孤字平衡：避免最后一行落单 1~2 字
  if (!truncated && lines.length === 2) {
    const c1 = Array.from(lines[0])
    const c2 = Array.from(lines[1])
    const c2Core = lines[1].replace(/[，。！？、：；）》】」』”’,.!?;:)\]]/g, '')
    if (c2Core.length > 0 && c2Core.length <= 2 && c1.length > 4) {
      let moved = 0
      while (c1.length > 4 && moved < 2) {
        const tail = c1[c1.length - 1]
        if (noStartRe.test(tail)) break
        const next2 = `${tail}${c2.join('')}`
        if (ctx.measureText(next2).width <= maxWidth) {
          c1.pop()
          c2.unshift(tail)
          moved += 1
        } else {
          break
        }
      }
      lines[0] = c1.join('').trim()
      lines[1] = c2.join('').trim()
    }
  }

  return lines.slice(0, maxLines)
}

function shortModelLabel(model) {
  const raw = String(model || '').trim()
  if (!raw) return 'AI 实绘'
  const parts = raw.split('/')
  const tail = parts[parts.length - 1] || raw
  return tail.length > 26 ? `${tail.slice(0, 25)}…` : tail
}

function drawAiPureCanvas(img, width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0B0C11'
  ctx.fillRect(0, 0, width, height)
  drawCoverImage(ctx, img, width, height)
  return canvas.toDataURL('image/png')
}

function drawAiMagazineCanvas(card, img, width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  const isWide = width > height
  const isSquare = Math.abs(width - height) < 40
  const padX = Math.round(width * (isWide ? 0.05 : 0.062))
  const contentW = width - padX * 2

  // 1. 真实 AI 高清配图居中 cover 铺满全画布
  ctx.fillStyle = '#0B0C11'
  ctx.fillRect(0, 0, width, height)
  drawCoverImage(ctx, img, width, height)

  // 2. 顶部与底部电影感通透暗色渐变幕（中间大片留白展示 AI 美图主体）
  const topScrim = ctx.createLinearGradient(0, 0, 0, height * (isWide ? 0.48 : 0.44))
  topScrim.addColorStop(0, 'rgba(7, 9, 15, 0.88)')
  topScrim.addColorStop(0.54, 'rgba(7, 9, 15, 0.56)')
  topScrim.addColorStop(0.84, 'rgba(7, 9, 15, 0.16)')
  topScrim.addColorStop(1, 'rgba(7, 9, 15, 0)')
  ctx.fillStyle = topScrim
  ctx.fillRect(0, 0, width, height * 0.5)

  const botStart = height * (isWide ? 0.44 : 0.48)
  const botScrim = ctx.createLinearGradient(0, botStart, 0, height)
  botScrim.addColorStop(0, 'rgba(7, 9, 15, 0)')
  botScrim.addColorStop(0.28, 'rgba(7, 9, 15, 0.46)')
  botScrim.addColorStop(0.68, 'rgba(7, 9, 15, 0.86)')
  botScrim.addColorStop(1, 'rgba(7, 9, 15, 0.95)')
  ctx.fillStyle = botScrim
  ctx.fillRect(0, botStart, width, height - botStart)

  // 3. 精致极细编辑画报内框
  const inset = Math.round(Math.min(width, height) * 0.026)
  roundRectPath(ctx, inset, inset, width - inset * 2, height - inset * 2, 22)
  ctx.strokeStyle = 'rgba(255, 248, 236, 0.18)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  // 4. 顶部角标胶囊 + 右上页码
  const topY = Math.round(height * (isWide ? 0.062 : 0.052))
  const tagText = String(card.tag || `0${card.seq_index || 1} · 光影画报`).trim()
  const tagFontSize = isWide ? 20 : 22
  ctx.font = `700 ${tagFontSize}px ${FONT_STACK}`
  const tagW = Math.min(contentW * 0.65, ctx.measureText(tagText).width + 44)
  const tagH = isWide ? 40 : 44

  roundRectPath(ctx, padX, topY, tagW, tagH, tagH / 2)
  ctx.fillStyle = 'rgba(13, 16, 24, 0.68)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(232, 135, 74, 0.62)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(padX + 18, topY + tagH / 2, 4.5, 0, Math.PI * 2)
  ctx.fillStyle = '#F0985C'
  ctx.fill()

  ctx.fillStyle = '#F7EFE2'
  ctx.textBaseline = 'middle'
  ctx.fillText(tagText, padX + 32, topY + tagH / 2 + 1, tagW - 42)

  // 右上页码标
  const pageText = `P${String(card.seq_index || 1).padStart(2, '0')} / ${String(card.total_planned || 1).padStart(2, '0')}`
  ctx.font = `600 ${isWide ? 18 : 20}px ${FONT_STACK}`
  const pageW = ctx.measureText(pageText).width + 26
  roundRectPath(ctx, width - padX - pageW, topY + 2, pageW, tagH - 4, (tagH - 4) / 2)
  ctx.fillStyle = 'rgba(13, 16, 24, 0.56)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 248, 236, 0.22)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = 'rgba(247, 239, 226, 0.92)'
  ctx.textAlign = 'center'
  ctx.fillText(pageText, width - padX - pageW / 2, topY + tagH / 2 + 1)
  ctx.textAlign = 'left'

  // 5. 顶部醒目中文大字主标题 + 精简副标题
  const titleFontSize = isWide ? 44 : isSquare ? 48 : 50
  const titleLineH = Math.round(titleFontSize * 1.24)
  ctx.font = `700 ${titleFontSize}px ${FONT_STACK}`
  const titleLines = wrapTextLines(ctx, card.title || card.topic || '光影杂志封面', contentW, 2)

  let cursorY = topY + tagH + (isWide ? 24 : 28)
  ctx.textBaseline = 'top'
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.52)'
  ctx.shadowBlur = 18
  ctx.shadowOffsetY = 4
  ctx.fillStyle = '#FAF6EE'
  titleLines.forEach((line) => {
    ctx.fillText(line, padX, cursorY)
    cursorY += titleLineH
  })
  ctx.restore()

  const subtitle = String(card.subtitle || '').trim()
  if (subtitle) {
    const subSize = isWide ? 21 : 23
    const subLineH = Math.round(subSize * 1.42)
    ctx.font = `500 ${subSize}px ${FONT_STACK}`
    const subLines = wrapTextLines(ctx, subtitle, contentW, isWide ? 1 : 2)
    cursorY += 8
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
    ctx.shadowBlur = 10
    ctx.fillStyle = 'rgba(243, 237, 226, 0.88)'
    subLines.forEach((line) => {
      ctx.fillText(line, padX, cursorY)
      cursorY += subLineH
    })
    ctx.restore()
  }

  // 6. 底部排版区（从底边向上精准定位，绝不遮挡画面中心焦点！）
  const footH = isWide ? 30 : 34
  const footY = height - (isWide ? 36 : 44)
  const brandName = String(card.brand_signature || store.settings?.brand_signature || '禾杨推流工坊').trim()
  const modelTag = `AI 实绘 · ${shortModelLabel(card.image_model || card.image_provider_name)}`

  ctx.textBaseline = 'middle'
  ctx.font = `600 ${isWide ? 17 : 19}px ${FONT_STACK}`
  ctx.fillStyle = 'rgba(243, 237, 226, 0.72)'
  ctx.fillText(brandName, padX, footY)

  ctx.textAlign = 'right'
  ctx.font = `500 ${isWide ? 16 : 18}px ${FONT_STACK}`
  ctx.fillStyle = 'rgba(210, 173, 114, 0.85)'
  ctx.fillText(modelTag, width - padX, footY)
  ctx.textAlign = 'left'

  // 底部收藏引导 CTA 条
  const ctaText = String(card.cta || '').trim()
  const ctaH = ctaText ? (isWide ? 54 : 62) : 0
  const ctaY = ctaText ? footY - footH / 2 - 14 - ctaH : footY - footH / 2 - 10

  if (ctaText) {
    const ctaGrad = ctx.createLinearGradient(padX, ctaY, padX + contentW, ctaY)
    ctaGrad.addColorStop(0, '#E8874A')
    ctaGrad.addColorStop(1, '#F29F63')
    roundRectPath(ctx, padX, ctaY, contentW, ctaH, 16)
    ctx.fillStyle = ctaGrad
    ctx.fill()

    // 左侧星标装饰点
    ctx.fillStyle = '#190C05'
    ctx.beginPath()
    ctx.arc(padX + 24, ctaY + ctaH / 2, 4.5, 0, Math.PI * 2)
    ctx.fill()

    const ctaFontSize = isWide ? 21 : 23
    ctx.font = `700 ${ctaFontSize}px ${FONT_STACK}`
    const ctaLine = wrapTextLines(ctx, ctaText, contentW - 56, 1)[0] || ctaText
    ctx.fillStyle = '#170B04'
    ctx.textBaseline = 'middle'
    ctx.fillText(ctaLine, padX + 40, ctaY + ctaH / 2 + 1)
  }

  // 底部磨砂要点卡片（最多 3 条；16:9 横图紧凑展示最多 2 条防遮主景）
  const rawBullets = Array.isArray(card.bullets) ? card.bullets.filter((b) => String(b || '').trim()) : []
  const bullets = rawBullets.slice(0, isWide ? 2 : 3)
  if (bullets.length > 0) {
    const bulletFontSize = isWide ? 20 : 22
    const bulletLineH = Math.round(bulletFontSize * 1.42)
    const boxPadX = 24
    const boxPadY = isWide ? 16 : 20
    const rowGap = isWide ? 10 : 14
    const bulletMaxW = contentW - boxPadX * 2 - 26

    ctx.font = `600 ${bulletFontSize}px ${FONT_STACK}`
    const wrappedBullets = bullets.map((b) => wrapTextLines(ctx, b, bulletMaxW, isWide ? 1 : 2))
    const totalLines = wrappedBullets.reduce((acc, ls) => acc + ls.length, 0)
    const panelH = boxPadY * 2 + totalLines * bulletLineH + Math.max(0, wrappedBullets.length - 1) * rowGap
    const panelY = Math.max(cursorY + 32, ctaY - 16 - panelH)

    // 仅在空间不压迫标题时绘制要点面板
    if (panelY + panelH <= ctaY - 8) {
      roundRectPath(ctx, padX, panelY, contentW, panelH, 20)
      ctx.fillStyle = 'rgba(13, 16, 24, 0.74)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(255, 248, 236, 0.17)'
      ctx.lineWidth = 1.4
      ctx.stroke()

      // 顶部精致微光边
      ctx.beginPath()
      ctx.moveTo(padX + 20, panelY + 1)
      ctx.lineTo(padX + contentW - 20, panelY + 1)
      ctx.strokeStyle = 'rgba(255, 248, 236, 0.26)'
      ctx.lineWidth = 1
      ctx.stroke()

      let by = panelY + boxPadY
      ctx.textBaseline = 'top'
      wrappedBullets.forEach((lines) => {
        const blockH = lines.length * bulletLineH
        roundRectPath(ctx, padX + boxPadX, by + 5, 5, Math.max(18, blockH - 12), 3)
        ctx.fillStyle = '#E8874A'
        ctx.fill()

        ctx.fillStyle = '#F6F2E9'
        ctx.font = `600 ${bulletFontSize}px ${FONT_STACK}`
        lines.forEach((ln) => {
          ctx.fillText(ln, padX + boxPadX + 18, by)
          by += bulletLineH
        })
        by += rowGap
      })
    }
  }

  return canvas.toDataURL('image/png')
}

function drawFallbackPosterCanvas(card, width = 900, height = 1200) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = '#111218'
  ctx.fillRect(0, 0, width, height)

  ctx.strokeStyle = 'rgba(232, 135, 74, 0.35)'
  ctx.lineWidth = 2
  ctx.strokeRect(48, 48, width - 96, height - 96)

  ctx.fillStyle = '#E8874A'
  ctx.font = `600 24px ${FONT_STACK}`
  ctx.fillText(String(card.tag || `0${card.seq_index || 1} · 光影编辑室`), 88, 146)

  ctx.fillStyle = '#F3EFE6'
  ctx.font = `700 46px ${FONT_STACK}`
  const titleLines = wrapTextLines(ctx, card.title || card.topic || '3:4 创作者图文卡', width - 176, 2)
  titleLines.forEach((ln, idx) => ctx.fillText(ln, 88, 250 + idx * 64))

  ctx.fillStyle = '#ABA59C'
  ctx.font = `400 25px ${FONT_STACK}`
  const subLines = wrapTextLines(ctx, card.subtitle || '', width - 176, 2)
  subLines.forEach((ln, idx) => ctx.fillText(ln, 88, 400 + idx * 38))

  const bullets = Array.isArray(card.bullets) ? card.bullets.slice(0, 3) : []
  bullets.forEach((b, idx) => {
    const y = 510 + idx * 140
    ctx.fillStyle = '#1B1D26'
    ctx.fillRect(88, y, width - 176, 110)
    ctx.fillStyle = '#E8874A'
    ctx.fillRect(106, y + 26, 7, 58)
    ctx.fillStyle = '#F3EFE6'
    ctx.font = `600 24px ${FONT_STACK}`
    const bl = wrapTextLines(ctx, b, width - 240, 1)[0] || ''
    ctx.fillText(bl, 132, y + 64)
  })

  ctx.fillStyle = '#E8874A'
  ctx.fillRect(88, 972, width - 176, 94)
  ctx.fillStyle = '#150C06'
  ctx.font = `700 24px ${FONT_STACK}`
  ctx.fillText(String(card.cta || '收藏备用').slice(0, 30), 116, 1028)

  return canvas.toDataURL('image/png')
}

export async function renderCardToPngDataUrl(card, opts = {}) {
  if (!card) throw new Error('未提供图文卡片数据')
  const { width, height } = getExportDimensions(card, opts)
  const mode = String(card.render_mode || (card.image_url ? 'ai_magazine' : 'template_card'))
  const brandSig = String(card.brand_signature || store.settings?.brand_signature || '')
  const cacheKey = `${card.id || card.title || 'card'}:${mode}:${card.image_url || ''}:${width}x${height}:${brandSig}:${(card.svg_markup || '').length}`

  if (pngCache.has(cacheKey)) {
    return pngCache.get(cacheKey)
  }

  // 模式 1 & 2：包含真实 AI 生成图片（ai_pure / ai_magazine）
  if (card.image_url && (mode === 'ai_pure' || mode === 'ai_magazine')) {
    try {
      const img = await loadImageElement(card.image_url)
      const dataUrl =
        mode === 'ai_pure'
          ? drawAiPureCanvas(img, width, height)
          : drawAiMagazineCanvas(card, img, width, height)
      if (hasValidPngMagic(dataUrl)) {
        pngCache.set(cacheKey, dataUrl)
        return dataUrl
      }
    } catch {
      // 图片偶发加载异常时优雅回退到 SVG 或原生重绘，避免导出崩溃
    }
  }

  // 模式 3：纯文字快卡（template_card）或无图降级卡，走原生 SVG -> Canvas
  const standaloneSvg = ensureStandaloneSvg(card.svg_markup)
  if (standaloneSvg) {
    try {
      const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(standaloneSvg)}`
      const img = await loadImageElement(svgDataUrl)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#0C0D10'
      ctx.fillRect(0, 0, width, height)
      ctx.drawImage(img, 0, 0, width, height)

      const dataUrl = canvas.toDataURL('image/png')
      if (hasValidPngMagic(dataUrl)) {
        pngCache.set(cacheKey, dataUrl)
        return dataUrl
      }
    } catch {
      // 走 Canvas 原生重绘兜底
    }
  }

  const fallbackUrl = drawFallbackPosterCanvas(card, width, height)
  pngCache.set(cacheKey, fallbackUrl)
  return fallbackUrl
}

function sanitizeFilename(name) {
  return String(name || 'lumina-card')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 40)
    .replace(/^-|-$/g, '') || 'lumina-card'
}

function triggerDownloadHref(href, filename) {
  const a = document.createElement('a')
  a.href = href
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export async function downloadCardPng(card) {
  const { width, height } = getExportDimensions(card)
  const dataUrl = await renderCardToPngDataUrl(card, { width, height })
  if (!hasValidPngMagic(dataUrl)) {
    throw new Error('PNG 编码头校验未通过')
  }
  const suffix = card.render_mode === 'ai_pure' ? 'ai-raw' : `${width}x${height}`
  const filename = `${sanitizeFilename(card.topic || card.title)}-P${card.seq_index || 1}-${suffix}.png`
  triggerDownloadHref(dataUrl, filename)

  window.__LUMINA_LAST_EXPORTED_PNG__ = {
    filename,
    render_mode: card.render_mode || 'template_card',
    width,
    height,
    bytes: Math.round(((dataUrl.length - 'data:image/png;base64,'.length) * 3) / 4),
    valid_png_magic: true,
    data_url_prefix: dataUrl.slice(0, 36),
    exported_at: new Date().toISOString(),
  }

  return { dataUrl, filename, width, height }
}

export async function downloadRawAiImage(card) {
  if (!card?.image_url) {
    throw new Error('该卡片暂无可下载的纯 AI 原图')
  }
  const img = await loadImageElement(card.image_url)
  const w = img.naturalWidth || Number(card.image_width) || 900
  const h = img.naturalHeight || Number(card.image_height) || 1200
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, w, h)
  const dataUrl = canvas.toDataURL('image/png')
  if (!hasValidPngMagic(dataUrl)) {
    throw new Error('纯原图 PNG 编码头校验未通过')
  }
  const filename = `${sanitizeFilename(card.topic || card.title)}-P${card.seq_index || 1}-raw-${w}x${h}.png`
  triggerDownloadHref(dataUrl, filename)

  window.__LUMINA_LAST_EXPORTED_RAW__ = {
    filename,
    width: w,
    height: h,
    bytes: Math.round(((dataUrl.length - 'data:image/png;base64,'.length) * 3) / 4),
    valid_png_magic: true,
    exported_at: new Date().toISOString(),
  }

  return { dataUrl, filename, width: w, height: h }
}
