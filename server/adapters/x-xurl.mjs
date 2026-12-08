/**
 * X / Twitter 官方 CLI 适配器 (L1 · xdevplatform/xurl)
 * 支持开源版本中英双语 Thread 拆分与 280 字符预检，Token 由官方 CLI 托管永不进 Prompt。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { BaseProviderAdapter } from './base.mjs'

export class XXurlAdapter extends BaseProviderAdapter {
  constructor(opts = {}) {
    super({
      id: 'x',
      name: 'X / Twitter (官方 xurl)',
      nameEn: 'X Official xurl',
      tier: 'L1_OFFICIAL_CLI',
      binaryName: 'xurl',
      versionArgs: ['--version'],
      installCmd: 'npm install -g @xdevplatform/xurl',
      officialUrl: 'https://github.com/xdevplatform/xurl',
      capabilities: ['oauth_pkce_external', 'thread_split', 'post_draft', 'metrics_v2', 'ai_trends'],
      riskProfile: 'official_api_v2',
      maxTitleLength: 100,
      maxBodyLength: 280,
      execFileFn: opts.execFileFn,
    })
  }

  splitIntoThread(text = '', limit = 270) {
    const clean = String(text || '').trim()
    if (!clean) return []
    if (clean.length <= limit) return [clean]
    const parts = []
    let cursor = 0
    while (cursor < clean.length) {
      parts.push(clean.slice(cursor, cursor + limit).trim())
      cursor += limit
    }
    return parts.map((p, idx) => `${idx + 1}/${parts.length} ${p}`)
  }

  preflightPublish(draft = {}) {
    const base = super.preflightPublish(draft)
    const thread = this.splitIntoThread(draft.body || draft.title || '')
    base.thread_preview = thread
    base.thread_count = thread.length
    return base
  }
}
