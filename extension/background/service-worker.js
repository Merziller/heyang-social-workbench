/**
 * Heyang Relay MV3 (禾杨星桥插件) - Manifest V3 Background Service Worker
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Responsibilities:
 * - Persistent client_id + window_id + account_id registration
 * - Adaptive heartbeat/polling engine with exponential backoff reconnect & alarms keepalive
 * - Strict dual-mode SafetyGuard enforcement BEFORE tab dispatch
 * - Offline ack retry queue & rolling 20-entry diagnostic task log
 */
/* global chrome, importScripts */
(function initHeyangServiceWorker(globalScope) {
  'use strict';

  if (typeof importScripts === 'function' && (!globalScope.HeyangRelay || !globalScope.HeyangRelay.Protocol)) {
    importScripts('../lib/safety-guard.js', '../lib/protocol.js');
  }

  const SafetyGuard =
    (globalScope.HeyangRelay && globalScope.HeyangRelay.SafetyGuard) ||
    (typeof require === 'function' ? require('../lib/safety-guard.js') : null);
  const Protocol =
    (globalScope.HeyangRelay && globalScope.HeyangRelay.Protocol) ||
    (typeof require === 'function' ? require('../lib/protocol.js') : null);

  const STORAGE_KEY = 'heyang_relay_state_v1';
  const KEEPALIVE_ALARM = 'heyang_relay_keepalive';
  const MAX_LOGS = 20;
  const MAX_OFFLINE_ACKS = 30;
  const MAX_BACKOFF_MS = 30000;

  const PLATFORM_SCRIPT_FILES = Object.freeze({
    xiaohongshu: 'content/platforms/xiaohongshu.js',
    zhihu: 'content/platforms/zhihu.js',
    wechat_mp: 'content/platforms/wechat-mp.js',
    x_twitter: 'content/platforms/x-twitter.js',
    x: 'content/platforms/x-twitter.js',
    bilibili: 'content/platforms/bilibili.js',
  });

  function createDefaultState() {
    return {
      endpointUrl: Protocol.DEFAULT_ENDPOINTS.SOCIAL,
      clientId: Protocol.generateStableId('cli'),
      windowId: Protocol.generateStableId('win'),
      accountId: '',
      localSemiAutoOptIn: false,
      serverMode: SafetyGuard.SERVER_MODES.SOCIAL_DRAFT_ONLY,
      serverSemiAutoAuthorized: false,
      connectionState: 'disconnected',
      pollIntervalMs: 3000,
      retryAttempt: 0,
      lastHandshakeAt: null,
      lastPollAt: null,
      lastLatencyMs: null,
      lastError: '',
      recentLogs: [],
      offlineAckQueue: [],
    };
  }

  function computeBackoffDelay(attempt, baseMs) {
    const base = Math.max(1500, Number(baseMs || 2000));
    const exp = Math.min(6, Math.max(0, Number(attempt || 0)));
    return Math.min(MAX_BACKOFF_MS, base * Math.pow(2, exp));
  }

  class RelayDaemonController {
    constructor(deps) {
      const d = deps && typeof deps === 'object' ? deps : {};
      this.chromeApi = d.chromeApi || (typeof chrome !== 'undefined' ? chrome : null);
      this.fetchImpl = d.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalScope) : null);
      this.state = createDefaultState();
      this.client = new Protocol.RelayClient({
        endpointUrl: this.state.endpointUrl,
        fetchImpl: this.fetchImpl,
      });
      this.activeTasks = new Set();
      this.completedTasks = [];
      this.pollTimer = null;
      this.initialized = false;
    }

    async loadState() {
      if (this.chromeApi && this.chromeApi.storage && this.chromeApi.storage.local) {
        const stored = await this.chromeApi.storage.local.get(STORAGE_KEY);
        const saved = stored && stored[STORAGE_KEY];
        if (saved && typeof saved === 'object') {
          this.state = Object.assign(createDefaultState(), saved);
        }
      }
      // Enforce valid loopback endpoint on load
      const epCheck = SafetyGuard.validateLoopbackEndpoint(this.state.endpointUrl);
      if (!epCheck.ok) {
        this.state.endpointUrl = Protocol.DEFAULT_ENDPOINTS.SOCIAL;
      } else {
        this.state.endpointUrl = epCheck.url;
      }
      this.state.serverMode = SafetyGuard.normalizeServerMode(this.state.serverMode, this.state.endpointUrl);
      if (this.state.serverMode === SafetyGuard.SERVER_MODES.SOCIAL_DRAFT_ONLY) {
        this.state.serverSemiAutoAuthorized = false;
      }
      this.client.setEndpoint(this.state.endpointUrl);
      this.initialized = true;
      await this.persistState();
      return this.state;
    }

    async persistState() {
      if (this.chromeApi && this.chromeApi.storage && this.chromeApi.storage.local) {
        try {
          await this.chromeApi.storage.local.set({ [STORAGE_KEY]: this.state });
        } catch (_e) { /* ignore quota errors */ }
      }
    }

    addLog(entry) {
      const record = Object.assign({
        ts: new Date().toISOString(),
        level: 'info',
        task_id: '',
        platform: '',
        status: '',
        message: '',
      }, entry || {});
      this.state.recentLogs.unshift(record);
      if (this.state.recentLogs.length > MAX_LOGS) {
        this.state.recentLogs.length = MAX_LOGS;
      }
    }

    getIdentityPayload() {
      const modeHint =
        this.state.serverMode === SafetyGuard.SERVER_MODES.MATRIX_POOL &&
        this.state.localSemiAutoOptIn === true
          ? SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO
          : SafetyGuard.EXECUTION_MODES.DRAFT_ONLY;
      return {
        client_id: this.state.clientId,
        window_id: this.state.windowId,
        account_id: this.state.accountId,
        platform_hints: Protocol.SUPPORTED_PLATFORMS.slice(),
        ext_version: Protocol.EXT_VERSION,
        mode_hint: modeHint,
      };
    }

    getPublicSnapshot() {
      return {
        endpointUrl: this.state.endpointUrl,
        clientId: this.state.clientId,
        windowId: this.state.windowId,
        accountId: this.state.accountId,
        localSemiAutoOptIn: Boolean(this.state.localSemiAutoOptIn),
        serverMode: this.state.serverMode,
        serverSemiAutoAuthorized: Boolean(this.state.serverSemiAutoAuthorized),
        effectiveMode:
          this.state.serverMode === SafetyGuard.SERVER_MODES.MATRIX_POOL &&
          this.state.localSemiAutoOptIn &&
          this.state.serverSemiAutoAuthorized
            ? SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO
            : SafetyGuard.EXECUTION_MODES.DRAFT_ONLY,
        connectionState: this.state.connectionState,
        pollIntervalMs: this.state.pollIntervalMs,
        retryAttempt: this.state.retryAttempt,
        lastHandshakeAt: this.state.lastHandshakeAt,
        lastPollAt: this.state.lastPollAt,
        lastLatencyMs: this.state.lastLatencyMs,
        lastError: this.state.lastError,
        offlineAckCount: this.state.offlineAckQueue.length,
        recentLogs: this.state.recentLogs.slice(0, 10),
        extVersion: Protocol.EXT_VERSION,
      };
    }

    async updateConfig(patch) {
      if (!this.initialized) await this.loadState();
      const p = patch && typeof patch === 'object' ? patch : {};

      if (typeof p.endpointUrl === 'string') {
        const epCheck = SafetyGuard.validateLoopbackEndpoint(p.endpointUrl);
        if (!epCheck.ok) {
          throw new SafetyGuard.SafetyLockError(epCheck.code, epCheck.reason);
        }
        this.state.endpointUrl = epCheck.url;
        this.client.setEndpoint(epCheck.url);
        // Reset server mode fail-closed whenever endpoint changes until new handshake confirms
        this.state.serverMode = SafetyGuard.normalizeServerMode('social_draft_only', epCheck.url);
        this.state.serverSemiAutoAuthorized = false;
      }

      if (typeof p.windowId === 'string' && p.windowId.trim()) {
        this.state.windowId = p.windowId.trim().slice(0, 64);
      }
      if (typeof p.accountId === 'string') {
        this.state.accountId = p.accountId.trim().slice(0, 64);
      }
      if (typeof p.localSemiAutoOptIn === 'boolean') {
        // Hard-lock: local opt-in can never unlock social_draft_only
        this.state.localSemiAutoOptIn =
          this.state.serverMode === SafetyGuard.SERVER_MODES.MATRIX_POOL
            ? p.localSemiAutoOptIn
            : false;
      }

      this.state.retryAttempt = 0;
      await this.persistState();
      return this.handshake();
    }

    async handshake() {
      if (!this.initialized) await this.loadState();
      this.state.connectionState = 'connecting';
      try {
        const resp = await this.client.register(this.getIdentityPayload());
        this.state.serverMode = resp.server_mode;
        this.state.serverSemiAutoAuthorized = resp.server_semi_auto_authorized;
        if (this.state.serverMode === SafetyGuard.SERVER_MODES.SOCIAL_DRAFT_ONLY) {
          this.state.localSemiAutoOptIn = false;
          this.state.serverSemiAutoAuthorized = false;
        }
        this.state.pollIntervalMs = resp.poll_interval_ms;
        this.state.connectionState = 'connected';
        this.state.retryAttempt = 0;
        this.state.lastHandshakeAt = new Date().toISOString();
        this.state.lastLatencyMs = resp.latency_ms;
        this.state.lastError = '';
        this.addLog({
          level: 'info',
          status: 'handshake_ok',
          message: '握手成功 (' + this.state.serverMode + ', ' + resp.latency_ms + 'ms)',
        });
        await this.flushOfflineAcks();
        await this.persistState();
        this.scheduleNextTick(this.state.pollIntervalMs);
        return { ok: true, handshake: resp, state: this.getPublicSnapshot() };
      } catch (err) {
        this.state.retryAttempt += 1;
        this.state.connectionState = 'backoff';
        this.state.lastError = String((err && err.message) || err);
        this.addLog({
          level: 'warn',
          status: 'handshake_retry',
          message: '连接重试 #' + this.state.retryAttempt + ': ' + this.state.lastError,
        });
        await this.persistState();
        this.scheduleNextTick(computeBackoffDelay(this.state.retryAttempt, 2000));
        return { ok: false, error: this.state.lastError, state: this.getPublicSnapshot() };
      }
    }

    async sendAckWithOfflineQueue(ackPayload) {
      const normalized = Protocol.buildAckPayload(ackPayload);
      try {
        await this.client.ack(normalized);
        return { ok: true, queued: false };
      } catch (err) {
        this.state.offlineAckQueue.push(normalized);
        if (this.state.offlineAckQueue.length > MAX_OFFLINE_ACKS) {
          this.state.offlineAckQueue.shift();
        }
        await this.persistState();
        return { ok: false, queued: true, error: String((err && err.message) || err) };
      }
    }

    async flushOfflineAcks() {
      if (!this.state.offlineAckQueue.length) return;
      const pending = this.state.offlineAckQueue.slice();
      this.state.offlineAckQueue = [];
      for (let i = 0; i < pending.length; i += 1) {
        try {
          await this.client.ack(pending[i]);
        } catch (_err) {
          this.state.offlineAckQueue.push(pending[i]);
        }
      }
    }

    async pollOnce() {
      if (!this.initialized) await this.loadState();
      if (this.state.connectionState !== 'connected') {
        const hs = await this.handshake();
        if (!hs.ok) return hs;
      }

      try {
        const res = await this.client.poll(this.getIdentityPayload());
        this.state.lastPollAt = new Date().toISOString();
        this.state.lastError = '';
        if (res.server_mode) {
          this.state.serverMode = SafetyGuard.normalizeServerMode(res.server_mode, this.state.endpointUrl);
          if (this.state.serverMode === SafetyGuard.SERVER_MODES.SOCIAL_DRAFT_ONLY) {
            this.state.serverSemiAutoAuthorized = false;
            this.state.localSemiAutoOptIn = false;
          } else if (res.execution_mode) {
            this.state.serverSemiAutoAuthorized =
              res.execution_mode === SafetyGuard.EXECUTION_MODES.EXPERIMENTAL_SEMI_AUTO;
          }
        }
        await this.flushOfflineAcks();

        const results = [];
        for (let i = 0; i < res.tasks.length; i += 1) {
          const task = res.tasks[i];
          const taskRes = await this.handleIncomingTask(task);
          results.push(taskRes);
        }

        await this.persistState();
        this.scheduleNextTick(this.state.pollIntervalMs);
        return { ok: true, tasksCount: res.tasks.length, results, state: this.getPublicSnapshot() };
      } catch (err) {
        this.state.retryAttempt += 1;
        this.state.connectionState = 'backoff';
        this.state.lastError = String((err && err.message) || err);
        await this.persistState();
        this.scheduleNextTick(computeBackoffDelay(this.state.retryAttempt, 2000));
        return { ok: false, error: this.state.lastError, state: this.getPublicSnapshot() };
      }
    }

    async handleIncomingTask(task) {
      if (!task || !task.task_id) return { ok: false, skipped: true };
      if (this.activeTasks.has(task.task_id) || this.completedTasks.includes(task.task_id)) {
        return { ok: true, duplicate: true, task_id: task.task_id };
      }
      this.activeTasks.add(task.task_id);

      const safetyContext = {
        serverMode: this.state.serverMode,
        endpointUrl: this.state.endpointUrl,
        windowId: this.state.windowId,
        localSemiAutoOptIn: this.state.localSemiAutoOptIn,
        serverSemiAutoAuthorized: this.state.serverSemiAutoAuthorized,
        task,
      };

      try {
        // Layer-1 Hard Safety Gate in Service Worker BEFORE opening any tab
        const decision = SafetyGuard.evaluateTaskSafety(safetyContext);
        if (!decision.allowed) {
          const rejectMsg = decision.code;
          this.addLog({
            level: 'error',
            task_id: task.task_id,
            platform: task.platform,
            status: 'failed',
            message: '安全阀门拦截: ' + rejectMsg + ' (' + decision.reason + ')',
          });
          await this.sendAckWithOfflineQueue({
            client_id: this.state.clientId,
            window_id: this.state.windowId,
            task_id: task.task_id,
            status: 'failed',
            message: rejectMsg,
            diagnostics: {
              server_mode: decision.serverMode,
              effective_mode: decision.effectiveMode,
              reason: decision.reason,
              blocked_at: 'service_worker_safety_guard',
              ext_version: Protocol.EXT_VERSION,
            },
          });
          this.markTaskCompleted(task.task_id);
          return { ok: false, blocked: true, code: rejectMsg, task_id: task.task_id };
        }

        const execResult = await this.dispatchTaskToTab(task, safetyContext);
        this.addLog({
          level: execResult.ok ? 'info' : 'error',
          task_id: task.task_id,
          platform: task.platform,
          status: execResult.status || (execResult.ok ? 'completed' : 'failed'),
          message: execResult.message || (execResult.ok ? '预填完成' : '执行失败'),
        });

        await this.sendAckWithOfflineQueue({
          client_id: this.state.clientId,
          window_id: this.state.windowId,
          task_id: task.task_id,
          status: execResult.status || (execResult.ok ? 'completed' : 'failed'),
          message: execResult.message || '',
          diagnostics: Object.assign({
            server_mode: decision.serverMode,
            effective_mode: decision.effectiveMode,
            platform: task.platform,
            ext_version: Protocol.EXT_VERSION,
          }, execResult.diagnostics || {}),
        });

        this.markTaskCompleted(task.task_id);
        return Object.assign({ task_id: task.task_id }, execResult);
      } finally {
        this.activeTasks.delete(task.task_id);
      }
    }

    markTaskCompleted(taskId) {
      this.completedTasks.push(taskId);
      if (this.completedTasks.length > 60) {
        this.completedTasks.shift();
      }
    }

    async findOrCreateTargetTab(task) {
      if (!this.chromeApi || !this.chromeApi.tabs) {
        throw new Error('chrome.tabs API unavailable');
      }
      const normalizedPlat = Protocol.normalizePlatform(task.platform, task.target_url);
      const targetUrl = task.target_url || Protocol.DEFAULT_PLATFORM_URLS[normalizedPlat] || Protocol.DEFAULT_PLATFORM_URLS[task.platform];
      if (!targetUrl) {
        throw new Error('Missing target_url for platform: ' + task.platform);
      }
      const parsedTarget = new URL(targetUrl);
      const existingTabs = await this.chromeApi.tabs.query({});
      const matched = existingTabs.find((t) => {
        if (!t.url) return false;
        try {
          return new URL(t.url).hostname === parsedTarget.hostname;
        } catch (_e) {
          return false;
        }
      });

      if (matched && matched.id != null) {
        await this.chromeApi.tabs.update(matched.id, { active: true });
        return matched;
      }

      if (task.payload && task.payload.auto_open_tab === false) {
        throw new Error('No open tab matches ' + parsedTarget.hostname);
      }

      const created = await this.chromeApi.tabs.create({ url: targetUrl, active: true });
      await this.waitForTabComplete(created.id, 15000);
      return created;
    }

    waitForTabComplete(tabId, timeoutMs) {
      return new Promise((resolve) => {
        if (!this.chromeApi || !this.chromeApi.tabs || !this.chromeApi.tabs.onUpdated) {
          resolve();
          return;
        }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try { this.chromeApi.tabs.onUpdated.removeListener(listener); } catch (_e) { /* ignore */ }
          resolve();
        };
        const listener = (updatedId, info) => {
          if (updatedId === tabId && info && info.status === 'complete') {
            finish();
          }
        };
        const timer = setTimeout(finish, timeoutMs || 15000);
        this.chromeApi.tabs.onUpdated.addListener(listener);
      });
    }

    async ensureContentScriptsInjected(tabId, platform) {
      const normalizedPlat = Protocol.normalizePlatform(platform) !== 'unknown'
        ? Protocol.normalizePlatform(platform)
        : platform;
      try {
        const ping = await this.chromeApi.tabs.sendMessage(tabId, {
          type: 'HEYANG_RELAY_PING',
          platform: normalizedPlat,
        });
        if (ping && ping.ready) return;
      } catch (_e) {
        // Content script not attached yet; inject explicitly via scripting API
      }

      if (!this.chromeApi || !this.chromeApi.scripting || !this.chromeApi.scripting.executeScript) {
        return;
      }
      const files = ['lib/safety-guard.js', 'lib/humanizer.js'];
      const platformFile = PLATFORM_SCRIPT_FILES[normalizedPlat] || PLATFORM_SCRIPT_FILES[platform];
      if (platformFile) files.push(platformFile);
      files.push('content/bridge.js');

      await this.chromeApi.scripting.executeScript({
        target: { tabId },
        files,
      });
    }

    async dispatchTaskToTab(task, safetyContext) {
      const normalizedPlat = Protocol.normalizePlatform(task.platform, task.target_url);
      const safeTask = normalizedPlat && normalizedPlat !== 'unknown' && task.platform !== normalizedPlat
        ? Object.assign({}, task, { platform: normalizedPlat })
        : task;
      const tab = await this.findOrCreateTargetTab(safeTask);
      await this.ensureContentScriptsInjected(tab.id, safeTask.platform);
      const response = await this.chromeApi.tabs.sendMessage(tab.id, {
        type: 'HEYANG_RELAY_EXECUTE_TASK',
        task: safeTask,
        safetyContext,
      });
      return response || {
        ok: false,
        status: 'failed',
        message: 'EMPTY_CONTENT_SCRIPT_RESPONSE',
      };
    }

    scheduleNextTick(delayMs) {
      if (this.pollTimer) clearTimeout(this.pollTimer);
      if (!this.chromeApi) return; // avoid open handles in pure unit tests
      this.pollTimer = setTimeout(() => {
        this.pollOnce().catch(() => {});
      }, Math.max(1000, Number(delayMs || 3000)));
    }

    setupAlarms() {
      if (this.chromeApi && this.chromeApi.alarms) {
        this.chromeApi.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
      }
    }
  }

  // Boot Service Worker runtime when inside Chromium MV3 context
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) {
    const daemon = new RelayDaemonController({ chromeApi: chrome });
    globalScope.__HEYANG_RELAY_DAEMON__ = daemon;

    daemon.loadState().then(() => {
      daemon.setupAlarms();
      return daemon.handshake();
    }).catch(() => {});

    if (chrome.runtime.onInstalled) {
      chrome.runtime.onInstalled.addListener(() => {
        daemon.loadState().then(() => {
          daemon.setupAlarms();
          return daemon.handshake();
        }).catch(() => {});
      });
    }

    if (chrome.runtime.onStartup) {
      chrome.runtime.onStartup.addListener(() => {
        daemon.loadState().then(() => {
          daemon.setupAlarms();
          return daemon.handshake();
        }).catch(() => {});
      });
    }

    if (chrome.alarms && chrome.alarms.onAlarm) {
      chrome.alarms.onAlarm.addListener((alarm) => {
        if (alarm && alarm.name === KEEPALIVE_ALARM) {
          daemon.pollOnce().catch(() => {});
        }
      });
    }

    if (chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message !== 'object') return false;
        const handle = async () => {
          if (!daemon.initialized) await daemon.loadState();
          switch (message.type) {
            case 'HEYANG_GET_STATE':
              return { ok: true, state: daemon.getPublicSnapshot() };
            case 'HEYANG_UPDATE_CONFIG':
              return await daemon.updateConfig(message.config || {});
            case 'HEYANG_TEST_HANDSHAKE':
              return await daemon.handshake();
            case 'HEYANG_POLL_NOW':
              return await daemon.pollOnce();
            case 'HEYANG_CLEAR_LOGS':
              daemon.state.recentLogs = [];
              await daemon.persistState();
              return { ok: true, state: daemon.getPublicSnapshot() };
            default:
              return { ok: false, error: 'UNKNOWN_MESSAGE_TYPE' };
          }
        };
        handle()
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({
            ok: false,
            error: String((err && err.message) || err),
            code: err && err.code ? err.code : 'SW_ERROR',
          }));
        return true;
      });
    }
  }

  const exportsObj = Object.freeze({
    STORAGE_KEY,
    KEEPALIVE_ALARM,
    PLATFORM_SCRIPT_FILES,
    createDefaultState,
    computeBackoffDelay,
    RelayDaemonController,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.ServiceWorker = exportsObj;

  if (typeof module === 'object' && module.exports) {
    module.exports = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
