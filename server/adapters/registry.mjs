/**
 * 禾杨推流工坊 · 7 平台 ProviderAdapter 注册与并发探针中心
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import { BiliupAdapter } from './biliup-adapter.mjs'
import { DouyinOfficialAdapter } from './douyin-official.mjs'
import { GithubGhAdapter } from './github-gh.mjs'
import { KuaishouAdapter } from './kuaishou-adapter.mjs'
import { XXurlAdapter } from './x-xurl.mjs'
import { XhsAdapter } from './xhs-adapter.mjs'
import { ZhihuAdapter } from './zhihu-adapter.mjs'

export function createAdapterRegistry(opts = {}) {
  const list = [
    new DouyinOfficialAdapter(opts),
    new ZhihuAdapter(opts),
    new XXurlAdapter(opts),
    new GithubGhAdapter(opts),
    new BiliupAdapter(opts),
    new XhsAdapter(opts),
    new KuaishouAdapter(opts),
  ]

  const map = new Map(list.map((adapter) => [adapter.id, adapter]))
  let lastProbe = null

  async function probeAll({ force = false, execFileFn = opts.execFileFn } = {}) {
    if (!force && lastProbe && Date.now() - lastProbe.timestampMs < 30000) {
      return lastProbe.result
    }
    const items = await Promise.all(list.map((adapter) => adapter.probeEnvironment({ execFileFn })))
    const installedCount = items.filter((item) => item.installed).length
    const result = {
      total: items.length,
      installed_count: installedCount,
      fallback_count: items.length - installedCount,
      probed_at: new Date().toISOString(),
      adapters: items,
    }
    lastProbe = { timestampMs: Date.now(), result }
    return result
  }

  const aliasMap = {
    x_twitter: 'x',
    twitter: 'x',
    tweet: 'x',
    xhs: 'xiaohongshu',
    rednote: 'xiaohongshu',
    redbook: 'xiaohongshu',
    bili: 'bilibili',
    biliup: 'bilibili',
  }

  return {
    list,
    map,
    get(id) {
      const key = String(id || '').trim().toLowerCase()
      const normalized = aliasMap[key] || key
      return map.get(normalized) || null
    },
    probeAll,
  }
}
