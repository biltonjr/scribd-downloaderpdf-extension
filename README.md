# Scribd Downloader PDF

Extensión de Chrome para descargar documentos de Scribd como PDF.

## Funcionalidades

- Descarga PDF usando la impresión nativa de Chrome.
- Conserva fuentes, imágenes, posición y tamaño de cada página.
- Acepta enlaces de Scribd de cualquier subdominio, `/document/`, `/doc/`, `/embeds/`, sin `www`, sin título y con `secret_password`.
- Descarga en segundo plano, en una pestaña oculta.
- Cola de descargas y descarga por lotes.
- Progreso por página, cancelar, reintentar y quitar de la lista.
- Detecta el tamaño real de cada página.
- Carga las páginas por lotes y libera memoria.
- Nombres de archivo automáticos y seguros.
- Mensajes de error claros: Cloudflare, documento borrado, contraseña incorrecta, documento privado o login.
- Sin login ni servidor: usa la sesión de tu propio navegador.
- Botón flotante en páginas de Scribd y popup para pegar varios enlaces.
- Interfaz clara con estética de fotocopia, iconos y sellos de estado.

## Cómo usarla

### Instalar

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador**.
3. Pulsa **Cargar descomprimida** y elige esta carpeta.
4. Fija la extensión en la barra de herramientas.

### Descargar un documento

1. Abre el documento en Scribd.
2. Pulsa el botón flotante **Descargar** de la esquina inferior derecha.
3. O abre el popup y pulsa **Descargar** sobre la página actual.

### Descargar varios documentos

1. Abre el popup.
2. Pega los enlaces, uno por línea.
3. Pulsa **Descargar N documentos**.

Los archivos se guardan en tu carpeta **Descargas**.

> Mientras descarga, Chrome muestra una barra de “empezó a depurar este navegador”. Es normal y desaparece al terminar.

## Nota

Por ahora solo genera PDF. Word y texto quedan para una próxima versión.
