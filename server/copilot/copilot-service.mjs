/**
 * 禾杨推流工坊 · 小白「AI 领航驾驶舱」统一实战服务 (POST /api/copilot/chat)
 *
 * 核心能力：
 *   1. 支持五大实战指令：diagnose_latest / create_cards / pick_pan_guide / prepare_draft / chat
 *   2. 自动根据自然中文消息识别意图，一键串联真实后端闭环
 *   3. 执行全程通过 SSE 广播 `stage_pulse` 与 `copilot_step`，实时驱动顶部 60fps Canvas 舞台光潮
 *   4. 恒定锁死 allow_paid_fallback = false 与 draft_only，绝不越权硬发、绝不静默烧付费 API
 *
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 */

import crypto from 'node:crypto'
import { checkZhihuMaintenanceWindow } from '../adapters/zhihu-adapter.mjs'
import { callAiText, getActiveAiProviderRow, getActiveAiSummary } from '../ai/model-router.mjs'
import { diagnoseDouyinRetention } from '../analytics/ai-diagnostician.mjs'
import { getDouyinOverview, importDouyinPayload } from '../analytics/douyin-retention.mjs'
import { generateAtelierBatch } from '../atelier/card-factory.mjs'
import { SECURITY_INVARIANTS } from '../config.mjs'
import { preflightContent, reshapeForPlatformsWithAi } from '../services/content-service.mjs'
import { fetchPanPackages, generateSafeGuideCard } from '../synergy/netdisk-synergy.mjs'

const VALID_ACTIONS = new Set([
  'diagnose_latest',
  'create_cards',
  'pick_pan_guide',
  'prepare_draft',
  'chat',
])

const PLATFORM_NAMES = Object.freeze({
  douyin: '抖音',
  xiaohongshu: '小红书',
  zhihu: '知乎',
  bilibili: 'B站',
  x: 'X (Twitter)',
  github: 'GitHub',
  kuaishou: '快手',
})

function normalizeChatHistory(rawHistory = []) {
  if (!Array.isArray(rawHistory)) return []
  const cleaned = []
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue
    const role = item.role === 'assistant' ? 'assistant' : (item.role === 'user' ? 'user' : '')
    const content = String(item.content || '').trim().slice(0, 2000)
    if (!role || !content) continue
    cleaned.push({ role, content })
  }
  // 截取最近 8 轮对话（最多 16 条消息）
  return cleaned.slice(-16)
}

const EXPLICIT_REWRITE_OR_CHAT_RE =
  /(改写|重写|缩短|精简|润色|怎么写|如何写|换一版|再给一版|再来一版|换个说法|换种说法|更接地气|接地气|口语化|改得更|改一下|帮我改|优化一下这句|优化这[句段条版])/i

function looksLikeFollowUp(message = '') {
  const m = String(message || '').trim()
  if (!m) return false
  return (
    EXPLICIT_REWRITE_OR_CHAT_RE.test(m) ||
    /(第\s*[1-5一二三四五]\s*[版条张个]|上一[条版张]|刚才|刚刚|再改|改得|换个风格|换个角度|再给|继续|扩展|详细说说|为什么这么|能帮我再)/i.test(m)
  )
}

export function inferActionFromMessage(message = '', hasHistory = false) {
  const m = String(message || '').trim()
  if (!m) return 'chat'

  // 1. 明确要求多平台改写与草稿分发（如“改写成 5 平台草稿文案”），优先走 prepare_draft
  if (/(一鱼多吃|5\s*平台|多平台|预填|推给插件|存草稿|草稿箱)/i.test(m)) {
    return 'prepare_draft'
  }

  // 2. 明确在改写/润色/追问（即便顺带提及“抖音”或“钩子”），始终走自由对话保留多轮上下文，避免强行重跑全套留存诊断
  if (EXPLICIT_REWRITE_OR_CHAT_RE.test(m)) {
    return 'chat'
  }
  if (hasHistory && looksLikeFollowUp(m)) {
    return 'chat'
  }

  if (/(网盘|云盘|夸克|百度|口令|大包|10\s*gb|拉新|挂链|搜盘|转存)/i.test(m)) {
    return 'pick_pan_guide'
  }
  if (/(3[:：]4|图文|试跑卡|卡片|封面|小红书图|出图)/i.test(m)) {
    return 'create_cards'
  }
  if (/(草稿|分发)/i.test(m)) {
    return 'prepare_draft'
  }
  if (/(复盘|诊断|留存|跳出|完播|流量池|前\s*3\s*秒|钩子|最近一条抖音|分析抖音)/i.test(m)) {
    return 'diagnose_latest'
  }
  return 'chat'
}

function extractTopicFromMessage(message = '', fallback = '') {
  const clean = String(message || '').trim()
  if (!clean) return fallback
  // 尝试抽取引号或「」内主题
  const quoted = clean.match(/[「《"“]([^」》"”]{3,36})[」》"”]/)
  if (quoted && quoted[1]) return quoted[1].trim()
  // 去掉常见指令前缀词
  const stripped = clean
    .replace(/^(请帮我|帮我|给我|我要|想做|生成|制作|写一套|写一篇|改写|准备|挑个|复盘|诊断)/, '')
    .replace(/(3[:：]4|爆款|试跑卡|图文卡片|图文|5平台|多平台|草稿文案|草稿|文案|一下|吧|呀|！|!|。)+$/g, '')
    .trim()
  if (stripped.length >= 4 && stripped.length <= 42) return stripped
  return fallback
}

function buildLocalChatAnswer({ message, overview, zhihuWindow, history = [] }) {
  const m = String(message || '').trim()
  const views = overview.kpis.douyin_total_views
  const videos = overview.kpis.douyin_videos_tracked
  const panOnline = overview.sentinels.pan_synergy.online
  const panCount = overview.sentinels.pan_synergy.packages_count

  if (history.length > 0 && looksLikeFollowUp(m)) {
    const lastAssistant = [...history].reverse().find((h) => h.role === 'assistant')
    const prevSnippet = lastAssistant ? lastAssistant.content.slice(0, 60).replace(/\s+/g, ' ') : ''
    return [
      `已记住你上一轮的上下文${prevSnippet ? `（围绕「${prevSnippet}…」）` : ''}。`,
      `当前主模型暂不可达，已由本地助手基于你的追问「${m}」给出精简优化建议：`,
      '1. 直接砍掉铺垫，把最直观的结果数字或反差画面提到第一句（控制在 15~22 字以内）；',
      '2. 换用口语短句和具体场景词，让观众 2 秒内对号入座；',
      '提示：前往左侧「算力」中心接入 DeepSeek / OpenAI / 通义千问或本机模型后，即可进行深度多轮改稿！',
    ].join('\n')
  }

  if (/(知乎|几点|维护|右豹|漏单)/i.test(m)) {
    return [
      `知乎每天 00:00~07:00 为官方维护与低曝光时段，现在是上海时间 ${zhihuWindow.shanghai_time}（${zhihuWindow.in_maintenance_window ? '正处于维护窗，建议先存草稿箱，早 7:05 后再发' : '目前可放心预检并存入草稿箱'}）。`,
      '另外发完知乎盐言/条漫推文后，务必在 2 小时内把作品链接回填到右豹，工作台会自动帮你倒计时提醒，防止爆文漏算佣金。',
    ].join('\n')
  }

  if (/(安全|封号|草稿|自动发|花钱|收费|付费)/i.test(m)) {
    return [
      '放心，这套工作台有两道硬护栏保护你：',
      '1. 全流程只帮你填进各平台草稿箱，绝不会替你偷点发布按钮，最后一步永远由你亲眼确认后再发，保护主号安全。',
      '2. 手动创作时随心调用你在「算力」中心亲选的任意强模型；后台无人值守批跑默认开启「仅用本地/免费模型」开关，绝不静默烧钱。',
    ].join('\n')
  }

  return [
    `你好！我是你的 AI 创作副驾。当前工作台已追踪 ${videos} 条抖音作品（累计播放 ${views.toLocaleString()}），本机云盘工坊${panOnline ? `已实时连入（${panCount} 个精选合集可用）` : '暂未启动（已备好离线演示大包）'}。`,
    '建议你今天按最省心的 3 步推进：',
    '1. 点下方「复盘最近一条抖音」，先揪出前 2 秒跳出或中段流失的卡点，直接拿到 3 版新开头；',
    '2. 点「生成 3:4 爆款试跑卡」，先看第 1 张效果满意再由 AI 批量定制整套，一键导出高清 PNG；',
    '3. 点「挑个 ≥10GB 网盘大包配口令」或「改写 5 平台草稿文案」，安全存进各平台草稿箱，一键多端变现！',
  ].join('\n')
}

export async function runCopilotChat(runtime, payload = {}) {
  const { db, config, vault, sseBus, registry, relayService, fetchFn, buildOverview } = runtime
  const runId = `cop_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
  const message = String(payload.message || '').trim()
  const history = normalizeChatHistory(payload.history)
  const rawAction = String(payload.action || '').trim().toLowerCase()
  const action = VALID_ACTIONS.has(rawAction)
    ? (rawAction === 'chat' && message ? inferActionFromMessage(message, history.length > 0) : rawAction)
    : inferActionFromMessage(message, history.length > 0)

  const platform = String(payload.platform || 'xiaohongshu').trim().toLowerCase()
  const context = payload.context && typeof payload.context === 'object' ? payload.context : {}
  const skipAi = Boolean(payload.skip_magpie || payload.skip_ai || context.skip_magpie || context.skip_ai)
  const overrideProviderId = String(payload.provider_id || context.provider_id || '').trim()
  const overrideModelId = String(payload.model_id || payload.model_override || context.model_id || '').trim()
  const activeAi = getActiveAiSummary(db, { config })
  const overrideProviderRow = overrideProviderId
    ? getActiveAiProviderRow(db, { config, providerId: overrideProviderId })
    : null
  const displayAiName = overrideProviderRow?.name || activeAi?.name || 'AI 主模型'
  const displayAiModel = overrideModelId || overrideProviderRow?.model_id || activeAi?.model_id || 'auto'
  const steps = []

  const emitPulse = (stage, label, progress, extra = {}) => {
    if (!sseBus) return
    sseBus.emit('stage_pulse', {
      run_id: runId,
      action,
      stage,
      label,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      platform: extra.platform || platform,
      intensity: extra.intensity ?? (stage === 'done' ? 0.9 : stage === 'idle' ? 0.2 : 0.78),
    })
  }

  const pushStep = (id, label, status, detail) => {
    const step = { id, label, status, detail }
    const existingIdx = steps.findIndex((s) => s.id === id)
    if (existingIdx >= 0) steps[existingIdx] = step
    else steps.push(step)
    if (sseBus) {
      sseBus.emit('copilot_step', {
        run_id: runId,
        action,
        step,
        total_steps: steps.length,
      })
    }
    return step
  }

  /* ================= 动作 1：复盘最近一条抖音 ================= */
  if (action === 'diagnose_latest') {
    emitPulse('diagnosing', '正在读取近期抖音留存曲线…', 20, { platform: 'douyin', intensity: 0.72 })
    pushStep('load_metrics', '读取近期抖音作品数据', 'running', '检查本地留存数据并准备样本')

    let overview = getDouyinOverview(db, { limit: 15 })
    let autoLoadedSample = false
    if (overview.total_videos === 0) {
      importDouyinPayload(db, { use_sample: true })
      overview = getDouyinOverview(db, { limit: 15 })
      autoLoadedSample = true
    }

    const targetMetricId = String(payload.metric_id || context.metric_id || '').trim()
    pushStep(
      'load_metrics',
      '读取近期抖音作品数据',
      'done',
      autoLoadedSample
        ? `本地暂无作品，已自动载入 ${overview.total_videos} 条高拟真体验数据`
        : `已读取 ${overview.total_videos} 条抖音作品，锁定最需优化作品`,
    )

    emitPulse('diagnosing', `${displayAiName} 正在诊断前 3 秒钩子与流量池卡点…`, 58, { platform: 'douyin', intensity: 0.92 })
    pushStep('run_ai_diag', '执行 AI 留存诊断', 'running', `模型：${displayAiName} (${displayAiModel}) · 分析 2s 跳出 / 5s 留存与 3 版新开头`)

    const diagnostic = await diagnoseDouyinRetention(
      db,
      {
        metric_id: targetMetricId || undefined,
        pick_mode: payload.pick_mode || 'latest',
        provider_id: overrideProviderId || undefined,
        model_id: overrideModelId || undefined,
        skip_magpie: skipAi,
        timeout_ms: Number(payload.timeout_ms || 26000),
      },
      { config, vault, fetchFn },
    )

    pushStep(
      'run_ai_diag',
      '执行 AI 留存诊断',
      'done',
      `健康分 ${diagnostic.health_score}/100 · ${diagnostic.provider_name || diagnostic.engine} (${diagnostic.model})`,
    )

    emitPulse('done', `复盘完成 · 健康分 ${diagnostic.health_score}/100`, 100, { platform: 'douyin', intensity: 0.96 })

    const topHook = diagnostic.hooks?.[0]?.opening_3s || ''
    const reply = [
      `已帮你复盘作品《${diagnostic.metric_title}》（当前位于 ${diagnostic.traffic_pool} 流量池，健康分 ${diagnostic.health_score}/100）：`,
      `• 核心问题与建议：${diagnostic.summary}`,
      topHook ? `• 推荐第 1 版前 3 秒新开头：「${topHook}」` : '',
      `• 已同时生成 3 版开场钩子、3 段节奏拆解与评论区安全引导话术，点击下方按钮可查看完整图表或直接改写成 3:4 爆款图文。`,
    ].filter(Boolean).join('\n')

    return {
      ok: true,
      run_id: runId,
      action,
      reply,
      engine: diagnostic.engine,
      provider_id: diagnostic.provider_id || '',
      provider_name: diagnostic.provider_name || '',
      model: diagnostic.model,
      history_turns_used: Math.floor(history.length / 2),
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      fallback_reason: diagnostic.fallback_reason || '',
      steps,
      data: {
        auto_loaded_sample: autoLoadedSample,
        diagnostic,
        douyin_summary: overview.summary,
      },
      quick_actions: [
        { label: '去复盘页看完整曲线', action: 'open_tab', tab: 'douyin' },
        { label: '把这个主题做成 3:4 爆款图文', action: 'create_cards', tab: 'create' },
        { label: '改写成 5 平台草稿文案', action: 'prepare_draft', tab: 'publish' },
      ],
    }
  }

  /* ================= 动作 2：生成 3:4 爆款试跑卡 ================= */
  if (action === 'create_cards') {
    const latestMetric = getDouyinOverview(db, { limit: 1 }).items?.[0]
    const defaultTopic = latestMetric?.title || '零成本提升短视频前 3 秒留存与高转存变现实战'
    const topic = String(payload.topic || '').trim() || extractTopicFromMessage(message, defaultTopic)
    const count = Math.max(1, Math.min(8, Number(payload.count || context.count || 4)))
    const targetPlatform = ['xiaohongshu', 'zhihu', 'douyin'].includes(platform) ? platform : 'xiaohongshu'

    emitPulse('creating', `正在创作「${topic.slice(0, 16)}」3:4 爆款试跑卡…`, 35, { platform: targetPlatform, intensity: 0.85 })
    pushStep('craft_pilot', '生成第 1 张 3:4 试跑预览卡', 'running', `主题：${topic}（计划整套 ${count} 张，先看第 1 张再决定批产）`)

    const renderMode = String(payload.render_mode || context.render_mode || 'template_card').trim().toLowerCase()
    const aspectRatio = String(payload.aspect_ratio || context.aspect_ratio || '3:4').trim()
    const imageStyle = String(payload.image_style || context.image_style || 'editorial_photo').trim()

    const batch = await generateAtelierBatch(
      db,
      {
        topic,
        count,
        platform_target: targetPlatform,
        render_mode: renderMode,
        aspect_ratio: aspectRatio,
        image_style: imageStyle,
        custom_image_prompt: payload.custom_image_prompt || context.custom_image_prompt || '',
        image_provider_id: payload.image_provider_id || context.image_provider_id || '',
        image_model_id: payload.image_model_id || context.image_model_id || '',
        skip_image: payload.skip_image !== undefined ? Boolean(payload.skip_image) : (renderMode === 'template_card'),
        provider_id: overrideProviderId || undefined,
        model_id: overrideModelId || undefined,
        skip_magpie: skipAi,
        timeout_ms: Number(payload.timeout_ms || 22000),
      },
      { sseBus, config, vault, fetchFn },
    )

    pushStep(
      'craft_pilot',
      '生成第 1 张 3:4 试跑预览卡',
      'done',
      `第 1/${batch.total_planned} 张已就绪（${batch.pilot_card.style_label} · ${batch.ai_generated ? `${batch.provider_name} (${batch.model})` : '精选排版模板'}）`,
    )

    emitPulse('done', `试跑卡已生成 · 等待确认后批产剩余 ${batch.remaining_count} 张`, 100, { platform: targetPlatform, intensity: 0.94 })

    const reply = [
      `已为你生成主题「${topic}」的第 1 张 ${aspectRatio} 试跑预览卡（版式：${batch.pilot_card.style_label}）：`,
      `• 封面主标题：${batch.pilot_card.title}`,
      `• 副标题：${batch.pilot_card.subtitle}`,
      batch.gate2_required
        ? `• 遵循“先看 1 张满意再批量出图”的原则，已暂停等待你预览确认；满意后去「制片」点一下「批准批量生成」，还可随时切换「AI 杂志大片 / 纯 AI 配图」体验真 AI 生图并一键导出高清 PNG！`
        : '• 单张卡片已全部生成完毕，可直接导出高清 PNG 或去「制片」页体验 AI 真生图大片！',
    ].join('\n')

    return {
      ok: true,
      run_id: runId,
      action,
      reply,
      engine: batch.ai_generated ? batch.engine : 'tool_exec',
      provider_id: batch.provider_id || '',
      provider_name: batch.provider_name || '',
      model: batch.model || 'local-card-templates-v2',
      history_turns_used: Math.floor(history.length / 2),
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      fallback_reason: batch.fallback_reason || '',
      steps,
      data: {
        batch,
        pilot_card: batch.pilot_card,
      },
      quick_actions: [
        { label: '去制片页预览并批准批产', action: 'open_tab', tab: 'create' },
        { label: '配一个 ≥10GB 网盘大包口令', action: 'pick_pan_guide', tab: 'create' },
        { label: '把这套文案送入草稿箱', action: 'prepare_draft', tab: 'publish' },
      ],
    }
  }

  /* ================= 动作 3：挑个 ≥10GB 网盘大包配口令 ================= */
  if (action === 'pick_pan_guide') {
    emitPulse('synergy', '正在连接本机《禾杨云盘工坊》挑选高转存大包…', 35, { platform: 'synergy', intensity: 0.82 })
    pushStep('fetch_pan', '读取本机云盘工坊精选大包', 'running', '自动过滤私密项，优先匹配 ≥10GB 高转存合集')

    const panStatus = await fetchPanPackages({ config, fetchFn, timeoutMs: 1800 })
    const largePacks = panStatus.packages.filter((p) => p.is_large_pack)
    const chosen = largePacks[0] || panStatus.packages[0]

    pushStep(
      'fetch_pan',
      '读取本机云盘工坊精选大包',
      'done',
      panStatus.online
        ? `实时连入本机云盘工坊，共 ${panStatus.packages.length} 个公开包（其中 ${largePacks.length} 个 ≥10GB 高转存大包）`
        : `云盘工坊未启动，已无缝启用高转存演示大包`,
    )

    emitPulse('synergy', `正在为「${(chosen?.title || '').slice(0, 14)}」生成防屏蔽引导口令…`, 75, { platform: 'synergy', intensity: 0.9 })
    pushStep('gen_guide', '生成防限流夸克/百度/落地页口令卡', 'running', '自动规避裸链与加微等限流词')

    const guide = generateSafeGuideCard(
      {
        package_id: chosen?.id || '',
        package_title: chosen?.title || payload.topic || '高转存创作者素材大合集',
        quark_keyword: payload.quark_keyword || '',
      },
      { config, db },
    )

    pushStep(
      'gen_guide',
      '生成防限流夸克/百度/落地页口令卡',
      'done',
      `夸克搜词「${guide.quark_keyword}」· 落地入口 ${guide.so_url}`,
    )

    emitPulse('done', `大包口令就绪 · 夸克搜「${guide.quark_keyword}」`, 100, { platform: 'synergy', intensity: 0.94 })

    const reply = [
      `已从${panStatus.online ? '本机《禾杨云盘工坊》实时库' : '离线演示合集'}中为你挑出最适合拉新转存的大包：`,
      `• 选中大包：${chosen?.title || guide.package_title}（体积：${chosen?.size_text || '高转存大包'}）`,
      `• 夸克防屏蔽搜词：「${guide.quark_keyword}」`,
      `• 评论区直接可复制话术：\n${guide.templates.comment_safe_reply}`,
      `已自动避开直链与违规引流词，适合直接贴在抖音、小红书或知乎置顶评论！`,
    ].join('\n')

    return {
      ok: true,
      run_id: runId,
      action,
      reply,
      engine: 'tool_exec',
      provider_id: '',
      provider_name: '网盘协同引擎',
      model: 'pan-synergy-engine-v1',
      history_turns_used: Math.floor(history.length / 2),
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      fallback_reason: '',
      steps,
      data: {
        pan_online: panStatus.online,
        pan_source: panStatus.source,
        large_pack_count: largePacks.length,
        selected_package: chosen || null,
        guide,
      },
      quick_actions: [
        { label: '去制片页查看全部大包', action: 'open_tab', tab: 'create' },
        { label: '把引导语融进 5 平台草稿', action: 'prepare_draft', tab: 'publish' },
        { label: '为这个大包做 3:4 推广图文', action: 'create_cards', tab: 'create' },
      ],
    }
  }

  /* ================= 动作 4：改写 5 平台草稿文案 & 预检 ================= */
  if (action === 'prepare_draft') {
    const latestMetric = getDouyinOverview(db, { limit: 1 }).items?.[0]
    const defaultTopic = latestMetric?.title || '零依赖社媒推流与网盘拉新实战'
    const topic = String(payload.topic || '').trim() || extractTopicFromMessage(message, defaultTopic)
    const baseBody = String(payload.body || context.body || '').trim() ||
      `围绕「${topic}」，先亮出真实成果对比与 3 步实操方法，再在评论区提供清晰关键词引导，全流程先存草稿箱人工把关后再发。`

    emitPulse('dispatching', '正在由当前主模型将内容一鱼多吃改写为 5 平台原生态语感…', 38, { platform, intensity: 0.85 })
    pushStep('reshape_5p', '一鱼多吃改写 5 大平台文案', 'running', '适配抖音 / 小红书 / 知乎 / B站 / X 语感与标签')

    const reshaped = await reshapeForPlatformsWithAi(runtime, {
      title: topic,
      body: baseBody,
      tags: Array.isArray(payload.tags) && payload.tags.length > 0 ? payload.tags : ['AI运营', '爆款复盘', '效率工具', '网盘合集'],
      pan_guide: String(payload.pan_guide || payload.panGuide || context.pan_guide || ''),
      provider_id: overrideProviderId || undefined,
      model_id: overrideModelId || undefined,
      use_ai: !skipAi,
      timeout_ms: Number(payload.timeout_ms || 24000),
    })
    const variants = reshaped.variants

    pushStep(
      'reshape_5p',
      '一鱼多吃改写 5 大平台文案',
      'done',
      reshaped.ai_generated
        ? `已由 ${reshaped.provider_name} (${reshaped.model}) 原创改写 5 套平台文案`
        : '已生成抖音、小红书、知乎、B站、X 共 5 套差异化模板文案',
    )

    const targetPlat = ['douyin', 'xiaohongshu', 'zhihu', 'bilibili', 'x'].includes(platform) ? platform : 'xiaohongshu'
    const chosenVariant = variants[targetPlat] || variants.xiaohongshu

    emitPulse('dispatching', `正在对「${PLATFORM_NAMES[targetPlat] || targetPlat}」草稿执行合规与维护窗预检…`, 76, { platform: targetPlat, intensity: 0.9 })
    pushStep('preflight_check', '合规敏感词与平台窗口预检', 'running', '检查引流风险词、知乎维护窗并锁死纯草稿箱安全态')

    const preflight = await preflightContent(
      registry,
      {
        platform: targetPlat,
        title: chosenVariant.title,
        body: chosenVariant.body,
        tags: chosenVariant.tags,
        include_variants: false,
      },
      { runtime },
    )
    preflight.platform_variants = variants
    preflight.ai_generated = reshaped.ai_generated
    preflight.variants_ai_generated = reshaped.ai_generated
    preflight.variants_engine = reshaped.engine
    preflight.variants_provider_id = reshaped.provider_id || ''
    preflight.variants_provider_name = reshaped.provider_name
    preflight.variants_model = reshaped.model
    preflight.provider_id = reshaped.provider_id || ''
    preflight.provider_name = reshaped.provider_name
    preflight.model = reshaped.model

    const relay = relayService.listClients()

    pushStep(
      'preflight_check',
      '合规敏感词与平台窗口预检',
      'done',
      `${preflight.passed ? '预检通过' : '发现阻断项'}（${preflight.warnings.length} 条温馨提示 · 仅存草稿箱保护账号 · 在线插件窗口 ${relay.online_count}）`,
    )

    emitPulse('done', '5 平台草稿文案已备好 · 可一键存入草稿箱', 100, { platform: targetPlat, intensity: 0.95 })

    const reply = [
      `已为你把「${topic}」改写成抖音、小红书、知乎、B站、X 共 5 套原生态文案，并完成了「${PLATFORM_NAMES[targetPlat] || targetPlat}」草稿预检：`,
      `• 预检结论：${preflight.passed ? '安全通过' : '需先修正阻断项'}（温馨提示 ${preflight.warnings.length} 条，全程仅存草稿箱，绝不自动硬发）`,
      `• 推荐优先发往 ${PLATFORM_NAMES[targetPlat] || targetPlat} 的标题：「${chosenVariant.title}」`,
      relay.online_count > 0
        ? `• 检测到 ${relay.online_count} 个已连接的浏览器插件窗口，可前往「草稿」页一键推送预填草稿箱。`
        : '• 可直接前往「草稿」页逐平台微调复制，或打开《禾杨星桥》浏览器插件一键自动填进草稿箱。',
    ].join('\n')

    return {
      ok: true,
      run_id: runId,
      action,
      reply,
      engine: reshaped.ai_generated ? reshaped.engine : 'tool_exec',
      provider_id: reshaped.provider_id || '',
      provider_name: reshaped.provider_name || '',
      model: reshaped.model || 'multi-platform-reshaper-v1',
      history_turns_used: Math.floor(history.length / 2),
      allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
      fallback_reason: reshaped.fallback_reason || '',
      steps,
      data: {
        topic,
        target_platform: targetPlat,
        ai_generated: reshaped.ai_generated,
        variants,
        preflight,
        relay_online_windows: relay.online_count,
      },
      quick_actions: [
        { label: '去草稿页推送草稿箱', action: 'open_tab', tab: 'publish' },
        { label: '同步配一个网盘高转存大包', action: 'pick_pan_guide', tab: 'create' },
        { label: '复盘最近一条抖音数据', action: 'diagnose_latest', tab: 'douyin' },
      ],
    }
  }

  /* ================= 动作 5：自然中文多轮自由对话（带 history[] 上下文） ================= */
  emitPulse('diagnosing', 'AI 创作副驾正在结合上下文思考你的问题…', 35, { platform: 'copilot', intensity: 0.75 })
  pushStep(
    'gather_context',
    '读取工作台实时快照与对话记忆',
    'running',
    history.length > 0 ? `已携带最近 ${history.length} 条历史对话上下文` : '汇总作品数据、网盘大包、草稿状态与知乎维护窗',
  )

  const overview = await buildOverview()
  const zhihuWindow = checkZhihuMaintenanceWindow()

  pushStep(
    'gather_context',
    '读取工作台实时快照与对话记忆',
    'done',
    `抖音作品 ${overview.kpis.douyin_videos_tracked} 条 · 图文卡 ${overview.kpis.atelier_cards_count} 张 · 对话记忆 ${history.length} 条`,
  )

  let reply = ''
  let engine = 'local_rule_engine'
  let providerId = ''
  let providerName = '本地领航知识库'
  let model = 'local-copilot-rules-v1'
  let fallbackReason = ''

  if (!skipAi && message && typeof fetchFn === 'function') {
    emitPulse('diagnosing', `正在用 ${displayAiName} 生成回复…`, 68, { platform: 'copilot', intensity: 0.88 })
    pushStep('ai_chat_reply', '调用当前主模型生成回复', 'running', `模型：${displayAiName} (${displayAiModel})`)

    const systemPrompt = [
      '你是《禾杨推流工坊》的贴身 AI 创作副驾，专帮自媒体创作者做抖音留存复盘、爆款图文改稿、网盘拉新与安全存草稿。',
      '当前工作台实时数据：',
      `- 已导入抖音作品数：${overview.kpis.douyin_videos_tracked}，累计播放：${overview.kpis.douyin_total_views}，平均2秒跳出率：${overview.kpis.avg_drop_2s_rate}%，平均5秒留存率：${overview.kpis.avg_stay_5s_rate}%`,
      `- 已制作 3:4 图文卡片：${overview.kpis.atelier_cards_count} 张（待确认批产：${overview.kpis.pending_gate2_count} 批）`,
      `- 云盘工坊：${overview.sentinels.pan_synergy.online ? '实时在线' : '离线演示模式'}，可用大包 ${overview.sentinels.pan_synergy.packages_count} 个`,
      `- 知乎时段：上海时间 ${zhihuWindow.shanghai_time}（${zhihuWindow.in_maintenance_window ? '维护窗内建议先存草稿' : '正常发稿时段'}）`,
      '请结合用户的多轮对话上下文，用亲切、直接、小白秒懂的简体中文作答（120~280字），如果用户要求修改前面提到的第几版或某句话，请直接给出改好的成品文案！禁止出现代码、API路径或英文变量名。',
    ].join('\n')

    const conversationMessages = [...history, { role: 'user', content: message }]

    const aiRes = await callAiText({
      db,
      config,
      vault,
      fetchFn,
      providerId: overrideProviderId,
      modelId: overrideModelId,
      executionContext: 'interactive',
      systemPrompt,
      messages: conversationMessages,
      temperature: 0.55,
      maxTokens: 700,
      timeoutMs: Number(payload.timeout_ms || 24000),
    })

    if (aiRes.ok && aiRes.text) {
      reply = aiRes.text
      engine = aiRes.engine
      providerId = aiRes.provider_id || ''
      providerName = aiRes.provider_name || aiRes.engine
      model = aiRes.model
      pushStep('ai_chat_reply', '调用当前主模型生成回复', 'done', `已由 ${providerName} (${aiRes.model}) 生成回复`)
    } else {
      providerId = aiRes.provider_id || ''
      fallbackReason = aiRes.reason || '当前 AI 模型暂不可用，已切至本地领航策略'
      reply = buildLocalChatAnswer({ message, overview, zhihuWindow, history })
      pushStep('ai_chat_reply', '调用当前主模型生成回复', 'done', '已优雅降级至本地领航知识库')
    }
  } else {
    reply = buildLocalChatAnswer({ message, overview, zhihuWindow, history })
    fallbackReason = skipAi ? '请求指定本地快速模式' : ''
    pushStep('ai_chat_reply', '生成本地领航建议', 'done', '已基于当前实时数据给出下一步操作指引')
  }

  emitPulse('done', 'AI 创作建议已就绪', 100, { platform: 'copilot', intensity: 0.85 })

  return {
    ok: true,
    run_id: runId,
    action: 'chat',
    reply,
    engine,
    provider_id: providerId,
    provider_name: providerName,
    model,
    history_turns_used: Math.floor(history.length / 2),
    allow_paid_fallback: SECURITY_INVARIANTS.ALLOW_PAID_FALLBACK,
    fallback_reason: fallbackReason,
    steps,
    data: {
      snapshot: {
        douyin_videos_tracked: overview.kpis.douyin_videos_tracked,
        douyin_total_views: overview.kpis.douyin_total_views,
        atelier_cards_count: overview.kpis.atelier_cards_count,
        pan_online: overview.sentinels.pan_synergy.online,
        pan_packages_count: overview.sentinels.pan_synergy.packages_count,
        zhihu_in_maintenance: zhihuWindow.in_maintenance_window,
      },
      active_ai: activeAi,
    },
    quick_actions: [
      { label: '复盘最近一条抖音', action: 'diagnose_latest', tab: 'douyin' },
      { label: '生成 3:4 爆款试跑卡', action: 'create_cards', tab: 'create' },
      { label: '挑个 ≥10GB 网盘大包配口令', action: 'pick_pan_guide', tab: 'create' },
      { label: '改写 5 平台草稿文案', action: 'prepare_draft', tab: 'publish' },
    ],
  }
}
