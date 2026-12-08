/**
 * Heyang Relay MV3 (禾杨星桥插件) - Standardized Local Relay Protocol Client
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Aligns HTTP bridge contract across Heyang Social CLI Workbench (:43130)
 * and Nexus Matrix (:47800):
 *   POST /api/relay/register
 *   GET  /api/relay/poll?client_id=...&window_id=...
 *   POST /api/relay/ack
 */
(function initHeyangProtocol(globalScope) {
  'use strict';

  const SafetyGuard =
    (globalScope.HeyangRelay && globalScope.HeyangRelay.SafetyGuard) ||
    (typeof require === 'function' ? require('./safety-guard.js') : null);

  if (!SafetyGuard) {
    throw new Error('HeyangRelay.SafetyGuard must be loaded before protocol.js');
  }

  const EXT_VERSION = '1.0.0';

  const DEFAULT_ENDPOINTS = Object.freeze({
    SOCIAL: 'http://127.0.0.1:43130',
    MATRIX: 'http://127.0.0.1:47800',
  });

  const SUPPORTED_PLATFORMS = Object.freeze([
    'xiaohongshu',
    'zhihu',
    'wechat_mp',
    'x_twitter',
    'bilibili',
  ]);

  const DEFAULT_PLATFORM_URLS = Object.freeze({
    xiaohongshu: 'https://creator.xiaohongshu.com/publish/publish?from=tab_switch&target=image',
    rednote: 'https://www.rednote.com/',
    zhihu: 'https://zhuanlan.zhihu.com/write',
    wechat_mp: 'https://mp.weixin.qq.com/',
    x_twitter: 'https://x.com/compose/post',
    x: 'https://x.com/compose/post',
    bilibili: 'https://member.bilibili.com/platform/upload/video/frame',
  });

  function normalizePlatform(rawPlatform, fallbackUrl) {
    const raw = String(rawPlatform || '').trim().toLowerCase();
    if (raw) {
      if (['xiaohongshu', 'xhs', 'rednote', 'redbook', '小红书'].includes(raw)) {
        return 'xiaohongshu';
      }
      if (['zhihu', 'zhihu_article', 'zhihu_creator', '知乎'].includes(raw)) {
        return 'zhihu';
      }
      if (['wechat_mp', 'wechat', 'wxmp', 'mp', 'weixin', '公众号', '微信公众号'].includes(raw)) {
        return 'wechat_mp';
      }
      if (['x_twitter', 'x', 'twitter', 'tweet'].includes(raw)) {
        return 'x_twitter';
      }
      if (['bilibili', 'bili', 'b站', 'bstation'].includes(raw)) {
        return 'bilibili';
      }
    }
    const urlStr = String(fallbackUrl || '').toLowerCase();
    if (urlStr.includes('xiaohongshu.com') || urlStr.includes('rednote.com')) return 'xiaohongshu';
    if (urlStr.includes('zhihu.com')) return 'zhihu';
    if (urlStr.includes('mp.weixin.qq.com')) return 'wechat_mp';
    if (urlStr.includes('x.com') || urlStr.includes('twitter.com')) return 'x_twitter';
    if (urlStr.includes('member.bilibili.com') || urlStr.includes('bilibili.com')) return 'bilibili';
    return 'unknown';
  }

  function generateStableId(prefix) {
    const tag = String(prefix || 'hr').replace(/[^a-z0-9_-]/gi, '');
    if (globalScope.crypto && typeof globalScope.crypto.randomUUID === 'function') {
      return tag + '_' + globalScope.crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    }
    const rnd = Math.random().toString(36).slice(2, 10);
    const ts = Date.now().toString(36);
    return tag + '_' + ts + rnd;
  }

  function buildRegisterPayload(identity) {
    const id = identity && typeof identity === 'object' ? identity : {};
    const hints = Array.isArray(id.platform_hints) && id.platform_hints.length > 0
      ? id.platform_hints.map((p) => String(p))
      : SUPPORTED_PLATFORMS.slice();

    const rawHint = String(id.mode_hint || SafetyGuard.EXECUTION_MODES.DRAFT_ONLY).trim();
    const modeHint = rawHint === SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO
      ? SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO
      : SafetyGuard.EXECUTION_MODES.DRAFT_ONLY;

    return {
      client_id: String(id.client_id || generateStableId('cli')),
      window_id: String(id.window_id || generateStableId('win')),
      account_id: String(id.account_id || ''),
      platform_hints: hints,
      ext_version: String(id.ext_version || EXT_VERSION),
      mode_hint: modeHint,
    };
  }

  function buildPollUrl(endpointUrl, identity) {
    const check = SafetyGuard.validateLoopbackEndpoint(endpointUrl);
    if (!check.ok) {
      throw new SafetyGuard.SafetyLockError(check.code, check.reason);
    }
    const id = identity && typeof identity === 'object' ? identity : {};
    const params = new URLSearchParams();
    params.set('client_id', String(id.client_id || ''));
    params.set('window_id', String(id.window_id || ''));
    return check.url + '/api/relay/poll?' + params.toString();
  }

  function buildAckPayload(ackInput) {
    const src = ackInput && typeof ackInput === 'object' ? ackInput : {};
    return {
      client_id: String(src.client_id || ''),
      window_id: String(src.window_id || ''),
      task_id: String(src.task_id || ''),
      status: String(src.status || 'completed'),
      message: String(src.message || ''),
      diagnostics: src.diagnostics && typeof src.diagnostics === 'object'
        ? src.diagnostics
        : {},
    };
  }

  function unwrapEnvelope(raw) {
    if (!raw || typeof raw !== 'object') return {};
    if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) {
      return Object.assign({}, raw, raw.data);
    }
    return raw;
  }

  function normalizeRegisterResponse(raw, endpointUrl) {
    const body = unwrapEnvelope(raw);
    const clientObj = body.client && typeof body.client === 'object' ? body.client : {};
    const rawServerMode =
      body.server_mode ||
      body.serverMode ||
      clientObj.server_mode ||
      (body.mode === 'matrix_pool' ? 'matrix_pool' : 'social_draft_only');

    const serverMode = SafetyGuard.normalizeServerMode(rawServerMode, endpointUrl);
    const rawAllowedModes = Array.isArray(body.allowed_modes) ? body.allowed_modes : [];
    const clientMode = String(
      body.effective_mode ||
      body.execution_mode ||
      body.window_mode ||
      clientObj.mode ||
      clientObj.execution_mode ||
      SafetyGuard.EXECUTION_MODES.DRAFT_ONLY
    ).toLowerCase();

    const serverSemiAutoAuthorized =
      serverMode === SafetyGuard.SERVER_MODES.MATRIX_POOL && (
        body.server_semi_auto_authorized === true ||
        body.allow_experimental_semi_auto === true ||
        body.experimental_semi_auto === true ||
        clientMode === SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO ||
        clientObj.experimental_semi_auto === true ||
        (rawAllowedModes.includes(SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO) &&
          clientMode === SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO)
      );

    const pollMs = Number(
      body.poll_interval_ms ||
      body.heartbeat_interval_ms ||
      body.pollIntervalMs ||
      3000
    );
    return {
      ok: body.ok !== false,
      server_mode: serverMode,
      safety_lock: serverMode === SafetyGuard.SERVER_MODES.SOCIAL_DRAFT_ONLY
        ? SafetyGuard.EXECUTION_MODES.DRAFT_ONLY
        : (serverSemiAutoAuthorized
          ? SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO
          : SafetyGuard.EXECUTION_MODES.DRAFT_ONLY),
      server_semi_auto_authorized: serverSemiAutoAuthorized,
      poll_interval_ms: Number.isFinite(pollMs) && pollMs >= 1000 && pollMs <= 60000 ? pollMs : 3000,
      client_id: String(body.client_id || clientObj.client_id || ''),
      window_id: String(body.window_id || clientObj.window_id || ''),
      server_version: String(body.server_version || body.version || ''),
      message: String(body.message || 'registered'),
      raw: body,
    };
  }

  function normalizeTask(rawTask) {
    if (!rawTask || typeof rawTask !== 'object') return null;
    const taskId = rawTask.task_id || rawTask.id || rawTask.job_id;
    if (!taskId) return null;

    const rawPayload = rawTask.payload && typeof rawTask.payload === 'object' ? rawTask.payload : {};
    const rawExtra = rawTask.extra && typeof rawTask.extra === 'object' ? rawTask.extra : {};
    const targetUrl = String(
      rawTask.target_url || rawPayload.target_url || rawExtra.target_url || rawTask.url || rawPayload.url || ''
    ).trim();
    const platform = normalizePlatform(rawTask.platform || rawPayload.platform, targetUrl);

    const rawTags = rawPayload.tags || rawPayload.topics || rawPayload.hashtags || rawTask.tags || rawExtra.tags || [];
    const tags = Array.isArray(rawTags)
      ? rawTags.map((t) => String(t || '').trim().replace(/^#/, '')).filter(Boolean)
      : (typeof rawTags === 'string'
        ? rawTags.split(/[\s,，#]+/).map((t) => t.trim()).filter(Boolean)
        : []);

    const rawImages =
      rawPayload.images ||
      rawPayload.images_base64 ||
      rawTask.images ||
      rawTask.images_base64 ||
      rawExtra.images ||
      rawExtra.images_base64 ||
      [];
    const images = Array.isArray(rawImages) ? rawImages.filter(Boolean) : [];

    const resolvedUrl = targetUrl ||
      (String(rawTask.platform || '').toLowerCase() === 'rednote'
        ? DEFAULT_PLATFORM_URLS.rednote
        : (DEFAULT_PLATFORM_URLS[platform] || ''));

    const normalizedContent = String(
      rawPayload.content ?? rawPayload.body ?? rawPayload.text ?? rawTask.content ?? rawTask.body ?? ''
    );

    return {
      task_id: String(taskId),
      window_id: rawTask.window_id ? String(rawTask.window_id) : '',
      account_id: rawTask.account_id ? String(rawTask.account_id) : '',
      platform,
      target_url: resolvedUrl,
      action: String(rawTask.action || rawPayload.action || rawExtra.action || 'fill_draft'),
      mode: String(rawTask.mode || rawTask.execution_mode || rawPayload.mode || 'draft_only'),
      execution_mode: String(rawTask.execution_mode || rawTask.mode || 'draft_only'),
      safety_lock: String(rawTask.safety_lock || 'draft_only'),
      auto_publish: rawTask.auto_publish === true || rawPayload.auto_publish === true,
      publish_now: rawTask.publish_now === true || rawPayload.publish_now === true,
      click_publish: rawTask.click_publish === true || rawPayload.click_publish === true,
      payload: {
        title: String(rawPayload.title ?? rawTask.title ?? ''),
        content: normalizedContent,
        body: normalizedContent,
        summary: String(rawPayload.summary ?? rawPayload.digest ?? rawTask.summary ?? rawExtra.summary ?? ''),
        author: String(rawPayload.author ?? rawTask.author ?? rawExtra.author ?? ''),
        category: String(rawPayload.category ?? rawTask.category ?? rawExtra.category ?? ''),
        tags,
        images,
        media_urls: Array.isArray(rawTask.media_urls) ? rawTask.media_urls : (Array.isArray(rawPayload.media_urls) ? rawPayload.media_urls : []),
        save_draft: rawPayload.save_draft !== false && rawTask.save_draft !== false && rawExtra.save_draft !== false,
        auto_open_tab: rawPayload.auto_open_tab !== false && rawTask.auto_open_tab !== false && rawExtra.auto_open_tab !== false,
        confirm_checkboxes: Array.isArray(rawPayload.confirm_checkboxes)
          ? rawPayload.confirm_checkboxes
          : (Array.isArray(rawExtra.confirm_checkboxes) ? rawExtra.confirm_checkboxes : []),
      },
      raw: rawTask,
    };
  }

  function normalizePollResponse(raw) {
    if (!raw || typeof raw !== 'object') {
      return { ok: true, tasks: [], server_mode: null };
    }
    const body = unwrapEnvelope(raw);
    const list = [];
    if (Array.isArray(body.tasks)) {
      for (let i = 0; i < body.tasks.length; i += 1) {
        const t = normalizeTask(body.tasks[i]);
        if (t) list.push(t);
      }
    }
    if (body.task && typeof body.task === 'object') {
      const t = normalizeTask(body.task);
      if (t && !list.some((x) => x.task_id === t.task_id)) list.push(t);
    }
    if (body.job && typeof body.job === 'object') {
      const t = normalizeTask(body.job);
      if (t && !list.some((x) => x.task_id === t.task_id)) list.push(t);
    }
    return {
      ok: body.ok !== false,
      tasks: list,
      server_mode: body.server_mode || null,
      execution_mode: body.execution_mode || null,
      safety_lock: body.safety_lock || null,
      raw: body,
    };
  }

  class RelayClient {
    constructor(options) {
      const opts = options && typeof options === 'object' ? options : {};
      this.endpointUrl = opts.endpointUrl || DEFAULT_ENDPOINTS.SOCIAL;
      this.timeoutMs = Number(opts.timeoutMs || 5000);
      this.fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalScope) : null);
    }

    setEndpoint(endpointUrl) {
      const check = SafetyGuard.validateLoopbackEndpoint(endpointUrl);
      if (!check.ok) {
        throw new SafetyGuard.SafetyLockError(check.code, check.reason);
      }
      this.endpointUrl = check.url;
      return this.endpointUrl;
    }

    async _requestJson(method, url, bodyObj) {
      const check = SafetyGuard.validateLoopbackEndpoint(url);
      if (!check.ok) {
        throw new SafetyGuard.SafetyLockError(check.code, check.reason);
      }
      if (!this.fetchImpl) {
        throw new Error('No fetch implementation available');
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller
        ? setTimeout(() => controller.abort(), this.timeoutMs)
        : null;

      try {
        const init = {
          method,
          headers: {
            Accept: 'application/json',
          },
          signal: controller ? controller.signal : undefined,
        };
        if (bodyObj !== undefined) {
          init.headers['Content-Type'] = 'application/json';
          init.body = JSON.stringify(bodyObj);
        }
        const res = await this.fetchImpl(url, init);
        const status = res.status;
        if (status === 204) {
          return { status, ok: true, json: {} };
        }
        const text = await res.text();
        let json = {};
        if (text) {
          try {
            json = JSON.parse(text);
          } catch (_e) {
            json = { raw_text: text };
          }
        }
        if (!res.ok) {
          const err = new Error('HTTP ' + status + ': ' + (json.message || json.error || text || 'request failed'));
          err.status = status;
          err.payload = json;
          throw err;
        }
        return { status, ok: true, json };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    async register(identity) {
      const check = SafetyGuard.validateLoopbackEndpoint(this.endpointUrl);
      if (!check.ok) {
        throw new SafetyGuard.SafetyLockError(check.code, check.reason);
      }
      const payload = buildRegisterPayload(identity);
      const started = Date.now();
      const resp = await this._requestJson('POST', check.url + '/api/relay/register', payload);
      const normalized = normalizeRegisterResponse(resp.json, check.url);
      normalized.latency_ms = Date.now() - started;
      return normalized;
    }

    async poll(identity) {
      const pollUrl = buildPollUrl(this.endpointUrl, identity);
      const resp = await this._requestJson('GET', pollUrl);
      return normalizePollResponse(resp.json);
    }

    async ack(ackInput) {
      const check = SafetyGuard.validateLoopbackEndpoint(this.endpointUrl);
      if (!check.ok) {
        throw new SafetyGuard.SafetyLockError(check.code, check.reason);
      }
      const payload = buildAckPayload(ackInput);
      const resp = await this._requestJson('POST', check.url + '/api/relay/ack', payload);
      return {
        ok: resp.ok,
        status: resp.status,
        data: resp.json,
        payload,
      };
    }
  }

  const api = Object.freeze({
    EXT_VERSION,
    DEFAULT_ENDPOINTS,
    SUPPORTED_PLATFORMS,
    DEFAULT_PLATFORM_URLS,
    normalizePlatform,
    generateStableId,
    buildRegisterPayload,
    buildPollUrl,
    buildAckPayload,
    normalizeRegisterResponse,
    normalizeTask,
    normalizePollResponse,
    RelayClient,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Protocol = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
