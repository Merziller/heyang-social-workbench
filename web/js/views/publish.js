/**
 * 页 4 · 分发（V5.0 多端发布与变现转化中枢 · 锁定 1440×900 scrollHeight <= 920px）
 * 顶部 3 子页签：
 *   1. 多端草稿与评论（默认）：编稿与多图套送 / 5 平台 AI 改写预览 / 近期草稿 + 右栏高意向评论收割台
 *   2. 网盘拉新挂链：实时连本机云盘 ≥10GB 大包配口令 + 一键注入草稿引导语 + 拉新收益记账
 *   3. 知乎防漏单：凌晨维护窗检测 + 右豹 2h 回填登记与台账
 * 全部 P0/P1 修复：
 *   - preflight.warnings 统一安全提取字符串，彻底消灭 [object Object]
 *   - 5 平台预览主按钮明确锁定当前预览平台改写版（绝不再误发旧原文），附一键复制剪贴板
 *   - 支持 1~6 张多图套送缩略图预览槽（可单张移除或继续本地添图）
 *   - 关联真实绑定账号下拉（按当前平台过滤，展示昵称·ID·绑定窗口），推送自动传 account_id 防串号
 *   - 卡片右上角直显星桥连接状态；0 在线时不假装秒推成功，立即提供一键复制完整图文包 + 3 步安装指引 Modal
 */

import { api } from '../api.js'
import { iconSvg } from '../icons.js'
import { clearStalePreflight, store, syncUrlState } from '../store.js'
import {
  copyText,
  esc,
  fmtTime,
  formatPreflightWarning,
  intentTagLabel,
  platformLabel,
  showToast,
} from '../ui.js'

const MAX_ATTACH_IMAGES = 6

const DRAFT_PLATFORMS = [
  { id: 'xiaohongshu', label: '小红书', relay: true },
  { id: 'zhihu', label: '知乎', relay: true },
  { id: 'bilibili', label: 'B站', relay: true },
  { id: 'wechat_mp', label: '公众号', relay: true },
  { id: 'x', label: 'X', relay: true },
  { id: 'douyin', label: '抖音', relay: false },
]

function parseTags(text) {
  return String(text || '')
    .split(/[,，\n#]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10)
}

function buildCopyPackText({ platform, title, body, tags, panGuide }) {
  const tagLine = (Array.isArray(tags) ? tags : []).map((t) => `#${String(t).replace(/^#/, '')}`).join(' ')
  return [
    `【${platformLabel(platform)}标题】${title || ''}`,
    `【正文内容】\n${body || ''}`,
    panGuide ? `【置顶引导】\n${panGuide}` : '',
    tagLine ? `【话题标签】${tagLine}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

function getRelayOnlineCount() {
  return Number(store.relayClients?.online_count ?? store.overview?.kpis?.relay_online_windows ?? 0)
}

function getAccountsForPlatform(platform) {
  const plat = String(platform || '').toLowerCase()
  return (store.accounts || []).filter((a) => {
    const ap = String(a.platform || '').toLowerCase()
    if (plat === 'x' && (ap === 'x' || ap === 'x_twitter' || ap === 'twitter')) return true
    return ap === plat
  })
}

function formatAccountOptionLabel(acc) {
  const name = acc.display_name || acc.handle || '未命名账号'
  const uid = acc.platform_uid || acc.handle || ''
  const win = acc.relay_window_id ? `窗口:${acc.relay_window_id}` : '自动窗口'
  return `${name}${uid && uid !== name ? ` · ${uid}` : ''} · ${win}`
}

function resolveSelectedAccountIdForPlatform(platform) {
  const list = getAccountsForPlatform(platform)
  if (!list.length) return ''
  if (store.draftEditor.accountId && list.some((a) => a.id === store.draftEditor.accountId)) {
    return store.draftEditor.accountId
  }
  return ''
}

export function renderPublishView(host, ctx) {
  const mainTab = ['draft', 'netdisk', 'zhihu'].includes(store.publishMainTab) ? store.publishMainTab : 'draft'
  const relayOnline = getRelayOnlineCount()
  const extDirHint = store.relayClients?.extension_dir_path || 'extension/'

  host.innerHTML = `
    <div class="section-stack view-fade" style="gap:11px;">
      <!-- 顶部清爽 3 子页签 + 星桥实时状态胶囊 -->
      <div class="subnav-bar">
        <div class="seg-control" role="tablist" aria-label="分发中枢分区">
          <button type="button" class="seg-btn ${mainTab === 'draft' ? 'is-active' : ''}" data-pub-main="draft">多端草稿与评论</button>
          <button type="button" class="seg-btn ${mainTab === 'netdisk' ? 'is-active' : ''}" data-pub-main="netdisk">网盘拉新挂链</button>
          <button type="button" class="seg-btn ${mainTab === 'zhihu' ? 'is-active' : ''}" data-pub-main="zhihu">知乎防漏单</button>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${relayOnline > 0
            ? `<span class="badge badge-ok" title="已检测到在线的《禾杨星桥》浏览器扩展窗口">
                <span class="relay-status-dot is-on"></span>
                <span>星桥在线 ${relayOnline} 窗</span>
              </span>`
            : `<button type="button" class="badge badge-warn relay-warn-btn" id="pub-open-relay-guide-top" title="点击查看 3 步安装《禾杨星桥》扩展指引">
                <span class="relay-status-dot is-off"></span>
                <span>星桥未连接 · 查看安装指引</span>
              </button>`}
          <span class="badge badge-ok">
            ${iconSvg('shield', 11)}
            <span>仅存草稿护号</span>
          </span>
        </div>
      </div>

      ${mainTab === 'draft'
        ? renderDraftAndCommentsTab(relayOnline)
        : mainTab === 'netdisk'
          ? renderNetdiskTab()
          : renderZhihuTab()}
    </div>

    <!-- 高定磨砂 Modal：粘贴导入真实评论 -->
    <div class="press-modal-overlay ${store.commentModalOpen ? 'is-open' : ''}" id="cmt-modal-overlay" aria-hidden="${store.commentModalOpen ? 'false' : 'true'}">
      <div class="press-modal" role="dialog" aria-modal="true" aria-labelledby="cmt-modal-title" style="width:min(520px, 100%);">
        <header class="press-modal-head">
          <div>
            <h3 class="card-title" id="cmt-modal-title">粘贴导入真实评论</h3>
            <p class="card-desc">每行一条，支持「用户名：评论内容」格式，导入后自动识别高意向线索</p>
          </div>
          <button type="button" class="ghost-icon-btn" id="cmt-modal-close-btn" aria-label="关闭弹窗">${iconSvg('close', 14)}</button>
        </header>
        <div class="press-modal-body">
          <div class="section-stack" style="gap:12px;">
            <div class="field">
              <label class="field-label" for="cmt-platform-sel">来源平台</label>
              <select id="cmt-platform-sel" class="select">
                <option value="douyin" ${store.commentImportPlatform === 'douyin' ? 'selected' : ''}>抖音</option>
                <option value="xiaohongshu" ${store.commentImportPlatform === 'xiaohongshu' ? 'selected' : ''}>小红书</option>
                <option value="zhihu" ${store.commentImportPlatform === 'zhihu' ? 'selected' : ''}>知乎</option>
                <option value="bilibili" ${store.commentImportPlatform === 'bilibili' ? 'selected' : ''}>B站</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="cmt-raw-input">真实评论内容（每行一条）</label>
              <textarea
                id="cmt-raw-input"
                class="textarea"
                rows="6"
                placeholder="例如：&#10;设计师小李：博主求这个整理包的夸克搜词！&#10;创业者老周：这套工具开源免费吗？想了解一下定制合作"
              >${esc(store.commentRawInput)}</textarea>
            </div>
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;">
              <button type="button" class="btn btn-ghost btn-sm" id="cmt-modal-cancel-btn">取消</button>
              <button type="button" class="btn btn-primary btn-sm" id="cmt-import-btn">导入并自动打分</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 高定磨砂 Modal：3 步安装《禾杨星桥》浏览器扩展指引 -->
    <div class="press-modal-overlay ${store.relayGuideModalOpen ? 'is-open' : ''}" id="relay-guide-modal-overlay" aria-hidden="${store.relayGuideModalOpen ? 'false' : 'true'}">
      <div class="press-modal" role="dialog" aria-modal="true" aria-labelledby="relay-guide-title" style="width:min(540px, 100%);">
        <header class="press-modal-head">
          <div>
            <h3 class="card-title" id="relay-guide-title">3 步安装《禾杨星桥》浏览器草稿助手</h3>
            <p class="card-desc">零账号密码托管 · 仅帮你把图文填入网页草稿箱，绝不代点发布按钮</p>
          </div>
          <button type="button" class="ghost-icon-btn" id="relay-guide-close-btn" aria-label="关闭弹窗">${iconSvg('close', 14)}</button>
        </header>
        <div class="press-modal-body">
          <div class="section-stack" style="gap:10px;">
            <div class="clean-list">
              <div class="clean-list-row" style="align-items:flex-start;">
                <span class="badge badge-bronze" style="flex-shrink:0;">第 1 步</span>
                <div style="flex:1;min-width:0;">
                  <div class="clean-list-title">打开浏览器扩展管理页并启用开发者模式</div>
                  <div class="clean-list-sub">在 Edge 地址栏打开 <strong>edge://extensions</strong>（或 Chrome 打开 <strong>chrome://extensions</strong>），打开「开发人员模式」开关。</div>
                </div>
              </div>
              <div class="clean-list-row" style="align-items:flex-start;">
                <span class="badge badge-bronze" style="flex-shrink:0;">第 2 步</span>
                <div style="flex:1;min-width:0;">
                  <div class="clean-list-title">加载已解压的扩展文件夹</div>
                  <div class="clean-list-sub">点击「加载已解压的扩展程序」，选中本工坊目录下的 <strong>${esc(extDirHint)}</strong> 文件夹完成安装。</div>
                </div>
              </div>
              <div class="clean-list-row" style="align-items:flex-start;">
                <span class="badge badge-bronze" style="flex-shrink:0;">第 3 步</span>
                <div style="flex:1;min-width:0;">
                  <div class="clean-list-title">保持创作后台登录，自动认领草稿队列</div>
                  <div class="clean-list-sub">安装后扩展图标亮绿灯即代表连线成功；你刚才入队的草稿会自动认领预填，也可在「设置 → 账号与站点」给不同号绑定独立窗口。</div>
                </div>
              </div>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;border-top:1px solid var(--border);">
              <button type="button" class="btn btn-ghost btn-sm" id="relay-guide-goto-tools-btn">去设置查看星桥与插件状态 →</button>
              <button type="button" class="btn btn-primary btn-sm" id="relay-guide-ok-btn">我知道了</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `

  bindPublishEvents(host, ctx, mainTab)
}

function renderDraftAndCommentsTab(relayOnline) {
  const ed = store.draftEditor
  const isDouyin = ed.platform === 'douyin'
  const preflight = ed.preflight
  const variants = preflight?.platform_variants || null
  const activeVarPlat =
    variants && variants[ed.activeVariantPlatform]
      ? ed.activeVariantPlatform
      : variants && variants[ed.platform]
        ? ed.platform
        : 'xiaohongshu'
  const activeVariant = variants?.[activeVarPlat] || null
  const hasPreflightToken = Boolean(preflight?.preview_gate_token)
  const jobs = store.publishJobs || []
  const leads = store.commentLeads || []
  const leftTab = ['editor', 'variants', 'jobs'].includes(store.publishSub) ? store.publishSub : 'editor'

  return `
    <div class="split-asymmetric">
      <!-- 左栏：3 页签一屏紧凑多平台草稿台 -->
      <article class="card">
        <div class="card-head" style="align-items:center;margin-bottom:10px;">
          <div class="seg-control seg-control-sm" role="tablist" aria-label="草稿台子视角">
            <button type="button" class="seg-btn ${leftTab === 'editor' ? 'is-active' : ''}" data-pub-sub="editor">编稿与多图</button>
            <button type="button" class="seg-btn ${leftTab === 'variants' ? 'is-active' : ''}" data-pub-sub="variants">
              5 平台改写预览${hasPreflightToken ? ' · 就绪' : ''}
            </button>
            <button type="button" class="seg-btn ${leftTab === 'jobs' ? 'is-active' : ''}" data-pub-sub="jobs">近期记录 (${jobs.length})</button>
          </div>
          <span class="badge ${relayOnline > 0 ? 'badge-ok' : 'badge-warn'}">
            ${relayOnline > 0 ? `星桥在线 ${relayOnline} 窗` : '星桥未连接'}
          </span>
        </div>

        ${leftTab === 'editor'
          ? renderEditorPane(ed, isDouyin, hasPreflightToken)
          : leftTab === 'variants'
            ? renderVariantsPane(ed, preflight, activeVarPlat, activeVariant, relayOnline)
            : renderJobsPane(jobs)}
      </article>

      <!-- 右栏：高意向评论收割台 -->
      <article class="card">
        <div class="card-head" style="align-items:center;margin-bottom:10px;">
          <div>
            <h3 class="card-title">高意向评论收割台</h3>
            <p class="card-desc">识别求资源/问工具/商单线索，AI 定制 3 版防折叠回复</p>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn btn-primary btn-xs" id="cmt-open-modal-btn">
              <span class="btn-icon">${iconSvg('plus', 12)}</span>
              <span>导入评论</span>
            </button>
            <button type="button" class="btn btn-ghost btn-xs" id="cmt-sample-btn">样例</button>
          </div>
        </div>

        ${leads.length > 0
          ? `<div class="section-stack scroll-pane scroll-pane-leads-v5" style="gap:9px;">
              ${leads
                .slice(0, 14)
                .map(
                  (lead) => `
                  <div class="comment-lead-card" data-lead-id="${esc(lead.id)}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                      <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                        <strong style="font-size:12.5px;">${esc(lead.author_name || '热心网友')}</strong>
                        <span class="badge" style="height:19px;">${esc(platformLabel(lead.platform))}</span>
                        ${(lead.intent_tags || [])
                          .slice(0, 2)
                          .map((t) => `<span class="badge badge-bronze" style="height:19px;">${esc(intentTagLabel(t))}</span>`)
                          .join('')}
                      </div>
                      <span class="badge ${lead.intent_score >= 60 ? 'badge-accent' : 'badge-ok'}" style="height:19px;">意向 ${lead.intent_score}</span>
                    </div>

                    <div style="font-size:12.5px;line-height:1.5;color:var(--ink-primary);">「${esc(lead.comment_text)}」</div>

                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <span class="subtle-text" style="font-size:11px;">${lead.ai_model ? `已由 ${esc(lead.ai_model)} 定制` : '点右侧生成 3 版口语回复'}</span>
                      <button type="button" class="btn btn-soft btn-xs" data-gen-reply="${esc(lead.id)}">AI 定制回复</button>
                    </div>

                    ${Array.isArray(lead.reply_drafts) && lead.reply_drafts.length > 0
                      ? `<div class="section-stack" style="gap:5px;">
                          ${lead.reply_drafts
                            .slice(0, 3)
                            .map(
                              (r, rIdx) => `
                              <div class="reply-option-row">
                                <span style="flex:1;">${esc(r)}</span>
                                <button type="button" class="btn btn-ghost btn-xs" data-copy-reply="${esc(lead.id)}" data-reply-idx="${rIdx}">复制</button>
                              </div>`,
                            )
                            .join('')}
                        </div>`
                      : ''}
                  </div>`,
                )
                .join('')}
            </div>`
          : `<div class="empty-state" style="min-height:360px;justify-content:center;">
              <div class="empty-state-title">暂无待处理评论线索</div>
              <div class="empty-state-desc">点右上角「+ 导入评论」粘贴真实评论打分，或点「样例」快速试跑 AI 定制安全回复。</div>
              <div style="display:flex;gap:8px;">
                <button type="button" class="btn btn-primary btn-sm" id="cmt-empty-open-btn">粘贴导入真实评论</button>
                <button type="button" class="btn btn-secondary btn-sm" id="cmt-empty-sample-btn">载入体验样例</button>
              </div>
            </div>`}
      </article>
    </div>
  `
}

function renderAccountSelectorRow(platform, selectId) {
  const matched = getAccountsForPlatform(platform)
  const selectedId = resolveSelectedAccountIdForPlatform(platform)
  if (matched.length === 0) {
    return `
      <div class="pub-account-row">
        <span class="subtle-text" style="font-size:11.5px;">投递账号：当前【${esc(platformLabel(platform))}】尚未绑定真实账号（将默认路由）</span>
        <button type="button" class="btn btn-ghost btn-xs" data-goto-acc-settings="1">去绑定账号 →</button>
      </div>
    `
  }
  return `
    <div class="pub-account-row">
      <label class="field-label" for="${esc(selectId)}" style="margin:0;white-space:nowrap;">投递账号（防串号）</label>
      <select id="${esc(selectId)}" class="select select-compact pub-account-sel" data-pub-acc-select="1">
        <option value="">默认窗口（不指定账号）</option>
        ${matched
          .map(
            (a) =>
              `<option value="${esc(a.id)}" ${selectedId === a.id ? 'selected' : ''}>${esc(formatAccountOptionLabel(a))}</option>`,
          )
          .join('')}
      </select>
    </div>
  `
}

function renderEditorPane(ed, isDouyin, hasPreflightToken) {
  const imgs = Array.isArray(ed.imagesBase64) ? ed.imagesBase64 : []
  const metas = Array.isArray(ed.imagesMeta) ? ed.imagesMeta : []

  return `
    <div class="section-stack" style="gap:9px;">
      <!-- 目标渠道药丸 -->
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <div class="platform-pills" id="pub-platform-pills">
          ${DRAFT_PLATFORMS.map(
            (p) => `
            <button type="button" class="platform-pill ${ed.platform === p.id ? 'is-active' : ''}" data-pub-platform="${p.id}">
              ${esc(p.label)}
            </button>`,
          ).join('')}
        </div>
      </div>

      ${renderAccountSelectorRow(ed.platform, 'pub-account-sel')}

      ${isDouyin
        ? `<div class="callout-banner is-warn" style="padding:7px 10px;font-size:11.5px;">
            <strong>抖音主号保护分流：</strong>抖音不通过浏览器插件自动预填，完成 AI 预检后走官方工具或一键复制口播 + 口令包安全发布。
          </div>`
        : ''}

      <!-- 多张套图预览槽（支持 1~6 张，可单张移除或继续本地添图） -->
      <div class="attachment-strip attachment-multi-strip">
        ${imgs.length > 0
          ? `
            <div class="attach-thumbs-row">
              ${imgs
                .map(
                  (src, idx) => `
                  <div class="attach-thumb-item" title="${esc(metas[idx] || `附图 ${idx + 1}`)}">
                    <img class="attachment-thumb" src="${esc(src)}" alt="附图 ${idx + 1}" />
                    <span class="attach-thumb-idx">${idx + 1}</span>
                    <button type="button" class="attach-thumb-del" data-remove-img="${idx}" aria-label="移除第 ${idx + 1} 张附图">×</button>
                  </div>`,
                )
                .join('')}
              ${imgs.length < MAX_ATTACH_IMAGES
                ? `<label class="attach-add-tile" title="继续追加本地图片（最多 ${MAX_ATTACH_IMAGES} 张）">
                    <span>+ 添图</span>
                    <input type="file" id="pub-upload-img" accept="image/png,image/jpeg,image/webp" multiple style="display:none;" />
                  </label>`
                : ''}
            </div>
            <div class="attach-multi-foot">
              <span class="subtle-text" style="font-size:11.5px;">共 <strong>${imgs.length}</strong>/${MAX_ATTACH_IMAGES} 张附图 · 推入草稿箱时整套带入</span>
              <button type="button" class="btn btn-ghost btn-xs" id="pub-clear-img-btn">清空全部附图</button>
            </div>
          `
          : `
            <div style="flex:1;min-width:150px;">
              <div class="clean-list-title">未附加封面套图（支持 1~6 张）</div>
              <div class="clean-list-sub">可在「制片」页勾选多张高清套图一键送来，或直接本地选图</div>
            </div>
            <label class="btn btn-ghost btn-xs" style="cursor:pointer;">
              <span>选择本地图片</span>
              <input type="file" id="pub-upload-img" accept="image/png,image/jpeg,image/webp" multiple style="display:none;" />
            </label>
          `}
      </div>

      <div class="field">
        <label class="field-label" for="pub-title">内容标题</label>
        <input id="pub-title" class="input input-compact" value="${esc(ed.title)}" placeholder="输入核心标题或悬念主题" />
      </div>

      <div class="field">
        <label class="field-label" for="pub-body">核心要点与正文</label>
        <textarea id="pub-body" class="textarea" rows="3" style="min-height:66px;" placeholder="粘贴口播要点、干货步骤或推文正文，AI 会自动改写 5 平台原生语感">${esc(ed.body)}</textarea>
      </div>

      <div class="grid-2" style="gap:9px;">
        <div class="field">
          <label class="field-label" for="pub-tags">话题标签（逗号分隔）</label>
          <input id="pub-tags" class="input input-compact" value="${esc(ed.tagsText)}" placeholder="AI工具, 创作者, 效率" />
        </div>
        <div class="field">
          <label class="field-label" for="pub-pan">
            <span>网盘温和引导语</span>
            <button type="button" class="btn btn-ghost btn-xs" data-pub-main="netdisk" style="height:20px;padding:0 6px;font-size:10.5px;">挑大包配口令 →</button>
          </label>
          <input id="pub-pan" class="input input-compact" value="${esc(ed.panGuide)}" placeholder="如：夸克搜「效率合集」" />
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:2px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" id="pub-preflight-btn">
            <span class="btn-icon">${iconSvg('spark', 14)}</span>
            <span>AI 改写 5 平台语感并预检</span>
          </button>
          ${hasPreflightToken
            ? `<button type="button" class="btn btn-soft btn-sm" data-pub-sub="variants">去看 5 平台改写预览 →</button>`
            : ''}
        </div>
        <span id="pub-preflight-pill" class="badge ${hasPreflightToken ? 'badge-ok' : ''}">
          ${hasPreflightToken ? '预检已就绪' : '改稿后需重新预检'}
        </span>
      </div>
    </div>
  `
}

function renderVariantsPane(ed, preflight, activeVarPlat, activeVariant, relayOnline) {
  if (!preflight) {
    return `
      <div class="empty-state" style="min-height:360px;justify-content:center;">
        <div class="empty-state-title">还没有 5 平台改写预览</div>
        <div class="empty-state-desc">请先在「编稿与多图」填入标题和核心要点，点击「AI 改写 5 平台语感并预检」后将自动切到这里校验并精准入箱。</div>
        <button type="button" class="btn btn-primary btn-sm" data-pub-sub="editor">返回编稿与多图</button>
      </div>
    `
  }

  const variants = preflight.platform_variants || {}
  const varKeys = Object.keys(variants)
  const isAi = Boolean(preflight.variants_ai_generated ?? preflight.ai_generated)
  const pName = preflight.variants_provider_name || preflight.provider_name || ''
  const pModel = preflight.variants_model || preflight.model || ''
  const fbReason = preflight.variants_fallback_reason || preflight.fallback_reason || ''
  const aiMeta = isAi
    ? `AI 原生改写 · ${pName}${pModel ? ` · ${pModel}` : ''}`.trim()
    : `基础改写模板${fbReason ? `（${fbReason}）` : ''}`

  // 【P0 修复】彻底消灭 [object Object]：统一提取可读文案
  const warnings = (Array.isArray(preflight.warnings) ? preflight.warnings : [])
    .map(formatPreflightWarning)
    .filter(Boolean)

  const targetPlat = activeVarPlat || ed.platform || 'xiaohongshu'
  const isTargetDouyin = targetPlat === 'douyin'
  const imgsCount = (ed.imagesBase64 || []).length
  const lastRes = ed.lastDispatchResult
  const lastQueuedWithoutRelay = Boolean(lastRes && lastRes.queued_without_relay)

  return `
    <div class="section-stack" style="gap:9px;">
      <div class="variant-box">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <strong style="font-size:13px;">5 平台原生语感改写结果${imgsCount > 0 ? ` · 携 ${imgsCount} 张套图` : ''}</strong>
          <span class="badge ${isAi ? 'badge-accent' : 'badge-warn'}">${esc(aiMeta)}</span>
        </div>

        ${warnings.length > 0
          ? `<div class="callout-banner is-warn" style="padding:7px 10px;font-size:11.5px;">${warnings.map((w) => `• ${esc(w)}`).join('<br/>')}</div>`
          : ''}

        ${varKeys.length > 0
          ? `
            <div class="platform-pills">
              ${varKeys
                .map(
                  (k) => `
                  <button type="button" class="platform-pill ${targetPlat === k ? 'is-active' : ''}" data-variant-tab="${esc(k)}">
                    ${esc(platformLabel(k))}
                  </button>`,
                )
                .join('')}
            </div>

            ${renderAccountSelectorRow(targetPlat, 'pub-var-account-sel')}

            ${activeVariant
              ? `
                <div style="font-weight:700;font-size:13.5px;color:var(--ink-primary);">${esc(activeVariant.title || '')}</div>
                <div class="variant-body-pre">${esc(activeVariant.body || '')}</div>
                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
                  <span class="subtle-text" style="font-size:11.5px;">推荐标签：${esc((activeVariant.tags || []).join(' · '))}</span>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="btn btn-ghost btn-xs" id="pub-adopt-variant-btn">填入编辑区</button>
                    <button type="button" class="btn btn-ghost btn-xs" id="pub-copy-variant-btn">
                      <span class="btn-icon">${iconSvg('copy', 11)}</span>
                      <span>一键复制到剪贴板</span>
                    </button>
                  </div>
                </div>
              `
              : ''}
          `
          : ''}

        <!-- 安全入箱动作栏：精准发送当前 activeVarPlat 改写版，绝不误发旧原文！ -->
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border);">
          ${isTargetDouyin
            ? `
              <button type="button" class="btn btn-primary btn-sm" id="pub-dispatch-douyin-btn">
                <span class="btn-icon">${iconSvg('send', 13)}</span>
                <span>按当前【抖音】改写版预检入箱</span>
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="pub-copy-douyin-bundle-btn">
                <span class="btn-icon">${iconSvg('copy', 13)}</span>
                <span>一键复制抖音改写版口播包</span>
              </button>
            `
            : `
              <button type="button" class="btn btn-primary btn-sm" id="pub-dispatch-relay-btn">
                <span class="btn-icon">${iconSvg('send', 13)}</span>
                <span>按当前【${esc(platformLabel(targetPlat))}】改写版安全推草稿箱</span>
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="pub-copy-full-pack-btn">
                <span class="btn-icon">${iconSvg('copy', 13)}</span>
                <span>复制完整图文包</span>
              </button>
            `}
          <button type="button" class="btn btn-ghost btn-sm" data-pub-sub="editor">微调原文</button>
        </div>

        ${!isTargetDouyin && relayOnline === 0 && !lastQueuedWithoutRelay
          ? `<div class="subtle-text" style="font-size:11.5px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <span>提示：当前未检测到在线的《禾杨星桥》扩展窗口，推送将先安全入队待认领，也可直接点右侧「复制完整图文包」手动贴草稿。</span>
              <button type="button" class="btn btn-ghost btn-xs" id="pub-inline-relay-guide-btn">3 步安装指引</button>
            </div>`
          : ''}
      </div>

      ${lastRes
        ? lastQueuedWithoutRelay
          ? `<div class="callout-banner is-warn" style="padding:9px 11px;">
              <strong>草稿已安全入队，但当前《禾杨星桥》在线窗口为 0：</strong>网页草稿箱尚未自动填入。你可以立即复制完整图文包手动粘贴，或 30 秒装好星桥扩展自动认领队列！
              <div style="margin-top:8px;display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                <button type="button" class="btn btn-primary btn-xs" id="pub-copy-queued-pack-btn">
                  <span class="btn-icon">${iconSvg('copy', 11)}</span>
                  <span>一键复制完整图文包手动贴草稿</span>
                </button>
                <button type="button" class="btn btn-secondary btn-xs" id="pub-open-relay-guide-btn">查看 3 步安装星桥扩展指引</button>
              </div>
            </div>`
          : `<div class="callout-banner is-ok" style="padding:9px 11px;">
              <strong>最近入箱回执：</strong>${esc(lastRes.message || '已安全落草稿箱')}
              ${lastRes.douyin_handoff?.cli_command
                ? `<div style="margin-top:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 9px;border-radius:7px;background:var(--bg-surface);border:1px solid var(--border);">
                    <span style="font-family:var(--font-mono);font-size:11.5px;word-break:break-all;">${esc(lastRes.douyin_handoff.cli_command)}</span>
                    <button type="button" class="btn btn-ghost btn-xs" id="pub-copy-cli-cmd-btn">复制命令</button>
                  </div>`
                : ''}
            </div>`
        : ''}
    </div>
  `
}

function renderJobsPane(jobs) {
  if (!jobs.length) {
    return `
      <div class="empty-state" style="min-height:360px;justify-content:center;">
        <div class="empty-state-title">还没有草稿入箱记录</div>
        <div class="empty-state-desc">完成「编稿与多图」预检并安全推送草稿箱后，所有幂等档案都会在这里清晰留痕。</div>
        <button type="button" class="btn btn-primary btn-sm" data-pub-sub="editor">去编稿</button>
      </div>
    `
  }

  return `
    <div class="clean-list scroll-pane scroll-pane-leads-v5">
      ${jobs
        .slice(0, 20)
        .map(
          (j) => `
          <div class="clean-list-row">
            <div style="min-width:0;flex:1;">
              <div class="clean-list-title">${esc(j.title)}</div>
              <div class="clean-list-sub">${esc(platformLabel(j.platform))} · ${esc(fmtTime(j.created_at))}</div>
            </div>
            <span class="badge badge-ok">草稿已存</span>
          </div>`,
        )
        .join('')}
    </div>
  `
}

/* ==================== 子页签 2：网盘拉新挂链（归位自原制片页） ==================== */
function renderNetdiskTab() {
  const report = store.netdisk || { pan_workbench: {}, recommended_packages: [], summary: {}, attributions: [] }
  const pan = report.pan_workbench || {}
  const allPkgs = report.recommended_packages || []
  const pkgs = store.netdiskLargeOnly ? allPkgs.filter((p) => p.is_large_pack) : allPkgs
  const visiblePkgs = pkgs.length > 0 ? pkgs : allPkgs
  const summary = report.summary || {}
  const guide = store.netdiskGuide
  const attributions = report.attributions || []
  const selectedPkg = store.netdiskSelectedPkg || visiblePkgs[0] || null
  const rightTab = store.netdiskRightTab === 'ledger' ? 'ledger' : 'guide'

  return `
    <div class="section-stack" style="gap:11px;">
      <!-- 云盘连线与统计条 -->
      <section class="card toolbar-card">
        <div class="toolbar-group">
          <span class="badge ${pan.online ? 'badge-ok' : 'badge-bronze'}">${pan.online ? '本机云盘工坊已实时直连' : '离线演示合集模式'}</span>
          <span class="muted-text" style="font-size:12px;">
            精选合集 ${allPkgs.length} 个（≥10GB 高转存大包 ${report.large_pack_count || allPkgs.filter((p) => p.is_large_pack).length} 个）· 累计转存 ${summary.total_transfers || 0} 次 · 预估 ¥${Number(summary.estimated_revenue_cny || 0).toFixed(0)}
          </span>
        </div>
        <div class="toolbar-group">
          <label class="check-line">
            <input type="checkbox" id="nd-large-only" ${store.netdiskLargeOnly ? 'checked' : ''} />
            <span>仅看 ≥10GB 高转存大包</span>
          </label>
          <button type="button" class="btn btn-ghost btn-xs" id="nd-refresh-btn">
            <span class="btn-icon">${iconSvg('refresh', 12)}</span>
            <span>刷新合集</span>
          </button>
        </div>
      </section>

      <div class="grid-2">
        <!-- 左：定高内滚精选合集库 -->
        <article class="card">
          <div class="card-head">
            <div>
              <h3 class="card-title">高转存网盘合集库</h3>
              <p class="card-desc">自动剔除私密项，点选合集立即生成防屏蔽引导口令</p>
            </div>
            <span class="badge">${visiblePkgs.length} 包</span>
          </div>

          <div class="clean-list scroll-pane scroll-pane-md">
            ${visiblePkgs
              .map(
                (p, idx) => `
                <div class="clean-list-row" style="${selectedPkg?.id === p.id ? 'border-color:var(--accent);background:var(--accent-soft);' : ''}">
                  <div style="min-width:0;flex:1;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
                      <span class="clean-list-title">${esc(p.title)}</span>
                      <span class="badge ${p.is_large_pack ? 'badge-accent' : ''}">${esc(p.size_text)}</span>
                    </div>
                    <div class="clean-list-sub">${esc(p.summary || `内含 ${p.file_count || 0} 个文件`)}</div>
                  </div>
                  <button type="button" class="btn btn-soft btn-xs" data-pick-pkg="${idx}">配口令</button>
                </div>`,
              )
              .join('')}
          </div>
        </article>

        <!-- 右：单卡切换「生成防屏蔽口令 ⇄ 拉新收益记账」 -->
        <article class="card">
          <div class="card-head" style="align-items:center;">
            <div class="seg-control seg-control-sm" role="tablist" aria-label="口令与记账切换">
              <button type="button" class="seg-btn ${rightTab === 'guide' ? 'is-active' : ''}" data-nd-right="guide">生成防屏蔽口令</button>
              <button type="button" class="seg-btn ${rightTab === 'ledger' ? 'is-active' : ''}" data-nd-right="ledger">拉新收益记账 (${attributions.length})</button>
            </div>
            <span class="subtle-text" style="font-size:11.5px;">${rightTab === 'guide' ? '自动读取设置页落地页' : `累计 ¥${Number(summary.estimated_revenue_cny || 0).toFixed(1)}`}</span>
          </div>

          <div class="scroll-pane scroll-pane-md">
            ${rightTab === 'guide'
              ? `
                <form id="guide-form" class="section-stack" style="gap:9px;">
                  <div class="field">
                    <label class="field-label" for="gd-title">合集名称</label>
                    <input id="gd-title" class="input input-compact" value="${esc(selectedPkg?.title || '')}" placeholder="输入或从左侧点选网盘合集" />
                  </div>
                  <div class="grid-2" style="gap:9px;">
                    <div class="field">
                      <label class="field-label" for="gd-quark">夸克 3~5 字搜词</label>
                      <input id="gd-quark" class="input input-compact" placeholder="如：效率合集" maxlength="6" />
                    </div>
                    <div class="field">
                      <label class="field-label" for="gd-baidu">百度口令 / 备注</label>
                      <input id="gd-baidu" class="input input-compact" placeholder="如：禾杨精选包" maxlength="12" />
                    </div>
                  </div>
                  <button type="submit" class="btn btn-primary btn-sm">生成防屏蔽口令卡</button>
                </form>

                ${guide
                  ? `<div class="section-stack" style="margin-top:10px;gap:7px;">
                      <div class="clean-list-row">
                        <div style="min-width:0;flex:1;">
                          <div class="clean-list-title">夸克引导语</div>
                          <div class="clean-list-sub">${esc(guide.templates?.quark || '')}</div>
                        </div>
                        <button type="button" class="btn btn-ghost btn-xs" data-copy-guide="quark">复制</button>
                      </div>
                      <div class="clean-list-row">
                        <div style="min-width:0;flex:1;">
                          <div class="clean-list-title">落地页 / 聚合入口</div>
                          <div class="clean-list-sub">${esc(guide.templates?.so_portal || '')}</div>
                        </div>
                        <button type="button" class="btn btn-ghost btn-xs" data-copy-guide="so_portal">复制</button>
                      </div>
                      <div class="clean-list-row">
                        <div style="min-width:0;flex:1;">
                          <div class="clean-list-title">评论区防折叠安全回复</div>
                          <div class="clean-list-sub">${esc(guide.templates?.comment_safe_reply || '')}</div>
                        </div>
                        <button type="button" class="btn btn-ghost btn-xs" data-copy-guide="comment_safe_reply">复制</button>
                      </div>
                      <button type="button" class="btn btn-primary btn-sm" id="gd-to-draft-btn">
                        <span class="btn-icon">${iconSvg('send', 13)}</span>
                        <span>一键注入草稿引导语</span>
                      </button>
                    </div>`
                  : `<div class="callout-banner" style="margin-top:10px;">点左侧任意合集「配口令」或直接填表点击生成，生成后可一键注入当前「多端草稿」引导语！</div>`}
              `
              : `
                <form id="attr-form" class="section-stack" style="gap:9px;">
                  <div class="grid-2" style="gap:9px;">
                    <div class="field">
                      <label class="field-label" for="attr-platform">引流渠道平台</label>
                      <select id="attr-platform" class="select select-compact">
                        <option value="douyin">抖音</option>
                        <option value="bilibili">B站</option>
                        <option value="xiaohongshu">小红书</option>
                        <option value="zhihu">知乎</option>
                        <option value="xianyu">闲鱼</option>
                        <option value="qq_channel">QQ频道</option>
                      </select>
                    </div>
                    <div class="field">
                      <label class="field-label" for="attr-code">口令 / 引导词</label>
                      <input id="attr-code" class="input input-compact" value="${esc(guide?.quark_keyword || '')}" placeholder="如：效率合集" />
                    </div>
                  </div>
                  <div class="field">
                    <label class="field-label" for="attr-title">对应作品标题</label>
                    <input id="attr-title" class="input input-compact" value="${esc(selectedPkg?.title || '')}" placeholder="记录哪条内容带来的转存" />
                  </div>
                  <div class="grid-3" style="gap:8px;">
                    <div class="field">
                      <label class="field-label" for="attr-clicks">点击访问</label>
                      <input id="attr-clicks" type="number" min="0" class="input input-compact" value="120" />
                    </div>
                    <div class="field">
                      <label class="field-label" for="attr-transfers">新增转存</label>
                      <input id="attr-transfers" type="number" min="0" class="input input-compact" value="18" />
                    </div>
                    <div class="field">
                      <label class="field-label" for="attr-revenue">预估收益(元)</label>
                      <input id="attr-revenue" type="number" step="0.5" min="0" class="input input-compact" value="99" />
                    </div>
                  </div>
                  <button type="submit" class="btn btn-primary btn-sm">记一笔拉新转化</button>
                </form>

                ${attributions.length > 0
                  ? `<div class="clean-list" style="margin-top:10px;">
                      ${attributions
                        .slice(0, 8)
                        .map(
                          (r) => `
                          <div class="clean-list-row">
                            <div style="min-width:0;">
                              <div class="clean-list-title">${esc(r.content_title)}</div>
                              <div class="clean-list-sub">
                                <span class="badge" style="height:19px;margin-right:5px;">${esc(platformLabel(r.platform))}</span>
                                转存 ${r.transfers} 次 · 收益 ¥${Number(r.estimated_revenue_cny || 0).toFixed(1)}
                              </div>
                            </div>
                            <span class="subtle-text tabular-nums" style="font-size:11px;">${esc(fmtTime(r.recorded_at))}</span>
                          </div>`,
                        )
                        .join('')}
                    </div>`
                  : `<div class="callout-banner" style="margin-top:10px;">暂无转化记账，登记后会在「工作台」实时汇总网盘拉新收益。</div>`}
              `}
          </div>
        </article>
      </div>
    </div>
  `
}

/* ==================== 子页签 3：知乎防漏单（归位自原制片页） ==================== */
function renderZhihuTab() {
  const zhihu = store.zhihu || { maintenance_window: {}, jobs: [], pending_backfill_count: 0 }
  const mw = zhihu.maintenance_window || {}
  const inMaint = Boolean(mw.in_maintenance_window ?? mw.in_maintenance)
  const zhihuJobs = zhihu.jobs || []

  return `
    <div class="grid-2">
      <!-- 左栏：知乎真实维护窗与右豹 2 小时防漏单登记 -->
      <article class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">知乎发布维护时段 & 右豹回填登记</h3>
            <p class="card-desc">避开凌晨 00:00~07:00 低曝光维护窗，发后 2 小时内补填链接防漏佣</p>
          </div>
          <span class="badge ${inMaint ? 'badge-warn' : 'badge-ok'}">${inMaint ? '维护窗' : '可正常发布'}</span>
        </div>

        <div class="callout-banner ${inMaint ? 'is-warn' : 'is-ok'}" style="margin-bottom:14px;">
          上海时间 <strong>${esc(mw.shanghai_time || '--:--')}</strong>：${esc(mw.message || (inMaint ? '当前处于知乎凌晨维护时段，建议先入草稿箱，07:05 后再发布' : '当前处于知乎正常活跃发布窗口，可放心预检与发布'))}
        </div>

        <form id="youbao-form" class="section-stack" style="gap:11px;">
          <div class="field">
            <label class="field-label" for="yb-keyword">右豹推广关键词 / 盐言书名</label>
            <input id="yb-keyword" class="input" placeholder="例如：盐言热推词 / 合集搜词" />
          </div>
          <div class="field">
            <label class="field-label" for="yb-url">已发布知乎作品链接（选填，留空即开启 2h 倒计时提醒）</label>
            <input id="yb-url" class="input" placeholder="https://zhuanlan.zhihu.com/p/..." />
          </div>
          <button type="submit" class="btn btn-primary btn-sm" id="yb-submit-btn">登记右豹防漏单回填</button>
        </form>
      </article>

      <!-- 右栏：右豹回填进度台账 -->
      <article class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">右豹回填进度台账</h3>
            <p class="card-desc">待处理 ${zhihu.pending_backfill_count || 0} 篇 · 共记录 ${zhihuJobs.length} 条任务</p>
          </div>
          <span class="badge ${(zhihu.pending_backfill_count || 0) > 0 ? 'badge-warn' : 'badge-ok'}">
            ${(zhihu.pending_backfill_count || 0) > 0 ? `待回填 ${zhihu.pending_backfill_count}` : '已清零'}
          </span>
        </div>

        ${zhihuJobs.length > 0
          ? `<div class="clean-list scroll-pane scroll-pane-md">
              ${zhihuJobs
                .map(
                  (j) => `
                  <div class="clean-list-row">
                    <div style="min-width:0;">
                      <div class="clean-list-title">${esc(j.youbao_keyword || j.title)}</div>
                      <div class="clean-list-sub">
                        ${j.youbao_backfilled_at ? `已回填 · ${fmtTime(j.youbao_backfilled_at)}` : `回填截止：${fmtTime(j.youbao_deadline_at)}`}
                        ${j.external_url ? ` · ${esc(j.external_url.slice(0, 34))}` : ''}
                      </div>
                    </div>
                    <span class="badge ${j.youbao_backfilled_at ? 'badge-ok' : 'badge-warn'}">${j.youbao_backfilled_at ? '已回填' : '待回填'}</span>
                  </div>`,
                )
                .join('')}
            </div>`
          : `<div class="empty-state" style="min-height:260px;justify-content:center;">
              <div class="empty-state-title">暂无右豹回填任务</div>
              <div class="empty-state-desc">发完知乎短故事或网盘图文后，在左侧填一下关键词与链接，系统自动盯住 2 小时结算倒计时。</div>
            </div>`}
      </article>
    </div>
  `
}

function bindPublishEvents(host, ctx, mainTab) {
  const ed = store.draftEditor
  const rerender = () => {
    renderPublishView(host, ctx)
    ctx.enhanceMotion?.()
  }

  // 顶部 3 子页签切换
  host.querySelectorAll('[data-pub-main]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.pubMain
      if (!['draft', 'netdisk', 'zhihu'].includes(next)) return
      store.publishMainTab = next
      syncUrlState()
      rerender()
    })
  })

  // 星桥 3 步安装指引 Modal
  const openRelayGuide = () => {
    store.relayGuideModalOpen = true
    rerender()
  }
  const closeRelayGuide = () => {
    store.relayGuideModalOpen = false
    rerender()
  }
  document.getElementById('pub-open-relay-guide-top')?.addEventListener('click', openRelayGuide)
  document.getElementById('pub-open-relay-guide-btn')?.addEventListener('click', openRelayGuide)
  document.getElementById('pub-inline-relay-guide-btn')?.addEventListener('click', openRelayGuide)
  document.getElementById('relay-guide-close-btn')?.addEventListener('click', closeRelayGuide)
  document.getElementById('relay-guide-ok-btn')?.addEventListener('click', closeRelayGuide)
  document.getElementById('relay-guide-modal-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'relay-guide-modal-overlay') closeRelayGuide()
  })
  document.getElementById('relay-guide-goto-tools-btn')?.addEventListener('click', () => {
    store.relayGuideModalOpen = false
    store.settingsSub = 'tools'
    syncUrlState()
    ctx.navigateTab('settings')
  })

  if (mainTab === 'netdisk') {
    bindNetdiskEvents(host, ctx, rerender)
    return
  }
  if (mainTab === 'zhihu') {
    bindZhihuEvents(host, ctx, rerender)
    return
  }

  /* ==================== 多端草稿与评论事件 ==================== */
  host.querySelectorAll('[data-pub-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.publishSub = btn.dataset.pubSub
      syncUrlState()
      rerender()
    })
  })

  host.querySelectorAll('[data-goto-acc-settings]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.settingsSub = 'site'
      syncUrlState()
      ctx.navigateTab('settings')
    })
  })

  host.querySelectorAll('[data-pub-acc-select]').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      ed.accountId = e.target.value
    })
  })

  const invalidatePreflightLocally = () => {
    if (!ed.preflight) return
    clearStalePreflight()
    const pill = document.getElementById('pub-preflight-pill')
    if (pill) {
      pill.className = 'badge badge-warn'
      pill.textContent = '内容已改动，请重新预检'
    }
  }

  document.getElementById('pub-title')?.addEventListener('input', (e) => {
    ed.title = e.target.value
    invalidatePreflightLocally()
  })
  document.getElementById('pub-body')?.addEventListener('input', (e) => {
    ed.body = e.target.value
    invalidatePreflightLocally()
  })
  document.getElementById('pub-tags')?.addEventListener('input', (e) => {
    ed.tagsText = e.target.value
    invalidatePreflightLocally()
  })
  document.getElementById('pub-pan')?.addEventListener('input', (e) => {
    ed.panGuide = e.target.value
    invalidatePreflightLocally()
  })

  host.querySelectorAll('[data-pub-platform]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.pubPlatform
      if (next === ed.platform) return
      ed.platform = next
      ed.activeVariantPlatform = next
      ed.accountId = resolveSelectedAccountIdForPlatform(next)
      clearStalePreflight()
      rerender()
    })
  })

  // 多图槽单张移除 & 清空 & 多选追加
  host.querySelectorAll('[data-remove-img]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removeImg)
      if (!Number.isInteger(idx) || idx < 0) return
      ed.imagesBase64.splice(idx, 1)
      if (Array.isArray(ed.imagesMeta)) ed.imagesMeta.splice(idx, 1)
      if (ed.imagesBase64.length === 0) ed.attachmentLabel = ''
      rerender()
    })
  })

  document.getElementById('pub-clear-img-btn')?.addEventListener('click', () => {
    ed.imagesBase64 = []
    ed.imagesMeta = []
    ed.attachmentLabel = ''
    rerender()
  })

  document.getElementById('pub-upload-img')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    const remain = Math.max(0, MAX_ATTACH_IMAGES - (ed.imagesBase64 || []).length)
    const slice = files.slice(0, remain)
    if (!slice.length) {
      showToast(`最多附加 ${MAX_ATTACH_IMAGES} 张套图`, 'warn')
      return
    }
    const readOne = (f) =>
      new Promise((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(typeof reader.result === 'string' ? { dataUrl: reader.result, name: f.name } : null)
        reader.onerror = () => resolve(null)
        reader.readAsDataURL(f)
      })
    const results = (await Promise.all(slice.map(readOne))).filter(Boolean)
    if (results.length > 0) {
      if (!Array.isArray(ed.imagesBase64)) ed.imagesBase64 = []
      if (!Array.isArray(ed.imagesMeta)) ed.imagesMeta = []
      for (const r of results) {
        ed.imagesBase64.push(r.dataUrl)
        ed.imagesMeta.push(`本地附图 · ${r.name}`)
      }
      ed.attachmentLabel = `共 ${ed.imagesBase64.length} 张附图`
      showToast(`已附加 ${results.length} 张本地图片`, 'ok')
      rerender()
    }
  })

  document.getElementById('pub-preflight-btn')?.addEventListener('click', async () => {
    if (!ed.title.trim() && !ed.body.trim()) {
      showToast('请先填写内容标题或核心正文', 'warn')
      return
    }
    const btn = document.getElementById('pub-preflight-btn')
    if (btn) {
      btn.disabled = true
      btn.innerHTML = '<span>主模型正在改写 5 平台语感…</span>'
    }
    try {
      const res = await api.preflightPublish({
        platform: ed.platform,
        title: ed.title.trim() || ed.body.trim().slice(0, 26),
        body: ed.body.trim(),
        tags: parseTags(ed.tagsText),
        pan_guide: ed.panGuide.trim(),
        include_variants: true,
        use_ai: true,
      })
      ed.preflight = res.preflight
      ed.activeVariantPlatform = res.preflight?.platform_variants?.[ed.platform] ? ed.platform : 'xiaohongshu'
      ed.lastDispatchResult = null
      store.publishSub = 'variants'
      syncUrlState()
      showToast(res.preflight?.ai_generated ? '已完成 AI 5 平台原生语感改写，可直接校验入箱' : '已完成多平台文案预检', 'ok')
      rerender()
    } catch (err) {
      showToast(`预检改写失败：${err.message}`, 'danger')
      if (btn) {
        btn.disabled = false
        btn.innerHTML = `<span class="btn-icon">${iconSvg('spark', 14)}</span><span>AI 改写 5 平台语感并预检</span>`
      }
    }
  })

  host.querySelectorAll('[data-variant-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPlat = btn.dataset.variantTab
      ed.activeVariantPlatform = nextPlat
      ed.accountId = resolveSelectedAccountIdForPlatform(nextPlat)
      rerender()
    })
  })

  const getActiveVariantBundle = () => {
    const variants = ed.preflight?.platform_variants || {}
    const plat = variants[ed.activeVariantPlatform]
      ? ed.activeVariantPlatform
      : variants[ed.platform]
        ? ed.platform
        : 'xiaohongshu'
    const v = variants[plat] || null
    const title = String(v?.title || ed.title || '').trim()
    const body = String(v?.body || ed.body || '').trim()
    const tags = Array.isArray(v?.tags) && v.tags.length > 0 ? v.tags : parseTags(ed.tagsText)
    return { platform: plat, title, body, tags, panGuide: ed.panGuide.trim() }
  }

  document.getElementById('pub-adopt-variant-btn')?.addEventListener('click', () => {
    const bundle = getActiveVariantBundle()
    ed.platform = bundle.platform
    ed.title = bundle.title || ed.title
    ed.body = bundle.body || ed.body
    if (bundle.tags.length > 0) {
      ed.tagsText = bundle.tags.join(', ')
    }
    store.publishSub = 'editor'
    syncUrlState()
    rerender()
    showToast(`已将【${platformLabel(bundle.platform)}】改写版填入编辑区`, 'ok')
  })

  document.getElementById('pub-copy-variant-btn')?.addEventListener('click', () => {
    const bundle = getActiveVariantBundle()
    copyText(buildCopyPackText(bundle), `已复制【${platformLabel(bundle.platform)}】改写版到剪贴板`)
  })

  document.getElementById('pub-copy-full-pack-btn')?.addEventListener('click', () => {
    const bundle = getActiveVariantBundle()
    copyText(buildCopyPackText(bundle), `已复制【${platformLabel(bundle.platform)}】完整图文包`)
  })

  document.getElementById('pub-copy-queued-pack-btn')?.addEventListener('click', () => {
    const pack = ed.lastDispatchResult?.copy_pack || buildCopyPackText(getActiveVariantBundle())
    copyText(pack, '已复制完整图文包，可直接粘贴到平台草稿箱')
  })

  // 【P0 修复】精准按当前查看的改写版平台与内容推草稿箱（带 account_id 防串号 + 0 在线明确分流提示）
  document.getElementById('pub-dispatch-relay-btn')?.addEventListener('click', async () => {
    if (!ed.preflight?.preview_gate_token) {
      showToast('请先完成「AI 改写 5 平台语感并预检」', 'warn')
      return
    }
    const bundle = getActiveVariantBundle()
    const accountId = resolveSelectedAccountIdForPlatform(bundle.platform)
    const btn = document.getElementById('pub-dispatch-relay-btn')
    if (btn) {
      btn.disabled = true
      btn.textContent = `正在推送【${platformLabel(bundle.platform)}】改写版…`
    }
    try {
      // 推送前顺手刷新一次星桥在线窗口数，杜绝假成功黑洞
      const relayRes = await api.getRelayClients().catch(() => store.relayClients)
      if (relayRes) store.relayClients = relayRes
      const onlineWindows = Number(relayRes?.online_count ?? getRelayOnlineCount())

      const payload = {
        platform: bundle.platform,
        mode: 'preview_gate',
        preview_gate_token: ed.preflight.preview_gate_token,
        push_to_relay: true,
        title: bundle.title,
        body: bundle.body,
        tags: bundle.tags,
        images_base64: ed.imagesBase64 || [],
        media: ed.imagesBase64 || [],
        pan_guide: bundle.panGuide,
      }
      if (accountId) payload.account_id = accountId

      const res = await api.dispatchPublish(payload)
      const jobsRes = await api.listPublishJobs()
      store.publishJobs = jobsRes.jobs || []

      const queuedWithoutRelay = onlineWindows === 0
      ed.lastDispatchResult = {
        ...res,
        queued_without_relay: queuedWithoutRelay,
        copy_pack: buildCopyPackText(bundle),
      }

      if (queuedWithoutRelay) {
        showToast('已安全入队，但当前未检测到在线星桥窗口，可一键复制手动贴草稿或装好扩展自动认领', 'warn', 4800)
      } else {
        showToast(
          `已按【${platformLabel(bundle.platform)}】改写版携 ${ed.imagesBase64?.length || 0} 张图安全推入星桥草稿箱`,
          'ok',
        )
      }
      rerender()
    } catch (err) {
      showToast(`推送草稿失败：${err.message}`, 'danger')
      rerender()
    }
  })

  document.getElementById('pub-dispatch-douyin-btn')?.addEventListener('click', async () => {
    if (!ed.preflight?.preview_gate_token) {
      showToast('请先完成「AI 改写 5 平台语感并预检」', 'warn')
      return
    }
    const bundle = getActiveVariantBundle()
    const accountId = resolveSelectedAccountIdForPlatform('douyin')
    try {
      const payload = {
        platform: 'douyin',
        mode: 'preview_gate',
        preview_gate_token: ed.preflight.preview_gate_token,
        push_to_relay: false,
        title: bundle.title,
        body: bundle.body,
        tags: bundle.tags,
        images_base64: ed.imagesBase64 || [],
        pan_guide: bundle.panGuide,
      }
      if (accountId) payload.account_id = accountId

      const res = await api.dispatchPublish(payload)
      ed.lastDispatchResult = {
        ...res,
        queued_without_relay: false,
        copy_pack: res.douyin_handoff?.copy_pack || buildCopyPackText(bundle),
      }
      const jobsRes = await api.listPublishJobs()
      store.publishJobs = jobsRes.jobs || []
      showToast(res.message || '抖音改写版草稿档案已保存（不走浏览器插件护号）', 'ok')
      rerender()
    } catch (err) {
      showToast(`抖音入箱失败：${err.message}`, 'danger')
    }
  })

  document.getElementById('pub-copy-douyin-bundle-btn')?.addEventListener('click', () => {
    const pack = ed.lastDispatchResult?.douyin_handoff?.copy_pack || buildCopyPackText(getActiveVariantBundle())
    copyText(pack, '已复制抖音改写版口播 + 置顶引导口令包')
  })

  document.getElementById('pub-copy-cli-cmd-btn')?.addEventListener('click', () => {
    const cmd = ed.lastDispatchResult?.douyin_handoff?.cli_command
    if (cmd) copyText(cmd, '已复制抖音官方草稿命令')
  })

  /* -------- 右栏与评论粘贴导入 Modal -------- */
  const openCmtModal = () => {
    store.commentModalOpen = true
    rerender()
    setTimeout(() => document.getElementById('cmt-raw-input')?.focus(), 80)
  }
  const closeCmtModal = () => {
    store.commentModalOpen = false
    rerender()
  }

  document.getElementById('cmt-open-modal-btn')?.addEventListener('click', openCmtModal)
  document.getElementById('cmt-empty-open-btn')?.addEventListener('click', openCmtModal)
  document.getElementById('cmt-modal-close-btn')?.addEventListener('click', closeCmtModal)
  document.getElementById('cmt-modal-cancel-btn')?.addEventListener('click', closeCmtModal)
  document.getElementById('cmt-modal-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'cmt-modal-overlay') closeCmtModal()
  })

  document.getElementById('cmt-raw-input')?.addEventListener('input', (e) => {
    store.commentRawInput = e.target.value
  })
  document.getElementById('cmt-platform-sel')?.addEventListener('change', (e) => {
    store.commentImportPlatform = e.target.value
  })

  document.getElementById('cmt-import-btn')?.addEventListener('click', async () => {
    const raw = String(store.commentRawInput || '').trim()
    if (!raw) {
      showToast('请先粘贴至少一条真实评论', 'warn')
      return
    }
    try {
      const res = await api.syncComments({ raw_text: raw, platform: store.commentImportPlatform })
      store.commentRawInput = ''
      store.commentModalOpen = false
      const leadsRes = await api.listCommentLeads(0)
      store.commentLeads = leadsRes.leads || []
      showToast(`已导入 ${res.synced_count} 条评论，识别高意向 ${res.high_intent_count} 条`, 'ok')
      rerender()
    } catch (err) {
      showToast(`评论导入失败：${err.message}`, 'danger')
    }
  })

  const loadSampleComments = async () => {
    try {
      const res = await api.syncComments({ use_sample: true })
      const leadsRes = await api.listCommentLeads(0)
      store.commentLeads = leadsRes.leads || []
      showToast(`已载入 ${res.synced_count} 条体验样例评论`, 'ok')
      rerender()
    } catch (err) {
      showToast(`载入样例失败：${err.message}`, 'danger')
    }
  }
  document.getElementById('cmt-sample-btn')?.addEventListener('click', loadSampleComments)
  document.getElementById('cmt-empty-sample-btn')?.addEventListener('click', loadSampleComments)

  host.querySelectorAll('[data-gen-reply]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const leadId = btn.dataset.genReply
      btn.disabled = true
      btn.textContent = 'AI 定制中…'
      try {
        const res = await api.generateCommentReply(leadId, {})
        const idx = store.commentLeads.findIndex((l) => l.id === leadId)
        if (idx >= 0 && res.lead) {
          store.commentLeads[idx] = {
            ...res.lead,
            ai_model: res.provider_name ? `${res.provider_name} · ${res.model || ''}` : res.model || '',
          }
        }
        showToast('已生成 3 版不重复口语安全回复', 'ok')
        rerender()
      } catch (err) {
        showToast(`生成回复失败：${err.message}`, 'danger')
        btn.disabled = false
        btn.textContent = 'AI 定制回复'
      }
    })
  })

  host.querySelectorAll('[data-copy-reply]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lead = store.commentLeads.find((l) => l.id === btn.dataset.copyReply)
      const text = lead?.reply_drafts?.[Number(btn.dataset.replyIdx)]
      if (text) copyText(text, '已复制安全回复草稿')
    })
  })
}

function bindNetdiskEvents(host, ctx, rerender) {
  const report = store.netdisk || { recommended_packages: [] }
  const allPkgs = report.recommended_packages || []
  const pkgs = store.netdiskLargeOnly ? allPkgs.filter((p) => p.is_large_pack) : allPkgs
  const visiblePkgs = pkgs.length > 0 ? pkgs : allPkgs

  host.querySelectorAll('[data-nd-right]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.netdiskRightTab = btn.dataset.ndRight
      rerender()
    })
  })

  document.getElementById('nd-large-only')?.addEventListener('change', (e) => {
    store.netdiskLargeOnly = e.target.checked
    rerender()
  })

  document.getElementById('nd-refresh-btn')?.addEventListener('click', async () => {
    try {
      store.netdisk = await api.getNetdiskReport()
      showToast('已刷新云盘合集与转存数据', 'ok')
      rerender()
    } catch (err) {
      showToast(`刷新失败：${err.message}`, 'danger')
    }
  })

  host.querySelectorAll('[data-pick-pkg]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pkg = visiblePkgs[Number(btn.dataset.pickPkg)]
      if (!pkg) return
      store.netdiskSelectedPkg = pkg
      store.netdiskRightTab = 'guide'
      try {
        const res = await api.generateSafeGuide({
          package_id: pkg.id,
          package_title: pkg.title,
        })
        store.netdiskGuide = res.guide
        showToast(`已生成「${pkg.title.slice(0, 14)}」防屏蔽引导口令`, 'ok')
        rerender()
      } catch (err) {
        showToast(`生成口令失败：${err.message}`, 'danger')
      }
    })
  })

  document.getElementById('guide-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const title = String(document.getElementById('gd-title')?.value || '').trim()
    const quark = String(document.getElementById('gd-quark')?.value || '').trim()
    const baidu = String(document.getElementById('gd-baidu')?.value || '').trim()
    try {
      const res = await api.generateSafeGuide({
        package_id: store.netdiskSelectedPkg?.id || '',
        package_title: title || '精选高转存合集',
        quark_keyword: quark,
        baidu_code: baidu,
      })
      store.netdiskGuide = res.guide
      showToast('防屏蔽引导口令已更新', 'ok')
      rerender()
    } catch (err) {
      showToast(`生成失败：${err.message}`, 'danger')
    }
  })

  host.querySelectorAll('[data-copy-guide]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.copyGuide
      const text = store.netdiskGuide?.templates?.[key]
      if (text) copyText(text, '已复制防屏蔽引导话术')
    })
  })

  document.getElementById('gd-to-draft-btn')?.addEventListener('click', () => {
    const g = store.netdiskGuide
    if (!g) return
    store.draftEditor.panGuide = g.templates?.quark || `夸克搜「${g.quark_keyword}」`
    if (!store.draftEditor.title) store.draftEditor.title = g.package_title || ''
    store.publishMainTab = 'draft'
    store.publishSub = 'editor'
    clearStalePreflight()
    syncUrlState()
    showToast('已将防屏蔽口令一键注入草稿引导语', 'ok')
    rerender()
  })

  document.getElementById('attr-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    try {
      await api.recordAttribution({
        platform: document.getElementById('attr-platform')?.value || 'douyin',
        content_title: String(document.getElementById('attr-title')?.value || '').trim() || '网盘拉新引流内容',
        pan_package_id: store.netdiskSelectedPkg?.id || '',
        pan_package_title: store.netdiskSelectedPkg?.title || '',
        guide_code: String(document.getElementById('attr-code')?.value || '').trim(),
        clicks: Number(document.getElementById('attr-clicks')?.value || 0),
        transfers: Number(document.getElementById('attr-transfers')?.value || 0),
        estimated_revenue_cny: Number(document.getElementById('attr-revenue')?.value || 0),
      })
      store.netdisk = await api.getNetdiskReport()
      showToast('已记录一笔网盘拉新转化账目', 'ok')
      rerender()
    } catch (err) {
      showToast(`记账失败：${err.message}`, 'danger')
    }
  })
}

function bindZhihuEvents(host, ctx, rerender) {
  document.getElementById('youbao-form')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const keyword = String(document.getElementById('yb-keyword')?.value || '').trim()
    const workUrl = String(document.getElementById('yb-url')?.value || '').trim()
    if (!keyword) {
      showToast('请输入右豹推广关键词', 'warn')
      return
    }
    try {
      await api.recordYoubaoBackfill({ youbao_keyword: keyword, external_url: workUrl })
      store.zhihu = await api.listZhihuJobs()
      showToast(workUrl ? '右豹作品回填已登记完成' : '已开启右豹 2 小时防漏单倒计时', 'ok')
      rerender()
    } catch (err) {
      showToast(`登记失败：${err.message}`, 'danger')
    }
  })
}
