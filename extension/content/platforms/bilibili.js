/**
 * Heyang Relay MV3 (禾杨星桥插件) - Bilibili Creator Studio Adapter
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Supports `member.bilibili.com` title, description, tags and cover prefill + draft save only.
 */
(function initBilibiliAdapter(globalScope) {
  'use strict';

  const SELECTORS = Object.freeze({
    studioIframe: [
      'iframe[name="videoUpload"]',
      'iframe[src*="member.bilibili.com"]',
    ],
    titleInput: [
      'input[placeholder*="请输入稿件标题"]',
      '.video-title input.input-val',
      '.input-instance input[maxlength="80"]',
      'input[placeholder*="标题"]',
    ],
    descEditor: [
      '.desc-text-area .ql-editor[contenteditable="true"]',
      '.desc-text-area [contenteditable="true"]',
      'textarea[placeholder*="填写更全面的相关信息"]',
      'textarea[placeholder*="简介"]',
      '.ql-editor[contenteditable="true"]',
    ],
    tagInput: [
      'input[placeholder*="按回车键Enter创建标签"]',
      'input[placeholder*="创建标签"]',
      '.tag-input-wrp input',
      '.tag-pre-wrp input',
    ],
    coverInput: [
      'input[type="file"][accept*="image"]',
      '.cover-upload input[type="file"]',
    ],
    draftButton: [
      '.submit-draft',
      'span.submit-draft',
      'button[data-testid="save-draft"]',
      'button',
    ],
  });

  function matchesUrl(url) {
    return String(url || '').toLowerCase().includes('member.bilibili.com');
  }

  function resolveStudioDocument(doc, Humanizer) {
    const directTitle = Humanizer.queryFirstMatching(doc, SELECTORS.titleInput);
    if (directTitle) return doc;
    const iframeHit = Humanizer.queryFirstMatching(doc, SELECTORS.studioIframe, { allowHidden: true });
    if (iframeHit && iframeHit.element) {
      try {
        if (iframeHit.element.contentDocument) {
          return iframeHit.element.contentDocument;
        }
      } catch (_e) { /* fallback to top doc */ }
    }
    return doc;
  }

  async function fill(task, safetyDecision, env) {
    const SafetyGuard = env.safetyGuard || globalScope.HeyangRelay.SafetyGuard;
    const Humanizer = env.humanizer || globalScope.HeyangRelay.Humanizer;
    const rootDoc = env.document || document;
    const doc = resolveStudioDocument(rootDoc, Humanizer);
    const opts = env.options || {};
    const onProgress = typeof env.onProgress === 'function' ? env.onProgress : () => {};

    if (!safetyDecision || safetyDecision.allowed !== true) {
      throw new SafetyGuard.SafetyLockError(
        (safetyDecision && safetyDecision.code) || SafetyGuard.SAFETY_CODES.SAFETY_LOCK_DRAFT_ONLY,
        'Bilibili adapter blocked by safety guard'
      );
    }

    const payload = (task && task.payload) || {};
    const steps = [];
    const waitMs = Number(opts.waitTimeoutMs ?? 5000);

    // 1. Title
    if (payload.title) {
      onProgress('正在填写 B 站稿件标题...');
      const titleHit = await Humanizer.waitForSelector(doc, SELECTORS.titleInput, { timeoutMs: waitMs });
      if (titleHit && titleHit.element) {
        const res = await Humanizer.typeTextHumanized(titleHit.element, payload.title, opts);
        steps.push({ step: 'fill_title', ok: res.ok, length: res.length, selector: titleHit.selector });
      } else {
        steps.push({ step: 'fill_title', ok: false, reason: 'TITLE_INPUT_NOT_FOUND' });
      }
    }

    // 2. Description / summary
    const descText = payload.content || payload.body || payload.summary || '';
    if (descText) {
      onProgress('正在填写 B 站稿件简介...');
      const descHit = await Humanizer.waitForSelector(doc, SELECTORS.descEditor, { timeoutMs: waitMs });
      if (descHit && descHit.element) {
        const isRich = descHit.element.isContentEditable ||
          (typeof descHit.element.getAttribute === 'function' && descHit.element.getAttribute('contenteditable') === 'true');
        const res = isRich
          ? await Humanizer.fillRichTextHumanized(descHit.element, descText, opts)
          : await Humanizer.typeTextHumanized(descHit.element, descText, opts);
        steps.push({ step: 'fill_description', ok: res.ok, method: res.method, length: res.length, selector: descHit.selector });
      } else {
        steps.push({ step: 'fill_description', ok: false, reason: 'DESC_EDITOR_NOT_FOUND' });
      }
    }

    // 3. Tags (Enter-chip input)
    if (Array.isArray(payload.tags) && payload.tags.length > 0) {
      onProgress('正在逐个写入 B 站标签...');
      const tagHit = await Humanizer.waitForSelector(doc, SELECTORS.tagInput, { timeoutMs: Math.min(waitMs, 2500) });
      if (tagHit && tagHit.element) {
        const tagRes = await Humanizer.insertHashtagsWithAutocomplete(tagHit.element, payload.tags, Object.assign({}, opts, {
          document: doc,
          tagInputMode: 'enter_chip',
          safetyDecision,
        }));
        steps.push({ step: 'insert_tags', ok: tagRes.ok, applied: tagRes.applied, selector: tagHit.selector });
      } else {
        steps.push({ step: 'insert_tags', ok: false, reason: 'TAG_INPUT_NOT_FOUND' });
      }
    }

    // 4. Optional cover image upload
    if (Array.isArray(payload.images) && payload.images.length > 0) {
      const coverHit = Humanizer.queryFirstMatching(doc, SELECTORS.coverInput, { allowHidden: true });
      if (coverHit && coverHit.element) {
        const up = await Humanizer.uploadImagesToInput(coverHit.element, payload.images.slice(0, 1), opts);
        steps.push({ step: 'upload_cover', ok: up.ok, count: up.uploaded });
      }
    }

    // 5. Save draft ONLY (strictly never touch .submit-add / 立即投稿)
    let draftSaved = false;
    if (payload.save_draft !== false && safetyDecision.canClickDraft) {
      const draftHit = Humanizer.queryFirstMatching(doc, SELECTORS.draftButton, {
        filter: (btn) => SafetyGuard.isDraftButtonElement(btn) && !SafetyGuard.isPublishButtonElement(btn),
      });
      if (draftHit && draftHit.element) {
        onProgress('正在保存 B 站稿件草稿...');
        const clickRes = SafetyGuard.safeClickElement(draftHit.element, safetyDecision, { kind: 'draft' });
        draftSaved = clickRes.clicked;
        steps.push({ step: 'save_draft', ok: clickRes.clicked, selector: draftHit.selector });
      } else {
        steps.push({ step: 'save_draft', ok: true, mode: 'stay_on_editor_for_review' });
      }
    }

    return {
      ok: true,
      platform: 'bilibili',
      draft_saved: draftSaved,
      publish_clicked: false,
      steps,
      banner_text: safetyDecision.bannerText,
    };
  }

  const adapter = Object.freeze({
    id: 'bilibili',
    displayName: 'B 站创作中心',
    selectors: SELECTORS,
    matchesUrl,
    fill,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Platforms = globalScope.HeyangRelay.Platforms || {};
  globalScope.HeyangRelay.Platforms.bilibili = adapter;

  if (typeof module === 'object' && module.exports) {
    module.exports = adapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
