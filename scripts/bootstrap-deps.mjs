#!/usr/bin/env node
/**
 * 禾杨推流工坊 · 零第三方依赖自动环境探测与 CLI 自举器 (Zero-Dep Bootstrapper)
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * 微信: Merziller | QQ: 1411574209 | 邮箱: k26789228@gmail.com
 *
 * 用法：
 *   node scripts/bootstrap-deps.mjs --check [--json]
 *   node scripts/bootstrap-deps.mjs --install [--only gh,xurl] [--dry-run] [--json]
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const REPO_ROOT = path.resolve(__dirname, '..')
const IS_WIN = process.platform === 'win32'

export const CLI_SPECS = Object.freeze([
  {
    id: 'douyin-open-cli',
    platform: 'douyin',
    tier: 'L1_OFFICIAL_CLI',
    binaryName: 'douyin-open-cli',
    versionArgs: ['--version'],
    installCmd: '从抖音开放平台 https://open.douyin.com 下载官方 douyin-open-cli 二进制并放入 ./bin/',
    officialUrl: 'https://open.douyin.com/',
    autoInstall: null,
  },
  {
    id: 'xurl',
    platform: 'x',
    tier: 'L1_OFFICIAL_CLI',
    binaryName: 'xurl',
    versionArgs: ['--version'],
    installCmd: 'npm install -g @xdevplatform/xurl',
    officialUrl: 'https://github.com/xdevplatform/xurl',
    autoInstall: { cmd: IS_WIN ? 'npm.cmd' : 'npm', args: ['install', '-g', '@xdevplatform/xurl'] },
  },
  {
    id: 'gh',
    platform: 'github',
    tier: 'L1_OFFICIAL_CLI',
    binaryName: 'gh',
    versionArgs: ['--version'],
    installCmd: IS_WIN ? 'winget install --id GitHub.cli -e' : 'brew install gh',
    officialUrl: 'https://cli.github.com/',
    autoInstall: IS_WIN
      ? { cmd: 'winget', args: ['install', '--id', 'GitHub.cli', '-e', '--accept-package-agreements', '--accept-source-agreements'] }
      : null,
  },
  {
    id: 'zhihu-cli',
    platform: 'zhihu',
    tier: 'L2_OSS_CLI_MCP',
    binaryName: 'zhihu-cli',
    versionArgs: ['--version'],
    installCmd: 'pip install zhihu-cli  # 或配合 Heyang Relay MV3 扩展免装使用',
    officialUrl: 'https://www.zhihu.com/creator',
    autoInstall: null,
  },
  {
    id: 'biliup',
    platform: 'bilibili',
    tier: 'L2_OSS_CLI_MCP',
    binaryName: 'biliup',
    versionArgs: ['--version'],
    installCmd: '从 https://github.com/biliup/biliup-rs/releases 下载单文件 biliup 放入 ./bin/',
    officialUrl: 'https://github.com/biliup/biliup-rs',
    autoInstall: null,
  },
  {
    id: 'xiaohongshu-mcp',
    platform: 'xiaohongshu',
    tier: 'L2_OSS_CLI_MCP',
    binaryName: 'xiaohongshu-mcp',
    versionArgs: ['--version'],
    installCmd: '可选安装 xiaohongshu-mcp，或直接启用内置 Heyang Relay MV3 纯草稿扩展',
    officialUrl: 'https://creator.xiaohongshu.com/',
    autoInstall: null,
  },
  {
    id: 'opencli',
    platform: 'cross_browser',
    tier: 'L2_OSS_CLI_MCP',
    binaryName: 'opencli',
    versionArgs: ['--version'],
    installCmd: 'npm install -g @jackwener/opencli  # 可选只读浏览器数据桥接',
    officialUrl: 'https://github.com/jackwener/opencli',
    autoInstall: null,
  },
])

function isFileSafe(filePath) {
  try {
    return Boolean(filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

export function resolveBundledPaths(rootDir = REPO_ROOT) {
  const root = path.resolve(rootDir)
  const ext = IS_WIN ? '.exe' : ''
  const bundledNodeDir = IS_WIN ? path.join(root, 'runtime', 'node') : path.join(root, 'runtime', 'node', 'bin')
  const bundledBinDir = path.join(root, 'bin')
  const dataBinDir = path.join(root, 'data', 'bin')
  return {
    rootDir: root,
    bundledNodeDir,
    bundledBinDir,
    dataBinDir,
    node: path.join(bundledNodeDir, `node${ext}`),
  }
}

/**
 * 同步将随包便携运行时目录注入当前进程 PATH（绝不修改系统全局环境变量）
 */
export function applyBundledBinaryEnv({ rootDir = REPO_ROOT } = {}) {
  const paths = resolveBundledPaths(rootDir)
  const sep = IS_WIN ? ';' : ':'
  const curParts = String(process.env.PATH || '').split(sep).filter(Boolean)
  const seen = new Set(curParts.map((p) => (IS_WIN ? p.toLowerCase() : p)))
  const toPrepend = []

  for (const dir of [paths.bundledNodeDir, paths.bundledBinDir, paths.dataBinDir]) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        const key = IS_WIN ? dir.toLowerCase() : dir
        if (!seen.has(key)) {
          toPrepend.push(dir)
          seen.add(key)
        }
      }
    } catch {}
  }

  if (toPrepend.length > 0) {
    process.env.PATH = [...toPrepend, ...curParts].join(sep)
  }
  return { pathPrepended: toPrepend }
}

function buildCandidates(binaryName, paths) {
  const ext = IS_WIN ? '.exe' : ''
  const cmdExt = IS_WIN ? '.cmd' : ''
  const home = os.homedir()
  const list = [
    path.join(paths.bundledBinDir, `${binaryName}${ext}`),
    path.join(paths.dataBinDir, `${binaryName}${ext}`),
    path.join(home, '.local', 'bin', `${binaryName}${ext}`),
  ]
  if (IS_WIN) {
    list.push(`${binaryName}.exe`, `${binaryName}.cmd`, binaryName)
  } else {
    list.push(binaryName)
  }
  if (cmdExt) {
    list.push(path.join(paths.bundledBinDir, `${binaryName}${cmdExt}`))
  }
  return list
}

async function probeSingleCli(spec, paths, execFileFn) {
  const candidates = buildCandidates(spec.binaryName, paths)
  for (const bin of candidates) {
    if ((bin.includes('\\') || bin.includes('/')) && !isFileSafe(bin)) continue
    try {
      const { stdout, stderr } = await execFileFn(bin, spec.versionArgs, {
        shell: false,
        windowsHide: true,
        timeout: 4000,
      })
      const firstLine = String(stdout || stderr || '').split(/\r?\n/).find((l) => l.trim()) || 'ok'
      return {
        ...spec,
        installed: true,
        binary: bin,
        version: firstLine.trim().slice(0, 80),
      }
    } catch {
      // next candidate
    }
  }
  return {
    ...spec,
    installed: false,
    binary: spec.binaryName,
    version: '',
  }
}

export async function detectDependencies({ rootDir = REPO_ROOT, execFileFn = execFileAsync } = {}) {
  const paths = resolveBundledPaths(rootDir)
  const [major, minor] = process.versions.node.split('.').map(Number)
  const nodeOk = major > 22 || (major === 22 && minor >= 13)
  const bundledNodeExists = isFileSafe(paths.node)

  const clis = await Promise.all(CLI_SPECS.map((spec) => probeSingleCli(spec, paths, execFileFn)))
  const installedCount = clis.filter((c) => c.installed).length

  return {
    ok: nodeOk,
    platform: process.platform,
    arch: process.arch,
    rootDir: paths.rootDir,
    node: {
      ok: nodeOk,
      version: process.versions.node,
      required: '>=22.13.0',
      binary: process.execPath,
      bundledAvailable: bundledNodeExists,
    },
    summary: {
      total_clis: clis.length,
      installed_count: installedCount,
      missing_count: clis.length - installedCount,
      zero_dep_ready: nodeOk,
    },
    clis,
    checked_at: new Date().toISOString(),
  }
}

export async function installDependencies({
  rootDir = REPO_ROOT,
  targets = [],
  dryRun = false,
  execFileFn = execFileAsync,
} = {}) {
  const before = await detectDependencies({ rootDir, execFileFn })
  const wanted = new Set((targets || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))
  const results = []

  for (const cli of before.clis) {
    if (wanted.size > 0 && !wanted.has(cli.id.toLowerCase()) && !wanted.has(cli.platform.toLowerCase())) {
      continue
    }
    if (cli.installed) {
      results.push({ id: cli.id, ok: true, skipped: true, reason: 'already_installed', version: cli.version })
      continue
    }
    if (!cli.autoInstall) {
      results.push({
        id: cli.id,
        ok: true,
        skipped: true,
        manual_required: true,
        installCmd: cli.installCmd,
        officialUrl: cli.officialUrl,
      })
      continue
    }
    if (dryRun) {
      results.push({
        id: cli.id,
        ok: true,
        dry_run: true,
        planned_command: `${cli.autoInstall.cmd} ${cli.autoInstall.args.join(' ')}`,
      })
      continue
    }
    try {
      await execFileFn(cli.autoInstall.cmd, cli.autoInstall.args, {
        shell: false,
        windowsHide: true,
        timeout: 120000,
      })
      results.push({ id: cli.id, ok: true, installed: true })
    } catch (err) {
      results.push({
        id: cli.id,
        ok: false,
        error: err?.message || String(err),
        installCmd: cli.installCmd,
      })
    }
  }

  const after = await detectDependencies({ rootDir, execFileFn })
  return {
    ok: after.ok,
    dry_run: dryRun,
    results,
    status: after,
  }
}

function parseCliArgs(argv) {
  const opts = { mode: 'check', json: false, dryRun: false, targets: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--install' || a === 'install') opts.mode = 'install'
    else if (a === '--check' || a === 'check') opts.mode = 'check'
    else if (a === '--json') opts.json = true
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--only' && argv[i + 1]) {
      opts.targets = argv[++i].split(',').map((s) => s.trim()).filter(Boolean)
    }
  }
  return opts
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)

if (isDirectRun) {
  applyBundledBinaryEnv()
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.mode === 'install') {
    const out = await installDependencies({ targets: opts.targets, dryRun: opts.dryRun })
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
    } else {
      process.stdout.write('=== 禾杨推流工坊 · CLI 引导安装结果 ===\n')
      for (const r of out.results) {
        process.stdout.write(`- ${r.id}: ${r.ok ? 'OK' : 'FAIL'} ${r.installCmd || r.planned_command || r.version || ''}\n`)
      }
    }
    process.exit(out.ok ? 0 : 1)
  } else {
    const status = await detectDependencies()
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(status, null, 2)}\n`)
    } else {
      process.stdout.write('=== 禾杨推流工坊 · 环境与 7 平台官方/开源 CLI 体检 ===\n')
      process.stdout.write(`[${status.node.ok ? 'OK' : 'FAIL'}] Node.js v${status.node.version} (要求 >=22.13.0) -> ${status.node.binary}\n`)
      for (const cli of status.clis) {
        process.stdout.write(
          `[${cli.installed ? 'OK' : '待安装'}] ${cli.binaryName.padEnd(18)} (${cli.tier}) -> ${cli.installed ? cli.version : cli.installCmd}\n`,
        )
      }
      process.stdout.write('\n提示：即使未安装外部 CLI，工作台核心功能（三源 CSV 复盘、免费诊断、3:4 图文工厂、MV3 纯草稿桥接、网盘协同）均可 100% 满血运行。\n')
    }
    process.exit(status.ok ? 0 : 1)
  }
}
