// Adds a small "Descargar" button to Scribd document pages.
// It only hands the page link to the background worker; the download itself
// runs in a background tab.

(() => {
  if (window.__scribdDownloaderButton) return;
  window.__scribdDownloaderButton = true;

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'closed' });

  root.innerHTML = `
    <style>
      :host {
        all: initial;
        --cobalt: #3157e8;
        --cobalt-strong: #2445c7;
        --on-cobalt: #ffffff;
        --coral: #ff6a4d;
        --mint: #1f9d6b;
        --danger: #e5484d;
        --ink: #101828;
        --paper: #ffffff;
        --line: #d9e1ec;
      }

      .wrap {
        display: flex;
        align-items: stretch;
        overflow: hidden;
        border-radius: 999px;
        box-shadow: 0 12px 28px rgba(16, 24, 40, 0.22);
        font: 13.5px/1.2 "Segoe UI Variable", "Avenir Next", "Segoe UI", system-ui,
          -apple-system, Roboto, sans-serif;
      }

      button {
        border: 0;
        font: inherit;
        cursor: pointer;
      }

      .main {
        display: flex;
        align-items: center;
        gap: 8px;
        max-width: 330px;
        padding: 10px 14px;
        background: var(--cobalt);
        color: var(--on-cobalt);
        font-weight: 650;
        transition: background 0.15s ease, color 0.15s ease;
      }

      .main:hover {
        background: var(--cobalt-strong);
      }

      .main:focus-visible,
      .close:focus-visible {
        outline: 2px solid var(--coral);
        outline-offset: 2px;
      }

      .main.done,
      .main.error {
        background: var(--paper);
        color: var(--ink);
      }

      .main.done {
        color: var(--mint);
      }

      .main.error {
        color: var(--danger);
      }

      .main svg {
        flex: none;
        width: 17px;
        height: 17px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.8;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      .label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .close {
        display: grid;
        place-items: center;
        width: 34px;
        border-left: 1px solid var(--line);
        background: var(--paper);
        color: var(--ink);
        font-size: 17px;
        line-height: 1;
        transition: background 0.15s ease, color 0.15s ease;
      }

      .close:hover {
        background: #f4f7fb;
        color: var(--cobalt);
      }

      @media (prefers-reduced-motion: reduce) {
        .main,
        .close {
          transition: none;
        }
      }
    </style>

    <div class="wrap">
      <button class="main" type="button" title="Guardar este documento con Scribd Downloader PDF">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3.5v10.5" />
          <path d="m8 10.5 4 4 4-4" />
          <path d="M5 20h14" />
        </svg>
        <span class="label" role="status">Descargar</span>
      </button>
      <button class="close" type="button" aria-label="Ocultar botón de descarga" title="Ocultar">
        &times;
      </button>
    </div>
  `;

  const main = root.querySelector('.main');
  const label = root.querySelector('.label');
  let jobId = null;
  let busy = false;

  function show(text, state = '') {
    label.textContent = text;
    main.className = `main ${state}`.trim();
    main.title = text;
  }

  async function start() {
    if (busy) return;
    busy = true;
    show('Iniciando…');

    try {
      const result = await chrome.runtime.sendMessage({
        type: 'enqueue',
        urls: [location.href],
        fromPage: true,
      });
      if (result?.error) throw new Error(result.error);

      if (result.added) show('En cola…');
      else if (result.duplicates) show('Ya se está descargando…');
      else {
        busy = false;
        show('No es una página de documento', 'error');
      }
    } catch (error) {
      busy = false;
      // Happens when the extension was reloaded or updated.
      show('Recarga la página e inténtalo otra vez', 'error');
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'job-update') return;
    const job = message.job;
    if (jobId && job.id !== jobId && job.status !== 'running') return;

    jobId = job.id;

    if (job.status === 'running') {
      const percent = job.total ? ` ${Math.floor((100 * job.page) / job.total)}%` : '';
      show(job.step === 'Imprimiendo páginas' ? `Descargando${percent}` : `${job.step || 'Iniciando'}…`);
    } else if (job.status === 'done') {
      busy = false;
      jobId = null;
      show('✓ Guardado en Descargas', 'done');
    } else if (job.status === 'cancelled') {
      busy = false;
      jobId = null;
      show('Descargar');
    } else if (job.status === 'error') {
      busy = false;
      jobId = null;
      show(`Error: ${job.error || 'inténtalo otra vez'}`, 'error');
    }
  });

  main.addEventListener('click', start);
  root.querySelector('.close').addEventListener('click', () => host.remove());
  document.documentElement.append(host);
})();
