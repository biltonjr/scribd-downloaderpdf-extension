import { redactUrl } from './url.js';

// Human-readable reasons for a Scribd viewer that did not load any pages.

const BOT_CHECK_MARKERS = [
  'just a moment',
  'checking your browser',
  'verify you are human',
  'attention required',
  'cf-chl',
  'enable javascript and cookies',
];

/**
 * Classify why a Scribd embed showed no pages.
 *
 * @param {string} title
 * @param {string} bodyText
 * @param {string} currentUrl
 * @returns {{code: string, message: string}}
 */
export function classifyLoadFailure(title, bodyText, currentUrl) {
  const heading = String(title || '').toLowerCase();
  const text = String(bodyText || '').toLowerCase();
  const url = String(currentUrl || '').toLowerCase();
  const combined = `${heading}\n${text}`;

  if (BOT_CHECK_MARKERS.some((marker) => combined.includes(marker))) {
    return {
      code: 'bot-check',
      message:
        'Scribd mostró una verificación anti-bots (Cloudflare). Suele pasar en VPS o redes de datacenter. Prueba desde una conexión doméstica o con un proxy residencial.',
    };
  }

  if (['access denied', '403 forbidden', 'blocked'].some((marker) => combined.includes(marker))) {
    return {
      code: 'denied',
      message: 'Scribd bloqueó el acceso desde esta red. Las IPs de VPS suelen estar bloqueadas.',
    };
  }

  if (
    [
      'document not found',
      "can't display this document",
      'page not found',
      '404',
      'no longer available',
      'has been removed',
    ].some((marker) => combined.includes(marker))
  ) {
    return {
      code: 'not-found',
      message: 'El documento no existe. Puede haber sido borrado o hecho privado.',
    };
  }

  if (url.includes('secret_password')) {
    return {
      code: 'bad-password',
      message: 'El secret_password del enlace compartido puede ser incorrecto o haber caducado.',
    };
  }

  if (combined.includes('private')) {
    return {
      code: 'private',
      message:
        'El documento puede ser privado. Usa el enlace compartido completo, incluido su secret_password.',
    };
  }

  if (url.includes('/login') || combined.includes('log in') || combined.includes('sign in')) {
    return {
      code: 'login',
      message: 'Scribd redirigió a la página de login. Puede que este documento requiera una cuenta.',
    };
  }

  return {
    code: 'no-pages',
    message:
      'El visor de Scribd no cargó ninguna página. La red puede ir lenta o Scribd puede estar bloqueando esta IP.',
  };
}

/** Build the text shown when a document produced zero printable pages. */
export function describeLoadFailure(title, bodyText, currentUrl) {
  const reason = classifyLoadFailure(title, bodyText, currentUrl);
  return `No se detectaron páginas imprimibles.\nMotivo: ${reason.message}\nTítulo: ${title || '(sin título)'}\nURL: ${redactUrl(currentUrl) || '(sin URL)'}`;
}
