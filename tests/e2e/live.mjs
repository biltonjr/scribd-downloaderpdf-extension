// Live end-to-end test against real Scribd documents.
//
// This launches Chromium with the unpacked extension, enqueues a document and
// waits for Chrome's download manager to finish. It needs Playwright:
//
//   npm install
//   npx playwright install chromium
//   npm run test:e2e
//
// Optional:
//   SCRIBD_E2E_URL=<scribd link>   use another document
//   SCRIBD_E2E_LARGE=1             also test a 300+ page document

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

import { PDFDocument } from '../../vendor/pdf-lib.esm.min.js';

const here = dirname(fileURLToPath(import.meta.url));
const extension = resolve(here, '..', '..');
const profile = mkdtempSync(join(tmpdir(), 'scribd-e2e-'));
const outDir = join(here, 'out');

const SMALL = ['https://www.scribd.com/document/523403201/Resume-Template'];
const TEXT_LAYER = [
  'https://es.scribd.com/document/983742694/EF4e-Preint-Filetest-01A-AK-Mod',
];
const LARGE = [
  'https://www.scribd.com/document/903361807/WorkdaySimpleIntegrations-EIB-31v2',
];

const urls = process.env.SCRIBD_E2E_URL
  ? [process.env.SCRIBD_E2E_URL]
  : process.env.SCRIBD_E2E_LARGE === '1'
    ? LARGE
    : process.env.SCRIBD_E2E_TEXT_LAYER === '1'
      ? TEXT_LAYER
      : SMALL;

mkdirSync(outDir, { recursive: true });

function searchableText(file) {
  try {
    return execFileSync('pdftotext', ['-layout', file, '-'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  channel: 'chromium',
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    '--no-sandbox',
    '--disable-dev-shm-usage',
  ],
});

try {
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extensionId = new URL(worker.url()).host;

  const page = await context.newPage();
  const exceptions = [];
  page.on('pageerror', (error) => exceptions.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
      exceptions.push(message.text());
    }
  });

  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await page.waitForTimeout(500);

  const enqueue = await page.evaluate(
    (links) => chrome.runtime.sendMessage({ type: 'enqueue', urls: links, formats: ['pdf'] }),
    urls
  );
  assert.ok(enqueue?.added >= 1, JSON.stringify(enqueue));

  const deadline = Date.now() + (process.env.SCRIBD_E2E_LARGE === '1' ? 600_000 : 180_000);
  let jobs = [];

  while (Date.now() < deadline) {
    const state = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'get-jobs' }));
    jobs = state?.jobs || [];

    if (jobs.length && jobs.every((job) => ['done', 'error', 'cancelled'].includes(job.status))) {
      break;
    }
    await page.waitForTimeout(2000);
  }

  assert.ok(jobs.length > 0, 'no jobs were created');
  for (const job of jobs) {
    assert.equal(job.status, 'done', `${job.name}: ${job.error || job.status}`);

    const downloads = await page.evaluate(() => chrome.downloads.search({}));
    const record = downloads.find((download) => download.id === job.files?.[0]?.downloadId);
    assert.ok(record?.filename, `missing downloaded file for ${job.name}`);

    const bytes = readFileSync(record.filename);
    const pdf = await PDFDocument.load(bytes);
    assert.ok(pdf.getPageCount() > 0, 'PDF has no pages');
    if (process.env.SCRIBD_E2E_LARGE === '1') {
      assert.ok(pdf.getPageCount() > 100, `expected a large PDF, got ${pdf.getPageCount()} pages`);
    }

    const destination = join(outDir, `${job.name}.pdf`);
    copyFileSync(record.filename, destination);

    const text = searchableText(destination);
    if (text !== null) {
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      assert.ok(words > 20, `${job.name}: expected searchable text, got ${words} words`);
      console.log(`   text: ${words} words`);
    } else {
      console.log('   pdftotext not available; skipped text check');
    }

    console.log(
      `OK ${job.name}: ${pdf.getPageCount()} pages, ${Math.round(bytes.length / 1024)} KB -> ${destination}`
    );
  }

  assert.deepEqual(exceptions, [], 'extension page reported errors');
} finally {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}
