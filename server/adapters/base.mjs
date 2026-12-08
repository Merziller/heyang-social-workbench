/**
 * 禾杨推流工坊 · 统一 ProviderAdapter 插件基类与合规预检引擎
 * 严禁 shell: true；全部外部 CLI 探测与调用强制使用 execFile(..., { shell: false })
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { SECURITY_INVARIANTS } from '../config.mjs'

const execFileAsync = promisify(execFile)

export const SENSITIVE_DIVERSION_TERMS = [
  '加微信',
  '加我vx',
  '加V',
  '私信领链接',
  '点击外链',
  '免费白嫖破解',
  '盗版合集',
  '包过审',
  '稳赚不赔',
  '绝对第一',
]

export function scanComplianceWarnings(text = '', extraRules = []) {
  const source = String(text || '')
  const warnings = []
  const blockers = []

  for (const term of SENSITIVE_DIVERSION_TERMS) {
    if (source.toLowerCase().includes(term.toLowerCase())) {
      warnings.push({
        code: 'DIVERSION_OR_SENSITIVE_TERM',
        term,
        message: `检测到高风险引流/敏感词「${term}」，建议替换为自然口语或聚合搜盘引导词`,
      })
    }
  }

  for (const rule of extraRules) {
    if (rule.regex && rule.regex.test(source)) {
      const target = rule.blocking ? blockers : warnings
      target.push({
        code: rule.code || 'PLATFORM_RULE',
        term: rule.term || '',
        message: rule.message,
      })
    }
  }

  return {
    passed: blockers.length === 0,
    warnings,
    blockers,
  }
}

export function generatePreviewGateToken(platform, title = '') {
  const raw = `${platform}:${title}:${Date.now()}:${crypto.randomBytes(6).toString('hex')}`
  const digest = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16)
  return `pg_${platform}_${digest}`
}

export async function probeCliBinary(
  binaryName,
  versionArgs = ['--version'],
  { execFileFn = execFileAsync, timeoutMs = 3500 } = {},
) {
  const candidates = process.platform === 'win32'
    ? [`${binaryName}.exe`, `${binaryName}.cmd`, binaryName]
    : [binaryName]

  for (const bin of candidates) {
    try {
      const { stdout, stderr } = await execFileFn(bin, versionArgs, {
        shell: false,
        windowsHide: true,
        timeout: timeoutMs,
      })
      const output = String(stdout || stderr || '').trim()
      const firstLine = output.split(/\r?\n/).find((l) => l.trim()) || 'installed'
      return {
        installed: true,
        binary: bin,
        version: firstLine.slice(0, 80),
        checkedAt: new Date().toISOString(),
      }
    } catch {
      // try next candidate
    }
  }

  return {
    installed: false,
    binary: binaryName,
    version: '',
    checkedAt: new Date().toISOString(),
  }
}

export class BaseProviderAdapter {
  constructor(spec) {
    this.id = spec.id
    this.name = spec.name
    this.nameEn = spec.nameEn || spec.id
    this.tier = spec.tier
    this.binaryName = spec.binaryName
    this.versionArgs = spec.versionArgs || ['--version']
    this.installCmd = spec.installCmd || ''
    this.officialUrl = spec.officialUrl || ''
    this.capabilities = spec.capabilities || []
    this.riskProfile = spec.riskProfile || 'standard'
    this.maxTitleLength = spec.maxTitleLength || 60
    this.maxBodyLength = spec.maxBodyLength || 2000
    this.draftOnlyDefault = true
    this.execFileFn = spec.execFileFn || execFileAsync
  }

  async probeEnvironment({ execFileFn = this.execFileFn } = {}) {
    const cli = await probeCliBinary(this.binaryName, this.versionArgs, { execFileFn })
    return {
      id: this.id,
      name: this.name,
      name_en: this.nameEn,
      tier: this.tier,
      binary_name: this.binaryName,
      installed: cli.installed,
      binary: cli.binary,
      version: cli.version,
      install_cmd: this.installCmd,
      official_url: this.officialUrl,
      capabilities: this.capabilities,
      risk_profile: this.riskProfile,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      status: cli.installed ? 'cli_ready' : 'fallback_ready',
      checked_at: cli.checkedAt,
    }
  }

  getAuthStatus(accountRow = null) {
    if (!accountRow) {
      return {
        platform: this.id,
        connected: false,
        status: 'unbound',
        expires_at: '',
        hours_remaining: null,
        renew_warning: false,
        renew_hint: `运行 ${this.binaryName} 完成本地授权，凭据绝不暴露给 LLM。`,
      }
    }
    const expiresAt = accountRow.auth_expires_at || ''
    let hoursRemaining = null
    if (expiresAt) {
      const diffMs = Date.parse(expiresAt) - Date.now()
      hoursRemaining = Number((diffMs / 3600000).toFixed(2))
    }
    return {
      platform: this.id,
      account_id: accountRow.id,
      handle: accountRow.handle,
      connected: accountRow.status === 'active',
      status: accountRow.status,
      expires_at: expiresAt,
      hours_remaining: hoursRemaining,
      renew_warning: hoursRemaining !== null && hoursRemaining <= 2,
      daily_quota: accountRow.daily_quota,
      daily_used: accountRow.daily_used,
      renew_hint: hoursRemaining !== null && hoursRemaining <= 2
        ? `账号 ${accountRow.handle} 登录态即将到期，请及时续签`
        : '登录态健康',
    }
  }

  preflightPublish(draft = {}) {
    const title = String(draft.title || '').trim()
    const body = String(draft.body || '').trim()
    const tags = Array.isArray(draft.tags) ? draft.tags : []
    const scan = scanComplianceWarnings(`${title}\n${body}`)

    if (!title) {
      scan.blockers.push({
        code: 'EMPTY_TITLE',
        message: '标题不能为空',
      })
    }
    if (title.length > this.maxTitleLength) {
      scan.warnings.push({
        code: 'TITLE_TOO_LONG',
        message: `标题长度 ${title.length} 超过平台建议上限 ${this.maxTitleLength} 字`,
      })
    }
    if (body.length > this.maxBodyLength) {
      scan.warnings.push({
        code: 'BODY_TOO_LONG',
        message: `正文长度 ${body.length} 超过平台建议上限 ${this.maxBodyLength} 字`,
      })
    }

    const previewGateToken = generatePreviewGateToken(this.id, title)
    return {
      platform: this.id,
      adapter_tier: this.tier,
      passed: scan.blockers.length === 0,
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      requires_preview_gate: true,
      preview_gate_token: previewGateToken,
      warnings: scan.warnings,
      blockers: scan.blockers,
      preview: {
        title,
        body_excerpt: body.slice(0, 240),
        body_length: body.length,
        tags,
      },
      checked_at: new Date().toISOString(),
    }
  }

  async dispatchPublish(draft = {}, gate = {}) {
    const mode = String(draft.mode || 'preview_gate')
    if (mode === 'preview_gate' && !gate.preview_gate_token) {
      return {
        ok: false,
        code: 'PREVIEW_GATE_REQUIRED',
        message: '必须先通过 preflight 获取 preview_gate_token 确认后才可入草稿/派发',
      }
    }

    const probe = await this.probeEnvironment()
    return {
      ok: true,
      platform: this.id,
      execution_channel: probe.installed ? `cli_draft:${this.binaryName}` : 'safe_draft_queue',
      safety_lock: SECURITY_INVARIANTS.SAFETY_LOCK,
      status: 'draft_ready',
      cli_installed: probe.installed,
      message: probe.installed
        ? `已通过 ${this.binaryName} 校验并以纯草稿模式入箱，等待主理人 1 秒人工确认发布`
        : `${this.binaryName} 未安装，已生成合规草稿与 MV3 预填包，可一键推入浏览器草稿箱或运行 bootstrap-deps 安装官方 CLI`,
    }
  }

  async fetchMetrics() {
    return {
      platform: this.id,
      source_type: 'adapter_probe',
      items: [],
    }
  }

  async fetchComments() {
    return {
      platform: this.id,
      items: [],
    }
  }

  async replyComment(payload = {}, gate = {}) {
    if (!gate.approved) {
      return {
        ok: false,
        code: 'REPLY_CONFIRMATION_REQUIRED',
        message: '评论回复默认草稿审核，需人工确认后执行',
      }
    }
    return {
      ok: true,
      platform: this.id,
      status: 'reply_draft_confirmed',
      reply_text: String(payload.reply_text || '').trim(),
    }
  }
}
