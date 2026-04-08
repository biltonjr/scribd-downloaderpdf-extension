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
     * Inyecta jsPDF dinámicamente si no está disponible.
     */
    async function handleGeneratePdf(sendResponse) {
        try {
            // Inyectar jsPDF si no está ya disponible en window
            if (typeof window.jspdf === 'undefined') {
                await injectJsPdf();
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
                    // Canvas tainted (CORS) — intentar PNG como fallback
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
     * Inyecta la librería jsPDF en el contexto de la página como script tag.
     */
    function injectJsPdf() {
        return new Promise((resolve, reject) => {
            if (typeof window.jspdf !== 'undefined') {
                resolve();
                return;
            }

            const script = document.createElement('script');
            script.src = chrome.runtime.getURL('jspdf.umd.min.js');
            script.onload = () => {
                script.remove();
                resolve();
            };
            script.onerror = () => {
                script.remove();
                reject(new Error('No se pudo cargar jsPDF.'));
            };
            (document.head || document.documentElement).appendChild(script);
        });
    }
}
