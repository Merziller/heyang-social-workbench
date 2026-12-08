/**
 * 禾杨推流工坊 · 原生高精度 SVG 可视化图表
 * 零第三方库 · 完美适配暗夜纸墨与暖宣编辑桌双境
 */

import { esc } from './ui.js'

export function renderRetentionCurveSvg(metric) {
  const curve = Array.isArray(metric?.traffic_curve) && metric.traffic_curve.length >= 2
    ? metric.traffic_curve
    : [
        { sec: 0, pct: 100 },
        { sec: 2, pct: Math.max(10, 100 - Number(metric?.drop_2s_rate || 34)) },
        { sec: 5, pct: Math.max(8, Number(metric?.stay_5s_rate || 48)) },
        { sec: 20, pct: 31 },
        { sec: 45, pct: Math.max(4, Number(metric?.completion_rate || 18)) },
      ]

  const W = 620
  const H = 236
  const padL = 44
  const padR = 22
  const padT = 22
  const padB = 34
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const maxSec = Math.max(10, ...curve.map((p) => Number(p.sec || 0)))
  const xOf = (sec) => padL + (Math.max(0, Number(sec)) / maxSec) * plotW
  const yOf = (pct) => padT + (1 - Math.max(0, Math.min(100, Number(pct))) / 100) * plotH

  const pts = curve.map((p) => ({
    sec: Number(p.sec || 0),
    pct: Number(p.pct || 0),
    x: Number(xOf(p.sec).toFixed(1)),
    y: Number(yOf(p.pct).toFixed(1)),
  }))

  // 构造平滑贝塞尔路径
  let linePath = `M ${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]
    const cur = pts[i]
    const cx = Number(((prev.x + cur.x) / 2).toFixed(1))
    linePath += ` C ${cx} ${prev.y}, ${cx} ${cur.y}, ${cur.x} ${cur.y}`
  }

  const areaPath = `${linePath} L ${pts[pts.length - 1].x} ${(padT + plotH).toFixed(1)} L ${pts[0].x} ${(padT + plotH).toFixed(1)} Z`

  // 水平网格线
  const yTicks = [100, 75, 50, 25, 0]
  const gridHtml = yTicks
    .map((val) => {
      const y = yOf(val).toFixed(1)
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--border)" stroke-width="1" />
        <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="var(--ink-muted)" font-size="11">${val}%</text>
      `
    })
    .join('')

  // 2秒 & 5秒关键红线标尺（上下错位摆放，彻底杜绝与曲线节点百分比文字重叠）
  const x2 = xOf(2).toFixed(1)
  const x5 = xOf(5).toFixed(1)
  const markersHtml = `
    <line x1="${x2}" y1="${padT}" x2="${x2}" y2="${padT + plotH}" stroke="var(--warn)" stroke-opacity="0.52" stroke-dasharray="3 4" stroke-width="1.2" />
    <text x="${Number(x2) + 4}" y="${padT - 6}" fill="var(--warn)" font-size="10.5" font-weight="600">2s 留人线</text>
    <line x1="${x5}" y1="${padT}" x2="${x5}" y2="${padT + plotH}" stroke="var(--bronze)" stroke-opacity="0.52" stroke-dasharray="3 4" stroke-width="1.2" />
    <text x="${Number(x5) + 5}" y="${padT + plotH - 8}" fill="var(--bronze)" font-size="10.5" font-weight="600">5s 承接线</text>
  `

  // 节点与数值标签
  const nodesHtml = pts
    .map((p, idx) => {
      const showLabel = idx === 1 || idx === 2 || idx === pts.length - 1
      const labelY = p.y > padT + 22 ? p.y - 10 : p.y + 18
      return `
        <circle cx="${p.x}" cy="${p.y}" r="${showLabel ? 4.2 : 3}" fill="var(--bg-surface)" stroke="var(--accent)" stroke-width="2" />
        ${showLabel ? `<text x="${p.x}" y="${labelY}" text-anchor="middle" fill="var(--ink-primary)" font-size="11" font-weight="600">${p.pct.toFixed(0)}%</text>` : ''}
        <text x="${p.x}" y="${H - 10}" text-anchor="middle" fill="var(--ink-muted)" font-size="11">${p.sec}s</text>
      `
    })
    .join('')

  return `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="观众逐秒留存衰减曲线">
      <defs>
        <linearGradient id="luminaCurveGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.28" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridHtml}
      ${markersHtml}
      <path d="${areaPath}" fill="url(#luminaCurveGrad)" />
      <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" />
      ${nodesHtml}
    </svg>
  `
}

export function renderTrafficPoolsSvg(trafficPools = []) {
  const buckets = Array.isArray(trafficPools) && trafficPools.length > 0
    ? trafficPools
    : [
        { label: '500 基础池', count: 0 },
        { label: '3,000 次级池', count: 0 },
        { label: '10,000 放大池', count: 0 },
        { label: '10W+ 爆款池', count: 0 },
      ]

  const maxCount = Math.max(1, ...buckets.map((b) => Number(b.count || 0)))
  const W = 380
  const H = 236
  const rowH = 44
  const startY = 26
  const barX = 112
  const maxBarW = 212

  const rowsHtml = buckets
    .map((b, idx) => {
      const y = startY + idx * rowH
      const count = Number(b.count || 0)
      const barW = count > 0 ? Math.max(10, (count / maxCount) * maxBarW) : 0
      const fillColor = idx === 3 ? 'var(--accent)' : idx === 2 ? 'var(--bronze)' : 'var(--ink-muted)'
      return `
        <g>
          <text x="4" y="${y + 18}" fill="var(--ink-secondary)" font-size="12.5" font-weight="600">${esc(b.label || b.pool)}</text>
          <rect x="${barX}" y="${y + 5}" width="${maxBarW}" height="18" rx="9" fill="var(--bg-inset)" stroke="var(--border)" stroke-width="1" />
          ${barW > 0 ? `<rect x="${barX}" y="${y + 5}" width="${barW.toFixed(1)}" height="18" rx="9" fill="${fillColor}" fill-opacity="${idx >= 2 ? 0.92 : 0.55}" />` : ''}
          <text x="${barX + maxBarW + 12}" y="${y + 19}" fill="var(--ink-primary)" font-size="13" font-weight="700">${count} 条</text>
        </g>
      `
    })
    .join('')

  return `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="抖音流量池阶梯分布">
      ${rowsHtml}
      <text x="4" y="${H - 12}" fill="var(--ink-muted)" font-size="11">提示：压低 2 秒跳出率至 35% 以内更易冲破 3,000 流量池</text>
    </svg>
  `
}
