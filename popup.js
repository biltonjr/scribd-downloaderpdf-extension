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
 * Genera y descarga el PDF.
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
        await ensureContentScript(tab.id);

        const response = await chrome.tabs.sendMessage(tab.id, { action: 'GENERATE_PDF' });

        if (!response || !response.success) {
            throw new Error(response?.error || 'Error desconocido al generar el PDF.');
        }

        progressFill.className = 'progress-fill';
        progressFill.style.width = '100%';
        progressLabel.textContent = '¡PDF generado!';
        progressPct.textContent = '100%';

        setStatus('success', '¡Descarga completada!',
            `Se descargaron ${response.pages} página(s) en "${response.filename}".`
        );

    } catch (err) {
        setStatus('error', 'Error al generar PDF', `${err.message}`);
        console.error('[ScribdDownloader] download error:', err);
        showProgress(false);
    } finally {
        setLoading(false);

        // Resetear barra después de 3s
        setTimeout(() => {
            showProgress(false);
            progressFill.style.width = '0%';
        }, 3000);
    }
}

// ─── EVENT LISTENERS ───────────────────────────────────────────────────────────
detectBtn.addEventListener('click', handleDetect);
downloadBtn.addEventListener('click', handleDownload);