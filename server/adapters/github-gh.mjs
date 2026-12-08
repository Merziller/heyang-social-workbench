/**
 * GitHub 官方 CLI 适配器 (L1 · cli/cli `gh`)
 * 追踪仓库 Star / Fork / Release 下载趋势与跨平台内容引流归因。
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { BaseProviderAdapter } from './base.mjs'

export class GithubGhAdapter extends BaseProviderAdapter {
  constructor(opts = {}) {
    super({
      id: 'github',
      name: 'GitHub (官方 gh)',
      nameEn: 'GitHub Official CLI',
      tier: 'L1_OFFICIAL_CLI',
      binaryName: 'gh',
      versionArgs: ['--version'],
      installCmd: 'winget install --id GitHub.cli -e',
      officialUrl: 'https://cli.github.com/',
      capabilities: ['star_attribution', 'release_notes_draft', 'traffic_readonly', 'issue_tracking'],
      riskProfile: 'official_cli',
      maxTitleLength: 120,
      maxBodyLength: 10000,
      execFileFn: opts.execFileFn,
    })
  }
}
