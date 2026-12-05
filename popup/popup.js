import { normalizeFormats, parseScribdUrl, readLinksFromText } from '../lib/url.js';

const FORMAT_NAMES = { pdf: 'PDF', docx: 'Word', txt: 'Texto' };
const ICONS = {
  cancel: 'M6 6l8 8M14 6l-8 8',
  retry: 'M16 10a6 6 0 1 1-1.76-4.24M16 4v4h-4',
  folder:
    'M3.5 6.5A1.5 1.5 0 0 1 5 5h3l1.5 1.8h5.5A1.5 1.5 0 0 1 17 8.3v6.2a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z',
  remove: 'M4 6h12M8 6V4h4v2m-6.5 0 .7 10h7.6l.7-10M8.5 9v4.5M11.5 9v4.5',
};

const $ = (id) => document.getElementById(id);
const els = {
  current: $('current'),
  currentTitle: $('current-title'),
  linksCard: $('links-card'),
  links: $('links'),
  toggleLinks: $('toggle-links'),
  download: $('download'),
  downloadLabel: $('download-label'),
  feedback: $('feedback'),
  queue: $('queue'),
  jobs: $('jobs'),
  clear: $('clear'),
  version: $('version'),
  formats: [...document.querySelectorAll('input[name="format"]')],
};

/** The Scribd document open in the current tab, if any. */
let currentDoc = null;
/** true = download the current page; false = use the links box. */
let usePage = false;

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function selectedFormats() {
  return els.formats.filter((input) => input.checked).map((input) => input.value);
}

function setFeedback(text, bad = false) {
  els.feedback.textContent = text;
  els.feedback.classList.toggle('bad', bad);
}

function refreshButton() {
  const formats = selectedFormats();
  const links = usePage ? 1 : readLinksFromText(els.links.value).length;
  els.download.disabled = !formats.length || !links;
  els.downloadLabel.textContent = links > 1 ? `Descargar ${links} documentos` : 'Descargar';
}

function setMode(page) {
  usePage = Boolean(page && currentDoc);
  els.current.hidden = !usePage;
  els.linksCard.hidden = usePage;
  els.toggleLinks.hidden = !currentDoc;
  els.toggleLinks.textContent = usePage ? 'Descargar otros enlaces' : 'Descargar esta página';
  if (!usePage) els.links.focus();
  refreshButton();
}

function titleFromTab(tab, info) {
  const cleaned = (tab.title || '')
    .replace(/\s*[|–—-]\s*Scribd\s*$/i, '')
    .replace(/\s*\|\s*PDF.*$/i, '')
    .trim();
  if (cleaned && !/^scribd$/i.test(cleaned)) return cleaned;
  return info.slug ? info.slug.replace(/[-_]+/g, ' ') : `Documento ${info.docId}`;
}

// ---------------------------------------------------------------- jobs list

function iconButton(kind, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-button';
  button.dataset.kind = kind;
  button.title = label;
  button.setAttribute('aria-label', label);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[kind]);
  svg.append(path);
  button.append(svg);
  button.addEventListener('click', onClick);
  return button;
}

function statusText(job) {
  // Same order as the "Save as" choices.
  const formats = Object.keys(FORMAT_NAMES)
    .filter((format) => job.formats.includes(format))
    .map((format) => FORMAT_NAMES[format])
    .join(', ');

  switch (job.status) {
    case 'queued':
      return `En espera · ${formats}`;
    case 'running':
      if (job.total && job.step === 'Imprimiendo páginas') {
        return `Página ${job.page} de ${job.total}`;
      }
      return `${job.step || 'Iniciando'}…`;
    case 'done': {
      const pages = `${job.total} página${job.total === 1 ? '' : 's'}`;
      return `Guardado · ${pages} · ${formats}`;
    }
    case 'cancelled':
      return 'Cancelada';
    default:
      return job.error || 'Algo salió mal.';
  }
}

function renderJob(job) {
  const item = document.createElement('li');
  item.className = `job ${job.status}`;

  const title = document.createElement('div');
  title.className = 'job-title';
  title.textContent = job.title || job.name;
  title.title = job.displayUrl || '';

  const status = document.createElement('div');
  status.className = 'job-status';
  status.textContent = statusText(job);

  const actions = document.createElement('div');
  actions.className = 'job-actions';

  if (job.status === 'queued' || job.status === 'running') {
    actions.append(iconButton('cancel', 'Cancelar', () => send({ type: 'cancel', id: job.id })));
  } else {
    if (job.status === 'done' && job.files?.length) {
      actions.append(
        iconButton('folder', 'Mostrar en carpeta', () =>
          chrome.downloads.show(job.files[0].downloadId)
        )
      );
    } else {
      actions.append(iconButton('retry', 'Reintentar', () => send({ type: 'retry', id: job.id })));
    }
    actions.append(
      iconButton('remove', 'Quitar de la lista', () => send({ type: 'remove', id: job.id }))
    );
  }

  item.append(title, actions, status);

  if (job.status === 'running') {
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('i');
    const known = job.total > 0 && job.step === 'Imprimiendo páginas';

    if (known) fill.style.width = `${Math.max(3, (100 * job.page) / job.total)}%`;
    else bar.classList.add('busy');

    bar.setAttribute('role', 'progressbar');
    if (known) {
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', String(job.total));
      bar.setAttribute('aria-valuenow', String(job.page));
    }
    bar.append(fill);
    item.append(bar);
  }

  return item;
}

function renderJobs(jobs) {
  const list = [...(jobs || [])].reverse(); // newest first
  els.queue.hidden = !list.length;
  els.clear.hidden = !list.some((job) => !['queued', 'running'].includes(job.status));
  els.jobs.replaceChildren(...list.map(renderJob));
}

// ---------------------------------------------------------------- actions

async function startDownload() {
  const formats = normalizeFormats(selectedFormats());
  const urls = usePage ? [currentDoc.url] : readLinksFromText(els.links.value);
  if (!urls.length) return;

  els.download.disabled = true;

  try {
    const result = await send({ type: 'enqueue', urls, formats });
    if (result?.error) throw new Error(result.error);

    const notes = [];
    if (result.added) {
      notes.push(result.added === 1 ? 'Descarga iniciada.' : `${result.added} descargas añadidas.`);
    }
    if (result.duplicates) notes.push(`${result.duplicates} ya estaban en la lista.`);
    if (result.invalid.length) {
      notes.push(
        result.invalid.length === 1
          ? 'Un enlace no es de un documento de Scribd.'
          : `${result.invalid.length} enlaces no son de documentos de Scribd.`
      );
    }

    setFeedback(notes.join(' '), !result.added);
    if (!usePage) els.links.value = result.invalid.join('\n');
  } catch (error) {
    setFeedback(`No se pudo iniciar: ${error.message}`, true);
  }

  refreshButton();
}

async function init() {
  const [{ formats }, session, tabs] = await Promise.all([
    chrome.storage.local.get('formats'),
    send({ type: 'get-jobs' }),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  els.version.textContent = `v${chrome.runtime.getManifest().version}`;

  const saved = normalizeFormats(formats);
  for (const input of els.formats) {
    // The current build always produces PDF; keep it selected even if an old
    // stored preference only listed another format.
    input.checked = input.value === 'pdf' || saved.includes(input.value);
  }

  // popup.html?url=...&title=... previews the popup for a given page.
  const preview = new URLSearchParams(location.search);
  const tab = preview.get('url')
    ? { url: preview.get('url'), title: preview.get('title') || '' }
    : tabs[0];

  const info = tab?.url ? parseScribdUrl(tab.url) : null;
  if (info) {
    currentDoc = { url: tab.url, info };
    els.currentTitle.textContent = titleFromTab(tab, info);
  }

  setMode(Boolean(currentDoc));
  renderJobs(session?.jobs);

  for (const input of els.formats) {
    input.addEventListener('change', () => {
      chrome.storage.local.set({ formats: selectedFormats() });
      refreshButton();
    });
  }

  els.links.addEventListener('input', () => {
    setFeedback('');
    refreshButton();
  });

  els.links.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) startDownload();
  });

  els.toggleLinks.addEventListener('click', () => setMode(!usePage));
  els.download.addEventListener('click', startDownload);
  els.clear.addEventListener('click', () => send({ type: 'clear-finished' }));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.jobs) renderJobs(changes.jobs.newValue);
  });
}

init();
