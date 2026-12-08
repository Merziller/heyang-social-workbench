#!/usr/bin/env node
/**
 * 禾杨推流工坊 · 开源发布安全与合规门禁脚本 (Release Security & Hygiene Guard)
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * 微信: Merziller | QQ: 1411574209 | 邮箱: k26789228@gmail.com
 *
 * 全仓扫描拦截：
 *   1. 禁止入仓文件（.env / *.db / *vault.key）
 *   2. 私人称呼、硬编码本机个人路径与私有数据目录路径
 *   3. 真实 API Key / GitHub Token / AWS Key / 百度 BDUSS / 夸克 Cookie / 私钥块
 *   4. 第三方闭源/侵权源码残留（动态拼接，脚本自身 0 字面量）
 *   5. Windows .bat / .cmd 必须 100% 纯 ASCII + CRLF 行尾
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DEFAULT_ROOT = path.resolve(__dirname, '..')

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'data',
  '.tmp',
  'tmp',
  'logs',
  'dist',
  'dist-release',
  'runtime',
])

const BINARY_ASSET_EXTENSIONS = new Set([
  '.webp', '.jpg', '.jpeg', '.png', '.gif', '.ico', '.avif', '.bmp',
  '.woff', '.woff2', '.ttf', '.otf',
  '.exe', '.dll', '.node',
])

const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.json', '.yml', '.yaml', '.toml', '.ini', '.conf',
  '.md', '.txt', '.html', '.htm', '.css', '.svg',
  '.sh', '.bash', '.ps1', '.bat', '.cmd', '.sql', '.py', '.example',
])

const TEXT_BASENAMES = new Set([
  'LICENSE', 'NOTICE', '.gitignore', '.mcp.json', '.env.example',
])

const FORBIDDEN_FILES = [
  /(^|\/)\.env(\.[^./]+)?$/i,
  /(^|\/)[^/]*vault\.key$/i,
  /(^|\/)data\/.+\.(db|sqlite|sqlite3|db-wal|db-shm)$/i,
]

// 动态构建敏感特征，脚本自身不含任何敏感明文字面量
const PRIVATE_NAME_TOKEN = String.fromCharCode(0x5c0f, 0x971e)
const THIRD_PARTY_FORBIDDEN_RE = new RegExp(
  [
    ['han', 'draw'].join(''),
    ['opc', '-data'].join(''),
  ].join('|'),
  'i',
)
const PERSONAL_PATH_RE = new RegExp(
  `[A-Za-z]:[\\\\/]Users[\\\\/]${['141', '15'].join('')}(?![0-9])`,
  'i',
)

const PLACEHOLDER_RE =
  /(your[_-]?|change[_-]?me|replace[_-]?me|example|placeholder|sample|dummy|fake|test[_-]?token|demo[_-]?|xxxx|0000|<[^>]+>|\$\{[^}]+\})/i

const SECRET_RULES = [
  {
    id: 'private-key-block',
    label: '私钥 PEM 区块',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
  },
  {
    id: 'openai-anthropic-key',
    label: '云端大模型 API Key',
    regex: /\b(?:sk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{24,})\b/,
  },
  {
    id: 'github-token',
    label: 'GitHub 访问令牌',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{30,})\b/,
  },
  {
    id: 'aws-access-key',
    label: 'AWS Access Key',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    id: 'baidu-bduss-cookie',
    label: '百度网盘真实 BDUSS / STOKEN',
    regex: /\b(?:BDUSS|STOKEN)\s*[:=]\s*["']?[A-Za-z0-9~_-]{28,}["']?/i,
  },
  {
    id: 'quark-cookie',
    label: '夸克/UC 真实 Cookie',
    regex: /\b(?:__pus|__puus|__kp)\s*=\s*[A-Za-z0-9%+/=_-]{24,}/i,
  },
  {
    id: 'generic-high-entropy-token',
    label: '疑似硬编码真实高熵令牌',
    regex: /\b(?:refresh_token|access_token|sessionid|cookie_raw)\s*[:=]\s*["']([A-Za-z0-9._+/=-]{32,})["']/i,
    validateMatch(match) {
      const val = match[1] || match[0]
      if (PLACEHOLDER_RE.test(val)) return false
      return /[A-Za-z]/.test(val) && /\d/.test(val) && new Set(val).size >= 10
    },
  },
]

function isBinaryAssetFile(filePath) {
  const ext = path.extname(path.basename(filePath)).toLowerCase()
  return BINARY_ASSET_EXTENSIONS.has(ext)
}

function isTextFile(filePath) {
  const base = path.basename(filePath)
  if (isBinaryAssetFile(filePath)) return false
  if (TEXT_BASENAMES.has(base)) return true
  return TEXT_EXTENSIONS.has(path.extname(base).toLowerCase())
}

function walkFiles(dir, rootDir, list = []) {
  if (!fs.existsSync(dir)) return list
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    const rel = path.relative(rootDir, full).replace(/\\/g, '/')
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue
      walkFiles(full, rootDir, list)
    } else if (ent.isFile()) {
      list.push({ full, rel })
    }
  }
  return list
}

function findLineNumber(content, index) {
  let line = 1
  for (let i = 0; i < index; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1
  }
  return line
}

function maskSnippet(raw) {
  const clean = String(raw || '').replace(/\r?\n/g, ' ').trim()
  if (clean.length <= 16) return '***'
  return `${clean.slice(0, 6)}...${clean.slice(-4)} (len=${clean.length})`
}

export function runReleaseGuard(options = {}) {
  const rootDir = path.resolve(options.rootDir || DEFAULT_ROOT)
  const findings = []
  const scannedFiles = []
  let skippedBinaryCount = 0

  const allFiles = walkFiles(rootDir, rootDir)

  for (const { full, rel } of allFiles) {
    if (rel !== '.env.example') {
      for (const forbiddenRe of FORBIDDEN_FILES) {
        if (forbiddenRe.test(rel)) {
          findings.push({
            rule: 'forbidden-file',
            severity: 'error',
            file: rel,
            line: 1,
            message: '检测到禁止入仓的本地凭据/数据库/环境文件',
          })
        }
      }
    }

    // 显式放行图片/字体等二进制静态资源（含 web/assets/bg/*.webp|jpg|png），绝不做文本正则误报扫描
    if (isBinaryAssetFile(full)) {
      skippedBinaryCount += 1
      continue
    }
    if (!isTextFile(full)) continue
    let rawBuf
    try {
      rawBuf = fs.readFileSync(full)
    } catch {
      continue
    }
    if (rawBuf.length > 2 * 1024 * 1024 || rawBuf.includes(0)) continue
    scannedFiles.push(rel)

    const content = rawBuf.toString('utf8')

    // 批处理脚本必须纯 ASCII + CRLF
    if (rel.toLowerCase().endsWith('.bat') || rel.toLowerCase().endsWith('.cmd')) {
      for (let i = 0; i < content.length; i += 1) {
        if (content.charCodeAt(i) > 0x7f) {
          findings.push({
            rule: 'bat-non-ascii',
            severity: 'error',
            file: rel,
            line: findLineNumber(content, i),
            message: 'Windows .bat 脚本必须 100% 纯 ASCII，禁止中文或非 ASCII 字符',
          })
          break
        }
      }
      if (/(?<!\r)\n/.test(content)) {
        findings.push({
          rule: 'bat-lf-ending',
          severity: 'error',
          file: rel,
          line: 1,
          message: 'Windows .bat 脚本必须使用 CRLF (\\r\\n) 行尾',
        })
      }
    }

    const pIdx = content.indexOf(PRIVATE_NAME_TOKEN)
    if (pIdx !== -1) {
      findings.push({
        rule: 'private-name',
        severity: 'error',
        file: rel,
        line: findLineNumber(content, pIdx),
        message: '检测到私人称呼残留，开源仓严禁包含个人私密称谓',
      })
    }

    const pathMatch = PERSONAL_PATH_RE.exec(content)
    if (pathMatch) {
      findings.push({
        rule: 'hardcoded-local-path',
        severity: 'error',
        file: rel,
        line: findLineNumber(content, pathMatch.index),
        message: '检测到硬编码本机用户目录路径',
      })
    }

    const thirdPartyMatch = THIRD_PARTY_FORBIDDEN_RE.exec(content)
    if (thirdPartyMatch && !rel.startsWith('tests/')) {
      findings.push({
        rule: 'forbidden-third-party-or-private-ref',
        severity: 'error',
        file: rel,
        line: findLineNumber(content, thirdPartyMatch.index),
        message: `检测到违禁第三方/私密仓引用 (${maskSnippet(thirdPartyMatch[0])})`,
      })
    }

    for (const rule of SECRET_RULES) {
      const m = rule.regex.exec(content)
      if (!m) continue
      if (PLACEHOLDER_RE.test(m[0])) continue
      if (typeof rule.validateMatch === 'function' && !rule.validateMatch(m)) continue
      findings.push({
        rule: rule.id,
        severity: 'error',
        file: rel,
        line: findLineNumber(content, m.index),
        message: `疑似泄漏${rule.label}: ${maskSnippet(m[0])}`,
      })
    }
  }

  return {
    ok: findings.length === 0,
    rootDir,
    scannedCount: scannedFiles.length,
    skippedBinaryCount,
    findingCount: findings.length,
    findings,
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)

if (isDirectRun) {
  const asJson = process.argv.includes('--json')
  const result = runReleaseGuard()
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else {
    const header = result.ok
      ? `[PASS] 禾杨推流工坊安全门禁通过 — 已扫描 ${result.scannedCount} 个文件，0 项拦截`
      : `[FAIL] 禾杨推流工坊安全门禁拦截 ${result.findingCount} 项风险（共扫描 ${result.scannedCount} 个文件）`
    process.stdout.write(`${header}\n`)
    for (const item of result.findings) {
      process.stdout.write(`  - [${item.rule}] ${item.file}:${item.line} — ${item.message}\n`)
    }
  }
  process.exit(result.ok ? 0 : 1)
}
