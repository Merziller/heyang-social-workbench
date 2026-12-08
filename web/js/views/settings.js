/**
 * 页 5 · 设置（V5.0 正式正名 · 4 段清晰紧凑，全 4 段 1440×900 锁定 scrollHeight <= 920px）
 * 顶部 4 段子导航：
 *   1. AI 模型 (`ai`)：对话文本模型 | AI 生图模型 + 10/7 套一键预设 + 实测连通/出图 + 后台省钱护栏
 *   2. 账号与站点 (`site`)：引导落地页与品牌署名 + 真实社媒账号主页解析与星桥窗口绑定（+ 绑定真实账号 Modal）
 *   3. 插件与工具 (`tools`)：《禾杨星桥》在线窗口列表与安装指引 + 7 平台官方工具检测 + 桌面 AI 助手接入
 *   4. 画面与安全 (`appearance`)：动效三档 + 底图轮播 + 演示数据清理 + AES-256-GCM 本地加密保险箱
 */

import { api } from '../api.js'
import { backdropCarousel } from '../backdrop-carousel.js'
import { iconSvg } from '../icons.js'
import { applyMotionLevel } from '../motion-fx.js'
import { store, syncUrlState } from '../store.js'
import { copyText, esc, fmtTime, openImageLightbox, platformLabel, showToast } from '../ui.js'

const ACCOUNT_PLATFORMS = Object.freeze([
  { id: 'douyin', label: '抖音' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'bilibili', label: 'B站' },
  { id: 'zhihu', label: '知乎' },
  { id: 'wechat_mp', label: '公众号' },
  { id: 'x', label: 'X' },
  { id: 'kuaishou', label: '快手' },
  { id: 'github', label: 'GitHub' },
])

const FALLBACK_TEXT_PRESETS = [
  { id: 'deepseek', name: 'DeepSeek 官方', base_url: 'https://api.deepseek.com/v1', model_id: 'deepseek-chat', is_free_or_local: false, protocol: 'openai_compat' },
  { id: 'openai', name: 'OpenAI 官方', base_url: 'https://api.openai.com/v1', model_id: 'gpt-4o-mini', is_free_or_local: false, protocol: 'openai_compat' },
  { id: 'qwen', name: '通义千问', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model_id: 'qwen-plus', is_free_or_local: false, protocol: 'openai_compat' },
  { id: 'zhipu', name: '智谱 GLM', base_url: 'https://open.bigmodel.cn/api/paas/v4', model_id: 'glm-4-flash', is_free_or_local: false, protocol: 'openai_compat' },
  { id: 'siliconflow', name: '硅基流动', base_url: 'https://api.siliconflow.cn/v1', model_id: 'deepseek-ai/DeepSeek-V3', is_free_or_local: false, protocol: 'openai_compat' },
  { id: 'openrouter', name: 'OpenRouter', base_url: 'https://openrouter.ai/api/v1', model_id: 'google/gemini-2.5-flash', is_free_or_local: false, protocol: 'openai_compat' },
  { id: 'newapi', name: 'New API 中转站', base_url: 'https://api.heyangai.com/v1', model_id: 'gpt-4o-mini', is_free_or_local: false, protocol: 'openai_compat' },
  { id: 'ollama', name: 'Ollama 本地', base_url: 'http://127.0.0.1:11434/v1', model_id: 'qwen2.5:7b', is_free_or_local: true, protocol: 'openai_compat' },
  { id: 'magpie', name: '本机 Magpie', base_url: 'http://127.0.0.1:3425/v1', model_id: 'auto', is_free_or_local: true, protocol: 'openai_compat' },
  { id: 'custom', name: '自定义接口', base_url: '', model_id: '', is_free_or_local: false, protocol: 'openai_compat' },
]

const FALLBACK_IMAGE_PRESETS = [
  { id: 'magpie_image', name: '本机 Magpie 生图池', base_url: 'http://127.0.0.1:3425/v1', model_id: 'gptfree-pool/gpt-image-2', is_free_or_local: true, protocol: 'openai_images' },
  { id: 'openai_image', name: 'OpenAI 官方生图', base_url: 'https://api.openai.com/v1', model_id: 'gpt-image-1', is_free_or_local: false, protocol: 'openai_images' },
  { id: 'siliconflow_image', name: '硅基流动 Flux', base_url: 'https://api.siliconflow.cn/v1', model_id: 'black-forest-labs/FLUX.1-schnell', is_free_or_local: false, protocol: 'openai_images' },
  { id: 'zhipu_image', name: '智谱 CogView', base_url: 'https://open.bigmodel.cn/api/paas/v4', model_id: 'cogview-3-flash', is_free_or_local: false, protocol: 'openai_images' },
  { id: 'newapi_image', name: 'New API 生图', base_url: 'https://api.heyangai.com/v1', model_id: 'gpt-image-1', is_free_or_local: false, protocol: 'openai_images' },
  { id: 'gemini_image', name: 'Gemini 多模态生图', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model_id: 'gemini-2.5-flash-image-preview', is_free_or_local: false, protocol: 'openai_chat_image' },
  { id: 'custom_image', name: '自定义生图接口', base_url: '', model_id: '', is_free_or_local: false, protocol: 'openai_images' },
]

function getTextPresets() {
  const fromApi = store.aiProviders?.presets
  if (Array.isArray(fromApi) && fromApi.length >= 6) {
    return fromApi.map((p) => ({
      id: p.id || p.preset,
      name: p.label || p.name || p.id,
      base_url: p.base_url || '',
      model_id: p.default_model || p.model_id || '',
      is_free_or_local: Boolean(p.is_free_or_local),
      protocol: p.protocol || 'openai_compat',
    }))
  }
  return FALLBACK_TEXT_PRESETS
}

function getImagePresets() {
  const fromApi = store.aiProviders?.image_presets || store.aiModelsCatalog?.image_presets
  if (Array.isArray(fromApi) && fromApi.length >= 4) {
    return fromApi.map((p) => ({
      id: p.id || p.preset,
      name: p.label || p.name || p.id,
      base_url: p.base_url || '',
      model_id: p.default_model || p.model_id || '',
      is_free_or_local: Boolean(p.is_free_or_local),
      protocol: p.protocol || 'openai_images',
    }))
  }
  return FALLBACK_IMAGE_PRESETS
}

function resolveImageProtocolValues(imagePresets) {
  let standardVal = 'openai_images'
  let chatVal = 'openai_chat_image'
  for (const p of imagePresets || []) {
    const proto = String(p.protocol || '').trim()
    if (!proto) continue
    if (proto.includes('chat')) chatVal = proto
    else if (proto.includes('image')) standardVal = proto
  }
  return { standardVal, chatVal }
}

function formatImageProtocolLabel(protocol) {
  const p = String(protocol || '').toLowerCase()
  if (p.includes('chat')) return '对话返图协议'
  return '标准生图协议'
}

function formatVerifyBadge(status) {
  const s = String(status || '').toLowerCase()
  if (s === 'verified_public' || s === 'verified' || s === 'synced') {
    return { cls: 'badge-ok', text: '主页已核验' }
  }
  if (s === 'parsed_only' || s === 'parsed' || s === 'url_parsed' || s === 'resolved') {
    return { cls: 'badge-accent', text: '已识别唯一 ID' }
  }
  if (s === 'unreachable' || s === 'failed') {
    return { cls: 'badge-warn', text: '主页暂不可直连' }
  }
  return { cls: '', text: '待同步核验' }
}

function safeExternalUrl(url) {
  const raw = String(url || '').trim()
  if (/^https?:\/\//i.test(raw)) return raw
  return ''
}

export function renderSettingsView(host, ctx) {
  const aiData = store.aiProviders || { providers: [], image_providers: [], auto_batch_free_only: true }
  const textProviders = aiData.providers || []
  const imageProviders = aiData.image_providers || []
  const aiTab = store.settingsAiTab === 'image' ? 'image' : 'text'

  const textPresets = getTextPresets()
  const imagePresets = getImagePresets()
  const form = store.providerForm
  const isImageModal = form.capability === 'image'
  const modalPresets = isImageModal ? imagePresets : textPresets
  const protoValues = resolveImageProtocolValues(imagePresets)

  const settings = store.settings || {
    auto_batch_free_only: aiData.auto_batch_free_only ?? true,
    so_guide_url: 'https://so.heyangai.com',
    community_contact: 'QQ群 1126222569',
    brand_signature: '禾杨推流工坊',
  }
  const autoBatchFreeOnly = Boolean(settings.auto_batch_free_only ?? aiData.auto_batch_free_only ?? true)
  const sub = ['ai', 'site', 'tools', 'appearance'].includes(store.settingsSub) ? store.settingsSub : 'ai'

  const accounts = store.accounts || []
  const adapters = store.adapters?.adapters || []
  const relay = store.relayClients || { online_count: 0, clients: [] }
  const vaultItems = store.vaultItems || []
  const accForm = store.accountForm

  const desktopBridgeSnippet = JSON.stringify(
    {
      mcpServers: {
        'heyang-social-workbench': {
          url: 'http://127.0.0.1:43131/mcp',
        },
      },
    },
    null,
    2,
  )

  host.innerHTML = `
    <div class="section-stack view-fade" style="gap:11px;">
      <!-- 顶部 4 段子导航切换 -->
      <div class="subnav-bar">
        <div class="seg-control" role="tablist" aria-label="设置分区">
          <button type="button" class="seg-btn ${sub === 'ai' ? 'is-active' : ''}" data-set-sub="ai">AI 模型 (${textProviders.length + imageProviders.length})</button>
          <button type="button" class="seg-btn ${sub === 'site' ? 'is-active' : ''}" data-set-sub="site">账号与站点 (${accounts.length})</button>
          <button type="button" class="seg-btn ${sub === 'tools' ? 'is-active' : ''}" data-set-sub="tools">插件与工具</button>
          <button type="button" class="seg-btn ${sub === 'appearance' ? 'is-active' : ''}" data-set-sub="appearance">画面与安全</button>
        </div>

        ${sub === 'ai'
          ? `<button type="button" class="btn btn-primary btn-sm" id="prov-open-add-btn">
              <span class="btn-icon">${iconSvg('plus', 14)}</span>
              <span>${aiTab === 'image' ? '新增生图模型' : '新增文本模型'}</span>
            </button>`
          : sub === 'site'
            ? `<button type="button" class="btn btn-primary btn-sm" id="acc-open-add-btn">
                <span class="btn-icon">${iconSvg('plus', 14)}</span>
                <span>绑定真实账号</span>
              </button>`
            : `<span class="muted-text" style="font-size:12px;">
                ${sub === 'tools' ? '星桥浏览器扩展窗口、7 平台官方工具检测与桌面 AI 助手接入' : '动效强度、艺术底图轮播、演示数据管理与本地加密保险箱'}
              </span>`}
      </div>

      ${sub === 'ai'
        ? renderAiSubView(textProviders, imageProviders, aiTab, aiData.active_image_provider_id, autoBatchFreeOnly)
        : sub === 'site'
          ? renderSiteSubView(settings, accounts, relay)
          : sub === 'tools'
            ? renderToolsSubView(relay, adapters, desktopBridgeSnippet)
            : renderAppearanceSubView(vaultItems)}
    </div>

    <!-- 高定磨砂 Modal 1：新增 / 编辑文本或 AI 生图模型 -->
    <div class="press-modal-overlay ${store.providerModalOpen ? 'is-open' : ''}" id="prov-modal-overlay" aria-hidden="${store.providerModalOpen ? 'false' : 'true'}">
      <div class="press-modal" role="dialog" aria-modal="true" aria-labelledby="prov-modal-title">
        <header class="press-modal-head">
          <div>
            <h3 class="card-title" id="prov-modal-title">
              ${form.editingId
                ? (isImageModal ? '编辑 AI 生图模型' : '编辑对话文本模型')
                : (isImageModal ? '新增 AI 生图模型' : '新增对话文本模型')}
            </h3>
            <p class="card-desc">点下方一键预设快速填表，密钥经本地高强度加密落盘，列表与日志永不回显明文</p>
          </div>
          <button type="button" class="ghost-icon-btn" id="prov-modal-close-btn" aria-label="关闭弹窗">${iconSvg('close', 14)}</button>
        </header>

        <div class="press-modal-body">
          <div class="field" style="margin-bottom:12px;">
            <span class="field-label">${modalPresets.length} 套常用${isImageModal ? '生图' : ''}预设快填</span>
            <div class="preset-chips" id="prov-preset-chips">
              ${modalPresets
                .map(
                  (pr) => `
                  <button type="button" class="preset-chip ${form.preset === pr.id ? 'is-active' : ''}" data-preset-id="${esc(pr.id)}">
                    ${esc(pr.name)}
                  </button>`,
                )
                .join('')}
            </div>
          </div>

          <form id="provider-form" class="section-stack" style="gap:10px;">
            <div class="grid-2" style="gap:10px;">
              <div class="field">
                <label class="field-label" for="prov-name">显示名称</label>
                <input id="prov-name" class="input" value="${esc(form.name)}" placeholder="${isImageModal ? '例如：本机 Magpie 生图池 / 硅基 Flux' : '例如：DeepSeek 写作主力 / 公司中转站'}" />
              </div>
              <div class="field">
                <label class="field-label" for="prov-url">接口地址（通用兼容格式）</label>
                <input id="prov-url" class="input" value="${esc(form.base_url)}" placeholder="${isImageModal ? 'http://127.0.0.1:3425/v1' : 'https://api.deepseek.com/v1'}" />
              </div>
            </div>

            <div class="grid-2" style="gap:10px;">
              <div class="field">
                <label class="field-label" for="prov-key">
                  <span>接口密钥</span>
                  <span class="field-hint">${form.editingId ? '留空保持原加密密钥' : '本地服务可留空'}</span>
                </label>
                <input id="prov-key" type="password" class="input" value="${esc(form.api_key)}" placeholder="sk-..." autocomplete="new-password" />
              </div>
              <div class="field">
                <label class="field-label" for="prov-model">
                  <span>${isImageModal ? '生图模型名称' : '模型名称'}</span>
                  <button type="button" class="btn btn-soft btn-xs" id="prov-probe-btn" style="height:22px;">${isImageModal ? '一键拉取生图模型' : '一键拉取模型'}</button>
                </label>
                <input id="prov-model" class="input" value="${esc(form.model_id)}" placeholder="${isImageModal ? 'gptfree-pool/gpt-image-2 / gpt-image-1 / FLUX.1' : 'deepseek-chat / gpt-4o-mini / auto'}" />
              </div>
            </div>

            ${isImageModal
              ? `<div class="field">
                  <label class="field-label" for="prov-protocol">
                    <span>生图调用协议</span>
                    <span class="field-hint">大多数生图引擎选标准生图协议，Gemini 多模态选对话返图协议</span>
                  </label>
                  <select id="prov-protocol" class="select">
                    <option value="${esc(protoValues.standardVal)}" ${!String(form.protocol || '').includes('chat') ? 'selected' : ''}>标准生图协议（/images/generations）</option>
                    <option value="${esc(protoValues.chatVal)}" ${String(form.protocol || '').includes('chat') ? 'selected' : ''}>对话返图协议（/chat/completions）</option>
                  </select>
                </div>`
              : ''}

            ${form.probedModels.length > 0
              ? `<div class="field">
                  <span class="field-label">已拉取到 ${form.probedModels.length} 个可用${isImageModal ? '生图' : ''}模型（点击即填入）</span>
                  <div class="probed-models-list">
                    ${form.probedModels
                      .slice(0, 60)
                      .map((m) => {
                        const mid = typeof m === 'string' ? m : m.id
                        const isFreeGuess = typeof m === 'object' ? Boolean(m.is_free_guess ?? m.free) : false
                        return `
                          <button type="button" class="model-pick-chip" data-pick-model="${esc(mid)}">
                            <span>${esc(mid)}</span>
                            ${isFreeGuess ? '<span class="badge badge-ok" style="height:17px;font-size:10px;padding:0 5px;">免费</span>' : ''}
                          </button>`
                      })
                      .join('')}
                  </div>
                </div>`
              : ''}

            <label class="check-line">
              <input type="checkbox" id="prov-free-chk" ${form.is_free_or_local ? 'checked' : ''} />
              <span>标记为本地或免费模型（允许参与后台无人值守批跑）</span>
            </label>

            <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:6px;border-top:1px solid var(--border);">
              <button type="button" class="btn btn-ghost btn-sm" id="prov-modal-cancel-btn">取消</button>
              <button type="button" class="btn btn-secondary btn-sm" id="prov-save-only-btn">仅保存配置</button>
              <button type="submit" class="btn btn-primary btn-sm" id="prov-save-activate-btn">
                ${isImageModal ? '保存并设为当前主生图' : '保存并设为当前主模型'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>

    <!-- 高定磨砂 Modal 2：绑定 / 编辑真实社媒账号（主页链接智能识别 + 星桥浏览器窗口绑定） -->
    ${renderAccountBindModal(accForm, relay)}
  `

  bindSettingsEvents(host, ctx, textPresets, imagePresets, desktopBridgeSnippet)
}

function renderAccountBindModal(accForm, relay) {
  const clients = Array.isArray(relay?.clients) ? relay.clients : []
  const onlineWinIds = Array.from(
    new Set(clients.map((c) => String(c.window_id || c.client_id || '').trim()).filter(Boolean)),
  )
  const curWin = String(accForm.relay_window_id || '').trim()
  const hasCurInOnline = curWin && onlineWinIds.includes(curWin)

  return `
    <div class="press-modal-overlay ${store.accountModalOpen ? 'is-open' : ''}" id="acc-modal-overlay" aria-hidden="${store.accountModalOpen ? 'false' : 'true'}">
      <div class="press-modal" role="dialog" aria-modal="true" aria-labelledby="acc-modal-title" style="width:min(580px, 100%);">
        <header class="press-modal-head">
          <div>
            <h3 class="card-title" id="acc-modal-title">${accForm.editingId ? '编辑真实账号与窗口绑定' : '绑定真实社媒账号'}</h3>
            <p class="card-desc">直接粘贴主页链接即可智能识别唯一账号 ID，不索要账号密码，支持绑定专属星桥窗口防串号</p>
          </div>
          <button type="button" class="ghost-icon-btn" id="acc-modal-close-btn" aria-label="关闭弹窗">${iconSvg('close', 14)}</button>
        </header>

        <div class="press-modal-body">
          <div class="section-stack" style="gap:12px;">
            <!-- 第 1 步：粘贴主页链接 / 唯一 ID 智能识别 -->
            <div class="account-step-box">
              <div class="field-label" style="margin-bottom:6px;">
                <span>第 1 步 · 粘贴账号主页链接或平台唯一 ID</span>
                <span class="badge badge-accent" style="height:19px;font-size:10px;">推荐 · 最省心</span>
              </div>
              <div class="resolve-input-row">
                <select id="acc-resolve-plat" class="select select-compact" style="width:106px;flex-shrink:0;" aria-label="可选提示平台">
                  <option value="" ${!accForm.resolvePlatformHint ? 'selected' : ''}>自动识别</option>
                  ${ACCOUNT_PLATFORMS.map(
                    (p) => `<option value="${p.id}" ${accForm.resolvePlatformHint === p.id ? 'selected' : ''}>${p.label}</option>`,
                  ).join('')}
                </select>
                <input
                  id="acc-resolve-input"
                  class="input input-compact"
                  value="${esc(accForm.resolveInput)}"
                  placeholder="如 https://www.douyin.com/user/MS4w... 或小红书/B站/知乎主页链接"
                />
                <button type="button" class="btn btn-primary btn-sm" id="acc-resolve-btn" ${accForm.resolving ? 'disabled' : ''}>
                  <span class="btn-icon">${iconSvg('spark', 13)}</span>
                  <span>${accForm.resolving ? '解析中…' : '智能识别解析'}</span>
                </button>
              </div>
              ${accForm.resolveNote
                ? `<div class="callout-banner is-ok" style="margin-top:8px;padding:7px 10px;font-size:11.5px;">${esc(accForm.resolveNote)}</div>`
                : `<div class="subtle-text" style="font-size:11px;margin-top:5px;">支持抖音、小红书、B站（space.bilibili.com）、知乎（zhihu.com/people/...）、X、快手、GitHub 主页链接或唯一 UID。</div>`}
            </div>

            <!-- 第 2 步：核对身份与绑定星桥浏览器窗口 -->
            <form id="acc-modal-form" class="section-stack" style="gap:10px;">
              <div class="field-label">
                <span>第 2 步 · 确认真实身份与专属星桥窗口</span>
              </div>

              <div class="grid-2" style="gap:10px;">
                <div class="field">
                  <label class="field-label" for="acc-m-platform">所属平台</label>
                  <select id="acc-m-platform" class="select select-compact">
                    ${ACCOUNT_PLATFORMS.map(
                      (p) => `<option value="${p.id}" ${accForm.platform === p.id ? 'selected' : ''}>${p.label}</option>`,
                    ).join('')}
                  </select>
                </div>
                <div class="field">
                  <label class="field-label" for="acc-m-uid">
                    <span>唯一平台 ID</span>
                    <span class="field-hint">防冲突唯一键</span>
                  </label>
                  <input id="acc-m-uid" class="input input-compact" value="${esc(accForm.platform_uid)}" placeholder="如 MS4w... / 5a9c... / 349312345" />
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="acc-m-display">
                  <span>展示昵称（可自由修改）</span>
                  <span class="field-hint">昵称允许重复，系统按平台 + 唯一 ID 精准识别防冲突</span>
                </label>
                <input id="acc-m-display" class="input input-compact" value="${esc(accForm.display_name)}" placeholder="例如：小墨实战主号 / 轻纺城面料日记" />
              </div>

              <div class="field">
                <label class="field-label" for="acc-m-url">规范主页链接（选填，识别后自动填好）</label>
                <input id="acc-m-url" class="input input-compact" value="${esc(accForm.profile_url)}" placeholder="https://..." />
              </div>

              <div class="field">
                <label class="field-label" for="acc-m-win-sel">
                  <span>关联《禾杨星桥》在线浏览器窗口</span>
                  <span class="field-hint">当前在线 ${onlineWinIds.length} 窗 · 分发时精准投递防串号</span>
                </label>
                <div style="display:flex;gap:7px;">
                  <select id="acc-m-win-sel" class="select select-compact" style="flex:1;">
                    <option value="">不限窗口（分发时自动路由）</option>
                    ${onlineWinIds
                      .map(
                        (wid) =>
                          `<option value="${esc(wid)}" ${curWin === wid ? 'selected' : ''}>在线窗口 · ${esc(wid)}</option>`,
                      )
                      .join('')}
                    ${curWin && !hasCurInOnline
                      ? `<option value="${esc(curWin)}" selected>已绑窗口（当前离线）· ${esc(curWin)}</option>`
                      : ''}
                  </select>
                  <input
                    id="acc-m-win-custom"
                    class="input input-compact"
                    style="width:160px;"
                    value="${esc(curWin)}"
                    placeholder="或手填窗口标识"
                    title="如使用多浏览器配置，可直接输入窗口 ID"
                  />
                </div>
              </div>

              <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:6px;border-top:1px solid var(--border);">
                <button type="button" class="btn btn-ghost btn-sm" id="acc-modal-cancel-btn">取消</button>
                <button type="submit" class="btn btn-primary btn-sm" id="acc-modal-save-btn">
                  ${accForm.editingId ? '保存账号绑定修改' : '确认绑定此真实账号'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  `
}

function renderProviderTestResult(p, testRes, isImageTab) {
  if (!testRes) return ''
  if (!testRes.ok) {
    return `
      <div class="callout-banner is-warn" style="padding:7px 9px;font-size:11.5px;">
        测试未通过：${esc(testRes.error || '请检查地址、密钥或模型名')}
      </div>
    `
  }

  if (isImageTab || testRes.capability === 'image' || testRes.preview_url) {
    const dimText = testRes.width && testRes.height ? `${testRes.width}×${testRes.height}` : '高清成图'
    const kbText = testRes.bytes ? `${Math.max(1, Math.round(Number(testRes.bytes) / 1024))} KB` : ''
    return `
      <div class="img-test-result-bar">
        ${testRes.preview_url
          ? `<button type="button" class="img-test-thumb-btn" data-zoom-test-img="${esc(p.id)}" title="点击放大查看实测出图">
              <img src="${esc(testRes.preview_url)}" alt="实测生图预览" />
            </button>`
          : ''}
        <div class="img-test-meta">
          <div class="img-test-ok-line">
            <span class="badge badge-ok" style="height:18px;font-size:10px;">出图成功</span>
            <strong class="tabular-nums">${testRes.latency_ms ?? '--'}ms</strong>
          </div>
          <div class="subtle-text tabular-nums" style="font-size:11px;margin-top:2px;">
            ${esc(dimText)}${kbText ? ` · ${esc(kbText)}` : ''}${testRes.preview_url ? ' · 点左图放大' : ''}
          </div>
        </div>
      </div>
    `
  }

  return `
    <div class="callout-banner is-ok" style="padding:7px 9px;font-size:11.5px;">
      连通正常 · <strong>${testRes.latency_ms}ms</strong> · ${esc(testRes.reply_preview || '响应正常')}
    </div>
  `
}

/* ==================== 段 1：AI 模型 ==================== */
function renderAiSubView(textProviders, imageProviders, aiTab, activeImageProviderId, autoBatchFreeOnly) {
  const isImageTab = aiTab === 'image'
  const list = isImageTab ? imageProviders : textProviders

  return `
    <div class="section-stack" style="gap:12px;">
      <section class="card">
        <div class="card-head" style="align-items:center;">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <div class="seg-control seg-control-sm" role="tablist" aria-label="模型能力分区">
              <button type="button" class="seg-btn ${!isImageTab ? 'is-active' : ''}" data-ai-tab="text">对话文本模型 (${textProviders.length})</button>
              <button type="button" class="seg-btn ${isImageTab ? 'is-active' : ''}" data-ai-tab="image">AI 生图模型 (${imageProviders.length})</button>
            </div>
            <span class="card-desc" style="margin-top:0;">
              ${isImageTab
                ? '专为制片页「AI 配图杂志卡 / 纯 AI 原图直出」供图，独立切换不干扰文本主模型'
                : '手动诊断、文案改写与副驾对话始终尊重你亲选的主模型，也可点顶栏胶囊秒切'}
            </span>
          </div>
          <span class="badge badge-bronze">共 ${list.length} 套${isImageTab ? '生图' : '文本'}算力</span>
        </div>

        <div class="provider-grid scroll-pane" style="max-height:calc(100vh - 332px);min-height:220px;">
          ${list.length > 0
            ? list
                .map((p) => {
                  const isActive = isImageTab
                    ? Boolean(p.is_active || (activeImageProviderId && p.id === activeImageProviderId))
                    : Boolean(p.is_active)
                  const testRes = store.providerTestResults[p.id]
                  return `
                    <article class="provider-card ${isActive ? 'is-active' : ''}" data-provider-id="${esc(p.id)}">
                      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
                        <div style="font-weight:700;font-size:14px;color:var(--ink-primary);min-width:0;line-height:1.35;">${esc(p.name)}</div>
                        <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;flex-shrink:0;">
                          ${isActive ? `<span class="badge badge-accent">${isImageTab ? '主生图' : '主模型'}</span>` : ''}
                          <span class="badge ${p.is_free_or_local ? 'badge-ok' : 'badge-bronze'}">${p.is_free_or_local ? '本地/免费' : '云端'}</span>
                        </div>
                      </div>

                      <div style="font-size:12px;color:var(--accent);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(p.model_id)}">模型：${esc(p.model_id)}</div>

                      <div class="provider-url">${esc(p.base_url)}</div>

                      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:11.5px;color:var(--ink-secondary);">
                        <span>${p.has_api_key ? `密钥已加密托管（${esc(p.api_key_masked || '****')}）` : '免密钥本地服务或未填密钥'}</span>
                        ${isImageTab ? `<span class="subtle-text" style="font-size:11px;">${esc(formatImageProtocolLabel(p.protocol))}</span>` : ''}
                      </div>

                      ${renderProviderTestResult(p, testRes, isImageTab)}

                      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:auto;padding-top:2px;">
                        ${!isActive
                          ? `<button type="button" class="btn btn-primary btn-xs" data-act-prov="${esc(p.id)}" data-act-cap="${isImageTab ? 'image' : 'text'}">${isImageTab ? '设为主生图' : '设为主模型'}</button>`
                          : `<button type="button" class="btn btn-soft btn-xs" disabled>${isImageTab ? '主生图中' : '使用中'}</button>`}
                        <button type="button" class="btn btn-secondary btn-xs" data-test-prov="${esc(p.id)}" data-test-cap="${isImageTab ? 'image' : 'text'}">${isImageTab ? '实测出图' : '实测连通'}</button>
                        <button type="button" class="btn btn-ghost btn-xs" data-edit-prov="${esc(p.id)}" data-edit-cap="${isImageTab ? 'image' : 'text'}">编辑</button>
                        ${list.length > 1
                          ? `<button type="button" class="btn btn-danger-ghost btn-xs" data-del-prov="${esc(p.id)}">删除</button>`
                          : ''}
                      </div>
                    </article>
                  `
                })
                .join('')
            : `<div class="empty-state" style="grid-column:1/-1;min-height:190px;justify-content:center;">
                <div class="empty-state-title">${isImageTab ? '尚未配置 AI 生图模型' : '正在加载已配置模型列表…'}</div>
                <div class="empty-state-desc">${isImageTab ? '点击右上角「+ 新增生图模型」，支持本机 Magpie 免费生图池、OpenAI、硅基流动 Flux、智谱 CogView 等 7 套一键预设。' : '请稍候或点击右上角新增文本模型。'}</div>
              </div>`}
        </div>
      </section>

      <article class="card card-compact switch-row">
        <div style="min-width:0;">
          <div style="font-weight:700;font-size:13px;color:var(--ink-primary);">后台自动批跑省钱护栏</div>
          <div class="muted-text" style="font-size:11.5px;margin-top:2px;">
            无人值守批跑仅允许免费/本地模型，杜绝后台静默扣费；手动创作始终优先用你在上方亲选的强模型。
          </div>
        </div>
        <label class="switch" aria-label="后台自动批跑仅用本地或免费模型">
          <input type="checkbox" id="set-autobatch-toggle" ${autoBatchFreeOnly ? 'checked' : ''} />
          <span class="switch-track"></span>
        </label>
      </article>
    </div>
  `
}

/* ==================== 段 2：账号与站点（真实账号主页识别与星桥窗口绑定） ==================== */
function renderSiteSubView(settings, accounts, relay) {
  const onlineWinSet = new Set((relay?.clients || []).map((c) => String(c.window_id || c.client_id || '').trim()).filter(Boolean))

  return `
    <div class="split-site-accounts">
      <!-- 左：引导落地页与品牌署名 -->
      <article class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">引导落地页与品牌署名</h3>
            <p class="card-desc">制片页底角署名与网盘防屏蔽引导话术均自动读取此处配置</p>
          </div>
        </div>

        <form id="brand-settings-form" class="section-stack" style="gap:11px;">
          <div class="field">
            <label class="field-label" for="set-so-url">引导落地页 / 搜盘站地址</label>
            <input id="set-so-url" class="input input-compact" value="${esc(settings.so_guide_url || '')}" placeholder="https://so.heyangai.com" />
          </div>
          <div class="field">
            <label class="field-label" for="set-community">社群 / 补档引导方式</label>
            <input id="set-community" class="input input-compact" value="${esc(settings.community_contact || '')}" placeholder="例如：QQ群 1126222569 或 个人公众号" />
          </div>
          <div class="field">
            <label class="field-label" for="set-signature">杂志与图文底角温和署名</label>
            <input id="set-signature" class="input input-compact" value="${esc(settings.brand_signature || '')}" placeholder="例如：禾杨推流工坊" />
          </div>
          <div style="padding-top:4px;">
            <button type="submit" class="btn btn-primary btn-sm">保存落地页与品牌署名</button>
          </div>
        </form>
      </article>

      <!-- 右：真实社媒账号管理（主页直达 + 唯一 ID + 校验状态 + 星桥窗口绑定） -->
      <article class="card">
        <div class="card-head" style="align-items:center;">
          <div>
            <h3 class="card-title">真实社媒账号与星桥窗口绑定</h3>
            <p class="card-desc">粘贴主页链接智能提取唯一 ID，允许昵称重复，按「平台 + 唯一 ID」防冲突并绑定专属星桥窗口</p>
          </div>
          <div style="display:flex;align-items:center;gap:7px;">
            <span class="badge">共 ${accounts.length} 个</span>
            <button type="button" class="btn btn-soft btn-xs" id="acc-card-add-btn">
              <span class="btn-icon">${iconSvg('plus', 12)}</span>
              <span>绑定真实账号</span>
            </button>
          </div>
        </div>

        ${accounts.length > 0
          ? `<div class="clean-list scroll-pane scroll-pane-md">
              ${accounts
                .map((a) => {
                  const uid = a.platform_uid || a.handle || ''
                  const profUrl = safeExternalUrl(a.profile_url)
                  const vBadge = formatVerifyBadge(a.verified_status)
                  const winId = String(a.relay_window_id || '').trim()
                  const winOnline = winId && onlineWinSet.has(winId)
                  return `
                    <div class="clean-list-row account-card-row">
                      <div style="min-width:0;flex:1;">
                        <div class="account-meta-line">
                          <span class="badge badge-bronze" style="height:20px;">${esc(platformLabel(a.platform))}</span>
                          <strong class="clean-list-title" style="font-size:13px;">${esc(a.display_name || a.handle || uid)}</strong>
                          ${profUrl
                            ? `<a class="account-link-icon" href="${esc(profUrl)}" target="_blank" rel="noopener noreferrer" title="打开账号主页：${esc(profUrl)}" aria-label="打开账号主页">
                                ${iconSvg('external', 13)}
                              </a>`
                            : ''}
                          <span class="badge ${vBadge.cls}" style="height:19px;font-size:10px;">${vBadge.text}</span>
                          ${winId
                            ? `<span class="badge ${winOnline ? 'badge-ok' : ''}" style="height:19px;font-size:10px;" title="分发此账号草稿时定向投递该星桥窗口">星桥窗：${esc(winId)}${winOnline ? ' (在线)' : ''}</span>`
                            : '<span class="subtle-text" style="font-size:11px;">未绑指定窗口</span>'}
                        </div>
                        <div class="clean-list-sub" style="margin-top:3px;word-break:break-all;">
                          唯一 ID：<span style="font-family:var(--font-mono);">${esc(uid || '未提取')}</span>
                          ${a.last_synced_at ? ` · 同步于 ${esc(fmtTime(a.last_synced_at))}` : ` · 更新于 ${esc(fmtTime(a.updated_at))}`}
                        </div>
                      </div>
                      <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;flex-wrap:wrap;">
                        <button type="button" class="btn btn-ghost btn-xs" data-sync-acc="${esc(a.id)}" title="尝试重新核验公开主页标题与状态">同步主页</button>
                        <button type="button" class="btn btn-soft btn-xs" data-edit-acc="${esc(a.id)}">编辑绑定</button>
                        <button type="button" class="btn btn-danger-ghost btn-xs" data-del-acc="${esc(a.id)}">删除</button>
                      </div>
                    </div>
                  `
                })
                .join('')}
            </div>`
          : `<div class="empty-state" style="min-height:270px;justify-content:center;">
              <div class="empty-state-title">尚未绑定真实社媒账号</div>
              <div class="empty-state-desc">点右上角「+ 绑定真实账号」，直接粘贴抖音/小红书/B站/知乎主页链接即可自动识别唯一 ID，零密码风险且可关联星桥浏览器窗口！</div>
              <button type="button" class="btn btn-primary btn-sm" id="acc-empty-add-btn">
                <span class="btn-icon">${iconSvg('plus', 13)}</span>
                <span>绑定第一个真实账号</span>
              </button>
            </div>`}
      </article>
    </div>
  `
}

/* ==================== 段 3：插件与工具 ==================== */
function renderToolsSubView(relay, adapters, desktopBridgeSnippet) {
  const clients = Array.isArray(relay?.clients) ? relay.clients : []
  const extDirHint = relay?.extension_dir_path || 'extension/'

  return `
    <div class="grid-2">
      <!-- 左栏：《禾杨星桥》在线窗口与 3 步安装 + 桌面 AI 助手接入 -->
      <div class="section-stack" style="gap:11px;">
        <article class="card card-compact">
          <div class="card-head" style="align-items:center;margin-bottom:9px;">
            <div>
              <h3 class="card-title">《禾杨星桥》浏览器草稿助手</h3>
              <p class="card-desc">当前在线 ${relay.online_count || 0} 个浏览器窗口 · 强锁仅存草稿护号</p>
            </div>
            <span class="badge ${(relay.online_count || 0) > 0 ? 'badge-ok' : 'badge-warn'}">
              ${(relay.online_count || 0) > 0 ? `在线 ${relay.online_count} 窗` : '待连接'}
            </span>
          </div>

          <div class="callout-banner is-ok" style="margin-bottom:9px;padding:8px 10px;font-size:11.5px;">
            <strong>星桥秒连三步：</strong>在浏览器扩展页开启「开发人员模式」→ 点「加载已解压的扩展程序」选中本工坊目录下的 <strong>${esc(extDirHint)}</strong> → 保持目标平台创作者后台登录，即可安全预填草稿箱。
          </div>

          ${clients.length > 0
            ? `<div class="clean-list scroll-pane" style="max-height:132px;">
                ${clients
                  .map(
                    (c) => `
                    <div class="clean-list-row" style="padding:7px 10px;">
                      <div style="min-width:0;">
                        <div class="clean-list-title">窗口：${esc(c.window_id || c.client_id || 'default')}</div>
                        <div class="clean-list-sub">最近心跳 ${esc(fmtTime(c.last_seen_at || c.updated_at))}</div>
                      </div>
                      <span class="badge badge-ok">在线</span>
                    </div>`,
                  )
                  .join('')}
              </div>`
            : `<div class="subtle-text" style="font-size:12px;">暂未检测到在线的星桥浏览器窗口，安装并启用扩展后这里会自动列出可绑定的窗口标识。</div>`}
        </article>

        <article class="card card-compact">
          <div class="card-head" style="margin-bottom:8px;align-items:center;">
            <div>
              <h3 class="card-title">桌面 AI 助手一键接入</h3>
              <p class="card-desc">粘贴至 Antigravity / Cursor / Claude Desktop 配置文件即可联动本工坊</p>
            </div>
            <button type="button" class="btn btn-soft btn-xs" id="copy-mcp-btn">
              <span class="btn-icon">${iconSvg('copy', 12)}</span>
              <span>一键复制配置</span>
            </button>
          </div>
          <div class="code-snippet">${esc(desktopBridgeSnippet)}</div>
        </article>
      </div>

      <!-- 右栏：7 平台官方工具检测 -->
      <article class="card">
        <div class="card-head" style="align-items:center;">
          <div>
            <h3 class="card-title">7 平台官方命令行工具检测</h3>
            <p class="card-desc">已就绪 ${store.adapters?.installed_count || 0}/${store.adapters?.total || adapters.length || 7} · 未安装平台自动走草稿箱安全兜底</p>
          </div>
          <button type="button" class="btn btn-secondary btn-xs" id="probe-adapters-btn">重新检测环境</button>
        </div>

        <div class="clean-list scroll-pane" style="max-height:calc(100vh - 285px);min-height:240px;">
          ${adapters
            .map(
              (ad) => `
              <div class="clean-list-row">
                <div style="min-width:0;">
                  <div class="clean-list-title">${esc(ad.name || platformLabel(ad.id))}</div>
                  <div class="clean-list-sub">${esc(ad.summary || ad.install_hint || '支持官方通道或草稿箱安全兜底')}</div>
                </div>
                <span class="badge ${ad.installed ? 'badge-ok' : ''}">${ad.installed ? '已就绪' : '草稿兜底'}</span>
              </div>`,
            )
            .join('')}
        </div>
      </article>
    </div>
  `
}

/* ==================== 段 4：画面与安全 ==================== */
function renderAppearanceSubView(vaultItems) {
  const curScene = backdropCarousel.getCurrentScene()
  const hasDemo = Boolean(store.overview?.has_demo_data)

  return `
    <div class="grid-2">
      <!-- 左栏：画面氛围特效、底图轮播与演示数据清理 -->
      <div class="section-stack" style="gap:11px;">
        <article class="card">
          <div class="card-head">
            <div>
              <h3 class="card-title">画面氛围与动效偏好</h3>
              <p class="card-desc">暗夜纸墨 & 晨曦棱镜画廊双境离线 WebP 轮播，离屏自动休眠省电</p>
            </div>
            <span class="badge badge-bronze">${esc(curScene?.name || '光影画廊')}</span>
          </div>

          <div class="section-stack" style="gap:12px;">
            <div class="clean-list-row">
              <div>
                <div class="clean-list-title">动效强度三档</div>
                <div class="clean-list-sub">澎湃全特效 / 舒缓轻呼吸 / 静谧零动效</div>
              </div>
              <div class="seg-control seg-control-sm" role="tablist" aria-label="动效强度">
                <button type="button" class="seg-btn ${store.motionLevel === 'vibrant' ? 'is-active' : ''}" data-motion-lvl="vibrant">澎湃</button>
                <button type="button" class="seg-btn ${store.motionLevel === 'calm' ? 'is-active' : ''}" data-motion-lvl="calm">舒缓</button>
                <button type="button" class="seg-btn ${store.motionLevel === 'still' ? 'is-active' : ''}" data-motion-lvl="still">静谧</button>
              </div>
            </div>

            <div class="clean-list-row">
              <div>
                <div class="clean-list-title">高清离线艺术底图轮播</div>
                <div class="clean-list-sub">当前主题内置离线 WebP 画廊，零外部图床请求</div>
              </div>
              <div style="display:flex;align-items:center;gap:10px;">
                <label class="check-line" style="font-size:12px;">
                  <input type="checkbox" id="set-carousel-toggle" ${store.bgCarouselEnabled ? 'checked' : ''} />
                  <span>开启轮播</span>
                </label>
                <button type="button" class="btn btn-soft btn-xs" id="set-next-scene-btn">
                  <span class="btn-icon">${iconSvg('scene', 12)}</span>
                  <span>换景</span>
                </button>
              </div>
            </div>
          </div>
        </article>

        <article class="card card-compact">
          <div class="card-head" style="margin-bottom:8px;align-items:center;">
            <div>
              <h3 class="card-title">演示样例数据清理</h3>
              <p class="card-desc">一键清除体验示例的抖音指标、样例评论与演示草稿，绝不误删 AI 配置、密钥与真实账号</p>
            </div>
            <span class="badge ${hasDemo ? 'badge-warn' : 'badge-ok'}">${hasDemo ? '含演示样例' : '已纯净'}</span>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <span class="subtle-text" style="font-size:12px;">${hasDemo ? '检测到库中仍包含演示样例，建议开始真实运营前一键清理。' : '当前工作台不含演示样例，全部为你的真实创作数据。'}</span>
            <button type="button" class="btn btn-secondary btn-sm" id="set-clear-demo-btn">
              <span class="btn-icon">${iconSvg('trash', 13)}</span>
              <span>一键清空演示数据</span>
            </button>
          </div>
        </article>
      </div>

      <!-- 右栏：本地加密凭据保险箱 -->
      <article class="card">
        <div class="card-head" style="margin-bottom:10px;">
          <div>
            <h3 class="card-title">本地加密凭据保险箱</h3>
            <p class="card-desc">本机高强度加密托管，AI 供应商接口密钥亦安全存放于此（零明文回显）</p>
          </div>
          <span class="badge badge-ok">共 ${vaultItems.length} 项</span>
        </div>

        <form id="vault-form" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:11px;">
          <input id="vt-key" class="input input-compact" style="width:118px;" placeholder="凭据标识" />
          <input id="vt-label" class="input input-compact" style="width:110px;" placeholder="备注名" />
          <input id="vt-val" type="password" class="input input-compact" style="flex:1;min-width:120px;" placeholder="输入密钥或口令" autocomplete="new-password" />
          <button type="submit" class="btn btn-secondary btn-sm">存入</button>
        </form>

        ${vaultItems.length > 0
          ? `<div class="clean-list scroll-pane" style="max-height:calc(100vh - 335px);min-height:190px;">
              ${vaultItems
                .map(
                  (v) => `
                  <div class="clean-list-row" style="padding:8px 10px;">
                    <div style="min-width:0;">
                      <div class="clean-list-title">${esc(v.label || v.key)}</div>
                      <div class="clean-list-sub">脱敏：${esc(v.masked_preview || '****')} · 本地加密</div>
                    </div>
                    <button type="button" class="btn btn-danger-ghost btn-xs" data-del-vault="${esc(v.key)}">删除</button>
                  </div>`,
                )
                .join('')}
            </div>`
          : `<div class="empty-state" style="min-height:210px;justify-content:center;">
              <div class="empty-state-title">保险箱暂无手动凭据</div>
              <div class="empty-state-desc">配置云端 AI 密钥时会自动加密托管于此，也可以手动存放常用接口口令。</div>
            </div>`}
      </article>
    </div>
  `
}

function resetAccountForm(editingAccount = null) {
  const f = store.accountForm
  if (editingAccount) {
    f.editingId = editingAccount.id || ''
    f.resolveInput = editingAccount.profile_url || editingAccount.platform_uid || editingAccount.handle || ''
    f.resolvePlatformHint = editingAccount.platform || ''
    f.platform = editingAccount.platform || 'douyin'
    f.platform_uid = editingAccount.platform_uid || editingAccount.handle || ''
    f.profile_url = editingAccount.profile_url || ''
    f.display_name = editingAccount.display_name || editingAccount.handle || ''
    f.handle = editingAccount.handle || ''
    f.relay_window_id = editingAccount.relay_window_id || ''
    f.verified_status = editingAccount.verified_status || 'unverified'
    f.resolveNote = ''
    f.resolving = false
  } else {
    f.editingId = ''
    f.resolveInput = ''
    f.resolvePlatformHint = ''
    f.platform = 'douyin'
    f.platform_uid = ''
    f.profile_url = ''
    f.display_name = ''
    f.handle = ''
    f.relay_window_id = ''
    f.verified_status = 'unverified'
    f.resolveNote = ''
    f.resolving = false
  }
}

function bindSettingsEvents(host, ctx, textPresets, imagePresets, desktopBridgeSnippet) {
  const form = store.providerForm
  const accForm = store.accountForm
  const textProviders = store.aiProviders?.providers || []
  const imageProviders = store.aiProviders?.image_providers || []
  const rerender = () => {
    renderSettingsView(host, ctx)
    ctx.enhanceMotion?.()
  }

  // 顶部 4 段子导航切换
  host.querySelectorAll('[data-set-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.settingsSub = btn.dataset.setSub
      syncUrlState()
      rerender()
    })
  })

  // 二级切换：对话文本模型 | AI 生图模型
  host.querySelectorAll('[data-ai-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.aiTab === 'image' ? 'image' : 'text'
      if (store.settingsAiTab === next) return
      store.settingsAiTab = next
      rerender()
    })
  })

  // 模型新增/编辑 Modal
  const openAddProvModal = () => {
    const cap = store.settingsAiTab === 'image' ? 'image' : 'text'
    const defaultPreset = cap === 'image' ? imagePresets[0] : textPresets[0]
    form.editingId = ''
    form.capability = cap
    form.preset = defaultPreset?.id || (cap === 'image' ? 'magpie_image' : 'deepseek')
    form.name = defaultPreset?.name || ''
    form.base_url = defaultPreset?.base_url || ''
    form.model_id = defaultPreset?.model_id || ''
    form.protocol = defaultPreset?.protocol || (cap === 'image' ? 'openai_images' : 'openai_compat')
    form.is_free_or_local = Boolean(defaultPreset?.is_free_or_local)
    form.api_key = ''
    form.probedModels = []
    store.providerModalOpen = true
    rerender()
    setTimeout(() => document.getElementById('prov-name')?.focus(), 80)
  }
  const closeProvModal = () => {
    store.providerModalOpen = false
    rerender()
  }

  document.getElementById('prov-open-add-btn')?.addEventListener('click', openAddProvModal)
  document.getElementById('prov-modal-close-btn')?.addEventListener('click', closeProvModal)
  document.getElementById('prov-modal-cancel-btn')?.addEventListener('click', closeProvModal)
  document.getElementById('prov-modal-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'prov-modal-overlay') closeProvModal()
  })

  // 真实账号绑定 / 编辑 Modal
  const openAccModal = (editingAcc = null) => {
    resetAccountForm(editingAcc)
    store.accountModalOpen = true
    rerender()
    setTimeout(() => document.getElementById('acc-resolve-input')?.focus(), 80)
  }
  const closeAccModal = () => {
    store.accountModalOpen = false
    rerender()
  }

  document.getElementById('acc-open-add-btn')?.addEventListener('click', () => openAccModal(null))
  document.getElementById('acc-card-add-btn')?.addEventListener('click', () => openAccModal(null))
  document.getElementById('acc-empty-add-btn')?.addEventListener('click', () => openAccModal(null))
  document.getElementById('acc-modal-close-btn')?.addEventListener('click', closeAccModal)
  document.getElementById('acc-modal-cancel-btn')?.addEventListener('click', closeAccModal)
  document.getElementById('acc-modal-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'acc-modal-overlay') closeAccModal()
  })

  // 账号表单输入绑定
  document.getElementById('acc-resolve-plat')?.addEventListener('change', (e) => {
    accForm.resolvePlatformHint = e.target.value
  })
  document.getElementById('acc-resolve-input')?.addEventListener('input', (e) => {
    accForm.resolveInput = e.target.value
  })
  document.getElementById('acc-m-platform')?.addEventListener('change', (e) => {
    accForm.platform = e.target.value
  })
  document.getElementById('acc-m-uid')?.addEventListener('input', (e) => {
    accForm.platform_uid = e.target.value
  })
  document.getElementById('acc-m-display')?.addEventListener('input', (e) => {
    accForm.display_name = e.target.value
  })
  document.getElementById('acc-m-url')?.addEventListener('input', (e) => {
    accForm.profile_url = e.target.value
  })
  document.getElementById('acc-m-win-sel')?.addEventListener('change', (e) => {
    accForm.relay_window_id = e.target.value
    const customInp = document.getElementById('acc-m-win-custom')
    if (customInp) customInp.value = e.target.value
  })
  document.getElementById('acc-m-win-custom')?.addEventListener('input', (e) => {
    accForm.relay_window_id = e.target.value
  })

  // 第 1 步：智能识别解析主页链接或唯一 ID
  document.getElementById('acc-resolve-btn')?.addEventListener('click', async () => {
    const raw = String(accForm.resolveInput || '').trim()
    if (!raw) {
      showToast('请先粘贴账号主页链接或输入平台唯一 ID', 'warn')
      document.getElementById('acc-resolve-input')?.focus()
      return
    }
    accForm.resolving = true
    rerender()
    try {
      const res = await api.resolveAccount({
        input: raw,
        platform: accForm.resolvePlatformHint || undefined,
      })
      if (res.platform) accForm.platform = res.platform
      if (res.platform_uid) accForm.platform_uid = res.platform_uid
      if (res.profile_url) accForm.profile_url = res.profile_url
      if (res.display_name) accForm.display_name = res.display_name
      if (res.handle) accForm.handle = res.handle
      if (res.verified_status) accForm.verified_status = res.verified_status

      const platName = platformLabel(accForm.platform)
      const noteDetail = res.note ? ` · ${res.note}` : ''
      accForm.resolveNote = `已识别【${platName}】唯一 ID：${accForm.platform_uid || '待补充'}${accForm.display_name ? ` · 昵称「${accForm.display_name}」` : ''}${noteDetail}`
      showToast(`已成功解析【${platName}】主页信息`, 'ok')
    } catch (err) {
      accForm.resolveNote = ''
      showToast(`识别解析未成功：${err.message}`, 'warn', 4200)
    } finally {
      accForm.resolving = false
      rerender()
    }
  })

  // 第 2 步：保存绑定 / 编辑真实账号
  document.getElementById('acc-modal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const platform = String(accForm.platform || 'douyin').trim()
    const uid = String(accForm.platform_uid || '').trim()
    const profileUrl = String(accForm.profile_url || '').trim()
    const displayName = String(accForm.display_name || '').trim()
    const relayWindowId = String(accForm.relay_window_id || '').trim()

    if (!uid && !profileUrl && !displayName) {
      showToast('请至少粘贴主页链接解析，或填写唯一平台 ID 与昵称', 'warn')
      return
    }

    const payload = {
      platform,
      platform_uid: uid,
      profile_url: profileUrl,
      display_name: displayName || uid,
      handle: String(accForm.handle || uid || displayName).trim(),
      relay_window_id: relayWindowId,
    }

    const saveBtn = document.getElementById('acc-modal-save-btn')
    if (saveBtn) {
      saveBtn.disabled = true
      saveBtn.textContent = '保存中…'
    }

    try {
      if (accForm.editingId) {
        await api.updateAccount(accForm.editingId, payload)
        showToast('已更新真实账号与星桥窗口绑定', 'ok')
      } else {
        await api.createAccount(payload)
        showToast(`已成功绑定【${platformLabel(platform)}】真实账号`, 'ok')
      }
      store.accounts = (await api.listAccounts()).accounts || []
      store.accountModalOpen = false
      rerender()
    } catch (err) {
      if (err.status === 409 || err.code === 'ACCOUNT_ALREADY_EXISTS') {
        showToast('该平台下此唯一 ID 的账号已经绑定过了（防重复建档）', 'warn', 4500)
      } else {
        showToast(`保存账号失败：${err.message}`, 'danger')
      }
      if (saveBtn) {
        saveBtn.disabled = false
        saveBtn.textContent = accForm.editingId ? '保存账号绑定修改' : '确认绑定此真实账号'
      }
    }
  })

  // 账号列表操作：同步主页 / 编辑绑定 / 删除
  host.querySelectorAll('[data-sync-acc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.syncAcc
      btn.disabled = true
      btn.textContent = '同步中…'
      try {
        await api.syncAccount(id)
        store.accounts = (await api.listAccounts()).accounts || []
        showToast('已同步核验该账号公开主页状态', 'ok')
        rerender()
      } catch (err) {
        showToast(`同步主页失败：${err.message}`, 'warn')
        rerender()
      }
    })
  })

  host.querySelectorAll('[data-edit-acc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const acc = (store.accounts || []).find((x) => x.id === btn.dataset.editAcc)
      if (acc) openAccModal(acc)
    })
  })

  host.querySelectorAll('[data-del-acc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('确认移除这个已绑定的社媒账号吗？')) return
      try {
        await api.deleteAccount(btn.dataset.delAcc)
        store.accounts = (await api.listAccounts()).accounts || []
        showToast('已移除该社媒账号', 'ok')
        rerender()
      } catch (err) {
        showToast(`移除失败：${err.message}`, 'danger')
      }
    })
  })

  // 后台省钱护栏开关
  document.getElementById('set-autobatch-toggle')?.addEventListener('change', async (e) => {
    const val = e.target.checked
    try {
      const res = await api.updateSettings({ auto_batch_free_only: val })
      store.settings = res.settings || { ...(store.settings || {}), auto_batch_free_only: val }
      if (store.aiProviders) store.aiProviders.auto_batch_free_only = val
      showToast(val ? '已开启：后台自动批跑仅允许免费/本地模型' : '已关闭后台自动批跑限制，请注意控制接口用量', 'ok')
    } catch (err) {
      e.target.checked = !val
      showToast(`保存开关失败：${err.message}`, 'danger')
    }
  })

  // 动效强度三档切换
  host.querySelectorAll('[data-motion-lvl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = btn.dataset.motionLvl
      applyMotionLevel(lvl)
      const labels = { vibrant: '澎湃（全特效高燃）', calm: '舒缓（轻柔呼吸）', still: '静谧（零动效极简）' }
      showToast(`画面动效已切至：${labels[lvl] || lvl}`, 'ok', 2200)
      rerender()
    })
  })

  // 背景轮播开关 & 手动换景
  document.getElementById('set-carousel-toggle')?.addEventListener('change', (e) => {
    backdropCarousel.setEnabled(e.target.checked)
    showToast(e.target.checked ? '已开启高清艺术背景轮播' : '已暂停艺术背景轮播，切换为纯净雾面基底', 'ok', 2200)
  })
  document.getElementById('set-next-scene-btn')?.addEventListener('click', () => {
    const scene = backdropCarousel.nextScene()
    showToast(`已切换氛围场景：${scene.name}`, 'ok', 2200)
    rerender()
  })

  // 画面与安全页：一键清空演示数据
  document.getElementById('set-clear-demo-btn')?.addEventListener('click', async () => {
    try {
      await api.clearDemoData()
      store.douyin = null
      store.douyinDiagnostic = null
      store.douyinSelectedId = ''
      store.commentLeads = []
      store.publishJobs = []
      store.overview = await api.getOverview()
      showToast('已清空全部演示样例数据，保留 AI 配置、密钥与真实账号', 'ok')
      rerender()
    } catch (err) {
      showToast(`清空演示数据失败：${err.message}`, 'danger')
    }
  })

  // 设为主模型 / 设为主生图
  host.querySelectorAll('[data-act-prov]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.actProv
      const cap = btn.dataset.actCap === 'image' ? 'image' : 'text'
      try {
        if (cap === 'image') {
          const prov = imageProviders.find((item) => item.id === id)
          await api.quickSwitchAiModel({
            provider_id: id,
            model_id: prov?.model_id || '',
            capability: 'image',
          })
        } else {
          await api.activateAiProvider(id)
        }
        store.aiProviders = await api.listAiProviders()
        store.aiModelsCatalog = null
        ctx.syncHeaderBadges()
        showToast(cap === 'image' ? '已切换当前主生图模型（文本模型保持不变）' : '已切换当前对话主模型', 'ok')
        rerender()
      } catch (err) {
        showToast(`切换失败：${err.message}`, 'danger')
      }
    })
  })

  // 实测连通 / 实测出图
  host.querySelectorAll('[data-test-prov]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.testProv
      const cap = btn.dataset.testCap === 'image' ? 'image' : 'text'
      btn.disabled = true
      btn.textContent = cap === 'image' ? '绘图中(约15~30s)…' : '实测中…'
      try {
        const res = await api.testAiProvider(id)
        store.providerTestResults[id] = res
        if (cap === 'image') {
          showToast(
            res.ok
              ? `实测出图成功（${res.latency_ms}ms · ${res.width || '?'}×${res.height || '?'}），点缩略图可放大`
              : `实测出图失败：${res.error || '请检查地址、密钥或协议'}`,
            res.ok ? 'ok' : 'warn',
            4000,
          )
        } else {
          showToast(res.ok ? `模型连通正常（${res.latency_ms}ms）` : `连通失败：${res.error || ''}`, res.ok ? 'ok' : 'warn')
        }
        rerender()
      } catch (err) {
        store.providerTestResults[id] = { ok: false, capability: cap, error: err.message }
        showToast(`测试失败：${err.message}`, 'warn')
        rerender()
      }
    })
  })

  host.querySelectorAll('[data-zoom-test-img]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.zoomTestImg
      const prov = imageProviders.find((item) => item.id === id)
      const res = store.providerTestResults[id]
      if (!res?.preview_url) return
      openImageLightbox({
        src: res.preview_url,
        title: `${prov?.name || 'AI 生图'} · 实测出图预览`,
        sub: `模型：${res.model || prov?.model_id || ''} · 耗时 ${res.latency_ms ?? '--'}ms · ${res.width || '?'}×${res.height || '?'}`,
        model: res.model || prov?.model_id || '',
        width: res.width || 0,
        height: res.height || 0,
      })
    })
  })

  host.querySelectorAll('[data-edit-prov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cap = btn.dataset.editCap === 'image' ? 'image' : 'text'
      const pool = cap === 'image' ? imageProviders : textProviders
      const p = pool.find((item) => item.id === btn.dataset.editProv)
      if (!p) return
      form.editingId = p.id
      form.capability = cap
      form.preset = p.preset || (cap === 'image' ? 'custom_image' : 'custom')
      form.name = p.name || ''
      form.base_url = p.base_url || ''
      form.model_id = p.model_id || ''
      form.protocol = p.protocol || (cap === 'image' ? 'openai_images' : 'openai_compat')
      form.api_key = ''
      form.is_free_or_local = Boolean(p.is_free_or_local)
      form.probedModels = []
      store.providerModalOpen = true
      rerender()
      setTimeout(() => document.getElementById('prov-name')?.focus(), 80)
    })
  })

  host.querySelectorAll('[data-del-prov]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.deleteAiProvider(btn.dataset.delProv)
        store.aiProviders = await api.listAiProviders()
        store.aiModelsCatalog = null
        ctx.syncHeaderBadges()
        showToast('已删除该算力配置并清理对应加密密钥', 'ok')
        rerender()
      } catch (err) {
        showToast(`删除失败：${err.message}`, 'danger')
      }
    })
  })

  // 模型预设快填
  const activeModalPresets = form.capability === 'image' ? imagePresets : textPresets
  host.querySelectorAll('[data-preset-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pr = activeModalPresets.find((x) => x.id === btn.dataset.presetId)
      if (!pr) return
      form.editingId = ''
      form.preset = pr.id
      form.name = pr.name
      form.base_url = pr.base_url
      form.model_id = pr.model_id
      form.protocol = pr.protocol || (form.capability === 'image' ? 'openai_images' : 'openai_compat')
      form.is_free_or_local = Boolean(pr.is_free_or_local)
      form.api_key = ''
      form.probedModels = []
      rerender()
    })
  })

  document.getElementById('prov-name')?.addEventListener('input', (e) => {
    form.name = e.target.value
  })
  document.getElementById('prov-url')?.addEventListener('input', (e) => {
    form.base_url = e.target.value
  })
  document.getElementById('prov-key')?.addEventListener('input', (e) => {
    form.api_key = e.target.value
  })
  document.getElementById('prov-model')?.addEventListener('input', (e) => {
    form.model_id = e.target.value
  })
  document.getElementById('prov-protocol')?.addEventListener('change', (e) => {
    form.protocol = e.target.value
  })
  document.getElementById('prov-free-chk')?.addEventListener('change', (e) => {
    form.is_free_or_local = e.target.checked
  })

  document.getElementById('prov-probe-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('prov-probe-btn')
    const isImg = form.capability === 'image'
    if (btn) {
      btn.disabled = true
      btn.textContent = '拉取中…'
    }
    try {
      const res = await api.probeAiModels({
        provider_id: form.editingId || undefined,
        preset: form.preset || (isImg ? 'custom_image' : 'custom'),
        base_url: form.base_url.trim(),
        api_key: form.api_key.trim() || undefined,
        capability: form.capability || 'text',
      })
      form.probedModels = Array.isArray(res.models) ? res.models : []
      showToast(
        form.probedModels.length > 0
          ? `已拉取到 ${form.probedModels.length} 个${isImg ? '生图' : ''}模型，点击即填入`
          : res.error || '目标接口未返回模型列表，可手动填写',
        form.probedModels.length > 0 ? 'ok' : 'warn',
      )
      rerender()
    } catch (err) {
      showToast(`拉取模型失败：${err.message}`, 'warn')
      if (btn) {
        btn.disabled = false
        btn.textContent = isImg ? '一键拉取生图模型' : '一键拉取模型'
      }
    }
  })

  host.querySelectorAll('[data-pick-model]').forEach((btn) => {
    btn.addEventListener('click', () => {
      form.model_id = btn.dataset.pickModel
      const inp = document.getElementById('prov-model')
      if (inp) inp.value = form.model_id
      showToast(`已选中模型：${form.model_id}`, 'ok')
    })
  })

  const saveProvider = async (activate) => {
    if (!form.name.trim() || !form.base_url.trim() || !form.model_id.trim()) {
      showToast('请填完整显示名称、接口地址与模型名称', 'warn')
      return
    }
    const isImg = form.capability === 'image'
    try {
      const payload = {
        id: form.editingId || undefined,
        capability: isImg ? 'image' : 'text',
        protocol: form.protocol || (isImg ? 'openai_images' : 'openai_compat'),
        name: form.name.trim(),
        preset: form.preset || (isImg ? 'custom_image' : 'custom'),
        base_url: form.base_url.trim(),
        model_id: form.model_id.trim(),
        is_free_or_local: form.is_free_or_local,
        activate,
      }
      if (form.api_key.trim()) {
        payload.api_key = form.api_key.trim()
      }
      await api.saveAiProvider(payload)
      form.editingId = ''
      form.api_key = ''
      form.probedModels = []
      store.providerModalOpen = false
      store.aiProviders = await api.listAiProviders()
      store.aiModelsCatalog = null
      store.vaultItems = (await api.listVaultItems()).items || []
      ctx.syncHeaderBadges()
      showToast(
        activate
          ? (isImg ? '已保存并切换为当前主生图模型' : '已保存并切换为当前主模型')
          : (isImg ? '已保存 AI 生图算力配置' : '已保存 AI 算力配置'),
        'ok',
      )
      rerender()
    } catch (err) {
      showToast(`保存模型配置失败：${err.message}`, 'danger')
    }
  }

  document.getElementById('provider-form')?.addEventListener('submit', (e) => {
    e.preventDefault()
    saveProvider(true)
  })
  document.getElementById('prov-save-only-btn')?.addEventListener('click', () => saveProvider(false))

  // 署名与引导设置
  document.getElementById('brand-settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    try {
      const res = await api.updateSettings({
        so_guide_url: String(document.getElementById('set-so-url')?.value || '').trim(),
        community_contact: String(document.getElementById('set-community')?.value || '').trim(),
        brand_signature: String(document.getElementById('set-signature')?.value || '').trim(),
      })
      store.settings = res.settings || store.settings
      showToast('已保存引导落地页与品牌署名设置', 'ok')
    } catch (err) {
      showToast(`保存设置失败：${err.message}`, 'danger')
    }
  })

  // 7 平台官方工具检测
  document.getElementById('probe-adapters-btn')?.addEventListener('click', async () => {
    try {
      store.adapters = await api.probeAdapters()
      showToast(`检测完成：${store.adapters.installed_count || 0}/${store.adapters.total || 7} 个工具已就绪`, 'ok')
      rerender()
    } catch (err) {
      showToast(`检测失败：${err.message}`, 'danger')
    }
  })

  // 本地加密保险箱
  document.getElementById('vault-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const key = String(document.getElementById('vt-key')?.value || '').trim()
    const label = String(document.getElementById('vt-label')?.value || '').trim()
    const value = String(document.getElementById('vt-val')?.value || '').trim()
    if (!key || !value) {
      showToast('请填写凭据标识与密钥内容', 'warn')
      return
    }
    try {
      await api.saveVaultItem({ key, label: label || key, value })
      store.vaultItems = (await api.listVaultItems()).items || []
      showToast('已高强度加密存入本地保险箱', 'ok')
      rerender()
    } catch (err) {
      showToast(`存入失败：${err.message}`, 'danger')
    }
  })

  host.querySelectorAll('[data-del-vault]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.deleteVaultItem(btn.dataset.delVault)
        store.vaultItems = (await api.listVaultItems()).items || []
        showToast('已删除加密项', 'ok')
        rerender()
      } catch (err) {
        showToast(`删除失败：${err.message}`, 'danger')
      }
    })
  })

  document.getElementById('copy-mcp-btn')?.addEventListener('click', () => {
    copyText(desktopBridgeSnippet, '已复制桌面 AI 助手接入配置')
  })
}
