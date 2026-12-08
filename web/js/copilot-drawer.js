/**
 * 禾杨推流工坊 · 全局悬浮滑出式「AI 创作副驾抽屉」(V4)
 * - 顶部模型标签点击原地弹出自由模型选择器 Popover，支持「仅本次副驾对话」单次覆盖与「设为全站默认」
 * - 携带临时覆盖模型时高亮显示「临时」角标与一键恢复默认按钮
 * - 自动携带最近 8 轮 history 上下文追问，展示真实使用的供应商与模型名
 */

import { api } from './api.js'
import { iconSvg } from './icons.js'
import { closeModelPicker, openModelPicker } from './model-picker.js'
import { getCopilotActiveModelDisplay, store, syncUrlState } from './store.js'
import { esc, showToast } from './ui.js'

let onNavigateTab = null
let onTriggerPulse = null
let onDataMutated = null

export function initCopilotDrawer({ navigateTab, triggerPulse, dataMutated } = {}) {
  onNavigateTab = navigateTab
  onTriggerPulse = triggerPulse
  onDataMutated = dataMutated

  const clearBtn = document.getElementById('drawer-clear-btn')
  const closeBtn = document.getElementById('drawer-close-btn')
  const backdrop = document.getElementById('copilot-backdrop')
  const topBtn = document.getElementById('topbar-copilot-btn')
  const railBtn = document.getElementById('rail-copilot-btn')
  const modelBtn = document.getElementById('drawer-model-btn')
  const modelChev = document.getElementById('drawer-model-chev')
  const resetBtn = document.getElementById('drawer-override-reset')
  const quickStrip = document.getElementById('drawer-quick-strip')
  const form = document.getElementById('drawer-form')
  const input = document.getElementById('drawer-input')

  if (clearBtn) clearBtn.innerHTML = iconSvg('trash', 14)
  if (closeBtn) closeBtn.innerHTML = iconSvg('close', 14)
  if (modelChev) modelChev.innerHTML = iconSvg('chevronDown', 12)
  if (resetBtn) resetBtn.innerHTML = iconSvg('close', 11)

  const toggle = (forceState) => {
    const next = typeof forceState === 'boolean' ? forceState : !store.copilotOpen
    setCopilotOpen(next)
  }

  topBtn?.addEventListener('click', () => toggle())
  railBtn?.addEventListener('click', () => toggle())
  closeBtn?.addEventListener('click', () => toggle(false))
  backdrop?.addEventListener('click', () => toggle(false))

  // 原地弹出自由模型选择器（默认切到「仅本次副驾对话」作用范围）
  modelBtn?.addEventListener('click', (e) => {
    e.stopPropagation()
    openModelPicker({ anchor: modelBtn, defaultScope: 'copilot' })
  })

  resetBtn?.addEventListener('click', (e) => {
    e.stopPropagation()
    store.copilotModelOverride = null
    renderCopilotModelBadge()
    showToast('已恢复跟随全站默认主模型', 'ok')
  })

  clearBtn?.addEventListener('click', () => {
    store.copilotMessages = [
      {
        role: 'assistant',
        content: '对话上下文已清空。随时可以开始新一轮选题、复盘、追问改稿或切换模型试跑。',
        steps: [],
        quick_actions: [],
        meta: '',
      },
    ]
    renderCopilotMessages()
    showToast('已清空副驾对话上下文', 'ok')
  })

  quickStrip?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copilot-action]')
    if (!btn || store.copilotBusy) return
    const action = btn.dataset.copilotAction
    const labels = {
      diagnose_latest: '帮我复盘最近一条抖音作品的留存与前 3 秒钩子',
      create_cards: '根据当前热门主题生成 1 张 3:4 爆款试跑预览卡',
      pick_pan_guide: '挑一个 ≥10GB 高转存网盘大包并生成防屏蔽引导口令',
      prepare_draft: '帮我把核心内容改写成 5 平台原生语感草稿文案',
    }
    sendCopilotRequest({ action, message: labels[action] || '' })
  })

  form?.addEventListener('submit', (e) => {
    e.preventDefault()
    if (store.copilotBusy) return
    const text = String(input?.value || '').trim()
    if (!text) return
    input.value = ''
    sendCopilotRequest({ action: 'chat', message: text })
  })

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      form?.requestSubmit()
    }
  })

  renderCopilotModelBadge()
  renderCopilotMessages()
  setCopilotOpen(store.copilotOpen, { silentUrl: true })
}

export function setCopilotOpen(open, { silentUrl = false } = {}) {
  store.copilotOpen = Boolean(open)
  if (!store.copilotOpen) {
    closeModelPicker()
  }
  const drawer = document.getElementById('copilot-drawer')
  const backdrop = document.getElementById('copilot-backdrop')

  drawer?.classList.toggle('is-open', store.copilotOpen)
  drawer?.setAttribute('aria-hidden', store.copilotOpen ? 'false' : 'true')
  backdrop?.classList.toggle('is-open', store.copilotOpen)
  backdrop?.setAttribute('aria-hidden', store.copilotOpen ? 'false' : 'true')

  if (store.copilotOpen) {
    renderCopilotModelBadge()
    renderCopilotMessages()
    setTimeout(() => {
      const input = document.getElementById('drawer-input')
      if (input && document.activeElement !== input) input.focus()
    }, 180)
  }

  if (!silentUrl) syncUrlState()
}

export function renderCopilotModelBadge() {
  const btn = document.getElementById('drawer-model-btn')
  const nameEl = document.getElementById('drawer-model-name')
  const pillEl = document.getElementById('drawer-override-pill')
  const resetEl = document.getElementById('drawer-override-reset')
  if (!nameEl) return

  const info = getCopilotActiveModelDisplay()
  nameEl.textContent = info.label
  btn?.classList.toggle('is-override', info.isOverride)
  if (pillEl) pillEl.hidden = !info.isOverride
  if (resetEl) resetEl.hidden = !info.isOverride
}

function buildHistoryPayload() {
  return store.copilotMessages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content && !m.isPending)
    .slice(-16)
    .map((m) => ({
      role: m.role,
      content: String(m.content).slice(0, 1200),
    }))
}

export async function sendCopilotRequest({ action = 'chat', message = '' } = {}) {
  if (store.copilotBusy) return
  const cleanMsg = String(message || '').trim()
  const history = buildHistoryPayload()
  const override = store.copilotModelOverride

  if (cleanMsg) {
    store.copilotMessages.push({
      role: 'user',
      content: cleanMsg,
      steps: [],
      quick_actions: [],
      meta: '',
    })
  }

  const pendingEntry = {
    role: 'assistant',
    content: override?.model_id
      ? `正在使用临时模型「${override.model_id}」思考并执行…`
      : '正在调用当前主模型思考并执行…',
    steps: [],
    quick_actions: [],
    meta: '',
    isPending: true,
  }
  store.copilotMessages.push(pendingEntry)
  store.copilotBusy = true
  renderCopilotMessages()
  updateSendBtnState()

  onTriggerPulse?.({
    stage: action === 'diagnose_latest' ? 'diagnosing' : action === 'create_cards' ? 'creating' : 'active',
    label: override?.model_id ? `AI 副驾（${override.model_id}）高能思考中…` : 'AI 副驾高能协同处理中…',
    intensity: 1.18,
  })

  try {
    const payload = {
      action,
      message: cleanMsg,
      history,
      platform: store.draftEditor.platform || 'xiaohongshu',
      topic: store.createTopic || undefined,
    }
    if (override?.model_id) {
      if (override.provider_id) payload.provider_id = override.provider_id
      payload.model_id = override.model_id
    }

    const res = await api.chatCopilot(payload)

    const providerTag =
      res.provider_name ||
      (res.engine === 'magpie_free' ? '本机 Magpie' : res.engine === 'ai_provider' ? '当前主模型' : '本地规则引擎')
    const modelTag = res.model ? ` · ${res.model}` : ''
    const overrideTag = override?.model_id ? ' [本次临时模型]' : ''
    const fallbackNote = res.fallback_reason ? `（${res.fallback_reason}）` : ''

    pendingEntry.isPending = false
    pendingEntry.content = res.reply || '已完成处理。'
    pendingEntry.steps = Array.isArray(res.steps) ? res.steps : []
    pendingEntry.quick_actions = Array.isArray(res.quick_actions) ? res.quick_actions : []
    pendingEntry.meta = `${providerTag}${modelTag}${overrideTag}${fallbackNote}`

    if (res.data?.diagnostic) {
      store.douyinDiagnostic = res.data.diagnostic
    }
    if (res.data?.batch?.topic) {
      store.createTopic = res.data.batch.topic
    }
    if (res.data?.guide) {
      store.netdiskGuide = res.data.guide
      if (res.data.selected_package) {
        store.netdiskSelectedPkg = res.data.selected_package
      }
    }
    // 修复 AI 副驾跨页断链：prepare_draft 返回的 5 平台改写与 preflight 自动回填 draftEditor 并就绪 variants 视图
    if (res.data?.preflight || res.data?.variants) {
      const targetPlat = res.data.target_platform || store.draftEditor.platform || 'xiaohongshu'
      const variants = res.data.variants || res.data.preflight?.platform_variants || null
      const preflightObj = res.data.preflight
        ? {
            ...res.data.preflight,
            platform_variants: res.data.preflight.platform_variants || variants || {},
          }
        : {
            passed: true,
            warnings: [],
            preview_gate_token: '',
            platform_variants: variants || {},
            ai_generated: Boolean(res.data.ai_generated),
            provider_name: res.provider_name || '',
            model: res.model || '',
          }
      const chosen = variants?.[targetPlat] || variants?.xiaohongshu || null
      store.draftEditor.platform = targetPlat
      store.draftEditor.activeVariantPlatform = variants?.[targetPlat] ? targetPlat : 'xiaohongshu'
      if (chosen?.title || res.data.topic) {
        store.draftEditor.title = chosen?.title || res.data.topic
      }
      if (chosen?.body) {
        store.draftEditor.body = chosen.body
      }
      if (Array.isArray(chosen?.tags) && chosen.tags.length > 0) {
        store.draftEditor.tagsText = chosen.tags.join(', ')
      }
      store.draftEditor.preflight = preflightObj
      store.draftEditor.lastDispatchResult = null
      store.publishMainTab = 'draft'
      store.publishSub = 'variants'
    }

    // 规范化副驾快捷跳转按钮文案与目标子页签，确保跨页 100% 精准着陆
    pendingEntry.quick_actions = (Array.isArray(res.quick_actions) ? res.quick_actions : []).map((qa) => {
      const label = String(qa.label || '')
      if (qa.action === 'open_tab') {
        if (/大包|网盘/.test(label)) {
          return { ...qa, label: '去分发页查看网盘大包', tab: 'publish', sub: 'netdisk' }
        }
        if (qa.tab === 'publish') {
          return {
            ...qa,
            label: label.replace(/草稿页/g, '分发页'),
            tab: 'publish',
            sub: res.data?.preflight || res.data?.variants ? 'variants' : 'draft',
          }
        }
        if (qa.tab === 'settings') {
          return { ...qa, label: label.replace(/算力页/g, '设置页') }
        }
      }
      return qa
    })

    onTriggerPulse?.({
      stage: 'done',
      label: 'AI 副驾已完成本轮执行',
      intensity: 0.92,
    })
    onDataMutated?.(action)
  } catch (err) {
    pendingEntry.isPending = false
    pendingEntry.content = `执行遇到一点状况：${err.message}\n你可以点击上方模型标签原地切换其他模型，或去「设置 → AI 模型」检查接口状态。`
    pendingEntry.quick_actions = [{ label: '去设置页配置模型', action: 'open_tab', tab: 'settings' }]
  } finally {
    store.copilotBusy = false
    renderCopilotMessages()
    updateSendBtnState()
  }
}

function updateSendBtnState() {
  const btn = document.getElementById('drawer-send-btn')
  if (!btn) return
  btn.disabled = store.copilotBusy
  btn.textContent = store.copilotBusy ? '思考中…' : '发送'
}

export function renderCopilotMessages() {
  const container = document.getElementById('drawer-messages')
  if (!container) return

  container.innerHTML = store.copilotMessages
    .map((m, idx) => {
      const stepsHtml =
        Array.isArray(m.steps) && m.steps.length > 0
          ? `<div class="msg-steps">${m.steps
              .map(
                (s) => `
              <div class="msg-step-row">
                <span class="msg-step-dot"></span>
                <span><strong>${esc(s.label)}</strong>${s.detail ? ` — ${esc(s.detail)}` : ''}</span>
              </div>`,
              )
              .join('')}</div>`
          : ''

      const actionsHtml =
        Array.isArray(m.quick_actions) && m.quick_actions.length > 0
          ? `<div class="msg-quick-actions">${m.quick_actions
              .map(
                (qa, qIdx) =>
                  `<button type="button" class="btn btn-soft btn-xs" data-msg-idx="${idx}" data-qa-idx="${qIdx}">${esc(qa.label)}</button>`,
              )
              .join('')}</div>`
          : ''

      return `
        <div class="msg-item ${m.role === 'user' ? 'is-user' : 'is-assistant'}">
          ${stepsHtml}
          <div class="msg-bubble">${esc(m.content)}</div>
          ${actionsHtml}
          ${m.meta ? `<div class="msg-engine-foot">${esc(m.meta)}</div>` : ''}
        </div>
      `
    })
    .join('')

  container.querySelectorAll('[data-qa-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const msg = store.copilotMessages[Number(btn.dataset.msgIdx)]
      const qa = msg?.quick_actions?.[Number(btn.dataset.qaIdx)]
      if (!qa) return
      if (qa.action === 'open_tab' && qa.tab) {
        setCopilotOpen(false)
        if (qa.tab === 'publish') {
          if (qa.sub === 'netdisk' || qa.sub === 'zhihu') {
            store.publishMainTab = qa.sub
          } else if (qa.sub === 'variants') {
            store.publishMainTab = 'draft'
            store.publishSub = 'variants'
          } else {
            store.publishMainTab = 'draft'
          }
        }
        onNavigateTab?.(qa.tab)
      } else if (qa.action && qa.action !== 'open_tab') {
        sendCopilotRequest({ action: qa.action, message: qa.label })
      }
    })
  })

  container.scrollTop = container.scrollHeight
}
