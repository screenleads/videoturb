'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

const SECTIONS = [
  { id: 'apariencia', label: '🎨 Apariencia' },
  { id: 'reproduccion', label: '▶ Reproducción' },
  { id: 'cta', label: '💰 CTA' },
  { id: 'hooks', label: '⚡ Mini-hooks' },
  { id: 'rescates', label: '🛟 Rescates' },
  { id: 'fin', label: '🏁 Fin del vídeo' },
  { id: 'ajustes', label: '⚙ Ajustes' }
];

const CONTROL_OPTS = [
  ['play', 'Play/Pausa'], ['mute', 'Sonido'], ['speed', 'Velocidad'],
  ['rewind', '−10 s'], ['forward', '+10 s'], ['time', 'Tiempo'], ['fullscreen', 'Pantalla completa']
];

function fmtTime(s) {
  s = Math.max(0, Math.round(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function parseMMSS(s) {
  const m = String(s || '').trim().match(/^(\d+):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = parseFloat(s);
  return isFinite(n) ? n : null;
}

/* ---------- Componentes de formulario ---------- */
function F({ label, hint, children }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {hint ? <small className="hint">{hint}</small> : null}
    </div>
  );
}
function Txt({ label, hint, value, onChange, placeholder }) {
  return (
    <F label={label} hint={hint}>
      <input type="text" value={value || ''} placeholder={placeholder || ''}
             onChange={(e) => onChange(e.target.value)} />
    </F>
  );
}
function Sel({ label, hint, value, onChange, options }) {
  return (
    <F label={label} hint={hint}>
      <select value={value || options[0][0]} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </F>
  );
}
function Color({ label, hint, value, onChange, def }) {
  return (
    <F label={label} hint={hint}>
      <input type="color" value={value || def}
             style={{ width: 52, height: 34, padding: 2, background: 'none', border: '1px solid var(--border)', borderRadius: 8, cursor: 'pointer' }}
             onChange={(e) => onChange(e.target.value)} />
    </F>
  );
}
function Sw({ label, hint, checked, onChange }) {
  return (
    <label className="sw-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="sw-track"><span className="sw-thumb" /></span>
      <span className="sw-text"><b>{label}</b>{hint ? <small>{hint}</small> : null}</span>
    </label>
  );
}

export default function PlayerEditorPage() {
  const { key } = useParams();
  const supabase = useMemo(() => supabaseBrowser(), []);
  const [player, setPlayer] = useState(null);
  const [video, setVideo] = useState(null);
  const [cfg, setCfg] = useState({});
  const [hookRows, setHookRows] = useState([]);
  const [name, setName] = useState('');
  const [domainList, setDomainList] = useState([]);
  const [domainInput, setDomainInput] = useState('');
  const [pitch, setPitch] = useState('');
  const [section, setSection] = useState('apariencia');
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const [playerJsReady, setPlayerJsReady] = useState(false);
  const previewRef = useRef(null);
  const loadedRef = useRef(false);

  /* ---------- Carga ---------- */
  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from('players')
        .select('*, videos(id, title, hls_url, mp4_url, thumb_url, status, duration_s, campaigns(name))')
        .eq('player_key', key)
        .maybeSingle();
      if (error || !data) { setMsg({ type: 'error', text: 'Player no encontrado' }); return; }
      setPlayer(data);
      setVideo(data.videos);
      const c = { ...(data.config || {}) };
      // Hooks al editor visual
      try {
        const hs = c.hooks ? JSON.parse(c.hooks) : [];
        setHookRows(hs.map((h) => ({ t: String(h.t ?? ''), text: h.text || '', d: h.d != null ? String(h.d) : '', img: h.img || '' })));
      } catch { setHookRows([]); }
      delete c.hooks;
      setCfg(c);
      setName(data.name || '');
      setDomainList(data.allowed_domains || []);
      setPitch(data.pitch_time_s != null ? fmtTime(data.pitch_time_s) : '');
      loadedRef.current = true;
    })();
  }, [key]); // eslint-disable-line

  // Player JS para la vista previa (con confirmación de carga)
  useEffect(() => {
    if (window.SLPlayer) { setPlayerJsReady(true); return; }
    const s = document.createElement('script');
    s.src = '/slplayer.js';
    s.onload = () => setPlayerJsReady(true);
    s.onerror = () => setMsg({ type: 'error', text: 'No se pudo cargar /slplayer.js para la vista previa' });
    document.head.appendChild(s);
  }, []);

  function set(k, v) { setCfg((c) => ({ ...c, [k]: v })); }

  const buildHooksJson = useCallback(() => {
    const hs = hookRows
      .filter((r) => String(r.t).trim() && (r.text.trim() || r.img.trim()))
      .map((r) => ({
        t: String(r.t).trim(),
        text: r.text.trim() || undefined,
        d: r.d.trim() ? parseFloat(r.d) : undefined,
        img: r.img.trim() || undefined
      }));
    return hs.length ? JSON.stringify(hs) : '';
  }, [hookRows]);

  const cleanConfig = useCallback(() => {
    const out = {};
    for (const k in cfg) {
      const v = cfg[k];
      if (v === '' || v === null || v === undefined) continue;
      out[k] = String(v);
    }
    const hooks = buildHooksJson();
    if (hooks) out.hooks = hooks;
    return out;
  }, [cfg, buildHooksJson]);

  /* ---------- Vista previa en vivo (auto, con debounce) ---------- */
  const buildPreview = useCallback(() => {
    if (!playerJsReady || !window.SLPlayer || !previewRef.current) return;
    if (!video?.hls_url) return;
    try {
      const node = previewRef.current;
      const inst = window.SLPlayer.get(node);
      if (inst) inst.destroy();
      Array.from(node.attributes)
        .filter((a) => a.name.startsWith('data-'))
        .forEach((a) => node.removeAttribute(a.name));
      const opts = { ...cleanConfig(), src: video.hls_url, vid: 'preview-' + key };
      if (video.mp4_url && !opts.srcFallback) opts.srcFallback = video.mp4_url;
      if (video.thumb_url && !opts.thumb) opts.thumb = video.thumb_url;
      window.SLPlayer.create(node, opts);
    } catch (e) {
      setMsg({ type: 'error', text: 'Vista previa: ' + e.message });
    }
  }, [playerJsReady, video, cleanConfig, key]);

  useEffect(() => {
    if (!loadedRef.current || !playerJsReady || !video) return;
    const t = setTimeout(buildPreview, 700);
    return () => clearTimeout(t);
  }, [cfg, hookRows, playerJsReady, video, buildPreview]);

  useEffect(() => () => {
    try {
      const inst = window.SLPlayer && previewRef.current && window.SLPlayer.get(previewRef.current);
      if (inst) inst.destroy();
    } catch {}
  }, []);

  /* ---------- Guardar ---------- */
  async function save() {
    setSaving(true);
    const patch = {
      name: name.trim() || 'Player',
      config: cleanConfig(),
      allowed_domains: domainList,
      pitch_time_s: pitch.trim() ? parseMMSS(pitch) : null
    };
    const { error } = await supabase.from('players').update(patch).eq('player_key', key);
    setSaving(false);
    if (error) { setMsg({ type: 'error', text: error.message }); return; }
    setMsg({ type: 'ok', text: '✅ Guardado — tus landings lo sirven en ~60 s, sin tocarlas' });
  }

  const snippet = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return [
      `<div class="slp-player" data-config="${window.location.origin}/api/p/${key}"></div>`,
      '<script src="https://TU-CDN.com/slplayer.js" async><' + '/script>'
    ].join('\n');
  }, [key]);

  async function copySnippet() {
    try { await navigator.clipboard.writeText(snippet); setMsg({ type: 'ok', text: 'Embed copiado' }); }
    catch { setMsg({ type: 'error', text: 'No se pudo copiar' }); }
  }

  if (!player) {
    return (
      <>
        <div className="page-head"><div><h1>Editor de player</h1></div></div>
        {msg ? <div className="msg msg-error">{msg.text}</div> : <div className="empty">Cargando…</div>}
      </>
    );
  }

  const controls = (cfg.controls ?? 'play,mute').split(',').map((s) => s.trim()).filter(Boolean);
  function toggleControl(c, on) {
    const next = on ? [...controls, c] : controls.filter((x) => x !== c);
    const ordered = CONTROL_OPTS.map(([v]) => v).filter((v) => next.includes(v));
    set('controls', ordered.join(','));
  }

  const ctaOn = cfg.ctaOff !== '1';
  const hooksOn = cfg.hooksOff !== '1';
  const endFields = !!(cfg.endTitle || cfg.endSub || cfg.endBtn || cfg.endLink || cfg.thumbEnd);
  const endMode = cfg.endMode || (endFields ? 'cta' : 'off');

  /* ---------- Dominios permitidos (chips) ---------- */
  function addDomain() {
    const d = domainInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!d) return;
    if (!domainList.includes(d)) setDomainList([...domainList, d]);
    setDomainInput('');
  }

  /* ---------- Probar eventos al instante en la vista previa ---------- */
  function withInst(fn) {
    const p = window.SLPlayer && previewRef.current ? window.SLPlayer.get(previewRef.current) : null;
    if (!p) { setMsg({ type: 'error', text: 'La vista previa aún no está lista' }); return; }
    fn(p);
  }
  const testUnlock = () => withInst((p) => p.unlock());
  const testCta = () => withInst((p) => {
    if (!p.unlocked) p.unlock(false);
    const s = parseMMSS(cfg.ctaTime);
    if (s != null) p.seek(Math.max(0, s - 2));
  });
  const testHook = () => withInst((p) => {
    if (!p.unlocked) p.unlock(false);
    const s = parseMMSS(hookRows[0]?.t);
    if (s != null) p.seek(Math.max(0, s - 0.5));
  });
  const testPause = () => withInst((p) => {
    if (!p.unlocked) p.unlock(false);
    const s = parseMMSS(cfg.pauseOffer) ?? parseMMSS(cfg.ctaTime) ?? 5;
    p.seek(s + 1);
    setTimeout(() => p.pause(true), 400);
  });
  const testExit = () => withInst((p) => {
    if (!p.unlocked) p.unlock(false);
    p.showExitOffer(false);
  });
  const testEnd = () => withInst((p) => {
    if (!p.unlocked) p.unlock(false);
    if (video?.duration_s) p.seek(Math.max(0, video.duration_s - 1));
  });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{video?.title || 'Vídeo'}</h1>
          <div className="sub">
            {video?.campaigns?.name ? <>📁 {video.campaigns.name} · </> : null}
            Player <code>{key}</code> — todo lo que cambies se ve al momento en la vista previa; al guardar, llega a tus landings solo
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link className="btn" href="/videos">← Vídeos</Link>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? 'Guardando…' : '💾 Guardar cambios'}
          </button>
        </div>
      </div>

      {msg ? <div className={'msg ' + (msg.type === 'error' ? 'msg-error' : 'msg-ok')}>{msg.text}</div> : null}

      <div className="ed-grid">
        {/* ================= Columna de edición ================= */}
        <div>
          <div className="an-tabs">
            {SECTIONS.map((s) => (
              <button key={s.id} className={section === s.id ? 'active' : ''} onClick={() => setSection(s.id)}>
                {s.label}
              </button>
            ))}
          </div>

          {section === 'apariencia' && (
            <div className="card">
              <h2>Apariencia</h2>
              <p className="ed-section-desc">Lo primero que ve el visitante: el titular sobre el vídeo y el aspecto del player.</p>
              <Txt label="Headline (titular sobre el vídeo)" value={cfg.headline} onChange={(v) => set('headline', v)}
                   placeholder="Descubre cómo…" hint="Un buen titular sube el play rate. Déjalo vacío para no mostrar nada." />
              <div className="form-row">
                <Color label="Color de acento" def="#2ecc71" value={cfg.color} onChange={(v) => set('color', v)}
                       hint="Barra de progreso, ecualizador y botones." />
                <Sel label="Formato del vídeo" value={cfg.aspect} onChange={(v) => set('aspect', v === '16:9' ? '' : v)}
                     options={[['16:9', '16:9 — horizontal'], ['9:16', '9:16 — vertical'], ['1:1', '1:1 — cuadrado'], ['4:3', '4:3 — clásico']]} />
              </div>
              <Txt label="Miniatura personalizada (URL)" value={cfg.thumb} onChange={(v) => set('thumb', v)}
                   placeholder="(vacía = usa la de Bunny)" />
              <Txt label="Overlay de sonido — título" value={cfg.overlayTitle} onChange={(v) => set('overlayTitle', v)}
                   placeholder="Tu vídeo ya ha comenzado" />
              <Txt label="Overlay de sonido — subtítulo" value={cfg.overlaySub} onChange={(v) => set('overlaySub', v)}
                   placeholder="Haz clic para activar el sonido"
                   hint="Es el mensaje que convierte la visita en play: el vídeo corre mudo detrás y este texto pide el clic." />
            </div>
          )}

          {section === 'reproduccion' && (
            <div className="card">
              <h2>Reproducción y retención</h2>
              <p className="ed-section-desc">Cómo arranca el vídeo y qué controles dejas a la vista. Menos controles = menos distracción.</p>
              <Sw label="Autoplay silenciado" checked={cfg.autoplay !== '0'}
                  onChange={(on) => set('autoplay', on ? '' : '0')}
                  hint="El vídeo arranca solo, sin sonido, con el overlay pidiendo el clic. Al hacer clic, reinicia desde 0 con audio." />
              <Sw label="Continuar donde lo dejó (resume)" checked={(cfg.resume || 'auto') !== 'off'}
                  onChange={(on) => set('resume', on ? '' : 'off')}
                  hint="Si el visitante vuelve a la página, el vídeo sigue desde su último punto." />
              {(cfg.resume || 'auto') !== 'off' ? (
                <Sel label="Cómo reanudar" value={cfg.resume || 'auto'}
                     onChange={(v) => set('resume', v === 'auto' ? '' : v)}
                     options={[['auto', 'Automático — continúa solo'], ['ask', 'Preguntar — «¿seguir o empezar de nuevo?»']]} />
              ) : null}
              <Sel label="Barra de progreso" value={cfg.progress || 'smart'}
                   onChange={(v) => set('progress', v === 'smart' ? '' : v)}
                   options={[['smart', 'Inteligente — avanza rápido al inicio (el vídeo parece más corto)'], ['real', 'Real'], ['off', 'Oculta']]} />
              <Txt label="Turbo — velocidad base para todos" value={cfg.turbo} onChange={(v) => set('turbo', v)}
                   placeholder="1" hint="1.05–1.1 acorta la VSL sin que se note. 1 = velocidad normal." />
              <F label="Controles visibles" hint="En VSL suele bastar play y sonido: sin barra de salto no pueden adelantar hasta la oferta.">
                <div className="checks-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', marginTop: 4 }}>
                  {CONTROL_OPTS.map(([v, l]) => (
                    <label key={v} className="check" style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
                      <input type="checkbox" checked={controls.includes(v)} onChange={(e) => toggleControl(v, e.target.checked)} /> {l}
                    </label>
                  ))}
                </div>
              </F>
            </div>
          )}

          {section === 'cta' && (
            <div className="card">
              <h2>Botón de compra (CTA)</h2>
              <p className="ed-section-desc">El botón aparece sincronizado con el momento exacto del pitch — no antes. Si el visitante ya lo alcanzó una vez, en visitas siguientes lo ve desde el inicio.</p>
              <Sw label="Mostrar botón CTA" checked={ctaOn} onChange={(on) => set('ctaOff', on ? '' : '1')}
                  hint="Apágalo si esta VSL no vende directamente (captación, pre-venta…). Tus textos se conservan para cuando lo reactives." />
              {ctaOn ? (
                <>
                  <div style={{ height: 8 }} />
                  <div className="form-row">
                    <Txt label="Aparece en el minuto (mm:ss)" value={cfg.ctaTime} onChange={(v) => set('ctaTime', v)}
                         placeholder="12:30" hint="Vacío = sin CTA." />
                    <Sel label="Posición" value={cfg.ctaMode} onChange={(v) => set('ctaMode', v === 'below' ? '' : v)}
                         options={[['below', 'Debajo del player'], ['inside', 'Dentro del vídeo']]} />
                  </div>
                  <Txt label="Texto del botón" value={cfg.ctaText} onChange={(v) => set('ctaText', v)}
                       placeholder="QUIERO ACCEDER AHORA →" />
                  <Txt label="URL del checkout" value={cfg.ctaLink} onChange={(v) => set('ctaLink', v)}
                       placeholder="https://tucheckout.com/oferta" />
                  <Color label="Color del botón" def="#e63946" value={cfg.ctaBg} onChange={(v) => set('ctaBg', v)} />
                </>
              ) : (
                <div className="preview-note">CTA desactivado: no se mostrará ningún botón (los overlays de salida/fin que dependían del CTA pasan a «seguir viendo»).</div>
              )}
            </div>
          )}

          {section === 'hooks' && (
            <div className="card">
              <h2>Mini-hooks</h2>
              <p className="ed-section-desc">Mensajes cortos (o un GIF de cuenta atrás) que aparecen sobre el vídeo en segundos concretos para recuperar la atención justo antes de los momentos clave.</p>
              <Sw label="Mostrar mini-hooks" checked={hooksOn} onChange={(on) => set('hooksOff', on ? '' : '1')}
                  hint="Apágalos sin borrar la lista: se conservan para cuando los reactives." />
              {!hooksOn ? <div className="preview-note">Mini-hooks desactivados.</div> : null}
              <div style={{ height: 8 }} />
              {hooksOn && hookRows.length ? (
                <div className="hook-row hook-head">
                  <span>Segundo</span><span>Texto</span><span>Dura (s)</span><span>Imagen/GIF (URL, opcional)</span><span />
                </div>
              ) : null}
              {hooksOn && hookRows.map((r, i) => (
                <div className="hook-row" key={i}>
                  <input type="text" value={r.t} placeholder="0:30"
                         onChange={(e) => setHookRows(hookRows.map((x, j) => (j === i ? { ...x, t: e.target.value } : x)))} />
                  <input type="text" value={r.text} placeholder="⚠️ Atento a esto…"
                         onChange={(e) => setHookRows(hookRows.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                  <input type="text" value={r.d} placeholder="6"
                         onChange={(e) => setHookRows(hookRows.map((x, j) => (j === i ? { ...x, d: e.target.value } : x)))} />
                  <input type="text" value={r.img} placeholder="https://…gif"
                         onChange={(e) => setHookRows(hookRows.map((x, j) => (j === i ? { ...x, img: e.target.value } : x)))} />
                  <button className="hook-del" title="Quitar"
                          onClick={() => setHookRows(hookRows.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
              {hooksOn ? (
                <button className="btn btn-sm" onClick={() => setHookRows([...hookRows, { t: '', text: '', d: '', img: '' }])}>
                  + Añadir mini-hook
                </button>
              ) : null}
            </div>
          )}

          {section === 'rescates' && (
            <div className="card">
              <h2>Rescates: pausa y salida</h2>
              <p className="ed-section-desc">Cuando alguien pausa después del pitch o intenta irse, un overlay intenta recuperarlo. VTurb estima que esta capa rescata un 10–15 % de conversiones.</p>
              <h2 style={{ marginTop: 10 }}>Al pausar</h2>
              <Txt label="Muestra la oferta si pausa después del segundo…" value={cfg.pauseOffer} onChange={(v) => set('pauseOffer', v)}
                   placeholder="(vacío = mismo momento que el CTA)" />
              <Txt label="Título" value={cfg.pauseTitle} onChange={(v) => set('pauseTitle', v)} placeholder="¡Espera! No pauses ahora…" />
              <Txt label="Subtítulo" value={cfg.pauseSub} onChange={(v) => set('pauseSub', v)} placeholder="Estás a punto de descubrir lo más importante" />
              <div className="form-row">
                <Txt label="Botón" value={cfg.pauseBtn} onChange={(v) => set('pauseBtn', v)} placeholder="Seguir viendo" />
                <Txt label="Imagen de fondo (URL)" value={cfg.thumbPause} onChange={(v) => set('thumbPause', v)} placeholder="(opcional)" />
              </div>
              <h2 style={{ marginTop: 18 }}>Al intentar salir</h2>
              <Sw label="Exit-intent en escritorio" checked={cfg.exit === '1'} onChange={(on) => set('exit', on ? '1' : '')}
                  hint="Se dispara cuando el ratón sale por el borde superior (va a cerrar la pestaña)." />
              <Sw label="Exit-intent en móvil" checked={cfg.exitMobile === '1'} onChange={(on) => set('exitMobile', on ? '1' : '')}
                  hint="Si se va a otra app o pestaña y vuelve, ve el overlay de rescate." />
              <Txt label="Solo si ya ha visto al menos… (segundos)" value={cfg.exitAfter} onChange={(v) => set('exitAfter', v)}
                   placeholder="60" hint="Evita molestar a quien acaba de llegar." />
              <Txt label="Título" value={cfg.exitTitle} onChange={(v) => set('exitTitle', v)} placeholder="¡Espera! No te vayas todavía…" />
              <Txt label="Subtítulo" value={cfg.exitSub} onChange={(v) => set('exitSub', v)} placeholder="Tenemos algo importante que contarte" />
              <div className="form-row">
                <Txt label="Botón (vacío = usa el CTA y lleva al checkout)" value={cfg.exitBtn} onChange={(v) => set('exitBtn', v)} placeholder="" />
                <Txt label="Imagen de fondo (URL)" value={cfg.thumbExit} onChange={(v) => set('thumbExit', v)} placeholder="(opcional)" />
              </div>
            </div>
          )}

          {section === 'fin' && (
            <div className="card">
              <h2>Pantalla final</h2>
              <p className="ed-section-desc">Qué pasa cuando el vídeo termina: nada, un mensaje, o tu última llamada a la acción.</p>
              <Sel label="Al terminar el vídeo" value={endMode} onChange={(v) => set('endMode', v)}
                   options={[
                     ['off', 'Nada — el vídeo se queda quieto'],
                     ['text', 'Mensaje sin botón'],
                     ['cta', 'Mensaje + botón (recomendado)']
                   ]}
                   hint="Tus textos se conservan aunque la apagues." />
              {endMode !== 'off' ? (
                <>
                  <div style={{ height: 8 }} />
                  <Txt label="Título" value={cfg.endTitle} onChange={(v) => set('endTitle', v)} placeholder="Has llegado al final" />
                  <Txt label="Subtítulo" value={cfg.endSub} onChange={(v) => set('endSub', v)} placeholder="Este es el momento de dar el paso" />
                  {endMode === 'cta' ? (
                    <div className="form-row">
                      <Txt label="Botón (vacío = usa el CTA)" value={cfg.endBtn} onChange={(v) => set('endBtn', v)} placeholder="VER LA OFERTA →" />
                      <Txt label="URL del botón (vacío = usa el CTA)" value={cfg.endLink} onChange={(v) => set('endLink', v)} placeholder="" />
                    </div>
                  ) : null}
                  <Txt label="Imagen de fondo (URL)" value={cfg.thumbEnd} onChange={(v) => set('thumbEnd', v)} placeholder="(opcional)" />
                </>
              ) : null}
            </div>
          )}

          {section === 'ajustes' && (
            <div className="card">
              <h2>Ajustes del player</h2>
              <Txt label="Nombre interno" value={name} onChange={setName} hint="Solo lo ves tú en el panel." />
              <Txt label="Momento del pitch (mm:ss)" value={pitch} onChange={setPitch}
                   placeholder="12:30" hint="Para las métricas Pitch Retention / Pitch Audience de Analytics." />
              <F label="Dominios permitidos"
                 hint="Vacío = el embed funciona en cualquier web. Añade los que quieras: nadie más podrá robar tu player (los subdominios cuentan).">
                <div className="chips">
                  {domainList.map((d) => (
                    <span className="chip" key={d}>
                      {d}
                      <button type="button" title="Quitar" onClick={() => setDomainList(domainList.filter((x) => x !== d))}>✕</button>
                    </span>
                  ))}
                  {!domainList.length ? <span className="preview-note">Sin restricción de dominio</span> : null}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="text" value={domainInput} placeholder="ej.: screenleads.com"
                         onChange={(e) => setDomainInput(e.target.value)}
                         onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDomain(); } }} />
                  <button type="button" className="btn" onClick={addDomain}>+ Añadir</button>
                </div>
              </F>
              <div style={{ height: 8 }} />
              <Sw label="Disparar píxeles automáticamente" checked={cfg.events === '1'} onChange={(on) => set('events', on ? '1' : '')}
                  hint="Envía cada evento a Facebook (fbq) y Google (gtag) si sus píxeles están en la landing." />
              <Sw label="Esperar consentimiento GDPR" checked={cfg.consent === '1'} onChange={(on) => set('consent', on ? '1' : '')}
                  hint="Píxeles y métricas no disparan hasta que tu banner de cookies llame a SLPlayer.consent(true)." />
              <Sw label="Contar la fase silenciada como visionado" checked={cfg.countMuted === '1'} onChange={(on) => set('countMuted', on ? '1' : '')}
                  hint="Desactivado (recomendado): el CTA, las métricas y el resume solo avanzan con el sonido activo." />
            </div>
          )}
        </div>

        {/* ================= Columna de vista previa ================= */}
        <div className="ed-side">
          <div className="card">
            <h2>Vista previa en vivo</h2>
            {!video?.hls_url ? (
              <div className="empty">El vídeo aún se está transcodificando.</div>
            ) : (
              <>
                <div ref={previewRef} className="slp-player" />
                <div className="preview-note">
                  {playerJsReady
                    ? 'Se actualiza sola al dejar de escribir. No envía métricas ni afecta a tus landings.'
                    : 'Cargando el player…'}
                </div>
              </>
            )}
          </div>
          <div className="card">
            <h2>⚡ Probar eventos al instante</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button className="btn btn-sm" onClick={buildPreview}>🔄 Reiniciar</button>
              <button className="btn btn-sm" onClick={testUnlock}>🔊 Clic del visitante</button>
              <button className="btn btn-sm" onClick={testCta} disabled={!ctaOn || !cfg.ctaTime}>💰 CTA</button>
              <button className="btn btn-sm" onClick={testHook} disabled={!hooksOn || !hookRows.length}>⚡ Mini-hook</button>
              <button className="btn btn-sm" onClick={testPause}>⏸ Overlay de pausa</button>
              <button className="btn btn-sm" onClick={testExit}>🚪 Exit-intent</button>
              <button className="btn btn-sm" onClick={testEnd} disabled={endMode === 'off'}>🏁 Pantalla final</button>
            </div>
            <div className="preview-note">
              Disparan cada trigger artificialmente en la vista previa, sin esperar a que ocurra de verdad
              (saltan al segundo correspondiente con el sonido ya activado).
            </div>
          </div>
          <div className="card">
            <h2>Tu embed (pégalo una vez)</h2>
            <pre className="snippet-pre">{snippet}</pre>
            <div className="toolbar" style={{ marginTop: 10 }}>
              <button className="btn btn-sm" onClick={copySnippet}>📋 Copiar</button>
            </div>
            <div className="preview-note">La landing carga la configuración de aquí: guarda y en ~60 s está aplicada en todas partes.</div>
          </div>
        </div>
      </div>
    </>
  );
}
