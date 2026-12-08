/**
 * 禾杨推流工坊 · 光影编辑室轻量状态管理与防焦点打断控制 (V4)
 */

const VALID_TABS = new Set(['home', 'douyin', 'create', 'publish', 'settings'])
const VALID_DOUYIN_SUBS = new Set(['diag', 'hooks', 'table'])
const VALID_PUBLISH_MAIN_TABS = new Set(['draft', 'netdisk', 'zhihu'])
const VALID_PUBLISH_SUBS = new Set(['editor', 'variants', 'jobs'])
const VALID_SETTINGS_SUBS = new Set(['ai', 'site', 'tools', 'appearance'])
const VALID_MOTION = new Set(['vibrant', 'calm', 'still'])

export const TAB_META = Object.freeze({
  home: { title: '工作台', sub: '今日增长 4 步接力、3D 声画光波场与实时运营摘要' },
  douyin: { title: '复盘', sub: '抖音逐秒留存曲线、流量池阶梯与 AI 前 3 秒钩子诊室' },
  create: { title: '制片', sub: 'AI 杂志大片、纯 AI 原图直出与 0 秒矢量快卡，多图套送分发' },
  publish: { title: '分发', sub: '多端草稿箱安全预填、网盘拉新挂链、知乎防漏单与评论收割' },
  settings: { title: '设置', sub: 'AI 模型、真实账号主页绑定、星桥插件与画面安全设置' },
})

function readInitialParams() {
  const params = new URLSearchParams(window.location.search)
  const rawTheme = params.get('theme')
  const storedTheme = localStorage.getItem('lumina_press_theme')
  const theme = rawTheme === 'light' || rawTheme === 'dark'
    ? rawTheme
    : (storedTheme === 'light' ? 'light' : 'dark')

  const rawTab = params.get('tab')
  let tab = VALID_TABS.has(rawTab) ? rawTab : 'home'

  const rawSub = params.get('sub')
  const douyinSub = VALID_DOUYIN_SUBS.has(rawSub) ? rawSub : 'diag'
  let publishMainTab = VALID_PUBLISH_MAIN_TABS.has(rawSub) ? rawSub : 'draft'
  const publishSub = VALID_PUBLISH_SUBS.has(rawSub) ? rawSub : 'editor'
  const settingsSub = VALID_SETTINGS_SUBS.has(rawSub) ? rawSub : 'ai'

  // 优雅兼容旧书签：?tab=create&sub=netdisk|zhihu 自动落到分发页对应子页签
  if (tab === 'create' && (rawSub === 'netdisk' || rawSub === 'zhihu')) {
    tab = 'publish'
    publishMainTab = rawSub
  }

  const copilotOpen = params.get('copilot') === 'open'

  const rawMotion = localStorage.getItem('lumina_motion_level')
  const motionLevel = VALID_MOTION.has(rawMotion) ? rawMotion : 'vibrant'

  const rawCarousel = localStorage.getItem('lumina_bg_carousel')
  const bgCarouselEnabled = rawCarousel === null ? true : rawCarousel !== 'false'

  return {
    theme,
    tab,
    douyinSub,
    publishMainTab,
    publishSub,
    settingsSub,
    copilotOpen,
    motionLevel,
    bgCarouselEnabled,
  }
}

const init = readInitialParams()

export const store = {
  theme: init.theme,
  tab: init.tab,
  copilotOpen: init.copilotOpen,
  sseConnected: false,

  // 视觉动效与背景轮播偏好
  motionLevel: init.motionLevel, // 'vibrant' | 'calm' | 'still'
  bgCarouselEnabled: init.bgCarouselEnabled,
  currentSceneName: '',

  // 各主舱紧凑子页签状态
  homeBottomTab: 'sentinel', // 'sentinel' | 'feed'
  douyinSub: init.douyinSub, // 'diag' | 'hooks' | 'table'
  douyinChartMode: 'curve', // 'curve' | 'pools'
  publishMainTab: init.publishMainTab, // 'draft' | 'netdisk' | 'zhihu'
  netdiskRightTab: 'guide', // 'guide' | 'ledger'
  publishSub: init.publishSub, // 'editor' | 'variants' | 'jobs'
  settingsSub: init.settingsSub, // 'ai' | 'site' | 'tools' | 'appearance'
  settingsAiTab: 'text', // 'text' | 'image'

  // 弹窗状态
  providerModalOpen: false,
  commentModalOpen: false,
  douyinGuideModalOpen: false,
  relayGuideModalOpen: false,
  accountModalOpen: false,

  // 后端数据缓存
  overview: null,
  aiProviders: null,
  aiModelsCatalog: null,
  settings: null,
  douyin: null,
  atelier: null,
  zhihu: null,
  netdisk: null,
  publishJobs: [],
  commentLeads: [],
  accounts: [],
  adapters: null,
  relayClients: null,
  vaultItems: [],

  // AI 副驾单次对话临时模型覆盖（不改全站默认；为 null 则跟随全站主模型）
  copilotModelOverride: null, // { provider_id, provider_name, model_id, is_free_or_local }

  // 各业务页持久草稿态（切页不丢失用户正在编辑的内容）
  douyinSelectedId: '',
  douyinSortMode: 'recent', // 'recent' | 'drop2s' | 'views'
  douyinDiagnostic: null,
  douyinImportAccountId: '',

  createTopic: '',
  createPlatform: 'xiaohongshu',
  createCount: 4,
  createRenderMode: 'ai_magazine', // 'ai_magazine' | 'ai_pure' | 'template_card'
  createImageStyle: 'editorial_photo', // 'editorial_photo' | 'modern_illustration' | 'minimal_3d' | 'guofeng_art' | 'comic_cel'
  createAspectRatio: '3:4', // '3:4' | '1:1' | '16:9'
  createCustomPrompt: '',
  createImageOverride: null, // { provider_id, provider_name, model_id, is_free_or_local } | null
  createBusyMessage: '',
  atelierSelectedIds: [], // 画廊多选套图 ID 列表（最多 6 张）
  atelierAsyncJob: null, // { batch_id, status, total_planned, generated_count, remaining_count, topic, error }
  netdiskLargeOnly: true,
  netdiskGuide: null,
  netdiskSelectedPkg: null,

  draftEditor: {
    platform: 'xiaohongshu',
    accountId: '',
    title: '',
    body: '',
    tagsText: 'AI工具, 效率工作台, 创作者必备',
    panGuide: '',
    imagesBase64: [], // 1~6 张高清 PNG Base64 数组
    imagesMeta: [], // 与 imagesBase64 对应的图片标签
    attachmentLabel: '',
    preflight: null,
    activeVariantPlatform: 'xiaohongshu',
    lastDispatchResult: null,
  },

  commentRawInput: '',
  commentImportPlatform: 'douyin',

  accountForm: {
    editingId: '',
    resolveInput: '',
    resolvePlatformHint: '',
    platform: 'douyin',
    platform_uid: '',
    profile_url: '',
    display_name: '',
    handle: '',
    relay_window_id: '',
    verified_status: 'unverified',
    resolveNote: '',
    resolving: false,
  },

  providerForm: {
    editingId: '',
    capability: 'text', // 'text' | 'image'
    protocol: 'openai_compat',
    preset: 'deepseek',
    name: 'DeepSeek 官方',
    base_url: 'https://api.deepseek.com/v1',
    model_id: 'deepseek-chat',
    api_key: '',
    is_free_or_local: false,
    probedModels: [],
  },
  providerTestResults: {},

  // AI 副驾多轮历史
  copilotMessages: [
    {
      role: 'assistant',
      content: '你好，我是光影编辑室的 AI 创作副驾。\n点击顶部模型胶囊可随时秒切任意模型（支持「仅本次对话」或「全站默认」），也可直接点上方快捷指令或追问改稿。全流程仅存草稿箱护号。',
      steps: [],
      quick_actions: [],
      meta: '',
    },
  ],
  copilotBusy: false,

  // 全局舞台脉冲快照
  lastPulse: {
    stage: 'idle',
    label: '声画光波场 · 编辑室已就绪',
    intensity: 0.38,
  },
}

/**
 * 关键防 Bug 纪律：
 * 当用户正聚焦在任意输入框（input / textarea / select / contenteditable）时，
 * 严禁由后台实时事件触发整页 host.innerHTML 暴力重绘导致光标与未提交内容丢失！
 */
export function isUserEditingInput() {
  const el = document.activeElement
  if (!el) return false
  const tag = (el.tagName || '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return false
}

export function syncUrlState() {
  try {
    const url = new URL(window.location.href)
    url.searchParams.set('theme', store.theme)
    url.searchParams.set('tab', store.tab)
    if (store.tab === 'douyin' && store.douyinSub !== 'diag') {
      url.searchParams.set('sub', store.douyinSub)
    } else if (store.tab === 'publish') {
      if (store.publishMainTab !== 'draft') {
        url.searchParams.set('sub', store.publishMainTab)
      } else if (store.publishSub !== 'editor') {
        url.searchParams.set('sub', store.publishSub)
      } else {
        url.searchParams.delete('sub')
      }
    } else if (store.tab === 'settings' && store.settingsSub !== 'ai') {
      url.searchParams.set('sub', store.settingsSub)
    } else {
      url.searchParams.delete('sub')
    }
    if (store.copilotOpen) {
      url.searchParams.set('copilot', 'open')
    } else {
      url.searchParams.delete('copilot')
    }
    window.history.replaceState({}, '', url.toString())
  } catch {
    // 忽略特殊环境 history 限制
  }
}

export function clearStalePreflight() {
  if (store.draftEditor.preflight) {
    store.draftEditor.preflight = null
  }
}

export function getActiveAiDisplay() {
  const list = store.aiProviders?.providers || store.aiModelsCatalog?.providers || []
  const active = list.find((p) => p.is_active) || list[0]
  if (active) {
    return {
      id: active.id || '',
      name: active.name || active.preset || 'AI 模型',
      model: active.model_id || 'auto',
      isFree: Boolean(active.is_free_or_local),
      hasKey: Boolean(active.has_api_key),
      preset: active.preset || '',
      label: `${active.name || active.preset} · ${active.model_id || 'auto'}`,
    }
  }
  const ovAi = store.overview?.ai_active
  if (ovAi) {
    const nm = ovAi.name || ovAi.provider_name || '本机 Magpie'
    const md = ovAi.model_id || ovAi.model || 'auto'
    return {
      id: ovAi.id || '',
      name: nm,
      model: md,
      isFree: Boolean(ovAi.is_free_or_local),
      hasKey: Boolean(ovAi.has_api_key),
      preset: ovAi.preset || '',
      label: `${nm} · ${md}`,
    }
  }
  return {
    id: '',
    name: '本机 Magpie',
    model: 'auto',
    isFree: true,
    hasKey: false,
    preset: 'magpie',
    label: 'Magpie · auto',
  }
}

export function getActiveImageAiDisplay() {
  const list = store.aiProviders?.image_providers || store.aiModelsCatalog?.image_providers || []
  const activeId = store.aiProviders?.active_image_provider_id || store.aiModelsCatalog?.active_image_provider_id || ''
  const active =
    list.find((p) => p.is_active) ||
    (activeId ? list.find((p) => p.id === activeId) : null) ||
    list[0]
  if (active) {
    const nm = active.name || active.preset || 'AI 生图模型'
    const md = active.model_id || store.aiModelsCatalog?.active_image_model_id || 'auto'
    return {
      id: active.id || '',
      name: nm,
      model: md,
      isFree: Boolean(active.is_free_or_local),
      hasKey: Boolean(active.has_api_key),
      preset: active.preset || '',
      protocol: active.protocol || 'openai_images',
      label: `${nm} · ${md}`,
    }
  }
  const ovImg = store.overview?.ai_image_active
  if (ovImg) {
    const nm = ovImg.name || ovImg.provider_name || '本机 Magpie 生图池'
    const md = ovImg.model_id || ovImg.model || 'auto'
    return {
      id: ovImg.id || '',
      name: nm,
      model: md,
      isFree: Boolean(ovImg.is_free_or_local ?? true),
      hasKey: Boolean(ovImg.has_api_key),
      preset: ovImg.preset || '',
      protocol: ovImg.protocol || 'openai_images',
      label: `${nm} · ${md}`,
    }
  }
  return {
    id: '',
    name: '本机 Magpie 生图池',
    model: 'gptfree-pool/gpt-image-2',
    isFree: true,
    hasKey: false,
    preset: 'magpie_image',
    protocol: 'openai_images',
    label: '本机 Magpie 生图池 · gptfree-pool/gpt-image-2',
  }
}

export function getCopilotActiveModelDisplay() {
  if (store.copilotModelOverride?.model_id) {
    const o = store.copilotModelOverride
    return {
      isOverride: true,
      providerId: o.provider_id || '',
      providerName: o.provider_name || '临时模型',
      model: o.model_id,
      isFree: Boolean(o.is_free_or_local),
      label: `${o.model_id}`,
      fullLabel: `${o.provider_name || '自定义'} · ${o.model_id}`,
    }
  }
  const ai = getActiveAiDisplay()
  return {
    isOverride: false,
    providerId: ai.id,
    providerName: ai.name,
    model: ai.model,
    isFree: ai.isFree,
    label: ai.label,
    fullLabel: ai.label,
  }
}
