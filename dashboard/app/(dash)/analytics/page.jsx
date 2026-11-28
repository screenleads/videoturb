'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ResponsiveContainer, AreaChart, Area, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend
} from 'recharts';
import { supabaseBrowser } from '@/lib/supabase/browser';

// Tokens viz (validados con el script de paleta sobre #12121a)
const S1 = '#3987e5', S2 = '#d95926', S3 = '#199e70';
const INK = '#ffffff', INK2 = '#c3c2b7', MUTED = '#898781', GRID = '#2c2c2a';
// Rampa secuencial azul (oscuro→claro: en superficie oscura lo bajo recede)
const RAMP = ['#0d366b', '#1c5cab', '#2a78d6', '#5598e7', '#9ec5f4'];
// Rampa ordinal del funnel (pasos permitidos en superficie oscura)
const FUNNEL_RAMP = ['#184f95', '#1c5cab', '#2a78d6', '#3987e5'];

const TABS = [
  { id: 'general', label: 'Retención general' },
  { id: 'country', label: 'Países', dim: 'country' },
  { id: 'device', label: 'Dispositivos', dim: 'device' },
  { id: 'os', label: 'Sistema operativo', dim: 'os' },
  { id: 'browser', label: 'Navegadores', dim: 'browser' },
  { id: 'source', label: 'Fuente de tráfico', dim: 'source' },
  { id: 'timeline', label: 'Línea temporal' },
  { id: 'funnel', label: 'Funnel' },
  { id: 'besttimes', label: 'Mejores horas' }
];
const RANGES = [7, 14, 30, 90];
const DAY_COLS = [
  { dow: 1, label: 'LUN' }, { dow: 2, label: 'MAR' }, { dow: 3, label: 'MIÉ' },
  { dow: 4, label: 'JUE' }, { dow: 5, label: 'VIE' }, { dow: 6, label: 'SÁB' },
  { dow: 0, label: 'DOM' }
];

function fmtTime(s) {
  s = Math.max(0, Math.round(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function fmtN(n) { return (n ?? 0).toLocaleString('es-ES'); }
function pct(x) { return isFinite(x) ? (x * 100).toFixed(2).replace('.', ',') + ' %' : '—'; }
function parseMMSS(s) {
  const m = String(s || '').trim().match(/^(\d+):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = parseFloat(s);
  return isFinite(n) ? n : null;
}

const TOOLTIP_STYLE = {
  background: '#12121a', border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: 8, fontSize: 12, color: INK2
};

function AnalyticsInner() {
  const supabase = useMemo(() => supabaseBrowser(), []);
  const search = useSearchParams();
  const [players, setPlayers] = useState([]);
  const [key, setKey] = useState('');
  const [days, setDays] = useState(14);
  const [tab, setTab] = useState('general');
  const [summary, setSummary] = useState(null);
  const [retention, setRetention] = useState([]);
  const [timeline, setTimeline] = useState([]);
  const [breakdowns, setBreakdowns] = useState({});
  const [bestTimes, setBestTimes] = useState(null);
  const [live, setLive] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pitchInput, setPitchInput] = useState('');
  const [msg, setMsg] = useState(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const keyRef = useRef('');
  useEffect(() => { keyRef.current = key; }, [key]);

  const range = useMemo(() => {
    const to = new Date(Date.now() + 60000);
    const from = new Date(Date.now() - days * 86400000);
    return { p_from: from.toISOString(), p_to: to.toISOString() };
  }, [days]);

  // Players disponibles
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('players')
        .select('player_key, name, pitch_time_s, videos(title, duration_s, campaigns(name))')
        .order('created_at', { ascending: false });
      setPlayers(data || []);
      if (data && data.length && !key) {
        const want = search.get('player');
        setKey(want && data.some((p) => p.player_key === want) ? want : data[0].player_key);
      }
      if (!data || !data.length) setLoading(false);
    })();
  }, []); // eslint-disable-line

  // Datos base al cambiar player o rango
  useEffect(() => {
    if (!key) return;
    setLoading(true);
    (async () => {
      const base = { p_key: key, ...range };
      const [s, r, t] = await Promise.all([
        supabase.rpc('analytics_summary', base),
        supabase.rpc('analytics_retention', { ...base, p_bucket: 10 }),
        supabase.rpc('analytics_timeline', base)
      ]);
      setSummary(s.data || null);
      setRetention(r.data || []);
      setTimeline(t.data || []);
      setBreakdowns({});
      setBestTimes(null);
      setPitchInput(s.data?.pitch_time_s != null ? fmtTime(s.data.pitch_time_s) : '');
      setLoading(false);
      if (s.error) setMsg({ type: 'error', text: s.error.message });
    })();
  }, [key, range, reloadTick]); // eslint-disable-line

  // Desglose bajo demanda por pestaña
  useEffect(() => {
    const t = TABS.find((x) => x.id === tab);
    if (!key || !t?.dim || breakdowns[t.dim]) return;
    (async () => {
      const { data } = await supabase.rpc('analytics_breakdown', { p_key: key, ...range, p_dim: t.dim });
      setBreakdowns((b) => ({ ...b, [t.dim]: data || [] }));
    })();
  }, [tab, key, range]); // eslint-disable-line

  useEffect(() => {
    if (!key || tab !== 'besttimes' || bestTimes) return;
    (async () => {
      const { data } = await supabase.rpc('analytics_best_times', { p_key: key, ...range });
      setBestTimes(data || []);
    })();
  }, [tab, key, range]); // eslint-disable-line

  // Espectadores en vivo cada 10 s
  useEffect(() => {
    const t = setInterval(async () => {
      if (!keyRef.current) return;
      const { data } = await supabase.rpc('analytics_live', { p_key: keyRef.current });
      if (typeof data === 'number') setLive(data);
    }, 10000);
    return () => clearInterval(t);
  }, []); // eslint-disable-line

  // ---- Derivados ----
  const dur = summary?.duration_s || 0;
  const retentionData = useMemo(() => {
    if (!retention.length) return [];
    const map = new Map(retention.map((r) => [r.bucket_s, Number(r.viewers)]));
    const base = Math.max(...retention.map((r) => Number(r.viewers)));
    const end = Math.max(dur, retention[retention.length - 1].bucket_s);
    const out = [];
    for (let b = 0; b <= end; b += 10) {
      // El primer tick llega a los ~10 s: en t=0 la retención real es el 100 %
      const v = b === 0 ? (map.get(0) ?? base) : (map.get(b) || 0);
      out.push({ t: b, pct: base ? Math.round((v / base) * 1000) / 10 : 0 });
    }
    return out;
  }, [retention, dur]);

  const timelineData = useMemo(
    () => timeline.map((d) => ({
      day: new Date(d.day + 'T00:00:00').toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' }),
      Views: Number(d.views), Plays: Number(d.plays), 'Clics CTA': Number(d.cta_clicks)
    })),
    [timeline]
  );

  const playRate = summary ? (summary.unique_views ? summary.unique_plays / summary.unique_views : NaN) : NaN;
  const engagement = summary && dur ? summary.avg_watch_s / dur : NaN;
  const pitchRet = summary && summary.pitch_time_s != null && summary.unique_plays
    ? summary.pitch_audience / summary.unique_plays : null;

  const btMax = useMemo(
    () => (bestTimes || []).reduce((m, r) => Math.max(m, Number(r.plays)), 0),
    [bestTimes]
  );
  const btMap = useMemo(() => {
    const m = new Map();
    (bestTimes || []).forEach((r) => m.set(r.dow + '-' + r.slot2h, Number(r.plays)));
    return m;
  }, [bestTimes]);

  async function resetData(scope) {
    setResetOpen(false);
    const label = scope === 'seed'
      ? 'los datos de MUESTRA (los que sembré para la demo)'
      : 'TODOS los eventos de este player (muestra + tráfico real)';
    if (!confirm(`¿Borrar ${label}?\n\nEsta acción no se puede deshacer.`)) return;
    const r = await fetch('/api/metrics/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerKey: key, scope })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg({ type: 'error', text: j.error || 'No se pudo resetear' }); return; }
    setMsg({ type: 'ok', text: `✅ ${(j.deleted ?? 0).toLocaleString('es-ES')} eventos eliminados — métricas a cero, listas para tus propias pruebas` });
    setLive(0);
    setReloadTick((x) => x + 1);
  }

  async function savePitch() {
    const secs = parseMMSS(pitchInput);
    if (secs == null) { setMsg({ type: 'error', text: 'Formato de pitch inválido (usa mm:ss)' }); return; }
    const { error } = await supabase.from('players').update({ pitch_time_s: secs }).eq('player_key', key);
    if (error) { setMsg({ type: 'error', text: error.message }); return; }
    setMsg({ type: 'ok', text: 'Momento del pitch guardado' });
    const { data } = await supabase.rpc('analytics_summary', { p_key: key, ...range });
    setSummary(data || null);
  }

  const currentDim = TABS.find((x) => x.id === tab)?.dim;
  const rows = currentDim ? breakdowns[currentDim] : null;
  const selected = players.find((p) => p.player_key === key);

  return (
    <div className="viz-root">
      <div className="page-head">
        <div>
          <h1>Analytics</h1>
          <div className="sub">Retención, play rate y conversión por player</div>
        </div>
      </div>

      {msg ? <div className={'msg ' + (msg.type === 'error' ? 'msg-error' : 'msg-ok')}>{msg.text}</div> : null}

      <div className="an-toolbar">
        <select value={key} onChange={(e) => setKey(e.target.value)}>
          {players.map((p) => {
            const carpeta = p.videos?.campaigns?.name;
            const label = (carpeta ? '📁 ' + carpeta + '  /  ' : '') + (p.videos?.title || 'Vídeo') + ' — ' + p.name;
            return <option key={p.player_key} value={p.player_key}>{label}</option>;
          })}
        </select>
        <div className="an-range">
          {RANGES.map((d) => (
            <button key={d} className={days === d ? 'active' : ''} onClick={() => setDays(d)}>
              {d} días
            </button>
          ))}
        </div>
        <span className="menu-wrap">
          <button className="btn" onClick={() => setResetOpen((x) => !x)}>🗑 Resetear datos</button>
          {resetOpen ? (
            <div className="menu" style={{ minWidth: 280 }}>
              <button onClick={() => resetData('seed')}>🧪 Borrar solo los datos de muestra</button>
              <button className="danger" onClick={() => resetData('all')}>🗑 Borrar TODOS los eventos de este player</button>
            </div>
          ) : null}
        </span>
        <div className="an-live"><span className="dot" /> {live} viendo ahora</div>
      </div>

      {!players.length && !loading ? (
        <div className="empty">Sube un vídeo primero: cada vídeo crea su player y aquí verás sus métricas.</div>
      ) : (
        <>
          <div className="an-tabs">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>

          {loading ? <div className="empty">Cargando métricas…</div> : (
            <>
              {/* ---- Curva de retención (general y pestañas de desglose) ---- */}
              {(tab === 'general' || currentDim) && (
                <div className="card">
                  <h2>Retención — % de espectadores por segundo del vídeo</h2>
                  {retentionData.length ? (
                    <ResponsiveContainer width="100%" height={260}>
                      <AreaChart data={retentionData} margin={{ top: 6, right: 12, left: -14, bottom: 0 }}>
                        <CartesianGrid stroke={GRID} vertical={false} />
                        <XAxis dataKey="t" tickFormatter={fmtTime} stroke={GRID}
                               tick={{ fill: MUTED, fontSize: 11 }} tickLine={false} interval="preserveStartEnd" />
                        <YAxis unit="%" domain={[0, 100]} stroke={GRID}
                               tick={{ fill: MUTED, fontSize: 11 }} tickLine={false} axisLine={false} />
                        <Tooltip contentStyle={TOOLTIP_STYLE}
                                 labelFormatter={(v) => 'Minuto ' + fmtTime(v)}
                                 formatter={(v) => [v + ' %', 'Espectadores']} />
                        <Area type="monotone" dataKey="pct" stroke={S1} strokeWidth={2}
                              fill={S1} fillOpacity={0.16} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="empty">Sin datos de visionado en este rango todavía.</div>
                  )}
                </div>
              )}

              {/* ---- Tarjetas de métricas (vista general) ---- */}
              {tab === 'general' && summary && (
                <div className="card" style={{ marginTop: 16 }}>
                  <h2>Métricas</h2>
                  <div className="an-tiles">
                    <div className="an-tile"><div className="v">{fmtN(summary.views)}</div><div className="l">Views</div></div>
                    <div className="an-tile"><div className="v">{fmtN(summary.unique_views)}</div><div className="l">Vistas únicas</div></div>
                    <div className="an-tile"><div className="v">{fmtN(summary.plays)}</div><div className="l">Plays</div></div>
                    <div className="an-tile"><div className="v">{fmtN(summary.unique_plays)}</div><div className="l">Plays únicos</div></div>
                    <div className="an-tile"><div className="v">{pct(playRate)}</div><div className="l">Play rate</div></div>
                    <div className="an-tile"><div className="v">{pct(engagement)}</div><div className="l">Engagement</div></div>
                    <div className="an-tile"><div className="v">{fmtTime(summary.avg_watch_s)}</div><div className="l">Visionado medio</div></div>
                    <div className="an-tile"><div className="v">{fmtN(summary.cta_views)}</div><div className="l">CTA mostrado</div></div>
                    <div className="an-tile"><div className="v">{fmtN(summary.cta_clicks)}</div><div className="l">Clics en CTA</div></div>
                    <div className="an-tile"><div className="v">{fmtN(summary.finishes)}</div><div className="l">Finalizaciones</div></div>
                    <div className="an-tile">
                      <div className="v">{pitchRet != null ? pct(pitchRet) : '—'}</div>
                      <div className="l">Pitch retention</div>
                    </div>
                    <div className="an-tile">
                      <div className="v">{summary.pitch_time_s != null ? fmtN(summary.pitch_audience) : '—'}</div>
                      <div className="l">Pitch audience</div>
                    </div>
                  </div>
                  <div className="pitch-box">
                    <span className="hint">Momento del pitch (mm:ss):</span>
                    <input type="text" value={pitchInput} placeholder="12:30"
                           onChange={(e) => setPitchInput(e.target.value)} />
                    <button className="btn btn-sm" onClick={savePitch}>Guardar</button>
                    <span className="hint">— % de plays que siguen viendo cuando llega la oferta</span>
                  </div>
                </div>
              )}

              {/* ---- Tabla de desglose ---- */}
              {currentDim && (
                <div className="card" style={{ marginTop: 16 }}>
                  <h2>{TABS.find((t) => t.id === tab).label}</h2>
                  {!rows ? <div className="empty">Cargando…</div> : !rows.length ? (
                    <div className="empty">Sin datos en este rango.</div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table className="an-table">
                        <thead>
                          <tr>
                            <th>{TABS.find((t) => t.id === tab).label}</th>
                            <th>Views</th><th>Vistas únicas</th><th>Plays</th>
                            <th>Plays únicos</th><th>Play rate</th><th>Engagement</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.dim}>
                              <td>{r.dim}</td>
                              <td>{fmtN(Number(r.views))}</td>
                              <td>{fmtN(Number(r.unique_views))}</td>
                              <td>{fmtN(Number(r.plays))}</td>
                              <td>{fmtN(Number(r.unique_plays))}</td>
                              <td>{pct(Number(r.unique_views) ? Number(r.unique_plays) / Number(r.unique_views) : NaN)}</td>
                              <td>{pct(dur ? Number(r.avg_watch_s) / dur : NaN)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* ---- Línea temporal ---- */}
              {tab === 'timeline' && (
                <div className="card">
                  <h2>Actividad por día</h2>
                  {timelineData.length ? (
                    <ResponsiveContainer width="100%" height={280}>
                      <LineChart data={timelineData} margin={{ top: 6, right: 12, left: -8, bottom: 0 }}>
                        <CartesianGrid stroke={GRID} vertical={false} />
                        <XAxis dataKey="day" stroke={GRID} tick={{ fill: MUTED, fontSize: 11 }} tickLine={false} />
                        <YAxis allowDecimals={false} stroke={GRID} tick={{ fill: MUTED, fontSize: 11 }} tickLine={false} axisLine={false} />
                        <Tooltip contentStyle={TOOLTIP_STYLE} />
                        <Legend wrapperStyle={{ fontSize: 12, color: INK2 }} />
                        <Line type="monotone" dataKey="Views" stroke={S1} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                        <Line type="monotone" dataKey="Plays" stroke={S2} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                        <Line type="monotone" dataKey="Clics CTA" stroke={S3} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="empty">Sin actividad en este rango.</div>
                  )}
                </div>
              )}

              {/* ---- Funnel ---- */}
              {tab === 'funnel' && summary && (() => {
                const steps = [
                  { label: '1. Vistas únicas', v: summary.unique_views },
                  { label: '2. Plays únicos', v: summary.unique_plays },
                  { label: '3. Clics en CTA', v: summary.unique_cta_clicks },
                  { label: '4. Conversiones', v: null }
                ];
                const base = steps[0].v || 0;
                return (
                  <div className="card">
                    <h2>Funnel de conversión</h2>
                    {steps.map((s, i) => {
                      const val = s.v ?? 0;
                      const w = base ? Math.max((val / base) * 100, val > 0 ? 1.5 : 0) : 0;
                      return (
                        <div className="funnel-row" key={s.label}>
                          <div className="funnel-label">{s.label}</div>
                          <div className="funnel-track">
                            <div className="funnel-bar" style={{ width: w + '%', background: FUNNEL_RAMP[i] }}
                                 title={s.v == null ? 'Próximamente' : fmtN(val)} />
                          </div>
                          <div className="funnel-val">
                            {s.v == null ? '— (próximamente)' : `${fmtN(val)} · ${base ? ((val / base) * 100).toFixed(1).replace('.', ',') : 0} %`}
                          </div>
                        </div>
                      );
                    })}
                    <div className="hint" style={{ fontSize: 12, color: 'var(--viz-muted)', marginTop: 8 }}>
                      Las conversiones llegan con el píxel de postventa (fase A/B + conversion tracking).
                    </div>
                  </div>
                );
              })()}

              {/* ---- Mejores horas ---- */}
              {tab === 'besttimes' && (
                <div className="card">
                  <h2>Mejores horas — plays por día y franja (hora de Madrid)</h2>
                  {!bestTimes ? <div className="empty">Cargando…</div> : !bestTimes.length ? (
                    <div className="empty">Sin plays en este rango.</div>
                  ) : (
                    <>
                      <div className="hm-grid">
                        <div />
                        {DAY_COLS.map((d) => <div className="hm-head" key={d.dow}>{d.label}</div>)}
                        {Array.from({ length: 12 }, (_, slot) => (
                          [
                            <div className="hm-slot" key={'s' + slot}>{slot * 2}h–{slot * 2 + 2}h</div>,
                            ...DAY_COLS.map((d) => {
                              const v = btMap.get(d.dow + '-' + slot) || 0;
                              const idx = v === 0 ? -1 : Math.min(RAMP.length - 1, Math.floor((v / btMax) * RAMP.length));
                              return (
                                <div key={d.dow + '-' + slot} className="hm-cell"
                                     title={`${d.label} ${slot * 2}h–${slot * 2 + 2}h: ${fmtN(v)} plays`}
                                     style={idx >= 0 ? { background: RAMP[idx], border: 0 } : undefined} />
                              );
                            })
                          ]
                        ))}
                      </div>
                      <div className="hm-legend">
                        Menos
                        {RAMP.map((c) => <span className="sw" key={c} style={{ background: c }} />)}
                        Más
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<div className="empty">Cargando…</div>}>
      <AnalyticsInner />
    </Suspense>
  );
}
