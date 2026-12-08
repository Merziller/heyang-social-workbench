/**
 * Heyang Relay MV3 (禾杨星桥插件) - Xiaohongshu & RedNote Adapter
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Supports both CN `creator.xiaohongshu.com` and global `www.rednote.com` / `rednote.com`.
 */
(function initXiaohongshuAdapter(globalScope) {
  'use strict';

  const SELECTORS = Object.freeze({
    imageInput: [
      'input[type="file"][accept*="image"]',
      '.upload-input[type="file"]',
      'input.upload-input',
      'input[type="file"]',
    ],
    titleInput: [
      'input[placeholder*="填写标题"]',
      'input[placeholder*="标题"]',
      'input[placeholder*="Title" i]',
      '.title-input input',
      '.d-input input[type="text"]',
      'input.c-input_inner',
    ],
    contentEditor: [
      '#post-textarea',
      '.ql-editor[contenteditable="true"]',
      '[contenteditable="true"][data-placeholder*="正文"]',
      '[contenteditable="true"][data-placeholder*="描述"]',
      '[contenteditable="true"][data-placeholder*="description" i]',
      '[contenteditable="true"][role="textbox"]',
      '.ProseMirror[contenteditable="true"]',
    ],
    topicDropdown: [
      '.topic-item',
      '.mention-item',
      '.ql-mention-list-item',
      '[class*="topic-list"] li',
      '[role="listbox"] [role="option"]',
    ],
    draftButton: [
      'button.draft-btn',
      'button[data-testid="save-draft"]',
      'button[class*="draft"]',
      'button',
    ],
  });

  function matchesUrl(url) {
    const u = String(url || '').toLowerCase();
    return u.includes('creator.xiaohongshu.com') || u.includes('rednote.com');
  }

  function detectSiteVariant(url) {
    return String(url || '').toLowerCase().includes('rednote.com') ? 'rednote_global' : 'xiaohongshu_cn';
  }

  async function fill(task, safetyDecision, env) {
    const SafetyGuard = env.safetyGuard || globalScope.HeyangRelay.SafetyGuard;
    const Humanizer = env.humanizer || globalScope.HeyangRelay.Humanizer;
    const doc = env.document || document;
    const opts = env.options || {};
    const onProgress = typeof env.onProgress === 'function' ? env.onProgress : () => {};

    if (!safetyDecision || safetyDecision.allowed !== true) {
      throw new SafetyGuard.SafetyLockError(
        (safetyDecision && safetyDecision.code) || SafetyGuard.SAFETY_CODES.SAFETY_LOCK_DRAFT_ONLY,
        'Xiaohongshu adapter blocked by safety guard'
      );
    }

    const payload = (task && task.payload) || {};
    const siteVariant = detectSiteVariant((doc.location && doc.location.href) || task.target_url);
    const steps = [];
    const waitMs = Number(opts.waitTimeoutMs ?? 5000);

    // 1. Optional image upload via Base64 -> Blob -> File -> DataTransfer
    if (Array.isArray(payload.images) && payload.images.length > 0) {
      onProgress('正在注入配图素材...');
      const imgHit = await Humanizer.waitForSelector(doc, SELECTORS.imageInput, {
        timeoutMs: waitMs,
        allowHidden: true,
      });
      if (imgHit && imgHit.element) {
        const up = await Humanizer.uploadImagesToInput(imgHit.element, payload.images, opts);
        steps.push({ step: 'upload_images', ok: up.ok, count: up.uploaded, selector: imgHit.selector });
      } else {
        steps.push({ step: 'upload_images', ok: false, reason: 'IMAGE_INPUT_NOT_FOUND' });
      }
    }

    // 2. Title input
    if (payload.title) {
      onProgress('正在拟人化填写笔记标题...');
      const titleHit = await Humanizer.waitForSelector(doc, SELECTORS.titleInput, { timeoutMs: waitMs });
      if (titleHit && titleHit.element) {
        const res = await Humanizer.typeTextHumanized(titleHit.element, payload.title, opts);
        steps.push({ step: 'fill_title', ok: res.ok, length: res.length, selector: titleHit.selector });
      } else {
        steps.push({ step: 'fill_title', ok: false, reason: 'TITLE_INPUT_NOT_FOUND' });
      }
    }

    // 3. Body content + hashtag autocomplete
    let editorEl = null;
    const bodyText = payload.content || payload.body || '';
    if (bodyText || (Array.isArray(payload.tags) && payload.tags.length > 0)) {
      onProgress('正在填写正文与话题标签...');
      const bodyHit = await Humanizer.waitForSelector(doc, SELECTORS.contentEditor, { timeoutMs: waitMs });
      if (bodyHit && bodyHit.element) {
        editorEl = bodyHit.element;
        if (bodyText) {
          const res = await Humanizer.fillRichTextHumanized(editorEl, bodyText, opts);
          steps.push({ step: 'fill_content', ok: res.ok, method: res.method, length: res.length, selector: bodyHit.selector });
        }
        if (Array.isArray(payload.tags) && payload.tags.length > 0) {
          const tagRes = await Humanizer.insertHashtagsWithAutocomplete(editorEl, payload.tags, Object.assign({}, opts, {
            document: doc,
            dropdownSelectors: SELECTORS.topicDropdown,
            safetyDecision,
          }));
          steps.push({
            step: 'insert_tags',
            ok: tagRes.ok,
            applied: tagRes.applied,
            autocompleteHits: tagRes.autocompleteHits,
          });
        }
      } else {
        steps.push({ step: 'fill_content', ok: false, reason: 'EDITOR_NOT_FOUND' });
      }
    }

    // 4. Optional draft save click (strictly filtered by isDraftButtonElement + safeClickElement)
    let draftSaved = false;
    if (payload.save_draft !== false && safetyDecision.canClickDraft) {
      const draftHit = Humanizer.queryFirstMatching(doc, SELECTORS.draftButton, {
        filter: (btn) => SafetyGuard.isDraftButtonElement(btn) && !SafetyGuard.isPublishButtonElement(btn),
      });
      if (draftHit && draftHit.element) {
        onProgress('正在安全触发存草稿...');
        const clickRes = SafetyGuard.safeClickElement(draftHit.element, safetyDecision, { kind: 'draft' });
        draftSaved = clickRes.clicked;
        steps.push({ step: 'save_draft', ok: clickRes.clicked, selector: draftHit.selector });
      } else {
        steps.push({ step: 'save_draft', ok: true, mode: 'stay_on_editor_for_review' });
      }
    }

    // 5. Optional dual-authorized confirmation checkboxes (matrix_pool only)
    if (safetyDecision.canPerformConfirmFlow && Array.isArray(payload.confirm_checkboxes)) {
      for (let i = 0; i < payload.confirm_checkboxes.length; i += 1) {
        const boxHit = Humanizer.queryFirstMatching(doc, [payload.confirm_checkboxes[i]]);
        if (boxHit && boxHit.element) {
          SafetyGuard.safeClickElement(boxHit.element, safetyDecision, { kind: 'confirm_flow' });
          steps.push({ step: 'confirm_checkbox', ok: true, selector: boxHit.selector });
        }
      }
    }

    return {
      ok: true,
      platform: 'xiaohongshu',
      site_variant: siteVariant,
      draft_saved: draftSaved,
      publish_clicked: false,
      steps,
      banner_text: safetyDecision.bannerText,
    };
  }

  const adapter = Object.freeze({
    id: 'xiaohongshu',
    displayName: '小红书 / RedNote',
    selectors: SELECTORS,
    matchesUrl,
    detectSiteVariant,
    fill,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Platforms = globalScope.HeyangRelay.Platforms || {};
  globalScope.HeyangRelay.Platforms.xiaohongshu = adapter;

  if (typeof module === 'object' && module.exports) {
    module.exports = adapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
