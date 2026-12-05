// Code that runs inside the Scribd page (MAIN world).
//
// Every function here must be self-contained: chrome.scripting.executeScript
// serialises it and runs it in the tab. They are ports of the JavaScript that
// the Python downloader embeds in scribd-downloader.py.

/** How many pages the viewer currently knows about. */
export function countDocumentPages() {
  const outer = document.querySelectorAll('.outer_page').length;
  const manager = window.docManager;
  const managed =
    manager && manager.pages
      ? Object.values(manager.pages).filter(Boolean).length
      : 0;
  return Math.max(outer, managed);
}

/** Snapshot used to explain a load failure. */
export function readViewerInfo() {
  const outer = document.querySelectorAll('.outer_page').length;
  const manager = window.docManager;
  const managed =
    manager && manager.pages
      ? Object.values(manager.pages).filter(Boolean).length
      : 0;
  return {
    title: document.title || '',
    url: location.href,
    bodyText: document.body ? document.body.innerText.slice(0, 4000) : '',
    pageCount: Math.max(outer, managed),
  };
}

/** Number of actual printable page containers (.outer_page). */
export function countPrintablePages() {
  return document.querySelectorAll('.outer_page').length;
}

/** Dismiss and remove cookie / consent banners. */
export function hideCookieDialogs() {
  const closeButtonSelectors = [
    '[class*="cookie"] [class*="close"]',
    '[class*="cookie"] [class*="dismiss"]',
    '[class*="cookie"] button[aria-label*="close"]',
    '[class*="cookie"] button[aria-label*="Close"]',
    '[class*="consent"] [class*="close"]',
    '[class*="consent"] [class*="dismiss"]',
    '[class*="banner"] [class*="close"]',
    '[class*="banner"] [class*="dismiss"]',
    '[class*="notice"] [class*="close"]',
    '[class*="notice"] [class*="dismiss"]',
    'button[class*="close"]',
    'button[aria-label="Close"]',
    'button[aria-label="close"]',
    'button[aria-label="Dismiss"]',
    '[data-dismiss]',
    '[role="button"][class*="close"]',
  ];

  closeButtonSelectors.forEach((selector) => {
    try {
      document.querySelectorAll(selector).forEach((button) => button.click());
    } catch (error) {}
  });

  const cookieSelectors = [
    '[class*="cookie"]',
    '[class*="Cookie"]',
    '[class*="consent"]',
    '[class*="Consent"]',
    '[class*="gdpr"]',
    '[class*="GDPR"]',
    '[id*="cookie"]',
    '[id*="Cookie"]',
    '[id*="consent"]',
    '[id*="gdpr"]',
    '[class*="privacy-notice"]',
    '[class*="Privacy"]',
    '[class*="cookie-banner"]',
    '[class*="cookie-notice"]',
    '[class*="cookie-popup"]',
    '[class*="cookie-modal"]',
    '[class*="CookieConsent"]',
    '[class*="notice-banner"]',
    '.cc-window',
    '.cc-banner',
    '#onetrust-consent-sdk',
    '#onetrust-banner-sdk',
    '.evidon-banner',
    '.truste_box_overlay',
    '[class*="osano-cm"]',
    '[id*="osano"]',
  ];

  cookieSelectors.forEach((selector) => {
    try {
      document.querySelectorAll(selector).forEach((element) => element.remove());
    } catch (error) {}
  });

  document.querySelectorAll('*').forEach((element) => {
    try {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const text = (element.innerText || '').toLowerCase();
      const fixedAtTop =
        (style.position === 'fixed' || style.position === 'sticky') &&
        rect.top < 100;

      if (
        fixedAtTop &&
        (text.includes('cookie') ||
          text.includes('privacy') ||
          text.includes('consent') ||
          text.includes('analytics') ||
          text.includes('advertising') ||
          text.includes('personalization'))
      ) {
        element.remove();
      }
    } catch (error) {}
  });
}

/** Remove UI chrome and make the scroll container printable. */
export function prepareDocumentForPrint() {
  const removed = { toolbarTop: false, toolbarBottom: false, containers: 0 };

  const toolbarTop = document.querySelector('.toolbar_top');
  if (toolbarTop) {
    toolbarTop.remove();
    removed.toolbarTop = true;
  }

  const toolbarBottom = document.querySelector('.toolbar_bottom');
  if (toolbarBottom) {
    toolbarBottom.remove();
    removed.toolbarBottom = true;
  }

  document.querySelectorAll('.document_scroller').forEach((element) => {
    element.setAttribute('data-scribd-print-root', 'true');
    element.style.position = 'static';
    element.style.top = 'auto';
    element.style.bottom = 'auto';
    element.style.left = 'auto';
    element.style.right = 'auto';
    element.style.overflow = 'visible';
    element.style.maxHeight = 'none';
    element.style.height = 'auto';
    element.style.margin = '0';
    element.style.padding = '0';
    removed.containers += 1;
  });

  return removed;
}

/** Conservative print CSS that does not hide actual document content. */
export function injectPrintStyles() {
  const existing = document.getElementById('scribd-print-styles');
  if (existing) existing.remove();

  const style = document.createElement('style');
  style.id = 'scribd-print-styles';
  style.textContent = `
    [class*="cookie"],
    [class*="Cookie"],
    [class*="consent"],
    [class*="Consent"],
    [class*="gdpr"],
    [class*="privacy-notice"],
    [class*="notice-banner"],
    [id*="cookie"],
    [id*="consent"],
    [class*="osano-cm"],
    [id*="osano"] {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      height: 0 !important;
      overflow: hidden !important;
    }

    [data-scribd-print-root="true"],
    .document_scroller {
      position: static !important;
      top: auto !important;
      right: auto !important;
      bottom: auto !important;
      left: auto !important;
      overflow: visible !important;
      height: auto !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    @media print {
      html,
      body {
        margin: 0 !important;
        padding: 0 !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }

      .toolbar_top,
      .toolbar_bottom {
        display: none !important;
      }

      [data-scribd-print-root="true"],
      .document_scroller {
        position: static !important;
        top: auto !important;
        right: auto !important;
        bottom: auto !important;
        left: auto !important;
        overflow: visible !important;
        height: auto !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 0 !important;
      }

      mjx-container,
      .MathJax,
      .katex,
      math,
      svg {
        visibility: visible !important;
        overflow: visible !important;
      }
    }
  `;

  document.head.appendChild(style);
}

/**
 * Wait until fonts, images and page geometry settle.
 *
 * setTimeout is used instead of requestAnimationFrame because the export runs
 * in a background tab, where rAF may not fire at all.
 */
export function waitForRenderStability(timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    let stableTicks = 0;
    let lastSample = '';
    let lastSignature = '';

    function sample() {
      const pages = Array.from(document.querySelectorAll("[class*='page']"));
      const heights = pages
        .slice(0, 12)
        .map((element) => Math.round(element.getBoundingClientRect().height));
      const pendingImages = Array.from(document.images || []).filter(
        (image) => !image.complete
      ).length;
      return JSON.stringify({ pageCount: pages.length, heights, pendingImages });
    }

    function tick() {
      lastSample = sample();
      const parsed = JSON.parse(lastSample);
      const busy = parsed.pendingImages > 0;

      if (!busy && lastSample === lastSignature) stableTicks += 1;
      else stableTicks = 0;

      lastSignature = lastSample;

      if (stableTicks >= 2) {
        resolve({ timedOut: false, sample: lastSample });
        return;
      }

      if (Date.now() - start >= timeoutMs) {
        resolve({ timedOut: true, sample: lastSample || sample() });
        return;
      }

      setTimeout(tick, 200);
    }

    const fontsReady =
      document.fonts && document.fonts.ready
        ? document.fonts.ready.catch(() => undefined)
        : Promise.resolve();

    fontsReady.finally(() => setTimeout(tick, 200));
  });
}

/** Infer a paper size from the first rendered page. */
export function detectDocumentPaperSize() {
  const candidates = [
    '.outer_page',
    '.newpage',
    '.outer_page_container',
    "[class*='page']",
  ];

  for (const selector of candidates) {
    const element = document.querySelector(selector);
    if (!element) continue;

    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        widthInches: rect.width / 96,
        heightInches: rect.height / 96,
        selector,
      };
    }
  }

  return null;
}

/**
 * Load one bounded batch of page DOM and image assets.
 *
 * @param {number[]} pageNumbers 1-based page numbers.
 * @param {number} timeoutMs
 */
export function loadPageBatch(pageNumbers, timeoutMs) {
  return new Promise((resolve) => {
    const manager = window.docManager;
    if (!manager || !manager.pages) {
      resolve({ supported: false, failed: [] });
      return;
    }

    const states = pageNumbers.map((pageNum) => ({
      pageNum,
      page: manager.pages[pageNum],
      error: null,
    }));
    const startedAt = Date.now();

    for (const state of states) {
      if (!state.page) {
        state.error = 'page object missing';
        continue;
      }

      try {
        if (!state.page.innerPageElem && !state.page.loadHasStarted) {
          state.page.load();
        }
      } catch (error) {
        state.error = String(error);
      }
    }

    const timer = setInterval(() => {
      let ready = 0;

      for (const state of states) {
        if (state.error) {
          ready += 1;
          continue;
        }

        const page = state.page;
        if (!page.innerPageElem) continue;

        try {
          page.display();
          if (!page._imagesTurnedOn) page.turnOnImages();
        } catch (error) {
          state.error = String(error);
          ready += 1;
          continue;
        }

        const images = Array.from(page.innerPageElem.querySelectorAll('img'));
        const pending = images.filter((image) => !image.complete);

        if (pending.length === 0) ready += 1;
      }

      if (ready === states.length) {
        clearInterval(timer);
        resolve({
          supported: true,
          failed: states
            .filter((state) => state.error)
            .map((state) => ({ pageNum: state.pageNum, reason: state.error })),
        });
        return;
      }

      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve({
          supported: true,
          failed: states
            .filter(
              (state) =>
                state.error ||
                !state.page ||
                !state.page.innerPageElem ||
                Array.from(
                  state.page.innerPageElem.querySelectorAll('img')
                ).some((image) => !image.complete)
            )
            .map((state) => ({
              pageNum: state.pageNum,
              reason: state.error || 'page or image load timed out',
            })),
        });
      }
    }, 50);
  });
}

/** Release printed page DOM and image resources from Chrome. */
export function releasePageBatch(pageNumbers) {
  const manager = window.docManager;
  if (!manager || !manager.pages) return;

  for (const pageNum of pageNumbers) {
    const page = manager.pages[pageNum];
    if (!page) continue;

    try {
      page.remove();
    } catch (error) {
      const container = document.getElementById(`outer_page_${pageNum}`);
      if (container) {
        const inner = container.querySelector('.newpage');
        if (inner) inner.remove();
      }
    }
  }
}

/**
 * Measure one Scribd page and inject a print style that isolates it.
 *
 * @param {number} index 0-based index in document.querySelectorAll('.outer_page').
 * @returns {{width: number, height: number} | null}
 */
export function measureAndIsolatePage(index) {
  const pages = Array.from(document.querySelectorAll('.outer_page'));
  const target = pages[index];
  if (!target) return null;

  const oldStyle = document.getElementById('isolated-page-print-style');
  if (oldStyle) oldStyle.remove();

  pages.forEach((page) => {
    page.style.removeProperty('display');
    page.style.removeProperty('visibility');
    page.style.removeProperty('position');
    page.style.removeProperty('top');
    page.style.removeProperty('left');
    page.style.removeProperty('right');
    page.style.removeProperty('bottom');
    page.style.removeProperty('margin');
    page.style.removeProperty('break-after');
    page.style.removeProperty('page-break-after');
    page.style.removeProperty('break-before');
    page.style.removeProperty('page-break-before');
  });

  const rect = target.getBoundingClientRect();
  const width = Math.ceil(rect.width);
  const height = Math.ceil(rect.height);
  if (width <= 0 || height <= 0) return { width, height };

  pages.forEach((page) => page.removeAttribute('data-export-target'));
  target.setAttribute('data-export-target', 'true');

  const style = document.createElement('style');
  style.id = 'isolated-page-print-style';
  style.textContent = `
    @page {
      size: ${width}px ${height}px;
      margin: 0;
    }

    @media print {
      html,
      body {
        width: ${width}px !important;
        height: ${height}px !important;
        min-width: ${width}px !important;
        min-height: ${height}px !important;
        max-width: ${width}px !important;
        max-height: ${height}px !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: hidden !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }

      .outer_page {
        display: none !important;
      }

      .outer_page[data-export-target="true"] {
        display: block !important;
        visibility: visible !important;
        position: absolute !important;
        top: 0 !important;
        left: 0 !important;
        right: auto !important;
        bottom: auto !important;
        width: ${width}px !important;
        height: ${height}px !important;
        min-width: 0 !important;
        min-height: 0 !important;
        max-width: none !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 0 !important;
        transform: none !important;
        contain: none !important;
        break-before: auto !important;
        break-after: auto !important;
        break-inside: auto !important;
        page-break-before: auto !important;
        page-break-after: auto !important;
        page-break-inside: auto !important;
        overflow: visible !important;
      }

      /* Scribd scales its text layer (often scale(0.2)) and leaves it at 0x0
         size. Some Chrome print paths discard zero-sized transformed layers,
         so give it a real paint area and keep overflow visible. */
      .text_layer {
        width: 10000px !important;
        height: 20000px !important;
        overflow: visible !important;
        contain: none !important;
      }

      .text_layer,
      .text_layer * {
        visibility: visible !important;
        opacity: 1 !important;
      }

      .text_layer span,
      .text_layer div {
        overflow: visible !important;
      }
    }
  `;

  document.head.appendChild(style);
  return { width, height };
}

/** Remove the one-page print isolation after a page is printed. */
export function clearIsolatedPageStyle() {
  const oldStyle = document.getElementById('isolated-page-print-style');
  if (oldStyle) oldStyle.remove();
  document
    .querySelectorAll('.outer_page[data-export-target]')
    .forEach((page) => page.removeAttribute('data-export-target'));
}
