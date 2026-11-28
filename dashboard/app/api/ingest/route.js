import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { parseUA } from '@/lib/ua';

// Ingesta de métricas del player (sendBeacon / fetch keepalive).
// Público (las landings no tienen sesión): valida player_key, aplica rate
// limit por IP y enriquece con dispositivo/SO/navegador/país/UTM.
// En Vercel el país llega en x-vercel-ip-country; en local queda null.

export const runtime = 'nodejs';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

// Rate limit simple en memoria: 120 lotes/min por IP
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const rec = hits.get(ip) || { n: 0, t: now };
  if (now - rec.t > 60000) { rec.n = 0; rec.t = now; }
  rec.n++;
  hits.set(ip, rec);
  if (hits.size > 5000) hits.clear();
  return rec.n > 120;
}

// Caché corta de player_keys válidos para no consultar en cada beacon
const keyCache = new Map();
async function playerExists(key) {
  const c = keyCache.get(key);
  if (c && Date.now() - c.t < 60000) return c.ok;
  const { data } = await admin.from('players').select('id').eq('player_key', key).maybeSingle();
  const ok = !!data;
  keyCache.set(key, { ok, t: Date.now() });
  return ok;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function POST(req) {
  try {
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
    if (limited(ip)) return new NextResponse(null, { status: 429, headers: CORS });

    const raw = await req.text();
    if (!raw || raw.length > 200000) return new NextResponse(null, { status: 204, headers: CORS });

    let p;
    try { p = JSON.parse(raw); } catch { return new NextResponse(null, { status: 204, headers: CORS }); }

    const key = String(p.vid || '').slice(0, 64);
    const events = Array.isArray(p.events) ? p.events.slice(0, 500) : [];
    if (!key || !events.length) return new NextResponse(null, { status: 204, headers: CORS });

    // Beacons de player_keys desconocidos se descartan en silencio
    if (!(await playerExists(key))) return new NextResponse(null, { status: 204, headers: CORS });

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const variantId = typeof p.variant === 'string' && UUID_RE.test(p.variant) ? p.variant : null;

    const { device, os, browser } = parseUA(req.headers.get('user-agent') || '');
    const country =
      req.headers.get('x-vercel-ip-country') ||
      req.headers.get('cf-ipcountry') ||
      null;

    const page = String(p.page || '').slice(0, 300) || null;
    let utm = null;
    try {
      const u = new URL(p.page);
      const o = {};
      for (const k of ['source', 'medium', 'campaign', 'content', 'term']) {
        const v = u.searchParams.get('utm_' + k);
        if (v) o[k] = v.slice(0, 120);
      }
      if (Object.keys(o).length) utm = o;
    } catch {}

    const KNOWN = ['e', 'ts', 'at'];
    const rows = [];
    for (const ev of events) {
      const e = String(ev.e || '').slice(0, 32);
      if (!e) continue;
      const props = {};
      for (const k in ev) {
        if (KNOWN.includes(k)) continue;
        const v = ev[k];
        const tp = typeof v;
        if ((tp === 'string' && v.length <= 200) || tp === 'number' || tp === 'boolean') props[k] = v;
      }
      let ts = null;
      if (typeof ev.ts === 'number' && isFinite(ev.ts)) {
        const d = new Date(ev.ts);
        if (!isNaN(d.getTime())) ts = d.toISOString();
      }
      rows.push({
        player_key: key,
        uid: String(p.uid || '').slice(0, 64) || null,
        sid: String(p.sid || '').slice(0, 64) || null,
        e,
        at: typeof ev.at === 'number' && isFinite(ev.at) ? ev.at : null,
        ts,
        page,
        device, os, browser, country,
        utm,
        variant_id: variantId,
        props: Object.keys(props).length ? props : null
      });
    }

    if (rows.length) {
      const { error } = await admin.from('events_raw').insert(rows);
      if (error) console.error('[ingest]', error.message);
    }
    return new NextResponse(null, { status: 204, headers: CORS });
  } catch (err) {
    console.error('[ingest]', err.message);
    return new NextResponse(null, { status: 204, headers: CORS });
  }
}
