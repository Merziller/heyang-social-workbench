/**
 * Heyang Relay MV3 (禾杨星桥插件) - Content Script Bridge & Non-Intrusive Status Banner
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 */
(function initHeyangContentBridge(globalScope) {
  'use strict';

  const SafetyGuard =
    (globalScope.HeyangRelay && globalScope.HeyangRelay.SafetyGuard) ||
    (typeof require === 'function' ? require('../lib/safety-guard.js') : null);
  const Humanizer =
    (globalScope.HeyangRelay && globalScope.HeyangRelay.Humanizer) ||
    (typeof require === 'function' ? require('../lib/humanizer.js') : null);

  const BANNER_HOST_ID = 'heyang-relay-banner-host';

  function detectActiveAdapter(url, requestedPlatform, platformsRegistry) {
    const registry = platformsRegistry || (globalScope.HeyangRelay && globalScope.HeyangRelay.Platforms) || {};
    if (requestedPlatform && registry[requestedPlatform]) {
      return registry[requestedPlatform];
    }
    const keys = Object.keys(registry);
    for (let i = 0; i < keys.length; i += 1) {
      const candidate = registry[keys[i]];
      if (candidate && typeof candidate.matchesUrl === 'function' && candidate.matchesUrl(url)) {
        return candidate;
      }
    }
    return null;
  }

  function buildBannerStyles() {
    return [
      ':host { all: initial; position: fixed; top: 18px; right: 18px; z-index: 2147483646; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }',
      '@keyframes hr-orbit { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }',
      '.hr-shell { position: relative; max-width: 396px; padding: 1.5px; border-radius: 14px; background: linear-gradient(125deg, #2ee6d6, #38bdf8, #f5b951, #2ee6d6); background-size: 260% 260%; animation: hr-orbit 7s linear infinite; box-shadow: 0 14px 36px rgba(3, 8, 22, 0.56); }',
      '.hr-shell.hr-tone-danger { background: linear-gradient(125deg, #f43f5e, #fb923c, #f43f5e); background-size: 220% 220%; }',
      '.hr-card { display: flex; align-items: flex-start; gap: 11px; padding: 12px 14px; border-radius: 12.5px; background: rgba(9, 14, 27, 0.94); color: #eef6ff; backdrop-filter: blur(14px); }',
      '.hr-icon { flex: 0 0 22px; width: 22px; height: 22px; margin-top: 1px; color: #2ee6d6; }',
      '.hr-shell.hr-tone-danger .hr-icon { color: #fb7185; }',
      '.hr-body { flex: 1 1 auto; min-width: 0; }',
      '.hr-top { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }',
      '.hr-brand { font-size: 12px; font-weight: 700; letter-spacing: 0.04em; color: #f8fbff; }',
      '.hr-badge { font-size: 10px; font-weight: 600; padding: 2px 7px; border-radius: 999px; background: rgba(46, 230, 214, 0.14); color: #67f5e8; border: 1px solid rgba(46, 230, 214, 0.35); }',
      '.hr-shell.hr-tone-danger .hr-badge { background: rgba(244, 63, 94, 0.18); color: #fda4af; border-color: rgba(244, 63, 94, 0.45); }',
      '.hr-msg { font-size: 12.5px; line-height: 1.5; color: #d8e7fa; word-break: break-word; }',
      '.hr-close { flex: 0 0 auto; width: 22px; height: 22px; border: 1px solid rgba(148, 163, 184, 0.24); border-radius: 7px; background: rgba(15, 23, 42, 0.72); color: #cbd5e1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; padding: 0; transition: border-color 180ms ease, color 180ms ease; }',
      '.hr-close:hover { border-color: rgba(46, 230, 214, 0.65); color: #ffffff; }',
      '@media (prefers-reduced-motion: reduce) { .hr-shell { animation: none; } }',
    ].join('\n');
  }

  function mountStatusBanner(doc, state) {
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;
    const info = state && typeof state === 'object' ? state : {};
    const tone = info.tone === 'danger' ? 'danger' : (info.tone === 'working' ? 'working' : 'ready');
    const badgeText = info.badge || (tone === 'danger' ? 'SAFETY LOCK' : (tone === 'working' ? 'INJECTING' : 'DRAFT READY'));
    const messageText = info.message || SafetyGuard.BANNER_MESSAGES.DRAFT_READY;

    let host = typeof doc.getElementById === 'function' ? doc.getElementById(BANNER_HOST_ID) : null;
    if (!host) {
      host = doc.createElement('div');
      host.id = BANNER_HOST_ID;
      host.setAttribute('data-heyang-relay', 'status-banner');
      doc.body.appendChild(host);
    }

    // Store lightweight state attributes for diagnostics without leaking sensitive data
    host.setAttribute('data-tone', tone);
    host.setAttribute('data-badge', badgeText);

    if (typeof host.attachShadow === 'function' && !host.__hrShadow) {
      try {
        host.__hrShadow = host.attachShadow({ mode: 'closed' });
      } catch (_e) {
        host.__hrShadow = null;
      }
    }

    const mountRoot = host.__hrShadow || host;
    const escapeHtml = (s) => String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

    const starSvg = '<svg class="hr-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16.5C7 10.5 17 10.5 20 16.5"/><path d="M6.5 17h11"/><circle cx="4.5" cy="16.8" r="1.6"/><circle cx="19.5" cy="16.8" r="1.6"/><path d="M12 4l1.4 3.1L16.5 8.5l-3.1 1.4L12 13l-1.4-3.1L7.5 8.5l3.1-1.4z"/></svg>';
    const closeSvg = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

    mountRoot.innerHTML =
      '<style>' + buildBannerStyles() + '</style>' +
      '<div class="hr-shell hr-tone-' + tone + '">' +
        '<div class="hr-card" role="status" aria-live="polite">' +
          starSvg +
          '<div class="hr-body">' +
            '<div class="hr-top">' +
              '<span class="hr-brand">禾杨星桥 · Heyang Relay</span>' +
              '<span class="hr-badge">' + escapeHtml(badgeText) + '</span>' +
            '</div>' +
            '<div class="hr-msg">' + escapeHtml(messageText) + '</div>' +
          '</div>' +
          '<button type="button" class="hr-close" aria-label="关闭提示">' + closeSvg + '</button>' +
        '</div>' +
      '</div>';

    if (typeof mountRoot.querySelector === 'function') {
      const closeBtn = mountRoot.querySelector('.hr-close');
      if (closeBtn && typeof closeBtn.addEventListener === 'function') {
        closeBtn.addEventListener('click', () => {
          if (host && typeof host.remove === 'function') host.remove();
        });
      }
    }
    return host;
  }

  async function executeTaskInPage(request, env) {
    const started = Date.now();
    const ctxEnv = env && typeof env === 'object' ? env : {};
    const doc = ctxEnv.document || (typeof document !== 'undefined' ? document : null);
    const guard = ctxEnv.safetyGuard || SafetyGuard;
    const humanizer = ctxEnv.humanizer || Humanizer;
    const platforms = ctxEnv.platforms || (globalScope.HeyangRelay && globalScope.HeyangRelay.Platforms) || {};
    const task = request && request.task ? request.task : {};
    const safetyCtx = Object.assign({}, (request && request.safetyContext) || {}, { task });

    // Independent second-layer safety lock evaluation inside the content script
    const decision = guard.evaluateTaskSafety(safetyCtx);
    if (!decision.allowed) {
      if (doc) {
        mountStatusBanner(doc, {
          tone: 'danger',
          badge: decision.code,
          message: decision.bannerText,
        });
      }
      return {
        ok: false,
        status: 'failed',
        code: decision.code,
        message: decision.code,
        diagnostics: {
          server_mode: decision.serverMode,
          effective_mode: decision.effectiveMode,
          reason: decision.reason,
          duration_ms: Date.now() - started,
        },
      };
    }

    const currentUrl = (doc && doc.location && doc.location.href) || task.target_url || '';
    const adapter = detectActiveAdapter(currentUrl, task.platform, platforms);
    if (!adapter) {
      return {
        ok: false,
        status: 'failed',
        code: 'PLATFORM_ADAPTER_NOT_FOUND',
        message: 'No matching platform adapter for ' + (task.platform || currentUrl),
        diagnostics: {
          url: currentUrl,
          platform: task.platform || 'unknown',
          duration_ms: Date.now() - started,
        },
      };
    }

    if (doc) {
      mountStatusBanner(doc, {
        tone: 'working',
        badge: decision.serverMode === guard.SERVER_MODES.MATRIX_POOL ? 'MATRIX POOL' : 'DRAFT LOCK',
        message: '禾杨星桥正在安全预填（' + adapter.displayName + '）...',
      });
    }

    try {
      const result = await adapter.fill(task, decision, {
        document: doc,
        safetyGuard: guard,
        humanizer,
        options: ctxEnv.options || {},
        onProgress: (text) => {
          if (doc) {
            mountStatusBanner(doc, {
              tone: 'working',
              badge: decision.serverMode === guard.SERVER_MODES.MATRIX_POOL ? 'MATRIX POOL' : 'DRAFT LOCK',
              message: text,
            });
          }
        },
      });

      const finalBanner = result.banner_text || decision.bannerText || guard.BANNER_MESSAGES.DRAFT_READY;
      if (doc) {
        mountStatusBanner(doc, {
          tone: 'ready',
          badge: decision.effectiveMode === guard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO
            ? 'DUAL AUTH READY'
            : 'DRAFT READY',
          message: finalBanner,
        });
      }

      return {
        ok: true,
        status: 'completed',
        code: decision.code,
        message: finalBanner,
        diagnostics: {
          server_mode: decision.serverMode,
          effective_mode: decision.effectiveMode,
          platform: adapter.id,
          url: currentUrl,
          draft_saved: Boolean(result.draft_saved),
          publish_clicked: false,
          steps: result.steps || [],
          duration_ms: Date.now() - started,
        },
      };
    } catch (err) {
      const isSafetyErr = err && err.name === 'SafetyLockError';
      const errCode = (isSafetyErr && err.code) || 'INJECTION_FAILED';
      const errMsg = isSafetyErr ? errCode : String((err && err.message) || err);
      if (doc) {
        mountStatusBanner(doc, {
          tone: 'danger',
          badge: errCode,
          message: isSafetyErr ? guard.BANNER_MESSAGES.SAFETY_BLOCKED : ('预填中止：' + errMsg),
        });
      }
      return {
        ok: false,
        status: 'failed',
        code: errCode,
        message: errMsg,
        diagnostics: {
          server_mode: decision.serverMode,
          effective_mode: decision.effectiveMode,
          platform: adapter.id,
          url: currentUrl,
          error: String((err && err.message) || err),
          duration_ms: Date.now() - started,
        },
      };
    }
  }

  // Register Chrome MV3 runtime listener only once in browser page context
  if (
    typeof chrome !== 'undefined' &&
    chrome.runtime &&
    chrome.runtime.onMessage &&
    !globalScope.__HEYANG_RELAY_BRIDGE_BOUND__
  ) {
    globalScope.__HEYANG_RELAY_BRIDGE_BOUND__ = true;
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;
      if (message.type === 'HEYANG_RELAY_PING') {
        const currentUrl = typeof location !== 'undefined' ? location.href : '';
        const adapter = detectActiveAdapter(currentUrl, message.platform);
        sendResponse({
          ok: true,
          ready: true,
          url: currentUrl,
          platform: adapter ? adapter.id : 'unknown',
        });
        return false;
      }
      if (message.type === 'HEYANG_RELAY_EXECUTE_TASK') {
        executeTaskInPage(message, { document: typeof document !== 'undefined' ? document : null })
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({
            ok: false,
            status: 'failed',
            code: 'BRIDGE_UNHANDLED_ERROR',
            message: String((err && err.message) || err),
          }));
        return true; // keep channel open for async response
      }
      return false;
    });
  }

  const api = Object.freeze({
    BANNER_HOST_ID,
    detectActiveAdapter,
    mountStatusBanner,
    executeTaskInPage,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Bridge = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
