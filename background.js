/**
 * background.js — Service Worker de la extensión
 *
 * Responsabilidad principal: descargar imágenes cross-origin y convertirlas
 * a Data URLs (base64). El service worker puede usar fetch() sin restricciones
 * de CORS gracias a host_permissions: ["<all_urls>"] en el manifest.
 *
 * Flujo:
 *   MAIN world → postMessage → content-bridge → chrome.runtime.sendMessage
 *   → background.js (fetch + base64) → respuesta por la misma cadena
 */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

    // ── Batch: múltiples imágenes en paralelo ───────────────────────────
    if (message.action === 'FETCH_IMAGES_BATCH') {
        handleFetchBatch(message.urls)
            .then(results => sendResponse({ success: true, results }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true; // Respuesta asíncrona
    }

    // ── Individual: una imagen ──────────────────────────────────────────
    if (message.action === 'FETCH_AS_BASE64') {
        fetchAsBase64(message.url)
            .then(dataUrl => sendResponse({ success: true, dataUrl }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }
});

// ─── BATCH FETCH ──────────────────────────────────────────────────────────────

/**
 * Descarga múltiples imágenes en paralelo y las convierte a base64.
 * URLs duplicadas se procesan una sola vez.
 *
 * @param {string[]} urls - Array de URLs de imágenes
 * @returns {Object} Mapa { url → dataUrl } (dataUrl es null si falló)
 */
async function handleFetchBatch(urls) {
    const results = {};
    const uniqueUrls = [...new Set(urls)];

    await Promise.allSettled(
        uniqueUrls.map(async (url) => {
            try {
                results[url] = await fetchAsBase64(url);
            } catch (e) {
                console.warn(`[ScribdPDF:BG] Imagen falló: ${url}`, e.message);
                results[url] = null;
            }
        })
    );

    return results;
}

// ─── FETCH + BASE64 ──────────────────────────────────────────────────────────

/**
 * Descarga una URL y la convierte a Data URL (base64).
 * Intenta HTTPS primero (evita mixed content), luego HTTP como fallback.
 *
 * @param {string} url - URL de la imagen
 * @returns {string} Data URL (base64)
 */
async function fetchAsBase64(url) {
    // Normalizar a HTTPS para evitar bloqueo por mixed content
    let fetchUrl = url;
    if (url.startsWith('http://')) {
        fetchUrl = url.replace('http://', 'https://');
    }

    let response;
    try {
        response = await fetch(fetchUrl, { credentials: 'omit' });
    } catch (e) {
        // Si HTTPS falló y el original era HTTP, intentar HTTP
        if (fetchUrl !== url) {
            response = await fetch(url, { credentials: 'omit' });
        } else {
            throw e;
        }
    }

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const blob = await response.blob();
    return blobToDataURL(blob);
}

/**
 * Convierte un Blob a Data URL usando FileReader.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('FileReader falló al convertir blob'));
        reader.readAsDataURL(blob);
    });
}
