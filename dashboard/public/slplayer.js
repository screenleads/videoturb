/*!
 * SLPlayer v1.2.0 — Reproductor de vídeo para VSL (Video Sales Letters)
 * (c) 2026 ScreenLeads — Código original, licencia propia.
 *
 * Funcionalidades:
 *  - Autoplay silenciado en segundo plano + overlay "haz clic para escuchar"
 *  - Al hacer clic por primera vez: reinicia desde el segundo 0 con sonido
 *  - Resume: si el usuario sale y vuelve, continúa desde donde lo dejó
 *  - Barra de progreso inteligente (avanza rápido al inicio, se ralentiza)
 *  - HLS adaptativo (hls.js) con fallback nativo en Safari/iOS y soporte MP4
 *  - CTA sincronizado con el timeline + sincronización de elementos externos
 *  - Overlays de recuperación en pausa, salida (exit intent) y fin de vídeo
 *  - Headline sobre el vídeo, mini-hooks temporizados (texto e imagen/GIF)
 *  - Turbo (velocidad base), control de velocidad del usuario, ±10s
 *  - Eventos para píxeles (Facebook / Google), API JavaScript y métricas
 *    first-party vía beacon (data-track-url + heartbeat)
 *
 * Novedades v1.2.0:
 *  - Embed dinámico: <div class="slp-player" data-config="https://.../api/p/KEY">
 *    carga la configuración del player desde el panel (cacheada en CDN).
 *    Cambias el CTA/headline/etc. en el dashboard y todas las landings se
 *    actualizan sin tocarlas.
 *  - Preparado para tests A/B: si la config remota trae variantes, se asigna
 *    una de forma determinista por visitante (mismo visitante = misma
 *    variante) y viaja con todas las métricas.
 *
 * Novedades v1.1.0:
 *  - La reproducción silenciada de fondo ya NO cuenta como visionado real:
 *    CTA, milestones, hooks, secciones sincronizadas y resume solo avanzan
 *    tras activar el sonido (recupera el comportamiento antiguo con
 *    data-count-muted="1").
 *  - Nuevos eventos: impression, bigplay_shown, error, replay.
 *  - El evento "play" ya no se duplica al activar el sonido.
 *  - Ver el vídeo de nuevo tras terminarlo vuelve a guardar posición y a
 *    mostrar los overlays (antes "ended" dejaba el player inerte).
 *  - data-src-fallback: fuente alternativa explícita si HLS falla (antes se
 *    adivinaba un .mp4 que normalmente no existía).
 *  - End screen: overlay de oferta al terminar el vídeo (data-end-*).
 *  - Mini-hooks con imagen: [{"t":30,"img":"countdown.gif","text":"..."}].
 *  - Exit intent móvil opcional (data-exit-mobile="1").
 *  - Métricas first-party: data-track-url envía eventos + heartbeat por
 *    sendBeacon (con session id y visitor id).
 *  - Gate de consentimiento GDPR: data-consent="1" + SLPlayer.consent(true).
 *  - Accesibilidad (aria-labels, activación por teclado), saneado de URLs en
 *    estilos, caché de nodos sincronizados y limpieza completa en destroy().
 *
 * Uso básico:
 *   <div class="slp-player" data-src="https://tu-cdn.com/vsl/master.m3u8"
 *        data-vid="vsl-001" data-cta-time="12:30"
 *        data-cta-text="QUIERO ACCEDER AHORA" data-cta-link="https://checkout..."></div>
 *   <script src="https://tu-cdn.com/slplayer.js" async></script>
 */
(function () {
  'use strict';

  if (window.SLPlayer) { return; } // evita doble carga

  var VERSION = '1.2.1';

  // CDNs para hls.js (se intentan en orden). En producción sirve tu propia
  // copia definiendo window.SLP_HLS_URL = 'https://tu-cdn.com/hls.min.js'
  // ANTES de cargar este script (evita depender de terceros y mejora GDPR).
  var HLS_CDNS = [
    'https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.13/hls.min.js',
    'https://cdn.jsdelivr.net/npm/hls.js@1.5.13/dist/hls.min.js',
    'https://unpkg.com/hls.js@1.5.13/dist/hls.min.js'
  ];
  var PREFIX = 'slp';

  /* ============================================================
   * Almacenamiento (localStorage con fallback a memoria)
   * Safari en modo privado y algunos webviews lanzan excepción:
   * nunca debe romper el player.
   * ============================================================ */
  var memStore = {};
  var store = {
    get: function (k) {
      try { var v = window.localStorage.getItem(k); return v === null ? (k in memStore ? memStore[k] : null) : v; }
      catch (e) { return k in memStore ? memStore[k] : null; }
    },
    set: function (k, v) {
      memStore[k] = String(v);
      try { window.localStorage.setItem(k, String(v)); } catch (e) { /* sin persistencia */ }
    },
    del: function (k) {
      delete memStore[k];
      try { window.localStorage.removeItem(k); } catch (e) {}
    }
  };

  // Registro de instancias vivas (para consent y utilidades)
  var INSTANCES = [];

  // Consentimiento GDPR: si un player usa data-consent="1", los píxeles y el
  // beacon no disparan hasta que la página llame a SLPlayer.consent(true)
  // (normalmente desde el CMP / banner de cookies). Persiste entre visitas.
  var consentGranted = store.get('slp:consent') === '1';

  /* ============================================================
   * Utilidades
   * ============================================================ */
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (html !== undefined) { n.innerHTML = html; }
    return n;
  }
  function txt(node, s) { node.textContent = s; return node; }
  function on(node, ev, fn, opts) { node.addEventListener(ev, fn, opts || false); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // Sanea una URL antes de interpolarla en background-image
  function cssUrl(u) { return 'url("' + String(u).replace(/["'\\\n\r()]/g, '') + '")'; }

  // Acepta "90", "90.5", "1:30" o "1:02:30" y devuelve segundos
  function parseTime(s) {
    if (s === undefined || s === null || s === '') { return NaN; }
    s = String(s).trim();
    if (s.indexOf(':') === -1) { return parseFloat(s); }
    var parts = s.split(':'), sec = 0;
    for (var i = 0; i < parts.length; i++) { sec = sec * 60 + parseFloat(parts[i] || '0'); }
    return sec;
  }

  function fmtTime(t) {
    t = Math.max(0, Math.floor(t || 0));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    var mm = (m < 10 && h > 0 ? '0' : '') + m, ss = (s < 10 ? '0' : '') + s;
    return (h > 0 ? h + ':' : '') + mm + ':' + ss;
  }

  // Hash simple y estable para generar un id a partir de la URL del vídeo
  function hashStr(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) { h = ((h << 5) + h + s.charCodeAt(i)) | 0; }
    return 'v' + Math.abs(h).toString(36);
  }

  // Id aleatorio corto para visitor/session ids
  function randId() {
    return Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  }

  // Visitor id persistente (para deduplicar visitantes en métricas)
  function getUid() {
    var u = store.get('slp:uid');
    if (!u) { u = randId(); store.set('slp:uid', u); }
    return u;
  }

  function throttle(fn, ms) {
    var last = 0, timer = null;
    return function () {
      var now = Date.now(), args = arguments, self = this;
      var run = function () { last = Date.now(); timer = null; fn.apply(self, args); };
      if (now - last >= ms) { run(); }
      else if (!timer) { timer = setTimeout(run, ms - (now - last)); }
    };
  }

  /* ============================================================
   * Carga diferida de hls.js (solo si hace falta)
   * ============================================================ */
  var hlsLoading = null;
  function loadHlsJs() {
    if (window.Hls) { return Promise.resolve(window.Hls); }
    if (hlsLoading) { return hlsLoading; }
    var urls = window.SLP_HLS_URL ? [window.SLP_HLS_URL] : HLS_CDNS.slice();
    hlsLoading = new Promise(function (resolve, reject) {
      var i = 0;
      function next() {
        if (i >= urls.length) { reject(new Error('No se pudo cargar hls.js')); return; }
        var s = document.createElement('script');
        s.src = urls[i++];
        s.async = true;
        s.onload = function () { resolve(window.Hls); };
        s.onerror = function () { if (s.parentNode) { s.parentNode.removeChild(s); } next(); };
        document.head.appendChild(s);
      }
      next();
    });
    return hlsLoading;
  }

  /* ============================================================
   * Estilos (inyectados una sola vez)
   * ============================================================ */
  var CSS = '' +
'.slp-headline{margin:0 0 12px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;font-weight:800;line-height:1.25;font-size:clamp(19px,3.2vw,30px);color:#111}' +
'.slp-wrap{position:relative;width:100%;background:#000;overflow:hidden;border-radius:var(--slp-radius,10px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}' +
'.slp-wrap *{box-sizing:border-box}' +
'.slp-ratio{display:block;width:100%;height:auto}' +
'.slp-video{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:contain;background:#000;display:block}' +
'.slp-cover{position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;text-align:center;cursor:pointer;z-index:5}' +
'.slp-cover:focus-visible{outline:3px solid var(--slp-accent,#2ecc71);outline-offset:-3px}' +
'.slp-hidden{display:none!important}' +
/* Overlay de sonido (autoplay silenciado) */
'.slp-sound{background:rgba(0,0,0,.55);flex-direction:column;padding:16px}' +
'.slp-sound-box{display:flex;flex-direction:column;align-items:center;gap:10px;color:#fff;animation:slpPulse 1.6s ease-in-out infinite;max-width:92%}' +
'.slp-eq{display:flex;align-items:flex-end;gap:4px;height:38px;margin-bottom:4px}' +
'.slp-eq span{width:6px;background:var(--slp-accent,#2ecc71);border-radius:3px;animation:slpEq .9s ease-in-out infinite}' +
'.slp-eq span:nth-child(2){animation-delay:.15s}.slp-eq span:nth-child(3){animation-delay:.3s}.slp-eq span:nth-child(4){animation-delay:.45s}.slp-eq span:nth-child(5){animation-delay:.6s}' +
'.slp-sound-title{font-size:clamp(16px,2.6vw,24px);font-weight:800;text-shadow:0 1px 3px rgba(0,0,0,.6)}' +
'.slp-sound-sub{font-size:clamp(13px,2vw,17px);font-weight:600;opacity:.95;text-shadow:0 1px 3px rgba(0,0,0,.6)}' +
'@keyframes slpEq{0%,100%{height:8px}50%{height:34px}}' +
'@keyframes slpPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.045)}}' +
/* Overlay de reanudar (modo "ask") */
'.slp-resume{background:rgba(0,0,0,.72);flex-direction:column;gap:14px;padding:16px;cursor:default}' +
'.slp-resume-title{color:#fff;font-size:clamp(15px,2.4vw,22px);font-weight:800;text-shadow:0 1px 3px rgba(0,0,0,.6)}' +
'.slp-btn{display:inline-block;border:0;cursor:pointer;font-weight:800;border-radius:8px;padding:12px 22px;font-size:clamp(14px,2vw,17px);color:#fff;background:var(--slp-accent,#2ecc71);box-shadow:0 4px 14px rgba(0,0,0,.35);transition:transform .15s ease,filter .15s ease}' +
'.slp-btn:hover{transform:translateY(-1px);filter:brightness(1.08)}' +
'.slp-btn-ghost{background:transparent;border:2px solid rgba(255,255,255,.7);font-weight:600;box-shadow:none}' +
/* Botón grande de play (autoplay bloqueado) */
'.slp-bigplay{background:rgba(0,0,0,.35)}' +
'.slp-bigplay-btn{width:86px;height:86px;border-radius:50%;background:var(--slp-accent,#2ecc71);display:flex;align-items:center;justify-content:center;box-shadow:0 6px 24px rgba(0,0,0,.5);animation:slpPulse 1.6s ease-in-out infinite}' +
'.slp-bigplay-btn svg{width:34px;height:34px;fill:#fff;margin-left:6px}' +
/* Poster propio */
'.slp-poster{background-size:cover;background-position:center;z-index:4}' +
/* Overlays de pausa / salida / fin (recovery) */
'.slp-offer{background:rgba(0,0,0,.78);flex-direction:column;gap:12px;padding:20px;cursor:default;background-size:cover;background-position:center;z-index:7}' +
'.slp-offer:before{content:"";position:absolute;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.55)}' +
'.slp-offer>*{position:relative}' +
'.slp-offer-title{color:#fff;font-size:clamp(17px,3vw,27px);font-weight:800;text-shadow:0 1px 4px rgba(0,0,0,.7);max-width:90%}' +
'.slp-offer-sub{color:#fff;font-size:clamp(13px,2.2vw,18px);font-weight:600;opacity:.95;max-width:88%;text-shadow:0 1px 3px rgba(0,0,0,.7)}' +
'.slp-offer-close{position:absolute;top:10px;right:14px;color:#fff;font-size:26px;line-height:1;cursor:pointer;opacity:.8;background:none;border:0;padding:4px}' +
'.slp-offer-close:hover{opacity:1}' +
/* Velo de pausa simple */
'.slp-paused{background:rgba(0,0,0,.35);background-size:cover;background-position:center}' +
'.slp-paused svg{width:64px;height:64px;fill:#fff;opacity:.92;margin-left:4px;filter:drop-shadow(0 2px 6px rgba(0,0,0,.6))}' +
/* Mini-hooks */
'.slp-hook{position:absolute;top:12px;left:50%;transform:translateX(-50%) translateY(-8px);background:rgba(0,0,0,.82);color:#fff;font-weight:700;font-size:clamp(12px,1.9vw,16px);padding:9px 16px;border-radius:14px;z-index:8;opacity:0;transition:opacity .3s ease,transform .3s ease;max-width:92%;text-align:center;pointer-events:none}' +
'.slp-hook.slp-show{opacity:1;transform:translateX(-50%) translateY(0)}' +
'.slp-hook img{display:block;margin:0 auto;max-height:64px;max-width:100%;border-radius:8px}' +
'.slp-hook img+.slp-hook-text{margin-top:6px}' +
/* Barra de progreso */
'.slp-progress{position:absolute;left:0;right:0;bottom:0;height:var(--slp-bar,7px);background:rgba(255,255,255,.25);z-index:6;pointer-events:none}' +
'.slp-progress-fill{height:100%;width:0;background:var(--slp-accent,#2ecc71);transition:width .25s linear}' +
/* Controles */
'.slp-controls{position:absolute;left:0;right:0;bottom:var(--slp-bar,7px);display:flex;align-items:center;gap:6px;padding:6px 10px;z-index:6;background:linear-gradient(transparent,rgba(0,0,0,.55));opacity:0;transition:opacity .25s ease}' +
'.slp-wrap.slp-ui .slp-controls{opacity:1}' +
'.slp-ctrl{background:none;border:0;cursor:pointer;padding:6px;color:#fff;display:flex;align-items:center;justify-content:center;border-radius:6px}' +
'.slp-ctrl:hover{background:rgba(255,255,255,.15)}' +
'.slp-ctrl svg{width:20px;height:20px;fill:#fff}' +
'.slp-ctrl-speed{font-weight:800;font-size:13px;min-width:44px}' +
'.slp-time{color:#fff;font-size:12px;font-weight:600;margin-left:4px;text-shadow:0 1px 2px rgba(0,0,0,.7)}' +
'.slp-spacer{flex:1}' +
/* Spinner */
'.slp-spinner{position:absolute;top:50%;left:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border:4px solid rgba(255,255,255,.25);border-top-color:#fff;border-radius:50%;animation:slpSpin .8s linear infinite;z-index:6;pointer-events:none}' +
'@keyframes slpSpin{to{transform:rotate(360deg)}}' +
/* CTA */
'.slp-cta{display:block;text-align:center;text-decoration:none;margin:14px auto 0;max-width:100%;background:var(--slp-cta-bg,#e63946);color:var(--slp-cta-color,#fff);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;font-weight:800;font-size:clamp(16px,2.6vw,22px);padding:16px 28px;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.25);animation:slpCta 1.5s ease-in-out infinite;cursor:pointer}' +
'.slp-cta-inside{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(var(--slp-bar,7px) + 14px);margin:0;z-index:8;white-space:nowrap}' +
'@keyframes slpCta{0%,100%{transform:scale(1)}50%{transform:scale(1.035)}}' +
'.slp-cta-inside{animation:slpCtaIn 1.5s ease-in-out infinite}' +
'@keyframes slpCtaIn{0%,100%{transform:translateX(-50%) scale(1)}50%{transform:translateX(-50%) scale(1.035)}}';

  var cssInjected = false;
  function injectCss() {
    if (cssInjected) { return; }
    cssInjected = true;
    var st = document.createElement('style');
    st.id = 'slp-styles';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  /* ============================================================
   * Iconos SVG
   * ============================================================ */
  var ICONS = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    muted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 12c0-1.8-1-3.3-2.5-4v2.2l2.5 2.5V12zM19 12c0 .9-.2 1.8-.5 2.6l1.5 1.5c.7-1.2 1-2.6 1-4.1 0-4.3-3-7.9-7-8.8v2.1c2.9.9 5 3.5 5 6.7zM4.3 3L3 4.3 7.7 9H3v6h4l5 5v-6.7l4.3 4.3c-.7.5-1.4.9-2.3 1.2v2.1c1.4-.3 2.6-.9 3.7-1.8l2 2L21 19 4.3 3zM12 4L9.9 6.1 12 8.2V4z"/></svg>',
    sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.8-1-3.3-2.5-4v8c1.5-.7 2.5-2.2 2.5-4zM14 3.2v2.1c2.9.9 5 3.5 5 6.7s-2.1 5.8-5 6.7v2.1c4-.9 7-4.5 7-8.8s-3-7.9-7-8.8z"/></svg>',
    rew: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5V1L7 6l5 5V7c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6H4c0 4.4 3.6 8 8 8s8-3.6 8-8-3.6-8-8-8z"/><text x="8.2" y="16.5" font-size="7.5" font-weight="bold" fill="#fff" font-family="Arial">10</text></svg>',
    fwd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5V1l5 5-5 5V7c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6h2c0 4.4-3.6 8-8 8s-8-3.6-8-8 3.6-8 8-8z"/><text x="8.2" y="16.5" font-size="7.5" font-weight="bold" fill="#fff" font-family="Arial">10</text></svg>',
    full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>'
  };

  /* ============================================================
   * Clase Player
   * ============================================================ */
  function Player(root) {
    if (root.__slp) { return root.__slp; }

    var d = root.dataset || {};
    var src = d.src || root.getAttribute('data-src') || '';
    if (!src) { return; }

    root.__slp = this;
    this.root = root;
    this.src = src;
    this.vid = d.vid || hashStr(src);
    this.listeners = {};

    // ---------- Configuración (atributos data-*) ----------
    this.cfg = {
      autoplay:      d.autoplay !== '0',
      accent:        d.color || '#2ecc71',
      radius:        d.radius || '10px',
      aspect:        d.aspect || '16:9',
      thumb:         d.thumb || '',
      thumbPause:    d.thumbPause || '',
      thumbExit:     d.thumbExit || '',
      thumbEnd:      d.thumbEnd || '',
      headline:      d.headline || '',
      overlayTitle:  d.overlayTitle || 'Tu vídeo ya ha comenzado',
      overlaySub:    d.overlaySub || 'Haz clic para activar el sonido',
      resume:        (d.resume || 'auto'),          // auto | ask | off
      resumeTitle:   d.resumeTitle || 'Ya empezaste a ver este vídeo',
      resumeCont:    d.resumeContinue || 'Seguir viendo donde lo dejé',
      resumeRestart: d.resumeRestart || 'Ver desde el principio',
      progress:      (d.progress || 'smart'),       // smart | real | off
      progressCurve: parseFloat(d.progressCurve || '2.4'),
      controls:      (d.controls === undefined ? 'play,mute' : d.controls),
      speeds:        (d.speeds || '1,1.25,1.5,2').split(',').map(parseFloat).filter(function (n) { return n > 0; }),
      turbo:         parseFloat(d.turbo || '1') || 1,
      skip:          parseFloat(d.skip || '10') || 10,
      ctaTime:       d.ctaOff === '1' ? NaN : parseTime(d.ctaTime),   // data-cta-off="1" apaga el CTA
      ctaText:       d.ctaText || 'QUIERO ACCEDER AHORA',
      ctaLink:       d.ctaLink || '#',
      ctaMode:       d.ctaMode || 'below',          // below | inside
      ctaBg:         d.ctaBg || '#e63946',
      ctaColor:      d.ctaColor || '#ffffff',
      pauseOffer:    parseTime(d.pauseOffer),       // seg a partir de los cuales la pausa muestra recovery
      pauseTitle:    d.pauseTitle || '¡Espera! No pauses ahora…',
      pauseSub:      d.pauseSub || 'Estás a punto de descubrir lo más importante',
      pauseBtn:      d.pauseBtn || 'Seguir viendo',
      exit:          d.exit === '1',
      exitMobile:    d.exitMobile === '1',
      exitAfter:     parseTime(d.exitAfter || '60'),
      exitTitle:     d.exitTitle || '¡Espera! No te vayas todavía…',
      exitSub:       d.exitSub || 'Tenemos algo importante que contarte',
      exitBtn:       d.exitBtn || '',               // si vacío y hay CTA, usa el CTA
      endMode:       d.endMode || '',               // '' auto | 'cta' | 'text' | 'off'
      endTitle:      d.endTitle || '',
      endSub:        d.endSub || '',
      endBtn:        d.endBtn || '',
      endLink:       d.endLink || '',
      hooks:         [],
      events:        d.events === '1',              // dispara fbq/gtag automáticamente
      consent:       d.consent === '1',             // exige SLPlayer.consent(true) para píxeles/beacon
      trackUrl:      d.trackUrl || '',              // endpoint first-party de métricas (sendBeacon)
      heartbeat:     Math.max(2, parseFloat(d.heartbeat || '10') || 10),
      srcFallback:   d.srcFallback || '',           // fuente alternativa si HLS/vídeo falla
      countMuted:    d.countMuted === '1',          // '1' = la fase silenciada cuenta (comportamiento v1.0)
      minResume:     parseFloat(d.minResume || '5') // seg mínimos para considerar "resume"
    };
    if (isNaN(this.cfg.pauseOffer) && !isNaN(this.cfg.ctaTime)) { this.cfg.pauseOffer = this.cfg.ctaTime; }
    try { if (d.hooks) { this.cfg.hooks = JSON.parse(d.hooks); } } catch (e) { this.cfg.hooks = []; }
    if (d.hooksOff === '1') { this.cfg.hooks = []; }   // data-hooks-off="1" apaga los mini-hooks
    this.hasEnd = this.cfg.endMode !== 'off' &&
      (!!(this.cfg.endTitle || this.cfg.endSub || this.cfg.endBtn || this.cfg.endLink || this.cfg.thumbEnd) ||
       this.cfg.endMode === 'cta' || this.cfg.endMode === 'text');

    // ---------- Estado ----------
    this.hls = null;
    this.unlocked = false;                                    // sonido activado en esta visita
    this.wasUnlockedBefore = store.get(this.k('unlocked')) === '1';
    this.savedPos = parseFloat(store.get(this.k('pos')) || '0') || 0;
    this.maxWatched = parseFloat(store.get(this.k('max')) || '0') || 0;
    this.hasResume = this.cfg.resume !== 'off' && this.wasUnlockedBefore && this.savedPos >= this.cfg.minResume;
    this.ctaShown = false;
    this.exitShown = false;
    this.milestones = {};
    this.ended = false;
    this.userSpeedIdx = -1;                                   // -1 = usa turbo
    this.uid = getUid();                                      // visitor id persistente
    this.sid = randId();                                      // session id de esta carga de página
    this.variant = root.__slpVariant || null;                 // variante A/B (embed dinámico)
    this._tq = [];                                            // cola del beacon
    this._trackTimer = null;
    this._hbTimer = null;
    this._globals = [];                                       // listeners globales (se limpian en destroy)
    this._triedFallback = false;
    this._bigShown = false;
    this._skipPlayEvt = false;

    INSTANCES.push(this);

    this.build();
    this.attachMedia();
    this.bind();
  }

  Player.prototype.k = function (suffix) { return PREFIX + ':' + this.vid + ':' + suffix; };

  // ¿El avance actual cuenta como visionado real?
  Player.prototype.counts = function () { return this.unlocked || this.cfg.countMuted; };

  // addEventListener sobre document/window con registro para destroy()
  Player.prototype.gon = function (target, ev, fn, opts) {
    target.addEventListener(ev, fn, opts || false);
    this._globals.push([target, ev, fn, opts || false]);
  };

  /* ---------- Emisión de eventos ---------- */
  Player.prototype.emit = function (name, data) {
    var detail = data || {};
    detail.vid = this.vid;
    try {
      this.root.dispatchEvent(new CustomEvent('slp:' + name, { detail: detail, bubbles: true }));
    } catch (e) { /* navegadores muy antiguos */ }
    var cbs = this.listeners[name] || [];
    for (var i = 0; i < cbs.length; i++) { try { cbs[i](detail); } catch (e2) {} }
    if (typeof window.slpOnEvent === 'function') { try { window.slpOnEvent(this.vid, name, detail); } catch (e3) {} }
    if (this.cfg.events && (!this.cfg.consent || consentGranted)) {
      try { if (typeof window.fbq === 'function') { window.fbq('trackCustom', 'VSL_' + name, detail); } } catch (e4) {}
      try { if (typeof window.gtag === 'function') { window.gtag('event', 'vsl_' + name, detail); } } catch (e5) {}
    }
    this.track(name, detail);
  };
  Player.prototype.on = function (name, fn) {
    (this.listeners[name] = this.listeners[name] || []).push(fn);
    return this;
  };

  /* ---------- Métricas first-party (beacon) ----------
   * Cada evento se encola y se envía en lotes por navigator.sendBeacon
   * (fallback fetch keepalive). El heartbeat "tick" NO pasa por emit():
   * no dispara píxeles ni listeners, solo alimenta la curva de retención.
   * Payload: { v, vid, uid, sid, page, events:[{e, ts, at, ...}] }
   * Content-Type text/plain para evitar preflight CORS.
   * -------------------------------------------------- */
  Player.prototype.track = function (name, data) {
    if (!this.cfg.trackUrl) { return; }
    var ev = { e: name, ts: Date.now(), at: Math.round((this.video && this.video.currentTime || 0) * 10) / 10 };
    if (data) {
      for (var key in data) {
        if (!Object.prototype.hasOwnProperty.call(data, key) || key === 'vid') { continue; }
        var val = data[key], tp = typeof val;
        if (tp === 'number' || tp === 'boolean') { ev[key] = val; }
        else if (tp === 'string' && val.length <= 200) { ev[key] = val; }
      }
    }
    if (this._tq.length < 300) { this._tq.push(ev); }
    var self = this;
    if (!this._trackTimer) {
      this._trackTimer = setTimeout(function () { self._trackTimer = null; self.flushTrack(); }, 4000);
    }
  };

  Player.prototype.flushTrack = function () {
    if (!this.cfg.trackUrl || !this._tq.length) { return; }
    if (this.cfg.consent && !consentGranted) { return; }   // se retiene hasta tener consentimiento
    var payload;
    try {
      payload = JSON.stringify({
        v: VERSION,
        vid: this.vid,
        uid: this.uid,
        sid: this.sid,
        variant: this.variant || undefined,
        page: String(window.location.href).split('#')[0].slice(0, 300),
        events: this._tq.splice(0, this._tq.length)
      });
    } catch (e) { this._tq = []; return; }
    var sent = false;
    try {
      if (navigator.sendBeacon) {
        sent = navigator.sendBeacon(this.cfg.trackUrl, new Blob([payload], { type: 'text/plain' }));
      }
    } catch (e2) {}
    if (!sent) {
      try {
        if (window.fetch) {
          fetch(this.cfg.trackUrl, { method: 'POST', body: payload, headers: { 'Content-Type': 'text/plain' }, keepalive: true, mode: 'cors' });
        }
      } catch (e3) {}
    }
  };

  /* ---------- Construcción del DOM ---------- */
  Player.prototype.build = function () {
    injectCss();
    var cfg = this.cfg, root = this.root;

    root.style.setProperty('--slp-accent', cfg.accent);
    root.style.setProperty('--slp-cta-bg', cfg.ctaBg);
    root.style.setProperty('--slp-cta-color', cfg.ctaColor);

    // Headline encima del player
    if (cfg.headline) {
      this.headlineEl = txt(el('div', 'slp-headline'), cfg.headline);
      root.appendChild(this.headlineEl);
    }

    // Contenedor con relación de aspecto (técnica padding-top: máxima compatibilidad)
    var wrap = el('div', 'slp-wrap');
    wrap.style.setProperty('--slp-radius', cfg.radius);
    var ar = cfg.aspect.split(':');
    var pad = (parseFloat(ar[1] || 9) / parseFloat(ar[0] || 16)) * 100;
    var ratio = el('div', 'slp-ratio');
    ratio.style.paddingTop = pad.toFixed(4) + '%';
    wrap.appendChild(ratio);

    // Vídeo
    var v = document.createElement('video');
    v.className = 'slp-video';
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');   // iOS antiguos
    v.setAttribute('x5-playsinline', '');       // navegadores QQ/WeChat
    v.preload = cfg.autoplay ? 'auto' : 'metadata';
    v.muted = true;
    v.setAttribute('muted', '');
    v.disableRemotePlayback = true;
    if (cfg.thumb) { v.poster = cfg.thumb; }
    wrap.appendChild(v);
    this.video = v;

    // Spinner de carga
    this.spinner = el('div', 'slp-spinner slp-hidden');
    wrap.appendChild(this.spinner);

    // Overlay de sonido (autoplay silenciado)
    var sound = el('div', 'slp-cover slp-sound slp-hidden');
    sound.setAttribute('role', 'button');
    sound.setAttribute('tabindex', '0');
    sound.setAttribute('aria-label', cfg.overlayTitle + '. ' + cfg.overlaySub);
    sound.appendChild(el('div', 'slp-sound-box',
      '<div class="slp-eq"><span></span><span></span><span></span><span></span><span></span></div>' +
      '<div class="slp-sound-title"></div><div class="slp-sound-sub"></div>'));
    txt(sound.querySelector('.slp-sound-title'), cfg.overlayTitle);
    txt(sound.querySelector('.slp-sound-sub'), cfg.overlaySub);
    wrap.appendChild(sound);
    this.soundOverlay = sound;

    // Overlay de reanudar (modo "ask")
    var resume = el('div', 'slp-cover slp-resume slp-hidden');
    resume.appendChild(txt(el('div', 'slp-resume-title'), cfg.resumeTitle));
    this.resumeContBtn = txt(el('button', 'slp-btn'), cfg.resumeCont);
    this.resumeRestartBtn = txt(el('button', 'slp-btn slp-btn-ghost'), cfg.resumeRestart);
    resume.appendChild(this.resumeContBtn);
    resume.appendChild(this.resumeRestartBtn);
    wrap.appendChild(resume);
    this.resumeOverlay = resume;

    // Botón grande de play (fallback si el autoplay está bloqueado)
    var big = el('div', 'slp-cover slp-bigplay slp-hidden');
    big.setAttribute('role', 'button');
    big.setAttribute('tabindex', '0');
    big.setAttribute('aria-label', 'Reproducir vídeo');
    if (cfg.thumb) { big.style.backgroundImage = cssUrl(cfg.thumb); big.classList.add('slp-poster'); }
    big.appendChild(el('div', 'slp-bigplay-btn', ICONS.play));
    wrap.appendChild(big);
    this.bigPlay = big;

    // Velo de pausa simple
    var paused = el('div', 'slp-cover slp-paused slp-hidden', ICONS.play);
    if (cfg.thumbPause) { paused.style.backgroundImage = cssUrl(cfg.thumbPause); }
    wrap.appendChild(paused);
    this.pausedVeil = paused;

    // Overlay recovery de pausa
    var pOffer = el('div', 'slp-cover slp-offer slp-hidden');
    if (cfg.thumbPause) { pOffer.style.backgroundImage = cssUrl(cfg.thumbPause); }
    pOffer.appendChild(txt(el('div', 'slp-offer-title'), cfg.pauseTitle));
    if (cfg.pauseSub) { pOffer.appendChild(txt(el('div', 'slp-offer-sub'), cfg.pauseSub)); }
    this.pauseOfferBtn = txt(el('button', 'slp-btn'), cfg.pauseBtn);
    pOffer.appendChild(this.pauseOfferBtn);
    this.pauseOfferClose = el('button', 'slp-offer-close', '&times;');
    this.pauseOfferClose.setAttribute('aria-label', 'Cerrar');
    pOffer.appendChild(this.pauseOfferClose);
    wrap.appendChild(pOffer);
    this.pauseOffer = pOffer;

    // Overlay de exit intent
    var eOffer = el('div', 'slp-cover slp-offer slp-hidden');
    if (cfg.thumbExit) { eOffer.style.backgroundImage = cssUrl(cfg.thumbExit); }
    eOffer.appendChild(txt(el('div', 'slp-offer-title'), cfg.exitTitle));
    if (cfg.exitSub) { eOffer.appendChild(txt(el('div', 'slp-offer-sub'), cfg.exitSub)); }
    var exitLabel = cfg.exitBtn || (isNaN(cfg.ctaTime) ? 'Seguir viendo' : cfg.ctaText);
    this.exitOfferBtn = txt(el('button', 'slp-btn'), exitLabel);
    eOffer.appendChild(this.exitOfferBtn);
    this.exitOfferClose = el('button', 'slp-offer-close', '&times;');
    this.exitOfferClose.setAttribute('aria-label', 'Cerrar');
    eOffer.appendChild(this.exitOfferClose);
    wrap.appendChild(eOffer);
    this.exitOffer = eOffer;

    // Overlay de fin de vídeo (end screen)
    if (this.hasEnd) {
      var endO = el('div', 'slp-cover slp-offer slp-hidden');
      if (cfg.thumbEnd) { endO.style.backgroundImage = cssUrl(cfg.thumbEnd); }
      if (cfg.endTitle) { endO.appendChild(txt(el('div', 'slp-offer-title'), cfg.endTitle)); }
      if (cfg.endSub) { endO.appendChild(txt(el('div', 'slp-offer-sub'), cfg.endSub)); }
      if (cfg.endMode !== 'text') {   // modo "text": mensaje sin botón
        var endLabel = cfg.endBtn || (isNaN(cfg.ctaTime) ? 'Volver a ver' : cfg.ctaText);
        this.endOfferBtn = txt(el('button', 'slp-btn'), endLabel);
        endO.appendChild(this.endOfferBtn);
      }
      this.endOfferClose = el('button', 'slp-offer-close', '&times;');
      this.endOfferClose.setAttribute('aria-label', 'Cerrar');
      endO.appendChild(this.endOfferClose);
      wrap.appendChild(endO);
      this.endOffer = endO;
    }

    // Mini-hooks
    this.hookEl = el('div', 'slp-hook slp-hidden');
    wrap.appendChild(this.hookEl);

    // Barra de progreso
    if (cfg.progress !== 'off') {
      var prog = el('div', 'slp-progress');
      this.progressFill = el('div', 'slp-progress-fill');
      prog.appendChild(this.progressFill);
      wrap.appendChild(prog);
    } else {
      wrap.style.setProperty('--slp-bar', '0px');
    }

    // Controles
    this.buildControls(wrap);

    root.appendChild(wrap);
    this.wrap = wrap;

    // CTA
    if (!isNaN(cfg.ctaTime)) {
      var cta = el('a', 'slp-cta slp-hidden');
      txt(cta, cfg.ctaText);
      cta.href = cfg.ctaLink;
      if (cfg.ctaMode === 'inside') {
        cta.classList.add('slp-cta-inside');
        wrap.appendChild(cta);
      } else {
        root.appendChild(cta);
      }
      this.cta = cta;
    }
  };

  Player.prototype.buildControls = function (wrap) {
    var cfg = this.cfg, self = this;
    var list = (cfg.controls || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!list.length) { return; }
    var bar = el('div', 'slp-controls');

    function btn(icon, cls, label) {
      var b = el('button', 'slp-ctrl' + (cls ? ' ' + cls : ''), icon);
      b.type = 'button';
      if (label) { b.setAttribute('aria-label', label); }
      bar.appendChild(b);
      return b;
    }

    if (list.indexOf('play') !== -1) {
      this.btnPlay = btn(ICONS.pause, '', 'Reproducir o pausar');
      on(this.btnPlay, 'click', function (e) { e.stopPropagation(); self.toggle(); });
    }
    if (list.indexOf('rewind') !== -1) {
      var r = btn(ICONS.rew, '', 'Retroceder ' + cfg.skip + ' segundos');
      on(r, 'click', function (e) { e.stopPropagation(); self.seekBy(-cfg.skip); });
    }
    if (list.indexOf('forward') !== -1) {
      var f = btn(ICONS.fwd, '', 'Avanzar ' + cfg.skip + ' segundos');
      on(f, 'click', function (e) { e.stopPropagation(); self.seekBy(cfg.skip); });
    }
    if (list.indexOf('mute') !== -1) {
      this.btnMute = btn(ICONS.muted, '', 'Activar o silenciar el sonido');
      on(this.btnMute, 'click', function (e) { e.stopPropagation(); self.toggleMute(); });
    }
    if (list.indexOf('time') !== -1) {
      this.timeEl = el('span', 'slp-time', '0:00');
      bar.appendChild(this.timeEl);
    }
    bar.appendChild(el('span', 'slp-spacer'));
    if (list.indexOf('speed') !== -1 && cfg.speeds.length) {
      this.btnSpeed = btn('', 'slp-ctrl-speed', 'Velocidad de reproducción');
      this.btnSpeed.textContent = '1x';
      on(this.btnSpeed, 'click', function (e) { e.stopPropagation(); self.cycleSpeed(); });
    }
    if (list.indexOf('fullscreen') !== -1) {
      var fs = btn(ICONS.full, '', 'Pantalla completa');
      on(fs, 'click', function (e) { e.stopPropagation(); self.fullscreen(); });
    }
    wrap.appendChild(bar);
    this.controlsBar = bar;
  };

  /* ---------- Carga del medio (HLS adaptativo o MP4) ---------- */
  Player.prototype.attachMedia = function () {
    var self = this, v = this.video, src = this.src;
    var isHls = /\.m3u8(\?|#|$)/i.test(src);

    if (isHls) {
      // Safari / iOS reproducen HLS de forma nativa
      if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = src;
        this.mediaReady();
      } else {
        loadHlsJs().then(function (Hls) {
          if (Hls && Hls.isSupported()) {
            var hls = new Hls({
              capLevelToPlayerSize: true,   // limita la calidad al tamaño real del player
              startLevel: -1,               // arranca con estimación automática de ancho de banda
              maxBufferLength: 30,
              backBufferLength: 30
            });
            hls.on(Hls.Events.ERROR, function (evt, data) {
              if (!data.fatal) { return; }
              // Recuperación automática ante errores de red o del decodificador
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) { hls.startLoad(); }
              else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); }
              else {
                try { hls.destroy(); } catch (e) {}
                self.hls = null;
                self.emit('error', { source: 'hls', fatal: true });
                if (self.cfg.srcFallback && !self._triedFallback) {
                  self._triedFallback = true;
                  self.useSrc(self.cfg.srcFallback);
                } else if (window.console && console.warn) {
                  console.warn('[SLPlayer] Error fatal de HLS y sin data-src-fallback definido');
                }
              }
            });
            hls.loadSource(src);
            hls.attachMedia(v);
            self.hls = hls;
            self.mediaReady();
          } else {
            // Navegador sin MSE ni HLS nativo: intento directo
            v.src = src;
            self.mediaReady();
          }
        }).catch(function () {
          // No se pudo cargar hls.js desde ningún CDN
          if (self.cfg.srcFallback) {
            self._triedFallback = true;
            v.src = self.cfg.srcFallback;
          } else {
            v.src = src; // último recurso
          }
          self.emit('error', { source: 'hlsjs_load', fatal: false });
          self.mediaReady();
        });
      }
    } else {
      v.src = src;
      this.mediaReady();
    }
  };

  // Cambia la fuente conservando posición y estado de reproducción
  Player.prototype.useSrc = function (src) {
    var v = this.video, self = this;
    var keep = v.currentTime || 0;
    v.src = src;
    try { v.load(); } catch (e) {}
    if (keep > 1) {
      on(v, 'loadedmetadata', function () { try { v.currentTime = keep; } catch (e2) {} }, { once: true });
    }
    if (this.unlocked) { this.play(); }
    else if (this.cfg.autoplay) {
      v.muted = true;
      try {
        var p = v.play();
        if (p && p.catch) { p.catch(function () { self.showBigPlay(); }); }
      } catch (e3) {}
    }
  };

  Player.prototype.mediaReady = function () {
    var self = this, v = this.video;

    // Posición inicial: si hay resume, arrancamos ya desde el punto guardado
    if (this.hasResume) {
      var seekTo = this.savedPos;
      var doSeek = function () {
        try {
          if (v.duration && seekTo >= v.duration - 5) { seekTo = 0; self.hasResume = false; }
          v.currentTime = seekTo;
        } catch (e) {}
      };
      if (v.readyState >= 1) { doSeek(); }
      else { on(v, 'loadedmetadata', doSeek, { once: true }); }
    }

    if (this.cfg.autoplay) { this.tryAutoplay(); }
    else { this.showBigPlay(); }
  };

  /* ---------- Autoplay silenciado en segundo plano ---------- */
  Player.prototype.tryAutoplay = function () {
    var self = this, v = this.video;
    v.muted = true;
    var p;
    try { p = v.play(); } catch (e) { p = null; }
    if (p && typeof p.then === 'function') {
      p.then(function () {
        self.showSoundOverlay();
        self.emit('autoplay', { muted: true, resume: self.hasResume });
      }).catch(function () {
        // Autoplay bloqueado incluso silenciado (raro): mostramos poster + play
        self.showBigPlay();
      });
    } else {
      // Navegadores antiguos sin promesa: asumimos que arrancó
      setTimeout(function () {
        if (v.paused) { self.showBigPlay(); } else { self.showSoundOverlay(); }
      }, 300);
    }
  };

  Player.prototype.showSoundOverlay = function () {
    if (this.hasResume && this.cfg.resume === 'ask') {
      this.resumeOverlay.classList.remove('slp-hidden');
    } else {
      if (this.hasResume) {
        // Variante de texto para quien vuelve
        txt(this.soundOverlay.querySelector('.slp-sound-title'), this.cfg.resumeTitle);
        txt(this.soundOverlay.querySelector('.slp-sound-sub'), this.cfg.overlaySub);
      }
      this.soundOverlay.classList.remove('slp-hidden');
    }
  };

  Player.prototype.showBigPlay = function () {
    this.soundOverlay.classList.add('slp-hidden');
    this.bigPlay.classList.remove('slp-hidden');
    if (!this._bigShown) {
      this._bigShown = true;
      this.emit('bigplay_shown', { resume: this.hasResume });
    }
  };

  /* ----------------------------------------------------------------
   * Activación del sonido (primer clic del usuario)
   *  - Primera visita  -> reinicia desde el segundo 0 con sonido
   *  - Visita de vuelta -> continúa desde el punto guardado
   * ---------------------------------------------------------------- */
  Player.prototype.unlock = function (fromStart) {
    var v = this.video, self = this;
    var restart = fromStart === undefined ? !this.hasResume : fromStart;

    this.soundOverlay.classList.add('slp-hidden');
    this.resumeOverlay.classList.add('slp-hidden');
    this.bigPlay.classList.add('slp-hidden');

    if (restart) {
      try { v.currentTime = 0; } catch (e) {}
    }
    v.muted = false;
    v.removeAttribute('muted');
    v.volume = 1;
    this.unlocked = true;
    store.set(this.k('unlocked'), '1');
    this.applySpeed();

    // Evita que el evento nativo 'play' duplique el emit de abajo
    this._skipPlayEvt = true;
    var p;
    try { p = v.play(); } catch (e2) { p = null; }
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        // Si desbloquear el audio falla, reintenta silenciado para no congelar la VSL
        v.muted = true;
        try { v.play(); } catch (e3) {}
      });
    }
    setTimeout(function () { self._skipPlayEvt = false; }, 400);

    this.updateMuteIcon();
    this.emit('unmute', { restarted: restart, at: v.currentTime });
    this.emit(restart ? 'restart' : 'resume', { at: v.currentTime });
    this.emit('play', { at: v.currentTime, sound: true });
  };

  /* ---------- Controles básicos ---------- */
  Player.prototype.toggle = function () {
    var v = this.video;
    if (v.paused) { this.play(); } else { this.pause(true); }
  };
  Player.prototype.play = function () {
    this.pausedVeil.classList.add('slp-hidden');
    this.pauseOffer.classList.add('slp-hidden');
    this.exitOffer.classList.add('slp-hidden');
    if (this.endOffer) { this.endOffer.classList.add('slp-hidden'); }
    try { var p = this.video.play(); if (p && p.catch) { p.catch(function () {}); } } catch (e) {}
  };
  Player.prototype.pause = function (byUser) {
    this._userPause = !!byUser;
    try { this.video.pause(); } catch (e) {}
  };
  Player.prototype.seekBy = function (delta) {
    var v = this.video;
    try { v.currentTime = clamp((v.currentTime || 0) + delta, 0, (v.duration || 1e9) - 0.25); } catch (e) {}
  };
  Player.prototype.toggleMute = function () {
    var v = this.video;
    if (!this.unlocked) { this.unlock(); return; }
    v.muted = !v.muted;
    this.updateMuteIcon();
  };
  Player.prototype.updateMuteIcon = function () {
    if (this.btnMute) { this.btnMute.innerHTML = this.video.muted ? ICONS.muted : ICONS.sound; }
    if (this.btnPlay) { this.btnPlay.innerHTML = this.video.paused ? ICONS.play : ICONS.pause; }
  };
  Player.prototype.applySpeed = function () {
    var rate = this.userSpeedIdx >= 0 ? this.cfg.speeds[this.userSpeedIdx] : this.cfg.turbo;
    try { this.video.playbackRate = rate; } catch (e) {}
    if (this.btnSpeed) { this.btnSpeed.textContent = (Math.round(rate * 100) / 100) + 'x'; }
  };
  Player.prototype.cycleSpeed = function () {
    this.userSpeedIdx = (this.userSpeedIdx + 1) % this.cfg.speeds.length;
    this.applySpeed();
    this.emit('speed', { rate: this.video.playbackRate });
  };
  Player.prototype.setSpeed = function (rate) {
    this.userSpeedIdx = -1;
    this.cfg.turbo = rate;
    this.applySpeed();
  };
  Player.prototype.fullscreen = function () {
    var w = this.wrap, v = this.video;
    var fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
      return;
    }
    if (w.requestFullscreen) { w.requestFullscreen(); }
    else if (w.webkitRequestFullscreen) { w.webkitRequestFullscreen(); }
    else if (v.webkitEnterFullscreen) { v.webkitEnterFullscreen(); } // iPhone
  };

  /* ---------- Eventos y lógica de reproducción ---------- */
  Player.prototype.bind = function () {
    var self = this, v = this.video, cfg = this.cfg;

    function keyActivate(fn) {
      return function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.keyCode === 13 || e.keyCode === 32) { e.preventDefault(); fn(); }
      };
    }

    // Clic en el overlay de sonido -> activa audio (reinicia si es primera visita)
    on(this.soundOverlay, 'click', function () { self.unlock(); });
    on(this.soundOverlay, 'keydown', keyActivate(function () { self.unlock(); }));

    // Overlay "ask": continuar o empezar de nuevo
    on(this.resumeContBtn, 'click', function (e) { e.stopPropagation(); self.unlock(false); });
    on(this.resumeRestartBtn, 'click', function (e) { e.stopPropagation(); self.unlock(true); });

    // Botón grande de play (autoplay bloqueado)
    function bigPlayAction() {
      if (self.hasResume && cfg.resume === 'ask') {
        self.bigPlay.classList.add('slp-hidden');
        self.resumeOverlay.classList.remove('slp-hidden');
      } else {
        self.unlock(!self.hasResume);
      }
    }
    on(this.bigPlay, 'click', bigPlayAction);
    on(this.bigPlay, 'keydown', keyActivate(bigPlayAction));

    // Clic sobre el vídeo: pausa/reanuda (solo cuando el sonido ya está activo)
    on(v, 'click', function () {
      if (!self.unlocked) { self.unlock(); return; }
      self.toggle();
    });
    on(this.pausedVeil, 'click', function () { self.play(); });

    // Overlay recovery de pausa
    on(this.pauseOfferBtn, 'click', function (e) { e.stopPropagation(); self.play(); });
    on(this.pauseOfferClose, 'click', function (e) { e.stopPropagation(); self.pauseOffer.classList.add('slp-hidden'); self.pausedVeil.classList.remove('slp-hidden'); });

    // Overlay de exit intent
    on(this.exitOfferBtn, 'click', function (e) {
      e.stopPropagation();
      if (cfg.exitBtn || isNaN(cfg.ctaTime)) { self.play(); }
      else { self.emit('cta_click', { from: 'exit' }); self.flushTrack(); window.location.href = cfg.ctaLink; }
    });
    on(this.exitOfferClose, 'click', function (e) { e.stopPropagation(); self.play(); });

    // Overlay de fin de vídeo
    if (this.endOffer) {
      if (this.endOfferBtn) {
        var endLink = cfg.endLink || (isNaN(cfg.ctaTime) ? '' : cfg.ctaLink);
        on(this.endOfferBtn, 'click', function (e) {
          e.stopPropagation();
          if (endLink && endLink !== '#') {
            self.emit('cta_click', { from: 'end' });
            self.flushTrack();
            window.location.href = endLink;
          } else {
            self.endOffer.classList.add('slp-hidden');
            try { v.currentTime = 0; } catch (err) {}
            self.emit('replay', {});
            self.play();
          }
        });
      }
      on(this.endOfferClose, 'click', function (e) { e.stopPropagation(); self.endOffer.classList.add('slp-hidden'); });
    }

    // CTA
    if (this.cta) {
      on(this.cta, 'click', function () { self.emit('cta_click', { from: 'timeline', at: v.currentTime }); self.flushTrack(); });
    }

    // Estado de reproducción
    on(v, 'play', function () {
      if (self.ended) { self.ended = false; }   // re-visionado tras terminar
      self.pausedVeil.classList.add('slp-hidden');
      if (self.endOffer) { self.endOffer.classList.add('slp-hidden'); }
      self.updateMuteIcon();
      if (!self.unlocked) { return; }
      if (self._skipPlayEvt) { self._skipPlayEvt = false; return; }  // ya emitido en unlock()
      self.emit('play', { at: v.currentTime });
    });
    on(v, 'pause', function () {
      self.updateMuteIcon();
      if (!self.unlocked || self.ended) { return; }
      self.savePos();
      // Pausa del usuario después del pitch -> overlay de recuperación
      var exitVisible = !self.exitOffer.classList.contains('slp-hidden');
      if (self._userPause && !exitVisible) {
        if (!isNaN(cfg.pauseOffer) && v.currentTime >= cfg.pauseOffer) {
          self.pauseOffer.classList.remove('slp-hidden');
        } else {
          self.pausedVeil.classList.remove('slp-hidden');
        }
      }
      self._userPause = false;
      self.emit('pause', { at: v.currentTime });
    });
    on(v, 'ended', function () {
      self.ended = true;
      store.del(self.k('pos'));            // la próxima visita empieza de cero
      self.pausedVeil.classList.add('slp-hidden');
      self.pauseOffer.classList.add('slp-hidden');
      if (self.endOffer) { self.endOffer.classList.remove('slp-hidden'); }
      self.emit('ended', {});
      self.flushTrack();
    });
    on(v, 'waiting', function () { self.spinner.classList.remove('slp-hidden'); });
    on(v, 'playing', function () { self.spinner.classList.add('slp-hidden'); });
    on(v, 'error', function () {
      if (self.hls) { return; }            // hls.js gestiona sus propios errores
      var code = v.error ? v.error.code : 0;
      if (cfg.srcFallback && !self._triedFallback) {
        self._triedFallback = true;
        self.emit('error', { source: 'video', code: code, fallback: true });
        self.useSrc(cfg.srcFallback);
      } else {
        self.emit('error', { source: 'video', code: code, fallback: false });
        self.spinner.classList.add('slp-hidden');
      }
    });
    on(v, 'ratechange', function () {
      // Mantiene la velocidad configurada si algo externo la resetea
      var want = self.userSpeedIdx >= 0 ? cfg.speeds[self.userSpeedIdx] : cfg.turbo;
      if (Math.abs(v.playbackRate - want) > 0.01 && v.playbackRate === 1 && want !== 1) { self.applySpeed(); }
    });

    // Progreso: guardado de posición, CTA, hooks, sync externo, milestones
    this._saveThrottled = throttle(function () { self.savePos(); }, 2000);
    on(v, 'timeupdate', function () { self.onTime(); });

    // Guardar posición y vaciar el beacon al salir de la página o cambiar de pestaña
    this.gon(document, 'visibilitychange', function () { if (document.hidden) { self.savePos(); self.flushTrack(); } });
    this.gon(window, 'pagehide', function () { self.savePos(); self.flushTrack(); });
    this.gon(window, 'beforeunload', function () { self.savePos(); self.flushTrack(); });

    // Exit intent (escritorio): el ratón sale por la parte superior
    if (cfg.exit) {
      this.gon(document, 'mouseout', function (e) {
        if (self.exitShown || self.ended || !self.unlocked) { return; }
        if (e.relatedTarget || e.toElement) { return; }
        if (e.clientY > 10) { return; }
        if (v.currentTime < cfg.exitAfter) { return; }
        self.showExitOffer(false);
      });
    }

    // Exit intent (móvil): al volver a la pestaña tras haberla dejado
    if (cfg.exitMobile) {
      this.gon(document, 'visibilitychange', function () {
        if (document.visibilityState !== 'visible') { return; }
        if (self.exitShown || self.ended || !self.unlocked) { return; }
        if (v.currentTime < cfg.exitAfter) { return; }
        self.showExitOffer(true);
      });
    }

    // Heartbeat para la curva de retención (no pasa por emit: sin píxeles)
    if (cfg.trackUrl) {
      this._hbTimer = setInterval(function () {
        if (v.paused || self.ended) { return; }
        if (!self.counts()) { return; }
        self.track('tick', {});
      }, Math.round(cfg.heartbeat * 1000));
    }

    // Mostrar/ocultar controles
    var uiTimer = null;
    var showUi = function () {
      self.wrap.classList.add('slp-ui');
      if (uiTimer) { clearTimeout(uiTimer); }
      uiTimer = setTimeout(function () {
        if (!v.paused) { self.wrap.classList.remove('slp-ui'); }
      }, 2600);
    };
    on(this.wrap, 'mousemove', showUi);
    on(this.wrap, 'touchstart', showUi, { passive: true });
    on(v, 'pause', function () { self.wrap.classList.add('slp-ui'); });

    // Aplica turbo desde el inicio (también durante la fase silenciada)
    this.applySpeed();

    // Elementos externos sincronizados ya vistos en visitas anteriores
    this.syncExternal(this.maxWatched, true);

    // CTA ya alcanzado en una visita anterior -> visible desde el inicio
    if (this.cta && !isNaN(cfg.ctaTime) && this.maxWatched >= cfg.ctaTime) { this.showCta(true); }

    // Impresión: el player está montado (denominador del play rate)
    this.emit('impression', { resume: this.hasResume, autoplay: cfg.autoplay });
  };

  Player.prototype.showExitOffer = function (mobile) {
    this.exitShown = true;
    this.pause(false);
    this.pausedVeil.classList.add('slp-hidden');
    this.pauseOffer.classList.add('slp-hidden');
    this.exitOffer.classList.remove('slp-hidden');
    this.emit('exit_shown', { at: this.video.currentTime, mobile: !!mobile });
  };

  /* ---------- Tick de tiempo ---------- */
  Player.prototype.onTime = function () {
    var v = this.video, cfg = this.cfg, t = v.currentTime || 0, dur = v.duration || 0;

    // Barra de progreso y tiempo: siempre visibles (también en fase silenciada,
    // el movimiento tras el overlay refuerza el "tu vídeo ya ha comenzado")
    if (this.progressFill && dur > 0) {
      var p = clamp(t / dur, 0, 1);
      var shown = cfg.progress === 'smart' ? 1 - Math.pow(1 - p, cfg.progressCurve) : p;
      this.progressFill.style.width = (shown * 100).toFixed(2) + '%';
    }
    if (this.timeEl) { this.timeEl.textContent = fmtTime(t) + (dur ? ' / ' + fmtTime(dur) : ''); }

    // A partir de aquí solo cuenta el visionado real (v1.1): la fase muda no
    // avanza CTA, milestones, hooks, resume ni secciones sincronizadas.
    if (!this.counts()) { return; }

    this._saveThrottled();
    if (t > this.maxWatched) {
      this.maxWatched = t;
      // max se guarda junto con pos en savePos (throttled)
    }

    // CTA sincronizado
    if (this.cta && !this.ctaShown && !isNaN(cfg.ctaTime) && t >= cfg.ctaTime) { this.showCta(false); }

    // Mini-hooks
    this.checkHooks(t);

    // Sincronización de elementos externos de la página
    this.syncExternal(this.maxWatched, false);

    // Milestones de retención (25/50/75/95)
    if (dur > 0) {
      var pcts = [25, 50, 75, 95];
      for (var i = 0; i < pcts.length; i++) {
        var pc = pcts[i];
        if (!this.milestones[pc] && (t / dur) * 100 >= pc) {
          this.milestones[pc] = true;
          this.emit('milestone', { pct: pc, at: t });
        }
      }
    }
  };

  Player.prototype.showCta = function (immediate) {
    if (!this.cta || this.ctaShown) { return; }
    this.ctaShown = true;
    this.cta.classList.remove('slp-hidden');
    this.emit('cta_view', { immediate: !!immediate });
  };

  Player.prototype.checkHooks = function (t) {
    var hooks = this.cfg.hooks;
    if (!hooks || !hooks.length) { return; }
    var active = null;
    for (var i = 0; i < hooks.length; i++) {
      var h = hooks[i];
      var start = parseTime(h.t), dur = parseFloat(h.d || 6);
      if (t >= start && t <= start + dur) { active = h; break; }
    }
    if (active) {
      if (this._hookActive !== active) {
        this._hookActive = active;
        this.hookEl.innerHTML = '';
        if (active.img) {
          var im = document.createElement('img');
          im.src = String(active.img);
          im.alt = '';
          this.hookEl.appendChild(im);
        }
        if (active.text) { this.hookEl.appendChild(txt(el('div', 'slp-hook-text'), active.text)); }
        this.hookEl.classList.remove('slp-hidden');
        // reflow para relanzar la transición
        void this.hookEl.offsetWidth;
        this.hookEl.classList.add('slp-show');
      }
    } else if (this._hookActive) {
      this._hookActive = null;
      this.hookEl.classList.remove('slp-show');
      var hEl = this.hookEl;
      setTimeout(function () { if (!hEl.classList.contains('slp-show')) { hEl.classList.add('slp-hidden'); } }, 350);
    }
  };

  /* ----------------------------------------------------------------
   * Sincronización de elementos externos de la página:
   *   <div style="display:none" data-slp-show="12:30">...</div>  se muestra al llegar ahí
   *   <div data-slp-hide="15:00">...</div>                       se oculta al llegar ahí
   * Con data-slp-vid="xxx" se vincula a un player concreto.
   * El estado persiste entre visitas gracias a maxWatched.
   * La lista de nodos se cachea y se rescanea como mucho cada 5 s.
   * ---------------------------------------------------------------- */
  Player.prototype.getSyncNodes = function () {
    var now = Date.now();
    if (!this._syncNodes || now - (this._syncScan || 0) > 5000) {
      this._syncNodes = document.querySelectorAll('[data-slp-show],[data-slp-hide]');
      this._syncScan = now;
    }
    return this._syncNodes;
  };

  Player.prototype.syncExternal = function (t, isInit) {
    var self = this;
    var nodes = this.getSyncNodes();
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var boundVid = n.getAttribute('data-slp-vid');
      if (boundVid && boundVid !== this.vid) { continue; }
      var showAt = parseTime(n.getAttribute('data-slp-show'));
      var hideAt = parseTime(n.getAttribute('data-slp-hide'));
      if (!isNaN(showAt)) {
        if (t >= showAt && n.style.display === 'none') {
          n.style.display = n.getAttribute('data-slp-display') || '';
          if (!isInit) { self.emit('element_shown', { at: showAt }); }
        } else if (t < showAt && !n.__slpInit) {
          n.__slpInit = true;
          n.style.display = 'none';
        }
      }
      if (!isNaN(hideAt) && t >= hideAt && n.style.display !== 'none') {
        n.style.display = 'none';
      }
    }
  };

  /* ---------- Persistencia de la posición ---------- */
  Player.prototype.savePos = function () {
    var v = this.video;
    if (!v || this.ended) { return; }
    if (!this.counts()) { return; }        // la fase muda no mueve el resume (v1.1)
    var t = v.currentTime || 0;
    if (t < 1) { return; }
    store.set(this.k('pos'), t.toFixed(2));
    store.set(this.k('max'), Math.max(this.maxWatched, t).toFixed(2));
  };

  /* ---------- API pública de instancia ---------- */
  Player.prototype.getTime = function () { return this.video.currentTime || 0; };
  Player.prototype.seek = function (t) { try { this.video.currentTime = parseTime(t) || 0; } catch (e) {} };
  Player.prototype.reset = function () {
    store.del(this.k('pos')); store.del(this.k('max')); store.del(this.k('unlocked'));
  };
  Player.prototype.destroy = function () {
    this.flushTrack();
    if (this._hbTimer) { clearInterval(this._hbTimer); this._hbTimer = null; }
    if (this._trackTimer) { clearTimeout(this._trackTimer); this._trackTimer = null; }
    for (var i = 0; i < this._globals.length; i++) {
      var g = this._globals[i];
      try { g[0].removeEventListener(g[1], g[2], g[3]); } catch (e) {}
    }
    this._globals = [];
    if (this.hls) { try { this.hls.destroy(); } catch (e2) {} this.hls = null; }
    var idx = INSTANCES.indexOf(this);
    if (idx !== -1) { INSTANCES.splice(idx, 1); }
    this.root.innerHTML = '';
    this.root.__slp = null;
  };

  /* ============================================================
   * Embed dinámico: data-config carga la configuración remota
   * ============================================================ */
  function getJSON(url, cb) {
    try {
      var x = new XMLHttpRequest();
      x.open('GET', url, true);
      x.onreadystatechange = function () {
        if (x.readyState !== 4) { return; }
        if (x.status >= 200 && x.status < 300) {
          try { cb(null, JSON.parse(x.responseText)); } catch (e) { cb(e); }
        } else { cb(new Error('HTTP ' + x.status)); }
      };
      x.send();
    } catch (e2) { cb(e2); }
  }

  function toDataAttr(key) {
    return 'data-' + key.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); });
  }

  // Asignación determinista de variante: el mismo visitante ve siempre la misma
  function pickVariant(uid, test) {
    var vs = (test && test.variants) || [];
    if (!vs.length) { return null; }
    var total = 0, i;
    for (i = 0; i < vs.length; i++) { total += vs[i].weight || 1; }
    var s = String(uid) + ':' + String(test.id), h = 0;
    for (i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    var x = ((Math.abs(h) % 10000) / 10000) * total;
    for (i = 0; i < vs.length; i++) {
      x -= vs[i].weight || 1;
      if (x <= 0) { return vs[i]; }
    }
    return vs[vs.length - 1];
  }

  function initNode(node) {
    if (node.__slp) { return node.__slp; }
    var d = node.dataset || {};
    if (d.config && !d.src) {
      if (node.__slpLoading) { return null; }
      node.__slpLoading = true;
      getJSON(d.config, function (err, payload) {
        node.__slpLoading = false;
        if (err || !payload || !payload.config) {
          if (window.console && console.warn) {
            console.warn('[SLPlayer] No se pudo cargar data-config: ' + (err ? err.message : 'respuesta vacía'));
          }
          return;
        }
        var cfg = payload.config, k;
        var variant = payload.test ? pickVariant(getUid(), payload.test) : null;
        if (variant && variant.patch) {
          for (k in variant.patch) {
            if (Object.prototype.hasOwnProperty.call(variant.patch, k)) { cfg[k] = variant.patch[k]; }
          }
        }
        for (k in cfg) {
          if (Object.prototype.hasOwnProperty.call(cfg, k) && cfg[k] !== null && cfg[k] !== undefined) {
            node.setAttribute(toDataAttr(k), String(cfg[k]));
          }
        }
        if (!cfg.vid && payload.key) { node.setAttribute('data-vid', String(payload.key)); }
        node.__slpVariant = variant ? variant.id : null;
        new Player(node);
      });
      return null;
    }
    return new Player(node);
  }

  /* ============================================================
   * Auto-inicialización y API global
   * ============================================================ */
  function scan(ctx) {
    var nodes = (ctx || document).querySelectorAll('.slp-player,[data-slp]');
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var p = initNode(nodes[i]);
      if (p) { out.push(p); }
    }
    return out;
  }

  window.SLPlayer = {
    version: VERSION,
    create: function (elOrSel, options) {
      var node = typeof elOrSel === 'string' ? document.querySelector(elOrSel) : elOrSel;
      if (!node) { return null; }
      // Re-crear con opciones nuevas sobre un nodo ya inicializado
      if (node.__slp && options) { node.__slp.destroy(); }
      if (options) {
        for (var key in options) {
          if (Object.prototype.hasOwnProperty.call(options, key)) {
            node.setAttribute('data-' + key.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); }), options[key]);
          }
        }
      }
      return new Player(node);
    },
    get: function (elOrSel) {
      var node = typeof elOrSel === 'string' ? document.querySelector(elOrSel) : elOrSel;
      return node ? node.__slp || null : null;
    },
    scan: scan,
    // GDPR: llama a SLPlayer.consent(true) desde tu banner/CMP.
    // Con data-consent="1", píxeles y beacon esperan a esta llamada.
    consent: function (granted) {
      consentGranted = granted !== false;
      if (consentGranted) {
        store.set('slp:consent', '1');
        for (var i = 0; i < INSTANCES.length; i++) { INSTANCES[i].flushTrack(); }
      } else {
        store.del('slp:consent');
      }
    }
  };

  if (document.readyState === 'loading') {
    on(document, 'DOMContentLoaded', function () { scan(); });
  } else {
    scan();
  }
})();
