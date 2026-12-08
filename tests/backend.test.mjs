/**
 * 禾杨推流工坊 (Heyang Social CLI Workbench v1.0.0) · 全量后端/安全/MCP/Relay 自动化测试套
 * 运行方式：node --test ./tests/backend.test.mjs
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { detectDependencies } from '../scripts/bootstrap-deps.mjs'
import { runReleaseGuard } from '../scripts/release-guard.mjs'
import { DouyinOfficialAdapter } from '../server/adapters/douyin-official.mjs'
import { checkZhihuMaintenanceWindow, ZhihuAdapter } from '../server/adapters/zhihu-adapter.mjs'
import { diagnoseDouyinRetention } from '../server/analytics/ai-diagnostician.mjs'
import { isStrictlyFreeTextModel, parseJsonFromModelText } from '../server/ai/magpie-free-client.mjs'
import { callAiImage, inspectImageBuffer } from '../server/ai/model-router.mjs'
import { resolveConfig } from '../server/config.mjs'
import { inferActionFromMessage } from '../server/copilot/copilot-service.mjs'
import { CORE_TABLES, openDatabase } from '../server/db.mjs'
import { createSocialHttpServer } from '../server/http-server.mjs'
import { createMcpHttpServer, MCP_TOOLS } from '../server/mcp-server.mjs'
import { createAppRuntime } from '../server/runtime.mjs'
import { CredentialVault } from '../server/vault.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')

function makeMockExecFile(installedBins = {}) {
  return async (bin) => {
    const base = path.basename(bin).replace(/\.(exe|cmd)$/i, '').toLowerCase()
    if (installedBins[base]) {
      return { stdout: installedBins[base], stderr: '' }
    }
    const err = new Error(`ENOENT: ${bin}`)
    err.code = 'ENOENT'
    throw err
  }
}

function makeMockFetch({ panOnline = false, magpieOnline = false } = {}) {
  return async (url) => {
    const u = String(url)
    if (u.includes(':43120/api/health')) {
      if (!panOnline) throw new Error('ECONNREFUSED')
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          version: '1.1.1',
          stats: { libraryItems: 2, libraryLinks: 3, accounts: 5 },
        }),
      }
    }
    if (u.includes(':43120/api/library')) {
      if (!panOnline) throw new Error('ECONNREFUSED')
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          items: [
            {
              id: 'lib_public_01',
              title: '公开高转存 15GB 创作者素材大包',
              category: 'toolkit',
              sizeBytes: 16106127360,
              sizeText: '15.00 GB',
              localPath: 'E:/should-be-stripped/secret.zip',
              links: [{ provider: 'quark', providerName: '夸克网盘', shareUrl: 'https://pan.quark.cn/s/demo', alive: true }],
            },
            {
              id: 'lib_private_blocked',
              title: '私密隔离子项不应泄露',
              private_only: 1,
              sizeBytes: 999999,
            },
          ],
        }),
      }
    }
    if (u.includes(':3425/v1/models')) {
      if (!magpieOnline) throw new Error('ECONNREFUSED')
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 'auto/claude-paid-pro',
              owned_by: 'tokenshop',
              pricing: { prompt: '0.00001', completion: '0.00005' },
              modalities: { output: ['text'] },
            },
            {
              id: 'fengbao-api/claude-sonnet-4',
              owned_by: 'fengbao-api',
              native_endpoints: ['/v1/messages'],
            },
            {
              id: 'gptfree-pool/gpt-image-2.6',
              owned_by: 'gptfree-pool',
              modalities: { output: ['image'] },
              native_endpoints: ['/v1/chat/completions'],
            },
            {
              id: 'gptfree-pool/auto',
              owned_by: 'gptfree-pool',
              modalities: { output: ['text'] },
              native_endpoints: ['/v1/responses'],
            },
          ],
        }),
      }
    }
    if (u.includes(':3425/v1/chat/completions')) {
      if (!magpieOnline) throw new Error('ECONNREFUSED')
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'gptfree-pool/auto',
          choices: [
            {
              message: {
                content: `<escape>${JSON.stringify({
                  summary: 'Magpie 免费诊断：前 2 秒画面切换偏慢，需立刻前置结果镜头。',
                  hooks: [
                    { version: 'A', opening_3s: '3 秒直接看最终效果', visual_cue: '全屏大字', expected_lift: '+10%' },
                    { version: 'B', opening_3s: '为什么卡在 500 池？', visual_cue: '对比曲线', expected_lift: '+8%' },
                    { version: 'C', opening_3s: '纯免费开源方案来了', visual_cue: '真机演示', expected_lift: '+12%' },
                  ],
                  cta_suggestions: [{ slot: '首评置顶', text: '去主页聚合页搜关键词直达' }],
                })}</escape>`,
              },
            },
          ],
        }),
      }
    }
    throw new Error(`Unexpected fetch URL in test: ${u}`)
  }
}

async function httpJson(baseUrl, method, reqPath, body = undefined) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const json = await res.json()
  return { status: res.status, json }
}

describe('1. SQLite 极简 6 表 & AES-256-GCM 凭据加密仓', () => {
  it('创建全部 6 张核心业务表并启用 WAL（文件模式）且金库 0 明文回显', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heyang-social-db-'))
    const dbPath = path.join(tmpDir, 'social-workbench.db')
    const keyPath = path.join(tmpDir, '.vault.key')
    try {
      const db = openDatabase(dbPath)
      const journalMode = db.prepare('PRAGMA journal_mode').get()
      assert.equal(String(journalMode.journal_mode).toLowerCase(), 'wal')

      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => r.name)
      for (const coreTable of CORE_TABLES) {
        assert.ok(tables.includes(coreTable), `Missing core table: ${coreTable}`)
      }

      const vault = new CredentialVault(db, { vaultKeyPath: keyPath })
      const plainSecret = 'demo-secret-998877665544332211'
      const saved = vault.setItem({
        key: 'WEBHOOK_TOKEN',
        value: plainSecret,
        label: '测试 Webhook',
        provider: 'custom',
      })
      assert.equal(saved.encrypted, true)
      assert.equal(saved.algorithm, 'aes-256-gcm')
      assert.ok(!saved.masked.includes(plainSecret))

      const listed = vault.listItems()
      assert.equal(listed.length, 1)
      assert.ok(!JSON.stringify(listed).includes(plainSecret))

      const rawDbRow = db.prepare('SELECT * FROM vault_secrets WHERE key_name = ?').get('WEBHOOK_TOKEN')
      assert.ok(!JSON.stringify(rawDbRow).includes(plainSecret))
      assert.equal(vault.getSecretInternal('WEBHOOK_TOKEN'), plainSecret)

      const redacted = vault.redactText(`Prompt containing ${plainSecret} inside`)
      assert.ok(!redacted.includes(plainSecret))
      assert.ok(redacted.includes('[REDACTED_VAULT_SECRET]'))

      const del = vault.deleteItem('WEBHOOK_TOKEN')
      assert.equal(del.deleted, true)
      db.close()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('2. 适配器安全规则：抖音 24h 会话到期前 2h 预警 & 知乎 00:00~07:00 维护窗', () => {
  it('抖音适配器在会话剩余 <=2h 时触发 renew_warning', () => {
    const dy = new DouyinOfficialAdapter({ execFileFn: makeMockExecFile({ 'douyin-open-cli': 'douyin-open-cli 1.2.0' }) })
    const now = new Date('2026-12-06T10:00:00Z')
    const soonExpire = {
      id: 'acc_dy_1',
      handle: 'heyang_dy',
      status: 'active',
      auth_expires_at: new Date('2026-12-06T11:30:00Z').toISOString(),
      daily_quota: 5,
      daily_used: 1,
    }
    const status = dy.getAuthStatus(soonExpire, now)
    assert.equal(status.renew_warning, true)
    assert.equal(status.status, 'expiring_soon')
    assert.equal(status.hours_remaining, 1.5)
  })

  it('知乎适配器精确拦截 00:00~07:00 (UTC+8) 维护窗并在 09:30 放行', () => {
    const inNight = checkZhihuMaintenanceWindow(new Date('2026-12-06T03:20:00+08:00'))
    assert.equal(inNight.in_maintenance_window, true)

    const inDay = checkZhihuMaintenanceWindow(new Date('2026-12-06T09:30:00+08:00'))
    assert.equal(inDay.in_maintenance_window, false)

    const zhihu = new ZhihuAdapter()
    const preNight = zhihu.preflightPublish(
      { title: '盐言短篇测试标题', body: '这是一段超过八十字的知乎盐言测试正文，用于验证维护窗告警与右豹关键词核对是否精确命中。'.repeat(2), youbao_keyword: '盐言暗号' },
      { now: new Date('2026-12-06T02:15:00+08:00') },
    )
    assert.equal(preNight.maintenance_window.in_maintenance_window, true)
    assert.ok(preNight.warnings.some((w) => w.code === 'ZHIHU_MAINTENANCE_WINDOW'))
    assert.ok(preNight.warnings.some((w) => w.code === 'YOUBAO_KEYWORD_NOT_IN_BODY'))
  })
})

describe('3. 全量 HTTP API（双前缀等价）+ SSE + Relay 草稿箱硬锁 + 图文 Gate2 + 云盘协同', () => {
  it('完整端到端跑通全部锁定路由与安全不变量', async () => {
    const runtime = createAppRuntime({
      dbPath: ':memory:',
      port: 0,
      mcpPort: 0,
      execFileFn: makeMockExecFile({ gh: 'gh version 2.65.0' }),
      fetchFn: makeMockFetch({ panOnline: true, magpieOnline: false }),
    })
    const httpSvc = createSocialHttpServer(runtime)
    const { url: baseUrl } = await httpSvc.start({ host: '127.0.0.1', port: 0 })

    try {
      // 3.1 双前缀等价校验 (/api/health === /api/social-workbench/health)
      const h1 = await httpJson(baseUrl, 'GET', '/api/health')
      const h2 = await httpJson(baseUrl, 'GET', '/api/social-workbench/health')
      assert.equal(h1.status, 200)
      assert.equal(h2.status, 200)
      assert.equal(h1.json.server_mode, 'social_draft_only')
      assert.equal(h1.json.safety_lock, 'draft_only')
      assert.equal(h1.json.allow_paid_fallback, false)
      assert.equal(h2.json.product_name, h1.json.product_name)

      // 3.2 适配器探针
      const adaptersRes = await httpJson(baseUrl, 'POST', '/api/adapters/probe')
      assert.equal(adaptersRes.status, 200)
      assert.equal(adaptersRes.json.total, 7)
      assert.equal(adaptersRes.json.installed_count, 1)

      // 3.3 账号增查删
      const accCreate = await httpJson(baseUrl, 'POST', '/api/accounts', {
        platform: 'douyin',
        handle: 'merziller_dy',
        display_name: '禾杨主号',
        daily_quota: 5,
      })
      assert.equal(accCreate.status, 201)
      const accId = accCreate.json.account.id
      const accList = await httpJson(baseUrl, 'GET', '/api/accounts')
      assert.equal(accList.json.total, 1)
      assert.ok(accList.json.accounts[0].auth_expires_at)

      // 3.4 抖音 CSV + 样例导入 + 免费诊断官（强传 allow_paid_fallback: true 仍必须恒定 false）
      const csvImport = await httpJson(baseUrl, 'POST', '/api/analytics/douyin/import', {
        csv_text: '作品标题,播放量,点赞数,评论数,分享数,2秒跳出率,5秒留存率,完播率\nCSV测试爆款,15200,910,88,210,27.5%,56.2%,24.8%',
      })
      assert.equal(csvImport.status, 200)
      assert.equal(csvImport.json.imported_count, 1)
      assert.equal(csvImport.json.items[0].traffic_pool, '10,000')
      assert.equal(csvImport.json.items[0].drop_2s_rate, 27.5)

      const sampleImport = await httpJson(baseUrl, 'POST', '/api/social-workbench/analytics/douyin/import', {
        use_sample: true,
      })
      assert.equal(sampleImport.status, 200)
      assert.ok(sampleImport.json.imported_count >= 6)

      const dyOverview = await httpJson(baseUrl, 'GET', '/api/analytics/douyin/overview')
      assert.equal(dyOverview.status, 200)
      assert.ok(dyOverview.json.total_videos >= 7)
      assert.equal(dyOverview.json.allow_paid_fallback, false)

      const diagRes = await httpJson(baseUrl, 'POST', '/api/analytics/douyin/diagnose', {
        allow_paid_fallback: true, // 尝试越权请求付费回退
      })
      assert.equal(diagRes.status, 200)
      assert.equal(diagRes.json.diagnostic.allow_paid_fallback, false)
      assert.equal(diagRes.json.diagnostic.paid_fallback_blocked, true)
      assert.equal(diagRes.json.diagnostic.engine, 'local_rule_engine')
      assert.equal(diagRes.json.diagnostic.hooks.length, 3)

      // 3.5 Magpie 3:4 批量图文工厂 + Gate 2 首篇试跑暂停审批
      const genRes = await httpJson(baseUrl, 'POST', '/api/atelier/generate', {
        topic: '零依赖抖音官方CLI复盘实战',
        count: 4,
      })
      assert.equal(genRes.status, 200)
      assert.equal(genRes.json.generated_count, 1)
      assert.equal(genRes.json.gate2_required, true)
      assert.equal(genRes.json.gate2_status, 'pending_approval')
      assert.equal(genRes.json.allow_paid_fallback, false)
      assert.ok(genRes.json.pilot_card.svg_markup.includes('<svg'))

      const approveRes = await httpJson(baseUrl, 'POST', '/api/atelier/approve-gate2', {
        batch_id: genRes.json.batch_id,
        approve: true,
      })
      assert.equal(approveRes.status, 200)
      assert.equal(approveRes.json.total_generated, 4)
      const uniqueVariants = new Set(approveRes.json.cards.map((c) => c.style_variant))
      assert.equal(uniqueVariants.size, 4, '4 cards must have 4 distinct dedup layout variants')

      const cardsList = await httpJson(baseUrl, 'GET', `/api/atelier/cards?batch_id=${genRes.json.batch_id}`)
      assert.equal(cardsList.json.total, 4)

      // 3.6 知乎预检 & 右豹 2h 回填
      const zhPre = await httpJson(baseUrl, 'POST', '/api/zhihu/preflight', {
        title: '盐言短篇推理推文',
        body: '开篇强冲突测试段落，带关键词「青灯案」。'.repeat(6),
        youbao_keyword: '青灯案',
        now: '2026-12-06T01:30:00+08:00',
      })
      assert.equal(zhPre.status, 200)
      assert.equal(zhPre.json.preflight.maintenance_window.in_maintenance_window, true)

      const ybRes = await httpJson(baseUrl, 'POST', '/api/zhihu/youbao-backfill', {
        title: '盐言短篇推理推文',
        youbao_keyword: '青灯案',
        external_url: 'https://zhuanlan.zhihu.com/p/123456',
      })
      assert.equal(ybRes.status, 200)
      assert.equal(ybRes.json.job.status, 'backfilled')
      const zhJobs = await httpJson(baseUrl, 'GET', '/api/zhihu/jobs')
      assert.equal(zhJobs.json.jobs.length, 1)

      // 3.7 云盘工坊协同（在线过滤 private_only 与本机路径）+ 口令生成 + 归因
      const panPkgs = await httpJson(baseUrl, 'GET', '/api/synergy/pan-packages')
      assert.equal(panPkgs.status, 200)
      assert.equal(panPkgs.json.online, true)
      assert.equal(panPkgs.json.packages.length, 1, 'private_only item must be filtered out')
      assert.equal(panPkgs.json.packages[0].localPath, undefined, 'localPath must never be exposed')

      const guideRes = await httpJson(baseUrl, 'POST', '/api/synergy/generate-guide', {
        package_id: 'lib_public_01',
        package_title: '公开高转存 15GB 创作者素材大包',
        quark_keyword: '创作者包',
      })
      assert.equal(guideRes.status, 200)
      assert.equal(guideRes.json.guide.quark_keyword, '创作者包')

      const attrRes = await httpJson(baseUrl, 'POST', '/api/synergy/attribution', {
        platform: 'douyin',
        content_title: '测试引流视频',
        pan_package_id: 'lib_public_01',
        clicks: 240,
        transfers: 32,
        github_stars_delta: 18,
      })
      assert.equal(attrRes.status, 201)

      const synergyReport = await httpJson(baseUrl, 'GET', '/api/synergy/netdisk-report')
      assert.equal(synergyReport.status, 200)
      assert.equal(synergyReport.json.summary.total_transfers, 32)
      assert.equal(synergyReport.json.summary.total_github_stars_delta, 18)

      // 3.8 多端发布预检、幂等分发与越权 auto_publish 403 拦截
      const pubPre = await httpJson(baseUrl, 'POST', '/api/publish/preflight', {
        platform: 'douyin',
        title: '官方 CLI 实测演示',
        body: '零依赖一键复盘抖音 2s/5s 留存曲线。',
        include_variants: true,
      })
      assert.equal(pubPre.status, 200)
      const gateToken = pubPre.json.preflight.preview_gate_token
      assert.ok(gateToken.startsWith('pg_douyin_'))
      assert.ok(pubPre.json.preflight.platform_variants.zhihu)

      const pubDispatch1 = await httpJson(baseUrl, 'POST', '/api/publish/dispatch', {
        platform: 'douyin',
        title: '官方 CLI 实测演示',
        body: '零依赖一键复盘抖音 2s/5s 留存曲线。',
        mode: 'preview_gate',
        preview_gate_token: gateToken,
        idempotency_key: 'idem_test_001',
      })
      assert.equal(pubDispatch1.status, 200)
      assert.equal(pubDispatch1.json.idempotent_replay, false)

      const pubDispatch2 = await httpJson(baseUrl, 'POST', '/api/publish/dispatch', {
        platform: 'douyin',
        title: '官方 CLI 实测演示',
        body: '零依赖一键复盘抖音 2s/5s 留存曲线。',
        mode: 'preview_gate',
        preview_gate_token: gateToken,
        idempotency_key: 'idem_test_001',
      })
      assert.equal(pubDispatch2.json.idempotent_replay, true)
      assert.equal(pubDispatch2.json.job.id, pubDispatch1.json.job.id)

      const pubForbidden = await httpJson(baseUrl, 'POST', '/api/publish/dispatch', {
        platform: 'douyin',
        title: '越权测试',
        mode: 'auto_publish',
      })
      assert.equal(pubForbidden.status, 403)
      assert.equal(pubForbidden.json.code, 'DRAFT_ONLY_ENFORCED')

      const pubJobs = await httpJson(baseUrl, 'GET', '/api/publish/jobs')
      assert.ok(pubJobs.json.total >= 2)

      // 3.9 评论线索同步（空请求拒收 400，显式 use_sample 才加载样例）与防折叠回复草稿
      const emptySync = await httpJson(baseUrl, 'POST', '/api/comments/sync', {})
      assert.equal(emptySync.status, 400)
      assert.equal(emptySync.json.code, 'EMPTY_COMMENTS')

      const syncLeads = await httpJson(baseUrl, 'POST', '/api/comments/sync', { use_sample: true })
      assert.equal(syncLeads.status, 200)
      assert.equal(syncLeads.json.used_sample, true)
      assert.ok(syncLeads.json.high_intent_count >= 3)
      const leadId = syncLeads.json.leads[0].id
      const replyDraft = await httpJson(baseUrl, 'POST', `/api/comments/${leadId}/reply-draft`, {})
      assert.equal(replyDraft.status, 200)
      assert.equal(replyDraft.json.drafts.length, 3)

      const leadsGet = await httpJson(baseUrl, 'GET', '/api/comments/leads?min_score=40')
      assert.ok(leadsGet.json.total >= 3)

      // 3.10 金库 HTTP 路由 0 明文验证
      const vPost = await httpJson(baseUrl, 'POST', '/api/vault/items', {
        key: 'X_BEARER_TEST',
        value: 'super-secret-value-9911223344',
        provider: 'x',
      })
      assert.equal(vPost.status, 201)
      const vList = await httpJson(baseUrl, 'GET', '/api/vault/items')
      assert.equal(vList.json.plaintext_exposed, false)
      assert.ok(!JSON.stringify(vList.json).includes('super-secret-value-9911223344'))
      const vDel = await httpJson(baseUrl, 'DELETE', '/api/vault/items/X_BEARER_TEST')
      assert.equal(vDel.status, 200)

      // 3.11 Relay 共用 MV3 桥接 + 强锁草稿箱 403 硬拦截测试
      const regRes = await httpJson(baseUrl, 'POST', '/api/relay/register', {
        client_id: 'ext_cli_01',
        window_id: 'win_main',
        account_id: 'acc_xhs_1',
        platform_hints: ['xiaohongshu', 'zhihu'],
        ext_version: '1.0.0',
        mode_hint: 'experimental_semi_auto', // 客户端即使尝试提示半自动，服务端也强锁 social_draft_only
      })
      assert.equal(regRes.status, 200)
      assert.equal(regRes.json.server_mode, 'social_draft_only')
      assert.equal(regRes.json.safety_lock, 'draft_only')

      // 攻击测试 1: auto_publish -> 403
      const atk1 = await httpJson(baseUrl, 'POST', '/api/relay/enqueue', {
        platform: 'xiaohongshu',
        title: '攻击测试',
        auto_publish: true,
      })
      assert.equal(atk1.status, 403)
      assert.equal(atk1.json.code, 'DRAFT_ONLY_ENFORCED')

      // 攻击测试 2: experimental_semi_auto -> 403
      const atk2 = await httpJson(baseUrl, 'POST', '/api/relay/enqueue', {
        platform: 'xiaohongshu',
        title: '攻击测试2',
        safety_lock: 'experimental_semi_auto',
      })
      assert.equal(atk2.status, 403)
      assert.equal(atk2.json.code, 'DRAFT_ONLY_ENFORCED')

      // 合法草稿入队 -> 轮询 -> ack 回执
      const enqRes = await httpJson(baseUrl, 'POST', '/api/relay/enqueue', {
        platform: 'xiaohongshu',
        target_window_id: 'win_main',
        title: '合规草稿箱测试笔记',
        body: '仅预填草稿箱，人工 1 秒审核发布',
      })
      assert.equal(enqRes.status, 200)
      assert.equal(enqRes.json.task.safety_lock, 'draft_only')

      const pollRes = await httpJson(baseUrl, 'GET', '/api/relay/poll?client_id=ext_cli_01&window_id=win_main')
      assert.equal(pollRes.status, 200)
      assert.equal(pollRes.json.server_mode, 'social_draft_only')
      assert.equal(pollRes.json.task.task_id, enqRes.json.task.task_id)

      const ackRes = await httpJson(baseUrl, 'POST', '/api/relay/ack', {
        client_id: 'ext_cli_01',
        window_id: 'win_main',
        task_id: enqRes.json.task.task_id,
        status: 'completed',
        message: '已预填完成，等待主理人确认发布',
      })
      assert.equal(ackRes.status, 200)
      assert.equal(ackRes.json.task.status, 'completed')

      const clientsRes = await httpJson(baseUrl, 'GET', '/api/relay/clients')
      assert.equal(clientsRes.json.online_count, 1)

      // 3.12 SSE 事件流 + 6 席 AI Agent 推流战队全链路协同
      const receivedEvents = []
      const sseReq = http.get(`${baseUrl}/api/events`, (res) => {
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          receivedEvents.push(chunk)
        })
      })
      await new Promise((r) => setTimeout(r, 80))

      const teamRes = await httpJson(baseUrl, 'POST', '/api/agents/dispatch', {
        agent_id: 'all',
        topic: '全战队联调实战主题',
        fast_mode: true,
        pace_ms: 5,
      })
      assert.equal(teamRes.status, 200)
      assert.equal(teamRes.json.steps.length, 6)
      assert.deepEqual(
        teamRes.json.steps.map((s) => s.agent_id),
        ['radar', 'diagnostic', 'atelier', 'sentinel', 'dispatch', 'synergy'],
      )

      await new Promise((r) => setTimeout(r, 80))
      sseReq.destroy()

      const joinedSse = receivedEvents.join('')
      assert.ok(joinedSse.includes('event: agent_pulse'), 'SSE should emit agent_pulse')
      assert.ok(joinedSse.includes('event: agent_handoff'), 'SSE should emit agent_handoff')

      // 3.13 首页总览（移除冗余废弃 6 席战队，含 ai_active 与 settings）+ 删除账号收尾
      const ovRes = await httpJson(baseUrl, 'GET', '/api/overview')
      assert.equal(ovRes.status, 200)
      assert.equal(ovRes.json.agent_team, undefined)
      assert.equal(ovRes.json.ai_active.preset, 'magpie')
      assert.equal(ovRes.json.settings.auto_batch_free_only, true)
      assert.equal(ovRes.json.security.allow_paid_fallback, false)

      const accDel = await httpJson(baseUrl, 'DELETE', `/api/accounts/${accId}`)
      assert.equal(accDel.status, 200)
    } finally {
      await httpSvc.stop()
      runtime.close()
    }
  })

  it('云盘工坊 (:43120) 离线时优雅降级返回演示合集绝不 500；Magpie 在线时仅选免费池命中 magpie_free', async () => {
    // 严格零费用过滤红线单元测试
    assert.equal(isStrictlyFreeTextModel({ id: 'auto/paid', owned_by: 'tokenshop', pricing: { prompt: '0.00001' } }), false)
    assert.equal(isStrictlyFreeTextModel({ id: 'fengbao-api/claude-sonnet-4', owned_by: 'fengbao-api' }), false)
    assert.equal(isStrictlyFreeTextModel({ id: 'gptfree-pool/gpt-image-2.6', owned_by: 'gptfree-pool', modalities: { output: ['image'] } }), false)
    assert.equal(isStrictlyFreeTextModel({ id: 'gptfree-pool/auto', owned_by: 'gptfree-pool', modalities: { output: ['text'] } }), true)
    assert.deepEqual(parseJsonFromModelText('<escape>{"ok":true}</escape>'), { ok: true })

    const runtime = createAppRuntime({
      dbPath: ':memory:',
      fetchFn: makeMockFetch({ panOnline: false, magpieOnline: true }),
    })
    try {
      const diag = await diagnoseDouyinRetention(
        runtime.db,
        { title: '测试 Magpie 在线诊断', views: 880, drop_2s_rate: 44.5 },
        { config: runtime.config, vault: runtime.vault, fetchFn: runtime.fetchFn },
      )
      assert.equal(diag.engine, 'magpie_free')
      assert.equal(diag.model, 'gptfree-pool/auto')
      assert.equal(diag.allow_paid_fallback, false)
      assert.equal(diag.fallback_reason, '')
      assert.equal(diag.hooks.length, 3)

      const httpSvc = createSocialHttpServer(runtime)
      const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })
      const panRes = await httpJson(url, 'GET', '/api/synergy/pan-packages')
      assert.equal(panRes.status, 200)
      assert.equal(panRes.json.online, false)
      assert.equal(panRes.json.source, 'offline_fallback_demo')
      assert.ok(panRes.json.packages.length >= 2)
      await httpSvc.stop()
    } finally {
      runtime.close()
    }
  })

  it('AI 领航驾驶舱 POST /api/copilot/chat（双前缀）+ 中文单位 CSV + SSE stage_pulse 全链路验证', async () => {
    const runtime = createAppRuntime({
      dbPath: ':memory:',
      execFileFn: makeMockExecFile({}),
      fetchFn: makeMockFetch({ panOnline: true, magpieOnline: true }),
    })
    const httpSvc = createSocialHttpServer(runtime)
    const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })

    const sseChunks = []
    const sseReq = http.get(`${url}/api/events`, (res) => {
      res.setEncoding('utf8')
      res.on('data', (c) => sseChunks.push(c))
    })
    await new Promise((r) => setTimeout(r, 60))

    try {
      // 真实抖音中文表头 CSV（含 BOM、引号逗号、万/千、%、00:55）
      const bomCsv = '\uFEFF作品标题,播放量,点赞数,评论数,分享数,视频时长,2秒跳出率,5秒留存率,完播率\n"告别500播放,实测破万","1.8万","1,250","1.5千",310,00:55,28.5%,54.2%,23.1%'
      const imp = await httpJson(url, 'POST', '/api/analytics/douyin/import', { csv_text: bomCsv })
      assert.equal(imp.status, 200)
      assert.equal(imp.json.items[0].views, 18000)
      assert.equal(imp.json.items[0].likes, 1250)
      assert.equal(imp.json.items[0].comments, 1500)
      assert.equal(imp.json.items[0].duration_sec, 55)

      // 1) diagnose_latest
      const copDiag = await httpJson(url, 'POST', '/api/copilot/chat', { action: 'diagnose_latest' })
      assert.equal(copDiag.status, 200)
      assert.equal(copDiag.json.ok, true)
      assert.equal(copDiag.json.action, 'diagnose_latest')
      assert.equal(copDiag.json.engine, 'magpie_free')
      assert.equal(copDiag.json.allow_paid_fallback, false)
      assert.ok(copDiag.json.steps.length >= 2)
      assert.ok(copDiag.json.quick_actions.length >= 2)

      // 2) create_cards（双前缀等价校验 + SVG 读取品牌署名、无程序员黑话）
      const copCards = await httpJson(url, 'POST', '/api/social-workbench/copilot/chat', {
        action: 'create_cards',
        topic: '零成本突破抖音 500 播放池',
        skip_magpie: true,
      })
      assert.equal(copCards.status, 200)
      assert.equal(copCards.json.data.batch.gate2_required, true)
      assert.ok(copCards.json.data.pilot_card.svg_markup.includes('禾杨推流工坊'))
      assert.ok(!copCards.json.data.pilot_card.svg_markup.includes('本机免费算力'))
      assert.ok(!copCards.json.data.pilot_card.svg_markup.includes('ALLOW_PAID_FALLBACK'))

      // 3) pick_pan_guide
      const copPan = await httpJson(url, 'POST', '/api/copilot/chat', { action: 'pick_pan_guide' })
      assert.equal(copPan.status, 200)
      assert.equal(copPan.json.data.pan_online, true)
      assert.ok(copPan.json.data.guide.quark_keyword)
      assert.ok(!JSON.stringify(copPan.json).includes('localPath'))

      // 4) prepare_draft
      const copDraft = await httpJson(url, 'POST', '/api/copilot/chat', {
        action: 'prepare_draft',
        topic: '创作者高转存合集实战',
        platform: 'zhihu',
      })
      assert.equal(copDraft.status, 200)
      assert.equal(Object.keys(copDraft.json.data.variants).length, 5)

      // 5) chat 自由问答（自然中文意图）
      const copFree = await httpJson(url, 'POST', '/api/copilot/chat', {
        message: '知乎几点不能发？',
        skip_magpie: true,
      })
      assert.equal(copFree.status, 200)
      assert.equal(copFree.json.action, 'chat')
      assert.ok(copFree.json.reply.includes('00:00~07:00'))

      await new Promise((r) => setTimeout(r, 80))
      const sseText = sseChunks.join('')
      assert.ok(sseText.includes('event: stage_pulse'), 'SSE should emit stage_pulse')
      assert.ok(sseText.includes('event: copilot_step'), 'SSE should emit copilot_step')
    } finally {
      sseReq.destroy()
      await httpSvc.stop()
      runtime.close()
    }
  })
})

describe('4. 双模 MCP Server (Streamable HTTP + Stdio JSON-RPC 2.0)', () => {
  it('Streamable HTTP /mcp 支持 initialize / tools/list / tools/call', async () => {
    const runtime = createAppRuntime({
      dbPath: ':memory:',
      execFileFn: makeMockExecFile({}),
      fetchFn: makeMockFetch({ panOnline: false, magpieOnline: false }),
    })
    const mcpSvc = createMcpHttpServer(runtime)
    const { url } = await mcpSvc.start({ host: '127.0.0.1', port: 0 })

    try {
      const initRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      })
      const initJson = await initRes.json()
      assert.equal(initRes.status, 200)
      assert.equal(initJson.result.serverInfo.name, 'heyang-social-workbench')

      const listRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
      const listJson = await listRes.json()
      assert.equal(listJson.result.tools.length, MCP_TOOLS.length)

      const callRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'social_probe_and_sync_metrics',
            arguments: { use_sample: true },
          },
        }),
      })
      const callJson = await callRes.json()
      assert.equal(callJson.result.isError, false)
      assert.ok(callJson.result.structuredContent.douyin_overview.total_videos >= 6)

      const copMcpRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'social_copilot_run',
            arguments: { action: 'pick_pan_guide' },
          },
        }),
      })
      const copMcpJson = await copMcpRes.json()
      assert.equal(copMcpJson.result.isError, false)
      assert.equal(copMcpJson.result.structuredContent.ok, true)
      assert.equal(copMcpJson.result.structuredContent.allow_paid_fallback, false)
    } finally {
      await mcpSvc.stop()
      runtime.close()
    }
  })

  it('CLI --mcp-stdio 纯净 JSON-RPC 往返且 stdout 零杂讯', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heyang-social-stdio-'))
    try {
      const child = spawn(process.execPath, [path.join(REPO_ROOT, 'bin', 'heyang-social-cli.mjs'), '--mcp-stdio'], {
        env: { ...process.env, SOCIAL_DATA_DIR: tmpDataDir },
        stdio: ['pipe', 'pipe', 'pipe'],
      })

      const responses = []
      let buf = ''
      const donePromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Stdio MCP timeout')), 8000)
        child.stdout.on('data', (chunk) => {
          buf += chunk.toString('utf8')
          const lines = buf.split('\n')
          buf = lines.pop() || ''
          for (const line of lines) {
            if (!line.trim()) continue
            responses.push(JSON.parse(line))
            if (responses.length >= 2) {
              clearTimeout(timer)
              resolve()
            }
          }
        })
        child.on('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
      })

      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'initialize', params: {} })}\n`)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} })}\n`)

      await donePromise
      const exited = new Promise((resolve) => child.once('close', resolve))
      child.stdin.end()
      await exited

      assert.equal(responses[0].id, 10)
      assert.equal(responses[0].result.serverInfo.name, 'heyang-social-workbench')
      assert.equal(responses[1].id, 11)
      assert.equal(responses[1].result.tools.length, MCP_TOOLS.length)
    } finally {
      fs.rmSync(tmpDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 })
    }
  })
})

describe('5. 环境自举探针与开源发版安全门禁', () => {
  it('bootstrap-deps.mjs 能零依赖探测 Node >=22.13 及 7 平台 CLI', async () => {
    const res = await detectDependencies({
      rootDir: REPO_ROOT,
      execFileFn: makeMockExecFile({ xurl: 'xurl 0.5.0' }),
    })
    assert.equal(res.ok, true)
    assert.equal(res.node.ok, true)
    assert.equal(res.clis.length, 7)
    assert.equal(res.summary.installed_count, 1)
  })

  it('release-guard.mjs 扫描当前仓库 0 项拦截（含纯 ASCII + CRLF .bat 校验）', () => {
    const guard = runReleaseGuard({ rootDir: REPO_ROOT })
    assert.equal(
      guard.ok,
      true,
      `release-guard findings: ${JSON.stringify(guard.findings, null, 2)}`,
    )
    assert.ok(guard.scannedCount >= 15)
  })

  it('HTTP 静态托管防路径穿越 + 可选 Bearer Token 鉴权 + 404 处理', async () => {
    const runtime = createAppRuntime({
      dbPath: ':memory:',
      accessToken: 'local-test-bearer-999',
      execFileFn: makeMockExecFile({}),
      fetchFn: makeMockFetch({ panOnline: false, magpieOnline: false }),
    })
    const httpSvc = createSocialHttpServer(runtime)
    const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })
    try {
      // /api/health 免鉴权
      const health = await fetch(`${url}/api/health`)
      assert.equal(health.status, 200)

      // 缺少 Bearer Token 返回 401
      const unauth = await fetch(`${url}/api/accounts`)
      assert.equal(unauth.status, 401)

      // 正确 Bearer Token 返回 200
      const authed = await fetch(`${url}/api/accounts`, {
        headers: { Authorization: 'Bearer local-test-bearer-999' },
      })
      assert.equal(authed.status, 200)

      // 静态托管防路径穿越（绝不暴露 package.json 等服务端源码）
      const trav = await fetch(`${url}/..%2fpackage.json`)
      assert.ok(trav.status === 403 || trav.status === 404, `Unexpected traversal status: ${trav.status}`)

      // 未知 API 路由返回 404 JSON
      const notFound = await fetch(`${url}/api/non-existent-route`, {
        headers: { Authorization: 'Bearer local-test-bearer-999' },
      })
      assert.equal(notFound.status, 404)
    } finally {
      await httpSvc.stop()
      runtime.close()
    }
  })

  it('MCP 工具调用严格继承 draft_only 安全硬锁，拒绝越权 auto_publish', async () => {
    const runtime = createAppRuntime({
      dbPath: ':memory:',
      execFileFn: makeMockExecFile({}),
      fetchFn: makeMockFetch({ panOnline: false, magpieOnline: false }),
    })
    const mcpSvc = createMcpHttpServer(runtime)
    const { url } = await mcpSvc.start({ host: '127.0.0.1', port: 0 })
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: {
            name: 'social_relay_enqueue_draft',
            arguments: {
              platform: 'xiaohongshu',
              title: 'MCP越权攻击测试',
              auto_publish: true,
            },
          },
        }),
      })
      const json = await res.json()
      assert.equal(json.result.isError, true)
      assert.ok(json.result.content[0].text.includes('DRAFT_ONLY_ENFORCED'))
    } finally {
      await mcpSvc.stop()
      runtime.close()
    }
  })
})

describe('6. 开放式多模型 AI 路由 + 精准防烧钱护栏 + 5 处套壳假跑清零 + 全部 P1/P2 Bug 回归', () => {
  it('多模型 CRUD + AES 零明文托管 + 模型探测 + 实测连通 + 手动尊重主模型 vs 后台批跑防烧钱', async () => {
    const capturedRequests = []
    const customMockFetch = async (url, init = {}) => {
      const u = String(url)
      const authHeader = init.headers?.Authorization || ''
      const bodyObj = init.body ? JSON.parse(init.body) : null
      capturedRequests.push({ url: u, authHeader, body: bodyObj })

      if (u === 'https://api.deepseek.com/v1/models') {
        assert.equal(authHeader, 'Bearer sk-demo-fake-deepseek-key-00000001')
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'deepseek-chat', owned_by: 'deepseek' },
              { id: 'deepseek-reasoner', owned_by: 'deepseek' },
            ],
          }),
        }
      }

      if (u === 'https://api.deepseek.com/v1/chat/completions') {
        assert.equal(authHeader, 'Bearer sk-demo-fake-deepseek-key-00000001')
        // 核验 API Key 密文绝不进入任何 Prompt 正文
        assert.ok(!JSON.stringify(bodyObj.messages).includes('sk-demo-fake-deepseek-key-00000001'))
        const userText = bodyObj.messages.map((m) => m.content).join('\n')

        // 1) 连通性测试
        if (userText.includes('确认连通正常')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{ message: { content: '连接正常，随时可以创作！' } }],
            }),
          }
        }
        // 2) Gate 2 批产 3:4 剩余卡片
        if (userText.includes('一次性创作') && userText.includes('差异化干货图文卡片')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    cards: [
                      {
                        seq_index: 2,
                        tag: '02 · 轻纺选品',
                        title: '柯桥泡泡布爆款花型 3 招避坑',
                        subtitle: '针对面料档口主理人的低退货率实测清单',
                        bullets: ['泡泡布克重先看回弹度，避免下水缩率超标', '格条对格损耗提前算进报价单', '色卡拍照统一用 5500K 自然光防色差'],
                        cta: '收藏这份泡泡布选品自检表',
                      },
                      {
                        seq_index: 3,
                        tag: '03 · 档口转化',
                        title: '老客复购率翻倍的寄样话术',
                        subtitle: '让服装厂采购看完样布当天就下大货',
                        bullets: ['寄样附 1 张水洗标与大货交期承诺卡', '针对童装客户重点标注 A 类母婴安全检测', '发完样布 48 小时精准回访跟进试衣反馈'],
                        cta: '评论「样卡」领寄样清单模板',
                      },
                    ],
                  }),
                },
              }],
            }),
          }
        }
        // 3) 首张 3:4 卡片
        if (userText.includes('首张试跑封面')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    tag: '01 · 档口痛点',
                    title: '轻纺城泡泡布怎么拍出高级感？',
                    subtitle: '手机也能拍出品牌大货质感，转化涨 3 倍',
                    bullets: ['侧逆光 45 度凸显泡泡布立体凹凸肌理', '搭配原纱成分标签卡建立第一眼信任', '3 秒近景揉捏测试直接打消起皱顾虑'],
                    cta: '先码住，明天档口拍样直接照做',
                  }),
                },
              }],
            }),
          }
        }
        // 4) 一鱼多吃 5 平台改写
        if (userText.includes('一鱼多吃') && userText.includes('5 平台')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    douyin: { title: '3秒看懂泡泡布怎么选不踩坑', body: '开场直接揉捏对比，好面料一秒回弹！去定制站搜面料合集。', tags: ['柯桥面料', '泡泡布', '服装采购'] },
                    xiaohongshu: { title: '轻纺城老行家总结的泡泡布攻略', body: '整理了 3 条采购必看细节，建议收藏！', tags: ['面料分享', '轻纺城', '童装面料'] },
                    zhihu: { title: '如何科学判断色织泡泡布的品质与大货交期？', body: '先说结论：判断泡泡布品质不能只看表面纹理，要从纱支密度、水洗缩率与色牢度三个核心指标综合评估，避免大货返工。', tags: ['纺织面料', '供应链'] },
                    bilibili: { title: '【实地评测】轻纺城 5 款热销泡泡布横向拉扯水洗测试', body: '本期实测 5 款畅销格条泡泡布在水洗后的表现。', tags: ['轻纺城', '面料测评'] },
                    x: { title: 'Keqiao Seersucker Fabric Guide', body: '3 key metrics to inspect woven seersucker before bulk orders.', tags: ['Textiles', 'Sourcing'] },
                  }),
                },
              }],
            }),
          }
        }
        // 5) 评论定制回复
        if (userText.includes('量身定制 3 条口语化')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    drafts: [
                      '这款泡泡布色卡清单我整理在主页聚合页啦，搜「泡泡布」就能看清规格和克重哦！',
                      '童装和夏装都很合适～完整水洗参数已经同步更新到自定义落地页，按关键词搜一下直达。',
                      '谢谢询问！现货花型目录在首评置顶写的入口里随时可查，需要寄样也可以看简介交流群。',
                    ],
                  }),
                },
              }],
            }),
          }
        }
        // 6) 多轮副驾对话（验证收到 history）
        const hasHistoryMsg = bodyObj.messages.some((m) => m.role === 'assistant' && m.content.includes('第 2 版：为什么你的视频总卡 500'))
        if (hasHistoryMsg) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{ message: { content: '已按你要求把第 2 版改得更接地气：拍了十条还是 500 播放？不是你不够努力，是前两秒就把人劝退了！' } }],
            }),
          }
        }
        // 7) 抖音诊断
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: bodyObj.model,
            choices: [{
              message: {
                content: JSON.stringify({
                  summary: 'DeepSeek 深度诊断：最新作品前 2 秒镜头静止，需立刻换成果特写。',
                  hooks: [
                    { version: 'A', opening_3s: '直接亮出成品对比', visual_cue: '全屏特写', expected_lift: '+11%' },
                    { version: 'B', opening_3s: '别再踩这个坑了', visual_cue: '双屏对比', expected_lift: '+9%' },
                    { version: 'C', opening_3s: '免费清单直接送', visual_cue: '白字大标', expected_lift: '+13%' },
                  ],
                  cta_suggestions: [{ slot: '首评', text: '评论区领清单' }],
                }),
              },
            }],
          }),
        }
      }

      if (u.includes(':3425/v1/models')) {
        throw new Error('ECONNREFUSED')
      }
      throw new Error(`Unexpected fetch URL in customMockFetch: ${u}`)
    }

    const runtime = createAppRuntime({
      dbPath: ':memory:',
      execFileFn: makeMockExecFile({}),
      fetchFn: customMockFetch,
    })
    const httpSvc = createSocialHttpServer(runtime)
    const mcpSvc = createMcpHttpServer(runtime)
    const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })
    const { url: mcpUrl } = await mcpSvc.start({ host: '127.0.0.1', port: 0 })

    try {
      // 1. 默认自动播种本机 Magpie + 10 套预设
      const initList = await httpJson(url, 'GET', '/api/ai/providers')
      assert.equal(initList.status, 200)
      assert.equal(initList.json.providers.length, 1)
      assert.equal(initList.json.active_provider_id, 'prov_local_magpie')
      assert.equal(initList.json.auto_batch_free_only, true)
      assert.ok(initList.json.presets.length >= 10)

      // 2. 新增 DeepSeek 供应商并激活，核验 API Key 0 明文回显且加密落入 vault_secrets
      const addRes = await httpJson(url, 'POST', '/api/social-workbench/ai/providers', {
        name: 'DeepSeek 主力写作',
        preset: 'deepseek',
        base_url: 'https://api.deepseek.com',
        model_id: 'deepseek-chat',
        api_key: 'sk-demo-fake-deepseek-key-00000001',
        activate: true,
      })
      assert.equal(addRes.status, 200)
      const dsId = addRes.json.provider.id
      assert.equal(addRes.json.provider.is_active, true)
      assert.equal(addRes.json.provider.has_api_key, true)
      assert.equal(addRes.json.provider.is_free_or_local, false)
      assert.ok(!JSON.stringify(addRes.json).includes('sk-demo-fake-deepseek-key-00000001'))

      const listAfterAdd = await httpJson(url, 'GET', '/api/ai/providers')
      assert.ok(!JSON.stringify(listAfterAdd.json).includes('sk-demo-fake-deepseek-key-00000001'))
      assert.equal(listAfterAdd.json.active_provider_id, dsId)

      // 3. 探测模型列表（从金库解密 Bearer Token 请求 /v1/models）
      const probeRes = await httpJson(url, 'POST', '/api/ai/providers/probe-models', { provider_id: dsId })
      assert.equal(probeRes.status, 200)
      assert.equal(probeRes.json.online, true)
      assert.equal(probeRes.json.models.length, 2)

      // 4. 真实连通测速
      const testRes = await httpJson(url, 'POST', `/api/ai/providers/${dsId}/test`, {})
      assert.equal(testRes.status, 200)
      assert.equal(testRes.json.ok, true)
      assert.equal(testRes.json.engine, 'ai_provider')
      assert.ok(testRes.json.reply_preview.includes('连接正常'))

      // 5. 更新用户自定义设置（落地页、社群、署名）
      const setRes = await httpJson(url, 'PUT', '/api/settings', {
        so_guide_url: 'https://my-custom-site.example.com',
        community_contact: '私域交流频道 #8899',
        brand_signature: '子墨编辑室',
      })
      assert.equal(setRes.status, 200)
      assert.equal(setRes.json.settings.brand_signature, '子墨编辑室')

      // 6. 验证「手动交互直接用用户亲选主模型」vs「auto_batch 在 auto_batch_free_only=true 下绝不调收费模型」
      // 先删除本机 Magpie 仅剩 DeepSeek 付费供应商，测试 auto_batch 精准拦截！
      const delMagpie = await httpJson(url, 'DELETE', '/api/ai/providers/prov_local_magpie')
      assert.equal(delMagpie.status, 200)

      // 导入两条不同时间的抖音作品，检验默认选最新一条 vs pick_mode: 'worst_2s'
      await httpJson(url, 'POST', '/api/analytics/douyin/import', {
        items: [
          { item_id: 'old_worst', title: '较早但2秒跳出极差的作品', publish_time: '2026-12-01T10:00:00Z', views: 520, drop_2s_rate: 62.5, stay_5s_rate: 25 },
        ],
      })
      await new Promise((r) => setTimeout(r, 15))
      await httpJson(url, 'POST', '/api/analytics/douyin/import', {
        items: [
          { item_id: 'newest_ok', title: '刚刚发布的最新作品', publish_time: '2026-12-06T12:00:00Z', views: 3800, drop_2s_rate: 31.0, stay_5s_rate: 52 },
        ],
      })

      // 6a. 手动交互 -> 选最新作品 + 直连 DeepSeek 主模型成功！
      const manualDiag = await httpJson(url, 'POST', '/api/analytics/douyin/diagnose', {})
      assert.equal(manualDiag.status, 200)
      assert.equal(manualDiag.json.diagnostic.metric_title, '刚刚发布的最新作品')
      assert.equal(manualDiag.json.diagnostic.engine, 'ai_provider')
      assert.equal(manualDiag.json.diagnostic.provider_name, 'DeepSeek 主力写作')

      // 6b. pick_mode: 'worst_2s' -> 选跳出率最差作品
      const worstDiag = await httpJson(url, 'POST', '/api/analytics/douyin/diagnose', { pick_mode: 'worst_2s', skip_magpie: true })
      assert.equal(worstDiag.json.diagnostic.metric_title, '较早但2秒跳出极差的作品')

      // 6c. 后台自动批跑 (auto_batch) 在 auto_batch_free_only=true 时精准拦截 DeepSeek 收费模型！
      const batchDiag = await httpJson(url, 'POST', '/api/analytics/douyin/diagnose', { execution_context: 'auto_batch' })
      assert.equal(batchDiag.status, 200)
      assert.equal(batchDiag.json.diagnostic.engine, 'local_rule_engine')
      assert.equal(batchDiag.json.diagnostic.blocked_by_auto_batch_guard, true)

      // 7. 干掉假 Gate 2 批产：生成第 1 张 + 批准后真调 AI 定制第 2~3 张，且 SVG 署名读取 brand_signature
      const genRes = await httpJson(url, 'POST', '/api/atelier/generate', {
        topic: '轻纺城泡泡布选品攻略',
        count: 3,
      })
      assert.equal(genRes.json.ai_generated, true)
      assert.ok(genRes.json.pilot_card.svg_markup.includes('子墨编辑室'))
      assert.ok(genRes.json.pilot_card.svg_markup.includes('width="900" height="1200"'))

      const approveRes = await httpJson(url, 'POST', '/api/atelier/approve-gate2', {
        batch_id: genRes.json.batch_id,
        approve: true,
      })
      assert.equal(approveRes.status, 200)
      assert.equal(approveRes.json.ai_generated, true)
      assert.equal(approveRes.json.total_generated, 3)
      assert.ok(approveRes.json.cards[1].title.includes('泡泡布'))
      assert.ok(approveRes.json.cards[2].title.includes('复购'))

      // 8. 干掉假 5 平台改写 + pan_guide 兼容 + MV3 分流（douyin 不塞 MV3，x -> x_twitter，wechat_mp 支持）
      const preRes = await httpJson(url, 'POST', '/api/publish/preflight', {
        platform: 'x',
        title: '柯桥泡泡布选品指南',
        body: '核心看克重与回弹',
        pan_guide: '去自定义落地页搜泡泡布',
        include_variants: true,
      })
      assert.equal(preRes.status, 200)
      assert.equal(preRes.json.preflight.variants_ai_generated, true)
      assert.equal(preRes.json.preflight.relay_supported, true)
      assert.ok(preRes.json.preflight.platform_variants.douyin.title.includes('泡泡布'))

      // 8a. 推送 X 到 MV3（带 PNG base64）-> 自动归一为 x_twitter 且进队列
      const dispX = await httpJson(url, 'POST', '/api/publish/dispatch', {
        platform: 'x',
        title: 'Keqiao Fabric Guide',
        body: '3 metrics for seersucker',
        mode: 'auto_draft',
        push_to_relay: true,
        images_base64: ['data:image/png;base64,iVBORw0KGgo='],
      })
      assert.equal(dispX.status, 200)
      assert.equal(dispX.json.relay_supported, true)
      assert.equal(dispX.json.relay_task.platform, 'x_twitter')
      assert.equal(dispX.json.relay_task.images_base64.length, 1)

      // 8b. 推送抖音并传 push_to_relay: true -> 绝不塞进 MV3 队列，返回 relay_supported: false + douyin_handoff！
      const dispDy = await httpJson(url, 'POST', '/api/publish/dispatch', {
        platform: 'douyin',
        title: '抖音口播测试',
        body: '前3秒直接出对比结果',
        mode: 'auto_draft',
        push_to_relay: true,
      })
      assert.equal(dispDy.status, 200)
      assert.equal(dispDy.json.relay_supported, false)
      assert.equal(dispDy.json.relay_task, null)
      assert.ok(dispDy.json.douyin_handoff.copy_pack.includes('抖音口播测试'))

      // 8c. 直接调 /api/relay/enqueue 传 douyin -> 400 RELAY_PLATFORM_UNSUPPORTED
      const badRelay = await httpJson(url, 'POST', '/api/relay/enqueue', {
        platform: 'douyin',
        title: '幽灵任务',
      })
      assert.equal(badRelay.status, 400)
      assert.equal(badRelay.json.code, 'RELAY_PLATFORM_UNSUPPORTED')

      // 8d. 公众号 wechat_mp 预检与入队 MV3 畅通无阻
      const dispWx = await httpJson(url, 'POST', '/api/publish/dispatch', {
        platform: 'wechat_mp',
        title: '公众号测试草稿',
        body: '公众号正文内容测试',
        mode: 'auto_draft',
        push_to_relay: true,
      })
      assert.equal(dispWx.status, 200)
      assert.equal(dispWx.json.relay_supported, true)
      assert.equal(dispWx.json.relay_task.platform, 'wechat_mp')

      // 9. 干掉假评论同步与假回复：粘贴 raw_text 导入真实评论 + 真 AI 生成 3 版防折叠回复
      const syncRaw = await httpJson(url, 'POST', '/api/comments/sync', {
        platform: 'xiaohongshu',
        content_title: '轻纺城泡泡布选品攻略',
        raw_text: '采购小李：请问这款泡泡布色卡链接在哪看？\n@服装厂王姐 求发一下童装A类检测报告和目录',
      })
      assert.equal(syncRaw.status, 200)
      assert.equal(syncRaw.json.used_sample, false)
      assert.equal(syncRaw.json.source, 'raw_text')
      assert.equal(syncRaw.json.synced_count, 2)
      assert.equal(syncRaw.json.leads[0].author_name, '采购小李')
      assert.equal(syncRaw.json.leads[1].author_name, '服装厂王姐')

      const aiReply = await httpJson(url, 'POST', `/api/comments/${syncRaw.json.leads[0].id}/reply-draft`, {})
      assert.equal(aiReply.status, 200)
      assert.equal(aiReply.json.ai_generated, true)
      assert.equal(aiReply.json.engine, 'ai_provider')
      assert.ok(aiReply.json.drafts[0].includes('泡泡布'))

      // 10. Copilot 多轮对话 history[] 上下文记忆验证
      const followUp = await httpJson(url, 'POST', '/api/copilot/chat', {
        message: '把第 2 版改得更接地气一点',
        history: [
          { role: 'user', content: '帮我想几个抖音开头' },
          { role: 'assistant', content: '第 1 版：3 秒看结果；第 2 版：为什么你的视频总卡 500 播放？' },
        ],
      })
      assert.equal(followUp.status, 200)
      assert.equal(followUp.json.action, 'chat')
      assert.equal(followUp.json.engine, 'ai_provider')
      assert.equal(followUp.json.history_turns_used, 1)
      assert.ok(followUp.json.reply.includes('接地气'))

      // 11. 网盘引导读取自定义设置 + 多渠道归因 (bilibili / xianyu) + 知乎 in_maintenance 兼容字段
      const guideRes = await httpJson(url, 'POST', '/api/synergy/generate-guide', {
        package_title: '轻纺城精选色卡包',
        quark_keyword: '色卡合集',
      })
      assert.equal(guideRes.json.guide.so_url, 'https://my-custom-site.example.com')
      assert.equal(guideRes.json.guide.community_contact, '私域交流频道 #8899')
      assert.ok(guideRes.json.guide.templates.comment_safe_reply.includes('my-custom-site.example.com'))

      const attrBili = await httpJson(url, 'POST', '/api/synergy/attribution', {
        platform: 'bilibili',
        content_title: 'B站实测视频',
        transfers: 12,
      })
      assert.equal(attrBili.status, 201)
      assert.equal(attrBili.json.attribution.platform, 'bilibili')
      assert.equal(attrBili.json.attribution.platform_label, 'B站')

      const attrXianyu = await httpJson(url, 'POST', '/api/synergy/attribution', {
        platform: 'xianyu',
        content_title: '闲鱼资料引流',
        transfers: 8,
      })
      assert.equal(attrXianyu.status, 201)
      assert.equal(attrXianyu.json.attribution.platform, 'xianyu')

      const zhWin = checkZhihuMaintenanceWindow(new Date('2026-12-06T03:00:00+08:00'))
      assert.equal(zhWin.in_maintenance_window, true)
      assert.equal(zhWin.in_maintenance, true)

      // 12. MCP 新增工具 social_ai_providers_status 返回当前算力且 0 明文回显
      const mcpRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 501,
          method: 'tools/call',
          params: { name: 'social_ai_providers_status', arguments: {} },
        }),
      })
      const mcpJson = await mcpRes.json()
      assert.equal(mcpJson.result.isError, false)
      assert.equal(mcpJson.result.structuredContent.active_provider_id, dsId)
      assert.ok(!JSON.stringify(mcpJson).includes('sk-demo-fake-deepseek-key-00000001'))

      // 13. 删除供应商后同时清空 AES 金库中的对应 API Key
      const delDs = await httpJson(url, 'DELETE', `/api/ai/providers/${dsId}`)
      assert.equal(delDs.status, 200)
      assert.equal(runtime.vault.getSecretInternal(`ai_key_${dsId}`), null)
    } finally {
      await mcpSvc.stop()
      await httpSvc.stop()
      runtime.close()
    }
  })

  it('config.mjs 同时兼容 PORT / HOST / MCP_PORT 与 SOCIAL_* 环境变量', () => {
    const prev = {
      SOCIAL_PORT: process.env.SOCIAL_PORT,
      PORT: process.env.PORT,
      SOCIAL_HOST: process.env.SOCIAL_HOST,
      HOST: process.env.HOST,
      SOCIAL_MCP_PORT: process.env.SOCIAL_MCP_PORT,
      MCP_PORT: process.env.MCP_PORT,
    }
    try {
      delete process.env.SOCIAL_PORT
      delete process.env.SOCIAL_HOST
      delete process.env.SOCIAL_MCP_PORT
      process.env.PORT = '44130'
      process.env.HOST = '127.0.0.1'
      process.env.MCP_PORT = '44131'
      const cfg = resolveConfig()
      assert.equal(cfg.port, 44130)
      assert.equal(cfg.host, '127.0.0.1')
      assert.equal(cfg.mcpPort, 44131)
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })
})

describe('7. 后端 V4：聚合模型目录 + 一键速切 + 全链路单次覆盖 + 追问不误跳诊断 + 本地背景图放行', () => {
  it('models-catalog 聚合缓存/强制刷新/降级 + quick-switch 持久化与 SSE + 6 端点单次覆盖不改全局默认 + 追问改稿不误跳诊断', async () => {
    const probeCounts = { magpie: 0, deepseek: 0, offline: 0, openaiNoKey: 0 }
    const chatInvocations = []

    const v4MockFetch = async (url, init = {}) => {
      const u = String(url)
      const bodyObj = init.body ? JSON.parse(init.body) : null

      if (u.includes('api.openai.com')) {
        probeCounts.openaiNoKey += 1
        throw new Error('Should not probe requires_api_key provider without API key')
      }

      if (u.includes('offline.invalid')) {
        probeCounts.offline += 1
        throw new Error('ECONNREFUSED')
      }

      if (u.includes(':3425/v1/models')) {
        probeCounts.magpie += 1
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'gptfree-pool/auto', owned_by: 'gptfree-pool', modalities: { output: ['text'] } },
              { id: 'fengbao-api/claude-sonnet-4', owned_by: 'fengbao-api', modalities: { output: ['text'] } },
              { id: 'tokenshop/gemini-2.5-pro', owned_by: 'tokenshop', pricing: { prompt: '0.00001' }, modalities: { output: ['text'] } },
            ],
          }),
        }
      }

      if (u === 'https://api.deepseek.com/v1/models') {
        probeCounts.deepseek += 1
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'deepseek-chat', owned_by: 'deepseek' },
              { id: 'deepseek-reasoner', owned_by: 'deepseek' },
            ],
          }),
        }
      }

      if (u.includes('/chat/completions')) {
        chatInvocations.push({ url: u, model: bodyObj?.model || '', messages: bodyObj?.messages || [] })
        const joined = (bodyObj?.messages || []).map((m) => m.content).join('\n')

        if (joined.includes('一次性创作') && joined.includes('差异化干货图文卡片')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    cards: [
                      {
                        seq_index: 2,
                        tag: '02 · 强模拆解',
                        title: '前 3 秒视觉反差怎么拉满？',
                        subtitle: '由覆盖模型定制的第 2 张差异化干货卡',
                        bullets: ['首帧直接展示改造前后同屏对比', '字幕字号占屏宽 75% 提升一眼可读性', '前 1.5 秒切一次近景操作特写'],
                        cta: '收藏这张前 3 秒自检卡',
                      },
                      {
                        seq_index: 3,
                        tag: '03 · 转化收口',
                        title: '评论区高转化自然指路公式',
                        subtitle: '由覆盖模型定制的第 3 张差异化干货卡',
                        bullets: ['用 4 字搜词代替生硬网址链接', '置顶评论先给干货总结再提示获取方式', '结尾抛二选一问题激发评论互动'],
                        cta: '评论区扣 1 领完整速查表',
                      },
                    ],
                  }),
                },
              }],
            }),
          }
        }

        if (joined.includes('首张试跑封面')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    tag: '01 · 钩子重构',
                    title: '3 秒留住 70% 观众的开头公式',
                    subtitle: '单次覆盖模型定制的 3:4 首张试跑封面',
                    bullets: ['第 0.5 秒直接抛核心收益数字', '用具体痛点代替泛泛寒暄', '画面与口播同步给强视觉锚点'],
                    cta: '码住对照修改下一条脚本',
                  }),
                },
              }],
            }),
          }
        }

        if (joined.includes('一鱼多吃') && joined.includes('5 平台')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    douyin: { title: '抖音单次覆盖改写版', body: '3 秒抛结果，实测留存飙升。', tags: ['抖音运营', '留存技巧'] },
                    xiaohongshu: { title: '小红书单次覆盖笔记', body: '整理好 3 步实操要点，建议先码住！', tags: ['自媒体干货', '爆款图文'] },
                    zhihu: { title: '如何用数据驱动提升短视频前 5 秒留存？', body: '先说结论：核心在于首帧视觉承诺与节奏密度控制，避免无效寒暄拉高 2 秒跳出率。', tags: ['短视频运营', '数据分析'] },
                    bilibili: { title: '【实测拆解】5 秒留存提升实战', body: '本期完整展示前 3 秒钩子对比。', tags: ['B站运营', '复盘'] },
                    x: { title: '3-Second Hook Formula', body: 'Lead with visual proof in frame one to slash early drop-off.', tags: ['Creator', 'Growth'] },
                  }),
                },
              }],
            }),
          }
        }

        if (joined.includes('量身定制 3 条口语化')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    drafts: [
                      '清单和实操模板我都放主页聚合页啦，搜「留存公式」直接就能看到哦～',
                      '这个工具纯免费开源的，按置顶评论的 4 字关键词搜一下就能直达完整包！',
                      '感谢关注！具体步骤整理在简介说明里了，有不清楚的地方随时评论区问我。',
                    ],
                  }),
                },
              }],
            }),
          }
        }

        if (joined.includes('抖音作品《')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    summary: `由 ${bodyObj.model} 完成的留存诊断：首帧静态过长，需立刻前置结果画面。`,
                    hooks: [
                      { version: 'A', opening_3s: '直接亮出实测对比', visual_cue: '全屏数据对比', expected_lift: '+10%' },
                      { version: 'B', opening_3s: '为什么卡在 500 池', visual_cue: '曲线红框', expected_lift: '+8%' },
                      { version: 'C', opening_3s: '免费方案直接抄作业', visual_cue: '清晰清单卡', expected_lift: '+12%' },
                    ],
                    cta_suggestions: [{ slot: '首评置顶', text: '去主页聚合页搜关键词直达' }],
                  }),
                },
              }],
            }),
          }
        }

        // 自由对话（含改写/追问）
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: bodyObj.model,
            choices: [{
              message: {
                content: `[${bodyObj.model}] 改写完成：别再干讲道理啦！前 2 秒直接甩结果对比，观众根本划不走！`,
              },
            }],
          }),
        }
      }

      throw new Error(`Unexpected URL in v4MockFetch: ${u}`)
    }

    const runtime = createAppRuntime({
      dbPath: ':memory:',
      execFileFn: makeMockExecFile({}),
      fetchFn: v4MockFetch,
    })
    const httpSvc = createSocialHttpServer(runtime)
    const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })

    const sseChunks = []
    const sseReq = http.get(`${url}/api/events`, (res) => {
      res.setEncoding('utf8')
      res.on('data', (c) => sseChunks.push(c))
    })
    await new Promise((r) => setTimeout(r, 60))

    try {
      // 准备多供应商：默认 prov_local_magpie + DeepSeek (有 Key 并激活) + OpenAI (无 Key) + Offline 自定义
      const addDs = await httpJson(url, 'POST', '/api/ai/providers', {
        name: 'DeepSeek V4',
        preset: 'deepseek',
        base_url: 'https://api.deepseek.com/v1',
        model_id: 'deepseek-chat',
        api_key: 'sk-demo-fake-v4-secret-00000009',
        activate: true,
      })
      assert.equal(addDs.status, 200)
      const dsId = addDs.json.provider.id

      const addOpenAiNoKey = await httpJson(url, 'POST', '/api/ai/providers', {
        name: 'OpenAI 未填密钥',
        preset: 'openai',
        base_url: 'https://api.openai.com/v1',
        model_id: 'gpt-4o-mini',
        activate: false,
      })
      assert.equal(addOpenAiNoKey.status, 200)
      const oaiId = addOpenAiNoKey.json.provider.id

      const addOffline = await httpJson(url, 'POST', '/api/ai/providers', {
        name: '离线自定义端点',
        preset: 'custom',
        base_url: 'http://offline.invalid:9999/v1',
        model_id: 'my-offline-model',
        activate: false,
      })
      assert.equal(addOffline.status, 200)
      const offId = addOffline.json.provider.id

      // 1) GET /api/ai/models-catalog 首次聚合（并发探测 + 无 Key 与离线优雅降级 + 0 明文回显）
      const cat1 = await httpJson(url, 'GET', '/api/ai/models-catalog')
      assert.equal(cat1.status, 200)
      assert.equal(cat1.json.ok, true)
      assert.equal(cat1.json.active_provider_id, dsId)
      assert.equal(cat1.json.active_model_id, 'deepseek-chat')
      assert.equal(cat1.json.auto_batch_free_only, true)
      assert.ok(Array.isArray(cat1.json.presets) && cat1.json.presets.length >= 10)
      assert.ok(!JSON.stringify(cat1.json).includes('sk-demo-fake-v4-secret-00000009'))

      const magpieCat = cat1.json.providers.find((p) => p.id === 'prov_local_magpie')
      assert.equal(magpieCat.online, true)
      assert.ok(magpieCat.models.some((m) => m.id === 'auto' && m.free === true))
      assert.ok(magpieCat.models.some((m) => m.id === 'gptfree-pool/auto' && m.free === true))
      assert.ok(magpieCat.models.some((m) => m.id === 'fengbao-api/claude-sonnet-4' && m.free === false && m.owned_by === 'fengbao-api'))

      const dsCat = cat1.json.providers.find((p) => p.id === dsId)
      assert.equal(dsCat.online, true)
      assert.equal(dsCat.has_api_key, true)
      assert.ok(dsCat.models.some((m) => m.id === 'deepseek-reasoner'))

      const oaiCat = cat1.json.providers.find((p) => p.id === oaiId)
      assert.equal(oaiCat.online, false)
      assert.equal(oaiCat.has_api_key, false)
      assert.ok(oaiCat.models.some((m) => m.id === 'gpt-4o-mini'))
      assert.equal(probeCounts.openaiNoKey, 0, '无 Key 云端供应商不应发起多余网络探测')

      const offCat = cat1.json.providers.find((p) => p.id === offId)
      assert.equal(offCat.online, false)
      assert.ok(offCat.models.some((m) => m.id === 'my-offline-model'))

      const beforeCachedCounts = { ...probeCounts }

      // 2) 第二次访问（双前缀等价）命中 90s 内存短缓存，0 上游网络探针
      const cat2 = await httpJson(url, 'GET', '/api/social-workbench/ai/models-catalog')
      assert.equal(cat2.status, 200)
      assert.equal(cat2.json.cached, true)
      assert.deepEqual(probeCounts, beforeCachedCounts)

      // 3) 带 ?refresh=1 强制并发实时重探
      const cat3 = await httpJson(url, 'GET', '/api/ai/models-catalog?refresh=1')
      assert.equal(cat3.status, 200)
      assert.equal(cat3.json.cached, false)
      assert.equal(probeCounts.magpie, beforeCachedCounts.magpie + 1)
      assert.equal(probeCounts.deepseek, beforeCachedCounts.deepseek + 1)
      assert.equal(probeCounts.offline, beforeCachedCounts.offline + 1)

      // 4) POST /api/ai/quick-switch 一键持久化切换至 Magpie 付费挂载模型 -> 智能更新 is_free_or_local=false + 广播 SSE
      const swPaid = await httpJson(url, 'POST', '/api/ai/quick-switch', {
        provider_id: 'prov_local_magpie',
        model_id: 'fengbao-api/claude-sonnet-4',
      })
      assert.equal(swPaid.status, 200)
      assert.equal(swPaid.json.ok, true)
      assert.equal(swPaid.json.active_provider_id, 'prov_local_magpie')
      assert.equal(swPaid.json.active_model_id, 'fengbao-api/claude-sonnet-4')
      assert.equal(swPaid.json.provider.is_active, true)
      assert.equal(swPaid.json.provider.is_free_or_local, false)

      await new Promise((r) => setTimeout(r, 60))
      const sseText = sseChunks.join('')
      assert.ok(sseText.includes('event: ai_provider_change'), 'quick-switch should broadcast ai_provider_change SSE')
      assert.ok(sseText.includes('fengbao-api/claude-sonnet-4'))

      // 验证 quick-switch 后 catalog 立即反映最新激活模型（仍走缓存无多余网络探测）
      const catAfterSwitch = await httpJson(url, 'GET', '/api/ai/models-catalog')
      assert.equal(catAfterSwitch.json.active_provider_id, 'prov_local_magpie')
      assert.equal(catAfterSwitch.json.active_model_id, 'fengbao-api/claude-sonnet-4')

      // 验证在 auto_batch + auto_batch_free_only=true 下，即使当前激活 Magpie 切了付费模型也绝不被后台批跑调用！
      const blockedBatch = await httpJson(url, 'POST', '/api/analytics/douyin/diagnose', {
        execution_context: 'auto_batch',
      })
      assert.equal(blockedBatch.status, 200)
      assert.equal(blockedBatch.json.diagnostic.blocked_by_auto_batch_guard, true)
      assert.equal(blockedBatch.json.diagnostic.engine, 'local_rule_engine')
      assert.equal(chatInvocations.length, 0, 'auto_batch 拦截时绝不向付费模型发请求')

      // 切回 Magpie auto（自动恢复 is_free_or_local=true），再切回 DeepSeek (deepseek-chat) 作为全局默认
      const swAuto = await httpJson(url, 'POST', '/api/social-workbench/ai/quick-switch', {
        provider_id: 'prov_local_magpie',
        model_id: 'auto',
      })
      assert.equal(swAuto.status, 200)
      assert.equal(swAuto.json.provider.is_free_or_local, true)

      const swDs = await httpJson(url, 'POST', '/api/ai/quick-switch', {
        provider_id: dsId,
        model_id: 'deepseek-chat',
      })
      assert.equal(swDs.status, 200)
      assert.equal(swDs.json.active_provider_id, dsId)
      assert.equal(swDs.json.active_model_id, 'deepseek-chat')

      // 5) 全链路 6 大 AI 端点单次临时覆盖 provider_id / model_id，不改全局默认！
      // 5.1 POST /api/copilot/chat：interactive 中临时指定 prov_local_magpie + 挂载强模型 fengbao-api/claude-sonnet-4 直连！
      const copOverride = await httpJson(url, 'POST', '/api/copilot/chat', {
        message: '帮我把这句开场白改写得更有画面感',
        provider_id: 'prov_local_magpie',
        model_id: 'fengbao-api/claude-sonnet-4',
      })
      assert.equal(copOverride.status, 200)
      assert.equal(copOverride.json.action, 'chat')
      assert.equal(copOverride.json.provider_id, 'prov_local_magpie')
      assert.equal(copOverride.json.model, 'fengbao-api/claude-sonnet-4')
      assert.ok(copOverride.json.provider_name)
      assert.ok(copOverride.json.reply.includes('fengbao-api/claude-sonnet-4'))

      // 5.2 POST /api/analytics/douyin/diagnose：临时覆盖 deepseek-reasoner，并校验 auto_batch 覆盖付费模型被硬拦截
      await httpJson(url, 'POST', '/api/analytics/douyin/import', {
        items: [{ item_id: 'v4_dy_1', title: 'V4 留存诊断测试作品', views: 2400, drop_2s_rate: 46.2, stay_5s_rate: 33.1 }],
      })
      const diagOverride = await httpJson(url, 'POST', '/api/analytics/douyin/diagnose', {
        provider_id: dsId,
        model_id: 'deepseek-reasoner',
      })
      assert.equal(diagOverride.status, 200)
      assert.equal(diagOverride.json.provider_id, dsId)
      assert.equal(diagOverride.json.provider_name, 'DeepSeek V4')
      assert.equal(diagOverride.json.model, 'deepseek-reasoner')
      assert.equal(diagOverride.json.diagnostic.provider_id, dsId)
      assert.equal(diagOverride.json.diagnostic.model, 'deepseek-reasoner')

      const diagBatchOverrideBlocked = await httpJson(url, 'POST', '/api/analytics/douyin/diagnose', {
        provider_id: 'prov_local_magpie',
        model_id: 'fengbao-api/claude-sonnet-4',
        execution_context: 'auto_batch',
      })
      assert.equal(diagBatchOverrideBlocked.status, 200)
      assert.equal(diagBatchOverrideBlocked.json.diagnostic.blocked_by_auto_batch_guard, true)
      assert.equal(diagBatchOverrideBlocked.json.diagnostic.engine, 'local_rule_engine')

      // 5.3 POST /api/atelier/generate：临时覆盖 deepseek-reasoner
      const genOverride = await httpJson(url, 'POST', '/api/atelier/generate', {
        topic: '抖音前 3 秒留存重构',
        count: 3,
        provider_id: dsId,
        model_id: 'deepseek-reasoner',
      })
      assert.equal(genOverride.status, 200)
      assert.equal(genOverride.json.ai_generated, true)
      assert.equal(genOverride.json.provider_id, dsId)
      assert.equal(genOverride.json.provider_name, 'DeepSeek V4')
      assert.equal(genOverride.json.model, 'deepseek-reasoner')

      // 5.4 POST /api/atelier/batches/:id/approve-gate2（含双前缀）：临时覆盖 Magpie 挂载强模型
      const batchId = genOverride.json.batch_id
      const approveOverride = await httpJson(
        url,
        'POST',
        `/api/social-workbench/atelier/batches/${encodeURIComponent(batchId)}/approve-gate2`,
        {
          approve: true,
          provider_id: 'prov_local_magpie',
          model_id: 'fengbao-api/claude-sonnet-4',
        },
      )
      assert.equal(approveOverride.status, 200)
      assert.equal(approveOverride.json.ai_generated, true)
      assert.equal(approveOverride.json.total_generated, 3)
      assert.equal(approveOverride.json.provider_id, 'prov_local_magpie')
      assert.equal(approveOverride.json.model, 'fengbao-api/claude-sonnet-4')

      // 5.5 POST /api/publish/preflight：include_variants + 临时覆盖 deepseek-reasoner
      const preOverride = await httpJson(url, 'POST', '/api/publish/preflight', {
        platform: 'xiaohongshu',
        title: '3 秒钩子实操指南',
        body: '开场直接给结果对比',
        include_variants: true,
        provider_id: dsId,
        model_id: 'deepseek-reasoner',
      })
      assert.equal(preOverride.status, 200)
      assert.equal(preOverride.json.provider_id, dsId)
      assert.equal(preOverride.json.provider_name, 'DeepSeek V4')
      assert.equal(preOverride.json.model, 'deepseek-reasoner')
      assert.equal(preOverride.json.preflight.provider_id, dsId)
      assert.equal(preOverride.json.preflight.variants_model, 'deepseek-reasoner')

      // 5.6 POST /api/comments/:id/reply-draft：临时覆盖 deepseek-reasoner
      const syncLead = await httpJson(url, 'POST', '/api/comments/sync', {
        platform: 'douyin',
        raw_text: '创作者小王：这套留存公式清单在哪领呀？',
      })
      const leadId = syncLead.json.leads[0].id
      const replyOverride = await httpJson(url, 'POST', `/api/comments/${leadId}/reply-draft`, {
        provider_id: dsId,
        model_id: 'deepseek-reasoner',
      })
      assert.equal(replyOverride.status, 200)
      assert.equal(replyOverride.json.ai_generated, true)
      assert.equal(replyOverride.json.provider_id, dsId)
      assert.equal(replyOverride.json.provider_name, 'DeepSeek V4')
      assert.equal(replyOverride.json.model, 'deepseek-reasoner')

      // 校验全局默认完全未被单次临时覆盖污染！
      const finalProviders = await httpJson(url, 'GET', '/api/ai/providers')
      assert.equal(finalProviders.json.active_provider_id, dsId)
      assert.equal(finalProviders.json.active_provider.model_id, 'deepseek-chat')
      const finalMagpie = finalProviders.json.providers.find((p) => p.id === 'prov_local_magpie')
      assert.equal(finalMagpie.model_id, 'auto')
      assert.equal(finalMagpie.is_free_or_local, true)

      // 6) 追问/改稿/润色不误跳留存诊断（即使提及“抖音”和“钩子”）
      assert.equal(inferActionFromMessage('帮我把这条抖音前 3 秒钩子改写得更接地气一点', false), 'chat')
      assert.equal(inferActionFromMessage('抖音钩子怎么写才能不让人划走？', false), 'chat')
      assert.equal(inferActionFromMessage('把上面的抖音钩子润色并缩短到 15 字', true), 'chat')
      assert.equal(inferActionFromMessage('换一版更吸睛的抖音钩子', false), 'chat')
      assert.equal(inferActionFromMessage('再给一版抖音开头', true), 'chat')
      assert.equal(inferActionFromMessage('把这段抖音开场重写一下', false), 'chat')
      assert.equal(inferActionFromMessage('复盘最近一条抖音', false), 'diagnose_latest')
      assert.equal(inferActionFromMessage('帮我诊断一下最近抖音的 2 秒跳出率', false), 'diagnose_latest')
      assert.equal(inferActionFromMessage('把这套文案改写成 5 平台草稿文案', false), 'prepare_draft')

      const copRewrite = await httpJson(url, 'POST', '/api/copilot/chat', {
        message: '帮我把这条抖音前 3 秒钩子润色改写得更接地气，换一版短一点的',
        history: [
          { role: 'user', content: '复盘最近一条抖音' },
          { role: 'assistant', content: '建议第 1 版前 3 秒钩子：3 秒直接看实测结果！' },
        ],
      })
      assert.equal(copRewrite.status, 200)
      assert.equal(copRewrite.json.action, 'chat', '追问改稿含抖音/钩子时绝不能误跳 diagnose_latest')
      assert.equal(copRewrite.json.history_turns_used, 1)
      assert.equal(copRewrite.json.provider_id, dsId)
      assert.equal(copRewrite.json.model, 'deepseek-chat')
    } finally {
      sseReq.destroy()
      await httpSvc.stop()
      runtime.close()
    }
  })

  it('release-guard.mjs 显式放行 web/assets/bg/*.webp|jpg|png 二进制图片且不做误报文本扫描', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'heyang-bg-guard-'))
    try {
      const bgDir = path.join(tmpRoot, 'web', 'assets', 'bg')
      fs.mkdirSync(bgDir, { recursive: true })
      // 模拟二进制图片（动态拼接类似密钥结构的原始字节，绝不含占位词，验证仅靠二进制白名单跳过文本扫描而非占位符放行）
      const syntheticSecretLike = ['sk', 'proj', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6'].join('-')
      const fakePayload = Buffer.concat([
        Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x01]),
        Buffer.from(syntheticSecretLike),
      ])
      fs.writeFileSync(path.join(bgDir, 'night-studio.webp'), fakePayload)
      fs.writeFileSync(path.join(bgDir, 'warm-desk.jpg'), fakePayload)
      fs.writeFileSync(path.join(bgDir, 'ambient.png'), fakePayload)
      fs.writeFileSync(path.join(tmpRoot, 'web', 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8')

      const res = runReleaseGuard({ rootDir: tmpRoot })
      assert.equal(res.ok, true, `unexpected guard findings: ${JSON.stringify(res.findings)}`)
      assert.equal(res.findingCount, 0)
      assert.equal(res.scannedCount, 1)
      assert.equal(res.skippedBinaryCount, 3)
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('models-catalog 并发单探针 2500ms 超时兜底不卡死 + 静态托管正确返回 /assets/bg/*.webp 二进制图', async () => {
    const slowMockFetch = async (url, init = {}) => {
      const u = String(url)
      if (u.includes('slow-one.invalid') || u.includes('slow-two.invalid')) {
        // 模拟极慢挂起接口，监听 abort 或永不 resolve，验证 2500ms 硬超时保护
        return new Promise((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          })
        })
      }
      if (u.includes(':3425/v1/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: 'gptfree-pool/auto', owned_by: 'gptfree-pool', modalities: { output: ['text'] } }],
          }),
        }
      }
      throw new Error(`Unexpected URL: ${u}`)
    }

    const runtime = createAppRuntime({
      dbPath: ':memory:',
      execFileFn: makeMockExecFile({}),
      fetchFn: slowMockFetch,
    })
    const httpSvc = createSocialHttpServer(runtime)
    const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })

    try {
      await httpJson(url, 'POST', '/api/ai/providers', {
        name: '慢节点 1',
        preset: 'custom',
        base_url: 'http://slow-one.invalid:8888/v1',
        model_id: 'slow-model-1',
        activate: false,
      })
      await httpJson(url, 'POST', '/api/ai/providers', {
        name: '慢节点 2',
        preset: 'custom',
        base_url: 'http://slow-two.invalid:8888/v1',
        model_id: 'slow-model-2',
        activate: false,
      })

      const t0 = Date.now()
      const cat = await httpJson(url, 'GET', '/api/ai/models-catalog?refresh=1')
      const elapsed = Date.now() - t0
      assert.equal(cat.status, 200)
      assert.equal(cat.json.ok, true)
      // 两个 2500ms 超时探针并发执行，总耗时应显著低于串行 5000ms
      assert.ok(elapsed >= 2300 && elapsed < 4200, `Expected concurrent ~2500ms timeout, got ${elapsed}ms`)

      const magpie = cat.json.providers.find((p) => p.id === 'prov_local_magpie')
      assert.equal(magpie.online, true)
      const s1 = cat.json.providers.find((p) => p.name === '慢节点 1')
      const s2 = cat.json.providers.find((p) => p.name === '慢节点 2')
      assert.equal(s1.online, false)
      assert.equal(s2.online, false)
      assert.ok(s1.models.some((m) => m.id === 'slow-model-1'))
      assert.ok(s2.models.some((m) => m.id === 'slow-model-2'))

      // 验证静态托管正确返回真实 web/assets/bg/light-01-prism.webp（若存在）
      const bgFile = path.join(REPO_ROOT, 'web', 'assets', 'bg', 'light-01-prism.webp')
      if (fs.existsSync(bgFile)) {
        const res = await fetch(`${url}/assets/bg/light-01-prism.webp`)
        assert.equal(res.status, 200)
        assert.equal(res.headers.get('content-type'), 'image/webp')
        const buf = Buffer.from(await res.arrayBuffer())
        assert.equal(buf.length, fs.statSync(bgFile).size)
      }
    } finally {
      await httpSvc.stop()
      runtime.close()
    }
  })
})

function makeSyntheticPng(width = 1024, height = 1536) {
  const buf = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  buf[24] = 8
  buf[25] = 2
  return buf
}

function makeSyntheticJpeg(width = 1536, height = 1024) {
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ])
}

function makeSyntheticWebp(width = 1024, height = 1024) {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(22, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8X', 12, 'ascii')
  buf.writeUInt32LE(10, 16)
  const wMinus1 = width - 1
  const hMinus1 = height - 1
  buf[24] = wMinus1 & 0xff
  buf[25] = (wMinus1 >> 8) & 0xff
  buf[26] = (wMinus1 >> 16) & 0xff
  buf[27] = hMinus1 & 0xff
  buf[28] = (hMinus1 >> 8) & 0xff
  buf[29] = (hMinus1 >> 16) & 0xff
  return buf
}

describe('8. 后端 V4.5：开放式多模型真 AI 生图引擎 + 3 模式图文制片工厂 + 无损迁移 + 安全媒体托管', () => {
  it('老数据库无损自动迁移（PRAGMA table_info + ALTER TABLE 幂等补列）且不丢失旧数据', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heyang-v45-migrate-'))
    const dbPath = path.join(tmpDir, 'legacy.db')
    try {
      // 模拟老版本数据库（ai_providers 无 capability，atelier_cards 无 12 个新增生图列）
      const legacyDb = new DatabaseSync(dbPath)
      legacyDb.exec(`
        CREATE TABLE ai_providers (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, preset TEXT NOT NULL,
          base_url TEXT NOT NULL, model_id TEXT NOT NULL, api_key_vault_key TEXT DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 0, is_free_or_local INTEGER NOT NULL DEFAULT 0,
          protocol TEXT NOT NULL DEFAULT 'openai_compat', extra_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE atelier_cards (
          id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, seq_index INTEGER NOT NULL,
          total_planned INTEGER NOT NULL DEFAULT 1, topic TEXT NOT NULL,
          platform_target TEXT NOT NULL DEFAULT 'xiaohongshu', style_variant TEXT NOT NULL DEFAULT 'editorial_grid',
          title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', bullets_json TEXT NOT NULL DEFAULT '[]',
          cta_text TEXT NOT NULL DEFAULT '', svg_markup TEXT NOT NULL DEFAULT '', html_markup TEXT NOT NULL DEFAULT '',
          gate2_status TEXT NOT NULL DEFAULT 'pending_approval', status TEXT NOT NULL DEFAULT 'pilot_ready',
          engine TEXT NOT NULL DEFAULT 'local_template_engine', allow_paid_fallback INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO ai_providers VALUES ('prov_old_ds', '旧版 DeepSeek', 'deepseek', 'https://api.deepseek.com/v1', 'deepseek-chat', '', 1, 0, 'openai_compat', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO atelier_cards VALUES ('card_old_1', 'batch_old', 1, 1, '老卡片主题', 'xiaohongshu', 'editorial_grid', '老标题', '老副标题', '[]', '老CTA', '<svg/>', '<html/>', 'approved', 'generated', 'local_template_engine', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      `)
      legacyDb.close()

      // 首次以新版 openDatabase 打开，应自动补齐全部缺失列且保留老数据
      const migrated = openDatabase(dbPath)
      const oldProv = migrated.prepare("SELECT * FROM ai_providers WHERE id = 'prov_old_ds'").get()
      assert.equal(oldProv.name, '旧版 DeepSeek')
      assert.equal(oldProv.capability, 'text')

      const oldCard = migrated.prepare("SELECT * FROM atelier_cards WHERE id = 'card_old_1'").get()
      assert.equal(oldCard.title, '老标题')
      assert.equal(oldCard.render_mode, 'template_card')
      assert.equal(oldCard.aspect_ratio, '3:4')
      assert.equal(oldCard.image_style, 'editorial_photo')
      assert.equal(oldCard.image_bytes, 0)
      migrated.close()

      // 再次打开验证幂等性
      const reopened = openDatabase(dbPath)
      const cols = reopened.prepare('PRAGMA table_info(atelier_cards)').all().map((c) => c.name)
      for (const expected of [
        'render_mode', 'aspect_ratio', 'image_style', 'image_prompt',
        'image_rel_path', 'image_url', 'image_provider_id', 'image_provider_name',
        'image_model', 'image_width', 'image_height', 'image_bytes',
      ]) {
        assert.ok(cols.includes(expected), `Missing migrated column: ${expected}`)
      }
      reopened.close()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('双协议生图 + 魔数尺寸解析 + 文本/生图独立槽位 + 3 模式制片工厂 + /api/media/cards 安全托管 + auto_batch 防烧钱', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heyang-v45-data-'))
    const png34 = makeSyntheticPng(1024, 1536)
    const png11 = makeSyntheticPng(1024, 1024)
    const jpg169 = makeSyntheticJpeg(1536, 1024)
    const webp11 = makeSyntheticWebp(1024, 1024)

    // 校验二进制图片魔数与真实尺寸解析器
    assert.deepEqual(inspectImageBuffer(png34), { mimeType: 'image/png', ext: 'png', width: 1024, height: 1536 })
    assert.deepEqual(inspectImageBuffer(jpg169), { mimeType: 'image/jpeg', ext: 'jpg', width: 1536, height: 1024 })
    assert.deepEqual(inspectImageBuffer(webp11), { mimeType: 'image/webp', ext: 'webp', width: 1024, height: 1024 })
    assert.equal(inspectImageBuffer(Buffer.from('<html>not an image</html>')), null)

    const imageCalls = []
    let urlModeRetryCount = 0

    const v45MockFetch = async (url, init = {}) => {
      const u = String(url)
      const bodyObj = init.body ? JSON.parse(init.body) : null

      // 1) Magpie /v1/models（含 4 个免费生图模型 + 文本模型）
      if (u.includes(':3425/v1/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'gptfree-pool/auto', owned_by: 'gptfree-pool', modalities: { output: ['text'] } },
              { id: 'gptfree-pool/gpt-image-2', owned_by: 'gptfree-pool', modalities: { output: ['image'] } },
              { id: 'gptfree-pool/gpt-image-2.6', owned_by: 'gptfree-pool', modalities: { output: ['image'] } },
              { id: 'gptfree-pool/gpt-image-2.6-flare', owned_by: 'gptfree-pool', modalities: { output: ['image'] } },
              { id: 'gptfree-pool/gpt-image-2.6-sunburst', owned_by: 'gptfree-pool', modalities: { output: ['image'] } },
              { id: 'tokenshop/flux-pro-paid', owned_by: 'tokenshop', pricing: { image: '0.04' }, modalities: { output: ['image'] } },
            ],
          }),
        }
      }

      // 2) Magpie 标准 /v1/images/generations 返回 b64_json 真 PNG
      if (u === 'http://127.0.0.1:3425/v1/images/generations') {
        imageCalls.push({ url: u, model: bodyObj.model, size: bodyObj.size, prompt: bodyObj.prompt })
        const buf = bodyObj.size === '1024x1024' ? png11 : (bodyObj.size === '1536x1024' ? jpg169 : png34)
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: bodyObj.model,
            data: [{ b64_json: buf.toString('base64') }],
          }),
        }
      }

      // 3) 模拟拒绝 response_format 参数的中转站：首次 400 -> 自动去掉 response_format 重试成功并返回 url
      if (u === 'https://api.siliconflow.cn/v1/images/generations') {
        imageCalls.push({ url: u, model: bodyObj.model, size: bodyObj.size, hasResponseFormat: 'response_format' in bodyObj })
        if ('response_format' in bodyObj) {
          urlModeRetryCount += 1
          return {
            ok: false,
            status: 400,
            text: async () => 'response_format is not supported by this model',
          }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: bodyObj.model,
            data: [{ url: 'https://cdn.mock.local/generated-16x9.jpg' }],
          }),
        }
      }

      if (u === 'https://cdn.mock.local/generated-16x9.jpg') {
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => jpg169.buffer.slice(jpg169.byteOffset, jpg169.byteOffset + jpg169.byteLength),
        }
      }

      // 4) Gemini 多模态对话生图协议 /v1beta/openai/chat/completions
      if (u === 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions') {
        imageCalls.push({ url: u, model: bodyObj.model, protocol: 'openai_chat_image' })
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: bodyObj.model,
            choices: [{
              message: {
                role: 'assistant',
                content: 'Here is your image.',
                images: [{ image_url: { url: `data:image/png;base64,${png34.toString('base64')}` } }],
              },
            }],
          }),
        }
      }

      // 5) 模拟未实现 /images/generations (404) 自动回退到 /chat/completions 返回 data URI
      if (u === 'https://fallback-chat.mock.local/v1/images/generations') {
        return { ok: false, status: 404, text: async () => 'Not Found' }
      }
      if (u === 'https://fallback-chat.mock.local/v1/chat/completions') {
        imageCalls.push({ url: u, model: bodyObj.model, protocol: 'fallback_chat' })
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: bodyObj.model,
            choices: [{
              message: {
                content: `Generated artwork: data:image/webp;base64,${webp11.toString('base64')}`,
              },
            }],
          }),
        }
      }

      // 6) DeepSeek 文本主模型（为 ai_magazine 产出文案 + image_prompt）
      if (u === 'https://api.deepseek.com/v1/chat/completions') {
        const joined = (bodyObj?.messages || []).map((m) => m.content).join('\n')
        if (joined.includes('一次性创作') && joined.includes('差异化干货图文卡片')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              model: bodyObj.model,
              choices: [{
                message: {
                  content: JSON.stringify({
                    cards: [
                      {
                        seq_index: 2,
                        tag: '02 · 光影构图',
                        title: '杂志封面留白的黄金比例法则',
                        subtitle: '上下呼吸区留白让手机小屏一眼聚焦标题',
                        bullets: ['主体居中占据 45% 画面高度最稳妥', '背景色阶克制避免与大字抢视觉焦点', '统一暖光色温让整组图文极具高级感'],
                        cta: '收藏这份杂志构图清单',
                        image_prompt: 'Warm sunlit ceramic tea set on travertine stone desk, minimal shadow play',
                      },
                      {
                        seq_index: 3,
                        tag: '03 · 批量变现',
                        title: '一套高质感图文多端分发节奏',
                        subtitle: '先试跑 1 张确认风格再批量生图不浪费时间',
                        bullets: ['首张确认风格和配色再批量生成其余卡片', '同步配好 4 字搜词引导提升收藏转存', '全部先存草稿箱人工核对一眼再发布'],
                        cta: '评论「模板」看完整流程',
                        image_prompt: 'Minimalist linen notebook and brass fountain pen under soft morning window light',
                      },
                    ],
                  }),
                },
              }],
            }),
          }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: bodyObj.model,
            choices: [{
              message: {
                content: JSON.stringify({
                  tag: '01 · 杂志大片',
                  title: '为什么杂志感图文点击率高 3 倍？',
                  subtitle: 'AI 原生高清摄影底图 + 呼吸感排版打造高级首屏',
                  bullets: ['拒绝满屏廉价花字，用高清艺术底图建立审美信任', '顶部与底部留出干净空间，大字标题一眼读懂', '支持多款生图模型与自由画幅切换，全流程零水印'],
                  cta: '码住这张封面心法，下条图文直接用',
                  image_prompt: 'Minimalist sunlit architectural gallery corner with warm travertine texture and botanical shadow',
                }),
              },
            }],
          }),
        }
      }

      throw new Error(`Unexpected URL in v45MockFetch: ${u}`)
    }

    const runtime = createAppRuntime({
      dataDir: tmpDataDir,
      dbPath: path.join(tmpDataDir, 'v45.db'),
      execFileFn: makeMockExecFile({}),
      fetchFn: v45MockFetch,
    })
    const httpSvc = createSocialHttpServer(runtime)
    const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })

    const sseChunks = []
    const sseReq = http.get(`${url}/api/events`, (res) => {
      res.setEncoding('utf8')
      res.on('data', (c) => sseChunks.push(c))
    })
    await new Promise((r) => setTimeout(r, 60))

    try {
      // 1) 初始化默认自带 prov_local_magpie（text）与 prov_local_magpie_image（image）+ 7 套生图预设
      const initProvs = await httpJson(url, 'GET', '/api/ai/providers')
      assert.equal(initProvs.status, 200)
      assert.equal(initProvs.json.active_provider_id, 'prov_local_magpie')
      assert.equal(initProvs.json.active_image_provider_id, 'prov_local_magpie_image')
      assert.equal(initProvs.json.image_presets.length, 7)
      assert.equal(initProvs.json.image_providers.length, 1)
      assert.equal(initProvs.json.image_providers[0].model_id, 'gptfree-pool/gpt-image-2')

      // /api/health 与 /api/overview 均返回 ai_image_active
      const health = await httpJson(url, 'GET', '/api/health')
      assert.equal(health.json.ai_image_active.id, 'prov_local_magpie_image')
      assert.equal(health.json.ai_image_active.model_id, 'gptfree-pool/gpt-image-2')
      const overview = await httpJson(url, 'GET', '/api/overview')
      assert.equal(overview.json.ai_image_active.id, 'prov_local_magpie_image')

      // 2) probe-models(capability: 'image') 精准保留并排序 4 个免费生图模型，排除纯文本模型
      const imgProbe = await httpJson(url, 'POST', '/api/ai/providers/probe-models', {
        provider_id: 'prov_local_magpie_image',
        capability: 'image',
      })
      assert.equal(imgProbe.status, 200)
      assert.equal(imgProbe.json.capability, 'image')
      assert.ok(imgProbe.json.models.some((m) => m.id === 'gptfree-pool/gpt-image-2' && m.is_free_guess === true))
      assert.ok(imgProbe.json.models.some((m) => m.id === 'gptfree-pool/gpt-image-2.6-sunburst' && m.is_free_guess === true))
      assert.ok(!imgProbe.json.models.some((m) => m.id === 'gptfree-pool/auto'), '生图探针不应混入纯文本模型')

      // models-catalog 同步聚合 image_providers 与 active_image_*
      const catalog = await httpJson(url, 'GET', '/api/ai/models-catalog?refresh=1')
      assert.equal(catalog.status, 200)
      assert.equal(catalog.json.active_image_provider_id, 'prov_local_magpie_image')
      assert.equal(catalog.json.active_image_model_id, 'gptfree-pool/gpt-image-2')
      assert.equal(catalog.json.image_presets.length, 7)
      assert.ok(catalog.json.image_providers[0].models.some((m) => m.id === 'gptfree-pool/gpt-image-2.6'))

      // 3) 文本与生图激活槽严格分离！
      const addDs = await httpJson(url, 'POST', '/api/ai/providers', {
        name: 'DeepSeek 文案主力',
        preset: 'deepseek',
        capability: 'text',
        base_url: 'https://api.deepseek.com/v1',
        model_id: 'deepseek-chat',
        api_key: 'sk-demo-fake-v45-text-000001',
        activate: true,
      })
      const dsId = addDs.json.provider.id

      const addSfImg = await httpJson(url, 'POST', '/api/ai/providers', {
        name: '硅基流动 Flux',
        preset: 'siliconflow_image',
        capability: 'image',
        base_url: 'https://api.siliconflow.cn/v1',
        model_id: 'black-forest-labs/FLUX.1-schnell',
        api_key: 'sk-demo-fake-v45-sf-000002',
        activate: true,
      })
      const sfImgId = addSfImg.json.provider.id

      const addGeminiImg = await httpJson(url, 'POST', '/api/ai/providers', {
        name: 'Gemini 多模态生图',
        preset: 'gemini_image',
        capability: 'image',
        base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model_id: 'gemini-2.5-flash-image-preview',
        api_key: 'sk-demo-fake-v45-gem-000003',
        activate: false,
      })
      const gemImgId = addGeminiImg.json.provider.id

      const afterSlots = await httpJson(url, 'GET', '/api/ai/providers')
      assert.equal(afterSlots.json.active_provider_id, dsId, '激活生图源绝不能影响文本激活槽')
      assert.equal(afterSlots.json.active_image_provider_id, sfImgId, '生图激活槽应为新激活的硅基流动')

      // quick-switch 切换回本机 Magpie 生图模型 -> 文本槽仍为 DeepSeek！
      const swImg = await httpJson(url, 'POST', '/api/ai/quick-switch', {
        provider_id: 'prov_local_magpie_image',
        model_id: 'gptfree-pool/gpt-image-2.6',
      })
      assert.equal(swImg.status, 200)
      assert.equal(swImg.json.capability, 'image')
      assert.equal(swImg.json.active_provider_id, dsId)
      assert.equal(swImg.json.active_image_provider_id, 'prov_local_magpie_image')
      assert.equal(swImg.json.active_image_model_id, 'gptfree-pool/gpt-image-2.6')

      // 4) testAiProvider 适配生图源：返回 preview_url 并可通过 GET /api/media/cards/:filename 拿到真实图片
      const testImg = await httpJson(url, 'POST', '/api/ai/providers/prov_local_magpie_image/test', {})
      assert.equal(testImg.status, 200)
      assert.equal(testImg.json.ok, true)
      assert.equal(testImg.json.capability, 'image')
      assert.equal(testImg.json.width, 1024)
      assert.equal(testImg.json.height, 1024)
      assert.ok(testImg.json.preview_url.startsWith('/api/media/cards/test_prov_local_magpie_image.png'))

      const fetchedTestImg = await fetch(`${url}${testImg.json.preview_url}`)
      assert.equal(fetchedTestImg.status, 200)
      assert.equal(fetchedTestImg.headers.get('content-type'), 'image/png')
      assert.equal((await fetchedTestImg.arrayBuffer()).byteLength, png11.length)

      // 5) 测试 SiliconFlow (去 response_format 重试 + URL 下载 JPEG)、Gemini (openai_chat_image)、404 回退对话生图 (WebP)
      const sfCall = await callAiImage({
        db: runtime.db,
        config: runtime.config,
        vault: runtime.vault,
        fetchFn: v45MockFetch,
        providerId: sfImgId,
        prompt: 'editorial coffee studio',
        aspectRatio: '16:9',
      })
      assert.equal(sfCall.ok, true)
      assert.equal(urlModeRetryCount, 1, '遇到 400 后应自动去掉 response_format 重试一次')
      assert.equal(sfCall.mimeType, 'image/jpeg')
      assert.equal(sfCall.width, 1536)
      assert.equal(sfCall.height, 1024)

      const gemCall = await callAiImage({
        db: runtime.db,
        config: runtime.config,
        vault: runtime.vault,
        fetchFn: v45MockFetch,
        providerId: gemImgId,
        prompt: 'editorial tea desk',
        aspectRatio: '3:4',
      })
      assert.equal(gemCall.ok, true)
      assert.equal(gemCall.endpoint, '/chat/completions')
      assert.equal(gemCall.width, 1024)
      assert.equal(gemCall.height, 1536)

      const addFallbackImg = await httpJson(url, 'POST', '/api/ai/providers', {
        name: '回退对话生图站',
        preset: 'custom_image',
        capability: 'image',
        protocol: 'openai_images',
        base_url: 'https://fallback-chat.mock.local/v1',
        model_id: 'custom-chat-img',
        activate: false,
      })
      const fbCall = await callAiImage({
        db: runtime.db,
        config: runtime.config,
        vault: runtime.vault,
        fetchFn: v45MockFetch,
        providerId: addFallbackImg.json.provider.id,
        prompt: 'minimalist sculpture',
        aspectRatio: '1:1',
      })
      assert.equal(fbCall.ok, true)
      assert.equal(fbCall.endpoint, '/chat/completions')
      assert.equal(fbCall.mimeType, 'image/webp')
      assert.equal(fbCall.width, 1024)

      // 6) 模式 A：ai_magazine（3:4）首张试跑 + Gate 2 批准自动继承并逐张生成落盘 + SSE 进度广播
      const magGen = await httpJson(url, 'POST', '/api/atelier/generate', {
        topic: '杂志级极简美学排版心法',
        count: 3,
        render_mode: 'ai_magazine',
        image_style: 'editorial_photo',
        aspect_ratio: '3:4',
      })
      assert.equal(magGen.status, 200)
      assert.equal(magGen.json.render_mode, 'ai_magazine')
      assert.equal(magGen.json.image_generated, true)
      assert.equal(magGen.json.pilot_card.image_width, 1024)
      assert.equal(magGen.json.pilot_card.image_height, 1536)
      assert.ok(magGen.json.pilot_card.image_url.startsWith('/api/media/cards/card_'))
      assert.ok(magGen.json.pilot_card.image_prompt.includes('no text'))

      const magImgRes = await fetch(`${url}${magGen.json.pilot_card.image_url}`)
      assert.equal(magImgRes.status, 200)
      assert.equal(magImgRes.headers.get('content-type'), 'image/png')

      // 双前缀等价验证 /api/social-workbench/media/cards/:filename
      const dualMediaUrl = magGen.json.pilot_card.image_url.replace('/api/', '/api/social-workbench/')
      const dualMediaRes = await fetch(`${url}${dualMediaUrl}`)
      assert.equal(dualMediaRes.status, 200)

      const magApprove = await httpJson(url, 'POST', '/api/atelier/approve-gate2', {
        batch_id: magGen.json.batch_id,
        approve: true,
      })
      assert.equal(magApprove.status, 200)
      assert.equal(magApprove.json.render_mode, 'ai_magazine')
      assert.equal(magApprove.json.total_generated, 3)
      assert.equal(magApprove.json.image_generated_count, 2)
      assert.ok(magApprove.json.cards.every((c) => c.image_generated && c.image_url.startsWith('/api/media/cards/')))

      // 7) 模式 B：ai_pure（16:9 + guofeng_art + 指定 SiliconFlow 生图源 + custom_image_prompt）
      const pureGen = await httpJson(url, 'POST', '/api/atelier/generate', {
        topic: '江南烟雨青瓷茶席',
        count: 1,
        render_mode: 'ai_pure',
        image_style: 'guofeng_art',
        aspect_ratio: '16:9',
        custom_image_prompt: 'Misty Jiangnan courtyard celadon tea table at dawn',
        image_provider_id: sfImgId,
      })
      assert.equal(pureGen.status, 200)
      assert.equal(pureGen.json.render_mode, 'ai_pure')
      assert.equal(pureGen.json.aspect_ratio, '16:9')
      assert.equal(pureGen.json.image_generated, true)
      assert.equal(pureGen.json.pilot_card.image_width, 1536)
      assert.equal(pureGen.json.pilot_card.image_height, 1024)
      assert.ok(pureGen.json.pilot_card.image_url.endsWith('.jpg'))

      // 8) 模式 C：template_card（0 次生图调用，秒出纯矢量卡）
      const callsBeforeTpl = imageCalls.length
      const tplGen = await httpJson(url, 'POST', '/api/atelier/generate', {
        topic: '极速矢量卡片模式验证',
        count: 1,
        render_mode: 'template_card',
        skip_ai: true,
      })
      assert.equal(tplGen.status, 200)
      assert.equal(tplGen.json.render_mode, 'template_card')
      assert.equal(tplGen.json.image_generated, false)
      assert.equal(tplGen.json.pilot_card.image_url, '')
      assert.equal(imageCalls.length, callsBeforeTpl, 'template_card 绝不应触发任何生图接口')

      // 9) /api/media/cards 防路径穿越与非法后缀校验（400/403）+ 不存在 404
      const trav1 = await fetch(`${url}/api/media/cards/..%2f..%2fpackage.json`)
      assert.ok(trav1.status === 400 || trav1.status === 403, `Expected 400/403, got ${trav1.status}`)
      const trav2 = await fetch(`${url}/api/media/cards/evil.js`)
      assert.equal(trav2.status, 400)
      const missingMedia = await fetch(`${url}/api/media/cards/not_existing_card_123.png`)
      assert.equal(missingMedia.status, 404)

      // 10) auto_batch 精准拦截收费生图源（删除默认免费生图源仅留付费源，绝不发付费请求！）
      const delFreeImg = await httpJson(url, 'DELETE', '/api/ai/providers/prov_local_magpie_image')
      assert.equal(delFreeImg.status, 200)
      assert.equal(delFreeImg.json.active_provider_id, dsId, '删除生图源绝不能影响文本激活槽')
      assert.ok(delFreeImg.json.active_image_provider_id, '生图槽应独立兜底激活剩余生图源')

      const callsBeforeGuard = imageCalls.length
      const blockedImgRes = await callAiImage({
        db: runtime.db,
        config: runtime.config,
        vault: runtime.vault,
        fetchFn: v45MockFetch,
        providerId: sfImgId,
        prompt: 'should be blocked in auto_batch',
        executionContext: 'auto_batch',
      })
      assert.equal(blockedImgRes.ok, false)
      assert.equal(blockedImgRes.blocked_by_auto_batch_guard, true)
      assert.equal(imageCalls.length, callsBeforeGuard, 'auto_batch 拦截时绝不能发起任何收费生图网络请求')

      await new Promise((r) => setTimeout(r, 60))
      const sseText = sseChunks.join('')
      assert.ok(sseText.includes('generating_batch_image') || sseText.includes('batch_card_ready'), 'Gate 2 批量生图应广播实时 SSE 进度')
    } finally {
      sseReq.destroy()
      await httpSvc.stop()
      runtime.close()
      fs.rmSync(tmpDataDir, { recursive: true, force: true })
    }
  })
})

describe('9. 后端 V5.0：星桥 content+body 双字段 + 异步批产与删卡 + 真实账号主页解析/防重/窗口透传 + 演示清理 + CSV模板 + 供应商防重', () => {
  it('老库 social_accounts 幂等 ALTER TABLE 自动补齐 7 个真实账号新列', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heyang-v5-migrate-'))
    const dbPath = path.join(tmpDir, 'legacy-accounts.db')
    try {
      const legacyDb = new DatabaseSync(dbPath)
      legacyDb.exec(`
        CREATE TABLE social_accounts (
          id TEXT PRIMARY KEY,
          platform TEXT NOT NULL,
          handle TEXT NOT NULL,
          display_name TEXT NOT NULL DEFAULT '',
          adapter_id TEXT NOT NULL,
          tier TEXT NOT NULL DEFAULT 'L1_OFFICIAL_CLI',
          status TEXT NOT NULL DEFAULT 'active',
          auth_expires_at TEXT DEFAULT '',
          daily_quota INTEGER NOT NULL DEFAULT 10,
          daily_used INTEGER NOT NULL DEFAULT 0,
          min_interval_sec INTEGER NOT NULL DEFAULT 1800,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO social_accounts (id, platform, handle, display_name, adapter_id, created_at, updated_at)
        VALUES ('acc_legacy_1', 'douyin', 'old_dy_handle', '旧版抖音号', 'douyin', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      `)
      legacyDb.close()

      const upgraded = openDatabase(dbPath)
      const cols = new Set(upgraded.prepare('PRAGMA table_info(social_accounts)').all().map((r) => r.name))
      for (const expectedCol of [
        'platform_uid',
        'profile_url',
        'relay_window_id',
        'avatar_url',
        'followers_count',
        'verified_status',
        'last_synced_at',
      ]) {
        assert.ok(cols.has(expectedCol), `social_accounts 缺失迁移列: ${expectedCol}`)
      }
      const preserved = upgraded.prepare('SELECT * FROM social_accounts WHERE id = ?').get('acc_legacy_1')
      assert.equal(preserved.handle, 'old_dy_handle')
      assert.equal(preserved.verified_status, 'unverified')
      upgraded.close()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('端到端验证 V5.0 全部核心契约：星桥双字段、异步并发批产、删图删批、5平台主页解析/409防重/窗口防串号、清演示、CSV模板与供应商防重', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'heyang-v5-full-'))
    const png11 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    )
    const pngB64 = png11.toString('base64')

    let activeImgRequests = 0
    let maxConcurrentImgRequests = 0

    const v5MockFetch = async (url, init = {}) => {
      const u = String(url)
      if (u.includes(':43120/api/')) {
        throw new Error('ECONNREFUSED')
      }
      // 模拟公开主页 HTML（覆盖抖音/小红书/B站/知乎/X，其中小红书模拟反爬拦截页验证优雅降级）
      if (u.includes('douyin.com/user/')) {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => '<html><head><title>禾杨数码严选的抖音主页 - 抖音</title><meta property="og:image" content="https://p3.douyinpic.com/avatar.jpg"></head><body></body></html>',
        }
      }
      if (u.includes('xiaohongshu.com/user/profile/')) {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => '<html><head><title>小红书 - 你的生活兴趣社区</title></head><body>请先登录</body></html>',
        }
      }
      if (u.includes('space.bilibili.com/')) {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => '<html><head><title>子墨实验室的个人空间-哔哩哔哩视频</title></head><body></body></html>',
        }
      }
      if (u.includes('zhihu.com/people/')) {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => '<html><head><meta property="og:title" content="禾杨增长笔记 - 知乎"></head><body></body></html>',
        }
      }
      if (u.includes('x.com/')) {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => '<html><head><title>Merziller (@merziller_dev) / X</title></head><body></body></html>',
        }
      }
      // 模拟本机 Magpie 2 路并发异步生图
      if (u.includes(':3425/v1/images/generations')) {
        activeImgRequests += 1
        maxConcurrentImgRequests = Math.max(maxConcurrentImgRequests, activeImgRequests)
        await new Promise((r) => setTimeout(r, 45))
        activeImgRequests -= 1
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ b64_json: pngB64 }],
          }),
        }
      }
      if (u.includes(':3425/v1/chat/completions')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: 'gptfree-pool/auto',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    tag: '01 · V5 异步实测',
                    title: '异步批产首张试跑卡',
                    subtitle: '2 路并发实时上墙不超时',
                    bullets: ['第一条实测要点验证', '第二条实测要点验证', '第三条实测要点验证'],
                    cta: '收藏这张异步批产实测卡',
                    image_prompt: 'minimalist editorial desk sunlight photography',
                  }),
                },
              },
            ],
          }),
        }
      }
      if (u.includes(':3425/v1/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'gptfree-pool/auto', owned_by: 'gptfree-pool', modalities: { output: ['text'] } },
              { id: 'gptfree-pool/gpt-image-2', owned_by: 'gptfree-pool', modalities: { output: ['image'] } },
            ],
          }),
        }
      }
      throw new Error(`Unexpected fetch URL in V5 test: ${u}`)
    }

    const runtime = createAppRuntime({
      dataDir: tmpDataDir,
      dbPath: path.join(tmpDataDir, 'social-workbench.db'),
      fetchFn: v5MockFetch,
      execFileFn: makeMockExecFile({}),
      heartbeatMs: 60000,
    })
    const httpSvc = createSocialHttpServer(runtime)
    const { url } = await httpSvc.start({ host: '127.0.0.1', port: 0 })

    const sseChunks = []
    const sseReq = http.get(`${url}/api/events`, (res) => {
      res.on('data', (chunk) => sseChunks.push(chunk.toString('utf8')))
    })
    await new Promise((r) => setTimeout(r, 80))

    try {
      // 1) 星桥 payload.content 与 payload.body 双字段一致 + extension_dir_path 相对路径
      const relayClients = await httpJson(url, 'GET', '/api/relay/clients')
      assert.equal(relayClients.status, 200)
      assert.equal(relayClients.json.extension_dir_path, 'extension/')

      const directEnq = await httpJson(url, 'POST', '/api/relay/enqueue', {
        platform: 'xiaohongshu',
        title: '双字段契约校验',
        body: '正文在 body 与 content 中严格一致',
        tags: ['实测'],
      })
      assert.equal(directEnq.status, 200)
      assert.equal(directEnq.json.task.body, '正文在 body 与 content 中严格一致')
      assert.equal(directEnq.json.task.content, '正文在 body 与 content 中严格一致')
      assert.equal(directEnq.json.task.payload.body, '正文在 body 与 content 中严格一致')
      assert.equal(directEnq.json.task.payload.content, '正文在 body 与 content 中严格一致')

      // 2) 异步批产 approve-gate2 (async: true) 立刻返回 202 + 2路并发 + /batches/:id/status + DELETE cards/batches
      const genRes = await httpJson(url, 'POST', '/api/atelier/generate', {
        topic: 'V5 异步并发制片验证',
        count: 4,
        render_mode: 'ai_magazine',
        image_style: 'editorial_photo',
        aspect_ratio: '3:4',
        skip_ai: true,
      })
      assert.equal(genRes.status, 200)
      const batchId = genRes.json.batch_id
      const pilotCard = genRes.json.pilot_card
      assert.ok(pilotCard.image_rel_path, '首张卡应已落盘图片')
      const pilotDiskPath = path.join(tmpDataDir, pilotCard.image_rel_path)
      assert.equal(fs.existsSync(pilotDiskPath), true)

      const asyncStart = Date.now()
      const asyncApprove = await httpJson(url, 'POST', '/api/atelier/approve-gate2', {
        batch_id: batchId,
        approve: true,
        async: true,
        skip_ai: true,
      })
      const asyncElapsed = Date.now() - asyncStart
      assert.equal(asyncApprove.status, 202)
      assert.equal(asyncApprove.json.ok, true)
      assert.equal(asyncApprove.json.async_job, true)
      assert.equal(asyncApprove.json.status, 'running')
      assert.equal(asyncApprove.json.total_planned, 4)
      assert.equal(asyncApprove.json.remaining_count, 3)
      assert.ok(asyncElapsed < 500, `异步批准应立即返回，不应阻塞，实际耗时 ${asyncElapsed}ms`)

      // 轮询 /api/atelier/batches/:id/status 直至 completed
      let batchStatus = null
      for (let i = 0; i < 40; i += 1) {
        const stRes = await httpJson(url, 'GET', `/api/atelier/batches/${encodeURIComponent(batchId)}/status`)
        assert.equal(stRes.status, 200)
        batchStatus = stRes.json
        if (batchStatus.status === 'completed') break
        await new Promise((r) => setTimeout(r, 40))
      }
      assert.equal(batchStatus.status, 'completed')
      assert.equal(batchStatus.generated_count, 4)
      assert.equal(batchStatus.remaining_count, 0)
      assert.equal(batchStatus.cards.length, 4)
      assert.ok(maxConcurrentImgRequests <= 2 && maxConcurrentImgRequests >= 2, `应启用 2 路受控并发，实测峰值并发=${maxConcurrentImgRequests}`)

      // 校验 SSE 包含带完整 card 的 batch_card_ready 与 gate2_approved_batch_done
      await new Promise((r) => setTimeout(r, 40))
      const sseJoined = sseChunks.join('')
      assert.ok(sseJoined.includes('"stage":"batch_card_ready"'))
      assert.ok(sseJoined.includes('"card":{"id":"card_'))
      assert.ok(sseJoined.includes('"stage":"gate2_approved_batch_done"'))

      // DELETE /api/atelier/cards/:id 安全删卡 + 清理磁盘图片
      const delCardRes = await httpJson(url, 'DELETE', `/api/atelier/cards/${encodeURIComponent(pilotCard.id)}`)
      assert.equal(delCardRes.status, 200)
      assert.equal(delCardRes.json.deleted, true)
      assert.equal(delCardRes.json.removed_file, true)
      assert.equal(fs.existsSync(pilotDiskPath), false, '删除卡片后对应磁盘图片应同步安全清理')

      // DELETE /api/atelier/batches/:id 清空剩余整批卡片与磁盘图片
      const remainCardDisk = path.join(tmpDataDir, batchStatus.cards[1].image_rel_path)
      assert.equal(fs.existsSync(remainCardDisk), true)
      const delBatchRes = await httpJson(url, 'DELETE', `/api/atelier/batches/${encodeURIComponent(batchId)}`)
      assert.equal(delBatchRes.status, 200)
      assert.equal(delBatchRes.json.deleted, true)
      assert.equal(delBatchRes.json.deleted_count, 3)
      assert.equal(delBatchRes.json.removed_files_count, 3)
      assert.equal(fs.existsSync(remainCardDisk), false, '删除批次后全部磁盘图片应清理完毕')

      // 3) 真实账号主页 URL 解析：覆盖抖音 / 小红书 / B站 / 知乎 / X 5 平台
      const resDy = await httpJson(url, 'POST', '/api/accounts/resolve', {
        input: '长按复制 https://www.douyin.com/user/MS4wLjABAAAA_V5TEST_DY001 打开抖音',
      })
      assert.equal(resDy.status, 200)
      assert.equal(resDy.json.platform, 'douyin')
      assert.equal(resDy.json.platform_uid, 'MS4wLjABAAAA_V5TEST_DY001')
      assert.equal(resDy.json.display_name, '禾杨数码严选')
      assert.equal(resDy.json.verified_status, 'verified_public')
      assert.equal(resDy.json.followers_count, 0, '绝不编造假粉丝数')

      const resXhs = await httpJson(url, 'POST', '/api/accounts/resolve', {
        input: 'https://www.xiaohongshu.com/user/profile/5f3a99887766554433221100',
      })
      assert.equal(resXhs.status, 200)
      assert.equal(resXhs.json.platform, 'xiaohongshu')
      assert.equal(resXhs.json.platform_uid, '5f3a99887766554433221100')
      assert.equal(resXhs.json.display_name, '', '反爬拦截通用标题不应被误当成昵称')
      assert.equal(resXhs.json.verified_status, 'parsed_only')

      const resBili = await httpJson(url, 'POST', '/api/accounts/resolve', {
        input: 'https://space.bilibili.com/388192045',
      })
      assert.equal(resBili.status, 200)
      assert.equal(resBili.json.platform, 'bilibili')
      assert.equal(resBili.json.platform_uid, '388192045')
      assert.equal(resBili.json.display_name, '子墨实验室')

      const resZhihu = await httpJson(url, 'POST', '/api/accounts/resolve', {
        input: 'https://www.zhihu.com/people/heyang-growth-notes',
      })
      assert.equal(resZhihu.status, 200)
      assert.equal(resZhihu.json.platform, 'zhihu')
      assert.equal(resZhihu.json.platform_uid, 'heyang-growth-notes')
      assert.equal(resZhihu.json.display_name, '禾杨增长笔记')

      const resX = await httpJson(url, 'POST', '/api/accounts/resolve', {
        input: 'https://x.com/Merziller_Dev',
      })
      assert.equal(resX.status, 200)
      assert.equal(resX.json.platform, 'x')
      assert.equal(resX.json.platform_uid, 'merziller_dev')
      assert.equal(resX.json.display_name, 'Merziller')

      // 4) 允许重复昵称，但重复 (platform, platform_uid) 严格返回 409 ACCOUNT_ALREADY_EXISTS
      const accXhs1 = await httpJson(url, 'POST', '/api/accounts', {
        platform: 'xiaohongshu',
        profile_url: 'https://www.xiaohongshu.com/user/profile/5f3a99887766554433221100',
        display_name: '我的主号',
        relay_window_id: 'win_xhs_alpha',
      })
      assert.equal(accXhs1.status, 201)
      assert.equal(accXhs1.json.account.platform_uid, '5f3a99887766554433221100')
      assert.equal(accXhs1.json.account.relay_window_id, 'win_xhs_alpha')

      // 同平台不同 UID 但相同昵称「我的主号」 -> 必须允许！
      const accXhs2 = await httpJson(url, 'POST', '/api/accounts', {
        platform: 'xiaohongshu',
        profile_url: 'https://www.xiaohongshu.com/user/profile/6a4b00112233445566778899',
        display_name: '我的主号',
        relay_window_id: 'win_xhs_beta',
      })
      assert.equal(accXhs2.status, 201)
      assert.equal(accXhs2.json.account.display_name, '我的主号')

      // 同平台同 UID 重复绑定 -> 必须 409 ACCOUNT_ALREADY_EXISTS！
      const accXhsDup = await httpJson(url, 'POST', '/api/accounts', {
        platform: 'xiaohongshu',
        profile_url: 'https://www.xiaohongshu.com/user/profile/5f3a99887766554433221100',
        display_name: '换个名字也不允许重复ID',
      })
      assert.equal(accXhsDup.status, 409)
      assert.equal(accXhsDup.json.code, 'ACCOUNT_ALREADY_EXISTS')
      assert.equal(accXhsDup.json.existing_account.id, accXhs1.json.account.id)

      // PUT /api/accounts/:id 更新窗口绑定 + POST /api/accounts/:id/sync 同步公开信息
      const accDy = await httpJson(url, 'POST', '/api/accounts', {
        platform: 'douyin',
        profile_url: 'https://www.douyin.com/user/MS4wLjABAAAA_V5TEST_DY001',
        display_name: 'MS4wLjABAAAA_V5TEST_DY001',
      })
      assert.equal(accDy.status, 201)
      const accDySync = await httpJson(url, 'POST', `/api/accounts/${encodeURIComponent(accDy.json.account.id)}/sync`, {})
      assert.equal(accDySync.status, 200)
      assert.equal(accDySync.json.account.verified_status, 'verified_public')
      assert.equal(accDySync.json.account.display_name, '禾杨数码严选')
      assert.ok(accDySync.json.account.last_synced_at)

      const accXhsUpd = await httpJson(url, 'PUT', `/api/accounts/${encodeURIComponent(accXhs1.json.account.id)}`, {
        relay_window_id: 'win_xhs_vip_01',
      })
      assert.equal(accXhsUpd.status, 200)
      assert.equal(accXhsUpd.json.account.relay_window_id, 'win_xhs_vip_01')

      // 5) POST /api/publish/dispatch 传入 account_id 自动透传 relay_window_id，防串号定向投递！
      // 先消费掉之前无定向测试任务
      await httpJson(url, 'GET', '/api/relay/poll?client_id=cli_drain&window_id=win_drain')

      const preXhs = await httpJson(url, 'POST', '/api/publish/preflight', {
        platform: 'xiaohongshu',
        title: '定向窗口防串号测试',
        body: '只允许绑定窗口 win_xhs_vip_01 认领的草稿正文',
      })
      const dispXhs = await httpJson(url, 'POST', '/api/publish/dispatch', {
        platform: 'xiaohongshu',
        title: '定向窗口防串号测试',
        body: '只允许绑定窗口 win_xhs_vip_01 认领的草稿正文',
        mode: 'preview_gate',
        preview_gate_token: preXhs.json.preflight.preview_gate_token,
        push_to_relay: true,
        account_id: accXhs1.json.account.id,
      })
      assert.equal(dispXhs.status, 200)
      assert.equal(dispXhs.json.target_window_id, 'win_xhs_vip_01')
      assert.equal(dispXhs.json.relay_task.target_window_id, 'win_xhs_vip_01')
      assert.equal(dispXhs.json.relay_task.payload.content, '只允许绑定窗口 win_xhs_vip_01 认领的草稿正文')
      assert.equal(dispXhs.json.relay_task.payload.body, '只允许绑定窗口 win_xhs_vip_01 认领的草稿正文')

      // 其他窗口轮询不能抢走任务
      const wrongWinPoll = await httpJson(url, 'GET', '/api/relay/poll?client_id=cli_other&window_id=win_other')
      assert.equal(wrongWinPoll.json.task, null)
      // 绑定窗口精准认领
      const rightWinPoll = await httpJson(url, 'GET', '/api/relay/poll?client_id=cli_vip&window_id=win_xhs_vip_01')
      assert.equal(rightWinPoll.json.task.task_id, dispXhs.json.relay_task.task_id)
      assert.equal(rightWinPoll.json.task.payload.content, '只允许绑定窗口 win_xhs_vip_01 认领的草稿正文')

      // 6) GET /api/analytics/douyin/csv-template 下载 UTF-8 BOM 中文模板 + 归属真实抖音账号导入
      const tplRes = await fetch(`${url}/api/analytics/douyin/csv-template`)
      assert.equal(tplRes.status, 200)
      assert.ok(String(tplRes.headers.get('content-disposition') || '').includes('douyin-retention-template.csv'))
      const tplBuf = Buffer.from(await tplRes.arrayBuffer())
      assert.equal(tplBuf[0], 0xef)
      assert.equal(tplBuf[1], 0xbb)
      assert.equal(tplBuf[2], 0xbf, 'CSV 模板必须带 UTF-8 BOM 防止 Excel 打开乱码')
      const tplText = tplBuf.toString('utf8')
      assert.ok(tplText.includes('作品标题'))

      const impReal = await httpJson(url, 'POST', '/api/analytics/douyin/import', {
        csv_text: tplText,
        account_id: accDy.json.account.id,
      })
      assert.equal(impReal.status, 200)
      assert.equal(impReal.json.imported_count, 2)
      assert.equal(impReal.json.account_id, accDy.json.account.id)
      assert.equal(impReal.json.items[0].account_id, accDy.json.account.id)
      assert.equal(impReal.json.items[0].drop_2s_rate, 28.5)

      // 7) 演示数据标识 has_demo_data + 一键清空 POST /api/demo/clear（保护供应商、金库与真实账号）
      await httpJson(url, 'POST', '/api/vault/items', {
        key: 'KEEP_USER_SECRET',
        value: 'demo-user-keep-secret-123456',
        label: '保留金库项',
      })
      await httpJson(url, 'POST', '/api/analytics/douyin/import', { use_sample: true })
      await httpJson(url, 'POST', '/api/comments/sync', { use_sample: true })
      await httpJson(url, 'POST', '/api/relay/enqueue', {
        platform: 'zhihu',
        title: '僵尸未认领任务',
        body: '清空演示时应清理 queued 僵尸任务',
      })

      const ovBefore = await httpJson(url, 'GET', '/api/overview')
      assert.equal(ovBefore.json.has_demo_data, true)
      const dyBefore = await httpJson(url, 'GET', '/api/analytics/douyin/overview')
      assert.equal(dyBefore.json.has_demo_data, true)

      const clearRes = await httpJson(url, 'POST', '/api/demo/clear', {})
      assert.equal(clearRes.status, 200)
      assert.equal(clearRes.json.ok, true)
      assert.equal(clearRes.json.has_demo_data, false)
      assert.ok(clearRes.json.cleared.metrics >= 6)
      assert.ok(clearRes.json.cleared.comments >= 4)
      assert.ok(clearRes.json.cleared.relay_tasks >= 1)

      const ovAfter = await httpJson(url, 'GET', '/api/overview')
      assert.equal(ovAfter.json.has_demo_data, false)
      const dyAfter = await httpJson(url, 'GET', '/api/analytics/douyin/overview')
      assert.equal(dyAfter.json.has_demo_data, false)
      // 真实导入的 2 条抖音作品应完好保留
      assert.equal(dyAfter.json.total_videos, 2)
      // 真实绑定账号与加密金库完好保留
      const accAfter = await httpJson(url, 'GET', '/api/accounts')
      assert.equal(accAfter.json.total, 3)
      const vaultAfter = await httpJson(url, 'GET', '/api/vault/items')
      assert.ok(vaultAfter.json.items.some((v) => v.key === 'KEEP_USER_SECRET'))

      // 8) AI 供应商防重：同 (capability, base_url, model_id, name) 无 id 重复新增时自动更新而非插垃圾
      const p1 = await httpJson(url, 'POST', '/api/ai/providers', {
        name: 'DeepSeek 写作主力',
        preset: 'deepseek',
        capability: 'text',
        base_url: 'https://api.deepseek.com/v1',
        model_id: 'deepseek-chat',
        activate: false,
      })
      const p2 = await httpJson(url, 'POST', '/api/ai/providers', {
        name: 'DeepSeek 写作主力',
        preset: 'deepseek',
        capability: 'text',
        base_url: 'https://api.deepseek.com/v1',
        model_id: 'deepseek-chat',
        activate: false,
      })
      assert.equal(p1.status, 200)
      assert.equal(p2.status, 200)
      assert.equal(p2.json.provider.id, p1.json.provider.id, '相同供应商重复提交应原地更新而不是生成新 ID')
      const allProvs = await httpJson(url, 'GET', '/api/ai/providers')
      const dsMatches = allProvs.json.providers.filter((p) => p.name === 'DeepSeek 写作主力')
      assert.equal(dsMatches.length, 1, '绝不应产生重复的 DeepSeek 写作主力垃圾记录')
    } finally {
      sseReq.destroy()
      await httpSvc.stop()
      runtime.close()
      fs.rmSync(tmpDataDir, { recursive: true, force: true })
    }
  })
})
