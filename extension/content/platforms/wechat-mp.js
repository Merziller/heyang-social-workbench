/**
 * Heyang Relay MV3 (禾杨星桥插件) - WeChat Official Account (MP) Draft Adapter
 * Copyright (c) 2026 绍兴市柯桥区禾杨智绘软件开发工作室（禾杨智绘） & Merziller（子墨）
 * License: MIT (100% Clean-Room Original Implementation)
 *
 * Supports `mp.weixin.qq.com` graphic draft editor; strictly saves draft only.
 */
(function initWechatMpAdapter(globalScope) {
  'use strict';

  const SELECTORS = Object.freeze({
    titleInput: [
      '#title',
      'textarea#title',
      'input[placeholder*="请在这里输入标题"]',
      '.js_title_input',
    ],
    authorInput: [
      '#author',
      'input[placeholder*="请输入作者"]',
    ],
    summaryInput: [
      '#js_description',
      'textarea[placeholder*="选填"]',
      'textarea[name="digest"]',
    ],
    editorIframe: [
      'iframe#ueditor_0',
      '.edui-editor-iframeholder iframe',
    ],
    directEditor: [
      '.ProseMirror[contenteditable="true"]',
      '#edui1_contentplaceholder [contenteditable="true"]',
      '[contenteditable="true"].view',
      '[contenteditable="true"][role="textbox"]',
    ],
    imageInput: [
      'input[type="file"][accept*="image"]',
      '.webuploader-element-invisible[type="file"]',
      'input[type="file"]',
    ],
    draftButton: [
      '#js_submit button',
      'button#js_submit',
      'button[data-testid="save-draft"]',
      'button',
    ],
  });

  function matchesUrl(url) {
    return String(url || '').toLowerCase().includes('mp.weixin.qq.com');
  }

  function resolveEditorElement(doc, Humanizer) {
    const iframeHit = Humanizer.queryFirstMatching(doc, SELECTORS.editorIframe, { allowHidden: true });
    if (iframeHit && iframeHit.element) {
      try {
        const innerDoc = iframeHit.element.contentDocument;
        if (innerDoc && innerDoc.body) {
          return { element: innerDoc.body, selector: iframeHit.selector + '::body', isIframe: true };
        }
      } catch (_e) { /* cross-origin fallback */ }
    }
    const directHit = Humanizer.queryFirstMatching(doc, SELECTORS.directEditor);
    if (directHit && directHit.element) {
      return { element: directHit.element, selector: directHit.selector, isIframe: false };
    }
    return null;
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
        'WeChat MP adapter blocked by safety guard'
      );
    }

    const payload = (task && task.payload) || {};
    const steps = [];
    const waitMs = Number(opts.waitTimeoutMs ?? 5000);

    // 1. Title
    if (payload.title) {
      onProgress('正在填写公众号文章标题...');
      const titleHit = await Humanizer.waitForSelector(doc, SELECTORS.titleInput, { timeoutMs: waitMs });
      if (titleHit && titleHit.element) {
        const res = await Humanizer.typeTextHumanized(titleHit.element, payload.title, opts);
        steps.push({ step: 'fill_title', ok: res.ok, length: res.length, selector: titleHit.selector });
      } else {
        steps.push({ step: 'fill_title', ok: false, reason: 'TITLE_INPUT_NOT_FOUND' });
      }
    }

    // 2. Optional author
    if (payload.author) {
      const authorHit = Humanizer.queryFirstMatching(doc, SELECTORS.authorInput);
      if (authorHit && authorHit.element) {
        const res = await Humanizer.typeTextHumanized(authorHit.element, payload.author, opts);
        steps.push({ step: 'fill_author', ok: res.ok, length: res.length });
      }
    }

    // 3. Body content (UEditor iframe or ProseMirror)
    const bodyText = payload.content || payload.body || '';
    if (bodyText) {
      onProgress('正在写入公众号草稿正文...');
      let editorHit = resolveEditorElement(doc, Humanizer);
      if (!editorHit) {
        await Humanizer.waitForSelector(doc, SELECTORS.editorIframe.concat(SELECTORS.directEditor), {
          timeoutMs: waitMs,
          allowHidden: true,
        });
        editorHit = resolveEditorElement(doc, Humanizer);
      }
      if (editorHit && editorHit.element) {
        const res = await Humanizer.fillRichTextHumanized(editorHit.element, bodyText, opts);
        steps.push({
          step: 'fill_content',
          ok: res.ok,
          method: res.method,
          isIframe: editorHit.isIframe,
          length: res.length,
          selector: editorHit.selector,
        });
      } else {
        steps.push({ step: 'fill_content', ok: false, reason: 'EDITOR_NOT_FOUND' });
      }
    }

    // 4. Optional summary / digest
    if (payload.summary) {
      const sumHit = Humanizer.queryFirstMatching(doc, SELECTORS.summaryInput);
      if (sumHit && sumHit.element) {
        const res = await Humanizer.typeTextHumanized(sumHit.element, payload.summary, opts);
        steps.push({ step: 'fill_summary', ok: res.ok, length: res.length });
      }
    }

    // 5. Optional cover/image upload
    if (Array.isArray(payload.images) && payload.images.length > 0) {
      const imgHit = Humanizer.queryFirstMatching(doc, SELECTORS.imageInput, { allowHidden: true });
      if (imgHit && imgHit.element) {
        const up = await Humanizer.uploadImagesToInput(imgHit.element, payload.images, opts);
        steps.push({ step: 'upload_images', ok: up.ok, count: up.uploaded });
      }
    }

    // 6. Save as draft ONLY (explicitly reject #js_send / publish / mass-send)
    let draftSaved = false;
    if (payload.save_draft !== false && safetyDecision.canClickDraft) {
      const draftHit = Humanizer.queryFirstMatching(doc, SELECTORS.draftButton, {
        filter: (btn) => SafetyGuard.isDraftButtonElement(btn) && !SafetyGuard.isPublishButtonElement(btn),
      });
      if (draftHit && draftHit.element) {
        onProgress('正在保存为公众号草稿...');
        const clickRes = SafetyGuard.safeClickElement(draftHit.element, safetyDecision, { kind: 'draft' });
        draftSaved = clickRes.clicked;
        steps.push({ step: 'save_draft', ok: clickRes.clicked, selector: draftHit.selector });
      } else {
        steps.push({ step: 'save_draft', ok: true, mode: 'stay_on_editor_for_review' });
      }
    }

    return {
      ok: true,
      platform: 'wechat_mp',
      draft_saved: draftSaved,
      publish_clicked: false,
      steps,
      banner_text: safetyDecision.bannerText,
    };
  }

  const adapter = Object.freeze({
    id: 'wechat_mp',
    displayName: '微信公众号草稿箱',
    selectors: SELECTORS,
    matchesUrl,
    fill,
  });

  globalScope.HeyangRelay = globalScope.HeyangRelay || {};
  globalScope.HeyangRelay.Platforms = globalScope.HeyangRelay.Platforms || {};
  globalScope.HeyangRelay.Platforms.wechat_mp = adapter;

  if (typeof module === 'object' && module.exports) {
    module.exports = adapter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
