/**
 * popup.js — Controlador del popup de la extensión
 * Gestiona el flujo: Detectar canvases → Previsualizar → Generar PDF
 */

// ─── REFERENCIAS DOM ───────────────────────────────────────────────────────────
const detectBtn    = document.getElementById('detectBtn');
const downloadBtn  = document.getElementById('downloadBtn');
const btnText      = document.getElementById('btnText');
const btnSpinner   = document.getElementById('btnSpinner');
const statusCard   = document.getElementById('statusCard');
const statusIcon   = document.getElementById('statusIcon');
const statusTitle  = document.getElementById('statusTitle');
const statusMsg    = document.getElementById('statusMsg');
const canvasList   = document.getElementById('canvasList');
const canvasItems  = document.getElementById('canvasItems');
const progressWrap = document.getElementById('progressWrap');
const progressFill = document.getElementById('progressFill');
const progressLabel = document.getElementById('progressLabel');
const progressPct  = document.getElementById('progressPct');

// ─── ESTADO ────────────────────────────────────────────────────────────────────
let detectedCanvases = [];

// ─── UTILIDADES DE UI ──────────────────────────────────────────────────────────

/**
 * Actualiza la tarjeta de estado con icono, título, mensaje y clase visual.
 * @param {'default'|'success'|'warning'|'error'|'loading'} type
 */
function setStatus(type, title, msg) {
    const configs = {
        default:  { icon: '🔍', cls: '' },
        loading:  { icon: '⏳', cls: '' },
        success:  { icon: '✅', cls: 'success' },
        warning:  { icon: '⚠️', cls: 'warning' },
        error:    { icon: '❌', cls: 'error' },
    };

    const { icon, cls } = configs[type] || configs.default;
    statusCard.className = `status-card ${cls}`;
    statusIcon.textContent = icon;
    statusTitle.textContent = title;
    statusMsg.textContent = msg;
}

function setLoading(isLoading) {
    if (isLoading) {
        btnSpinner.style.display = 'block';
        btnText.textContent = 'Generando...';
        downloadBtn.disabled = true;
        detectBtn.disabled = true;
    } else {
        btnSpinner.style.display = 'none';
        btnText.textContent = '⬇ Descargar PDF';
        downloadBtn.disabled = detectedCanvases.length === 0;
        detectBtn.disabled = false;
    }
}

function showProgress(visible) {
    progressWrap.className = visible ? 'progress-wrap visible' : 'progress-wrap';
}

function showCanvasList(canvases) {
    if (!canvases || canvases.length === 0) {
        canvasList.className = 'canvas-list';
        return;
    }

    canvasItems.innerHTML = '';
    canvases.forEach((c, i) => {
        const item = document.createElement('div');
        item.className = 'canvas-item';
        item.innerHTML = `
            <div class="canvas-dot"></div>
            <span class="canvas-item-label">Página ${i + 1}</span>
            <span class="canvas-item-size">${c.width} × ${c.height}px</span>
        `;
        canvasItems.appendChild(item);
    });

    canvasList.className = 'canvas-list visible';
}

// ─── OBTENER TAB ACTIVA ────────────────────────────────────────────────────────

async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
}

// ─── INYECCIÓN SEGURA DEL CONTENT SCRIPT ──────────────────────────────────────
/**
 * Asegura que el content-bridge.js esté inyectado en la pestaña.
 * El content_script del manifest ya lo maneja en páginas normales,
 * pero hacemos inyección explícita por si el usuario abrió la página antes
 * de instalar la extensión.
 */
async function ensureContentScript(tabId) {
    try {
        await chrome.scripting.executeScript({
            target: { tabId },
            files: ['content-bridge.js'],
        });
    } catch (e) {
        // Si ya está inyectado, el guard de window.__scribdBridgeLoaded lo evita
        // Si falla por permisos, lo manejamos más abajo
        console.warn('content-bridge inject:', e.message);
    }
}

// ─── ACCIONES ─────────────────────────────────────────────────────────────────

/**
 * Detecta canvases en la página activa.
 */
async function handleDetect() {
    setStatus('loading', 'Analizando página...', 'Buscando páginas del documento en la pestaña activa.');
    detectBtn.disabled = true;
    downloadBtn.disabled = true;
    canvasList.className = 'canvas-list';
    detectedCanvases = [];

    try {
        const tab = await getActiveTab();

        if (!tab) {
            setStatus('error', 'Sin pestaña activa', 'No se pudo obtener la pestaña actual.');
            detectBtn.disabled = false;
            return;
        }

        // Verificar que no sea una URL restringida (chrome://, edge://, etc.)
        if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('edge://') || tab.url.startsWith('about:')) {
            setStatus('warning', 'Página restringida', 'Esta extensión no puede acceder a páginas internas del navegador.');
            detectBtn.disabled = false;
            return;
        }

        await ensureContentScript(tab.id);

        const response = await chrome.tabs.sendMessage(tab.id, { action: 'DETECT_CANVASES' });

        if (!response || !response.success) {
            throw new Error(response?.error || 'Sin respuesta del content script.');
        }

        detectedCanvases = response.canvases;

        if (detectedCanvases.length === 0) {
            setStatus('warning', 'Sin páginas detectadas',
                `Se encontraron ${response.total} canvas en la página, pero ninguno tiene contenido visible. Asegúrate de que el documento esté cargado completamente.`
            );
        } else {
            setStatus('success', `${detectedCanvases.length} página(s) detectada(s)`,
                `Listo para generar el PDF con ${detectedCanvases.length} página(s). Total canvases en página: ${response.total}.`
            );
            showCanvasList(detectedCanvases);
            downloadBtn.disabled = false;
        }

    } catch (err) {
        setStatus('error', 'Error al detectar', `${err.message}. Recarga la página e intenta de nuevo.`);
        console.error('[ScribdDownloader] detect error:', err);
    } finally {
        detectBtn.disabled = false;
    }
}

/**
 * Función que se inyecta en el MAIN world de la página para generar el PDF.
 * IMPORTANTE: Esta función se serializa y envía a la página, por eso no puede
 * referenciar ninguna variable externa del popup — debe ser 100% autocontenida.
 */
function generatePdfInPage() {
    try {
        if (typeof window.jspdf === 'undefined' || typeof window.jspdf.jsPDF !== 'function') {
            return { success: false, error: 'jsPDF no está disponible en window.jspdf.' };
        }

        const { jsPDF } = window.jspdf;
        const canvases = [...document.querySelectorAll('canvas')].filter(
            c => c.width > 0 && c.height > 0
        );

        if (canvases.length === 0) {
            return { success: false, error: 'No se encontraron páginas válidas.' };
        }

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

        return { success: true, pages: canvases.length, filename };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

/**
 * Genera y descarga el PDF.
 *
 * Flujo MV3 correcto para evitar CSP (sin eval / new Function):
 *   1. Inyectar jsPDF como archivo en MAIN world → se registra en window.jspdf de la página
 *   2. Inyectar generatePdfInPage como función  en MAIN world → puede usar window.jspdf
 *
 * El MAIN world (contexto real de la página) no tiene las restricciones de CSP
 * que aplican a los contextos de extensión (Isolated World / service worker).
 */
async function handleDownload() {
    if (detectedCanvases.length === 0) return;

    setLoading(true);
    showProgress(true);
    progressFill.className = 'progress-fill indeterminate';
    progressLabel.textContent = 'Generando PDF...';
    progressPct.textContent = '';
    setStatus('loading', 'Generando PDF...', `Procesando ${detectedCanvases.length} página(s). Esto puede tomar unos segundos.`);

    try {
        const tab = await getActiveTab();

        // Paso 1: inyectar jsPDF en el MAIN world (contexto de la página).
        // Usa 'files' para evitar cualquier eval — Chrome inyecta el archivo directamente.
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['jspdf.umd.min.js'],
            world: 'MAIN',
        });

        // Paso 2: ejecutar la función generadora en el MAIN world.
        // generatePdfInPage() puede acceder a window.jspdf porque corre en el mismo mundo.
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: generatePdfInPage,
            world: 'MAIN',
        });

        const result = results?.[0]?.result;

        if (!result || !result.success) {
            throw new Error(result?.error || 'Error desconocido al generar el PDF.');
        }

        progressFill.className = 'progress-fill';
        progressFill.style.width = '100%';
        progressLabel.textContent = '¡PDF generado!';
        progressPct.textContent = '100%';

        setStatus('success', '¡Descarga completada!',
            `Se descargaron ${result.pages} página(s) en "${result.filename}".`
        );

    } catch (err) {
        setStatus('error', 'Error al generar PDF', `${err.message}`);
        console.error('[ScribdDownloader] download error:', err);
        showProgress(false);
    } finally {
        setLoading(false);

        setTimeout(() => {
            showProgress(false);
            progressFill.style.width = '0%';
        }, 3000);
    }
}

// ─── EVENT LISTENERS ───────────────────────────────────────────────────────────
detectBtn.addEventListener('click', handleDetect);
downloadBtn.addEventListener('click', handleDownload);