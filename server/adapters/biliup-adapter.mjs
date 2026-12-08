/**
 * B 站适配器 (L2 · biliup / biliup-rs)
 * 适配开源工具演示视频、多 P 分片预检与置顶网盘/GitHub 简介模板。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { BaseProviderAdapter } from './base.mjs'

export class BiliupAdapter extends BaseProviderAdapter {
  constructor(opts = {}) {
    super({
      id: 'bilibili',
      name: 'B 站 (biliup-rs)',
      nameEn: 'Bilibili biliup',
      tier: 'L2_OSS_CLI_MCP',
      binaryName: 'biliup',
      versionArgs: ['--version'],
      installCmd: '从 https://github.com/biliup/biliup-rs/releases 下载单文件 biliup 放入 bin/',
      officialUrl: 'https://github.com/biliup/biliup-rs',
      capabilities: ['multipart_upload', 'pinned_comment_template', 'draft_prefill'],
      riskProfile: 'rate_limited_draft',
      maxTitleLength: 80,
      maxBodyLength: 2000,
      execFileFn: opts.execFileFn,
    })
  }
}
