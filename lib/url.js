// URL handling for Scribd links.
//
// Accepts every shape Scribd uses in practice: www and locale subdomains,
// /document/ and legacy /doc/ paths, /embeds/<id>/content, missing scheme or
// title, and private links with secret_password.

const DOC_PATH = /^\/(?:document|doc|embeds)\/(\d+)(?:\/([^/?#]*))?/;
const SUPPORTED_FORMATS = ['pdf', 'docx', 'txt'];

export function isScribdHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return host === 'scribd.com' || host.endsWith('.scribd.com');
}

/**
 * Parse a Scribd document URL.
 *
 * @returns {{docId: string, slug: string, secretPassword: string | null,
 *   embedUrl: string, sourceUrl: string} | null}
 */
export function parseScribdUrl(input) {
  let value = String(input || '').trim();
  if (!value) return null;

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!isScribdHost(url.hostname)) return null;

  const match = url.pathname.match(DOC_PATH);
  if (!match) return null;

  const docId = match[1];
  let slug = match[2] || '';
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Keep the raw slug when it contains a malformed escape.
  }
  // /embeds/<id>/content is the embed URL itself, not a title.
  if (slug === 'content') slug = '';

  const secretPassword = url.searchParams.get('secret_password');
  let embedUrl = `https://www.scribd.com/embeds/${docId}/content`;
  if (secretPassword) {
    embedUrl += `?secret_password=${encodeURIComponent(secretPassword)}`;
  }

  return {
    docId,
    slug,
    secretPassword: secretPassword || null,
    embedUrl,
    sourceUrl: value,
  };
}

export function redactUrl(url) {
  return String(url || '').replace(/(secret_password=)[^&#]*/i, '$1REDACTED');
}

export function sanitizeFilename(name, fallback = 'scribd_document') {
  const clean = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
    .replace(/^\.+|\.+$/g, '');
  return clean || fallback;
}

export function baseNameFromUrl(url) {
  const info = parseScribdUrl(url);
  if (info) return sanitizeFilename(info.slug || info.docId);

  let path = '';
  try {
    path = new URL(String(url || ''), 'https://www.scribd.com').pathname;
  } catch {
    return 'scribd_document';
  }
  const last = path.replace(/\/+$/, '').split('/').pop() || '';
  try {
    return sanitizeFilename(decodeURIComponent(last));
  } catch {
    return sanitizeFilename(last);
  }
}

/** Split pasted text into links. Blank lines and '#' comments are ignored. */
export function readLinksFromText(text) {
  const links = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    for (const part of trimmed.split(/\s+/)) {
      if (part) links.push(part);
    }
  }
  return links;
}

/** Keep only known formats, de-duplicated and in a stable order. */
export function normalizeFormats(value) {
  const requested = new Set(
    (Array.isArray(value) ? value : String(value || '').split(','))
      .map((format) => String(format || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const formats = SUPPORTED_FORMATS.filter((format) => requested.has(format));
  return formats.length ? formats : ['pdf'];
}

function nameInUse(name, used) {
  return used.has(name.toLowerCase());
}

function uniqueBaseName(baseName, docId, used) {
  if (!nameInUse(baseName, used)) return baseName;

  const stem = `${baseName}-${docId}`;
  let candidate = stem;
  let suffix = 2;
  while (nameInUse(candidate, used)) {
    candidate = `${stem}-${suffix++}`;
  }
  return candidate;
}

/**
 * Turn a list of pasted links into download jobs.
 *
 * Already active document ids are treated as duplicates. Two documents with
 * the same title get the document id appended.
 *
 * @param {string[]} urls
 * @param {{ids?: Set<string>, names?: Set<string>}} [active]
 */
export function planDownloads(urls, active = {}) {
  const usedIds = new Set(active.ids || []);
  const usedNames = new Set(
    [...(active.names || [])].map((name) => String(name).toLowerCase())
  );
  const jobs = [];
  const invalid = [];
  const duplicates = [];

  for (const raw of urls || []) {
    const input = String(raw || '').trim();
    if (!input) continue;

    const info = parseScribdUrl(input);
    if (!info) {
      invalid.push(input);
      continue;
    }

    if (usedIds.has(info.docId)) {
      duplicates.push(input);
      continue;
    }
    usedIds.add(info.docId);

    const baseName = uniqueBaseName(baseNameFromUrl(input), info.docId, usedNames);
    usedNames.add(baseName.toLowerCase());
    jobs.push({ url: input, info, baseName });
  }

  return { jobs, invalid, duplicates };
}
