/**
 * 禾杨推流工坊 · 开放式多模型 3:4 批量图文工厂 (Gate 2 首篇试跑审批制)
 * 支持当前激活的任意主模型（DeepSeek / OpenAI / 通义 / 智谱 / New API / Ollama / 本机 Magpie），
 * 批准 Gate 2 后一次性真调主模型生成第 2~N 张差异化角度、标题、副标题、干货要点与 CTA，
 * 输出零外部依赖 3:4 (900x1200) 原生 SVG（前端 Canvas 无污染导出高清 PNG）+ 可下载 HTML。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { callAiImage, callAiJson, getAppSettings } from '../ai/model-router.mjs'
import { SECURITY_INVARIANTS } from '../config.mjs'
import { nowIso, safeJsonParse } from '../db.mjs'

export const VALID_RENDER_MODES = Object.freeze(['ai_magazine', 'ai_pure', 'template_card'])
export const VALID_ASPECT_RATIOS = Object.freeze(['3:4', '1:1', '16:9'])

export const IMAGE_STYLE_PRESETS = Object.freeze({
  editorial_photo: {
    id: 'editorial_photo',
    label: '杂志实拍大片',
    promptPrefix:
      'High-end editorial magazine photography, medium-format Leica aesthetic, natural warm directional sunlight, crisp tactile materials, subtle film grain, shallow depth of field, curated luxury composition',
  },
  modern_illustration: {
    id: 'modern_illustration',
    label: '现代潮流插画',
    promptPrefix:
      'Contemporary editorial digital illustration, refined warm paper grain texture, harmonious muted designer color palette, expressive clean shapes, modern New Yorker / Monocle magazine cover art direction',
  },
  minimal_3d: {
    id: 'minimal_3d',
    label: '极简 3D 质感',
    promptPrefix:
      'Minimalist architectural 3D render, smooth matte ceramic, frosted glass and brushed metal textures, soft diffused studio rim lighting, clean geometric sculptural forms, serene gallery aesthetic',
  },
  guofeng_art: {
    id: 'guofeng_art',
    label: '国风美学画境',
    promptPrefix:
      'Modern Chinese neo-ink and mineral pigment fine art, poetic rice-paper wash atmosphere, elegant celadon jade, warm ochre and subtle vermilion accents, ethereal mist, contemporary museum art direction',
  },
  comic_cel: {
    id: 'comic_cel',
    label: '日漫赛璐璐',
    promptPrefix:
      'Premium Japanese anime cel-shaded key visual illustration, luminous atmospheric sky lighting, crisp clean linework, rich emotional depth, studio-grade color grading, cinematic framing',
  },
})

const NO_TEXT_GUARD_PROMPT =
  'no text, no letters, no words, no numbers, no typography, no captions, no logos, no watermark, no signatures, clean uncluttered composition'

const MAGAZINE_SPACE_GUIDANCE =
  'generous clean breathable negative space in the upper third and bottom quarter suitable for magazine typography overlay, harmonious focal subject positioned cleanly in the middle visual zone'

const PURE_SCENE_VARIATIONS = [
  'hero establishing close-up view, balanced dramatic lighting, iconic centerpiece composition',
  'editorial lifestyle angle from 45-degree perspective, authentic storytelling atmosphere and refined props',
  'macro tactile detail shot highlighting texture, craftsmanship and subtle light reflections',
  'minimalist overhead flat-lay arrangement with geometric visual rhythm and soft natural shadows',
  'wide atmospheric environmental scene with cinematic depth and warm ambient glow',
  'artistic side-lit silhouette and rim-light study with clean visual breathing room',
]

function normalizeRenderMode(raw) {
  const s = String(raw || '').trim().toLowerCase()
  return VALID_RENDER_MODES.includes(s) ? s : 'ai_magazine'
}

function normalizeAspectRatio(raw) {
  const s = String(raw || '').trim()
  return VALID_ASPECT_RATIOS.includes(s) ? s : '3:4'
}

function normalizeImageStyle(raw) {
  const s = String(raw || '').trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(IMAGE_STYLE_PRESETS, s) ? s : 'editorial_photo'
}

export function buildStyledImagePrompt({
  topic,
  customPrompt = '',
  aiPrompt = '',
  imageStyle = 'editorial_photo',
  renderMode = 'ai_magazine',
  aspectRatio = '3:4',
  seqIndex = 1,
}) {
  const styleMeta = IMAGE_STYLE_PRESETS[normalizeImageStyle(imageStyle)] || IMAGE_STYLE_PRESETS.editorial_photo
  const sceneVariation = PURE_SCENE_VARIATIONS[(Math.max(1, seqIndex) - 1) % PURE_SCENE_VARIATIONS.length]
  const userBase = String(customPrompt || '').trim()
  const modelBase = String(aiPrompt || '').trim()

  const subjectPart = userBase
    ? (seqIndex > 1 && !modelBase ? `${userBase}, variation angle: ${sceneVariation}` : userBase)
    : (modelBase || `Visual editorial scene evoking the theme "${String(topic || '').trim()}", ${sceneVariation}`)

  const framingPart = renderMode === 'ai_magazine'
    ? MAGAZINE_SPACE_GUIDANCE
    : `full-bleed complete visual artwork framed for ${aspectRatio} aspect ratio, ${sceneVariation}`

  return `${styleMeta.promptPrefix}. Subject: ${subjectPart}. Composition: ${framingPart}. Quality guard: ${NO_TEXT_GUARD_PROMPT}.`
}

function saveCardImageToDisk(config, cardId, imgRes) {
  if (!config?.dataDir || !imgRes?.buffer) {
    return { imageRelPath: '', imageUrl: '' }
  }
  const safeName = `${String(cardId).replace(/[^A-Za-z0-9_-]/g, '_')}.${imgRes.ext}`
  const cardsDir = path.join(config.dataDir, 'media', 'cards')
  fs.mkdirSync(cardsDir, { recursive: true })
  fs.writeFileSync(path.join(cardsDir, safeName), imgRes.buffer)
  return {
    imageRelPath: `media/cards/${safeName}`,
    imageUrl: `/api/media/cards/${safeName}`,
  }
}

function safeRemoveCardImageFile(config, imageRelPath) {
  if (!config?.dataDir || !imageRelPath) return false
  const rel = String(imageRelPath || '').trim()
  if (!rel) return false
  const cardsBaseDir = path.resolve(config.dataDir, 'media', 'cards')
  const expectedPrefix = cardsBaseDir.endsWith(path.sep) ? cardsBaseDir : `${cardsBaseDir}${path.sep}`
  const filename = path.basename(rel)
  if (!filename || filename === '.' || filename === '..') return false
  const targetPath = path.resolve(cardsBaseDir, filename)
  if (!targetPath.startsWith(expectedPrefix)) return false
  try {
    if (fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
      fs.unlinkSync(targetPath)
      return true
    }
  } catch {
    // 忽略并发删除导致的 ENOENT 等偶发 IO 错误
  }
  return false
}

const batchJobsByDb = new WeakMap()

function getBatchJobsMap(db) {
  if (!db || typeof db !== 'object') return new Map()
  let map = batchJobsByDb.get(db)
  if (!map) {
    map = new Map()
    batchJobsByDb.set(db, map)
  }
  return map
}

const STYLE_VARIANTS = [
  {
    id: 'editorial_grid',
    label: '深海编辑网格',
    bg: '#09131F',
    panel: '#102033',
    accent: '#2EE6D6',
    ink: '#F2F7FA',
    muted: '#9AB3C7',
    layout: 'grid',
  },
  {
    id: 'vermilion_poster',
    label: '朱雀焦点海报',
    bg: '#160E0D',
    panel: '#241614',
    accent: '#FF6B4A',
    ink: '#FCF4EE',
    muted: '#D4B2A7',
    layout: 'diagonal',
  },
  {
    id: 'celadon_press',
    label: '青瓷杂志刊物',
    bg: '#0E1715',
    panel: '#172622',
    accent: '#5FD9B5',
    ink: '#F1F7F4',
    muted: '#9EBAB0',
    layout: 'split',
  },
  {
    id: 'polar_blueprint',
    label: '晴昼极简蓝图',
    bg: '#F4F7FB',
    panel: '#FFFFFF',
    accent: '#0E5FD8',
    ink: '#0F1B2D',
    muted: '#4B607A',
    layout: 'blueprint',
  },
  {
    id: 'terracotta_press',
    label: '赤陶刊头画报',
    bg: '#FAF3EB',
    panel: '#FFFFFF',
    accent: '#B93822',
    ink: '#221410',
    muted: '#6E5148',
    layout: 'quote',
  },
  {
    id: 'xuan_bamboo',
    label: '宣素竹影卡片',
    bg: '#F5F7F2',
    panel: '#FFFFFF',
    accent: '#1E6B5C',
    ink: '#13221E',
    muted: '#4A635C',
    layout: 'frames',
  },
]

const ANGLE_TEMPLATES = [
  {
    tag: '01 · 痛点破局',
    titleSuffix: '为什么多数人卡在第一步？',
    subtitle: '把隐形内耗一眼摊平，3 分钟理清最省心的执行路径',
    bullets: [
      '先看前 2 秒跳出与 5 秒留存信号，停止盲目堆量碰运气',
      '采用差异化 3:4 版式构图防同质化，平台推荐权重更稳定',
      '首张试跑满意再批准批产，省时间同时把控每篇出图品质',
    ],
    cta: '先收藏这张速查卡，发布前逐条打勾自检',
  },
  {
    tag: '02 · 实操清单',
    titleSuffix: '零成本可直接照抄的 4 步流程',
    subtitle: '本机零额外算力费用，一套清晰流程跑通内容与变现',
    bullets: [
      '第 1 步：一键导入近期数据，快速找出最拖后腿的流失点',
      '第 2 步：用免费本机 AI 重写前 3 秒钩子与核心封面大字',
      '第 3 步：安全推入各平台草稿箱，人工确认一眼再发布',
    ],
    cta: '需要完整实操清单，评论区留个「清单」直接领',
  },
  {
    tag: '03 · 对比拆解',
    titleSuffix: '普通做法 vs 高转化打法实测',
    subtitle: '同样的选题，换个开场结构与评论引导，转化差 3 倍',
    bullets: [
      '旧做法：开头慢热寒暄 + 正文硬塞链接，极易卡在基础池',
      '新打法：结果前置大字钩子 + 3~5 字搜词自然温和指路',
      '防漏单：知乎避开凌晨维护窗，发布后 2 小时及时回填',
    ],
    cta: '点赞码住，下条内容发布前花 30 秒对照一遍',
  },
  {
    tag: '04 · 增长闭环',
    titleSuffix: '一份内容多端变现全链路',
    subtitle: '一条好选题同步撬动抖音 + 小红书 + 知乎 + 网盘拉新',
    bullets: [
      '一鱼多吃：按平台原生态语感自动改写，省去重复写稿',
      '高转存包：精选 10GB 以上整理大合集，生成防屏蔽搜词卡',
      '安全护号：全流程只存草稿箱，最后一步由你亲自拍板',
    ],
    cta: '去主页置顶看关键词，直达完整工具与整理合集',
  },
]

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 中英文加权宽度优雅折行算法：
 * 1. 中文/全角记 1.0 单位，ASCII 记 0.54 单位；
 * 2. 优先在中文标点（，。：；、！？）或空格处自然断行，杜绝第二行出现孤零零 1~2 个“孤字”；
 * 3. 超出最大行数时优雅追加省略号。
 */
export function wrapLinesWeighted(text, maxUnits = 15, maxLines = 3) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return []

  const charWidth = (ch) => (ch.charCodeAt(0) > 0x7f ? 1 : 0.54)
  const measure = (str) => {
    let w = 0
    for (let i = 0; i < str.length; i += 1) w += charWidth(str[i])
    return w
  }

  if (measure(clean) <= maxUnits) return [clean]

  const lines = []
  let rest = clean
  const breakChars = new Set(['，', '。', '：', '；', '、', '！', '？', '·', ' ', '｜', '—'])

  while (rest.length > 0 && lines.length < maxLines) {
    if (measure(rest) <= maxUnits) {
      lines.push(rest.trim())
      rest = ''
      break
    }

    if (lines.length === maxLines - 1) {
      // 最后一行截断并加省略号
      let acc = ''
      let u = 0
      for (let i = 0; i < rest.length; i += 1) {
        const w = charWidth(rest[i])
        if (u + w > maxUnits - 1.1) break
        acc += rest[i]
        u += w
      }
      lines.push(`${acc.trimEnd()}…`)
      rest = ''
      break
    }

    // 找到不超过 maxUnits 的最大切分点
    let cut = 0
    let u = 0
    let preferredCut = -1
    for (let i = 0; i < rest.length; i += 1) {
      const w = charWidth(rest[i])
      if (u + w > maxUnits) break
      u += w
      cut = i + 1
      // 在后半段遇到自然标点时优先断行，使两行更均衡
      if (u >= maxUnits * 0.48 && breakChars.has(rest[i])) {
        preferredCut = i + 1
      }
    }

    // 如果剩余字符极少（<= 3.5 单位），把断行点稍微前移以避免“孤字换行”
    let finalCut = preferredCut > 0 ? preferredCut : cut
    const remainingAfter = rest.slice(finalCut).trim()
    if (remainingAfter.length > 0 && measure(remainingAfter) <= 3.5 && preferredCut < 0 && cut > 5) {
      finalCut = Math.max(4, cut - 3)
    }

    // 避头点规则：禁止冒号/逗号/句号/右括号等标点落在下一行行首
    const noLineStart = new Set(['：', '，', '。', '！', '？', '；', '、', '）', '」', '》', ':', ',', '.', '!', '?', ')'])
    while (finalCut < rest.length && noLineStart.has(rest[finalCut])) {
      finalCut += 1
    }

    lines.push(rest.slice(0, finalCut).trim())
    rest = rest.slice(finalCut).trim()
  }

  return lines.slice(0, maxLines)
}

export function renderCardSvg({
  seqIndex,
  totalPlanned,
  variant,
  topic,
  tag,
  title,
  subtitle,
  bullets,
  cta,
  brandSignature = '禾杨推流工坊',
}) {
  const titleLines = wrapLinesWeighted(title, 14.5, 3)
  const subLines = wrapLinesWeighted(subtitle, 28.5, 2)
  const topicLine = wrapLinesWeighted(topic, 29, 1)[0] || ''
  const decoSeed = (seqIndex * 37) % 100

  let decorSvg = ''
  if (variant.layout === 'grid' || variant.layout === 'blueprint') {
    decorSvg = `
      <g opacity="0.14" stroke="${variant.accent}" stroke-width="1">
        <line x1="60" y1="158" x2="840" y2="158" />
        <line x1="60" y1="1084" x2="840" y2="1084" />
        <line x1="112" y1="60" x2="112" y2="1140" />
        <circle cx="${762 - decoSeed}" cy="224" r="68" fill="none" />
        <circle cx="${762 - decoSeed}" cy="224" r="34" fill="none" />
      </g>`
  } else if (variant.layout === 'diagonal') {
    decorSvg = `
      <g opacity="0.16">
        <polygon points="580,0 900,0 900,320" fill="${variant.accent}" />
        <line x1="60" y1="1084" x2="840" y2="1084" stroke="${variant.accent}" stroke-width="1.5" />
      </g>`
  } else if (variant.layout === 'split') {
    decorSvg = `
      <g opacity="0.14">
        <rect x="0" y="0" width="24" height="1200" fill="${variant.accent}" />
        <circle cx="800" cy="180" r="110" fill="none" stroke="${variant.accent}" stroke-width="1.5" />
        <line x1="80" y1="1084" x2="824" y2="1084" stroke="${variant.accent}" stroke-width="1" />
      </g>`
  } else {
    decorSvg = `
      <g opacity="0.16" fill="none" stroke="${variant.accent}" stroke-width="1.6">
        <rect x="44" y="44" width="812" height="1112" rx="22" />
        <rect x="62" y="62" width="776" height="1076" rx="14" stroke-dasharray="6 8" />
      </g>`
  }

  // 动态 Y 轴布局：根据标题行数与副标题行数计算舒适呼吸间距，杜绝文字重叠与底部空洞
  const titleFontSize = titleLines.length >= 3 ? 45 : 48
  const titleLineHeight = titleLines.length >= 3 ? 62 : 66
  const titleStartY = 278
  const titleBottomY = titleStartY + (Math.max(1, titleLines.length) - 1) * titleLineHeight

  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="84" y="${titleStartY + i * titleLineHeight}" fill="${variant.ink}" font-size="${titleFontSize}" font-weight="700" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">${escapeXml(line)}</text>`,
    )
    .join('\n')

  const subStartY = titleBottomY + 52
  const subSvg = subLines
    .map(
      (line, i) =>
        `<text x="84" y="${subStartY + i * 38}" fill="${variant.muted}" font-size="24" font-weight="400" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">${escapeXml(line)}</text>`,
    )
    .join('\n')
  const subBottomY = subStartY + (Math.max(1, subLines.length) - 1) * 38

  // 3 张要点卡片总高 = 2*122 + 102 = 346px，终点落在 880~918，与底部 CTA 956 保持极舒适呼吸间距
  const bulletsTopY = Math.max(534, Math.min(572, subBottomY + 46))
  const bulletGap = 122
  const bulletSvg = (bullets || [])
    .slice(0, 3)
    .map((b, i) => {
      const boxY = bulletsTopY + i * bulletGap
      const bLines = wrapLinesWeighted(b, 26.5, 2)
      const isTwoLines = bLines.length > 1
      const line1Y = isTwoLines ? boxY + 41 : boxY + 59
      return `
        <g>
          <rect x="84" y="${boxY}" width="732" height="102" rx="16" fill="${variant.panel}" stroke="${variant.accent}" stroke-opacity="0.30" stroke-width="1.5" />
          <rect x="104" y="${boxY + 25}" width="7" height="52" rx="3.5" fill="${variant.accent}" />
          <text x="132" y="${line1Y}" fill="${variant.ink}" font-size="24" font-weight="600" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">${escapeXml(bLines[0] || '')}</text>
          ${isTwoLines ? `<text x="132" y="${boxY + 77}" fill="${variant.muted}" font-size="22" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">${escapeXml(bLines[1])}</text>` : ''}
        </g>`
    })
    .join('\n')

  const ctaLines = wrapLinesWeighted(cta, 28, 2)
  const ctaBoxY = 956
  const ctaTextSvg = ctaLines.length > 1
    ? `<text x="116" y="${ctaBoxY + 41}" fill="${variant.ink}" font-size="23" font-weight="600" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">${escapeXml(ctaLines[0])}</text>
       <text x="116" y="${ctaBoxY + 73}" fill="${variant.ink}" font-size="21" font-weight="500" opacity="0.9" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">${escapeXml(ctaLines[1])}</text>`
    : `<text x="116" y="${ctaBoxY + 57}" fill="${variant.ink}" font-size="24" font-weight="600" font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif">${escapeXml(ctaLines[0] || '')}</text>`

  const tagWidth = Math.max(196, Math.min(280, Math.round(String(tag || '').length * 22 + 52)))

  const cleanBrand = String(brandSignature || '禾杨推流工坊').trim() || '禾杨推流工坊'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1200" width="900" height="1200">
  <rect width="900" height="1200" fill="${variant.bg}" />
  ${decorSvg}
  <rect x="84" y="96" width="${tagWidth}" height="42" rx="21" fill="${variant.accent}" fill-opacity="0.16" stroke="${variant.accent}" stroke-width="1.5" />
  <text x="108" y="124" fill="${variant.accent}" font-size="20" font-weight="700" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(tag)}</text>
  <text x="816" y="124" text-anchor="end" fill="${variant.muted}" font-size="20" font-family="Microsoft YaHei, sans-serif">第 ${String(seqIndex).padStart(2, '0')} / ${String(totalPlanned).padStart(2, '0')} 张</text>
  <text x="84" y="210" fill="${variant.accent}" font-size="22" font-weight="600" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(topicLine)}</text>
  ${titleSvg}
  ${subSvg}
  ${bulletSvg}
  <rect x="84" y="${ctaBoxY}" width="732" height="96" rx="16" fill="${variant.accent}" fill-opacity="0.14" stroke="${variant.accent}" stroke-width="1.5" />
  ${ctaTextSvg}
  <text x="84" y="1126" fill="${variant.muted}" font-size="18" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(cleanBrand)} · ${escapeXml(variant.label)}</text>
  <text x="816" y="1126" text-anchor="end" fill="${variant.muted}" font-size="18" font-family="Microsoft YaHei, PingFang SC, sans-serif">3:4 差异化构图 · 第 ${String(seqIndex).padStart(2, '0')} 篇</text>
</svg>`
}

export function renderCardHtml(card) {
  const ratioCss = card.aspect_ratio === '16:9' ? '16 / 9' : (card.aspect_ratio === '1:1' ? '1 / 1' : '3 / 4')
  const hasRealImg = Boolean(card.image_url)
  const contentBlock = hasRealImg && card.render_mode === 'ai_pure'
    ? `<img src="${escapeXml(card.image_url)}" alt="${escapeXml(card.title)}" style="display:block;width:100%;height:100%;object-fit:cover;" />`
    : card.svg_markup
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeXml(card.title)} - 禾杨图文工厂卡片</title>
<style>
  html, body { margin: 0; padding: 24px; background: #0B0F17; display: flex; justify-content: center; align-items: center; min-height: 100vh; box-sizing: border-box; }
  .frame { width: min(900px, 100%); aspect-ratio: ${ratioCss}; box-shadow: 0 24px 64px rgba(0,0,0,0.45); border-radius: 18px; overflow: hidden; }
  .frame svg { display: block; width: 100%; height: 100%; }
</style>
</head>
<body>
  <div class="frame">${contentBlock}</div>
</body>
</html>`
}

async function tryGenerateSingleCardCopyWithAi({
  db,
  topic,
  platformTarget,
  seqIndex,
  totalPlanned,
  imageStyle = 'editorial_photo',
  config,
  vault,
  fetchFn,
  providerId = '',
  modelId = '',
  executionContext = 'interactive',
  timeoutMs = 22000,
}) {
  if (typeof fetchFn !== 'function') {
    return { ok: false, reason: 'fetch 不可用' }
  }

  const styleMeta = IMAGE_STYLE_PRESETS[normalizeImageStyle(imageStyle)] || IMAGE_STYLE_PRESETS.editorial_photo
  const prompt = [
    `请为主题「${topic}」创作一张发往「${platformTarget}」的 3:4 高转化信息图文卡片文案（第 ${seqIndex}/${totalPlanned} 张，首张试跑封面）。`,
    '要求：大白话、紧扣主题具体场景、有点击欲与收藏欲、绝不使用程序员黑话、不出现引导加微信等违规词。',
    `同时为这张卡片构思一段纯英文、不含任何文字和水印的高审美底图画面描述 image_prompt（风格方向：${styleMeta.label}，上下留出干净呼吸区方便杂志大字排版）。`,
    '严格只返回如下 JSON：',
    '{',
    '  "tag": "4~8字角标，如 01 · 痛点破局",',
    '  "title": "12~24字高点击封面主标题",',
    '  "subtitle": "16~32字精炼副标题",',
    '  "bullets": ["要点1（16~36字针对该主题的具体实操）", "要点2（16~36字）", "要点3（16~36字）"],',
    '  "cta": "12~26字温和收藏或评论互动句",',
    '  "image_prompt": "English visual scene description for editorial background artwork, no text, no watermark"',
    '}',
  ].join('\n')

  const res = await callAiJson({
    db,
    config,
    vault,
    fetchFn,
    providerId,
    modelId,
    executionContext,
    systemPrompt: '你是顶级小红书与知乎爆款图文策划主编，擅长把任意主题提炼成高收藏干货卡与高审美杂志底图视觉创意。',
    userPrompt: prompt,
    temperature: 0.6,
    maxTokens: 700,
    timeoutMs,
  })

  if (!res.ok || !res.json) {
    return { ok: false, provider_id: res.provider_id || '', reason: res.reason || '当前 AI 模型暂不可用' }
  }
  const j = res.json
  const title = String(j.title || '').trim()
  const bullets = Array.isArray(j.bullets)
    ? j.bullets.map((b) => String(b || '').trim()).filter(Boolean).slice(0, 3)
    : []

  if (!title || bullets.length < 3) {
    return { ok: false, provider_id: res.provider_id || '', reason: 'AI 返回图文结构不完整，已切换本地精品模板' }
  }

  return {
    ok: true,
    engine: res.engine,
    provider_id: res.provider_id || '',
    provider_name: res.provider_name || '',
    model: res.model,
    copy: {
      tag: String(j.tag || `0${seqIndex} · 精选干货`).trim().slice(0, 14),
      title,
      subtitle: String(j.subtitle || '').trim() || `围绕「${topic.slice(0, 16)}」提炼核心要点`,
      bullets,
      cta: String(j.cta || '').trim() || '先收藏这张卡，实操前对照自检一遍',
      image_prompt: String(j.image_prompt || '').trim(),
    },
  }
}

async function tryGeneratePureImageBriefWithAi({
  db,
  topic,
  seqs,
  imageStyle = 'editorial_photo',
  aspectRatio = '3:4',
  config,
  vault,
  fetchFn,
  providerId = '',
  modelId = '',
  executionContext = 'interactive',
  timeoutMs = 20000,
}) {
  if (typeof fetchFn !== 'function' || !Array.isArray(seqs) || seqs.length === 0) {
    return { ok: false, reason: '跳过纯生图提示词扩写' }
  }
  const styleMeta = IMAGE_STYLE_PRESETS[normalizeImageStyle(imageStyle)] || IMAGE_STYLE_PRESETS.editorial_photo
  const prompt = [
    `请为主题「${topic}」构思 ${seqs.length} 张画幅比例 ${aspectRatio}、风格为「${styleMeta.label}」的纯视觉 AI 摄影/插画生图提示词（序号：${seqs.join('、')}）。`,
    '要求：',
    '1. 每张必须呈现完全不同的构图景别、主体细节与光影情绪，画面高级有故事感；',
    '2. image_prompt 必须用纯英文书写，严格禁止出现任何文字、字母、Logo 或水印；',
    '3. title 用 8~18 个中文字简短命名画面主题。',
    '严格只返回 JSON：{"items":[{"seq_index":1,"title":"中文短标题","subtitle":"一句意境说明","image_prompt":"English detailed visual prompt, no text, no watermark"}]}',
  ].join('\n')

  const res = await callAiJson({
    db,
    config,
    vault,
    fetchFn,
    providerId,
    modelId,
    executionContext,
    systemPrompt: '你是顶级商业视觉导演与 AI 生图提示词专家，擅长把中文选题转化为极高审美、零文字乱码的英文视觉提示词。',
    userPrompt: prompt,
    temperature: 0.7,
    maxTokens: Math.min(1800, 320 * seqs.length + 200),
    timeoutMs,
  })
  if (!res.ok || !res.json) {
    return { ok: false, reason: res.reason || '文本模型暂不可达，已使用本地视觉提示词引擎' }
  }
  const rawItems = Array.isArray(res.json.items)
    ? res.json.items
    : (Array.isArray(res.json) ? res.json : [])
  const bySeq = new Map()
  for (let i = 0; i < seqs.length; i += 1) {
    const seq = seqs[i]
    const matched = rawItems.find((it) => Number(it?.seq_index) === seq) || rawItems[i]
    if (!matched || typeof matched !== 'object') continue
    const imgPrompt = String(matched.image_prompt || '').trim()
    if (!imgPrompt) continue
    bySeq.set(seq, {
      title: String(matched.title || `${topic.slice(0, 14)} · 画面 ${seq}`).trim(),
      subtitle: String(matched.subtitle || `${styleMeta.label} · ${aspectRatio}`).trim(),
      image_prompt: imgPrompt,
    })
  }
  if (bySeq.size === 0) {
    return { ok: false, reason: '纯生图提示词格式不完整' }
  }
  return {
    ok: true,
    engine: res.engine,
    provider_id: res.provider_id || '',
    provider_name: res.provider_name || '',
    model: res.model,
    bySeq,
  }
}

async function tryGenerateBatchRemainingCardsWithAi({
  db,
  topic,
  platformTarget,
  pilotTitle,
  remainingSeqs,
  totalPlanned,
  imageStyle = 'editorial_photo',
  config,
  vault,
  fetchFn,
  providerId = '',
  modelId = '',
  executionContext = 'interactive',
  timeoutMs = 28000,
}) {
  if (typeof fetchFn !== 'function' || !Array.isArray(remainingSeqs) || remainingSeqs.length === 0) {
    return { ok: false, reason: '无剩余卡片需要 AI 定制' }
  }

  const styleMeta = IMAGE_STYLE_PRESETS[normalizeImageStyle(imageStyle)] || IMAGE_STYLE_PRESETS.editorial_photo
  const countNeeded = remainingSeqs.length
  const prompt = [
    `请为主题「${topic}」一次性创作发往「${platformTarget}」的剩余 ${countNeeded} 张 3:4 差异化干货图文卡片（总共 ${totalPlanned} 张，第 1 张主标题已经是「${pilotTitle}」，请勿重复！）。`,
    `需要生成的序号：${remainingSeqs.map((s) => `第 ${s} 张`).join('、')}。`,
    '要求：',
    '1. 每一张必须切入完全不同的实操视角（例如：核心拆解、避坑对比、实操清单、进阶技巧、工具/资源闭环等）；',
    '2. 每张的标题、副标题、3 条要点必须紧密围绕主题「' + topic + '」的具体细节展开，绝不写放之四海而皆准的空洞套话；',
    '3. 大白话、有干货、不出现代码黑话或引导加微信等违规词；',
    `4. 每张附带一段差异化的纯英文无文字底图画面描述 image_prompt（风格：${styleMeta.label}）。`,
    `严格只返回如下 JSON（cards 数组长度必须恰好为 ${countNeeded}）：`,
    '{',
    '  "cards": [',
    '    {',
    '      "seq_index": 2,',
    '      "tag": "02 · 差异化角标",',
    '      "title": "12~24字主标题",',
    '      "subtitle": "16~32字副标题",',
    '      "bullets": ["具体干货要点1", "具体干货要点2", "具体干货要点3"],',
    '      "cta": "12~26字互动结尾",',
    '      "image_prompt": "English editorial background artwork prompt, no text, no watermark"',
    '    }',
    '  ]',
    '}',
  ].join('\n')

  const res = await callAiJson({
    db,
    config,
    vault,
    fetchFn,
    providerId,
    modelId,
    executionContext,
    systemPrompt: '你是顶级小红书与知乎系列图文主编，擅长把同一主题拆成多张完全不同视角、零套话的高收藏系列干货卡与配套视觉画面。',
    userPrompt: prompt,
    temperature: 0.65,
    maxTokens: Math.min(2600, 520 * countNeeded + 260),
    timeoutMs,
  })

  if (!res.ok || !res.json) {
    return { ok: false, provider_id: res.provider_id || '', reason: res.reason || '当前 AI 模型暂不可用，剩余卡片已切本地差异化模板' }
  }

  const rawList = Array.isArray(res.json.cards)
    ? res.json.cards
    : (Array.isArray(res.json) ? res.json : [])

  const copiesBySeq = new Map()
  for (let i = 0; i < remainingSeqs.length; i += 1) {
    const seq = remainingSeqs[i]
    const matched = rawList.find((item) => Number(item?.seq_index) === seq) || rawList[i]
    if (!matched || typeof matched !== 'object') continue
    const title = String(matched.title || '').trim()
    const bullets = Array.isArray(matched.bullets)
      ? matched.bullets.map((b) => String(b || '').trim()).filter(Boolean).slice(0, 3)
      : []
    if (title && bullets.length >= 3) {
      copiesBySeq.set(seq, {
        tag: String(matched.tag || `${String(seq).padStart(2, '0')} · 专题拆解`).trim().slice(0, 14),
        title,
        subtitle: String(matched.subtitle || '').trim() || `围绕「${topic.slice(0, 16)}」的第 ${seq} 步拆解`,
        bullets,
        cta: String(matched.cta || '').trim() || '先收藏这张卡，实操前逐条核对',
        image_prompt: String(matched.image_prompt || '').trim(),
      })
    }
  }

  if (copiesBySeq.size === 0) {
    return { ok: false, provider_id: res.provider_id || '', reason: 'AI 批量返回格式不完整，已切本地差异化模板' }
  }

  return {
    ok: true,
    engine: res.engine,
    provider_id: res.provider_id || '',
    provider_name: res.provider_name || '',
    model: res.model,
    copiesBySeq,
  }
}

function buildSingleCard({
  cardId = '',
  batchId,
  seqIndex,
  totalPlanned,
  topic,
  platformTarget,
  gate2Status,
  status,
  customCopy = null,
  engine = 'local_template_engine',
  brandSignature = '禾杨推流工坊',
  renderMode = 'template_card',
  aspectRatio = '3:4',
  imageStyle = 'editorial_photo',
  imagePrompt = '',
  imageMeta = null,
}) {
  const variant = STYLE_VARIANTS[(seqIndex - 1) % STYLE_VARIANTS.length]
  const angle = ANGLE_TEMPLATES[(seqIndex - 1) % ANGLE_TEMPLATES.length]
  const styleMeta = IMAGE_STYLE_PRESETS[normalizeImageStyle(imageStyle)] || IMAGE_STYLE_PRESETS.editorial_photo
  const tag = customCopy?.tag || (renderMode === 'ai_pure' ? `${String(seqIndex).padStart(2, '0')} · ${styleMeta.label}` : angle.tag)
  // 智能截取短主题，避免把连续数字/英文单词从中间拦腰切断
  let shortTopic = topic
  if (topic.length > 14) {
    let cutIdx = 14
    while (cutIdx > 6 && /[0-9A-Za-z]/.test(topic[cutIdx - 1]) && /[0-9A-Za-z]/.test(topic[cutIdx] || '')) {
      cutIdx -= 1
    }
    shortTopic = topic.slice(0, cutIdx).replace(/[：:，,、·\-]+$/, '')
  }
  const title = customCopy?.title || (
    renderMode === 'ai_pure'
      ? `${shortTopic} · ${styleMeta.label} #${String(seqIndex).padStart(2, '0')}`
      : (seqIndex === 1
        ? (topic.length <= 14 ? `${shortTopic}：${angle.titleSuffix}` : angle.titleSuffix)
        : `${shortTopic} · ${angle.titleSuffix}`)
  )
  const subtitle = customCopy?.subtitle || (
    renderMode === 'ai_pure'
      ? `AI 原生配图 · ${aspectRatio} · ${styleMeta.label}`
      : angle.subtitle
  )
  const bullets = Array.isArray(customCopy?.bullets) && customCopy.bullets.length >= 3
    ? customCopy.bullets.slice(0, 3)
    : angle.bullets.map((b, idx) => (idx === 0 && !b.includes(shortTopic) ? `围绕「${shortTopic}」：${b}` : b))
  const cta = customCopy?.cta || angle.cta

  const svgMarkup = renderCardSvg({
    seqIndex,
    totalPlanned,
    variant,
    topic,
    tag,
    title,
    subtitle,
    bullets,
    cta,
    brandSignature,
  })

  const finalCardId = cardId || `card_${batchId.slice(-6)}_${String(seqIndex).padStart(2, '0')}_${crypto.randomBytes(2).toString('hex')}`
  const card = {
    id: finalCardId,
    batch_id: batchId,
    seq_index: seqIndex,
    total_planned: totalPlanned,
    topic,
    platform_target: platformTarget,
    style_variant: variant.id,
    style_label: variant.label,
    title,
    subtitle,
    bullets,
    cta_text: cta,
    svg_markup: svgMarkup,
    html_markup: '',
    gate2_status: gate2Status,
    status,
    engine,
    allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
    render_mode: renderMode,
    aspect_ratio: aspectRatio,
    image_style: normalizeImageStyle(imageStyle),
    image_style_label: styleMeta.label,
    image_prompt: String(imagePrompt || ''),
    image_rel_path: String(imageMeta?.image_rel_path || ''),
    image_url: String(imageMeta?.image_url || ''),
    image_provider_id: String(imageMeta?.image_provider_id || ''),
    image_provider_name: String(imageMeta?.image_provider_name || ''),
    image_model: String(imageMeta?.image_model || ''),
    image_width: Number(imageMeta?.image_width || 0),
    image_height: Number(imageMeta?.image_height || 0),
    image_bytes: Number(imageMeta?.image_bytes || 0),
    image_generated: Boolean(imageMeta?.image_url),
  }
  card.html_markup = renderCardHtml(card)
  return card
}

function formatCardRow(row) {
  const variant = STYLE_VARIANTS.find((v) => v.id === row.style_variant)
  const imgStyle = normalizeImageStyle(row.image_style)
  const styleMeta = IMAGE_STYLE_PRESETS[imgStyle] || IMAGE_STYLE_PRESETS.editorial_photo
  return {
    id: row.id,
    batch_id: row.batch_id,
    seq_index: row.seq_index,
    total_planned: row.total_planned,
    topic: row.topic,
    platform_target: row.platform_target,
    style_variant: row.style_variant,
    style_label: variant?.label || row.style_variant,
    title: row.title,
    subtitle: row.subtitle,
    bullets: safeJsonParse(row.bullets_json, []),
    cta_text: row.cta_text,
    svg_markup: row.svg_markup,
    html_markup: row.html_markup,
    gate2_status: row.gate2_status,
    status: row.status,
    engine: row.engine,
    allow_paid_fallback: false,
    render_mode: row.render_mode || 'template_card',
    aspect_ratio: row.aspect_ratio || '3:4',
    image_style: imgStyle,
    image_style_label: styleMeta.label,
    image_prompt: row.image_prompt || '',
    image_rel_path: row.image_rel_path || '',
    image_url: row.image_url || '',
    image_provider_id: row.image_provider_id || '',
    image_provider_name: row.image_provider_name || '',
    image_model: row.image_model || '',
    image_width: Number(row.image_width || 0),
    image_height: Number(row.image_height || 0),
    image_bytes: Number(row.image_bytes || 0),
    image_generated: Boolean(row.image_url),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function insertCard(db, card) {
  const ts = nowIso()
  db.prepare(`
    INSERT INTO atelier_cards (
      id, batch_id, seq_index, total_planned, topic, platform_target,
      style_variant, title, subtitle, bullets_json, cta_text,
      svg_markup, html_markup, gate2_status, status, engine, allow_paid_fallback,
      render_mode, aspect_ratio, image_style, image_prompt,
      image_rel_path, image_url, image_provider_id, image_provider_name, image_model,
      image_width, image_height, image_bytes,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    card.id,
    card.batch_id,
    card.seq_index,
    card.total_planned,
    card.topic,
    card.platform_target,
    card.style_variant,
    card.title,
    card.subtitle,
    JSON.stringify(card.bullets || []),
    card.cta_text,
    card.svg_markup,
    card.html_markup,
    card.gate2_status,
    card.status,
    card.engine,
    0,
    card.render_mode || 'template_card',
    card.aspect_ratio || '3:4',
    card.image_style || 'editorial_photo',
    card.image_prompt || '',
    card.image_rel_path || '',
    card.image_url || '',
    card.image_provider_id || '',
    card.image_provider_name || '',
    card.image_model || '',
    Number(card.image_width || 0),
    Number(card.image_height || 0),
    Number(card.image_bytes || 0),
    ts,
    ts,
  )
  return { ...card, created_at: ts, updated_at: ts }
}

async function generateCardImageAsset({
  db,
  config,
  vault,
  fetchFn,
  cardId,
  prompt,
  aspectRatio,
  imageProviderId = '',
  imageModelId = '',
  executionContext = 'interactive',
  timeoutMs = 95000,
}) {
  const imgRes = await callAiImage({
    db,
    config,
    vault,
    fetchFn,
    providerId: imageProviderId,
    modelId: imageModelId,
    prompt,
    aspectRatio,
    executionContext,
    timeoutMs,
  })

  if (!imgRes.ok || !imgRes.buffer) {
    return {
      ok: false,
      blocked_by_auto_batch_guard: Boolean(imgRes.blocked_by_auto_batch_guard),
      reason: imgRes.reason || 'AI 生图暂不可用，已自动保留高清矢量排版卡',
      imageMeta: {
        image_rel_path: '',
        image_url: '',
        image_provider_id: imgRes.provider_id || imageProviderId || '',
        image_provider_name: imgRes.provider_name || '',
        image_model: imgRes.model || imageModelId || '',
        image_width: 0,
        image_height: 0,
        image_bytes: 0,
      },
    }
  }

  const saved = saveCardImageToDisk(config, cardId, imgRes)
  return {
    ok: true,
    blocked_by_auto_batch_guard: false,
    reason: '',
    engine: imgRes.engine,
    imageMeta: {
      image_rel_path: saved.imageRelPath,
      image_url: saved.imageUrl,
      image_provider_id: imgRes.provider_id || '',
      image_provider_name: imgRes.provider_name || '',
      image_model: imgRes.model || '',
      image_width: imgRes.width || 0,
      image_height: imgRes.height || 0,
      image_bytes: imgRes.bytes || 0,
    },
  }
}

export async function generateAtelierBatch(
  db,
  payload = {},
  { sseBus = null, config = null, vault = null, fetchFn = globalThis.fetch } = {},
) {
  const topic = String(payload.topic || '').trim()
  if (!topic) {
    throw new Error('EMPTY_TOPIC: 请提供图文主题 topic')
  }
  const count = Math.max(1, Math.min(8, Number(payload.count || 4)))
  const platformTarget = String(payload.platform_target || 'xiaohongshu').trim()
  const renderMode = normalizeRenderMode(payload.render_mode)
  const imageStyle = normalizeImageStyle(payload.image_style)
  const aspectRatio = normalizeAspectRatio(payload.aspect_ratio)
  const customImagePrompt = String(payload.custom_image_prompt || '').trim()
  const imageProviderId = String(payload.image_provider_id || '').trim()
  const imageModelId = String(payload.image_model_id || payload.image_model || '').trim()
  const skipImage = Boolean(payload.skip_image) || renderMode === 'template_card'

  const batchId = `batch_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
  const pilotCardId = `card_${batchId.slice(-6)}_01_${crypto.randomBytes(2).toString('hex')}`
  const settings = getAppSettings(db, config)
  const executionContext = payload.execution_context === 'auto_batch' ? 'auto_batch' : 'interactive'

  let customCopy = null
  let engine = 'local_template_engine'
  let providerId = ''
  let providerName = '本地模板引擎'
  let model = 'local-card-templates-v2'
  let aiGenerated = false
  let fallbackReason = ''

  const skipAi = Boolean(payload.skip_magpie || payload.skip_ai)

  if (renderMode === 'ai_pure') {
    if (!customImagePrompt && !skipAi && typeof fetchFn === 'function') {
      const pureBrief = await tryGeneratePureImageBriefWithAi({
        db,
        topic,
        seqs: [1],
        imageStyle,
        aspectRatio,
        config,
        vault,
        fetchFn,
        providerId: String(payload.provider_id || '').trim(),
        modelId: String(payload.model_id || payload.model_override || '').trim(),
        executionContext,
        timeoutMs: Number(payload.timeout_ms || 20000),
      })
      if (pureBrief.ok && pureBrief.bySeq.has(1)) {
        const item = pureBrief.bySeq.get(1)
        customCopy = {
          title: item.title,
          subtitle: item.subtitle,
          image_prompt: item.image_prompt,
        }
        engine = pureBrief.engine
        providerId = pureBrief.provider_id || ''
        providerName = pureBrief.provider_name || engine
        model = pureBrief.model
        aiGenerated = true
      }
    }
  } else if (!skipAi && typeof fetchFn === 'function') {
    const aiCopy = await tryGenerateSingleCardCopyWithAi({
      db,
      topic,
      platformTarget,
      seqIndex: 1,
      totalPlanned: count,
      imageStyle,
      config,
      vault,
      fetchFn,
      providerId: String(payload.provider_id || '').trim(),
      modelId: String(payload.model_id || payload.model_override || '').trim(),
      executionContext,
      timeoutMs: Number(payload.timeout_ms || 22000),
    })
    if (aiCopy.ok) {
      customCopy = aiCopy.copy
      engine = aiCopy.engine
      providerId = aiCopy.provider_id || ''
      providerName = aiCopy.provider_name || engine
      model = aiCopy.model
      aiGenerated = true
    } else {
      providerId = aiCopy.provider_id || ''
      fallbackReason = aiCopy.reason || '当前 AI 模型暂不可用，已使用高质量本地排版模板'
    }
  } else if (skipAi) {
    fallbackReason = '请求指定本地快速模板模式'
  }

  let finalImagePrompt = ''
  let imageMeta = null
  let imageGenerated = false
  let imageFallbackReason = ''
  let imageBlockedByGuard = false

  if (!skipImage) {
    finalImagePrompt = buildStyledImagePrompt({
      topic,
      customPrompt: customImagePrompt,
      aiPrompt: customCopy?.image_prompt || '',
      imageStyle,
      renderMode,
      aspectRatio,
      seqIndex: 1,
    })

    if (sseBus) {
      sseBus.emit('job_progress', {
        domain: 'atelier',
        batch_id: batchId,
        stage: 'generating_pilot_image',
        render_mode: renderMode,
        aspect_ratio: aspectRatio,
        image_style: imageStyle,
        generated_count: 0,
        total_planned: count,
        message: `正在调用 AI 生图引擎绘制第 1/${count} 张高清配图（${aspectRatio}）…`,
      })
    }

    const imgOutcome = await generateCardImageAsset({
      db,
      config,
      vault,
      fetchFn,
      cardId: pilotCardId,
      prompt: finalImagePrompt,
      aspectRatio,
      imageProviderId,
      imageModelId,
      executionContext,
      timeoutMs: Number(payload.image_timeout_ms || 95000),
    })
    imageMeta = imgOutcome.imageMeta
    imageGenerated = imgOutcome.ok
    imageBlockedByGuard = imgOutcome.blocked_by_auto_batch_guard
    if (!imgOutcome.ok) {
      imageFallbackReason = imgOutcome.reason
    } else if (renderMode === 'ai_pure' && !aiGenerated) {
      engine = imgOutcome.engine || 'ai_image_provider'
      aiGenerated = true
    }
  }

  // 强制 Gate 2 首篇试跑：先仅生成第 1 篇，等待主理人审批放行剩余篇数
  const pilotCard = buildSingleCard({
    cardId: pilotCardId,
    batchId,
    seqIndex: 1,
    totalPlanned: count,
    topic,
    platformTarget,
    gate2Status: count > 1 ? 'pending_approval' : 'approved',
    status: count > 1 ? 'pilot_ready' : 'generated',
    customCopy,
    engine,
    brandSignature: settings.brand_signature,
    renderMode,
    aspectRatio,
    imageStyle,
    imagePrompt: finalImagePrompt,
    imageMeta,
  })
  const savedPilot = insertCard(db, pilotCard)

  if (sseBus) {
    sseBus.emit('job_progress', {
      domain: 'atelier',
      batch_id: batchId,
      stage: 'gate2_pilot_ready',
      render_mode: renderMode,
      aspect_ratio: aspectRatio,
      image_style: imageStyle,
      generated_count: 1,
      total_planned: count,
      awaiting_gate2: count > 1,
      engine,
      provider_id: providerId,
      provider_name: providerName,
      model,
      ai_generated: aiGenerated,
      image_generated: imageGenerated,
      image_url: savedPilot.image_url,
      image_provider_name: savedPilot.image_provider_name,
      image_model: savedPilot.image_model,
      message: count > 1
        ? `首篇试跑卡已生成（1/${count}${imageGenerated ? ' · AI 真生图就绪' : ''}），等待你预览满意后一键批准批产剩余 ${count - 1} 张`
        : `单篇 ${aspectRatio} 图文卡已生成完成`,
    })
  }

  return {
    batch_id: batchId,
    topic,
    platform_target: platformTarget,
    render_mode: renderMode,
    aspect_ratio: aspectRatio,
    image_style: imageStyle,
    image_style_label: IMAGE_STYLE_PRESETS[imageStyle]?.label || imageStyle,
    total_planned: count,
    generated_count: 1,
    remaining_count: Math.max(0, count - 1),
    gate2_required: count > 1,
    gate2_status: count > 1 ? 'pending_approval' : 'approved',
    engine,
    provider_id: providerId,
    provider_name: providerName,
    model,
    ai_generated: aiGenerated,
    fallback_reason: fallbackReason,
    image_generated: imageGenerated,
    image_fallback_reason: imageFallbackReason,
    image_blocked_by_auto_batch_guard: imageBlockedByGuard,
    image_provider_id: savedPilot.image_provider_id,
    image_provider_name: savedPilot.image_provider_name,
    image_model: savedPilot.image_model,
    allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
    pilot_card: savedPilot,
    cards: [savedPilot],
  }
}

async function runRemainingBatchGeneration({
  db,
  pilotRow,
  remainingSeqs,
  payload,
  settings,
  renderMode,
  aspectRatio,
  imageStyle,
  imageProviderId,
  imageModelId,
  customImagePrompt,
  skipImage,
  executionContext,
  sseBus,
  config,
  vault,
  fetchFn,
  jobState,
  emitStagePulseOnDone = false,
}) {
  let batchCopies = new Map()
  let engine = 'local_template_engine'
  let providerId = ''
  let providerName = '本地模板引擎'
  let model = 'local-card-templates-v2'
  let aiGenerated = false
  let fallbackReason = ''

  const skipAi = Boolean(payload.skip_magpie || payload.skip_ai)
  if (remainingSeqs.length > 0 && !skipAi && typeof fetchFn === 'function') {
    if (renderMode === 'ai_pure') {
      if (!customImagePrompt) {
        const pureBatch = await tryGeneratePureImageBriefWithAi({
          db,
          topic: pilotRow.topic,
          seqs: remainingSeqs,
          imageStyle,
          aspectRatio,
          config,
          vault,
          fetchFn,
          providerId: String(payload.provider_id || '').trim(),
          modelId: String(payload.model_id || payload.model_override || '').trim(),
          executionContext,
          timeoutMs: Number(payload.timeout_ms || 30000),
        })
        if (pureBatch.ok) {
          batchCopies = pureBatch.bySeq
          engine = pureBatch.engine
          providerId = pureBatch.provider_id || ''
          providerName = pureBatch.provider_name || engine
          model = pureBatch.model
          aiGenerated = true
        }
      }
    } else {
      const aiBatch = await tryGenerateBatchRemainingCardsWithAi({
        db,
        topic: pilotRow.topic,
        platformTarget: pilotRow.platform_target,
        pilotTitle: pilotRow.title,
        remainingSeqs,
        totalPlanned: pilotRow.total_planned,
        imageStyle,
        config,
        vault,
        fetchFn,
        providerId: String(payload.provider_id || '').trim(),
        modelId: String(payload.model_id || payload.model_override || '').trim(),
        executionContext,
        timeoutMs: Number(payload.timeout_ms || 38000),
      })
      if (aiBatch.ok) {
        batchCopies = aiBatch.copiesBySeq
        engine = aiBatch.engine
        providerId = aiBatch.provider_id || ''
        providerName = aiBatch.provider_name || engine
        model = aiBatch.model
        aiGenerated = true
      } else {
        providerId = aiBatch.provider_id || ''
        fallbackReason = aiBatch.reason || 'AI 批量定制暂不可用，已切换主题融合模板'
      }
    }
  } else if (skipAi) {
    fallbackReason = '请求指定本地快速模板模式'
  }

  if (jobState) {
    jobState.engine = engine
    jobState.provider_id = providerId
    jobState.provider_name = providerName
    jobState.model = model
    jobState.ai_generated = aiGenerated
    jobState.fallback_reason = fallbackReason
    jobState.updated_at = nowIso()
  }

  const newlyGenerated = []
  let imageGeneratedCount = 0
  let lastImageFallbackReason = ''
  let lastImageProviderId = imageProviderId
  let lastImageProviderName = pilotRow.image_provider_name || ''
  let lastImageModel = imageModelId
  let generatedCountSoFar = Math.max(1, pilotRow.total_planned - remainingSeqs.length)

  // 2 路受控并发生成剩余卡片，兼顾速度与上游生图服务稳定
  const concurrency = Math.min(2, Math.max(1, remainingSeqs.length))
  let nextIdx = 0

  async function runWorker() {
    while (nextIdx < remainingSeqs.length) {
      const myIdx = nextIdx
      nextIdx += 1
      const seq = remainingSeqs[myIdx]
      const customCopy = batchCopies.get(seq) || null
      const cardId = `card_${pilotRow.batch_id.slice(-6)}_${String(seq).padStart(2, '0')}_${crypto.randomBytes(2).toString('hex')}`

      let finalImagePrompt = ''
      let imageMeta = null
      let cardImageOk = false

      if (!skipImage) {
        finalImagePrompt = buildStyledImagePrompt({
          topic: pilotRow.topic,
          customPrompt: customImagePrompt,
          aiPrompt: customCopy?.image_prompt || '',
          imageStyle,
          renderMode,
          aspectRatio,
          seqIndex: seq,
        })

        if (sseBus) {
          const pct = Math.round((generatedCountSoFar / Math.max(1, pilotRow.total_planned)) * 90)
          sseBus.emit('job_progress', {
            domain: 'atelier',
            batch_id: pilotRow.batch_id,
            stage: 'generating_batch_image',
            current_seq: seq,
            generated_count: generatedCountSoFar,
            total_planned: pilotRow.total_planned,
            render_mode: renderMode,
            aspect_ratio: aspectRatio,
            message: `正在绘制第 ${seq}/${pilotRow.total_planned} 张 AI 配图…`,
          })
          sseBus.emit('stage_pulse', {
            stage: 'creating',
            label: `正在绘制第 ${seq}/${pilotRow.total_planned} 张 AI 配图…`,
            progress: Math.max(25, Math.min(92, pct)),
            platform: pilotRow.platform_target || 'xiaohongshu',
            intensity: 0.88,
          })
        }

        const imgOutcome = await generateCardImageAsset({
          db,
          config,
          vault,
          fetchFn,
          cardId,
          prompt: finalImagePrompt,
          aspectRatio,
          imageProviderId,
          imageModelId,
          executionContext,
          timeoutMs: Number(payload.image_timeout_ms || 95000),
        })
        imageMeta = imgOutcome.imageMeta
        cardImageOk = imgOutcome.ok
        if (imgOutcome.ok) {
          imageGeneratedCount += 1
          lastImageProviderId = imageMeta.image_provider_id || lastImageProviderId
          lastImageProviderName = imageMeta.image_provider_name || lastImageProviderName
          lastImageModel = imageMeta.image_model || lastImageModel
          if (renderMode === 'ai_pure' && !aiGenerated) {
            engine = imgOutcome.engine || 'ai_image_provider'
            aiGenerated = true
          }
        } else {
          lastImageFallbackReason = imgOutcome.reason
        }
      }

      // 如果批次在后台生图期间已被删除，安全清理刚落盘的图片并退出当前卡片
      const batchStillAlive = Number(
        db.prepare('SELECT COUNT(*) AS c FROM atelier_cards WHERE batch_id = ?').get(pilotRow.batch_id)?.c || 0,
      ) > 0
      if (!batchStillAlive) {
        if (imageMeta?.image_rel_path) {
          safeRemoveCardImageFile(config, imageMeta.image_rel_path)
        }
        return
      }

      const card = buildSingleCard({
        cardId,
        batchId: pilotRow.batch_id,
        seqIndex: seq,
        totalPlanned: pilotRow.total_planned,
        topic: pilotRow.topic,
        platformTarget: pilotRow.platform_target,
        gate2Status: 'approved',
        status: 'generated',
        customCopy,
        engine: customCopy ? engine : (cardImageOk ? 'ai_image_provider' : 'local_template_engine'),
        brandSignature: settings.brand_signature,
        renderMode,
        aspectRatio,
        imageStyle,
        imagePrompt: finalImagePrompt,
        imageMeta,
      })
      const savedCard = insertCard(db, card)
      newlyGenerated.push(savedCard)
      generatedCountSoFar += 1

      if (jobState) {
        jobState.generated_count = generatedCountSoFar
        jobState.remaining_count = Math.max(0, pilotRow.total_planned - generatedCountSoFar)
        jobState.image_generated_count = imageGeneratedCount
        jobState.image_fallback_reason = lastImageFallbackReason
        jobState.image_provider_id = lastImageProviderId
        jobState.image_provider_name = lastImageProviderName
        jobState.image_model = lastImageModel
        jobState.updated_at = nowIso()
      }

      if (sseBus) {
        sseBus.emit('job_progress', {
          domain: 'atelier',
          batch_id: pilotRow.batch_id,
          stage: 'batch_card_ready',
          current_seq: seq,
          card_id: savedCard.id,
          card: savedCard,
          image_generated: cardImageOk,
          image_url: savedCard.image_url,
          generated_count: generatedCountSoFar,
          total_planned: pilotRow.total_planned,
          message: cardImageOk
            ? `第 ${seq}/${pilotRow.total_planned} 张 AI 配图绘制完成`
            : `第 ${seq}/${pilotRow.total_planned} 张已生成（保留高清矢量模板）`,
        })
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()))

  const allCards = listAtelierCards(db, { batchId: pilotRow.batch_id }).cards
  if (jobState) {
    jobState.status = 'completed'
    jobState.generated_count = allCards.length
    jobState.remaining_count = Math.max(0, pilotRow.total_planned - allCards.length)
    jobState.image_generated_count = allCards.filter((c) => c.image_generated).length
    jobState.engine = engine
    jobState.provider_id = providerId
    jobState.provider_name = providerName
    jobState.model = model
    jobState.ai_generated = aiGenerated
    jobState.fallback_reason = fallbackReason
    jobState.image_fallback_reason = lastImageFallbackReason
    jobState.finished_at = nowIso()
    jobState.updated_at = jobState.finished_at
  }

  if (sseBus) {
    sseBus.emit('job_progress', {
      domain: 'atelier',
      batch_id: pilotRow.batch_id,
      stage: 'gate2_approved_batch_done',
      render_mode: renderMode,
      aspect_ratio: aspectRatio,
      image_style: imageStyle,
      generated_count: allCards.length,
      image_generated_count: allCards.filter((c) => c.image_generated).length,
      total_planned: pilotRow.total_planned,
      engine,
      provider_id: providerId,
      provider_name: providerName,
      model,
      ai_generated: aiGenerated,
      message: `首篇已确认，整套 ${allCards.length}/${pilotRow.total_planned} 张差异化 ${aspectRatio} 图文卡全部生成完成`,
    })
    if (emitStagePulseOnDone) {
      sseBus.emit('stage_pulse', {
        stage: 'done',
        label: `整套 ${allCards.length} 张图文卡全部就绪`,
        progress: 100,
        platform: pilotRow.platform_target || 'xiaohongshu',
        intensity: 0.92,
      })
    }
  }

  return {
    batch_id: pilotRow.batch_id,
    approved: true,
    gate2_status: 'approved',
    status: 'completed',
    render_mode: renderMode,
    aspect_ratio: aspectRatio,
    image_style: imageStyle,
    generated_now: newlyGenerated.length,
    total_generated: allCards.length,
    total_planned: pilotRow.total_planned,
    remaining_count: Math.max(0, pilotRow.total_planned - allCards.length),
    engine,
    provider_id: providerId,
    provider_name: providerName,
    model,
    ai_generated: aiGenerated,
    fallback_reason: fallbackReason,
    image_generated: imageGeneratedCount > 0,
    image_generated_count: imageGeneratedCount,
    image_fallback_reason: lastImageFallbackReason,
    image_provider_id: lastImageProviderId,
    image_provider_name: lastImageProviderName,
    image_model: lastImageModel,
    cards: allCards,
    allow_paid_fallback: false,
  }
}

export async function approveAtelierGate2(
  db,
  payload = {},
  { sseBus = null, config = null, vault = null, fetchFn = globalThis.fetch } = {},
) {
  const batchId = String(payload.batch_id || '').trim()
  const approve = payload.approve !== false
  const isAsyncMode = payload.async === true
  const settings = getAppSettings(db, config)
  const executionContext = payload.execution_context === 'auto_batch' ? 'auto_batch' : 'interactive'

  let pilotRow = null
  if (batchId) {
    pilotRow = db.prepare(`
      SELECT * FROM atelier_cards WHERE batch_id = ? AND seq_index = 1 LIMIT 1
    `).get(batchId)
  } else {
    pilotRow = db.prepare(`
      SELECT * FROM atelier_cards WHERE gate2_status = 'pending_approval' ORDER BY created_at DESC LIMIT 1
    `).get()
  }

  if (!pilotRow) {
    const err = new Error('BATCH_NOT_FOUND: 未找到待确认的首篇图文批次')
    err.statusCode = 404
    err.code = 'BATCH_NOT_FOUND'
    throw err
  }

  const ts = nowIso()
  if (!approve) {
    db.prepare(`
      UPDATE atelier_cards SET gate2_status = 'rejected', status = 'revision_needed', updated_at = ?
      WHERE batch_id = ?
    `).run(ts, pilotRow.batch_id)

    return {
      batch_id: pilotRow.batch_id,
      approved: false,
      gate2_status: 'rejected',
      generated_now: 0,
      cards: listAtelierCards(db, { batchId: pilotRow.batch_id }).cards,
      allow_paid_fallback: false,
    }
  }

  // 自动继承首篇试跑卡的生图配置，也允许本次批准请求覆盖
  const renderMode = payload.render_mode
    ? normalizeRenderMode(payload.render_mode)
    : normalizeRenderMode(pilotRow.render_mode || 'template_card')
  const aspectRatio = payload.aspect_ratio
    ? normalizeAspectRatio(payload.aspect_ratio)
    : normalizeAspectRatio(pilotRow.aspect_ratio || '3:4')
  const imageStyle = payload.image_style
    ? normalizeImageStyle(payload.image_style)
    : normalizeImageStyle(pilotRow.image_style || 'editorial_photo')
  const imageProviderId = String(
    payload.image_provider_id !== undefined ? payload.image_provider_id : (pilotRow.image_provider_id || ''),
  ).trim()
  const imageModelId = String(
    payload.image_model_id !== undefined
      ? payload.image_model_id
      : (payload.image_model !== undefined ? payload.image_model : (pilotRow.image_model || '')),
  ).trim()
  const customImagePrompt = String(payload.custom_image_prompt || '').trim()
  const skipImage = Boolean(payload.skip_image) || renderMode === 'template_card'

  db.prepare(`
    UPDATE atelier_cards SET gate2_status = 'approved', status = 'generated', updated_at = ?
    WHERE batch_id = ?
  `).run(ts, pilotRow.batch_id)

  const existingSeqs = new Set(
    db.prepare('SELECT seq_index FROM atelier_cards WHERE batch_id = ?')
      .all(pilotRow.batch_id)
      .map((r) => r.seq_index),
  )

  const remainingSeqs = []
  for (let seq = 2; seq <= pilotRow.total_planned; seq += 1) {
    if (!existingSeqs.has(seq)) remainingSeqs.push(seq)
  }

  const jobsMap = getBatchJobsMap(db)

  if (isAsyncMode) {
    const existingJob = jobsMap.get(pilotRow.batch_id)
    if (existingJob && existingJob.status === 'running') {
      return {
        ok: true,
        async_job: true,
        batch_id: pilotRow.batch_id,
        approved: true,
        gate2_status: 'approved',
        status: 'running',
        total_planned: pilotRow.total_planned,
        generated_count: existingJob.generated_count,
        remaining_count: existingJob.remaining_count,
        render_mode: renderMode,
        aspect_ratio: aspectRatio,
        image_style: imageStyle,
        cards: listAtelierCards(db, { batchId: pilotRow.batch_id }).cards,
        allow_paid_fallback: false,
      }
    }

    if (remainingSeqs.length === 0) {
      const allCards = listAtelierCards(db, { batchId: pilotRow.batch_id }).cards
      const doneState = {
        batch_id: pilotRow.batch_id,
        status: 'completed',
        total_planned: pilotRow.total_planned,
        generated_count: allCards.length,
        remaining_count: 0,
        render_mode: renderMode,
        aspect_ratio: aspectRatio,
        image_style: imageStyle,
        image_generated_count: allCards.filter((c) => c.image_generated).length,
        error_message: '',
        started_at: ts,
        finished_at: ts,
        updated_at: ts,
      }
      jobsMap.set(pilotRow.batch_id, doneState)
      return {
        ok: true,
        async_job: true,
        batch_id: pilotRow.batch_id,
        approved: true,
        gate2_status: 'approved',
        status: 'completed',
        total_planned: pilotRow.total_planned,
        generated_count: allCards.length,
        remaining_count: 0,
        render_mode: renderMode,
        aspect_ratio: aspectRatio,
        image_style: imageStyle,
        cards: allCards,
        allow_paid_fallback: false,
      }
    }

    const jobState = {
      batch_id: pilotRow.batch_id,
      status: 'running',
      total_planned: pilotRow.total_planned,
      generated_count: existingSeqs.size,
      remaining_count: remainingSeqs.length,
      render_mode: renderMode,
      aspect_ratio: aspectRatio,
      image_style: imageStyle,
      engine: pilotRow.engine || 'local_template_engine',
      provider_id: '',
      provider_name: '',
      model: '',
      ai_generated: false,
      fallback_reason: '',
      image_generated_count: 0,
      image_fallback_reason: '',
      image_provider_id: imageProviderId,
      image_provider_name: pilotRow.image_provider_name || '',
      image_model: imageModelId,
      error_message: '',
      started_at: ts,
      finished_at: '',
      updated_at: ts,
    }
    jobsMap.set(pilotRow.batch_id, jobState)

    // 异步后台执行，绝不阻塞 HTTP 请求，失败记录明确错误态并推送 SSE
    Promise.resolve()
      .then(() =>
        runRemainingBatchGeneration({
          db,
          pilotRow,
          remainingSeqs,
          payload,
          settings,
          renderMode,
          aspectRatio,
          imageStyle,
          imageProviderId,
          imageModelId,
          customImagePrompt,
          skipImage,
          executionContext,
          sseBus,
          config,
          vault,
          fetchFn,
          jobState,
          emitStagePulseOnDone: true,
        }),
      )
      .catch((err) => {
        const errMsg = err?.message || String(err)
        jobState.status = 'failed'
        jobState.error_message = errMsg
        jobState.finished_at = nowIso()
        jobState.updated_at = jobState.finished_at
        if (sseBus) {
          sseBus.emit('job_progress', {
            domain: 'atelier',
            batch_id: pilotRow.batch_id,
            stage: 'gate2_batch_failed',
            status: 'failed',
            error_message: errMsg,
            generated_count: jobState.generated_count,
            total_planned: pilotRow.total_planned,
            message: `后台批产遇到异常：${errMsg}`,
          })
          sseBus.emit('stage_pulse', {
            stage: 'done',
            label: '后台批产部分中断，请检查模型配置后重试',
            progress: 100,
            platform: pilotRow.platform_target || 'xiaohongshu',
            intensity: 0.7,
          })
        }
      })

    return {
      ok: true,
      async_job: true,
      batch_id: pilotRow.batch_id,
      approved: true,
      gate2_status: 'approved',
      status: 'running',
      total_planned: pilotRow.total_planned,
      generated_count: existingSeqs.size,
      remaining_count: remainingSeqs.length,
      render_mode: renderMode,
      aspect_ratio: aspectRatio,
      image_style: imageStyle,
      cards: listAtelierCards(db, { batchId: pilotRow.batch_id }).cards,
      allow_paid_fallback: false,
    }
  }

  const syncState = {
    batch_id: pilotRow.batch_id,
    status: 'running',
    total_planned: pilotRow.total_planned,
    generated_count: existingSeqs.size,
    remaining_count: remainingSeqs.length,
    render_mode: renderMode,
    aspect_ratio: aspectRatio,
    image_style: imageStyle,
    error_message: '',
    started_at: ts,
    finished_at: '',
    updated_at: ts,
  }
  jobsMap.set(pilotRow.batch_id, syncState)

  return runRemainingBatchGeneration({
    db,
    pilotRow,
    remainingSeqs,
    payload,
    settings,
    renderMode,
    aspectRatio,
    imageStyle,
    imageProviderId,
    imageModelId,
    customImagePrompt,
    skipImage,
    executionContext,
    sseBus,
    config,
    vault,
    fetchFn,
    jobState: syncState,
    emitStagePulseOnDone: false,
  })
}

export function getAtelierBatchStatus(db, batchId) {
  const cleanId = String(batchId || '').trim()
  if (!cleanId) {
    const err = new Error('INVALID_BATCH_ID: batch_id 不能为空')
    err.statusCode = 400
    err.code = 'INVALID_BATCH_ID'
    throw err
  }
  const rows = db.prepare(`
    SELECT * FROM atelier_cards WHERE batch_id = ? ORDER BY seq_index ASC
  `).all(cleanId)
  const jobState = getBatchJobsMap(db).get(cleanId) || null

  if (rows.length === 0 && !jobState) {
    const err = new Error('BATCH_NOT_FOUND: 未找到对应图文批次')
    err.statusCode = 404
    err.code = 'BATCH_NOT_FOUND'
    throw err
  }

  const cards = rows.map(formatCardRow)
  const first = cards[0] || null
  const totalPlanned = Math.max(cards.length, Number(first?.total_planned || jobState?.total_planned || 0))
  const generatedCount = cards.length
  const remainingCount = Math.max(0, totalPlanned - generatedCount)
  const gate2Status = first?.gate2_status || (jobState?.status === 'running' ? 'approved' : 'approved')

  let status = 'completed'
  if (jobState?.status === 'running') {
    status = 'running'
  } else if (jobState?.status === 'failed') {
    status = 'failed'
  } else if (gate2Status === 'rejected') {
    status = 'rejected'
  } else if (gate2Status === 'pending_approval') {
    status = 'pending_approval'
  } else if (remainingCount > 0) {
    status = 'approved'
  }

  const progressPct = totalPlanned > 0 ? Math.min(100, Math.round((generatedCount / totalPlanned) * 100)) : 100

  return {
    batch_id: cleanId,
    status,
    gate2_status: gate2Status,
    topic: first?.topic || '',
    platform_target: first?.platform_target || 'xiaohongshu',
    render_mode: first?.render_mode || jobState?.render_mode || 'template_card',
    aspect_ratio: first?.aspect_ratio || jobState?.aspect_ratio || '3:4',
    image_style: first?.image_style || jobState?.image_style || 'editorial_photo',
    total_planned: totalPlanned,
    generated_count: generatedCount,
    remaining_count: remainingCount,
    progress_pct: progressPct,
    image_generated_count: cards.filter((c) => c.image_generated).length,
    engine: jobState?.engine || first?.engine || 'local_template_engine',
    provider_id: jobState?.provider_id || '',
    provider_name: jobState?.provider_name || '',
    model: jobState?.model || '',
    ai_generated: Boolean(jobState?.ai_generated),
    fallback_reason: jobState?.fallback_reason || '',
    image_fallback_reason: jobState?.image_fallback_reason || '',
    error_message: jobState?.error_message || '',
    started_at: jobState?.started_at || first?.created_at || '',
    finished_at: jobState?.finished_at || '',
    cards,
    allow_paid_fallback: false,
  }
}

export function deleteAtelierCard(db, cardId, { config = null } = {}) {
  const cleanId = String(cardId || '').trim()
  if (!cleanId) {
    return { deleted: false, id: '', removed_file: false }
  }
  const row = db.prepare('SELECT id, batch_id, image_rel_path FROM atelier_cards WHERE id = ?').get(cleanId)
  if (!row) {
    return { deleted: false, id: cleanId, removed_file: false }
  }
  const info = db.prepare('DELETE FROM atelier_cards WHERE id = ?').run(cleanId)
  let removedFile = false
  if (info.changes > 0 && row.image_rel_path) {
    const stillUsed = Number(
      db.prepare('SELECT COUNT(*) AS c FROM atelier_cards WHERE image_rel_path = ?').get(row.image_rel_path)?.c || 0,
    )
    if (stillUsed === 0) {
      removedFile = safeRemoveCardImageFile(config, row.image_rel_path)
    }
  }
  // 若该批次所有卡片均已清空，顺手释放批次内存态
  const remainInBatch = Number(
    db.prepare('SELECT COUNT(*) AS c FROM atelier_cards WHERE batch_id = ?').get(row.batch_id)?.c || 0,
  )
  if (remainInBatch === 0) {
    getBatchJobsMap(db).delete(row.batch_id)
  }
  return {
    deleted: info.changes > 0,
    id: cleanId,
    batch_id: row.batch_id,
    removed_file: removedFile,
  }
}

export function deleteAtelierBatch(db, batchId, { config = null } = {}) {
  const cleanId = String(batchId || '').trim()
  if (!cleanId) {
    return { deleted: false, batch_id: '', deleted_count: 0, removed_files_count: 0 }
  }
  const rows = db.prepare('SELECT id, image_rel_path FROM atelier_cards WHERE batch_id = ?').all(cleanId)
  if (rows.length === 0) {
    getBatchJobsMap(db).delete(cleanId)
    return { deleted: false, batch_id: cleanId, deleted_count: 0, removed_files_count: 0 }
  }
  const info = db.prepare('DELETE FROM atelier_cards WHERE batch_id = ?').run(cleanId)
  getBatchJobsMap(db).delete(cleanId)
  let removedFilesCount = 0
  const relPaths = new Set(rows.map((r) => String(r.image_rel_path || '').trim()).filter(Boolean))
  for (const rel of relPaths) {
    const stillUsed = Number(
      db.prepare('SELECT COUNT(*) AS c FROM atelier_cards WHERE image_rel_path = ?').get(rel)?.c || 0,
    )
    if (stillUsed === 0 && safeRemoveCardImageFile(config, rel)) {
      removedFilesCount += 1
    }
  }
  return {
    deleted: info.changes > 0,
    batch_id: cleanId,
    deleted_count: info.changes,
    removed_files_count: removedFilesCount,
  }
}

export function listAtelierCards(db, { batchId = '', limit = 40 } = {}) {
  const rows = batchId
    ? db.prepare(`
        SELECT * FROM atelier_cards WHERE batch_id = ? ORDER BY seq_index ASC
      `).all(batchId)
    : db.prepare(`
        SELECT * FROM atelier_cards ORDER BY created_at DESC, seq_index ASC LIMIT ?
      `).all(Math.max(1, Math.min(100, Number(limit || 40))))

  const cards = rows.map(formatCardRow)
  const pendingBatches = []
  const seen = new Set()
  for (const c of cards) {
    if (c.gate2_status === 'pending_approval' && !seen.has(c.batch_id)) {
      seen.add(c.batch_id)
      pendingBatches.push({
        batch_id: c.batch_id,
        topic: c.topic,
        total_planned: c.total_planned,
        pilot_card_id: c.id,
        render_mode: c.render_mode,
        aspect_ratio: c.aspect_ratio,
        image_style: c.image_style,
        created_at: c.created_at,
      })
    }
  }

  return {
    total: cards.length,
    pending_gate2_batches: pendingBatches,
    cards,
    allow_paid_fallback: false,
  }
}
