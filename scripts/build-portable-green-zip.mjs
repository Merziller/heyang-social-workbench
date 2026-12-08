#!/usr/bin/env node
/**
 * 禾杨推流工坊 · Win64 全内置免安装绿色版打包脚本 (Full-Portable Green ZIP Builder)
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * 微信: Merziller | QQ: 1411574209 | 邮箱: k26789228@gmail.com
 *
 * 产出位置：E:\禾杨推流工坊\dist-release\禾杨推流工坊_v1.0.0_Win64全内置免安装绿色版.zip + SHA256SUMS.txt
 * 特性：
 *   1. 打包前后双重运行 release-guard.mjs 确保 0 泄漏、0 个人数据、0 密钥
 *   2. 仅按 package.json files 白名单拷贝干净源码（自动包含 web/ 与 extension/）
 *   3. 硬内置便携 Node.js (runtime/node/node.exe)，小白双击 start-workbench.bat 零依赖即开
 */

import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runReleaseGuard } from './release-guard.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')

const EXCLUDED_NAMES = new Set([
  '.git',
  'data',
  'logs',
  '.tmp',
  'tmp',
  'dist',
  'dist-release',
  'node_modules',
  'runtime',
  '.env',
  'vault.key',
  '.vault.key',
  'SHA256SUMS.txt',
  'tests',
])

function parseArgs(argv) {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
  const version = String(pkg.version || '1.0.0')
  const opts = {
    version,
    out: path.join(REPO_ROOT, 'dist-release', `禾杨推流工坊_v${version}_Win64全内置免安装绿色版.zip`),
    nodeBin: process.env.PORTABLE_NODE_BIN || '',
    stageRoot: path.join(REPO_ROOT, '.tmp', 'portable-build'),
    keepStage: false,
    requireWeb: argv.includes('--require-web'),
    requireExtension: argv.includes('--require-extension'),
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i])
    else if (a === '--node' && argv[i + 1]) opts.nodeBin = path.resolve(argv[++i])
    else if (a === '--stage' && argv[i + 1]) opts.stageRoot = path.resolve(argv[++i])
    else if (a === '--keep-stage') opts.keepStage = true
  }
  return { opts, pkg }
}

const BG_IMAGE_EXT_RE = /\.(webp|jpe?g|png)$/i

function listWebBgAssets(baseDir) {
  const bgDir = path.join(baseDir, 'web', 'assets', 'bg')
  if (!fs.existsSync(bgDir)) return []
  const items = []
  for (const ent of fs.readdirSync(bgDir, { withFileTypes: true })) {
    if (!ent.isFile() || !BG_IMAGE_EXT_RE.test(ent.name)) continue
    const full = path.join(bgDir, ent.name)
    items.push({
      name: ent.name,
      rel: path.posix.join('web', 'assets', 'bg', ent.name),
      size: fs.statSync(full).size,
    })
  }
  return items.sort((a, b) => a.name.localeCompare(b.name))
}

function shouldSkipEntry(name) {
  if (EXCLUDED_NAMES.has(name)) return true
  // 显式放行 web/assets/bg/*.webp|jpg|png 等前端静态媒体资源，仅拦截数据库/日志/压缩包/凭据
  if (/\.(db|db-wal|db-shm|sqlite|sqlite3|log|pid|tgz|zip|cookie|token)$/i.test(name)) return true
  if (name === '.DS_Store' || name === 'Thumbs.db' || name === 'desktop.ini') return true
  return false
}

function copyCleanTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true })
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (shouldSkipEntry(ent.name)) continue
    const srcFull = path.join(srcDir, ent.name)
    const destFull = path.join(destDir, ent.name)
    if (ent.isDirectory()) {
      copyCleanTree(srcFull, destFull)
    } else if (ent.isFile()) {
      fs.copyFileSync(srcFull, destFull)
    }
  }
}

function verifyNodeBinary(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`未定位到便携 node.exe: ${filePath || '(empty)'}`)
  }
  const version = execFileSync(filePath, ['-v'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000,
    windowsHide: true,
  }).trim()
  const sizeMb = (fs.statSync(filePath).size / 1048576).toFixed(2)
  return { filePath, version, sizeMb }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(filePath, 'r')
  const buf = Buffer.allocUnsafe(4 * 1024 * 1024)
  try {
    let n = 0
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n))
    }
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

function createZipWindows(sourceDir, outZip) {
  fs.mkdirSync(path.dirname(outZip), { recursive: true })
  if (fs.existsSync(outZip)) fs.unlinkSync(outZip)
  const srcEsc = sourceDir.replace(/'/g, "''")
  const outEsc = outZip.replace(/'/g, "''")
  const psScript = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `[System.IO.Compression.ZipFile]::CreateFromDirectory('${srcEsc}', '${outEsc}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
  ].join('; ')
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
    { stdio: 'inherit', timeout: 600000, windowsHide: true },
  )
}

function buildQuickStartTxt(version, nodeInfo, hasWeb, hasExt) {
  return [
    '====================================================================',
    ` 禾杨推流工坊 (Heyang Social CLI Workbench) v${version}`,
    ' Win64 全内置免安装绿色版 · 双击 0 环境依赖即开',
    '====================================================================',
    '',
    '【极简 2 步上手】',
    '1. 将本压缩包完整解压至任意普通目录（建议 D:\\ 或 E:\\）。',
    '2. 双击「start-workbench.bat」自动启动本地服务并打开浏览器：',
    '   - Web 控制台 & HTTP API : http://127.0.0.1:43130',
    '   - Streamable HTTP MCP   : http://127.0.0.1:43131/mcp',
    '3. 可选双击「bootstrap-env.bat」一键体检 7 大平台官方/开源 CLI 安装态。',
    '',
    '【内置组件清单】',
    `- 内置 Node.js 运行时 : runtime\\node\\node.exe (${nodeInfo.version})`,
    `- 原创光影编辑室前端  : ${hasWeb ? 'web\\ (Lumina Press 暗/昼双境 + 3D 声波场 + 高清 PNG 导出)' : 'web\\ (未包含)'}`,
    `- 洁净室 MV3 扩展     : ${hasExt ? 'extension\\ (Chrome/Edge 开发者模式加载已解压扩展)' : 'extension\\ (未包含)'}`,
    '',
    '【安全与隐私铁律】',
    '- 公开版恒定锁定纯草稿箱安全态 (social_draft_only / draft_only)，严禁自动触发发布按钮。',
    '- 开放式多模型 AI 路由：在「算力」页可自由配置 DeepSeek / OpenAI / 通义 / 智谱 / New API / Ollama / Magpie，所有 API Key 经 AES-256-GCM 密文落库且 0 明文回显；后台自动批跑默认开启「仅用本地/免费模型」防静默扣费护栏。',
    '- 本绿色包出厂 0 个人数据、0 密钥、0 数据库，首次运行在当前目录自动创建 data\\。',
    '',
    '【开源协议与版权】',
    '- License : MIT',
    '- Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）',
    '- 微信: Merziller | QQ: 1411574209 | 邮箱: k26789228@gmail.com',
    '- GitHub: https://github.com/Merziller/heyang-social-workbench',
    '',
  ].join('\r\n')
}

export async function buildPortableGreenZip(argv = process.argv.slice(2)) {
  if (process.platform !== 'win32') {
    throw new Error('Win64 全内置绿色版打包脚本需在 Windows 环境执行')
  }

  const { opts, pkg } = parseArgs(argv)

  process.stdout.write('[1/6] 执行源码仓 release-guard 安全门禁扫描...\n')
  const preGuard = runReleaseGuard({ rootDir: REPO_ROOT })
  if (!preGuard.ok) {
    for (const f of preGuard.findings) {
      process.stderr.write(`  - [${f.rule}] ${f.file}:${f.line} — ${f.message}\n`)
    }
    throw new Error(`源码仓安全门禁拦截 ${preGuard.findingCount} 项风险`)
  }
  process.stdout.write(`  -> 通过 (${preGuard.scannedCount} 文件, 0 拦截)\n`)

  process.stdout.write('[2/6] 验证内置便携 Node.js 二进制...\n')
  const nodeCandidate = opts.nodeBin || process.execPath
  const nodeInfo = verifyNodeBinary(nodeCandidate)
  process.stdout.write(`  -> node.exe: ${nodeInfo.version} (${nodeInfo.sizeMb} MB)\n`)

  const hasWeb = fs.existsSync(path.join(REPO_ROOT, 'web', 'index.html'))
  const hasExt = fs.existsSync(path.join(REPO_ROOT, 'extension', 'manifest.json'))
  if (opts.requireWeb && !hasWeb) throw new Error('缺失 web/index.html，中止打包')
  if (opts.requireExtension && !hasExt) throw new Error('缺失 extension/manifest.json，中止打包')

  process.stdout.write('[3/6] 组装干净暂存目录（白名单拷贝，0 data/ 0 密钥）...\n')
  const stageDir = path.join(opts.stageRoot, `stage_${Date.now().toString(36)}`)
  const bundleRoot = path.join(stageDir, `禾杨推流工坊_v${opts.version}_Win64`)
  fs.rmSync(stageDir, { recursive: true, force: true })
  fs.mkdirSync(bundleRoot, { recursive: true })

  const whitelist = Array.isArray(pkg.files) ? pkg.files : []
  for (const item of whitelist) {
    const src = path.join(REPO_ROOT, item)
    if (!fs.existsSync(src)) continue
    const dest = path.join(bundleRoot, item)
    const stat = fs.statSync(src)
    if (stat.isDirectory()) {
      copyCleanTree(src, dest)
    } else if (stat.isFile()) {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(src, dest)
    }
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(bundleRoot, 'package.json'))

  // 核验 web/assets/bg/*.webp|jpg|png 本地背景图已完整无损拷贝进暂存包
  const srcBgAssets = listWebBgAssets(REPO_ROOT)
  const stagedBgAssets = listWebBgAssets(bundleRoot)
  if (srcBgAssets.length > 0) {
    const stagedMap = new Map(stagedBgAssets.map((a) => [a.name, a.size]))
    for (const asset of srcBgAssets) {
      if (stagedMap.get(asset.name) !== asset.size) {
        fs.rmSync(stageDir, { recursive: true, force: true })
        throw new Error(`暂存绿色包缺失或截断背景图资源: ${asset.rel}`)
      }
    }
    process.stdout.write(`  -> 已完整校验 ${stagedBgAssets.length} 张本地背景图 (web/assets/bg/*)\n`)
  }

  fs.mkdirSync(path.join(bundleRoot, 'runtime', 'node'), { recursive: true })
  fs.copyFileSync(nodeInfo.filePath, path.join(bundleRoot, 'runtime', 'node', 'node.exe'))
  fs.writeFileSync(
    path.join(bundleRoot, '绿色免安装使用说明.txt'),
    buildQuickStartTxt(opts.version, nodeInfo, hasWeb, hasExt),
    'utf8',
  )

  process.stdout.write('[4/6] 对暂存绿色包目录二次执行 release-guard 门禁校验...\n')
  const postGuard = runReleaseGuard({ rootDir: bundleRoot })
  if (!postGuard.ok) {
    for (const f of postGuard.findings) {
      process.stderr.write(`  - [${f.rule}] ${f.file}:${f.line} — ${f.message}\n`)
    }
    fs.rmSync(stageDir, { recursive: true, force: true })
    throw new Error(`暂存目录安全门禁拦截 ${postGuard.findingCount} 项风险`)
  }
  for (const forbidden of ['data', '.git', '.env', '.vault.key', 'vault.key']) {
    if (fs.existsSync(path.join(bundleRoot, forbidden))) {
      fs.rmSync(stageDir, { recursive: true, force: true })
      throw new Error(`暂存包发现严禁文件/目录: ${forbidden}`)
    }
  }
  process.stdout.write(`  -> 二次门禁通过 (${postGuard.scannedCount} 文本文件, 0 拦截)\n`)

  process.stdout.write(`[5/6] 正在生成绿色安装包 -> ${opts.out}\n`)
  createZipWindows(stageDir, opts.out)

  const zipStat = fs.statSync(opts.out)
  const zipHash = sha256File(opts.out)
  const shaPath = path.join(path.dirname(opts.out), 'SHA256SUMS.txt')
  fs.writeFileSync(shaPath, `${zipHash}  ${path.basename(opts.out)}\n`, 'utf8')

  process.stdout.write('[6/6] 清理暂存目录...\n')
  if (!opts.keepStage) {
    fs.rmSync(stageDir, { recursive: true, force: true })
  }

  const summary = {
    ok: true,
    version: opts.version,
    zipPath: opts.out,
    zipSizeBytes: zipStat.size,
    zipSizeMB: Number((zipStat.size / 1048576).toFixed(2)),
    sha256: zipHash,
    sha256File: shaPath,
    includes: {
      web: hasWeb,
      webBgAssetsCount: stagedBgAssets.length,
      webBgAssets: stagedBgAssets.map((a) => a.name),
      extension: hasExt,
      bundledNode: nodeInfo.version,
    },
  }
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
  return summary
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)

if (isDirectRun) {
  buildPortableGreenZip().catch((err) => {
    process.stderr.write(`[build-portable-green-zip] 打包失败: ${err?.stack || err}\n`)
    process.exit(1)
  })
}
