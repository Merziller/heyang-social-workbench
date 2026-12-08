#!/usr/bin/env node
/**
 * 禾杨推流工坊 (Heyang Social CLI Workbench) · 统一 CLI / Daemon / MCP 入口
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * 微信: Merziller | QQ: 1411574209 | 邮箱: k26789228@gmail.com
 *
 * 用法：
 *   node bin/heyang-social-cli.mjs                     # 启动 :43130 HTTP/UI + :43131/mcp
 *   node bin/heyang-social-cli.mjs --mcp-stdio         # 纯净 Stdio MCP Server（供 AGY/Claude/Cursor）
 *   node bin/heyang-social-cli.mjs --check-deps        # 环境与 7 平台 CLI 一键体检
 *   node bin/heyang-social-cli.mjs --open              # 启动后自动打开默认浏览器
 */

import { execFile } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyBundledBinaryEnv, detectDependencies } from '../scripts/bootstrap-deps.mjs'
import { APP_NAME_EN, APP_NAME_ZH, APP_VERSION, BRAND_COPYRIGHT, SECURITY_INVARIANTS } from '../server/config.mjs'
import { createSocialHttpServer } from '../server/http-server.mjs'
import { createMcpHttpServer, startMcpStdio } from '../server/mcp-server.mjs'
import { createAppRuntime } from '../server/runtime.mjs'

const __filename = fileURLToPath(import.meta.url)

function parseArgs(argv) {
  const opts = {
    mode: 'serve',
    host: undefined,
    port: undefined,
    mcpPort: undefined,
    noMcp: false,
    open: false,
    json: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--mcp-stdio' || arg === 'mcp-stdio') opts.mode = 'mcp-stdio'
    else if (arg === '--check-deps' || arg === 'check-deps') opts.mode = 'check-deps'
    else if (arg === '--version' || arg === '-v') opts.mode = 'version'
    else if (arg === '--help' || arg === '-h') opts.mode = 'help'
    else if (arg === '--no-mcp') opts.noMcp = true
    else if (arg === '--open') opts.open = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--host' && argv[i + 1]) opts.host = argv[++i]
    else if (arg === '--port' && argv[i + 1]) opts.port = Number(argv[++i])
    else if (arg === '--mcp-port' && argv[i + 1]) opts.mcpPort = Number(argv[++i])
  }
  return opts
}

function openBrowserUrl(url) {
  try {
    if (process.platform === 'win32') {
      execFile('cmd.exe', ['/c', 'start', '', url], { shell: false, windowsHide: true })
    } else if (process.platform === 'darwin') {
      execFile('open', [url], { shell: false })
    } else {
      execFile('xdg-open', [url], { shell: false })
    }
  } catch {
    // ignore open browser errors
  }
}

function printHelp() {
  process.stdout.write([
    `${APP_NAME_ZH} (${APP_NAME_EN}) v${APP_VERSION}`,
    `${BRAND_COPYRIGHT.zh}`,
    '',
    'Usage:',
    '  heyang-social [options]',
    '',
    'Options:',
    '  --port <port>       HTTP API & Web UI port (default: 43130)',
    '  --mcp-port <port>   Streamable HTTP MCP port (default: 43131)',
    '  --host <host>       Bind address (default: 127.0.0.1)',
    '  --no-mcp            Disable Streamable HTTP MCP server',
    '  --mcp-stdio         Start in pure Stdio MCP server mode',
    '  --check-deps        Probe Node.js and 7 platform official/OSS CLIs',
    '  --open              Open Web UI in default browser after startup',
    '  --version, -v       Print version',
    '  --help, -h          Show help',
    '',
  ].join('\n'))
}

async function main() {
  applyBundledBinaryEnv()
  const opts = parseArgs(process.argv.slice(2))

  if (opts.mode === 'version') {
    process.stdout.write(`heyang-social-workbench v${APP_VERSION}\n`)
    return
  }

  if (opts.mode === 'help') {
    printHelp()
    return
  }

  if (opts.mode === 'check-deps') {
    const status = await detectDependencies()
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(status, null, 2)}\n`)
    } else {
      process.stdout.write(`=== ${APP_NAME_ZH} v${APP_VERSION} · 环境与官方 CLI 体检 ===\n`)
      process.stdout.write(`[${status.node.ok ? 'OK' : 'FAIL'}] Node.js v${status.node.version} (${status.node.binary})\n`)
      for (const tool of status.clis) {
        process.stdout.write(
          `[${tool.installed ? 'OK' : 'MISSING'}] ${tool.binaryName.padEnd(18)} | ${tool.platform.padEnd(12)} | ${tool.installed ? tool.version : tool.installCmd}\n`,
        )
      }
    }
    return
  }

  if (opts.mode === 'mcp-stdio') {
    // Stdio 模式绝不向 stdout 打印任何非 JSON-RPC 杂讯
    process.stderr.write(`[heyang-social-mcp] Stdio MCP started (v${APP_VERSION}, mode=${SECURITY_INVARIANTS.SERVER_MODE})\n`)
    startMcpStdio()
    return
  }

  const runtime = createAppRuntime({
    host: opts.host,
    port: opts.port,
    mcpPort: opts.mcpPort,
  })
  const httpSvc = createSocialHttpServer(runtime)
  const httpInfo = await httpSvc.start()

  let mcpSvc = null
  let mcpInfo = null
  if (!opts.noMcp) {
    mcpSvc = createMcpHttpServer(runtime)
    mcpInfo = await mcpSvc.start()
  }

  process.stdout.write([
    '====================================================================',
    `  ${APP_NAME_ZH} (${APP_NAME_EN}) v${APP_VERSION}`,
    `  Web UI & API : ${httpInfo.url}`,
    `  Dual Prefix  : /api/*  ===  /api/social-workbench/*`,
    `  MCP HTTP     : ${mcpInfo ? mcpInfo.url : 'disabled (--no-mcp)'}`,
    `  Safety Lock  : ${SECURITY_INVARIANTS.SERVER_MODE} (${SECURITY_INVARIANTS.SAFETY_LOCK})`,
    `  Cost Guard   : allow_paid_fallback = ${SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK}`,
    `  Copyright    : ${BRAND_COPYRIGHT.zh}`,
    '====================================================================',
    '',
  ].join('\n'))

  if (opts.open) {
    openBrowserUrl(httpInfo.url)
  }

  const shutdown = async () => {
    process.stdout.write('\n[heyang-social] Shutting down cleanly...\n')
    try {
      if (mcpSvc) await mcpSvc.stop()
      await httpSvc.stop()
    } finally {
      runtime.close()
      process.exit(0)
    }
  }

  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)

if (isDirectRun) {
  main().catch((err) => {
    process.stderr.write(`[heyang-social] Fatal startup error: ${err?.stack || err}\n`)
    process.exit(1)
  })
}
