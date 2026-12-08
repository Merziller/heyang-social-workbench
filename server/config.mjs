/**
 * 禾杨推流工坊 (Heyang Social CLI Workbench) · 全局配置与安全不变量
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * 微信: Merziller | QQ: 1411574209 | 邮箱: k26789228@gmail.com
 * License: MIT
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const REPO_ROOT = path.resolve(__dirname, '..')
export const APP_VERSION = '1.0.0'
export const APP_NAME_ZH = '禾杨推流工坊'
export const APP_NAME_EN = 'Heyang Social CLI Workbench'
export const REPO_SLUG = 'Merziller/heyang-social-workbench'

export const BRAND_COPYRIGHT = Object.freeze({
  zh: 'Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）',
  author: 'Merziller（子墨）',
  studio: '绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘）',
  wechat: 'Merziller',
  qq: '1411574209',
  email: 'k26789228@gmail.com',
  license: 'MIT',
  github: 'https://github.com/Merziller/heyang-social-workbench',
  qqGroup: '1126222569',
})

/**
 * 不可覆写的硬核安全不变量（代码级冻结）
 */
export const SECURITY_INVARIANTS = Object.freeze({
  ALLOW_PAID_FALLBACK: false,
  SERVER_MODE: 'social_draft_only',
  SAFETY_LOCK: 'draft_only',
  ZHIHU_MAINTENANCE_START_HOUR: 0,
  ZHIHU_MAINTENANCE_END_HOUR: 7,
  YOUBAO_BACKFILL_WINDOW_HOURS: 2,
  DOUYIN_SESSION_TTL_HOURS: 24,
  DOUYIN_SESSION_WARN_HOURS: 2,
})

export function resolveConfig(overrides = {}) {
  const rootDir = path.resolve(overrides.rootDir || REPO_ROOT)
  const envDataDir = String(overrides.dataDir || process.env.SOCIAL_DATA_DIR || '').trim()
  const dataDir = envDataDir ? path.resolve(envDataDir) : path.join(rootDir, 'data')
  const webDir = path.resolve(overrides.webDir || path.join(rootDir, 'web'))
  const extensionDir = path.resolve(overrides.extensionDir || path.join(rootDir, 'extension'))

  const host = String(
    overrides.host || process.env.SOCIAL_HOST || process.env.HOST || '127.0.0.1',
  ).trim()
  const port = overrides.port !== undefined
    ? Number(overrides.port)
    : Number(process.env.SOCIAL_PORT || process.env.PORT || 43130)
  const mcpPort = overrides.mcpPort !== undefined
    ? Number(overrides.mcpPort)
    : Number(process.env.SOCIAL_MCP_PORT || process.env.MCP_PORT || 43131)

  const magpieBaseUrl = String(
    overrides.magpieBaseUrl || process.env.MAGPIE_BASE_URL || 'http://127.0.0.1:3425',
  ).replace(/\/+$/, '')

  const panWorkbenchUrl = String(
    overrides.panWorkbenchUrl || process.env.PAN_WORKBENCH_URL || 'http://127.0.0.1:43120',
  ).replace(/\/+$/, '')

  const soGuideUrl = String(
    overrides.soGuideUrl || process.env.SO_GUIDE_URL || 'https://so.heyangai.com',
  ).replace(/\/+$/, '')

  const accessToken = String(
    overrides.accessToken !== undefined
      ? overrides.accessToken
      : (process.env.SOCIAL_ACCESS_TOKEN || ''),
  ).trim()

  return {
    rootDir,
    dataDir,
    dbPath: path.join(dataDir, 'social-workbench.db'),
    vaultKeyPath: path.join(dataDir, '.vault.key'),
    webDir,
    extensionDir,
    host,
    port,
    mcpPort,
    magpieBaseUrl,
    magpieModel: String(overrides.magpieModel || process.env.MAGPIE_MODEL || '').trim(),
    panWorkbenchUrl,
    soGuideUrl,
    accessToken,
    // 恒定锁定，拒绝任何外部覆盖
    allowPaidFallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
    serverMode: SECURITY_INVARIANTS.SERVER_MODE,
    safetyLock: SECURITY_INVARIANTS.SAFETY_LOCK,
  }
}
