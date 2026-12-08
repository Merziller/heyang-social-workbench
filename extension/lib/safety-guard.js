/**
 * Heyang Relay MV3 (禾杨星桥插件) - Dual-Mode Hard Safety Guard
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Enforces fail-closed draft-only safety in public workbench mode (`social_draft_only`)
 * and dual explicit authorization in private multi-window pool mode (`matrix_pool`).
 */
(function initHeyangSafetyGuard(globalScope) {
  'use strict';

  const SERVER_MODES = Object.freeze({
    SOCIAL_DRAFT_ONLY: 'social_draft_only',
    MATRIX_POOL: 'matrix_pool',
  });

  const EXECUTION_MODES = Object.freeze({
    DRAFT_ONLY: 'draft_only',
    EXPERIMENTAL_SEMI_AUTO: 'experimental_semi_auto',
  });

  const SAFETY_CODES = Object.freeze({
    OK_DRAFT_ONLY: 'OK_DRAFT_ONLY',
    OK_MATRIX_SEMI_AUTO_CONFIRM: 'OK_MATRIX_SEMI_AUTO_CONFIRM',
    SAFETY_LOCK_DRAFT_ONLY: 'SAFETY_LOCK_DRAFT_ONLY',
    SAFETY_LOCK_DUAL_AUTH_REQUIRED: 'SAFETY_LOCK_DUAL_AUTH_REQUIRED',
    SAFETY_LOCK_LOOPBACK_ONLY: 'SAFETY_LOCK_LOOPBACK_ONLY',
    SAFETY_LOCK_WINDOW_MISMATCH: 'SAFETY_LOCK_WINDOW_MISMATCH',
  });

  const BANNER_MESSAGES = Object.freeze({
    DRAFT_READY: '禾杨星桥已预填完成，请主理人审核后手动 1 秒点击发布',
    MATRIX_CONFIRM_READY: '禾杨星桥（矩阵双授权态）已就绪确认流，请核对勾选后放行',
    SAFETY_BLOCKED: '安全阀门已拦截发布指令：当前处于公开草稿安全锁态',
  });

  const ALLOWED_DRAFT_ACTIONS = Object.freeze([
    'draft_only',
    'fill_draft',
    'fill_only',
    'save_draft',
    'prefill',
    'compose_draft',
  ]);

  const FORBIDDEN_PUBLISH_TOKENS = Object.freeze([
    'experimental_semi_auto',
    'semi_auto',
    'auto_publish',
    'publish_now',
    'publish_immediately',
    'publish',
    'immediate_publish',
    'force_publish',
    'submit_publish',
    'send_tweet',
    'post_now',
    'direct_publish',
  ]);

  const DRAFT_BUTTON_PATTERN = /存草稿|保存草稿|保存为草稿|暂存离开|存为草稿|仅存草稿|草稿箱|save\s*draft|keep\s*draft/i;
  const PUBLISH_BUTTON_PATTERN = /立即发布|发布笔记|发布文章|确认发布|立即投稿|发送推文|发表文章|群发|发布视频|立即发表|发表|发布|publish\s*now|publish|send\s*tweet|post\s*now|submit\s*video/i;
  const FORBIDDEN_TESTIDS = Object.freeze([
    'tweetbutton',
    'tweetbuttoninline',
    'publish-button',
    'publishbtn',
    'submit-publish',
    'send-post',
  ]);

  class SafetyLockError extends Error {
    constructor(code, message, details) {
      super(message || code);
      this.name = 'SafetyLockError';
      this.code = code || SAFETY_CODES.SAFETY_LOCK_DRAFT_ONLY;
      this.details = details || {};
    }
  }

  function validateLoopbackEndpoint(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      return Object.freeze({
        ok: false,
        url: '',
        port: 0,
        code: SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY,
        reason: 'Endpoint URL is empty',
      });
    }
    let parsed;
    try {
      parsed = new URL(rawUrl.trim());
    } catch (_err) {
      return Object.freeze({
        ok: false,
        url: '',
        port: 0,
        code: SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY,
        reason: 'Endpoint URL is malformed',
      });
    }
    if (parsed.protocol !== 'http:') {
      return Object.freeze({
        ok: false,
        url: '',
        port: 0,
        code: SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY,
        reason: 'Only http:// local loopback endpoints are permitted',
      });
    }
    const host = (parsed.hostname || '').toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') {
      return Object.freeze({
        ok: false,
        url: '',
        port: 0,
        code: SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY,
        reason: 'Non-loopback host rejected: ' + host,
      });
    }
    if (parsed.username || parsed.password) {
      return Object.freeze({
        ok: false,
        url: '',
        port: 0,
        code: SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY,
        reason: 'Credentials in endpoint URL are forbidden',
      });
    }
    const port = parsed.port ? Number(parsed.port) : 80;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return Object.freeze({
        ok: false,
        url: '',
        port: 0,
        code: SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY,
        reason: 'Invalid endpoint port',
      });
    }
    const normalized = parsed.protocol + '//' + host + ':' + port;
    return Object.freeze({
      ok: true,
      url: normalized,
      host,
      port,
      code: 'OK',
      reason: 'Valid loopback endpoint',
    });
  }

  function normalizeServerMode(rawMode, endpointUrl) {
    const endpointCheck = endpointUrl ? validateLoopbackEndpoint(endpointUrl) : null;
    // Public Heyang Social Workbench default port 43130 is unconditionally draft-only
    if (endpointCheck && endpointCheck.ok && endpointCheck.port === 43130) {
      return SERVER_MODES.SOCIAL_DRAFT_ONLY;
    }
    if (typeof rawMode === 'string' && rawMode.trim().toLowerCase() === SERVER_MODES.MATRIX_POOL) {
      return SERVER_MODES.MATRIX_POOL;
    }
    return SERVER_MODES.SOCIAL_DRAFT_ONLY;
  }

  function tokenImpliesPublish(value) {
    if (typeof value !== 'string') return false;
    const normalized = value.trim().toLowerCase();
    if (!normalized) return false;
    if (ALLOWED_DRAFT_ACTIONS.includes(normalized)) return false;
    for (let i = 0; i < FORBIDDEN_PUBLISH_TOKENS.length; i += 1) {
      const token = FORBIDDEN_PUBLISH_TOKENS[i];
      if (normalized === token || normalized.includes(token)) {
        return true;
      }
    }
    return false;
  }

  function isPublishIntentTask(task) {
    if (!task || typeof task !== 'object') return false;
    const payload = task.payload && typeof task.payload === 'object' ? task.payload : {};

    const booleanTraps = [
      task.auto_publish,
      task.publish_now,
      task.publish_immediately,
      task.click_publish,
      task.allow_publish,
      task.bypass_draft_lock,
      task.experimental_semi_auto,
      payload.auto_publish,
      payload.publish_now,
      payload.publish_immediately,
      payload.click_publish,
      payload.allow_publish,
      payload.bypass_draft_lock,
      payload.experimental_semi_auto,
    ];
    if (booleanTraps.some((flag) => flag === true || flag === 'true' || flag === 1)) {
      return true;
    }

    const stringCandidates = [
      task.action,
      task.mode,
      task.execution_mode,
      task.publish_mode,
      task.safety_lock,
      task.requested_mode,
      payload.action,
      payload.mode,
      payload.execution_mode,
      payload.publish_mode,
      payload.safety_lock,
    ];
    return stringCandidates.some((token) => tokenImpliesPublish(token));
  }

  function extractElementSignals(el) {
    if (!el || typeof el !== 'object') {
      return { text: '', testId: '', attrBundle: '' };
    }
    const readAttr = (name) => {
      if (typeof el.getAttribute === 'function') {
        return String(el.getAttribute(name) || '');
      }
      if (el.attributes && typeof el.attributes[name] === 'string') {
        return el.attributes[name];
      }
      return '';
    };
    const text = String(el.innerText || el.textContent || el.value || '').trim();
    const testId = readAttr('data-testid').trim().toLowerCase();
    const ariaLabel = readAttr('aria-label').trim();
    const title = readAttr('title').trim();
    const id = String(el.id || readAttr('id') || '').trim();
    const className = typeof el.className === 'string' ? el.className : '';
    const attrBundle = [text, ariaLabel, title, testId, id, className].join(' ').trim();
    return { text, testId, ariaLabel, title, id, className, attrBundle };
  }

  function isDraftButtonElement(el) {
    const signals = extractElementSignals(el);
    return DRAFT_BUTTON_PATTERN.test(signals.text) ||
      DRAFT_BUTTON_PATTERN.test(signals.ariaLabel || '') ||
      DRAFT_BUTTON_PATTERN.test(signals.title || '');
  }

  function isPublishButtonElement(el) {
    const signals = extractElementSignals(el);
    if (!signals.attrBundle) return false;
    // Explicit draft buttons are safe unless they carry a forbidden publish testid
    if (FORBIDDEN_TESTIDS.includes(signals.testId)) {
      return true;
    }
    if (isDraftButtonElement(el)) {
      return false;
    }
    if (
      PUBLISH_BUTTON_PATTERN.test(signals.text) ||
      PUBLISH_BUTTON_PATTERN.test(signals.ariaLabel || '') ||
      PUBLISH_BUTTON_PATTERN.test(signals.title || '')
    ) {
      return true;
    }
    // Check common platform publish-only selectors/ids
    if (/\b(js_send|publish-btn|publishbtn|submit-add)\b/i.test(signals.id + ' ' + signals.className)) {
      return true;
    }
    // Exact English 'Post' or 'Tweet' button text
    if (/^(post|tweet|send|publish)$/i.test(signals.text)) {
      return true;
    }
    return false;
  }

  function evaluateTaskSafety(context) {
    const ctx = context && typeof context === 'object' ? context : {};
    const endpointCheck = validateLoopbackEndpoint(ctx.endpointUrl || 'http://127.0.0.1:43130');
    if (!endpointCheck.ok) {
      return Object.freeze({
        allowed: false,
        code: SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY,
        ackStatus: 'failed',
        serverMode: SERVER_MODES.SOCIAL_DRAFT_ONLY,
        effectiveMode: EXECUTION_MODES.DRAFT_ONLY,
        canClickDraft: false,
        canClickPublish: false,
        canPerformConfirmFlow: false,
        reason: endpointCheck.reason,
        bannerText: BANNER_MESSAGES.SAFETY_BLOCKED,
      });
    }

    const serverMode = normalizeServerMode(ctx.serverMode, endpointCheck.url);
    const task = ctx.task && typeof ctx.task === 'object' ? ctx.task : {};

    // Strict window_id isolation in multi-window pool (and whenever task targets a specific window)
    if (task.window_id && ctx.windowId && String(task.window_id) !== String(ctx.windowId)) {
      return Object.freeze({
        allowed: false,
        code: SAFETY_CODES.SAFETY_LOCK_WINDOW_MISMATCH,
        ackStatus: 'failed',
        serverMode,
        effectiveMode: EXECUTION_MODES.DRAFT_ONLY,
        canClickDraft: false,
        canClickPublish: false,
        canPerformConfirmFlow: false,
        reason: 'Task window_id (' + task.window_id + ') does not match current window (' + ctx.windowId + ')',
        bannerText: BANNER_MESSAGES.SAFETY_BLOCKED,
      });
    }

    const requestsPublishOrSemiAuto = isPublishIntentTask(task);

    // Mode 1: Public Heyang Social Workbench (`social_draft_only`) - HARD UNBYPASSABLE LOCK
    if (serverMode === SERVER_MODES.SOCIAL_DRAFT_ONLY) {
      if (requestsPublishOrSemiAuto) {
        return Object.freeze({
          allowed: false,
          code: SAFETY_CODES.SAFETY_LOCK_DRAFT_ONLY,
          ackStatus: 'failed',
          serverMode: SERVER_MODES.SOCIAL_DRAFT_ONLY,
          effectiveMode: EXECUTION_MODES.DRAFT_ONLY,
          canClickDraft: false,
          canClickPublish: false,
          canPerformConfirmFlow: false,
          reason: 'Rejected non-draft instruction in social_draft_only mode',
          bannerText: BANNER_MESSAGES.SAFETY_BLOCKED,
        });
      }
      return Object.freeze({
        allowed: true,
        code: SAFETY_CODES.OK_DRAFT_ONLY,
        ackStatus: 'completed',
        serverMode: SERVER_MODES.SOCIAL_DRAFT_ONLY,
        effectiveMode: EXECUTION_MODES.DRAFT_ONLY,
        canClickDraft: true,
        canClickPublish: false,
        canPerformConfirmFlow: false,
        reason: 'Public social_draft_only mode: prefill and draft save only',
        bannerText: BANNER_MESSAGES.DRAFT_READY,
      });
    }

    // Mode 2: Private Nexus Matrix (`matrix_pool`) - Default draft_only, dual opt-in required for confirm flow
    if (requestsPublishOrSemiAuto) {
      const localApproved = ctx.localSemiAutoOptIn === true;
      const serverApproved = ctx.serverSemiAutoAuthorized === true;
      const taskExplicitlyAuthorized =
        task.execution_mode === EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO ||
        task.mode === EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO ||
        task.action === EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO;

      if (!localApproved || !serverApproved || !taskExplicitlyAuthorized) {
        return Object.freeze({
          allowed: false,
          code: SAFETY_CODES.SAFETY_LOCK_DUAL_AUTH_REQUIRED,
          ackStatus: 'failed',
          serverMode: SERVER_MODES.MATRIX_POOL,
          effectiveMode: EXECUTION_MODES.DRAFT_ONLY,
          canClickDraft: false,
          canClickPublish: false,
          canPerformConfirmFlow: false,
          reason: 'matrix_pool experimental_semi_auto requires BOTH local window opt-in AND explicit server authorization',
          bannerText: BANNER_MESSAGES.SAFETY_BLOCKED,
        });
      }

      return Object.freeze({
        allowed: true,
        code: SAFETY_CODES.OK_MATRIX_SEMI_AUTO_CONFIRM,
        ackStatus: 'completed',
        serverMode: SERVER_MODES.MATRIX_POOL,
        effectiveMode: EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO,
        canClickDraft: true,
        canClickPublish: false,
        canPerformConfirmFlow: true,
        reason: 'Dual explicit authorization verified for matrix_pool confirmation flow',
        bannerText: BANNER_MESSAGES.MATRIX_CONFIRM_READY,
      });
    }

    return Object.freeze({
      allowed: true,
      code: SAFETY_CODES.OK_DRAFT_ONLY,
      ackStatus: 'completed',
      serverMode: SERVER_MODES.MATRIX_POOL,
      effectiveMode: EXECUTION_MODES.DRAFT_ONLY,
      canClickDraft: true,
      canClickPublish: false,
      canPerformConfirmFlow: false,
      reason: 'matrix_pool default draft_only mode',
      bannerText: BANNER_MESSAGES.DRAFT_READY,
    });
  }

  function assertSafeClick(el, decision, options) {
    const opts = options && typeof options === 'object' ? options : {};
    if (!decision || decision.allowed !== true) {
      throw new SafetyLockError(
        (decision && decision.code) || SAFETY_CODES.SAFETY_LOCK_DRAFT_ONLY,
        'Click blocked: safety decision did not authorize execution'
      );
    }
    if (!el) {
      return { ok: false, reason: 'ELEMENT_NOT_FOUND' };
    }
    if (isPublishButtonElement(el)) {
      // Even in experimental_semi_auto, bare publish clicks are never allowed;
      // only explicit confirmation-checkbox / confirm-step elements are allowed.
      throw new SafetyLockError(
        SAFETY_CODES.SAFETY_LOCK_DRAFT_ONLY,
        'Hard safety lock blocked click on publish-like element',
        extractElementSignals(el)
      );
    }
    if (opts.kind === 'confirm_flow' && decision.canPerformConfirmFlow !== true) {
      throw new SafetyLockError(
        SAFETY_CODES.SAFETY_LOCK_DUAL_AUTH_REQUIRED,
        'Confirmation flow element click requires dual explicit authorization'
      );
    }
    if (opts.kind === 'draft' && decision.canClickDraft !== true) {
      throw new SafetyLockError(
        SAFETY_CODES.SAFETY_LOCK_DRAFT_ONLY,
        'Draft click not permitted by current safety decision'
      );
    }
    return { ok: true };
  }

  function safeClickElement(el, decision, options) {
    const check = assertSafeClick(el, decision, options);
    if (!check.ok) {
      return { clicked: false, reason: check.reason };
    }
    if (typeof el.click === 'function') {
      el.click();
      return { clicked: true, reason: 'CLICKED' };
    }
    if (typeof el.dispatchEvent === 'function' && typeof MouseEvent === 'function') {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return { clicked: true, reason: 'DISPATCHED_CLICK' };
    }
    return { clicked: false, reason: 'UNCLICKABLE_ELEMENT' };
  }

  const api = Object.freeze({
    SERVER_MODES,
    EXECUTION_MODES,
    SAFETY_CODES,
    BANNER_MESSAGES,
    ALLOWED_DRAFT_ACTIONS,
    FORBIDDEN_PUBLISH_TOKENS,
    SafetyLockError,
    validateLoopbackEndpoint,
    normalizeServerMode,
    isPublishIntentTask,
    isDraftButtonElement,
    isPublishButtonElement,
    evaluateTaskSafety,
    assertSafeClick,
    safeClickElement,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.SafetyGuard = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
