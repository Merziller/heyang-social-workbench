/**
 * Heyang Relay MV3 (禾杨星桥插件) - Humanized Input & DOM Injection Engine
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Capabilities:
 * - Randomized human typing cadence & chunked paste fallback
 * - Smooth viewport scrolling
 * - Native React / ProseMirror / Draft.js / Quill input, composition & change event dispatch
 * - Base64 -> Blob -> File -> DataTransfer image upload injector
 * - Hashtag (#) autocomplete dropdown simulation & selection
 * - Defensive multi-candidate selector wait with MutationObserver
 */
(function initHeyangHumanizer(globalScope) {
  'use strict';

  const SafetyGuard =
    (globalScope.HeyangRelay && globalScope.HeyangRelay.SafetyGuard) ||
    (typeof require === 'function' ? require('./safety-guard.js') : null);

  function defaultSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  function randomInt(min, max, rng) {
    const fn = typeof rng === 'function' ? rng : Math.random;
    return Math.floor(fn() * (max - min + 1)) + min;
  }

  function isElementVisible(el) {
    if (!el || typeof el !== 'object') return false;
    if (el.disabled === true) return false;
    if (el.hidden === true) return false;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) {
      return false;
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width === 0 && rect.height === 0 && el.tagName !== 'INPUT') {
        return false;
      }
    }
    return true;
  }

  function queryFirstMatching(root, selectors, options) {
    const doc = root || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    const opts = options && typeof options === 'object' ? options : {};
    const list = Array.isArray(selectors) ? selectors : [selectors];
    for (let i = 0; i < list.length; i += 1) {
      const sel = list[i];
      if (!sel || typeof sel !== 'string') continue;
      let nodes;
      try {
        nodes = doc.querySelectorAll(sel);
      } catch (_err) {
        continue;
      }
      for (let j = 0; j < nodes.length; j += 1) {
        const node = nodes[j];
        if (opts.allowHidden || isElementVisible(node)) {
          if (typeof opts.filter === 'function' && !opts.filter(node)) {
            continue;
          }
          return { element: node, selector: sel };
        }
      }
    }
    return null;
  }

  function waitForSelector(root, selectors, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const timeoutMs = Number(opts.timeoutMs ?? 6000);
    const intervalMs = Number(opts.intervalMs ?? 120);
    const immediate = queryFirstMatching(root, selectors, opts);
    if (immediate) return Promise.resolve(immediate);

    return new Promise((resolve) => {
      let settled = false;
      let observer = null;
      let pollTimer = null;
      let timeoutTimer = null;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (observer) {
          try { observer.disconnect(); } catch (_e) { /* ignore */ }
        }
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        resolve(result);
      };

      const check = () => {
        const hit = queryFirstMatching(root, selectors, opts);
        if (hit) finish(hit);
      };

      const targetNode = (root && (root.body || root.documentElement || root)) || null;
      if (typeof MutationObserver === 'function' && targetNode && typeof targetNode.nodeType === 'number') {
        try {
          observer = new MutationObserver(check);
          observer.observe(targetNode, { childList: true, subtree: true, attributes: true });
        } catch (_e) {
          observer = null;
        }
      }

      pollTimer = setInterval(check, intervalMs);
      timeoutTimer = setTimeout(() => finish(null), timeoutMs);
    });
  }

  async function smoothScrollIntoView(el, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const sleep = opts.sleep || defaultSleep;
    const speed = Number(opts.speedMultiplier ?? 1);
    if (!el) return;
    if (typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      } catch (_e) {
        try { el.scrollIntoView(true); } catch (_e2) { /* ignore */ }
      }
    }
    await sleep(Math.round(randomInt(80, 180, opts.rng) * speed));
  }

  function dispatchDomEvent(el, type, init) {
    if (!el || typeof el.dispatchEvent !== 'function') return false;
    let evt;
    const opts = Object.assign({ bubbles: true, cancelable: true }, init || {});
    try {
      if ((type === 'input' || type === 'beforeinput') && typeof InputEvent === 'function') {
        evt = new InputEvent(type, opts);
      } else if ((type === 'keydown' || type === 'keyup' || type === 'keypress') && typeof KeyboardEvent === 'function') {
        evt = new KeyboardEvent(type, opts);
      } else if (type.startsWith('composition') && typeof CompositionEvent === 'function') {
        evt = new CompositionEvent(type, opts);
      } else if (typeof Event === 'function') {
        evt = new Event(type, opts);
      } else {
        evt = { type, bubbles: true, cancelable: true };
      }
    } catch (_e) {
      evt = typeof Event === 'function' ? new Event(type, { bubbles: true, cancelable: true }) : { type };
    }
    return el.dispatchEvent(evt);
  }

  function setNativeInputValue(el, value) {
    const str = String(value ?? '');
    const view = (el && el.ownerDocument && el.ownerDocument.defaultView) || globalScope;
    const tag = String(el.tagName || '').toUpperCase();
    let setter = null;

    try {
      if (tag === 'TEXTAREA' && view.HTMLTextAreaElement) {
        setter = Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, 'value')?.set;
      } else if (tag === 'INPUT' && view.HTMLInputElement) {
        setter = Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')?.set;
      }
    } catch (_e) {
      setter = null;
    }

    if (typeof setter === 'function') {
      setter.call(el, str);
    } else {
      el.value = str;
    }
    // Reset React internal _valueTracker if present so React detects mutation
    if (el._valueTracker && typeof el._valueTracker.setValue === 'function') {
      try {
        el._valueTracker.setValue(str.slice(0, -1));
      } catch (_e) { /* ignore */ }
    }
  }

  function splitIntoHumanChunks(text, maxChunkLen) {
    const str = String(text || '');
    if (!str) return [];
    const limit = Math.max(1, Number(maxChunkLen || 4));
    const chunks = [];
    let i = 0;
    while (i < str.length) {
      const len = Math.min(limit, str.length - i);
      chunks.push(str.slice(i, i + len));
      i += len;
    }
    return chunks;
  }

  async function typeTextHumanized(el, text, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const sleep = opts.sleep || defaultSleep;
    const speed = Number(opts.speedMultiplier ?? 1);
    const content = String(text ?? '');
    if (!el) return { ok: false, method: 'none', length: 0 };

    await smoothScrollIntoView(el, opts);
    if (typeof el.focus === 'function') el.focus();
    dispatchDomEvent(el, 'focus');

    const isFormField = 'value' in el && !el.isContentEditable;
    if (isFormField) {
      const existing = opts.append ? String(el.value || '') : '';
      let current = existing;
      if (!opts.append) {
        setNativeInputValue(el, '');
        dispatchDomEvent(el, 'input', { inputType: 'deleteContentBackward', data: null });
      }

      // Chunked typing for natural rhythm without hanging on long text
      const chunkLen = content.length > 80 ? 12 : 3;
      const chunks = splitIntoHumanChunks(content, chunkLen);
      for (let i = 0; i < chunks.length; i += 1) {
        const piece = chunks[i];
        const hasCjk = /[\u4e00-\u9fff]/.test(piece);
        dispatchDomEvent(el, 'keydown', { key: piece[0] || 'Process' });
        if (hasCjk) {
          dispatchDomEvent(el, 'compositionstart', { data: '' });
          dispatchDomEvent(el, 'compositionupdate', { data: piece });
        }
        current += piece;
        setNativeInputValue(el, current);
        dispatchDomEvent(el, 'beforeinput', { inputType: 'insertText', data: piece });
        dispatchDomEvent(el, 'input', { inputType: 'insertText', data: piece });
        if (hasCjk) {
          dispatchDomEvent(el, 'compositionend', { data: piece });
        }
        dispatchDomEvent(el, 'keyup', { key: piece[piece.length - 1] || 'Process' });
        const jitter = /[。！？!?.，,；;\n]$/.test(piece)
          ? randomInt(90, 175, opts.rng)
          : randomInt(24, 72, opts.rng);
        await sleep(Math.round(jitter * speed));
      }
      dispatchDomEvent(el, 'change');
      return { ok: true, method: 'native_value_humanized', length: current.length };
    }

    return fillRichTextHumanized(el, content, opts);
  }

  function trySyntheticPaste(el, chunkText) {
    const view = (el && el.ownerDocument && el.ownerDocument.defaultView) || globalScope;
    if (typeof view.ClipboardEvent !== 'function' || typeof view.DataTransfer !== 'function') {
      return false;
    }
    try {
      const dt = new view.DataTransfer();
      dt.setData('text/plain', chunkText);
      const pasteEvent = new view.ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      const beforeText = String(el.innerText || el.textContent || '');
      el.dispatchEvent(pasteEvent);
      const afterText = String(el.innerText || el.textContent || '');
      return pasteEvent.defaultPrevented || afterText.length > beforeText.length;
    } catch (_e) {
      return false;
    }
  }

  function moveCaretToEnd(el) {
    const doc = el && el.ownerDocument;
    const view = doc && doc.defaultView;
    if (!doc || !view || typeof doc.createRange !== 'function' || typeof view.getSelection !== 'function') {
      return;
    }
    try {
      const range = doc.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = view.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (_e) { /* ignore */ }
  }

  async function fillRichTextHumanized(el, text, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const sleep = opts.sleep || defaultSleep;
    const speed = Number(opts.speedMultiplier ?? 1);
    const content = String(text ?? '');
    if (!el) return { ok: false, method: 'none', length: 0 };

    await smoothScrollIntoView(el, opts);
    if (typeof el.focus === 'function') el.focus();
    dispatchDomEvent(el, 'focus');

    const doc = el.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!opts.append) {
      if ('textContent' in el) el.textContent = '';
      if ('innerHTML' in el) el.innerHTML = '';
    }
    moveCaretToEnd(el);

    const paragraphs = content.split(/\r?\n/);
    let usedPaste = false;
    let usedExecCommand = false;
    let usedDomFallback = false;

    for (let p = 0; p < paragraphs.length; p += 1) {
      const line = paragraphs[p];
      const segment = p > 0 ? '\n' + line : line;

      // Strategy 1: Synthetic chunked paste for Draft.js / ProseMirror / Slate editors
      if (opts.preferPaste !== false && segment.length > 0 && trySyntheticPaste(el, segment)) {
        usedPaste = true;
        dispatchDomEvent(el, 'input', { inputType: 'insertFromPaste', data: segment });
      } else if (doc && typeof doc.execCommand === 'function') {
        // Strategy 2: execCommand('insertText') keeps undo stack and ProseMirror observers happy
        moveCaretToEnd(el);
        let inserted = false;
        try {
          inserted = doc.execCommand('insertText', false, segment);
        } catch (_e) {
          inserted = false;
        }
        if (inserted) {
          usedExecCommand = true;
          dispatchDomEvent(el, 'input', { inputType: 'insertText', data: segment });
        } else {
          usedDomFallback = true;
          appendParagraphNode(el, doc, line, p > 0 || opts.append);
          dispatchDomEvent(el, 'beforeinput', { inputType: 'insertText', data: segment });
          dispatchDomEvent(el, 'input', { inputType: 'insertText', data: segment });
        }
      } else {
        // Strategy 3: Deterministic DOM paragraph / text injection (works in lightweight/mock DOM too)
        usedDomFallback = true;
        appendParagraphNode(el, doc, line, p > 0 || opts.append);
        dispatchDomEvent(el, 'beforeinput', { inputType: 'insertText', data: segment });
        dispatchDomEvent(el, 'input', { inputType: 'insertText', data: segment });
      }

      dispatchDomEvent(el, 'keyup', { key: 'Enter' });
      await sleep(Math.round(randomInt(45, 130, opts.rng) * speed));
    }

    dispatchDomEvent(el, 'change');
    const method = usedPaste
      ? 'chunked_paste'
      : (usedExecCommand ? 'exec_command_insert' : (usedDomFallback ? 'dom_paragraph_fallback' : 'noop'));
    return {
      ok: true,
      method,
      paragraphs: paragraphs.length,
      length: content.length,
    };
  }

  function appendParagraphNode(el, doc, lineText, isSubsequent) {
    if (doc && typeof doc.createElement === 'function' && typeof el.appendChild === 'function') {
      const pEl = doc.createElement('p');
      pEl.textContent = lineText;
      el.appendChild(pEl);
      return;
    }
    const existing = String(el.textContent || '');
    el.textContent = isSubsequent && existing ? (existing + '\n' + lineText) : (existing + lineText);
  }

  function decodeBase64ToUint8Array(input) {
    const raw = String(input || '').trim();
    let mime = 'image/png';
    let b64 = raw;
    const dataUrlMatch = raw.match(/^data:([^;]+);base64,(.+)$/is);
    if (dataUrlMatch) {
      mime = dataUrlMatch[1].trim();
      b64 = dataUrlMatch[2].replace(/\s+/g, '');
    } else {
      b64 = raw.replace(/\s+/g, '');
    }

    if (typeof Buffer === 'function' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(b64, 'base64');
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), mime };
    }
    if (typeof atob === 'function') {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return { bytes, mime };
    }
    throw new Error('Base64 decoding is unavailable in this runtime');
  }

  function guessExtensionFromMime(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
    if (m.includes('webp')) return 'webp';
    if (m.includes('gif')) return 'gif';
    if (m.includes('svg')) return 'svg';
    return 'png';
  }

  function createFileFromImageSpec(imageSpec, index, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const spec = typeof imageSpec === 'string'
      ? { base64: imageSpec }
      : (imageSpec && typeof imageSpec === 'object' ? imageSpec : null);
    if (!spec) return null;

    const rawSource = spec.data_url || spec.dataUrl || spec.base64 || '';
    if (!rawSource) return null;

    const decoded = decodeBase64ToUint8Array(rawSource);
    const mime = spec.mime_type || spec.mimeType || decoded.mime || 'image/png';
    const ext = guessExtensionFromMime(mime);
    const filename = spec.filename || spec.name || ('heyang-card-' + (index + 1) + '.' + ext);

    const BlobCtor = opts.BlobCtor || globalScope.Blob;
    const FileCtor = opts.FileCtor || globalScope.File;

    const blob = typeof BlobCtor === 'function'
      ? new BlobCtor([decoded.bytes], { type: mime })
      : { size: decoded.bytes.length, type: mime, bytes: decoded.bytes };

    if (typeof FileCtor === 'function') {
      return new FileCtor([blob], filename, { type: mime, lastModified: Date.now() });
    }
    return {
      name: filename,
      type: mime,
      size: decoded.bytes.length,
      lastModified: Date.now(),
      bytes: decoded.bytes,
    };
  }

  async function uploadImagesToInput(fileInput, images, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const sleep = opts.sleep || defaultSleep;
    const speed = Number(opts.speedMultiplier ?? 1);
    const list = Array.isArray(images) ? images : [];
    if (!fileInput || list.length === 0) {
      return { ok: false, uploaded: 0, files: [] };
    }

    const view = (fileInput.ownerDocument && fileInput.ownerDocument.defaultView) || globalScope;
    const DataTransferCtor = opts.DataTransferCtor || view.DataTransfer || globalScope.DataTransfer;
    const files = [];

    for (let i = 0; i < list.length; i += 1) {
      const f = createFileFromImageSpec(list[i], i, opts);
      if (f) files.push(f);
    }
    if (files.length === 0) {
      return { ok: false, uploaded: 0, files: [] };
    }

    if (typeof DataTransferCtor === 'function') {
      const dt = new DataTransferCtor();
      for (let i = 0; i < files.length; i += 1) {
        dt.items.add(files[i]);
      }
      try {
        fileInput.files = dt.files;
      } catch (_e) {
        Object.defineProperty(fileInput, 'files', {
          value: dt.files,
          configurable: true,
        });
      }
    } else {
      Object.defineProperty(fileInput, 'files', {
        value: files,
        configurable: true,
      });
    }

    dispatchDomEvent(fileInput, 'input');
    dispatchDomEvent(fileInput, 'change');
    await sleep(Math.round(randomInt(160, 320, opts.rng) * speed));

    return {
      ok: true,
      uploaded: files.length,
      files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
    };
  }

  async function insertHashtagsWithAutocomplete(targetEl, tags, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const sleep = opts.sleep || defaultSleep;
    const speed = Number(opts.speedMultiplier ?? 1);
    const list = Array.isArray(tags) ? tags.filter(Boolean) : [];
    if (!targetEl || list.length === 0) {
      return { ok: true, applied: [], autocompleteHits: 0 };
    }

    const doc = opts.document || targetEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const dropdownSelectors = opts.dropdownSelectors || [
      '.topic-item',
      '.mention-item',
      '[class*="topic-list"] li',
      '[class*="TopicList"] li',
      '[role="listbox"] [role="option"]',
    ];
    const safetyDecision = opts.safetyDecision || null;
    const applied = [];
    let autocompleteHits = 0;

    for (let i = 0; i < list.length; i += 1) {
      const cleanTag = String(list[i]).trim().replace(/^#/, '');
      if (!cleanTag) continue;

      if (opts.tagInputMode === 'enter_chip') {
        await typeTextHumanized(targetEl, cleanTag, Object.assign({}, opts, { append: false }));
        dispatchDomEvent(targetEl, 'keydown', { key: 'Enter', code: 'Enter', keyCode: 13 });
        dispatchDomEvent(targetEl, 'keypress', { key: 'Enter', code: 'Enter', keyCode: 13 });
        dispatchDomEvent(targetEl, 'keyup', { key: 'Enter', code: 'Enter', keyCode: 13 });
        applied.push(cleanTag);
        await sleep(Math.round(randomInt(80, 160, opts.rng) * speed));
        continue;
      }

      const token = (i === 0 ? ' #' : ' #') + cleanTag;
      await typeTextHumanized(targetEl, token, Object.assign({}, opts, { append: true, preferPaste: false }));

      // Wait briefly for platform # topic autocomplete popover
      const hit = doc
        ? await waitForSelector(doc, dropdownSelectors, {
            timeoutMs: Math.round(Number(opts.autocompleteTimeoutMs ?? 450) * speed),
            intervalMs: 40,
            filter: (node) => {
              const txt = String(node.innerText || node.textContent || '');
              return txt.length > 0;
            },
          })
        : null;

      if (hit && hit.element) {
        if (SafetyGuard && safetyDecision) {
          SafetyGuard.safeClickElement(hit.element, safetyDecision, { kind: 'autocomplete' });
        } else if (typeof hit.element.click === 'function') {
          hit.element.click();
        }
        autocompleteHits += 1;
      } else {
        dispatchDomEvent(targetEl, 'keydown', { key: ' ', code: 'Space' });
        dispatchDomEvent(targetEl, 'keyup', { key: ' ', code: 'Space' });
      }

      applied.push(cleanTag);
      await sleep(Math.round(randomInt(70, 150, opts.rng) * speed));
    }

    return { ok: true, applied, autocompleteHits };
  }

  const api = Object.freeze({
    isElementVisible,
    queryFirstMatching,
    waitForSelector,
    smoothScrollIntoView,
    dispatchDomEvent,
    setNativeInputValue,
    typeTextHumanized,
    fillRichTextHumanized,
    decodeBase64ToUint8Array,
    createFileFromImageSpec,
    uploadImagesToInput,
    insertHashtagsWithAutocomplete,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Humanizer = api;

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
