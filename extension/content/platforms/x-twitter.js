/**
 * Heyang Relay MV3 (禾杨星桥插件) - X / Twitter Composer Adapter
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Supports `x.com` and `twitter.com`. Prefills composer & media only; NEVER clicks Post/Tweet.
 */
(function initXTwitterAdapter(globalScope) {
  'use strict';

  const SELECTORS = Object.freeze({
    composer: [
      'div[data-testid="tweetTextarea_0"][contenteditable="true"]',
      'div[role="textbox"][data-testid*="tweetTextarea"]',
      '.public-DraftEditor-content[contenteditable="true"]',
      'div[role="textbox"][contenteditable="true"]',
    ],
    mediaInput: [
      'input[data-testid="fileInput"]',
      'input[type="file"][accept*="image"]',
      'input[type="file"]',
    ],
    hashtagDropdown: [
      'div[data-testid="typeaheadResult"]',
      '[role="listbox"] [role="option"]',
    ],
  });

  function matchesUrl(url) {
    const u = String(url || '').toLowerCase();
    return u.includes('x.com') || u.includes('twitter.com');
  }

  function composePostText(payload) {
    const parts = [];
    const bodyText = payload.content || payload.body || '';
    if (payload.title) parts.push(String(payload.title).trim());
    if (bodyText) parts.push(String(bodyText).trim());
    return parts.filter(Boolean).join('\n\n');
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
        'X/Twitter adapter blocked by safety guard'
      );
    }

    const payload = (task && task.payload) || {};
    const steps = [];
    const waitMs = Number(opts.waitTimeoutMs ?? 5000);
    const composedText = composePostText(payload);

    // 1. Composer text + hashtags
    const compHit = await Humanizer.waitForSelector(doc, SELECTORS.composer, { timeoutMs: waitMs });
    if (compHit && compHit.element) {
      if (composedText) {
        onProgress('正在拟人化填充 X 推文草稿...');
        const res = await Humanizer.fillRichTextHumanized(compHit.element, composedText, opts);
        steps.push({ step: 'fill_composer', ok: res.ok, method: res.method, length: res.length, selector: compHit.selector });
      }
      if (Array.isArray(payload.tags) && payload.tags.length > 0) {
        onProgress('正在追加话题标签...');
        const tagRes = await Humanizer.insertHashtagsWithAutocomplete(compHit.element, payload.tags, Object.assign({}, opts, {
          document: doc,
          dropdownSelectors: SELECTORS.hashtagDropdown,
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
      steps.push({ step: 'fill_composer', ok: false, reason: 'COMPOSER_NOT_FOUND' });
    }

    // 2. Optional media upload
    if (Array.isArray(payload.images) && payload.images.length > 0) {
      onProgress('正在注入 X 媒体配图...');
      const mediaHit = await Humanizer.waitForSelector(doc, SELECTORS.mediaInput, {
        timeoutMs: Math.min(waitMs, 2500),
        allowHidden: true,
      });
      if (mediaHit && mediaHit.element) {
        const up = await Humanizer.uploadImagesToInput(mediaHit.element, payload.images, opts);
        steps.push({ step: 'upload_images', ok: up.ok, count: up.uploaded, selector: mediaHit.selector });
      } else {
        steps.push({ step: 'upload_images', ok: false, reason: 'MEDIA_INPUT_NOT_FOUND' });
      }
    }

    // Strictly stay in ready-to-review composer state; NEVER touch tweetButton
    steps.push({ step: 'save_draft', ok: true, mode: 'composer_ready_for_manual_post' });

    return {
      ok: true,
      platform: 'x_twitter',
      draft_saved: false,
      publish_clicked: false,
      steps,
      banner_text: safetyDecision.bannerText,
    };
  }

  const adapter = Object.freeze({
    id: 'x_twitter',
    displayName: 'X / Twitter 发帖框',
    selectors: SELECTORS,
    matchesUrl,
    composePostText,
    fill,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Platforms = globalScope.HeyangRelay.Platforms || {};
  globalScope.HeyangRelay.Platforms.x_twitter = adapter;

  if (typeof module === 'object' && module.exports) {
    module.exports = adapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
