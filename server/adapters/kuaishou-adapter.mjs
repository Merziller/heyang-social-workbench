/**
 * 快手适配器 (L3 · social-auto-upload / 工作室草稿桥接)
 * 支持黑岩故事会小程序挂载元数据透传与合规草稿预检。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { BaseProviderAdapter } from './base.mjs'

export class KuaishouAdapter extends BaseProviderAdapter {
  constructor(opts = {}) {
    super({
      id: 'kuaishou',
      name: '快手 (条漫/黑岩挂载)',
      nameEn: 'Kuaishou Bridge',
      tier: 'L3_STUDIO_BRIDGE',
      binaryName: 'social-auto-upload',
      versionArgs: ['--version'],
      installCmd: '可选配合 social-auto-upload 或本地草稿预填模式使用',
      officialUrl: 'https://cp.kuaishou.com/',
      capabilities: ['draft_prefill', 'miniapp_heiyan_meta', 'comic_short_video'],
      riskProfile: 'studio_bridge_draft',
      maxTitleLength: 50,
      maxBodyLength: 500,
      execFileFn: opts.execFileFn,
    })
  }

  preflightPublish(draft = {}) {
    const base = super.preflightPublish(draft)
    if (draft.miniapp_book_id || draft.anchor_title) {
      base.miniapp_mount = {
        miniapp_book_id: String(draft.miniapp_book_id || ''),
        anchor_title: String(draft.anchor_title || ''),
        top_comment_code: String(draft.top_comment_code || ''),
        ready: Boolean(draft.miniapp_book_id && draft.anchor_title),
      }
      if (!base.miniapp_mount.ready) {
        base.warnings.push({
          code: 'KUAISHOU_MINIAPP_INCOMPLETE',
          message: '挂载黑岩小程序时需同时提供 miniapp_book_id 与 anchor_title',
        })
      }
    }
    return base
  }
}
