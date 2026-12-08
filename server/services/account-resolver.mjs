/**
 * 禾杨推流工坊 · 真实账号主页链接与平台唯一 ID 智能解析服务
 *
 * 支持 8 大主流创作者平台：
 *   douyin / xiaohongshu / bilibili / zhihu / x / kuaishou / github / wechat_mp
 *
 * 设计红线：
 * 1. 纯本地确定性提取唯一 platform_uid 与规范 profile_url；
 * 2. 轻量公开页标题探测仅限白名单创作者平台域名（严防 SSRF），强制 <= 3.5s 超时；
 * 3. 优雅降级，绝不编造虚假粉丝数或虚构昵称。
 *
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

export const SUPPORTED_ACCOUNT_PLATFORMS = Object.freeze([
  'douyin',
  'xiaohongshu',
  'bilibili',
  'zhihu',
  'x',
  'kuaishou',
  'github',
  'wechat_mp',
])

const PLATFORM_LABELS = Object.freeze({
  douyin: '抖音',
  xiaohongshu: '小红书',
  bilibili: 'B站',
  zhihu: '知乎',
  x: 'X (Twitter)',
  kuaishou: '快手',
  github: 'GitHub',
  wechat_mp: '微信公众号',
})

const X_RESERVED_PATHS = new Set([
  'home', 'explore', 'notifications', 'messages', 'compose', 'i', 'search',
  'intent', 'settings', 'login', 'signup', 'tos', 'privacy', 'share', 'hashtag',
])

const GITHUB_RESERVED_PATHS = new Set([
  'features', 'explore', 'topics', 'trending', 'collections', 'events', 'sponsors',
  'login', 'signup', 'settings', 'notifications', 'new', 'organizations', 'marketplace', 'pricing',
])

const ALLOWED_FETCH_HOSTS = [
  /(^|\.)douyin\.com$/i,
  /(^|\.)iesdouyin\.com$/i,
  /(^|\.)xiaohongshu\.com$/i,
  /(^|\.)rednote\.com$/i,
  /(^|\.)xhslink\.com$/i,
  /(^|\.)bilibili\.com$/i,
  /(^|\.)zhihu\.com$/i,
  /(^|\.)x\.com$/i,
  /(^|\.)twitter\.com$/i,
  /(^|\.)kuaishou\.com$/i,
  /(^|\.)github\.com$/i,
  /(^|\.)mp\.weixin\.qq\.com$/i,
]

const GENERIC_BLOCKED_TITLES = [
  /^抖音[-—\s]*记录美好生活/i,
  /^验证码|安全验证|滑块验证|访问受限|登录|请先登录/i,
  /^小红书\s*[-—|]\s*你的生活/i,
  /^知乎\s*[-—|]\s*有问题/i,
  /^哔哩哔哩\s*\(゜-゜\)/i,
  /^快手\s*[-—|]\s*拥抱每一种生活/i,
  /^微信公众平台$/i,
  /^Just a moment|Access Denied|403 Forbidden|404 Not Found|Page not found/i,
  /^X(\s*\/\s*Twitter)?$/i,
  /^Log in to X/i,
]

export function normalizeAccountPlatform(raw = '') {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return ''
  if (['douyin', 'dy', '抖音'].includes(s)) return 'douyin'
  if (['xiaohongshu', 'xhs', 'rednote', 'redbook', '小红书'].includes(s)) return 'xiaohongshu'
  if (['bilibili', 'bili', 'b站', 'bstation', 'biliup'].includes(s)) return 'bilibili'
  if (['zhihu', 'zhihu_article', 'zhihu_creator', '知乎'].includes(s)) return 'zhihu'
  if (['x', 'x_twitter', 'twitter', 'tweet'].includes(s)) return 'x'
  if (['kuaishou', 'ks', '快手'].includes(s)) return 'kuaishou'
  if (['github', 'gh'].includes(s)) return 'github'
  if (['wechat_mp', 'wechat', 'wxmp', 'mp', 'weixin', '公众号', '微信公众号'].includes(s)) return 'wechat_mp'
  return s
}

function isAllowedPublicHost(urlStr = '') {
  try {
    const u = new URL(urlStr)
    if (!['http:', 'https:'].includes(u.protocol)) return false
    return ALLOWED_FETCH_HOSTS.some((re) => re.test(u.hostname))
  } catch {
    return false
  }
}

function extractEmbeddedUrl(rawInput = '') {
  const text = String(rawInput || '').trim()
  if (!text) return ''
  const fullMatch = text.match(/https?:\/\/[^\s"'<>，。；！）)】]+/i)
  if (fullMatch && fullMatch[0]) {
    return fullMatch[0].replace(/[.,;:!?，。；！？）】]+$/, '')
  }
  const bareMatch = text.match(
    /(?:www\.|space\.|m\.|v\.|live\.|mp\.)?(?:douyin\.com|iesdouyin\.com|xiaohongshu\.com|rednote\.com|xhslink\.com|bilibili\.com|zhihu\.com|x\.com|twitter\.com|kuaishou\.com|github\.com|mp\.weixin\.qq\.com)\/[^\s"'<>，。；！）)】]+/i,
  )
  if (bareMatch && bareMatch[0]) {
    return `https://${bareMatch[0].replace(/[.,;:!?，。；！？）】]+$/, '')}`
  }
  return ''
}

function decodeSafe(seg = '') {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

function buildCanonicalProfileUrl(platform, uid, extra = {}) {
  const cleanUid = String(uid || '').trim()
  if (!cleanUid) return ''
  switch (platform) {
    case 'douyin':
      if (cleanUid.startsWith('short:')) return extra.originalUrl || ''
      return `https://www.douyin.com/user/${encodeURIComponent(cleanUid)}`
    case 'xiaohongshu':
      if (cleanUid.startsWith('short:')) return extra.originalUrl || ''
      return `https://www.xiaohongshu.com/user/profile/${encodeURIComponent(cleanUid)}`
    case 'bilibili':
      return `https://space.bilibili.com/${encodeURIComponent(cleanUid)}`
    case 'zhihu':
      return extra.zhihuOrg
        ? `https://www.zhihu.com/org/${encodeURIComponent(cleanUid)}`
        : `https://www.zhihu.com/people/${encodeURIComponent(cleanUid)}`
    case 'x':
      return `https://x.com/${encodeURIComponent(cleanUid)}`
    case 'kuaishou':
      return `https://www.kuaishou.com/profile/${encodeURIComponent(cleanUid)}`
    case 'github':
      return `https://github.com/${encodeURIComponent(cleanUid)}`
    case 'wechat_mp':
      if (/^[A-Za-z0-9+/=_-]{8,}$/.test(cleanUid) && cleanUid.endsWith('==')) {
        return `https://mp.weixin.qq.com/mp/profile_ext?action=home&__biz=${encodeURIComponent(cleanUid)}`
      }
      return extra.originalUrl || ''
    default:
      return extra.originalUrl || ''
  }
}

function parseProfileUrl(urlStr) {
  let u
  try {
    u = new URL(urlStr)
  } catch {
    return null
  }
  const host = u.hostname.toLowerCase()
  const segments = u.pathname.split('/').map((s) => decodeSafe(s.trim())).filter(Boolean)

  // 1. 抖音
  if (/(^|\.)douyin\.com$/i.test(host) || /(^|\.)iesdouyin\.com$/i.test(host)) {
    if (host === 'v.douyin.com' && segments[0]) {
      return {
        platform: 'douyin',
        platform_uid: `short:${segments[0]}`,
        profile_url: u.toString(),
        handle: segments[0],
        resolved_from: 'short_url',
        needs_redirect_expand: true,
      }
    }
    const userIdx = segments.findIndex((s) => s.toLowerCase() === 'user')
    const secUid = userIdx >= 0 ? segments[userIdx + 1] : (u.searchParams.get('sec_uid') || '')
    if (secUid) {
      return {
        platform: 'douyin',
        platform_uid: secUid,
        profile_url: buildCanonicalProfileUrl('douyin', secUid),
        handle: secUid.length > 24 ? `${secUid.slice(0, 12)}...` : secUid,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'douyin',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  // 2. 小红书 / RedNote
  if (/(^|\.)xiaohongshu\.com$/i.test(host) || /(^|\.)rednote\.com$/i.test(host) || /(^|\.)xhslink\.com$/i.test(host)) {
    if (/(^|\.)xhslink\.com$/i.test(host) && segments.length > 0) {
      const code = segments[segments.length - 1]
      return {
        platform: 'xiaohongshu',
        platform_uid: `short:${code}`,
        profile_url: u.toString(),
        handle: code,
        resolved_from: 'short_url',
        needs_redirect_expand: true,
      }
    }
    const profileIdx = segments.findIndex((s) => s.toLowerCase() === 'profile')
    const uid = profileIdx >= 0 ? segments[profileIdx + 1] : ''
    if (uid) {
      return {
        platform: 'xiaohongshu',
        platform_uid: uid,
        profile_url: buildCanonicalProfileUrl('xiaohongshu', uid),
        handle: uid,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'xiaohongshu',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  // 3. B 站
  if (/(^|\.)bilibili\.com$/i.test(host)) {
    let mid = ''
    if (host.startsWith('space.') && segments[0] && /^\d+$/.test(segments[0])) {
      mid = segments[0]
    } else {
      const spaceIdx = segments.findIndex((s) => s.toLowerCase() === 'space')
      if (spaceIdx >= 0 && segments[spaceIdx + 1] && /^\d+$/.test(segments[spaceIdx + 1])) {
        mid = segments[spaceIdx + 1]
      }
    }
    if (mid) {
      return {
        platform: 'bilibili',
        platform_uid: mid,
        profile_url: buildCanonicalProfileUrl('bilibili', mid),
        handle: `UID:${mid}`,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'bilibili',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  // 4. 知乎
  if (/(^|\.)zhihu\.com$/i.test(host)) {
    const peopleIdx = segments.findIndex((s) => s.toLowerCase() === 'people' || s.toLowerCase() === 'org')
    if (peopleIdx >= 0 && segments[peopleIdx + 1]) {
      const isOrg = segments[peopleIdx].toLowerCase() === 'org'
      const token = segments[peopleIdx + 1]
      return {
        platform: 'zhihu',
        platform_uid: token,
        profile_url: buildCanonicalProfileUrl('zhihu', token, { zhihuOrg: isOrg }),
        handle: token,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'zhihu',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  // 5. X / Twitter
  if (/(^|\.)x\.com$/i.test(host) || /(^|\.)twitter\.com$/i.test(host)) {
    const first = String(segments[0] || '').replace(/^@/, '')
    if (first && !X_RESERVED_PATHS.has(first.toLowerCase()) && /^[A-Za-z0-9_]{1,30}$/.test(first)) {
      return {
        platform: 'x',
        platform_uid: first.toLowerCase(),
        profile_url: buildCanonicalProfileUrl('x', first),
        handle: `@${first}`,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'x',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  // 6. 快手
  if (/(^|\.)kuaishou\.com$/i.test(host)) {
    const profIdx = segments.findIndex((s) => s.toLowerCase() === 'profile')
    const uid = profIdx >= 0 ? segments[profIdx + 1] : ''
    if (uid) {
      return {
        platform: 'kuaishou',
        platform_uid: uid,
        profile_url: buildCanonicalProfileUrl('kuaishou', uid),
        handle: uid,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'kuaishou',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  // 7. GitHub
  if (/(^|\.)github\.com$/i.test(host)) {
    const first = String(segments[0] || '').replace(/^@/, '')
    if (first && !GITHUB_RESERVED_PATHS.has(first.toLowerCase()) && /^[A-Za-z0-9-]{1,39}$/.test(first)) {
      return {
        platform: 'github',
        platform_uid: first.toLowerCase(),
        profile_url: buildCanonicalProfileUrl('github', first),
        handle: first,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'github',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  // 8. 微信公众号
  if (host === 'mp.weixin.qq.com') {
    const biz = String(u.searchParams.get('__biz') || u.searchParams.get('biz') || '').trim()
    if (biz) {
      return {
        platform: 'wechat_mp',
        platform_uid: biz,
        profile_url: buildCanonicalProfileUrl('wechat_mp', biz, { originalUrl: u.toString() }),
        handle: biz,
        resolved_from: 'profile_url',
      }
    }
    return {
      platform: 'wechat_mp',
      platform_uid: '',
      profile_url: u.toString(),
      handle: '',
      resolved_from: 'profile_url',
    }
  }

  return null
}

function inferPlatformFromRawId(rawId = '') {
  const s = String(rawId || '').trim()
  if (/^MS4wLjAB[A-Za-z0-9_-]{12,}$/.test(s)) return 'douyin'
  if (/^[0-9a-f]{24}$/i.test(s)) return 'xiaohongshu'
  if (/^UID[:：]?\s*\d{4,}$/i.test(s)) return 'bilibili'
  if (/^M[zZ][A-Za-z0-9+/=_-]{8,}==$/.test(s)) return 'wechat_mp'
  return ''
}

/**
 * 纯同步、零网络解析账号输入（主页 URL 或平台唯一账号 ID）
 */
export function parseAccountIdentity({ input = '', platform = '' } = {}) {
  const rawInput = String(input || '').trim()
  const hintPlatform = normalizeAccountPlatform(platform)

  if (!rawInput) {
    const err = new Error('INVALID_ACCOUNT_INPUT: 请粘贴账号主页链接或输入平台唯一账号 ID')
    err.statusCode = 400
    err.code = 'INVALID_ACCOUNT_INPUT'
    throw err
  }

  const embeddedUrl = extractEmbeddedUrl(rawInput)
  if (embeddedUrl) {
    const parsedUrl = parseProfileUrl(embeddedUrl)
    if (!parsedUrl) {
      const err = new Error('UNSUPPORTED_PROFILE_URL: 暂不支持该站点主页链接，请粘贴抖音/小红书/B站/知乎/X/快手/GitHub/公众号主页链接')
      err.statusCode = 400
      err.code = 'UNSUPPORTED_PROFILE_URL'
      throw err
    }
    if (!parsedUrl.platform_uid) {
      const err = new Error(
        `PROFILE_UID_NOT_FOUND: 已识别为${PLATFORM_LABELS[parsedUrl.platform] || parsedUrl.platform}链接，但未能从中提取到具体账号主页 ID，请复制完整个人主页链接`,
      )
      err.statusCode = 400
      err.code = 'PROFILE_UID_NOT_FOUND'
      throw err
    }
    return parsedUrl
  }

  // 非 URL：按平台唯一账号 ID / 句柄解析
  const resolvedPlatform = hintPlatform || inferPlatformFromRawId(rawInput)
  if (!resolvedPlatform || !SUPPORTED_ACCOUNT_PLATFORMS.includes(resolvedPlatform)) {
    const err = new Error('PLATFORM_REQUIRED: 未检测到主页链接，请先选择对应平台再输入账号唯一 ID')
    err.statusCode = 400
    err.code = 'PLATFORM_REQUIRED'
    throw err
  }

  let uid = rawInput.replace(/^@+/, '').trim()
  if (resolvedPlatform === 'bilibili') {
    uid = uid.replace(/^UID[:：]?\s*/i, '').trim()
    if (!/^\d+$/.test(uid)) {
      const err = new Error('INVALID_BILIBILI_UID: B 站账号唯一 ID 应为纯数字 UID（或直接粘贴 space.bilibili.com 主页链接）')
      err.statusCode = 400
      err.code = 'INVALID_BILIBILI_UID'
      throw err
    }
  } else if (resolvedPlatform === 'x' || resolvedPlatform === 'github') {
    uid = uid.toLowerCase()
  }

  if (!uid) {
    const err = new Error('INVALID_ACCOUNT_UID: 账号唯一 ID 不能为空')
    err.statusCode = 400
    err.code = 'INVALID_ACCOUNT_UID'
    throw err
  }

  const handle = resolvedPlatform === 'x'
    ? `@${rawInput.replace(/^@+/, '').trim()}`
    : (resolvedPlatform === 'bilibili' ? `UID:${uid}` : rawInput.replace(/^@+/, '').trim())

  return {
    platform: resolvedPlatform,
    platform_uid: uid,
    profile_url: buildCanonicalProfileUrl(resolvedPlatform, uid),
    handle,
    resolved_from: 'platform_uid',
  }
}

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ')
    .trim()
}

function cleanPublicTitleToDisplayName(rawTitle = '', platform = '') {
  let title = decodeHtmlEntities(rawTitle).replace(/\s+/g, ' ').trim()
  if (!title) return ''
  for (const blocked of GENERIC_BLOCKED_TITLES) {
    if (blocked.test(title)) return ''
  }

  switch (platform) {
    case 'douyin':
      title = title.replace(/(的抖音主页|的抖音).*$/i, '').replace(/\s*[-—|]\s*抖音.*$/i, '').trim()
      break
    case 'xiaohongshu':
      title = title.replace(/\s*[-—|]\s*(小红书|REDnote).*$/i, '').trim()
      break
    case 'bilibili':
      title = title.replace(/的个人空间\s*[-—|]?\s*.*$/i, '').replace(/\s*[-—|]\s*哔哩哔哩.*$/i, '').trim()
      break
    case 'zhihu':
      title = title.replace(/\s*[-—|]\s*知乎.*$/i, '').trim()
      break
    case 'x': {
      // 例："Merziller (@merziller) / X" 或 "Merziller on X"
      title = title.replace(/\s*\(@[^)]+\)\s*[/|].*$/i, '').replace(/\s+on\s+(X|Twitter).*$/i, '').replace(/\s*[/|]\s*(X|Twitter)$/i, '').trim()
      break
    }
    case 'kuaishou':
      title = title.replace(/\s*[-—|]\s*快手.*$/i, '').trim()
      break
    case 'github': {
      // 例："merziller (Merziller) · GitHub"
      const m = title.match(/^[^\s(]+\s*\(([^)]+)\)\s*[·|-]\s*GitHub/i)
      if (m && m[1]) {
        title = m[1].trim()
      } else {
        title = title.replace(/\s*[·|-]\s*GitHub.*$/i, '').trim()
      }
      break
    }
    case 'wechat_mp':
      title = title.replace(/\s*[-—|]\s*微信公众平台.*$/i, '').trim()
      break
    default:
      break
  }

  for (const blocked of GENERIC_BLOCKED_TITLES) {
    if (blocked.test(title)) return ''
  }
  if (title.length < 1 || title.length > 60) return ''
  return title
}

function extractMetaFromHtml(html = '', platform = '') {
  const sample = String(html || '').slice(0, 140000)
  const ogTitleMatch =
    sample.match(/<meta[^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]+content=["']([^"']+)["']/i) ||
    sample.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:title|twitter:title)["']/i)
  const titleTagMatch = sample.match(/<title[^>]*>([\s\S]*?)<\/title>/i)

  const rawTitle = (ogTitleMatch && ogTitleMatch[1]) || (titleTagMatch && titleTagMatch[1]) || ''
  const displayName = cleanPublicTitleToDisplayName(rawTitle, platform)

  const ogImgMatch =
    sample.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    sample.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)
  let avatarUrl = ''
  if (ogImgMatch && ogImgMatch[1]) {
    const candidate = decodeHtmlEntities(ogImgMatch[1])
    if (/^https?:\/\//i.test(candidate)) {
      avatarUrl = candidate
    }
  }

  return { displayName, avatarUrl }
}

/**
 * 完整解析真实账号主页链接/唯一 ID，并轻量尝试拉取公开主页标题/昵称（3.5s 超时优雅降级）
 */
export async function resolveAccountIdentity(
  { input = '', platform = '', skip_network = false } = {},
  { fetchFn = globalThis.fetch, timeoutMs = 3500 } = {},
) {
  let parsed = parseAccountIdentity({ input, platform })
  let displayName = ''
  let avatarUrl = ''
  let verifiedStatus = 'parsed_only'
  let note = ''

  const canFetch = !skip_network && typeof fetchFn === 'function' && parsed.profile_url && isAllowedPublicHost(parsed.profile_url)

  if (canFetch) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const effectiveTimeout = Math.max(500, Math.min(3500, Number(timeoutMs || 3500)))
    const timer = controller ? setTimeout(() => controller.abort(), effectiveTimeout) : null
    try {
      const res = await fetchFn(parsed.profile_url, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal: controller ? controller.signal : undefined,
      })

      // 短链跳转后二次抽取规范主页 ID
      if (parsed.needs_redirect_expand && res?.url && res.url !== parsed.profile_url) {
        const expanded = parseProfileUrl(res.url)
        if (expanded && expanded.platform_uid && !expanded.platform_uid.startsWith('short:')) {
          parsed = {
            ...expanded,
            resolved_from: 'short_url',
          }
        }
      }

      if (res && res.ok) {
        const html = typeof res.text === 'function' ? await res.text() : ''
        const meta = extractMetaFromHtml(html, parsed.platform)
        if (meta.displayName) {
          displayName = meta.displayName
          verifiedStatus = 'verified_public'
        }
        if (meta.avatarUrl) {
          avatarUrl = meta.avatarUrl
        }
      }
    } catch {
      // 网络受限、平台反爬或超时时严格优雅降级，不影响用户绑定
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  const platLabel = PLATFORM_LABELS[parsed.platform] || parsed.platform
  if (verifiedStatus === 'verified_public') {
    note = `已识别${platLabel}主页并读取到公开昵称「${displayName}」（唯一 ID：${parsed.platform_uid}）。`
  } else if (parsed.needs_redirect_expand && parsed.platform_uid.startsWith('short:')) {
    note = `已识别${platLabel}短链接；暂无法展开最终主页 ID，建议在浏览器打开主页后复制完整地址，或手动填写展示昵称。`
  } else {
    note = `已精准识别${platLabel}唯一账号 ID（${parsed.platform_uid}）；该平台暂未返回公开主页昵称，你可直接自定义展示昵称（昵称允许重复，系统按平台+唯一 ID 精准识别）。`
  }

  return {
    ok: true,
    platform: parsed.platform,
    platform_label: platLabel,
    platform_uid: parsed.platform_uid,
    profile_url: parsed.profile_url,
    display_name: displayName,
    handle: parsed.handle || parsed.platform_uid,
    avatar_url: avatarUrl,
    followers_count: 0,
    verified_status: verifiedStatus,
    resolved_from: parsed.resolved_from,
    note,
  }
}
