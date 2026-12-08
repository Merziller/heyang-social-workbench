/**
 * Heyang Relay MV3 (禾杨星桥插件) - Zhihu Column & Creator Adapter
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Supports `zhuanlan.zhihu.com` and `www.zhihu.com/creator`.
 */
(function initZhihuAdapter(globalScope) {
  'use strict';

  const SELECTORS = Object.freeze({
    titleInput: [
      'textarea[placeholder*="请输入标题"]',
      '.WriteIndex-titleInput textarea',
      'textarea.Input[placeholder*="标题"]',
      'input[placeholder*="请输入标题"]',
    ],
    contentEditor: [
      '.public-DraftEditor-content[contenteditable="true"]',
      '.ProseMirror[contenteditable="true"]',
      '.RichText-editable[contenteditable="true"]',
      '[role="textbox"][contenteditable="true"]',
    ],
    imageInput: [
      'input[type="file"][accept*="image"]',
      '.UploadPicture-input[type="file"]',
      'input[type="file"]',
    ],
    topicInput: [
      'input[placeholder*="添加话题"]',
      'input[placeholder*="搜索话题"]',
      '.TopicInput input',
    ],
    topicDropdown: [
      '.TopicSelector-item',
      '.Popover-content button',
      '[role="listbox"] [role="option"]',
    ],
    draftButton: [
      'button[data-testid="save-draft"]',
      'button[class*="Draft"]',
      'button',
    ],
  });

  function matchesUrl(url) {
    const u = String(url || '').toLowerCase();
    return u.includes('zhuanlan.zhihu.com') || u.includes('www.zhihu.com/creator');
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
        'Zhihu adapter blocked by safety guard'
      );
    }

    const payload = (task && task.payload) || {};
    const steps = [];
    const waitMs = Number(opts.waitTimeoutMs ?? 5000);

    // 1. Title
    if (payload.title) {
      onProgress('正在填写知乎专栏标题...');
      const titleHit = await Humanizer.waitForSelector(doc, SELECTORS.titleInput, { timeoutMs: waitMs });
      if (titleHit && titleHit.element) {
        const res = await Humanizer.typeTextHumanized(titleHit.element, payload.title, opts);
        steps.push({ step: 'fill_title', ok: res.ok, length: res.length, selector: titleHit.selector });
      } else {
        steps.push({ step: 'fill_title', ok: false, reason: 'TITLE_INPUT_NOT_FOUND' });
      }
    }

    // 2. Body (Draft.js / ProseMirror)
    const bodyText = payload.content || payload.body || '';
    if (bodyText) {
      onProgress('正在拟人化注入知乎正文...');
      const bodyHit = await Humanizer.waitForSelector(doc, SELECTORS.contentEditor, { timeoutMs: waitMs });
      if (bodyHit && bodyHit.element) {
        const res = await Humanizer.fillRichTextHumanized(bodyHit.element, bodyText, opts);
        steps.push({ step: 'fill_content', ok: res.ok, method: res.method, length: res.length, selector: bodyHit.selector });
      } else {
        steps.push({ step: 'fill_content', ok: false, reason: 'EDITOR_NOT_FOUND' });
      }
    }

    // 3. Cover / inline image upload
    if (Array.isArray(payload.images) && payload.images.length > 0) {
      onProgress('正在上传知乎配图...');
      const imgHit = await Humanizer.waitForSelector(doc, SELECTORS.imageInput, {
        timeoutMs: Math.min(waitMs, 2500),
        allowHidden: true,
      });
      if (imgHit && imgHit.element) {
        const up = await Humanizer.uploadImagesToInput(imgHit.element, payload.images, opts);
        steps.push({ step: 'upload_images', ok: up.ok, count: up.uploaded, selector: imgHit.selector });
      } else {
        steps.push({ step: 'upload_images', ok: false, reason: 'IMAGE_INPUT_NOT_FOUND' });
      }
    }

    // 4. Topics / tags
    if (Array.isArray(payload.tags) && payload.tags.length > 0) {
      const topicHit = Humanizer.queryFirstMatching(doc, SELECTORS.topicInput);
      if (topicHit && topicHit.element) {
        const tagRes = await Humanizer.insertHashtagsWithAutocomplete(topicHit.element, payload.tags, Object.assign({}, opts, {
          document: doc,
          tagInputMode: 'enter_chip',
          safetyDecision,
        }));
        steps.push({ step: 'insert_tags', ok: tagRes.ok, applied: tagRes.applied });
      } else {
        steps.push({ step: 'insert_tags', ok: true, skipped: 'TOPIC_INPUT_OPTIONAL' });
      }
    }

    // 5. Draft save button if present (Zhihu column also auto-saves drafts)
    let draftSaved = true;
    if (payload.save_draft !== false && safetyDecision.canClickDraft) {
      const draftHit = Humanizer.queryFirstMatching(doc, SELECTORS.draftButton, {
        filter: (btn) => SafetyGuard.isDraftButtonElement(btn) && !SafetyGuard.isPublishButtonElement(btn),
      });
      if (draftHit && draftHit.element) {
        const clickRes = SafetyGuard.safeClickElement(draftHit.element, safetyDecision, { kind: 'draft' });
        draftSaved = clickRes.clicked;
        steps.push({ step: 'save_draft', ok: clickRes.clicked, selector: draftHit.selector });
      } else {
        steps.push({ step: 'save_draft', ok: true, mode: 'zhihu_auto_draft_ready' });
      }
    }

    return {
      ok: true,
      platform: 'zhihu',
      draft_saved: draftSaved,
      publish_clicked: false,
      steps,
      banner_text: safetyDecision.bannerText,
    };
  }

  const adapter = Object.freeze({
    id: 'zhihu',
    displayName: '知乎专栏 / 创作中心',
    selectors: SELECTORS,
    matchesUrl,
    fill,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Platforms = globalScope.HeyangRelay.Platforms || {};
  globalScope.HeyangRelay.Platforms.zhihu = adapter;

  if (typeof module === 'object' && module.exports) {
    module.exports = adapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
