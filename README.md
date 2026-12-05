# Scribd Downloader PDF

Extensión de Chrome que descarga documentos de Scribd como PDF usando la **impresión nativa de Chrome** (`Page.printToPDF`), no `html2canvas`.

La idea es la misma que la del descargador de referencia: abrir el documento real de Scribd, cargar sus páginas con `docManager`, imprimir cada página con Chrome y unir los PDFs resultantes. Eso conserva fuentes, imágenes, posición y tamaño exacto mucho mejor que reconstruir el HTML en un canvas.

> No está afiliada a Scribd. Úsala solo con documentos que tengas derecho a descargar.

---

## Por qué esta versión

La versión anterior (v3) extraía el HTML de cada página por JSONP y lo renderizaba con `jsPDF.html()` / `html2canvas`. Eso traía tres problemas:

1. Un merge de git borró funciones auxiliares (`isCanvasMostlyBlank`, `renderTextLayerToPdf`, etc.) que el código seguía llamando.
2. `html2canvas` puede capturar páginas en blanco si el contenedor tiene `opacity: 0`, y puede fallar por CORS con las imágenes de Scribd.
3. El PDF se armaba en memoria con todos los canvas, sin cargar/liberar páginas por lotes.

La v4 elimina ese camino y usa el mismo enfoque del descargador de Python/Chrome:

- Abre una pestaña de fondo con `https://www.scribd.com/embeds/<id>/content`.
- Se engancha con `chrome.debugger`.
- Carga páginas con `window.docManager.pages` (`page.load()`, `page.display()`, `page.turnOnImages()`).
- Espera a que las imágenes estén completas.
- Imprime **una página por hoja** con `Page.printToPDF`, detectando el tamaño real de cada página.
- Libera cada lote y pide `HeapProfiler.collectGarbage`.
- Une los PDFs con [`pdf-lib`](vendor/pdf-lib.LICENSE.md).

---

## Funciones

- **PDF fiel**: Chrome imprime la página real, con sus fuentes e imágenes.
- **Sin login**: usa la sesión normal del navegador, así que los documentos compartidos funcionan.
- **Cualquier enlace de Scribd**: `www`, subdominios de idioma (`de.`, `es.`, `fr.`...), `/document/`, `/doc/`, `/embeds/...`, sin `www`, sin título y con `secret_password`.
- **Descarga en segundo plano**: la pestaña del documento se abre oculta y se cierra al terminar.
- **Cola y bulk**: pega varios enlaces; se descargan uno detrás de otro.
- **Progreso real**: página X de Y, cancelar, reintentar y quitar de la lista.
- **Tamaño dinámico**: cada página usa el tamaño que Scribd tiene renderizado.
- **Memoria controlada**: lotes de 8 páginas, liberación y `GC`.
- **Errores claros**: Cloudflare, documento borrado, contraseña incorrecta, privado, login o visor vacío.
- **Sin servidor**: todo ocurre en tu Chrome.

---

## Instalar (modo desarrollador)

1. Abre `chrome://extensions` en Chrome (o Edge/Brave).
2. Activa **Modo de desarrollador**.
3. Pulsa **Cargar descomprimida** y elige esta carpeta.
4. Fija **Scribd Downloader PDF** en la barra de herramientas.

Necesita Chrome 120 o superior.

---

## Usar

**Un documento**

1. Abre el documento en Scribd.
2. Pulsa **Descargar** en el botón flotante de la esquina inferior derecha.
3. O abre el popup, elige el documento actual y pulsa **Descargar**.

**Varios documentos**

1. Abre el popup.
2. Pega los enlaces, uno por línea.
3. Pulsa **Descargar N documentos**.

Los archivos se guardan en tu carpeta **Descargas**, con el nombre del documento.

### La barra “empezó a depurar este navegador”

Mientras dura una descarga, Chrome muestra una barra avisando que la extensión está depurando el navegador. Es normal: Chrome solo permite imprimir a PDF desde una extensión a través de `chrome.debugger`. La barra desaparece al terminar. Si pulsas **Cancelar** en esa barra, se detiene la descarga.

---

## Permisos

| Permiso | Para qué |
|---|---|
| `debugger` | Imprimir páginas con `Page.printToPDF`. |
| `downloads` | Guardar el PDF en Descargas. |
| `offscreen` | Crear una URL `blob:` para archivos grandes. |
| `scripting` | Ejecutar el controlador de páginas dentro de Scribd. |
| `storage` | Guardar la cola y las preferencias. |
| `tabs` | Abrir/cerrar la pestaña de fondo y actualizar el progreso. |
| `*://*.scribd.com/*` | Abrir el documento y leer sus páginas. |
| `*://*.scribdassets.com/*` | Cargar las imágenes del documento. |

---

## Cómo funciona

1. El popup o el botón de la página envían `enqueue` al service worker.
2. El worker crea un job y abre una pestaña de fondo con la URL embed.
3. Espera a que `docManager` tenga páginas estables.
4. Se engancha con `chrome.debugger` y activa `Page`.
5. Quita toolbars/cookies e inyecta CSS de impresión.
6. En lotes de 8:
   - carga las páginas con `page.load()`;
   - espera `innerPageElem` y las imágenes;
   - mide la página y la aísla con `@page` dinámico;
   - imprime con `Page.printToPDF`;
   - libera el lote y pide `GC`.
7. Une los PDFs con `pdf-lib`.
8. Guarda el archivo con `chrome.downloads`.

### Estructura

| Archivo | Qué hace |
|---|---|
| `manifest.json` | Manifest V3 y permisos. |
| `background.js` | Cola, progreso, cancelar, guardar archivos. |
| `lib/engine.js` | Abre la pestaña, maneja el debugger, imprime y une. |
| `lib/page-scripts.js` | Código que se ejecuta dentro de la página de Scribd. |
| `lib/url.js` | Parser de enlaces, nombres seguros y plan de descargas. |
| `lib/diagnostics.js` | Explica por qué no cargó un documento. |
| `lib/store.js` | IndexedDB compartido entre worker y offscreen. |
| `offscreen.html/js` | Convierte bytes en `blob:` URLs para `chrome.downloads`. |
| `popup/` | Interfaz del popup. |
| `content/button.js` | Botón flotante en páginas de Scribd. |
| `vendor/pdf-lib...` | Unión de PDFs (MIT). |

---

## Tests

Solo necesitas Node 20+:

```bash
npm test
```

Cubren:

- enlaces de Scribd en todas sus formas;
- rechazo de dominios parecidos (`notscribd.com`, etc.);
- `secret_password`, nombres seguros y redacción;
- planificación de bulk, duplicados y choques de nombre;
- diagnóstico de fallos de carga;
- que el manifest apunte a archivos reales y conserve los permisos.

---

## Troubleshooting

### “Scribd mostró una verificación anti-bots (Cloudflare)”

Suele pasar en VPS o redes de datacenter. Prueba desde una conexión doméstica o con un proxy residencial.

### “El visor no contiene páginas imprimibles”

Puede ser un documento borrado, privado, con contraseña incorrecta o que Scribd bloqueó la red. El popup muestra el motivo. Abre el enlace embed en una pestaña normal para ver qué responde Scribd:

```
https://www.scribd.com/embeds/<id>/content
```

### La descarga se queda en “Esperando el visor”

Scribd puede ir lento. Espera unos segundos; si sigue, cancela y reintenta. Para documentos muy pesados, mantén Chrome abierto y evita suspender la laptop.

### El PDF sale con menos páginas

Revisa que el documento cargue completo en Scribd. La extensión imprime las páginas que `.outer_page` tenga en el DOM. Si Scribd cambia su visor, el error dirá qué página falló.

### Descargas muy grandes

La unión final con `pdf-lib` se hace en memoria. Documentos de cientos de páginas funcionan bien; documentos de miles de páginas pueden consumir bastante RAM. Más adelante se puede mover la unión a un proceso por lotes.

### No aparece el botón flotante

Recarga la pestaña de Scribd después de instalar/actualizar la extensión. El content script solo se inyecta al cargar la página.

---

## Limitaciones actuales

- **Solo PDF**. Word/Texto se pueden añadir después reutilizando el motor de layout del descargador de referencia.
- **Una descarga a la vez**. La cola es secuencial para no abrir varias pestañas con debugger.
- **Hay que mantener Chrome abierto** hasta que termine.
- **Documentos escaneados**: el PDF conserva las imágenes; no hay OCR.
- **Documentos enormes**: la unión final es en memoria.

---

## Créditos

El enfoque de impresión nativa, la carga por lotes con `docManager` y la unión de PDFs están inspirados en [`fullstackusama/scribd-downloader`](https://github.com/fullstackusama/scribd-downloader).
