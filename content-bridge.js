/**
 * content-bridge.js
 * Content script (Isolated World) — detecta páginas del documento Scribd
 * y extrae las URLs JSONP que contienen el HTML de cada página.
 *
 * Busca el script con docManager.addPage() dentro del contenedor principal
 * del documento (div.outer_page_container[role="document"][tabindex="0"]).
 *
 * Cada llamada a docManager.addPage() contiene:
 *   - pageNum:     número de página
 *   - origWidth:   ancho original en px
 *   - origHeight:  alto original en px
 *   - contentUrl:  URL del JSONP con el HTML completo de la página
 *   - blur:        si la página tiene blur (restricción de previsualización)
 */

// Guard para evitar re-inyección múltiple
if (typeof window.__scribdBridgeLoaded === 'undefined') {
    window.__scribdBridgeLoaded = true;

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'DETECT_PAGES') {
            handleDetectPages(sendResponse);
            return true; // Mantiene el canal abierto para respuesta asíncrona
        }
    });

    // ─── RELAY DE IMÁGENES (MAIN world ↔ Background Service Worker) ──────
    // El MAIN world no tiene acceso a chrome.runtime, así que el content
    // script actúa como puente para las solicitudes de imágenes cross-origin.
    //
    // Flujo: MAIN world → postMessage → content-bridge → chrome.runtime
    //        → background.js (fetch sin CORS) → respuesta por la misma cadena

    window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        if (event.data?.type === '__SCRIBD_FETCH_IMAGES') {
            relayImageFetchToBackground(event.data);
        }
    });

    async function relayImageFetchToBackground(data) {
        try {
            const response = await chrome.runtime.sendMessage({
                action: 'FETCH_IMAGES_BATCH',
                urls: data.urls,
            });

            window.postMessage({
                type: '__SCRIBD_IMAGES_RESULT',
                batchId: data.batchId,
                ...response,
            }, '*');
        } catch (err) {
            window.postMessage({
                type: '__SCRIBD_IMAGES_RESULT',
                batchId: data.batchId,
                success: false,
                error: err.message,
            }, '*');
        }
    }

    // ─── DETECCIÓN DE PÁGINAS ─────────────────────────────────────────────

    /**
     * Detecta las páginas del documento Scribd parseando el script que contiene
     * las llamadas a docManager.addPage().
     *
     * Estrategias de búsqueda (en orden):
     * 1. Dentro del div.outer_page_container[role="document"][tabindex="0"]
     * 2. En todos los <script> de la página (fallback)
     */
    function handleDetectPages(sendResponse) {
        try {
            let scriptContent = null;

            // Estrategia 1: buscar dentro del contenedor del documento
            const container = document.querySelector(
                'div.outer_page_container[role="document"][tabindex="0"]'
            );

            if (container) {
                const scriptEl = container.querySelector('script');
                if (scriptEl?.textContent?.includes('docManager.addPage')) {
                    scriptContent = scriptEl.textContent;
                }
            }

            // Estrategia 2: buscar en todos los scripts de la página
            if (!scriptContent) {
                for (const s of document.querySelectorAll('script')) {
                    if (s.textContent?.includes('docManager.addPage')) {
                        scriptContent = s.textContent;
                        break;
                    }
                }
            }

            if (!scriptContent) {
                sendResponse({
                    success: false,
                    error: 'No se encontró docManager.addPage() en la página. ¿Es un documento Scribd cargado?'
                });
                return;
            }

            const pages = parseDocManagerScript(scriptContent);

            if (!pages.length) {
                sendResponse({
                    success: false,
                    error: 'Se encontró el script pero no se pudieron extraer las páginas. El formato puede haber cambiado.'
                });
                return;
            }

            sendResponse({
                success: true,
                pages,
                totalDetected: pages.length,
                blurredCount: pages.filter(p => p.blur).length,
            });

        } catch (err) {
            sendResponse({ success: false, error: err.message });
        }
    }

    // ─── PARSEO DEL SCRIPT ────────────────────────────────────────────────

    /**
     * Parsea el contenido del script que contiene las llamadas a docManager.addPage().
     * Extrae pageNum, origWidth, origHeight, contentUrl y blur de cada página.
     *
     * Ejemplo de bloque parseado:
     *   docManager.addPage({
     *     pageNum: 1,
     *     origWidth: 901,
     *     origHeight: 901,
     *     containerElem: document.getElementById("outer_page_1"),
     *     blur: false,
     *     contentUrl: "https://html.scribdassets.com/.../pages/1-xxx.jsonp"
     *   });
     */
    function parseDocManagerScript(scriptContent) {
        const pages = [];
        const regex = /docManager\.addPage\(\{([\s\S]*?)\}\s*\)/g;
        let match;

        while ((match = regex.exec(scriptContent)) !== null) {
            const block = match[1];

            const pageNum    = parseIntMatch(block, /pageNum:\s*(\d+)/);
            const origWidth  = parseIntMatch(block, /origWidth:\s*(\d+)/);
            const origHeight = parseIntMatch(block, /origHeight:\s*(\d+)/);
            const contentUrl = parseStringMatch(block, /contentUrl:\s*"([^"]+)"/);
            const blur       = parseBoolMatch(block, /blur:\s*(true|false)/);

            if (pageNum !== null && contentUrl) {
                pages.push({
                    pageNum,
                    origWidth: origWidth || 0,
                    origHeight: origHeight || 0,
                    contentUrl,
                    blur: !!blur,
                });
            }
        }

        // Ordenar por número de página
        return pages.sort((a, b) => a.pageNum - b.pageNum);
    }

    // ─── HELPERS DE PARSEO ────────────────────────────────────────────────

    function parseIntMatch(str, regex) {
        const m = str.match(regex);
        return m ? parseInt(m[1], 10) : null;
    }

    function parseStringMatch(str, regex) {
        const m = str.match(regex);
        return m ? m[1] : null;
    }

    function parseBoolMatch(str, regex) {
        const m = str.match(regex);
        return m ? m[1] === 'true' : false;
    }
}
