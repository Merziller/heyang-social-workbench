/**
 * 小红书适配器 (L2 · xiaohongshu-mcp / opencli + Heyang Relay MV3 草稿预填)
 * 强风控平台：严禁无人值守高频硬发，锁定纯草稿箱预填与评论区线索收割。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { BaseProviderAdapter } from './base.mjs'

export class XhsAdapter extends BaseProviderAdapter {
  constructor(opts = {}) {
    super({
      id: 'xiaohongshu',
      name: '小红书 (草稿与线索)',
      nameEn: 'Xiaohongshu / RedNote',
      tier: 'L2_OSS_CLI_MCP',
      binaryName: 'xiaohongshu-mcp',
      versionArgs: ['--version'],
      installCmd: '可选安装 xiaohongshu-mcp 或直接使用内置 Heyang Relay MV3 扩展安全预填草稿箱',
      officialUrl: 'https://creator.xiaohongshu.com/',
      capabilities: ['draft_box_only', 'card_3x4_upload', 'comment_intent_leads', 'rednote_compat'],
      riskProfile: 'high_risk_strict_draft_only',
      maxTitleLength: 20,
      maxBodyLength: 1000,
      execFileFn: opts.execFileFn,
    })
  }

  preflightPublish(draft = {}) {
    const base = super.preflightPublish(draft)
    const body = String(draft.body || '')
    if (/(https?:\/\/|微信|qq群|网盘链接)/i.test(body)) {
      base.warnings.push({
        code: 'XHS_DIRECT_LINK_RISK',
        message: '小红书正文严禁直接放外链/微信号/直链，建议改用 3-5 字夸克搜词或评论区温和引导',
      })
    }
    return base
  }
}
