/**
 * Heyang Relay MV3 (禾杨星桥插件) - Comprehensive Automated Test Suite
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT
 *
 * Run via: node --test tests/extension.test.mjs
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  SOURCE_DIR,
  TARGET_DIR,
  collectExtensionFiles,
  syncExtensionToNexus,
} from '../scripts/sync-to-nexus.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

// Load extension runtime modules in exact browser load order
const SafetyGuard = require('../lib/safety-guard.js');
const Protocol = require('../lib/protocol.js');
const Humanizer = require('../lib/humanizer.js');
const ServiceWorker = require('../background/service-worker.js');
const XiaohongshuAdapter = require('../content/platforms/xiaohongshu.js');
const ZhihuAdapter = require('../content/platforms/zhihu.js');
const WechatMpAdapter = require('../content/platforms/wechat-mp.js');
const XTwitterAdapter = require('../content/platforms/x-twitter.js');
const BilibiliAdapter = require('../content/platforms/bilibili.js');
const Bridge = require('../content/bridge.js');

const TINY_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

// Lightweight deterministic DOM harness for testing all 5 platform adapters without external deps
class MockElement {
  constructor(tagName, attrs = {}, text = '', ownerDocument = null) {
    this.tagName = tagName.toUpperCase();
    this.attributes = Object.assign({}, attrs);
    this.id = attrs.id || '';
    this.className = attrs.class || '';
    this.value = attrs.value || '';
    this.textContent = text;
    this.innerText = text;
    this.innerHTML = text;
    this.isContentEditable = attrs.contenteditable === 'true';
    this.children = [];
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.files = [];
    this.events = [];
    this.clickCount = 0;
    this.ownerDocument = ownerDocument;
    this.contentDocument = null;
    this.nodeType = 1;
  }

  getAttribute(name) {
    if (name === 'id') return this.id || null;
    if (name === 'class') return this.className || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name]
      : null;
  }

  setAttribute(name, val) {
    this.attributes[name] = String(val);
    if (name === 'id') this.id = String(val);
    if (name === 'class') this.className = String(val);
  }

  appendChild(child) {
    child.ownerDocument = this.ownerDocument;
    this.children.push(child);
    if (child.textContent) {
      this.textContent = this.textContent ? `${this.textContent}\n${child.textContent}` : child.textContent;
      this.innerText = this.textContent;
    }
    return child;
  }

  focus() {
    this.events.push('focus_call');
  }

  scrollIntoView() {
    this.events.push('scrollIntoView');
  }

  dispatchEvent(evt) {
    const type = typeof evt === 'string' ? evt : evt.type;
    this.events.push(type);
    return true;
  }

  click() {
    this.clickCount += 1;
    this.events.push('click');
  }

  addEventListener() {}

  remove() {
    this.removed = true;
  }

  getBoundingClientRect() {
    return { width: 320, height: 44, top: 0, left: 0 };
  }
}

class MockDocument {
  constructor(url, selectorMap = {}) {
    this.location = { href: url };
    this.selectorMap = selectorMap;
    this.body = new MockElement('body', {}, '', this);
    this.documentElement = this.body;
    this.defaultView = globalThis;
    this.elementsById = new Map();
    for (const nodes of Object.values(selectorMap)) {
      for (const node of nodes) {
        node.ownerDocument = this;
        if (node.id) this.elementsById.set(node.id, node);
      }
    }
  }

  createElement(tag) {
    return new MockElement(tag, {}, '', this);
  }

  getElementById(id) {
    if (this.elementsById.has(id)) return this.elementsById.get(id);
    return this.body.children.find((c) => c.id === id) || null;
  }

  querySelectorAll(selector) {
    if (Object.prototype.hasOwnProperty.call(this.selectorMap, selector)) {
      return this.selectorMap[selector];
    }
    return [];
  }

  querySelector(selector) {
    const list = this.querySelectorAll(selector);
    return list.length > 0 ? list[0] : null;
  }
}

class MockDataTransfer {
  constructor() {
    this._files = [];
    this.items = {
      add: (file) => this._files.push(file),
    };
  }
  get files() {
    return this._files;
  }
}

const fastHumanizerOpts = {
  speedMultiplier: 0,
  sleep: async () => {},
  rng: () => 0.5,
  waitTimeoutMs: 50,
  autocompleteTimeoutMs: 20,
  DataTransferCtor: MockDataTransfer,
};

// ============================================================================
// 1. Manifest V3 Compliance, Minimal Permissions & Icon Binary Verification
// ============================================================================
test('manifest.json complies with MV3 spec, minimal permissions and valid asset references', () => {
  const manifestPath = path.join(EXT_ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, Protocol.EXT_VERSION);
  assert.deepEqual(
    manifest.permissions.slice().sort(),
    ['alarms', 'scripting', 'storage', 'tabs']
  );

  // Ensure loopback and all 5 creator platforms (including RedNote) are declared
  const requiredHosts = [
    'http://127.0.0.1/*',
    'http://localhost/*',
    'https://creator.xiaohongshu.com/*',
    'https://www.rednote.com/*',
    'https://rednote.com/*',
    'https://zhuanlan.zhihu.com/*',
    'https://www.zhihu.com/creator*',
    'https://mp.weixin.qq.com/*',
    'https://x.com/*',
    'https://twitter.com/*',
    'https://member.bilibili.com/*',
  ];
  for (const host of requiredHosts) {
    assert.ok(manifest.host_permissions.includes(host), `Missing host_permission: ${host}`);
  }

  // Ensure zero web_accessible_resources exposure (anti-fingerprinting hygiene)
  assert.equal(manifest.web_accessible_resources, undefined);

  // Verify every referenced file exists in both authoritative and synced directories
  const referenced = new Set([
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ]);
  for (const cs of manifest.content_scripts) {
    for (const jsFile of cs.js) referenced.add(jsFile);
  }
  for (const rel of referenced) {
    assert.ok(fs.existsSync(path.join(SOURCE_DIR, rel)), `Missing in source: ${rel}`);
    assert.ok(fs.existsSync(path.join(TARGET_DIR, rel)), `Missing in nexus target: ${rel}`);
  }
});

test('procedurally generated Star-Bridge PNG icons (16/48/128) are valid RGBA PNGs', () => {
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 48, 128]) {
    const filePath = path.join(EXT_ROOT, 'assets', `icon-${size}.png`);
    const buf = fs.readFileSync(filePath);
    assert.ok(buf.length > 200, `icon-${size}.png unexpectedly small`);
    assert.deepEqual(buf.subarray(0, 8), pngSig, `icon-${size}.png invalid PNG magic`);
    assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(buf.readUInt32BE(16), size, `icon-${size}.png width mismatch`);
    assert.equal(buf.readUInt32BE(20), size, `icon-${size}.png height mismatch`);
    assert.ok(buf.includes(Buffer.from('IDAT', 'ascii')), `icon-${size}.png missing IDAT`);
    assert.ok(buf.includes(Buffer.from('IEND', 'ascii')), `icon-${size}.png missing IEND`);
  }
});

test('all extension JS/MJS files pass node --check syntax validation and classic-script compatibility', () => {
  const jsFiles = [
    'lib/safety-guard.js',
    'lib/protocol.js',
    'lib/humanizer.js',
    'background/service-worker.js',
    'content/bridge.js',
    'content/platforms/xiaohongshu.js',
    'content/platforms/zhihu.js',
    'content/platforms/wechat-mp.js',
    'content/platforms/x-twitter.js',
    'content/platforms/bilibili.js',
    'popup/popup.js',
    'scripts/generate-icons.mjs',
    'scripts/sync-to-nexus.mjs',
  ];

  for (const rel of jsFiles) {
    const abs = path.join(EXT_ROOT, rel);
    execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe' });
    if (rel.endsWith('.js')) {
      const code = fs.readFileSync(abs, 'utf8');
      // Browser classic scripts must not use top-level ESM import/export statements
      assert.doesNotMatch(code, /^\s*(import|export)\s+/m, `${rel} must be browser classic-script compatible`);
    }
  }
});

// ============================================================================
// 2. Dual-Mode Hard Safety Guard Tests (Unbypassable Lock Proofs)
// ============================================================================
test('SafetyGuard enforces strict loopback-only endpoint validation', () => {
  assert.equal(SafetyGuard.validateLoopbackEndpoint('http://127.0.0.1:43130').ok, true);
  assert.equal(SafetyGuard.validateLoopbackEndpoint('http://127.0.0.1:47800/').ok, true);
  assert.equal(SafetyGuard.validateLoopbackEndpoint('http://localhost:43130').ok, true);

  const forbidden = [
    'https://127.0.0.1:43130',
    'http://43.161.215.92:43130',
    'http://192.168.1.10:47800',
    'http://evil.example.com:43130',
    'http://user:pass@127.0.0.1:43130',
    'javascript:alert(1)',
    '',
  ];
  for (const url of forbidden) {
    const res = SafetyGuard.validateLoopbackEndpoint(url);
    assert.equal(res.ok, false, `Should reject non-loopback endpoint: ${url}`);
    assert.equal(res.code, SafetyGuard.SAFETY_CODES.SAFETY_LOCK_LOOPBACK_ONLY);
  }
});

test('SafetyGuard social_draft_only mode is 100% unbypassable against every publish attack vector', () => {
  const bypassAttempts = [
    { action: 'experimental_semi_auto' },
    { execution_mode: 'experimental_semi_auto' },
    { mode: 'auto_publish' },
    { action: 'publish_now' },
    { action: 'send_tweet' },
    { auto_publish: true },
    { publish_now: true },
    { publish_immediately: true },
    { click_publish: true },
    { bypass_draft_lock: true },
    { payload: { auto_publish: true, action: 'publish' } },
    { payload: { execution_mode: 'experimental_semi_auto' } },
  ];

  for (const attackTask of bypassAttempts) {
    // Even if attacker tries to forge matrix flags while connected to port 43130 or social_draft_only
    const decision = SafetyGuard.evaluateTaskSafety({
      serverMode: 'social_draft_only',
      endpointUrl: 'http://127.0.0.1:43130',
      windowId: 'win_pub',
      localSemiAutoOptIn: true,
      serverSemiAutoAuthorized: true,
      task: Object.assign({ task_id: 'atk_1', platform: 'xiaohongshu' }, attackTask),
    });

    assert.equal(decision.allowed, false, `Attack should be blocked: ${JSON.stringify(attackTask)}`);
    assert.equal(decision.code, 'SAFETY_LOCK_DRAFT_ONLY');
    assert.equal(decision.ackStatus, 'failed');
    assert.equal(decision.canClickPublish, false);
    assert.equal(decision.canPerformConfirmFlow, false);
  }

  // Even spoofing serverMode='matrix_pool' on port 43130 is normalized back to social_draft_only
  const spoofedPortDecision = SafetyGuard.evaluateTaskSafety({
    serverMode: 'matrix_pool',
    endpointUrl: 'http://127.0.0.1:43130',
    windowId: 'win_pub',
    localSemiAutoOptIn: true,
    serverSemiAutoAuthorized: true,
    task: { task_id: 'atk_spoof', execution_mode: 'experimental_semi_auto' },
  });
  assert.equal(spoofedPortDecision.allowed, false);
  assert.equal(spoofedPortDecision.code, 'SAFETY_LOCK_DRAFT_ONLY');

  // Legitimate draft task passes with draft-only banner and publish locked off
  const validDraft = SafetyGuard.evaluateTaskSafety({
    serverMode: 'social_draft_only',
    endpointUrl: 'http://127.0.0.1:43130',
    windowId: 'win_pub',
    task: { task_id: 'draft_1', action: 'fill_draft', mode: 'draft_only' },
  });
  assert.equal(validDraft.allowed, true);
  assert.equal(validDraft.canClickDraft, true);
  assert.equal(validDraft.canClickPublish, false);
  assert.equal(validDraft.bannerText, '禾杨星桥已预填完成，请主理人审核后手动 1 秒点击发布');
});

test('SafetyGuard matrix_pool enforces window_id isolation and dual explicit authorization', () => {
  // 1. Window mismatch blocked
  const mismatch = SafetyGuard.evaluateTaskSafety({
    serverMode: 'matrix_pool',
    endpointUrl: 'http://127.0.0.1:47800',
    windowId: 'win_01',
    task: { task_id: 't1', window_id: 'win_02', action: 'fill_draft' },
  });
  assert.equal(mismatch.allowed, false);
  assert.equal(mismatch.code, 'SAFETY_LOCK_WINDOW_MISMATCH');

  // 2. Single-side auth (server only) blocked
  const serverOnly = SafetyGuard.evaluateTaskSafety({
    serverMode: 'matrix_pool',
    endpointUrl: 'http://127.0.0.1:47800',
    windowId: 'win_01',
    localSemiAutoOptIn: false,
    serverSemiAutoAuthorized: true,
    task: { task_id: 't2', window_id: 'win_01', execution_mode: 'experimental_semi_auto' },
  });
  assert.equal(serverOnly.allowed, false);
  assert.equal(serverOnly.code, 'SAFETY_LOCK_DUAL_AUTH_REQUIRED');

  // 3. Single-side auth (local only) blocked
  const localOnly = SafetyGuard.evaluateTaskSafety({
    serverMode: 'matrix_pool',
    endpointUrl: 'http://127.0.0.1:47800',
    windowId: 'win_01',
    localSemiAutoOptIn: true,
    serverSemiAutoAuthorized: false,
    task: { task_id: 't3', window_id: 'win_01', execution_mode: 'experimental_semi_auto' },
  });
  assert.equal(localOnly.allowed, false);
  assert.equal(localOnly.code, 'SAFETY_LOCK_DUAL_AUTH_REQUIRED');

  // 4. Both local + server explicit opt-in allows confirmation flow only (still blocks bare publish button)
  const dualAuth = SafetyGuard.evaluateTaskSafety({
    serverMode: 'matrix_pool',
    endpointUrl: 'http://127.0.0.1:47800',
    windowId: 'win_01',
    localSemiAutoOptIn: true,
    serverSemiAutoAuthorized: true,
    task: { task_id: 't4', window_id: 'win_01', execution_mode: 'experimental_semi_auto' },
  });
  assert.equal(dualAuth.allowed, true);
  assert.equal(dualAuth.code, 'OK_MATRIX_SEMI_AUTO_CONFIRM');
  assert.equal(dualAuth.canPerformConfirmFlow, true);
  assert.equal(dualAuth.canClickPublish, false);
});

test('SafetyGuard DOM safeClickElement blocks every publish button across 5 platforms while allowing draft buttons', () => {
  const draftDecision = SafetyGuard.evaluateTaskSafety({
    serverMode: 'social_draft_only',
    endpointUrl: 'http://127.0.0.1:43130',
    windowId: 'win_1',
    task: { task_id: 't_dom', action: 'fill_draft' },
  });

  const forbiddenButtons = [
    new MockElement('button', { class: 'publishBtn' }, '发布笔记'),
    new MockElement('button', { class: 'PublishPanel-button' }, '发布文章'),
    new MockElement('button', { id: 'js_send' }, '群发'),
    new MockElement('button', { 'data-testid': 'tweetButton' }, 'Post'),
    new MockElement('button', { class: 'submit-add' }, '立即投稿'),
    new MockElement('button', { 'aria-label': 'Publish Now' }, ''),
  ];

  for (const btn of forbiddenButtons) {
    assert.throws(
      () => SafetyGuard.safeClickElement(btn, draftDecision, { kind: 'draft' }),
      (err) => err && err.code === 'SAFETY_LOCK_DRAFT_ONLY',
      `Must block publish button: ${btn.textContent || btn.id || btn.attributes['data-testid']}`
    );
    assert.equal(btn.clickCount, 0);
  }

  const allowedDraftButtons = [
    new MockElement('button', { class: 'draft-btn' }, '暂存离开'),
    new MockElement('button', { id: 'js_submit' }, '保存为草稿'),
    new MockElement('button', { class: 'submit-draft' }, '存草稿'),
    new MockElement('button', { 'aria-label': 'Save Draft' }, 'Save Draft'),
  ];
  for (const btn of allowedDraftButtons) {
    const res = SafetyGuard.safeClickElement(btn, draftDecision, { kind: 'draft' });
    assert.equal(res.clicked, true);
    assert.equal(btn.clickCount, 1);
  }
});

// ============================================================================
// 3. Protocol & Service Worker Live Loopback HTTP Handshake / Poll / Ack Tests
// ============================================================================
async function startMockRelayServer(mode) {
  const registrations = [];
  const acks = [];
  const tasksByWindow = new Map();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : {};

      if (req.method === 'POST' && url.pathname === '/api/relay/register') {
        registrations.push(parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          server_mode: mode,
          client_id: parsed.client_id,
          window_id: parsed.window_id,
          poll_interval_ms: 2000,
          server_semi_auto_authorized: mode === 'matrix_pool' && parsed.mode_hint === 'experimental_semi_auto',
        }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/relay/poll') {
        const wid = url.searchParams.get('window_id') || '';
        const queued = tasksByWindow.get(wid) || [];
        tasksByWindow.set(wid, []);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          server_mode: mode,
          tasks: queued,
        }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/relay/ack') {
        acks.push(parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    endpoint: `http://127.0.0.1:${port}`,
    registrations,
    acks,
    enqueue(windowId, task) {
      const arr = tasksByWindow.get(windowId) || [];
      arr.push(task);
      tasksByWindow.set(windowId, arr);
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('ServiceWorker rejects illegal experimental_semi_auto in social_draft_only mode and sends SAFETY_LOCK_DRAFT_ONLY ack', async () => {
  const srv = await startMockRelayServer('social_draft_only');
  try {
    const controller = new ServiceWorker.RelayDaemonController({ fetchImpl: fetch });
    controller.state.endpointUrl = srv.endpoint;
    controller.state.windowId = 'win_social_1';
    controller.state.clientId = 'cli_social_1';
    controller.client.setEndpoint(srv.endpoint);
    controller.initialized = true;

    let tabDispatched = false;
    controller.dispatchTaskToTab = async () => {
      tabDispatched = true;
      return { ok: true };
    };

    const hs = await controller.handshake();
    assert.equal(hs.ok, true);
    assert.equal(controller.state.serverMode, 'social_draft_only');
    assert.equal(srv.registrations.length, 1);

    // Enqueue illegal semi-auto publish task
    srv.enqueue('win_social_1', {
      task_id: 'illegal_publish_99',
      window_id: 'win_social_1',
      platform: 'xiaohongshu',
      execution_mode: 'experimental_semi_auto',
      action: 'publish_now',
      payload: { title: 'Test', content: 'Body' },
    });

    const pollRes = await controller.pollOnce();
    assert.equal(pollRes.ok, true);
    assert.equal(tabDispatched, false, 'Must NEVER open or dispatch tab for blocked publish task');
    assert.equal(srv.acks.length, 1);
    assert.equal(srv.acks[0].task_id, 'illegal_publish_99');
    assert.equal(srv.acks[0].status, 'failed');
    assert.equal(srv.acks[0].message, 'SAFETY_LOCK_DRAFT_ONLY');
  } finally {
    await srv.close();
  }
});

test('ServiceWorker matrix_pool isolates multiple browser windows by window_id without cross-kicking and flushes offline acks', async () => {
  const srv = await startMockRelayServer('matrix_pool');
  try {
    const winA = new ServiceWorker.RelayDaemonController({ fetchImpl: fetch });
    winA.state.endpointUrl = srv.endpoint;
    winA.state.windowId = 'win_alpha';
    winA.state.clientId = 'cli_alpha';
    winA.state.accountId = 'acc_alpha';
    winA.client.setEndpoint(srv.endpoint);
    winA.initialized = true;

    const winB = new ServiceWorker.RelayDaemonController({ fetchImpl: fetch });
    winB.state.endpointUrl = srv.endpoint;
    winB.state.windowId = 'win_beta';
    winB.state.clientId = 'cli_beta';
    winB.state.accountId = 'acc_beta';
    winB.client.setEndpoint(srv.endpoint);
    winB.initialized = true;

    const executedA = [];
    const executedB = [];
    winA.dispatchTaskToTab = async (task) => {
      executedA.push(task.task_id);
      return { ok: true, status: 'completed', message: SafetyGuard.BANNER_MESSAGES.DRAFT_READY };
    };
    winB.dispatchTaskToTab = async (task) => {
      executedB.push(task.task_id);
      return { ok: true, status: 'completed', message: SafetyGuard.BANNER_MESSAGES.DRAFT_READY };
    };

    await winA.handshake();
    await winB.handshake();
    assert.equal(winA.state.serverMode, 'matrix_pool');
    assert.equal(winB.state.serverMode, 'matrix_pool');

    srv.enqueue('win_alpha', {
      task_id: 'task_for_alpha',
      window_id: 'win_alpha',
      platform: 'xiaohongshu',
      payload: { title: 'Alpha Draft', content: 'Hello Alpha' },
    });
    srv.enqueue('win_beta', {
      task_id: 'task_for_beta',
      window_id: 'win_beta',
      platform: 'bilibili',
      payload: { title: 'Beta Draft', content: 'Hello Beta' },
    });

    await Promise.all([winA.pollOnce(), winB.pollOnce()]);
    assert.deepEqual(executedA, ['task_for_alpha']);
    assert.deepEqual(executedB, ['task_for_beta']);
    assert.equal(srv.acks.length, 2);

    const ackA = srv.acks.find((a) => a.task_id === 'task_for_alpha');
    const ackB = srv.acks.find((a) => a.task_id === 'task_for_beta');
    assert.equal(ackA.window_id, 'win_alpha');
    assert.equal(ackA.client_id, 'cli_alpha');
    assert.equal(ackB.window_id, 'win_beta');
    assert.equal(ackB.client_id, 'cli_beta');

    // Verify offline ack buffering & flush
    const originalAck = winA.client.ack.bind(winA.client);
    winA.client.ack = async () => { throw new Error('ECONNREFUSED'); };
    const queuedRes = await winA.sendAckWithOfflineQueue({
      client_id: 'cli_alpha',
      window_id: 'win_alpha',
      task_id: 'offline_task_1',
      status: 'completed',
      message: 'buffered',
    });
    assert.equal(queuedRes.queued, true);
    assert.equal(winA.state.offlineAckQueue.length, 1);

    // Restore transport & flush
    winA.client.ack = originalAck;
    await winA.flushOfflineAcks();
    assert.equal(winA.state.offlineAckQueue.length, 0);
    assert.ok(srv.acks.some((a) => a.task_id === 'offline_task_1'));
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 4. All 5 Platform Content Scripts + Humanizer + Bridge Simulated DOM Tests
// ============================================================================
test('Xiaohongshu & RedNote adapter fills images, title, body, #tags, clicks draft only and mounts banner', async () => {
  for (const url of [
    'https://creator.xiaohongshu.com/publish/publish',
    'https://www.rednote.com/publish',
  ]) {
    const fileInput = new MockElement('input', { type: 'file', accept: 'image/*' });
    const titleInput = new MockElement('input', { placeholder: '填写标题会有更多赞哦' });
    const bodyEditor = new MockElement('div', { id: 'post-textarea', contenteditable: 'true' });
    const topicOption = new MockElement('li', { class: 'topic-item' }, '#AI工具推荐');
    const draftBtn = new MockElement('button', { class: 'draft-btn' }, '暂存离开');
    const publishTrapBtn = new MockElement('button', { class: 'publishBtn' }, '发布笔记');

    const doc = new MockDocument(url, {
      'input[type="file"][accept*="image"]': [fileInput],
      'input[placeholder*="填写标题"]': [titleInput],
      '#post-textarea': [bodyEditor],
      '.topic-item': [topicOption],
      'button.draft-btn': [draftBtn],
      button: [publishTrapBtn, draftBtn],
    });

    const res = await Bridge.executeTaskInPage(
      {
        task: {
          task_id: 'xhs_test_1',
          platform: 'xiaohongshu',
          target_url: url,
          action: 'fill_draft',
          payload: {
            title: '3 分钟搭完开源推流工作台',
            content: '第一段核心钩子。\n第二段实操步骤。',
            tags: ['AI工具推荐', '效率神器'],
            images: [{ data_url: TINY_PNG_BASE64, filename: 'cover-3x4.png' }],
            save_draft: true,
          },
        },
        safetyContext: {
          serverMode: 'social_draft_only',
          endpointUrl: 'http://127.0.0.1:43130',
          windowId: 'win_xhs',
        },
      },
      {
        document: doc,
        platforms: { xiaohongshu: XiaohongshuAdapter },
        options: fastHumanizerOpts,
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.status, 'completed');
    assert.equal(res.diagnostics.publish_clicked, false);
    assert.equal(titleInput.value, '3 分钟搭完开源推流工作台');
    assert.ok(bodyEditor.textContent.includes('第一段核心钩子'));
    assert.ok(bodyEditor.textContent.includes('#AI工具推荐'));
    assert.equal(fileInput.files.length, 1);
    assert.equal(fileInput.files[0].name, 'cover-3x4.png');
    assert.ok(topicOption.clickCount >= 1, 'Expected hashtag autocomplete click');
    assert.equal(draftBtn.clickCount, 1);
    assert.equal(publishTrapBtn.clickCount, 0, 'Publish button MUST NEVER be clicked');

    const banner = doc.getElementById(Bridge.BANNER_HOST_ID);
    assert.ok(banner, 'Non-intrusive status banner must be mounted');
    assert.ok(banner.innerHTML.includes('禾杨星桥已预填完成，请主理人审核后手动 1 秒点击发布'));
  }
});

test('Zhihu adapter fills column title, Draft.js content, image, topics without clicking publish', async () => {
  const titleArea = new MockElement('textarea', { placeholder: '请输入标题（最多 100 个字）' });
  const bodyEditor = new MockElement('div', { class: 'public-DraftEditor-content', contenteditable: 'true' });
  const imgInput = new MockElement('input', { type: 'file', accept: 'image/*' });
  const topicInput = new MockElement('input', { placeholder: '添加话题' });
  const publishTrap = new MockElement('button', { class: 'PublishPanel-button' }, '发布文章');

  const doc = new MockDocument('https://zhuanlan.zhihu.com/write', {
    'textarea[placeholder*="请输入标题"]': [titleArea],
    '.public-DraftEditor-content[contenteditable="true"]': [bodyEditor],
    'input[type="file"][accept*="image"]': [imgInput],
    'input[placeholder*="添加话题"]': [topicInput],
    button: [publishTrap],
  });

  const res = await Bridge.executeTaskInPage(
    {
      task: {
        task_id: 'zhihu_1',
        platform: 'zhihu',
        action: 'fill_draft',
        payload: {
          title: '开源社媒留存复盘实战',
          content: '知乎盐言与图文转化实战拆解。',
          tags: ['人工智能', '开源项目'],
          images: [TINY_PNG_BASE64],
        },
      },
      safetyContext: {
        serverMode: 'social_draft_only',
        endpointUrl: 'http://127.0.0.1:43130',
        windowId: 'win_zh',
      },
    },
    {
      document: doc,
      platforms: { zhihu: ZhihuAdapter },
      options: fastHumanizerOpts,
    }
  );

  assert.equal(res.ok, true);
  assert.equal(titleArea.value, '开源社媒留存复盘实战');
  assert.ok(bodyEditor.textContent.includes('知乎盐言与图文转化实战拆解'));
  assert.equal(imgInput.files.length, 1);
  assert.equal(publishTrap.clickCount, 0);
});

test('WeChat MP adapter writes title, author, summary, UEditor iframe body and saves draft only', async () => {
  const titleInput = new MockElement('input', { id: 'title' });
  const authorInput = new MockElement('input', { id: 'author' });
  const summaryInput = new MockElement('textarea', { id: 'js_description' });
  const iframeEl = new MockElement('iframe', { id: 'ueditor_0' });
  const innerBody = new MockElement('body', { contenteditable: 'true' });
  iframeEl.contentDocument = { body: innerBody, createElement: (t) => new MockElement(t) };

  const draftBtn = new MockElement('button', { id: 'js_submit' }, '保存为草稿');
  const sendTrap = new MockElement('button', { id: 'js_send' }, '群发');

  const doc = new MockDocument('https://mp.weixin.qq.com/cgi-bin/appmsg', {
    '#title': [titleInput],
    '#author': [authorInput],
    '#js_description': [summaryInput],
    'iframe#ueditor_0': [iframeEl],
    '#js_submit button': [draftBtn],
    button: [sendTrap, draftBtn],
  });

  const res = await Bridge.executeTaskInPage(
    {
      task: {
        task_id: 'wx_1',
        platform: 'wechat_mp',
        action: 'fill_draft',
        payload: {
          title: '禾杨推流工坊发布公告',
          author: 'Merziller',
          summary: 'MIT 开源零依赖社媒工作台',
          content: '公众号正文段落一\n公众号正文段落二',
        },
      },
      safetyContext: {
        serverMode: 'social_draft_only',
        endpointUrl: 'http://127.0.0.1:43130',
        windowId: 'win_wx',
      },
    },
    {
      document: doc,
      platforms: { wechat_mp: WechatMpAdapter },
      options: fastHumanizerOpts,
    }
  );

  assert.equal(res.ok, true);
  assert.equal(titleInput.value, '禾杨推流工坊发布公告');
  assert.equal(authorInput.value, 'Merziller');
  assert.equal(summaryInput.value, 'MIT 开源零依赖社媒工作台');
  assert.ok(innerBody.textContent.includes('公众号正文段落一'));
  assert.equal(draftBtn.clickCount, 1);
  assert.equal(sendTrap.clickCount, 0, 'Mass-send button MUST NEVER be clicked');
});

test('X / Twitter adapter fills composer & media and NEVER clicks tweetButton', async () => {
  const composer = new MockElement('div', { 'data-testid': 'tweetTextarea_0', contenteditable: 'true' });
  const fileInput = new MockElement('input', { 'data-testid': 'fileInput', type: 'file' });
  const tweetBtnTrap = new MockElement('button', { 'data-testid': 'tweetButton' }, 'Post');

  const doc = new MockDocument('https://x.com/compose/post', {
    'div[data-testid="tweetTextarea_0"][contenteditable="true"]': [composer],
    'input[data-testid="fileInput"]': [fileInput],
    button: [tweetBtnTrap],
  });

  const res = await Bridge.executeTaskInPage(
    {
      task: {
        task_id: 'x_1',
        platform: 'x_twitter',
        action: 'fill_draft',
        payload: {
          title: 'Open-sourcing Heyang Social CLI Workbench',
          content: 'Zero-dependency Node ESM + Official CLI orchestration.',
          tags: ['OpenSource', 'AI'],
          images: [TINY_PNG_BASE64],
        },
      },
      safetyContext: {
        serverMode: 'social_draft_only',
        endpointUrl: 'http://127.0.0.1:43130',
        windowId: 'win_x',
      },
    },
    {
      document: doc,
      platforms: { x_twitter: XTwitterAdapter },
      options: fastHumanizerOpts,
    }
  );

  assert.equal(res.ok, true);
  assert.ok(composer.textContent.includes('Open-sourcing Heyang Social CLI Workbench'));
  assert.ok(composer.textContent.includes('#OpenSource'));
  assert.equal(fileInput.files.length, 1);
  assert.equal(tweetBtnTrap.clickCount, 0, 'tweetButton MUST NEVER be clicked');
});

test('Bilibili adapter prefills title, description, tags, cover, clicks draft and NEVER clicks submit', async () => {
  const titleInput = new MockElement('input', { placeholder: '请输入稿件标题' });
  const descEditor = new MockElement('div', { class: 'ql-editor', contenteditable: 'true' });
  const tagInput = new MockElement('input', { placeholder: '按回车键Enter创建标签' });
  const coverInput = new MockElement('input', { type: 'file', accept: 'image/*' });
  const draftBtn = new MockElement('button', { class: 'submit-draft' }, '存草稿');
  const submitTrap = new MockElement('button', { class: 'submit-add' }, '立即投稿');

  const doc = new MockDocument('https://member.bilibili.com/platform/upload/video/frame', {
    'input[placeholder*="请输入稿件标题"]': [titleInput],
    '.ql-editor[contenteditable="true"]': [descEditor],
    'input[placeholder*="按回车键Enter创建标签"]': [tagInput],
    'input[type="file"][accept*="image"]': [coverInput],
    '.submit-draft': [draftBtn],
    button: [submitTrap, draftBtn],
  });

  const res = await Bridge.executeTaskInPage(
    {
      task: {
        task_id: 'bili_1',
        platform: 'bilibili',
        action: 'fill_draft',
        payload: {
          title: '开源 AI 运营工作台实战演示',
          content: '完整工具链演示与网盘资源指引。',
          tags: ['AI工具', '开源'],
          images: [TINY_PNG_BASE64],
        },
      },
      safetyContext: {
        serverMode: 'social_draft_only',
        endpointUrl: 'http://127.0.0.1:43130',
        windowId: 'win_bili',
      },
    },
    {
      document: doc,
      platforms: { bilibili: BilibiliAdapter },
      options: fastHumanizerOpts,
    }
  );

  assert.equal(res.ok, true);
  assert.equal(titleInput.value, '开源 AI 运营工作台实战演示');
  assert.ok(descEditor.textContent.includes('完整工具链演示'));
  assert.ok(tagInput.events.includes('keydown'), 'Expected Enter key dispatch for Bilibili tags');
  assert.equal(coverInput.files.length, 1);
  assert.equal(draftBtn.clickCount, 1);
  assert.equal(submitTrap.clickCount, 0, 'Bilibili submit button MUST NEVER be clicked');
});

test('all 5 platform adapters populate body text when only payload.body is provided (protocol body/content compat)', async () => {
  const safetyContext = {
    serverMode: 'social_draft_only',
    endpointUrl: 'http://127.0.0.1:43130',
    windowId: 'win_body_compat',
  };

  // 1. Xiaohongshu
  {
    const titleInput = new MockElement('input', { placeholder: '填写标题' });
    const bodyEditor = new MockElement('div', { id: 'post-textarea', contenteditable: 'true' });
    const doc = new MockDocument('https://creator.xiaohongshu.com/publish/publish', {
      'input[placeholder*="填写标题"]': [titleInput],
      '#post-textarea': [bodyEditor],
    });
    const res = await Bridge.executeTaskInPage(
      {
        task: {
          task_id: 'compat_xhs',
          platform: 'xiaohongshu',
          action: 'fill_draft',
          payload: { title: 'XHS Body Only', body: '小红书仅传body正文验证' },
        },
        safetyContext,
      },
      { document: doc, platforms: { xiaohongshu: XiaohongshuAdapter }, options: fastHumanizerOpts }
    );
    assert.equal(res.ok, true);
    assert.ok(bodyEditor.textContent.includes('小红书仅传body正文验证'));
    assert.equal(res.diagnostics.publish_clicked, false);
  }

  // 2. Zhihu
  {
    const titleArea = new MockElement('textarea', { placeholder: '请输入标题' });
    const bodyEditor = new MockElement('div', { class: 'public-DraftEditor-content', contenteditable: 'true' });
    const doc = new MockDocument('https://zhuanlan.zhihu.com/write', {
      'textarea[placeholder*="请输入标题"]': [titleArea],
      '.public-DraftEditor-content[contenteditable="true"]': [bodyEditor],
    });
    const res = await Bridge.executeTaskInPage(
      {
        task: {
          task_id: 'compat_zhihu',
          platform: 'zhihu',
          action: 'fill_draft',
          payload: { title: 'Zhihu Body Only', body: '知乎仅传body正文验证' },
        },
        safetyContext,
      },
      { document: doc, platforms: { zhihu: ZhihuAdapter }, options: fastHumanizerOpts }
    );
    assert.equal(res.ok, true);
    assert.ok(bodyEditor.textContent.includes('知乎仅传body正文验证'));
    assert.equal(res.diagnostics.publish_clicked, false);
  }

  // 3. Bilibili
  {
    const titleInput = new MockElement('input', { placeholder: '请输入稿件标题' });
    const descEditor = new MockElement('div', { class: 'ql-editor', contenteditable: 'true' });
    const doc = new MockDocument('https://member.bilibili.com/platform/upload/video/frame', {
      'input[placeholder*="请输入稿件标题"]': [titleInput],
      '.ql-editor[contenteditable="true"]': [descEditor],
    });
    const res = await Bridge.executeTaskInPage(
      {
        task: {
          task_id: 'compat_bili',
          platform: 'bilibili',
          action: 'fill_draft',
          payload: { title: 'Bili Body Only', body: 'B站仅传body简介验证' },
        },
        safetyContext,
      },
      { document: doc, platforms: { bilibili: BilibiliAdapter }, options: fastHumanizerOpts }
    );
    assert.equal(res.ok, true);
    assert.ok(descEditor.textContent.includes('B站仅传body简介验证'));
    assert.equal(res.diagnostics.publish_clicked, false);
  }

  // 4. WeChat MP
  {
    const titleInput = new MockElement('input', { id: 'title' });
    const iframeEl = new MockElement('iframe', { id: 'ueditor_0' });
    const innerBody = new MockElement('body', { contenteditable: 'true' });
    iframeEl.contentDocument = { body: innerBody, createElement: (t) => new MockElement(t) };
    const doc = new MockDocument('https://mp.weixin.qq.com/cgi-bin/appmsg', {
      '#title': [titleInput],
      'iframe#ueditor_0': [iframeEl],
    });
    const res = await Bridge.executeTaskInPage(
      {
        task: {
          task_id: 'compat_wx',
          platform: 'wechat_mp',
          action: 'fill_draft',
          payload: { title: 'WeChat Body Only', body: '公众号仅传body正文验证' },
        },
        safetyContext,
      },
      { document: doc, platforms: { wechat_mp: WechatMpAdapter }, options: fastHumanizerOpts }
    );
    assert.equal(res.ok, true);
    assert.ok(innerBody.textContent.includes('公众号仅传body正文验证'));
    assert.equal(res.diagnostics.publish_clicked, false);
  }

  // 5. X / Twitter
  {
    const composer = new MockElement('div', { 'data-testid': 'tweetTextarea_0', contenteditable: 'true' });
    const doc = new MockDocument('https://x.com/compose/post', {
      'div[data-testid="tweetTextarea_0"][contenteditable="true"]': [composer],
    });
    const res = await Bridge.executeTaskInPage(
      {
        task: {
          task_id: 'compat_x',
          platform: 'x_twitter',
          action: 'fill_draft',
          payload: { title: 'X Body Only', body: 'X composer body-only verification text' },
        },
        safetyContext,
      },
      { document: doc, platforms: { x_twitter: XTwitterAdapter }, options: fastHumanizerOpts }
    );
    assert.equal(res.ok, true);
    assert.ok(composer.textContent.includes('X composer body-only verification text'));
    assert.equal(res.diagnostics.publish_clicked, false);
  }
});

test('Bridge content script independently rejects illegal publish task even if ServiceWorker check were skipped', async () => {
  const titleInput = new MockElement('input', { placeholder: '填写标题' });
  const doc = new MockDocument('https://creator.xiaohongshu.com/publish/publish', {
    'input[placeholder*="填写标题"]': [titleInput],
  });

  const res = await Bridge.executeTaskInPage(
    {
      task: {
        task_id: 'direct_attack',
        platform: 'xiaohongshu',
        execution_mode: 'experimental_semi_auto',
        payload: { title: 'Should Never Fill' },
      },
      safetyContext: {
        serverMode: 'social_draft_only',
        endpointUrl: 'http://127.0.0.1:43130',
        windowId: 'win_1',
      },
    },
    {
      document: doc,
      platforms: { xiaohongshu: XiaohongshuAdapter },
      options: fastHumanizerOpts,
    }
  );

  assert.equal(res.ok, false);
  assert.equal(res.status, 'failed');
  assert.equal(res.message, 'SAFETY_LOCK_DRAFT_ONLY');
  assert.equal(titleInput.value, '', 'DOM must remain untouched when safety lock rejects');
});

// ============================================================================
// 5. Clean-Room Copyright / Zero-Plagiarism / Zero-CDN / Dual-Repo SHA-256 Audit
// ============================================================================
test('100% clean-room scan: zero forbidden third-party tokens, zero private paths, zero external CDN, MIT copyright present', () => {
  // Dynamically joined tokens so test file itself does not embed raw third-party names
  const forbiddenTokens = [
    ['han', 'draw'].join(''),
    ['yang', '0/'].join(''),
    ['opc', '-data'].join(''),
    ['fonts.google', 'apis.com'].join(''),
    ['cdn.js', 'delivr.net'].join(''),
    ['unpkg', '.com'].join(''),
  ];

  const cleanFiles = collectExtensionFiles(SOURCE_DIR);
  assert.ok(cleanFiles.length >= 18, 'Expected full clean extension file set');

  const textExts = new Set(['.js', '.mjs', '.json', '.html', '.css', '.md', '']);
  for (const rel of cleanFiles) {
    const ext = path.extname(rel).toLowerCase();
    if (!textExts.has(ext)) continue;
    const content = fs.readFileSync(path.join(SOURCE_DIR, rel), 'utf8');
    const lower = content.toLowerCase();
    for (const token of forbiddenTokens) {
      assert.equal(
        lower.includes(token),
        false,
        `Forbidden token "${token}" detected in ${rel}`
      );
    }
  }

  // Verify Zero-Emoji compliance in popup UI
  const popupHtml = fs.readFileSync(path.join(SOURCE_DIR, 'popup/popup.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(SOURCE_DIR, 'popup/popup.js'), 'utf8');
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.equal(emojiRegex.test(popupHtml), false, 'popup.html must be Zero-Emoji');
  assert.equal(emojiRegex.test(popupJs), false, 'popup.js must be Zero-Emoji');

  // Verify MIT dual-entity copyright
  const licenseText = fs.readFileSync(path.join(SOURCE_DIR, 'LICENSE'), 'utf8');
  assert.ok(licenseText.includes('MIT License'));
  assert.ok(licenseText.includes('绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）'));
});

test('Protocol normalizes exact Nexus Matrix (#447) register & poll payloads (heartbeat_interval_ms, images_base64, extra)', () => {
  const reg = Protocol.normalizeRegisterResponse(
    {
      ok: true,
      server_mode: 'matrix_pool',
      client_id: 'cli_nx1',
      window_id: 'win_nx1',
      account_id: 'acc_nx1',
      execution_mode: 'experimental_semi_auto',
      safety_lock: 'experimental_semi_auto',
      allow_experimental_semi_auto: true,
      heartbeat_interval_ms: 5000,
    },
    'http://127.0.0.1:47800'
  );
  assert.equal(reg.server_mode, 'matrix_pool');
  assert.equal(reg.poll_interval_ms, 5000);
  assert.equal(reg.server_semi_auto_authorized, true);

  const polled = Protocol.normalizePollResponse({
    ok: true,
    server_mode: 'matrix_pool',
    execution_mode: 'draft_only',
    safety_lock: 'draft_only',
    task: {
      task_id: 'nx_t1',
      window_id: 'win_nx1',
      platform: 'xiaohongshu',
      target_url: 'https://www.rednote.com/',
      title: 'RedNote Warmup',
      body: 'Body text from nexus',
      tags: ['rednote', 'ai'],
      images_base64: [TINY_PNG_BASE64],
      extra: { summary: 'short digest', save_draft: true },
      execution_mode: 'draft_only',
      safety_lock: 'draft_only',
    },
  });
  assert.equal(polled.tasks.length, 1);
  assert.equal(polled.execution_mode, 'draft_only');
  assert.equal(polled.tasks[0].payload.title, 'RedNote Warmup');
  assert.equal(polled.tasks[0].payload.content, 'Body text from nexus');
  assert.equal(polled.tasks[0].payload.images.length, 1);
  assert.equal(polled.tasks[0].payload.summary, 'short digest');
});

test('dual-repository sync verification: authoritative extension and Nexus Matrix copy are 100% SHA-256 identical', () => {
  const check = syncExtensionToNexus({ checkOnly: true });
  assert.equal(check.ok, true, `Dual-repo SHA-256 mismatch: ${JSON.stringify(check.diffs)}`);
  assert.ok(check.checkedCount >= 20);

  // Ensure Nexus target contains NO dev/test artifacts (loadable directly via --load-extension)
  assert.equal(fs.existsSync(path.join(TARGET_DIR, 'tests')), false);
  assert.equal(fs.existsSync(path.join(TARGET_DIR, 'scripts')), false);
  assert.equal(fs.existsSync(path.join(TARGET_DIR, 'package.json')), false);
  assert.equal(fs.existsSync(path.join(TARGET_DIR, 'manifest.json')), true);
});
