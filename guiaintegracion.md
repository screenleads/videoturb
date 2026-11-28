# SLPlayer v1.2.0 — Guía de integración

> **Novedad v1.2 — Embed dinámico (recomendado)**: si usas el panel SLeads, el
> embed se reduce a dos líneas y toda la configuración vive en el dashboard:
>
> ```html
> <div class="slp-player" data-config="https://tu-panel.com/api/p/PLAYER_KEY"></div>
> <script src="https://tu-cdn.com/slplayer.js" async></script>
> ```
>
> Cambias CTA/headline/overlays en el panel y todas las landings se actualizan
> en ~60 s (caché CDN) sin tocarlas. Los atributos `data-*` de esta guía siguen
> funcionando en modo standalone y también como *override* local.

Reproductor de vídeo para VSL (Video Sales Letters) con las funcionalidades clave de conversión: autoplay silenciado en segundo plano, reinicio desde 0 al activar el sonido, resume al volver a la página, barra de progreso inteligente, CTA sincronizado con el timeline, overlays de recuperación (pausa, salida y fin de vídeo), streaming HLS adaptativo y métricas first-party.

> **Nota legal**: el código es 100 % original. Replica *funcionalidades* (que no están protegidas), pero no uses en tu marketing los nombres registrados de VTurb (Smart Autoplay™, Thumbsniper™, etc.). Usa tus propios nombres comerciales.

---

## 1. Instalación en 3 pasos

**Paso 1.** Sube `slplayer.js` **y una copia de `hls.min.js`** a tu hosting o CDN (Bunny, Cloudflare, S3+CloudFront…). En producción no dependas de CDNs de terceros para hls.js:

```html
<script>window.SLP_HLS_URL = 'https://tu-cdn.com/hls.min.js';</script>
```

**Paso 2.** Pega este snippet donde quieras el vídeo:

```html
<div class="slp-player"
     data-src="https://tu-cdn.com/vsl/master.m3u8"
     data-src-fallback="https://tu-cdn.com/vsl/vsl.mp4"
     data-vid="vsl-001"
     data-cta-time="12:30"
     data-cta-text="QUIERO ACCEDER AHORA →"
     data-cta-link="https://tucheckout.com/oferta"></div>
<script src="https://tu-cdn.com/slplayer.js" async></script>
```

**Paso 3 (recomendado — "speed code").** Añade esto lo más arriba posible del `<head>` para que el player cargue antes:

```html
<link rel="preload" as="script" href="https://tu-cdn.com/slplayer.js">
<link rel="preconnect" href="https://tu-cdn-de-video.com" crossorigin>
```

Funciona en cualquier builder (WordPress/Elementor, Builderall, ClickFunnels, HTML puro…): es solo un `<div>` + un `<script>`.

> El archivo debe servirse como **UTF-8** (`Content-Type: text/javascript; charset=utf-8`) para que los textos con acentos se vean bien.

---

## 2. Cómo funciona el flujo principal

1. **Llegada a la página** → el vídeo arranca solo, **silenciado y en segundo plano** (política estándar de todos los navegadores: el autoplay con sonido está bloqueado, el silenciado no). Se muestra el overlay *"Tu vídeo ya ha comenzado — haz clic para activar el sonido"* con un ecualizador animado.
2. **Primer clic** → el vídeo **se reinicia desde el segundo 0 con sonido**. Así el visitante no se pierde el inicio del pitch.
3. **El usuario sale y vuelve** → el vídeo **continúa desde el punto exacto donde lo dejó** (guardado cada 2 s y al salir de la página; persiste en `localStorage`, con fallback en memoria si está bloqueado). El overlay cambia a *"Ya empezaste a ver este vídeo"*.
4. Si el vídeo terminó, la siguiente visita empieza de cero (y puede mostrarse el **end screen** con tu oferta).
5. Si el navegador bloquea incluso el autoplay silenciado (raro), aparece un botón grande de play sobre la miniatura: nunca se queda en negro.

Con `data-resume="ask"` el usuario que vuelve ve dos botones: *"Seguir viendo donde lo dejé"* / *"Ver desde el principio"*. Con `data-resume="off"` siempre empieza de cero.

> **Importante (v1.1)**: la reproducción silenciada de fondo **no cuenta como visionado real**. CTA, milestones, mini-hooks, secciones sincronizadas y el punto de resume solo avanzan cuando el usuario ha activado el sonido. Esto evita que la oferta se desvele sola y que las métricas de retención se inflen. Si quieres el comportamiento antiguo: `data-count-muted="1"`.

---

## 3. Todas las opciones (atributos `data-*`)

### Básicos

| Atributo | Descripción | Por defecto |
|---|---|---|
| `data-src` | URL del vídeo: `.m3u8` (HLS adaptativo) o `.mp4`/`.webm` | — (obligatorio) |
| `data-src-fallback` | Fuente alternativa (normalmente un `.mp4`) si HLS falla de forma irrecuperable | — |
| `data-vid` | ID único del vídeo (para resume y persistencia) | hash de la URL |
| `data-aspect` | Relación de aspecto (`16:9`, `9:16`, `1:1`…) | `16:9` |
| `data-color` | Color de acento (barra, botones, ecualizador) | `#2ecc71` |
| `data-radius` | Radio de las esquinas | `10px` |
| `data-autoplay` | `0` desactiva el autoplay silenciado | `1` |

### Play rate (que le den al play)

| Atributo | Descripción |
|---|---|
| `data-headline` | Titular encima del vídeo |
| `data-overlay-title` / `data-overlay-sub` | Textos del overlay de sonido |
| `data-thumb` | Miniatura inicial / de autoplay bloqueado |
| `data-hooks` | Mini-hooks temporizados: `'[{"t":30,"text":"⚠️ Atento…","d":6},{"t":120,"img":"https://cdn.../countdown.gif"}]'` (t = segundo, d = duración en s, img = imagen/GIF opcional) |

### Retención

| Atributo | Descripción | Por defecto |
|---|---|---|
| `data-progress` | `smart` (avanza rápido al inicio y se ralentiza), `real` o `off` | `smart` |
| `data-progress-curve` | Intensidad de la curva smart (más alto = más rápido al inicio) | `2.4` |
| `data-resume` | `auto` \| `ask` \| `off` | `auto` |
| `data-min-resume` | Segundos mínimos vistos para ofrecer resume | `5` |
| `data-count-muted` | `1` = la fase silenciada cuenta como visionado (comportamiento v1.0) | `0` |
| `data-turbo` | Velocidad base para todos (ej. `1.1`) | `1` |
| `data-speeds` | Velocidades del botón de velocidad: `"1,1.25,1.5,2"` | `1,1.25,1.5,2` |
| `data-controls` | Controles visibles: `play,mute,speed,rewind,forward,time,fullscreen` | `play,mute` |
| `data-skip` | Segundos de los botones ±10 s | `10` |

### Conversión (CTA y overlays de rescate)

| Atributo | Descripción |
|---|---|
| `data-cta-time` | Segundo (o `mm:ss`) en que aparece el CTA. Si el usuario ya lo alcanzó, en visitas siguientes el CTA aparece desde el inicio |
| `data-cta-text` / `data-cta-link` | Texto y URL del botón |
| `data-cta-mode` | `below` (bajo el player) o `inside` (dentro del vídeo) |
| `data-cta-bg` / `data-cta-color` | Colores del botón |
| `data-pause-offer` | Segundo a partir del cual pausar muestra el overlay de recuperación (por defecto = `cta-time`) |
| `data-pause-title` / `data-pause-sub` / `data-pause-btn` | Textos del overlay de pausa |
| `data-thumb-pause` | Imagen de fondo del overlay de pausa |
| `data-exit` | `1` activa el overlay de exit-intent (escritorio: el ratón sale por arriba) |
| `data-exit-mobile` | `1` activa el exit-intent móvil: si el usuario se va a otra pestaña/app y vuelve, ve el overlay de rescate |
| `data-exit-after` | Segundos mínimos vistos para poder disparar el exit-intent (defecto `60`) |
| `data-exit-title` / `data-exit-sub` / `data-exit-btn` | Textos del overlay de salida. Si no defines `data-exit-btn` y hay CTA, el botón lleva al checkout |
| `data-thumb-exit` | Imagen de fondo del overlay de salida |
| `data-end-title` / `data-end-sub` / `data-end-btn` / `data-end-link` | **End screen**: overlay que aparece al terminar el vídeo. Si no defines `data-end-link` y hay CTA, el botón lleva al checkout; sin ninguno de los dos, el botón repite el vídeo |
| `data-thumb-end` | Imagen de fondo del end screen |

### Tracking y métricas

| Atributo | Descripción |
|---|---|
| `data-events` | `1` = dispara automáticamente `fbq('trackCustom', 'VSL_<evento>')` y `gtag('event', 'vsl_<evento>')` si los píxeles están en la página |
| `data-track-url` | Endpoint propio de métricas: el player envía los eventos en lotes por `sendBeacon` (ver sección 6) |
| `data-heartbeat` | Segundos entre "ticks" de visionado para la curva de retención (defecto `10`, mínimo `2`) |
| `data-consent` | `1` = píxeles y beacon **no disparan** hasta que llames a `SLPlayer.consent(true)` desde tu banner de cookies/CMP (GDPR). La decisión persiste entre páginas |

---

## 4. Sincronizar elementos de tu página con el vídeo

Cualquier elemento de la landing puede aparecer/ocultarse en un segundo exacto de la VSL:

```html
<!-- Aparece cuando la VSL llega a 12:30; persiste en visitas siguientes -->
<section id="oferta" style="display:none" data-slp-show="12:30" data-slp-vid="vsl-001">
  … tu bloque de oferta, precios, botón de compra …
</section>

<!-- También puedes ocultar algo a partir de un segundo -->
<div data-slp-hide="15:00">…</div>
```

Usa `data-slp-display="flex"` si el elemento no es un bloque normal. El estado se recuerda: si el visitante ya llegó al pitch, al recargar la página la sección sigue visible. (Como todo el visionado, solo avanza con el sonido activado.)

---

## 5. Eventos y píxeles

Eventos disponibles: `impression` (player montado — denominador del play rate), `autoplay` (arrancó silenciado), `bigplay_shown` (autoplay bloqueado, se muestra el botón de play), `unmute`, `restart`, `resume`, `play`, `pause`, `milestone` (25/50/75/95 %), `cta_view`, `cta_click` (con `from: timeline|exit|end`), `element_shown`, `exit_shown` (con `mobile: true|false`), `speed`, `ended`, `replay`, `error` (fallo de carga del vídeo o de HLS).

> **Play rate** = `unmute` / `impression`. **Tasa de autoplay bloqueado** = `bigplay_shown` / `impression`.

```html
<script>
  // Opción A: callback global (defínelo ANTES de cargar slplayer.js)
  window.slpOnEvent = function (vid, evento, datos) {
    if (evento === 'play')      fbq('trackCustom', 'VSL_Play');
    if (evento === 'cta_click') fbq('trackCustom', 'VSL_CTA_Click');
    if (evento === 'milestone') gtag('event', 'vsl_retencion', { pct: datos.pct });
  };

  // Opción B: eventos DOM (burbujean desde el contenedor)
  document.addEventListener('slp:cta_click', e => console.log(e.detail));
</script>
```

API JavaScript:

```js
const p = SLPlayer.get('.slp-player'); // o SLPlayer.create(elemento, opciones)
p.on('milestone', d => …);
p.getTime(); p.seek('2:30'); p.setSpeed(1.2);
p.reset();               // borra posición/estado guardado de este vídeo
p.destroy();             // desmonta el player y limpia listeners/timers

SLPlayer.consent(true);  // GDPR: desbloquea píxeles y beacon (ver data-consent)
```

`SLPlayer.create(nodo, opciones)` sobre un nodo ya inicializado **destruye y recrea** el player con las opciones nuevas (útil para tests A/B o el generador de embeds).

---

## 6. Métricas first-party (beacon) — preparado para el panel de analytics

Si defines `data-track-url="https://metrics.tudominio.com/ingest"`, el player envía lotes de eventos por `navigator.sendBeacon` (fallback `fetch keepalive`), incluyendo un **heartbeat** (`tick`) cada `data-heartbeat` segundos de visionado real. Con esos ticks se construye la curva de retención.

Payload (POST, `Content-Type: text/plain` para evitar preflight CORS; el cuerpo es JSON):

```json
{
  "v": "1.1.0",
  "vid": "vsl-001",
  "uid": "visitante-persistente",
  "sid": "sesion-de-esta-carga",
  "page": "https://tulanding.com/oferta",
  "events": [
    { "e": "impression", "ts": 1785600000000, "at": 0, "resume": false, "autoplay": true },
    { "e": "unmute", "ts": 1785600004100, "at": 0, "restarted": true },
    { "e": "tick", "ts": 1785600014200, "at": 10.1 },
    { "e": "milestone", "ts": 1785600150000, "at": 145.9, "pct": 25 }
  ]
}
```

Notas:

- `tick` **no** pasa por `emit()`: no dispara píxeles ni listeners, solo alimenta el endpoint.
- El endpoint debe responder rápido con 2xx y aceptar CORS del dominio de la landing.
- La cola se vacía cada 4 s, al pausar/salir de la página, al terminar el vídeo y en cada clic de CTA.
- Con `data-consent="1"`, nada se envía hasta `SLPlayer.consent(true)`.
- Fase 3 (pendiente): endpoint en Supabase/Cloudflare Workers + dashboard con retención, play rate y CTA. El player ya emite todo lo necesario.

---

## 7. Convertir tu MP4 a HLS multi-resolución (streaming adaptativo)

**Opción fácil (recomendada): Bunny Stream.** Subes el MP4 y te devuelve el `master.m3u8` transcodificado a varias resoluciones con CDN global. Sin FFmpeg. Usa esa URL como `data-src` y un MP4 directo como `data-src-fallback`.

**Opción manual: FFmpeg** (gratuito). Genera 1080p/720p/480p y el navegador elige según la conexión:

```bash
ffmpeg -i vsl.mp4 \
  -filter_complex "[0:v]split=3[v1][v2][v3];[v1]scale=-2:1080[v1o];[v2]scale=-2:720[v2o];[v3]scale=-2:480[v3o]" \
  -map "[v1o]" -c:v:0 libx264 -b:v:0 5000k -maxrate:v:0 5350k -bufsize:v:0 7500k \
  -map "[v2o]" -c:v:1 libx264 -b:v:1 2800k -maxrate:v:1 3000k -bufsize:v:1 4200k \
  -map "[v3o]" -c:v:2 libx264 -b:v:2 1400k -maxrate:v:2 1500k -bufsize:v:2 2100k \
  -map a:0 -map a:0 -map a:0 -c:a aac -b:a 128k -ac 2 \
  -preset veryfast -g 48 -keyint_min 48 -sc_threshold 0 \
  -f hls -hls_time 4 -hls_playlist_type vod -hls_flags independent_segments \
  -hls_segment_filename "out/stream_%v/seg_%03d.ts" \
  -master_pl_name master.m3u8 \
  -var_stream_map "v:0,a:0 v:1,a:1 v:2,a:2" out/stream_%v/playlist.m3u8
```

Sube la carpeta `out/` a tu CDN y usa `out/master.m3u8` como `data-src`. El CDN debe enviar cabeceras CORS (`Access-Control-Allow-Origin: *` o tu dominio).

Si prefieres no complicarte, un `.mp4` directo también funciona (sin calidad adaptativa).

---

## 8. Compatibilidad de navegadores

- **HLS**: hls.js en Chrome/Firefox/Edge/Opera/Android; reproducción **nativa** en Safari (macOS/iOS). hls.js se carga solo si hace falta. En producción, sirve tu propia copia con `window.SLP_HLS_URL` (hay triple CDN de respaldo solo como red de seguridad).
- **Autoplay**: silenciado, permitido por Chrome, Safari, Firefox, Edge y móviles. `playsinline` + `webkit-playsinline` incluidos para iOS y webviews (Instagram/Facebook).
- **Persistencia**: `localStorage` con fallback automático a memoria (Safari privado, webviews restrictivos). El player nunca lanza errores por almacenamiento.
- **Accesibilidad**: botones con `aria-label`, overlays activables por teclado.
- **Sin dependencias**, un solo archivo, ~35 KB sin comprimir. CSS inyectado automáticamente.

---

## 9. Qué queda para las siguientes fases

- **Fase 2 — Infra de vídeo**: cuenta de CDN (Bunny Stream recomendado), subir la VSL real, validar HLS end-to-end en móviles y webviews de IG/FB.
- **Fase 3 — Panel de analytics**: endpoint para `data-track-url` (Supabase/Cloudflare Workers) + dashboard con curva de retención, play rate por dispositivo/fuente y clics de CTA. El player ya envía todos los datos.
- **Fase 4 — Test A/B**: asignación de variantes client-side (headline/thumbnail/turbo) con la variante adjunta a cada evento; ganador automático por significancia sobre los datos de la fase 3.

---

## Changelog

### v1.2.0 (2026-08)

- **Nuevo**: embed dinámico con `data-config` — la configuración se carga desde el panel (cacheada), con domain lock opcional por player.
- **Nuevo**: preparado para tests A/B — si la config remota incluye variantes, el player asigna una de forma determinista por visitante y la adjunta a todas las métricas (`variant`).

### v1.1.0 (2026-08)

- **Fix crítico**: la fase silenciada ya no cuenta como visionado (CTA, milestones, hooks, sync externo y resume solo avanzan con sonido activo). Opt-out: `data-count-muted="1"`.
- **Fix**: el evento `play` ya no se duplica al activar el sonido.
- **Fix**: re-visionado tras `ended` vuelve a guardar posición y mostrar overlays.
- **Fix**: el fallback de HLS ya no adivina un `.mp4`; usa `data-src-fallback` explícito (conservando la posición al cambiar de fuente).
- **Nuevo**: eventos `impression`, `bigplay_shown`, `error`, `replay`.
- **Nuevo**: end screen (`data-end-*` + `data-thumb-end`).
- **Nuevo**: mini-hooks con imagen/GIF (`img` en el JSON de hooks).
- **Nuevo**: exit-intent móvil (`data-exit-mobile="1"`).
- **Nuevo**: métricas first-party (`data-track-url`, `data-heartbeat`, ids `uid`/`sid`).
- **Nuevo**: gate de consentimiento GDPR (`data-consent="1"` + `SLPlayer.consent(true)`).
- **Mejoras**: aria-labels y teclado, saneado de URLs en estilos, caché de nodos sincronizados (menos trabajo por tick), `destroy()` limpia listeners globales y timers, `SLPlayer.create()` re-inicializa con opciones nuevas, codificación UTF-8 verificada.

### v1.0.0

- Versión inicial.
