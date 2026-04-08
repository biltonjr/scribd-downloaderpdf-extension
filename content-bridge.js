/**
 * content-bridge.js
 * Runs as a persistent content script. Acts as a bridge between the popup
 * and the page DOM. Uses chrome.runtime messaging for reliable communication.
 */

// Evitar re-inyección múltiple
if (typeof window.__scribdBridgeLoaded === 'undefined') {
    window.__scribdBridgeLoaded = true;

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'DETECT_CANVASES') {
            handleDetectCanvases(sendResponse);
            return true; // Mantiene el canal abierto para respuesta asíncrona
        }

        if (message.action === 'GENERATE_PDF') {
            handleGeneratePdf(sendResponse);
            return true;
        }
    });

    /**
     * Detecta todos los canvases válidos en la página y devuelve metadata.
     */
    function handleDetectCanvases(sendResponse) {
        try {
            const allCanvases = document.querySelectorAll('canvas');
            const validCanvases = [];

            allCanvases.forEach((canvas, index) => {
                // Filtrar canvases con contenido real (no vacíos o de tamaño 0)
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

    /**
     * Genera y descarga el PDF desde los canvases de la página.
     * Carga jsPDF en el mundo aislado del content script via fetch+eval.
     */
    async function handleGeneratePdf(sendResponse) {
        try {
            // Cargar jsPDF en el contexto aislado si no está disponible.
            // NO se puede usar <script> tag porque ese código corre en el MAIN world
            // (contexto de la página), inaccesible desde el mundo aislado del content script.
            if (typeof window.jspdf === 'undefined') {
                await loadJsPdfInIsolatedWorld();
            }

            // Verificar que la carga fue exitosa
            if (typeof window.jspdf === 'undefined' || typeof window.jspdf.jsPDF !== 'function') {
                throw new Error('jsPDF no se pudo inicializar en el contexto del content script.');
            }

            const { jsPDF } = window.jspdf;
            const canvases = [...document.querySelectorAll('canvas')].filter(
                c => c.width > 0 && c.height > 0
            );

            if (canvases.length === 0) {
                sendResponse({ success: false, error: 'No se encontraron páginas válidas.' });
                return;
            }

            // Orientación basada en el primer canvas
            const firstCanvas = canvases[0];
            const orientation = firstCanvas.width >= firstCanvas.height ? 'landscape' : 'portrait';
            const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
            const pdfWidth = pdf.internal.pageSize.getWidth();

            canvases.forEach((canvas, index) => {
                if (index > 0) pdf.addPage();

                let imgData;
                try {
                    imgData = canvas.toDataURL('image/jpeg', 0.92);
                } catch (e) {
                    // Canvas tainted por CORS — fallback a PNG
                    imgData = canvas.toDataURL('image/png');
                }

                const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
                pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
            });

            const filename = `scribd-doc-${Date.now()}.pdf`;
            pdf.save(filename);

            sendResponse({ success: true, pages: canvases.length, filename });
        } catch (err) {
            sendResponse({ success: false, error: err.message });
        }
    }

    /**
     * Carga jsPDF directamente en el mundo aislado del content script.
     *
     * Por qué fetch + new Function en vez de <script> tag:
     *   - Los <script> tags se ejecutan en el MAIN world (contexto de la página web).
     *   - El content script vive en un ISOLATED world con su propio `window`.
     *   - Al hacer fetch del recurso de extensión y evaluarlo con new Function(),
     *     el código se ejecuta en el mundo aislado y `window.jspdf` queda disponible
     *     para el content script.
     */
    async function loadJsPdfInIsolatedWorld() {
        if (typeof window.jspdf !== 'undefined') return;

        const url = chrome.runtime.getURL('jspdf.umd.min.js');

        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`No se pudo cargar jsPDF (HTTP ${response.status}).`);
        }

        const code = await response.text();

        // Ejecutar en el contexto aislado actual (no en la página)
        // eslint-disable-next-line no-new-func
        const runner = new Function(code);
        runner();

        // Pequeña pausa para que el UMD module se registre en window
        await new Promise(r => setTimeout(r, 50));

        if (typeof window.jspdf === 'undefined') {
            throw new Error('jsPDF se cargó pero no se registró en window.jspdf.');
        }
    }
}
