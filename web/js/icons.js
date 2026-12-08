/**
 * 禾杨推流工坊 · 光影编辑室线性 SVG 图标系统 (V4)
 * 严格 Zero-Emoji · 统一 1.65px 几何线性笔触 · 品牌光圈随明暗主题自适应着色
 */

export const BRAND_APERTURE_SVG = `
<svg viewBox="0 0 36 36" width="34" height="34" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="2" y="2" width="32" height="32" rx="10" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.72" />
  <circle cx="18" cy="18" r="9.2" stroke="currentColor" stroke-width="1.65" />
  <path d="M18 8.8L22.6 15.8M26.4 14.3L19.4 18.8M23.5 25.4L18.4 19.6M12.6 25.4L16.2 18.6M9.6 14.3L17.4 15.6" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
  <circle cx="18" cy="18" r="2.7" fill="currentColor" />
</svg>
`.trim()

const ICON_PATHS = {
  studio: `<rect x="3.5" y="4" width="7.5" height="9" rx="1.8"/><rect x="13" y="4" width="7.5" height="5.5" rx="1.8"/><rect x="13" y="11.5" width="7.5" height="8.5" rx="1.8"/><rect x="3.5" y="15" width="7.5" height="5" rx="1.8"/>`,
  pulse: `<path d="M3 13h3.6l2.4-6.5 3.6 11 2.6-6.5H21"/><circle cx="18.5" cy="13" r="1.2" fill="currentColor" stroke="none"/>`,
  frame: `<rect x="4.5" y="3" width="15" height="18" rx="2.4"/><path d="M8 8.5h8M8 12.5h5.5"/><circle cx="15.2" cy="16" r="1.4"/>`,
  quill: `<path d="M19.5 4.5c-5.8.6-10.2 4.6-11.8 10.2L6 20l5.3-1.7c5.6-1.6 9.6-6 10.2-11.8l-2-2Z"/><path d="M9.5 14.5 4.5 19.5"/><path d="M11 9.5l3.5 3.5"/>`,
  cpu: `<rect x="6.5" y="6.5" width="11" height="11" rx="2.2"/><rect x="10" y="10" width="4" height="4" rx="0.8"/><path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>`,
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>`,
  moon: `<path d="M19.5 14.8A7.8 7.8 0 0 1 9.2 4.5a7.8 7.8 0 1 0 10.3 10.3Z"/>`,
  spark: `<path d="M12 3.2 14.1 9l5.7 2.1-5.7 2.1-2.1 5.6-2.1-5.6-5.7-2.1L9.9 9 12 3.2Z"/>`,
  close: `<path d="M6 6l12 12M18 6 6 18"/>`,
  trash: `<path d="M4.5 7h15M9 7V4.8a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V7M7.5 7l.7 12a1.4 1.4 0 0 0 1.4 1.3h4.8a1.4 1.4 0 0 0 1.4-1.3l.7-12"/>`,
  upload: `<path d="M12 15.5V4.5M7.8 8.7 12 4.5l4.2 4.2"/><path d="M4.5 16v2.2A1.8 1.8 0 0 0 6.3 20h11.4a1.8 1.8 0 0 0 1.8-1.8V16"/>`,
  download: `<path d="M12 4.5v11M7.8 11.3 12 15.5l4.2-4.2"/><path d="M4.5 16v2.2A1.8 1.8 0 0 0 6.3 20h11.4a1.8 1.8 0 0 0 1.8-1.8V16"/>`,
  copy: `<rect x="8.5" y="8.5" width="10.5" height="11" rx="2"/><path d="M6 15.5H5.5A1.8 1.8 0 0 1 3.7 13.7V5.8A1.8 1.8 0 0 1 5.5 4h7.8A1.8 1.8 0 0 1 15 5.8V6.5"/>`,
  arrowRight: `<path d="M5 12h14M13.5 6.5 19 12l-5.5 5.5"/>`,
  refresh: `<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9"/><path d="M19.5 4.5V9H15"/>`,
  chevronDown: `<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>`,
  check: `<path d="m5 12.5 4.5 4.5L19 7.5"/>`,
  shield: `<path d="M12 3.5 5.5 6.2v5.4c0 4.2 2.8 7.6 6.5 8.9 3.7-1.3 6.5-4.7 6.5-8.9V6.2L12 3.5Z"/><path d="m9.2 12.1 2 2 3.8-4"/>`,
  cloud: `<path d="M7.5 18.5h9.2a4.3 4.3 0 0 0 .8-8.5A5.8 5.8 0 0 0 6.2 8.4a3.9 3.9 0 0 0 1.3 10.1Z"/>`,
  send: `<path d="M20 4 10 14"/><path d="m20 4-6.5 16-3.5-6.5L3.5 10 20 4Z"/>`,
  zoom: `<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4M11 8.2v5.6M8.2 11h5.6"/>`,
  comment: `<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6.8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.4V15.8A2.5 2.5 0 0 1 5 13.3V6.5Z"/>`,
  key: `<circle cx="8.5" cy="12" r="3.5"/><path d="M12 12h8.5M17.5 12v3M20 12v2.2"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  scene: `<rect x="3.5" y="4.5" width="17" height="15" rx="2.4"/><circle cx="9" cy="9.5" r="1.5"/><path d="m4.5 17 4.6-4.5 3.4 3.2 2.8-2.6 4.2 3.9"/>`,
  search: `<circle cx="11" cy="11" r="6.5"/><path d="m16.2 16.2 4 4"/>`,
  sliders: `<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>`,
  wand: `<path d="m4.5 19.5 10-10"/><path d="m14.5 9.5 2.2-2.2a1.5 1.5 0 0 1 2.1 2.1l-2.2 2.2"/><path d="M9.5 4.5v2M14.5 3.5v1.6M4.5 9.5h2M19.5 14.5h-2"/>`,
  layers: `<path d="m12 3.8 8.2 4.4L12 12.6 3.8 8.2 12 3.8Z"/><path d="m3.8 12.2 8.2 4.4 8.2-4.4"/><path d="m3.8 16.2 8.2 4.4 8.2-4.4"/>`,
  external: `<path d="M14 5h5v5"/><path d="M10 14 19 5"/><path d="M18 13v5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 18V7.5A1.5 1.5 0 0 1 6.5 6h5"/>`,
  image: `<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.5" r="1.5"/><path d="m20.5 15.5-4.5-4.4a1.5 1.5 0 0 0-2.1 0L7 18"/>`,
  magazine: `<rect x="4" y="3.5" width="16" height="17" rx="2.4"/><path d="M7.5 7.5h9M7.5 15.5h5.5M7.5 18h8"/><rect x="7.5" y="10" width="9" height="3.5" rx="0.8"/>`,
  textCard: `<rect x="4" y="3.5" width="16" height="17" rx="2.4"/><path d="M8 8.5h8M8 12.5h8M8 16.5h5"/>`,
  link: `<path d="M10 13.5a4.5 4.5 0 0 0 6.4.4l2.2-2.2a4.5 4.5 0 0 0-6.4-6.4L10.8 6.7"/><path d="M14 10.5a4.5 4.5 0 0 0-6.4-.4l-2.2 2.2a4.5 4.5 0 0 0 6.4 6.4l1.4-1.4"/>`,
  user: `<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 19.5a6.5 6.5 0 0 1 13 0"/>`,
  book: `<path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v16.5H7a2.5 2.5 0 0 0-2.5 2V5.5Z"/><path d="M4.5 19.5A2.5 2.5 0 0 1 7 17h12.5"/>`,
  edit: `<path d="M15.5 5.5 18.5 8.5 8.5 18.5H5.5v-3L15.5 5.5Z"/><path d="m13.5 7.5 3 3"/>`,
}

export function iconSvg(name, size = 16) {
  const path = ICON_PATHS[name] || ICON_PATHS.spark
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}
