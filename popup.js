/**
 * popup.js — Controlador del popup de la extensión Scribd PDF Downloader
 *
 * Flujo JSONP (v3.0):
 *   1. Detectar páginas  → extraer URLs JSONP del script docManager.addPage()
 *   2. Fetch JSONP        → cargar el HTML de cada página via script tags + callbacks
 *   3. Parsear HTML       → extraer contenido del JSONP response
 *   4. jsPDF.html()       → renderizar HTML directamente a PDF (primario)
 *   5. html2canvas        → capturar como imagen si jsPDF.html() falla (fallback)
 */

// ─── REFERENCIAS DOM ───────────────────────────────────────────────────────────
const detectBtn     = document.getElementById('detectBtn');
const downloadBtn   = document.getElementById('downloadBtn');
const btnText       = document.getElementById('btnText');
const btnSpinner    = document.getElementById('btnSpinner');
const statusCard    = document.getElementById('statusCard');
const statusIcon    = document.getElementById('statusIcon');
const statusTitle   = document.getElementById('statusTitle');
const statusMsg     = document.getElementById('statusMsg');
const canvasList    = document.getElementById('canvasList');
const canvasItems   = document.getElementById('canvasItems');
const progressWrap  = document.getElementById('progressWrap');
const progressFill  = document.getElementById('progressFill');
const progressLabel = document.getElementById('progressLabel');
const progressPct   = document.getElementById('progressPct');

// ─── ESTADO ────────────────────────────────────────────────────────────────────
let detectedPages = [];

// ─── UTILIDADES DE UI ──────────────────────────────────────────────────────────

/**
 * Actualiza la tarjeta de estado con icono, título, mensaje y clase visual.
 * @param {'default'|'success'|'warning'|'error'|'loading'} type
 */
function setStatus(type, title, msg) {
    const configs = {
        default: { icon: '🔍', cls: '' },
        loading: { icon: '⏳', cls: '' },
        success: { icon: '✅', cls: 'success' },
        warning: { icon: '⚠️', cls: 'warning' },
        error:   { icon: '❌', cls: 'error' },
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
        downloadBtn.disabled = detectedPages.length === 0;
        detectBtn.disabled = false;
    }
}

function showProgress(visible) {
    progressWrap.className = visible ? 'progress-wrap visible' : 'progress-wrap';
}

function showPageList(pages) {
    if (!pages || pages.length === 0) {
        canvasList.className = 'canvas-list';
        return;
    }

    canvasItems.innerHTML = '';
    pages.forEach((p) => {
        const item = document.createElement('div');
        item.className = 'canvas-item';
        const blurTag = p.blur
            ? ' <span style="color:var(--warning);font-size:9px;font-weight:600">(blur)</span>'
            : '';
        item.innerHTML = `
            <div class="canvas-dot"></div>
            <span class="canvas-item-label">Página ${p.pageNum}${blurTag}</span>
            <span class="canvas-item-size">${p.origWidth} × ${p.origHeight}px</span>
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

async function ensureContentScript(tabId) {
    try {
        await chrome.scripting.executeScript({
            target: { tabId },
            files: ['content-bridge.js'],
        });
    } catch (e) {
        // Si ya está inyectado, el guard de window.__scribdBridgeLoaded lo evita
        console.warn('content-bridge inject:', e.message);
    }
}

// ─── DETECTAR PÁGINAS ─────────────────────────────────────────────────────────

/**
 * Detecta las páginas del documento Scribd en la pestaña activa.
 * Envía mensaje DETECT_PAGES al content-bridge.js que parsea
 * el script de docManager.addPage() y extrae las URLs JSONP.
 */
async function handleDetect() {
    setStatus('loading', 'Analizando página...', 'Buscando datos del documento Scribd en la pestaña activa.');
    detectBtn.disabled = true;
    downloadBtn.disabled = true;
    canvasList.className = 'canvas-list';
    detectedPages = [];

    try {
        const tab = await getActiveTab();

        if (!tab) {
            setStatus('error', 'Sin pestaña activa', 'No se pudo obtener la pestaña actual.');
            detectBtn.disabled = false;
            return;
        }

        // Verificar que no sea una URL restringida
        if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('edge://') || tab.url.startsWith('about:')) {
            setStatus('warning', 'Página restringida', 'Esta extensión no puede acceder a páginas internas del navegador.');
            detectBtn.disabled = false;
            return;
        }

        await ensureContentScript(tab.id);

        const response = await chrome.tabs.sendMessage(tab.id, { action: 'DETECT_PAGES' });

        if (!response || !response.success) {
            throw new Error(response?.error || 'Sin respuesta del content script.');
        }

        detectedPages = response.pages;

        if (detectedPages.length === 0) {
            setStatus('warning', 'Sin páginas detectadas',
                'No se encontraron páginas con JSONP. ¿El documento está completamente cargado?'
            );
        } else {
            const blurNote = response.blurredCount > 0
                ? ` (${response.blurredCount} con blur)`
                : '';
            setStatus('success', `${detectedPages.length} página(s) detectada(s)`,
                `Listo para generar el PDF${blurNote}. Se extraerán ${detectedPages.length} páginas via JSONP.`
            );
            showPageList(detectedPages);
            downloadBtn.disabled = false;
        }

    } catch (err) {
        setStatus('error', 'Error al detectar', `${err.message}. Recarga la página e intenta de nuevo.`);
        console.error('[ScribdDownloader] detect error:', err);
    } finally {
        detectBtn.disabled = false;
    }
}

// ─── GENERACIÓN DE PDF (INYECTADA EN MAIN WORLD) ──────────────────────────────

/**
 * Función que se serializa y ejecuta en el MAIN world de la página.
 * ES 100% AUTOCONTENIDA — no puede referenciar variables del popup.
 *
 * Flujo:
 *   1. Carga el HTML de cada página via JSONP (script tag + callback)
 *   2. Intenta renderizar con jsPDF.html() (primario)
 *   3. Si falla, usa html2canvas por página (fallback)
 *
 * @param {Array} pagesData - [{ pageNum, origWidth, origHeight, contentUrl, blur }]
 * @returns {{ success, pages, total, skipped, filename, method, error }}
 */
async function generatePdfFromJsonp(pagesData) {

    // ── Helper: Cargar JSONP de una página via script tag ────────────────
    function loadJsonpPage(url, pageNum) {
        return new Promise((resolve, reject) => {
            const callbackName = `page${pageNum}_callback`;
            const savedCallback = window[callbackName];
            let scriptEl;

            const timeout = setTimeout(() => {
                cleanup();
                reject(new Error(`Timeout cargando página ${pageNum}`));
            }, 30000);

            function cleanup() {
                clearTimeout(timeout);
                if (savedCallback) window[callbackName] = savedCallback;
                else delete window[callbackName];
                if (scriptEl?.parentNode) scriptEl.remove();
            }

            window[callbackName] = function (data) {
                cleanup();
                if (Array.isArray(data) && data.length > 0) {
                    resolve(data[0]); // El HTML como string
                } else {
                    reject(new Error(`Datos JSONP inválidos para página ${pageNum}`));
                }
            };

            scriptEl = document.createElement('script');
            scriptEl.src = url;
            scriptEl.onerror = () => {
                cleanup();
                reject(new Error(`Error de red cargando página ${pageNum}`));
            };
            document.head.appendChild(scriptEl);
        });
    }

    // ── Helper: Extraer dimensiones reales del HTML de la página ─────────
    function extractDimensions(html, fallbackW, fallbackH) {
        const match = html.match(/style\s*=\s*"[^"]*?width:\s*(\d+)px;\s*height:\s*(\d+)px/);
        if (match) {
            return { w: parseInt(match[1], 10), h: parseInt(match[2], 10) };
        }
        return { w: fallbackW, h: fallbackH };
    }

    function parseInlineStyle(styleText) {
        const out = {};
        if (!styleText) return out;
        styleText.split(';').forEach(part => {
            const [k, v] = part.split(':');
            if (!k || !v) return;
            out[k.trim().toLowerCase()] = v.trim();
        });
        return out;
    }

    function pxToNumber(value, fallback = 0) {
        if (!value) return fallback;
        const n = parseFloat(String(value).replace('px', '').trim());
        return Number.isFinite(n) ? n : fallback;
    }

    function colorToRgb(color) {
        if (!color) return [35, 31, 32];
        const normalized = color.trim().toLowerCase();
        if (/^#[0-9a-f]{6}$/.test(normalized)) {
            return [
                parseInt(normalized.slice(1, 3), 16),
                parseInt(normalized.slice(3, 5), 16),
                parseInt(normalized.slice(5, 7), 16),
            ];
        }
        return [35, 31, 32];
    }

    function isCanvasMostlyBlank(canvas) {
        try {
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return false;

            const width = canvas.width;
            const height = canvas.height;
            if (!width || !height) return true;

            const sampleCols = 32;
            const sampleRows = 32;
            let whiteOrTransparent = 0;
            let total = 0;

            for (let y = 0; y < sampleRows; y++) {
                for (let x = 0; x < sampleCols; x++) {
                    const sx = Math.floor((x / (sampleCols - 1)) * (width - 1));
                    const sy = Math.floor((y / (sampleRows - 1)) * (height - 1));
                    const pixel = ctx.getImageData(sx, sy, 1, 1).data;
                    const [r, g, b, a] = pixel;
                    const isWhite = r > 248 && g > 248 && b > 248;
                    const isTransparent = a < 8;
                    if (isWhite || isTransparent) whiteOrTransparent++;
                    total++;
                }
            }

            return (whiteOrTransparent / total) > 0.985;
        } catch {
            return false;
        }
    }

    function renderTextLayerToPdf(pdf, html, dims) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const pageEl = doc.querySelector('.newpage') || doc.body;
        const spans = [...pageEl.querySelectorAll('span.a')];
        if (!spans.length) return false;

        const textItems = [];
        let maxLeft = 0;
        let maxTop = 0;

        for (const span of spans) {
            let left = 0;
            let top = 0;
            let fontSize = 14;
            let color = '#231f20';

            let current = span;
            while (current && current !== pageEl.parentElement) {
                if (current.nodeType !== 1) {
                    current = current.parentElement;
                    continue;
                }
                const styleObj = parseInlineStyle(current.getAttribute('style') || '');
                left += pxToNumber(styleObj.left, 0);
                top += pxToNumber(styleObj.top, 0);
                if (styleObj['font-size']) fontSize = pxToNumber(styleObj['font-size'], fontSize);
                if (styleObj.color) color = styleObj.color;
                current = current.parentElement;
            }

            const text = (span.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
            if (!text) continue;

            maxLeft = Math.max(maxLeft, left);
            maxTop = Math.max(maxTop, top + fontSize);
            textItems.push({ text, left, top, fontSize, color });
        }

        if (!textItems.length) return false;

        let scale = 1;
        if (maxLeft > dims.w * 1.2 || maxTop > dims.h * 1.2) {
            const sx = dims.w / Math.max(maxLeft, 1);
            const sy = dims.h / Math.max(maxTop, 1);
            scale = Math.min(sx, sy);
        }

        for (const item of textItems) {
            const [r, g, b] = colorToRgb(item.color);
            pdf.setTextColor(r, g, b);
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(Math.max(6, item.fontSize * scale));
            pdf.text(item.text, item.left * scale, item.top * scale, { baseline: 'top' });
        }

        return true;
    }

    // ── Helper: CSS mínima para renderizar correctamente el HTML JSONP ───
    function ensureJsonpRenderStyle() {
        const STYLE_ID = '__scribd_jsonp_render_style__';
        if (document.getElementById(STYLE_ID)) return;

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .newpage{position:relative;overflow:hidden;background:#fff;}
            .newpage .text_layer,
            .newpage .image_layer{position:absolute;left:0;top:0;width:100%;height:100%;}
            .newpage .ie_fix{position:relative;width:100%;height:100%;}
            .newpage .a{position:absolute;display:block;white-space:pre;}
            .newpage .g{position:relative;display:inline-block;}
            .newpage .absimg{position:absolute;display:block;}
        `;
        document.head.appendChild(style);
    }

    // ── Helper: Crear contenedor para una página ────────────────────────
    function createPageContainer(html, width, height) {
        const el = document.createElement('div');
        el.style.cssText = [
            'position: fixed',
            'left: 0',
            'top: 0',
            'opacity: 0',
            'pointer-events: none',
            `width: ${width}px`,
            `height: ${height}px`,
            'overflow: hidden',
            'background: #ffffff',
            'z-index: 0',
        ].join(';');
        el.innerHTML = html;

        // Convertir atributo 'orig' → 'src' en imágenes
        // Scribd usa 'orig' para lazy-loading de imágenes
        el.querySelectorAll('img[orig]').forEach(img => {
            const origSrc = img.getAttribute('orig');
            if (origSrc) img.src = origSrc;
        });

        return el;
    }

    // ── Helper: Esperar que todas las imágenes de un contenedor carguen ──
    async function waitForImages(container) {
        const images = [...container.querySelectorAll('img')];
        if (!images.length) return;

        await Promise.allSettled(
            images.map(img => {
                if (img.complete && img.naturalWidth > 0) return Promise.resolve();
                return new Promise(resolve => {
                    img.onload = resolve;
                    img.onerror = resolve;
                    setTimeout(resolve, 10000); // Max 10s por imagen
                });
            })
        );
    }

    // ── Helper: Convertir imágenes a base64 para evitar CORS ────────────
    // Las imágenes de html.scribd.com no tienen CORS headers, así que
    // html2canvas no puede renderizarlas directamente. Usamos el background
    // service worker (que tiene host_permissions) para descargarlas y
    // convertirlas a Data URLs (base64) que sí son renderizables.
    //
    // Cadena: MAIN world → postMessage → content-bridge → chrome.runtime
    //         → background.js (fetch) → base64 → misma cadena de vuelta
    async function convertImagesToBase64(container) {
        const images = [...container.querySelectorAll('img')];
        if (!images.length) return;

        // Recoger todas las URLs únicas (evitar fetch duplicados)
        const urlToElements = new Map();
        for (const img of images) {
            const url = img.getAttribute('orig') || img.getAttribute('src') || img.src;
            if (!url || url.startsWith('data:') || url.startsWith('blob:')) continue;
            if (!urlToElements.has(url)) urlToElements.set(url, []);
            urlToElements.get(url).push(img);
        }

        if (urlToElements.size === 0) return;

        const urls = [...urlToElements.keys()];
        const batchId = `batch_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

        // Enviar batch al background service worker via content-bridge
        let results;
        try {
            results = await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    window.removeEventListener('message', handler);
                    reject(new Error('Timeout descargando imágenes (60s)'));
                }, 60000);

                function handler(event) {
                    if (event.data?.type === '__SCRIBD_IMAGES_RESULT' && event.data.batchId === batchId) {
                        clearTimeout(timeout);
                        window.removeEventListener('message', handler);
                        if (event.data.success) {
                            resolve(event.data.results);
                        } else {
                            reject(new Error(event.data.error || 'Error en batch de imágenes'));
                        }
                    }
                }

                window.addEventListener('message', handler);
                window.postMessage({ type: '__SCRIBD_FETCH_IMAGES', urls, batchId }, '*');
            });
        } catch (err) {
            console.warn('[ScribdPDF] convertImagesToBase64 falló:', err.message);
            return; // Continuar sin imágenes — no bloquear el proceso
        }

        // Aplicar Data URLs a todos los <img> que coincidan
        let converted = 0;
        for (const [url, imgElements] of urlToElements.entries()) {
            const dataUrl = results[url];
            if (dataUrl) {
                for (const img of imgElements) {
                    img.src = dataUrl;
                }
                converted++;
            }
        }

        console.info(`[ScribdPDF] Imágenes convertidas a base64: ${converted}/${urlToElements.size}`);
    }

    // ═══════════════════════════════════════════════════════════════════════
    // EJECUCIÓN PRINCIPAL
    // ═══════════════════════════════════════════════════════════════════════
    try {
        ensureJsonpRenderStyle();

        // Verificar dependencias
        if (!window.jspdf?.jsPDF) {
            return { success: false, error: 'jsPDF no está disponible en window.jspdf.' };
        }
        const hasHtml2Canvas = typeof window.html2canvas === 'function';
        if (!hasHtml2Canvas) {
            return { success: false, error: 'html2canvas no está disponible.' };
        }

        const { jsPDF } = window.jspdf;

        // ── PASO 1: Cargar HTML de cada JSONP ───────────────────────────
        const loadedPages = [];
        for (const page of pagesData) {
            try {
                const html = await loadJsonpPage(page.contentUrl, page.pageNum);
                loadedPages.push({ ...page, html });
            } catch (err) {
                console.warn(`[ScribdPDF] ${err.message}`);
                loadedPages.push({ ...page, html: null, loadError: err.message });
            }
        }

        const validPages = loadedPages.filter(p => p.html !== null);
        if (validPages.length === 0) {
            const errors = loadedPages.map(p => `P${p.pageNum}: ${p.loadError}`).join('; ');
            return { success: false, error: `No se pudo cargar ninguna página. ${errors}` };
        }

        // Dimensiones de la primera página (para configurar el PDF)
        const firstDims = extractDimensions(
            validPages[0].html,
            validPages[0].origWidth,
            validPages[0].origHeight
        );

        // ── PASO 2: Método primario — jsPDF.html() ─────────────────────
        // Renderiza HTML directamente a PDF. Internamente usa html2canvas
        // pero la API es declarativa: HTML → PDF sin intervención manual.
        //
        // Se usa para documentos de hasta MAX_PRIMARY_PAGES páginas.
        // Para documentos más grandes, el canvas resultante sería enorme
        // y podría causar problemas de memoria.

        const MAX_PRIMARY_PAGES = 30;

        if (validPages.length <= MAX_PRIMARY_PAGES) {
            try {
                // Crear wrapper con todas las páginas apiladas verticalmente
                const wrapper = document.createElement('div');
                wrapper.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none;background:#fff;z-index:0;';

                for (const page of validPages) {
                    const dims = extractDimensions(page.html, page.origWidth, page.origHeight);
                    const pageDiv = document.createElement('div');
                    pageDiv.style.cssText = [
                        `width:${dims.w}px`,
                        `height:${dims.h}px`,
                        'overflow:hidden',
                        'position:relative',
                        'background:#fff',
                    ].join(';');
                    pageDiv.innerHTML = page.html;

                    // Fix images
                    pageDiv.querySelectorAll('img[orig]').forEach(img => {
                        const origSrc = img.getAttribute('orig');
                        if (origSrc) img.src = origSrc;
                    });

                    wrapper.appendChild(pageDiv);
                }

                document.body.appendChild(wrapper);
                // Convertir imágenes a base64 ANTES de renderizar (evita CORS)
                await convertImagesToBase64(wrapper);
                await waitForImages(wrapper);
                // Esperar a que CSS se aplique completamente
                await new Promise(r => setTimeout(r, 400));

                const primaryPdf = new jsPDF({
                    orientation: firstDims.w > firstDims.h ? 'l' : 'p',
                    unit: 'px',
                    format: [firstDims.w, firstDims.h],
                    hotfixes: ['px_scaling'],
                });

                await new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error('jsPDF.html() timeout (120s)')), 120000);

                    primaryPdf.html(wrapper, {
                        callback: function () {
                            clearTimeout(timer);
                            resolve();
                        },
                        x: 0,
                        y: 0,
                        width: firstDims.w,
                        windowWidth: firstDims.w,
                        autoPaging: 'text',
                        html2canvas: {
                            scale: 2,
                            useCORS: true,
                            allowTaint: true,
                            backgroundColor: '#ffffff',
                            logging: false,
                            width: firstDims.w,
                            scrollX: 0,
                            scrollY: 0,
                        },
                    });
                });

                wrapper.remove();

                // Quitar páginas en blanco extra que jsPDF.html() pueda agregar
                let totalPdfPages = primaryPdf.internal.getNumberOfPages();
                while (totalPdfPages > validPages.length) {
                    primaryPdf.deletePage(totalPdfPages);
                    totalPdfPages--;
                }

                const filename = `scribd-doc-${Date.now()}.pdf`;
                primaryPdf.save(filename);

                return {
                    success: true,
                    pages: validPages.length,
                    total: pagesData.length,
                    skipped: pagesData.length - validPages.length,
                    filename,
                    method: 'jsPDF.html',
                };

            } catch (primaryErr) {
                console.warn('[ScribdPDF] Método primario (jsPDF.html) falló:', primaryErr.message);
                console.warn('[ScribdPDF] Usando fallback html2canvas por página...');
                // Limpiar wrapper si quedó en el DOM
                const leftover = document.querySelector('[style*="left:-99999px"]');
                if (leftover) leftover.remove();
            }
        }

        // ── PASO 3: Fallback — html2canvas por página ───────────────────
        // Renderiza cada página individualmente con html2canvas y la agrega
        // como imagen al PDF. Más robusto para documentos grandes o cuando
        // jsPDF.html() falla.

        const fallbackPdf = new jsPDF({
            orientation: firstDims.w > firstDims.h ? 'l' : 'p',
            unit: 'px',
            format: [firstDims.w, firstDims.h],
            hotfixes: ['px_scaling'],
        });

        let renderedCount = 0;

        for (let i = 0; i < validPages.length; i++) {
            const page = validPages[i];
            const dims = extractDimensions(page.html, page.origWidth, page.origHeight);

            // Agregar nueva página (la primera ya existe al crear el PDF)
            if (i > 0) {
                const orient = dims.w > dims.h ? 'l' : 'p';
                fallbackPdf.addPage([dims.w, dims.h], orient);
            }

            const container = createPageContainer(page.html, dims.w, dims.h);
            document.body.appendChild(container);
            // Convertir imágenes a base64 ANTES de renderizar (evita CORS)
            await convertImagesToBase64(container);
            await waitForImages(container);
            await new Promise(r => setTimeout(r, 200));

            try {
                const canvas = await window.html2canvas(container, {
                    width: dims.w,
                    height: dims.h,
                    scale: 2,
                    useCORS: true,
                    allowTaint: true,
                    backgroundColor: '#ffffff',
                    logging: false,
                    scrollX: 0,
                    scrollY: 0,
                });

                if (!isCanvasMostlyBlank(canvas)) {
                    const imgData = canvas.toDataURL('image/jpeg', 0.92);
                    fallbackPdf.addImage(imgData, 'JPEG', 0, 0, dims.w, dims.h);
                    renderedCount++;
                } else {
                    console.warn(`[ScribdPDF] Página ${page.pageNum} renderizada en blanco por canvas; usando texto vectorial.`);
                    if (renderTextLayerToPdf(fallbackPdf, page.html, dims)) {
                        renderedCount++;
                    }
                }
            } catch (renderErr) {
                console.error(`[ScribdPDF] Fallback falló para página ${page.pageNum}:`, renderErr.message);
                if (renderTextLayerToPdf(fallbackPdf, page.html, dims)) {
                    renderedCount++;
                }
            }

            container.remove();
        }

        if (renderedCount === 0) {
            return { success: false, error: 'Ningún método de renderizado logró convertir las páginas.' };
        }

        const filename = `scribd-doc-${Date.now()}.pdf`;
        fallbackPdf.save(filename);

        return {
            success: true,
            pages: renderedCount,
            total: pagesData.length,
            skipped: pagesData.length - renderedCount,
            filename,
            method: 'html2canvas',
        };

    } catch (err) {
        return { success: false, error: err.message };
    }
}

// ─── DESCARGAR PDF ────────────────────────────────────────────────────────────

/**
 * Genera y descarga el PDF.
 *
 * Flujo MV3:
 *   1. Inyectar html2canvas en MAIN world
 *   2. Inyectar jsPDF en MAIN world
 *   3. Inyectar y ejecutar generatePdfFromJsonp con los datos de las páginas
 *
 * El MAIN world (contexto real de la página) tiene acceso a:
 *   - Los estilos CSS de Scribd necesarios para renderizar correctamente
 *   - Capacidad de cargar JSONP via script tags
 */
async function handleDownload() {
    if (detectedPages.length === 0) return;

    setLoading(true);
    showProgress(true);
    progressFill.className = 'progress-fill indeterminate';
    progressLabel.textContent = 'Generando PDF...';
    progressPct.textContent = '';
    setStatus('loading', 'Generando PDF...',
        `Procesando ${detectedPages.length} página(s) via JSONP. Esto puede tomar unos segundos.`
    );

    try {
        const tab = await getActiveTab();

        // Paso 1: Inyectar html2canvas en MAIN world
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['html2canvas.min.js'],
            world: 'MAIN',
        });

        // Paso 2: Inyectar jsPDF en MAIN world
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['jspdf.umd.min.js'],
            world: 'MAIN',
        });

        // Paso 3: Ejecutar la función de generación con los datos de las páginas
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: generatePdfFromJsonp,
            args: [detectedPages],
            world: 'MAIN',
        });

        const result = results?.[0]?.result;

        if (!result || !result.success) {
            throw new Error(result?.error || 'Error desconocido al generar el PDF.');
        }

        // Actualizar UI con resultado exitoso
        progressFill.className = 'progress-fill';
        progressFill.style.width = '100%';
        progressLabel.textContent = '¡PDF generado!';
        progressPct.textContent = '100%';

        const methodLabel = result.method === 'jsPDF.html'
            ? 'renderizado HTML directo'
            : 'html2canvas (fallback)';
        const skipNote = result.skipped > 0
            ? ` ${result.skipped} página(s) no se pudieron cargar.`
            : '';

        setStatus('success', '¡Descarga completada!',
            `${result.pages} página(s) en "${result.filename}" — ${methodLabel}.${skipNote}`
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
