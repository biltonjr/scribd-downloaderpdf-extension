/**
 * content-bridge.js
 * Content script (Isolated World) — sólo detecta canvases.
 *
 * La generación del PDF se maneja desde popup.js vía:
 *   chrome.scripting.executeScript({ files: ['jspdf.umd.min.js'], world: 'MAIN' })
 *   chrome.scripting.executeScript({ func: generatePdfInPage,     world: 'MAIN' })
 *
 * Esto ejecuta el código en el MAIN world (contexto real de la página), donde
 * jsPDF puede registrarse en window.jspdf sin restricciones de CSP de MV3.
 */

// Guard para evitar re-inyección múltiple
if (typeof window.__scribdBridgeLoaded === 'undefined') {
    window.__scribdBridgeLoaded = true;

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'DETECT_CANVASES') {
            handleDetectCanvases(sendResponse);
            return true; // Mantiene el canal abierto para respuesta asíncrona
        }
    });

    /**
     * Detecta todos los canvases válidos en la página y devuelve su metadata.
     * Un canvas "válido" es aquel con width > 0 y height > 0 (tiene contenido).
     */
    function handleDetectCanvases(sendResponse) {
        try {
            const allCanvases = document.querySelectorAll('canvas');
            const validCanvases = [];

            allCanvases.forEach((canvas, index) => {
                if (canvas.width > 0 && canvas.height > 0) {
                    validCanvases.push({
                        index,
                        width: canvas.width,
                        height: canvas.height,
                        id: canvas.id || null,
                        className: canvas.className || null,
                    });
                }
            });

            sendResponse({
                success: true,
                total: allCanvases.length,
                valid: validCanvases.length,
                canvases: validCanvases
            });
        } catch (err) {
            sendResponse({ success: false, error: err.message });
        }
    }
}
