// Native PDF engine.
//
// Opens the Scribd embed in a background tab, attaches Chrome's debugger, loads
// pages in bounded batches through Scribd's own docManager, prints one page at a
// time with Page.printToPDF, releases the batch, and merges the sheets with
// pdf-lib. This is the browser equivalent of the Python downloader's approach.

import { PDFDocument } from '../vendor/pdf-lib.esm.min.js';

import { classifyLoadFailure, describeLoadFailure } from './diagnostics.js';
import {
  clearIsolatedPageStyle,
  countDocumentPages,
  countPrintablePages,
  detectDocumentPaperSize,
  hideCookieDialogs,
  injectPrintStyles,
  loadPageBatch,
  measureAndIsolatePage,
  prepareDocumentForPrint,
  readViewerInfo,
  releasePageBatch,
  waitForRenderStability,
} from './page-scripts.js';

const BATCH_SIZE = 8;
const DOCUMENT_READY_TIMEOUT_MS = 45_000;
const PAGE_LOAD_TIMEOUT_MS = 120_000;
const RENDER_SETTLE_TIMEOUT_MS = 30_000;
const TAB_LOAD_TIMEOUT_MS = 60_000;
const DEBUGGER_VERSION = '1.3';

export class CancelledError extends Error {
  constructor(message = 'Descarga cancelada') {
    super(message);
    this.name = 'CancelledError';
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function runInPage(tabId, func, args = []) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func,
    args,
  });
  return results?.[0]?.result;
}

async function waitForTabComplete(tabId) {
  const deadline = Date.now() + TAB_LOAD_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return tab;
    await sleep(200);
  }
  throw new Error('La pestaña del documento tardó demasiado en cargar.');
}

async function openDocumentTab(url) {
  const tab = await chrome.tabs.create({ url, active: false });
  if (tab.id === undefined || tab.id === null) {
    throw new Error('Chrome no pudo crear la pestaña del documento.');
  }
  try {
    await waitForTabComplete(tab.id);
  } catch (error) {
    await closeDocumentTab(tab.id);
    throw error;
  }
  return tab.id;
}

async function closeDocumentTab(tabId) {
  try {
    await chrome.tabs.remove(tabId);
  } catch {
    // Already closed.
  }
}

async function attachDebugger(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, DEBUGGER_VERSION);
  } catch (error) {
    if (!/already attached/i.test(String(error?.message || error))) throw error;
  }
}

async function detachDebugger(tabId) {
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // Already detached.
  }
}

function send(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function waitForViewer(tabId, isCancelled, onProgress) {
  const deadline = Date.now() + DOCUMENT_READY_TIMEOUT_MS;
  let lastCount = -1;
  let stableChecks = 0;

  while (true) {
    if (isCancelled()) throw new CancelledError();

    let count = 0;
    try {
      count = (await runInPage(tabId, countDocumentPages)) || 0;
    } catch {
      count = 0;
    }

    if (count > 0 && count === lastCount) {
      stableChecks += 1;
      if (stableChecks >= 2) return count;
    } else {
      stableChecks = 0;
    }

    lastCount = count;
    onProgress({ step: 'Esperando el visor', page: 0, total: count || 0 });

    if (Date.now() >= deadline) return count;
    await sleep(250);
  }
}

async function exportSinglePage(tabId, index, pageCount) {
  // Measure in normal screen media. Print media hides every page except the
  // target, which would make getBoundingClientRect() return zeros.
  await send(tabId, 'Emulation.setEmulatedMedia', { media: '' });
  const info = await runInPage(tabId, measureAndIsolatePage, [index]);
  if (!info) throw new Error(`No se encontró la página ${index + 1}.`);

  const width = Math.ceil(Number(info.width) || 0);
  const height = Math.ceil(Number(info.height) || 0);
  if (width <= 0 || height <= 0) {
    throw new Error(`La página ${index + 1} tiene un tamaño inválido (${width}x${height}).`);
  }

  await send(tabId, 'Emulation.setEmulatedMedia', { media: 'print' });

  // Force a fill paint of the isolated page. The 1600x2200 viewport set at job
  // start makes the whole page visible, so this forces Brave/Chromium to paint
  // transformed text layers without changing the page scale.
  await send(tabId, 'Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
  }).catch(() => {});

  const result = await send(tabId, 'Page.printToPDF', {
    landscape: false,
    displayHeaderFooter: false,
    printBackground: true,
    scale: 1,
    paperWidth: width / 96,
    paperHeight: height / 96,
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    marginRight: 0,
    preferCSSPageSize: true,
    pageRanges: '1',
  });

  if (!result?.data) {
    throw new Error(`Chrome no devolvió el PDF de la página ${index + 1}.`);
  }

  const bytes = base64ToBytes(result.data);
  const page = await PDFDocument.load(bytes);
  if (page.getPageCount() !== 1) {
    throw new Error(
      `La página ${index + 1}/${pageCount} generó ${page.getPageCount()} hojas; se esperaba exactamente 1.`
    );
  }
  return bytes;
}

async function mergePdfs(pages) {
  const merged = await PDFDocument.create();
  for (const bytes of pages) {
    const document = await PDFDocument.load(bytes);
    const [page] = await merged.copyPages(document, [0]);
    merged.addPage(page);
  }
  return merged.save();
}

/**
 * Export one Scribd document to PDF bytes.
 *
 * @param {{embedUrl: string, docId?: string, name?: string}} job
 * @param {{isCancelled?: () => boolean, onProgress?: (progress: object) => void}} [options]
 * @returns {Promise<{pdf: Uint8Array, pageCount: number}>}
 */
export async function exportDocument(job, options = {}) {
  const isCancelled = options.isCancelled || (() => false);
  const onProgress = options.onProgress || (() => {});

  let tabId = null;
  let attached = false;

  try {
    if (isCancelled()) throw new CancelledError();

    onProgress({ step: 'Abriendo documento', page: 0, total: 0 });
    tabId = await openDocumentTab(job.embedUrl);
    if (isCancelled()) throw new CancelledError();

    await attachDebugger(tabId);
    attached = true;
    await send(tabId, 'Page.enable');

    // Match the Python downloader's 1600x2200 window. This gives the Scribd
    // viewer a tall, stable viewport so the whole page can be painted without
    // temporarily turning the tab visible.
    await send(tabId, 'Emulation.setDeviceMetricsOverride', {
      width: 1600,
      height: 2200,
      deviceScaleFactor: 1,
      mobile: false,
    }).catch(() => {});

    // Background tabs can be frozen or treated as unfocused by Brave. Keep the
    // document alive and let it paint while the debugger prints it.
    await send(tabId, 'Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    await send(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});

    const detected = await waitForViewer(tabId, isCancelled, onProgress);
    if (!detected) {
      const info = await runInPage(tabId, readViewerInfo).catch(() => ({
        title: '',
        bodyText: '',
        url: job.embedUrl,
      }));
      const reason = classifyLoadFailure(info.title, info.bodyText, info.url || job.embedUrl);
      throw new Error(describeLoadFailure(info.title, info.bodyText, info.url || job.embedUrl), {
        cause: reason,
      });
    }

    onProgress({ step: 'Preparando la página', page: 0, total: 0 });
    await runInPage(tabId, hideCookieDialogs);
    await runInPage(tabId, prepareDocumentForPrint);
    await runInPage(tabId, injectPrintStyles);
    await runInPage(tabId, waitForRenderStability, [RENDER_SETTLE_TIMEOUT_MS]);

    // Kept for parity with the Python downloader's diagnostics.
    await runInPage(tabId, detectDocumentPaperSize).catch(() => null);

    const pageCount = (await runInPage(tabId, countPrintablePages)) || 0;
    if (!pageCount) {
      throw new Error('El visor no contiene páginas imprimibles (.outer_page).');
    }

    const pages = [];
    let batch = [];

    for (let index = 0; index < pageCount; index += 1) {
      if (isCancelled()) throw new CancelledError();

      if (index % BATCH_SIZE === 0) {
        const end = Math.min(pageCount, index + BATCH_SIZE);
        batch = Array.from({ length: end - index }, (_, offset) => index + offset + 1);
        onProgress({ step: 'Cargando páginas', page: index, total: pageCount });

        const loaded = await runInPage(tabId, loadPageBatch, [batch, PAGE_LOAD_TIMEOUT_MS]);
        if (!loaded || !loaded.supported) {
          throw new Error(
            'Scribd no expone window.docManager.pages; no se pudieron cargar las páginas.'
          );
        }
        if (loaded.failed?.length) {
          const detail = loaded.failed
            .map((item) => `${item.pageNum} (${item.reason})`)
            .join(', ');
          throw new Error(`No se pudieron cargar estas páginas: ${detail}`);
        }
      }

      onProgress({ step: 'Imprimiendo páginas', page: index + 1, total: pageCount });
      pages.push(await exportSinglePage(tabId, index, pageCount));

      if (isCancelled()) throw new CancelledError();

      const batchEnd = (index + 1) % BATCH_SIZE === 0 || index + 1 === pageCount;
      if (batchEnd) {
        await runInPage(tabId, clearIsolatedPageStyle).catch(() => {});
        await runInPage(tabId, releasePageBatch, [batch]).catch(() => {});
        await send(tabId, 'HeapProfiler.collectGarbage', {}).catch(() => {});
      }
    }

    onProgress({ step: 'Uniendo PDF', page: pageCount, total: pageCount });
    const pdf = await mergePdfs(pages);
    return { pdf, pageCount };
  } finally {
    if (attached && tabId !== null) await detachDebugger(tabId);
    if (tabId !== null) await closeDocumentTab(tabId);
  }
}
