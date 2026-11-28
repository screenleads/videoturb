/**
 * Siembra eventos de prueba realistas en events_raw para ver el dashboard
 * con datos (retención decreciente, mezcla de países/dispositivos/fuentes,
 * horas punta por la tarde). Todos los uids empiezan por "seed-" para poder
 * limpiarlos.
 *
 *   node scripts/seed-analytics.mjs <player_key>       — siembra ~14 días
 *   node scripts/seed-analytics.mjs <player_key> clean — borra lo sembrado
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = {};
for (const line of readFileSync(join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].trim();
}

const [key, action] = process.argv.slice(2);
if (!key) { console.error('Uso: node scripts/seed-analytics.mjs <player_key> [clean]'); process.exit(1); }

const BASE = env.SUPABASE_URL;
const HEADERS = {
  apikey: env.SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'return=minimal'
};

if (action === 'clean') {
  const r = await fetch(`${BASE}/rest/v1/events_raw?uid=like.seed-*`, { method: 'DELETE', headers: HEADERS });
  console.log(r.ok ? '✅ Datos de seed eliminados' : `Error ${r.status}: ${await r.text()}`);
  process.exit(0);
}

const DURATION = 206;           // duración del vídeo (s)
const DAYS = 14;
const CTA_AT = 45;

const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr, weights) => {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = Math.random() * total;
  for (let i = 0; i < arr.length; i++) { x -= weights[i]; if (x <= 0) return arr[i]; }
  return arr[arr.length - 1];
};

const COUNTRIES = ['ES', 'MX', 'CO', 'AE', 'US', 'AR'];
const C_W = [55, 12, 10, 8, 8, 7];
const SOURCES = ['facebook', 'instagram', 'google', null];
const S_W = [40, 30, 15, 15];
const PROFILES = [
  { device: 'mobile', os: 'iOS', browser: 'Mobile Safari', w: 26 },
  { device: 'mobile', os: 'iOS', browser: 'Instagram', w: 14 },
  { device: 'mobile', os: 'Android', browser: 'Chrome', w: 22 },
  { device: 'mobile', os: 'Android', browser: 'Instagram', w: 8 },
  { device: 'desktop', os: 'Windows', browser: 'Chrome', w: 20 },
  { device: 'desktop', os: 'macOS', browser: 'Safari', w: 6 },
  { device: 'desktop', os: 'Windows', browser: 'Edge', w: 4 }
];
const P_W = PROFILES.map((p) => p.w);
// Franjas horarias con pico de tarde-noche
const HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
const H_W = [3, 4, 5, 5, 4, 4, 4, 5, 6, 9, 11, 12, 10, 7, 4];

const rows = [];
let sessions = 0;

for (let d = 0; d < DAYS; d++) {
  const dayVisitors = 18 + rand(22);          // 18-40 visitantes/día
  for (let i = 0; i < dayVisitors; i++) {
    sessions++;
    const uid = `seed-u${d}-${i}`;
    const sid = `seed-s${d}-${i}-${rand(1e6)}`;
    const prof = pick(PROFILES, P_W);
    const country = pick(COUNTRIES, C_W);
    const source = pick(SOURCES, S_W);
    const hour = pick(HOURS, H_W);
    const base = new Date();
    base.setDate(base.getDate() - d);
    base.setHours(hour, rand(60), rand(60), 0);
    const t0 = base.getTime();
    const page = 'https://landing.screenleads.com/oferta' + (source ? `?utm_source=${source}&utm_campaign=vsl-agosto` : '');

    const common = {
      player_key: key, uid, sid, page,
      device: prof.device, os: prof.os, browser: prof.browser,
      country, utm: source ? { source, campaign: 'vsl-agosto' } : null
    };
    const push = (e, at, ts, props) =>
      rows.push({ ...common, e, at, ts: new Date(ts).toISOString(), received_at: new Date(ts).toISOString(), props: props || null });

    push('impression', 0, t0);

    if (Math.random() < 0.85) push('autoplay', 0, t0 + 500);

    // ~58 % activa el sonido
    if (Math.random() < 0.58) {
      push('unmute', 0, t0 + 4000, { restarted: true });

      // Tiempo de visionado: decae de forma realista, algunos terminan
      let watch;
      const r = Math.random();
      if (r < 0.2) watch = 10 + rand(25);                 // se van pronto
      else if (r < 0.55) watch = 35 + rand(60);           // llegan cerca del CTA
      else if (r < 0.85) watch = 95 + rand(90);           // ven más de la mitad
      else watch = DURATION;                              // terminan

      for (let s = 10; s <= Math.min(watch, DURATION); s += 10) {
        push('tick', s, t0 + 4000 + s * 1000);
      }
      if (watch > 25) push('milestone', 51, t0 + 55000, { pct: 25 });
      if (watch > CTA_AT) {
        push('cta_view', CTA_AT, t0 + 4000 + CTA_AT * 1000);
        if (Math.random() < 0.11) {
          push('cta_click', CTA_AT + 5 + rand(60), t0 + 60000, { from: 'timeline' });
        }
      }
      if (watch > 103) push('milestone', 103, t0 + 110000, { pct: 50 });
      if (watch >= DURATION) {
        push('milestone', 196, t0 + 200000, { pct: 95 });
        push('ended', DURATION, t0 + 4000 + DURATION * 1000);
      }
    }
  }
}

console.log(`Sesiones: ${sessions} · Eventos: ${rows.length} — insertando…`);
for (let i = 0; i < rows.length; i += 500) {
  const chunk = rows.slice(i, i + 500);
  const r = await fetch(`${BASE}/rest/v1/events_raw`, {
    method: 'POST', headers: HEADERS, body: JSON.stringify(chunk)
  });
  if (!r.ok) { console.error(`Error ${r.status}: ${await r.text()}`); process.exit(1); }
  process.stdout.write(`  ${Math.min(i + 500, rows.length)}/${rows.length}\r`);
}
console.log(`\n✅ Sembrado. Límpialo cuando quieras con: node scripts/seed-analytics.mjs ${key} clean`);
