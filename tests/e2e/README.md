# Live end-to-end test

This launches Chromium with the unpacked extension, downloads a real Scribd
document through `chrome.debugger`, and checks the resulting PDF with pdf-lib.

It is intentionally not part of `npm test` because it needs Chromium and
internet access.

## Run

```bash
npm install
npx playwright install chromium

# Small document (2 pages)
npm run test:e2e

# Document with a scaled text layer (the "only header" regression)
SCRIBD_E2E_TEXT_LAYER=1 npm run test:e2e

# Large document (307 pages)
SCRIBD_E2E_LARGE=1 npm run test:e2e

# Any document
SCRIBD_E2E_URL="https://www.scribd.com/document/..." npm run test:e2e
```

If `pdftotext` is installed, the test also checks that the downloaded PDF contains
searchable words, not just pages.

Files are saved to `tests/e2e/out/`.
