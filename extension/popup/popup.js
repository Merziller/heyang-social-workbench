/**
 * Heyang Relay MV3 (禾杨星桥插件) - Popup Controller
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 */
/* global chrome */
(function initHeyangPopup(globalScope) {
  'use strict';

  const SafetyGuard = globalScope.HeyangRelay && globalScope.HeyangRelay.SafetyGuard;
  const Protocol = globalScope.HeyangRelay && globalScope.HeyangRelay.Protocol;

  const els = {
    extVersion: document.getElementById('ext-version'),
    connPill: document.getElementById('conn-pill'),
    connText: document.getElementById('conn-text'),
    modeBadge: document.getElementById('mode-badge'),
    modeLabel: document.getElementById('mode-label'),
    latencyValue: document.getElementById('latency-value'),
    offlineAckCount: document.getElementById('offline-ack-count'),
    presetSocial: document.getElementById('preset-social'),
    presetMatrix: document.getElementById('preset-matrix'),
    endpointInput: document.getElementById('endpoint-input'),
    windowIdInput: document.getElementById('window-id-input'),
    accountIdInput: document.getElementById('account-id-input'),
    clientIdDisplay: document.getElementById('client-id-display'),
    copyClientId: document.getElementById('copy-client-id'),
    effectiveModeChip: document.getElementById('effective-mode-chip'),
    safetyDesc: document.getElementById('safety-desc'),
    semiAutoRow: document.getElementById('semi-auto-row'),
    semiAutoToggle: document.getElementById('semi-auto-toggle'),
    semiAutoHint: document.getElementById('semi-auto-hint'),
    btnSave: document.getElementById('btn-save'),
    btnHandshake: document.getElementById('btn-handshake'),
    btnPoll: document.getElementById('btn-poll'),
    btnClearLogs: document.getElementById('btn-clear-logs'),
    toastBar: document.getElementById('toast-bar'),
    logList: document.getElementById('log-list'),
  };

  let currentState = null;
  let toastTimer = null;

  function showToast(text, tone) {
    if (!els.toastBar) return;
    els.toastBar.hidden = false;
    els.toastBar.setAttribute('data-tone', tone === 'error' ? 'error' : 'ok');
    els.toastBar.textContent = text;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toastBar.hidden = true;
    }, 3600);
  }

  function sendSwMessage(payload) {
    return new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
        reject(new Error('Extension runtime unavailable'));
        return;
      }
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response || {});
      });
    });
  }

  function formatTime(isoStr) {
    if (!isoStr) return '--:--:--';
    try {
      const d = new Date(isoStr);
      return d.toTimeString().slice(0, 8);
    } catch (_e) {
      return '--:--:--';
    }
  }

  function updatePresetHighlight(endpoint) {
    const clean = String(endpoint || '').trim().replace(/\/+$/, '');
    els.presetSocial.classList.toggle('active', clean === Protocol.DEFAULT_ENDPOINTS.SOCIAL);
    els.presetMatrix.classList.toggle('active', clean === Protocol.DEFAULT_ENDPOINTS.MATRIX);
  }

  function renderLogs(logs) {
    const items = Array.isArray(logs) ? logs.slice(0, 10) : [];
    els.logList.textContent = '';
    if (items.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'hr-log-empty';
      empty.textContent = '暂无任务记录，等待本地后端下发草稿任务...';
      els.logList.appendChild(empty);
      return;
    }

    for (let i = 0; i < items.length; i += 1) {
      const log = items[i];
      const li = document.createElement('li');
      li.className = 'hr-log-item';
      li.setAttribute('data-level', log.level || 'info');

      const meta = document.createElement('div');
      meta.className = 'hr-log-meta';

      const left = document.createElement('span');
      left.className = 'hr-mono';
      const labelParts = [formatTime(log.ts)];
      if (log.platform) labelParts.push(log.platform);
      if (log.task_id) labelParts.push('#' + String(log.task_id).slice(0, 10));
      left.textContent = labelParts.join(' · ');

      const badge = document.createElement('span');
      badge.className = 'hr-log-status hr-mono';
      badge.textContent = log.status || log.level || 'info';

      meta.appendChild(left);
      meta.appendChild(badge);

      const msg = document.createElement('div');
      msg.className = 'hr-log-msg';
      msg.textContent = log.message || '';

      li.appendChild(meta);
      li.appendChild(msg);
      els.logList.appendChild(li);
    }
  }

  function renderState(state) {
    if (!state) return;
    currentState = state;

    els.extVersion.textContent = 'v' + (state.extVersion || Protocol.EXT_VERSION);

    const connLabels = {
      connected: '已连接',
      connecting: '握手中',
      backoff: '退避重试',
      disconnected: '未连接',
    };
    els.connPill.setAttribute('data-state', state.connectionState || 'disconnected');
    els.connText.textContent = connLabels[state.connectionState] || '未连接';

    const isMatrix = state.serverMode === SafetyGuard.SERVER_MODES.MATRIX_POOL;
    els.modeBadge.setAttribute('data-mode', state.serverMode);
    els.modeLabel.textContent = isMatrix ? '矩阵多窗连接池' : '公开草稿硬锁';
    els.latencyValue.textContent = state.lastLatencyMs != null ? (state.lastLatencyMs + ' ms') : '-- ms';
    els.offlineAckCount.textContent = String(state.offlineAckCount || 0);

    els.endpointInput.value = state.endpointUrl || Protocol.DEFAULT_ENDPOINTS.SOCIAL;
    els.windowIdInput.value = state.windowId || '';
    els.accountIdInput.value = state.accountId || '';
    els.clientIdDisplay.textContent = state.clientId || '--';
    updatePresetHighlight(els.endpointInput.value);

    const effectiveMode = state.effectiveMode || SafetyGuard.EXECUTION_MODES.DRAFT_ONLY;
    els.effectiveModeChip.textContent = effectiveMode;
    els.effectiveModeChip.setAttribute('data-mode', effectiveMode);

    if (isMatrix) {
      els.semiAutoToggle.disabled = false;
      els.semiAutoToggle.checked = Boolean(state.localSemiAutoOptIn);
      els.semiAutoRow.classList.remove('is-locked');
      els.safetyDesc.textContent = state.serverSemiAutoAuthorized && state.localSemiAutoOptIn
        ? '矩阵中枢与本窗口双重授权已生效，允许进入受控确认勾选流（仍不静默跳过审核）。'
        : '矩阵多窗模式默认处于 draft_only；仅当服务端与本窗口双重显式授权时才开放确认流。';
      els.semiAutoHint.textContent = state.serverSemiAutoAuthorized
        ? '服务端已下发单窗授权，开启后即可启用确认流'
        : '当前服务端未下发本窗授权（默认安全态 draft_only）';
    } else {
      els.semiAutoToggle.disabled = true;
      els.semiAutoToggle.checked = false;
      els.semiAutoRow.classList.add('is-locked');
      els.safetyDesc.textContent = '公开版《禾杨推流工坊》模式已代码层硬锁仅存草稿，严禁自动触发任何发布按钮。';
      els.semiAutoHint.textContent = 'social_draft_only 不可绕过安全硬锁已激活';
    }

    renderLogs(state.recentLogs);
  }

  async function refreshState() {
    try {
      const resp = await sendSwMessage({ type: 'HEYANG_GET_STATE' });
      if (resp && resp.state) renderState(resp.state);
    } catch (err) {
      showToast('无法读取后台服务状态：' + err.message, 'error');
    }
  }

  async function saveConfig() {
    const endpoint = els.endpointInput.value.trim();
    const check = SafetyGuard.validateLoopbackEndpoint(endpoint);
    if (!check.ok) {
      showToast('地址被安全阀门拦截：仅允许 http://127.0.0.1 或 http://localhost', 'error');
      return;
    }
    const config = {
      endpointUrl: check.url,
      windowId: els.windowIdInput.value.trim(),
      accountId: els.accountIdInput.value.trim(),
      localSemiAutoOptIn: els.semiAutoToggle.disabled ? false : Boolean(els.semiAutoToggle.checked),
    };
    try {
      const resp = await sendSwMessage({ type: 'HEYANG_UPDATE_CONFIG', config });
      if (resp && resp.state) renderState(resp.state);
      if (resp && resp.ok) {
        showToast('配置已保存并握手成功（' + resp.state.serverMode + '）', 'ok');
      } else {
        showToast('配置已保存，但当前后端未响应：' + (resp.error || '离线'), 'error');
      }
    } catch (err) {
      showToast('保存失败：' + err.message, 'error');
    }
  }

  async function testHandshake() {
    els.btnHandshake.disabled = true;
    try {
      const resp = await sendSwMessage({ type: 'HEYANG_TEST_HANDSHAKE' });
      if (resp && resp.state) renderState(resp.state);
      if (resp && resp.ok) {
        showToast('握手成功：' + resp.state.serverMode + ' · ' + resp.state.lastLatencyMs + 'ms', 'ok');
      } else {
        showToast('握手失败：' + (resp.error || '请检查本地服务是否启动'), 'error');
      }
    } catch (err) {
      showToast('握手异常：' + err.message, 'error');
    } finally {
      els.btnHandshake.disabled = false;
    }
  }

  async function pollNow() {
    els.btnPoll.disabled = true;
    try {
      const resp = await sendSwMessage({ type: 'HEYANG_POLL_NOW' });
      if (resp && resp.state) renderState(resp.state);
      if (resp && resp.ok) {
        showToast('轮询完成：收到 ' + (resp.tasksCount || 0) + ' 条任务', 'ok');
      } else {
        showToast('轮询失败：' + (resp.error || '后端离线'), 'error');
      }
    } catch (err) {
      showToast('轮询异常：' + err.message, 'error');
    } finally {
      els.btnPoll.disabled = false;
    }
  }

  function bindEvents() {
    els.presetSocial.addEventListener('click', () => {
      els.endpointInput.value = Protocol.DEFAULT_ENDPOINTS.SOCIAL;
      updatePresetHighlight(els.endpointInput.value);
    });
    els.presetMatrix.addEventListener('click', () => {
      els.endpointInput.value = Protocol.DEFAULT_ENDPOINTS.MATRIX;
      updatePresetHighlight(els.endpointInput.value);
    });
    els.endpointInput.addEventListener('input', () => {
      updatePresetHighlight(els.endpointInput.value);
    });
    els.btnSave.addEventListener('click', saveConfig);
    els.btnHandshake.addEventListener('click', testHandshake);
    els.btnPoll.addEventListener('click', pollNow);
    els.btnClearLogs.addEventListener('click', async () => {
      const resp = await sendSwMessage({ type: 'HEYANG_CLEAR_LOGS' });
      if (resp && resp.state) renderState(resp.state);
      showToast('诊断日志已清空', 'ok');
    });
    els.copyClientId.addEventListener('click', async () => {
      const txt = els.clientIdDisplay.textContent;
      if (!txt || txt === '--') return;
      try {
        await navigator.clipboard.writeText(txt);
        showToast('已复制 client_id', 'ok');
      } catch (_e) {
        showToast('client_id: ' + txt, 'ok');
      }
    });

    // Pause CSS perimeter beams when popup visibility changes
    document.addEventListener('visibilitychange', () => {
      document.body.classList.toggle('hr-paused', document.hidden);
    });
  }

  bindEvents();
  refreshState();
})(typeof globalThis !== 'undefined' ? globalThis : window);
