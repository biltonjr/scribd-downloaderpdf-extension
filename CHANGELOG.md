# Changelog

## 4.2.0 — 2026-12-05

Primer release público de **Scribd Downloader PDF**.

### Incluye

- Exportación nativa a PDF usando la impresión de Chrome (`chrome.debugger` + `Page.printToPDF`).
- Carga de páginas por lotes con `window.docManager.pages`.
- Detección del tamaño real de cada página, sin hojas encogidas.
- Descargas en segundo plano con cola, progreso, cancelar, reintentar y quitar de la lista.
- Descarga por lotes desde varios enlaces.
- Soporte para enlaces de Scribd con subdominios de idioma, `/doc/`, `/embeds/`, sin `www`, sin título y con `secret_password`.
- Nombres de archivo automáticos y seguros.
- Diagnóstico de errores: Cloudflare, documento borrado, contraseña incorrecta, documento privado o login.
- Interfaz clara con estética de fotocopia, iconos y sellos de estado.
- Botón flotante en páginas de Scribd.

### Requisitos

- Chrome 120 o superior.
- Mantener Chrome abierto mientras dura la descarga.

### Limitaciones

- Por ahora solo genera PDF. Word y texto quedan para una próxima versión.
- La barra de “empezó a depurar este navegador” que muestra Chrome es normal.
- Los documentos muy grandes pueden consumir bastante memoria al unir el PDF final.
