import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// Config pública del player (embed dinámico). La consumen las landings:
//   <div class="slp-player" data-config="https://.../api/p/<player_key>"></div>
// Cacheada en CDN 60 s -> cambias algo en el panel y en ~1 min está en todas
// las landings. Con allowed_domains definidos, aplica domain lock por Referer.

export const runtime = 'nodejs';

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

const CORS = { 'Access-Control-Allow-Origin': '*' };

export async function GET(req, ctx) {
  const { key } = await ctx.params;
  if (!key || key.length > 64) {
    return NextResponse.json({ error: 'key inválida' }, { status: 400, headers: CORS });
  }

  const { data: player } = await admin
    .from('players')
    .select('id, player_key, config, allowed_domains, is_active, videos(hls_url, mp4_url, thumb_url, status)')
    .eq('player_key', key)
    .maybeSingle();

  if (!player || !player.is_active) {
    return NextResponse.json({ error: 'Player no encontrado' }, { status: 404, headers: CORS });
  }

  // Domain lock opcional
  if (Array.isArray(player.allowed_domains) && player.allowed_domains.length) {
    const ref = req.headers.get('referer') || req.headers.get('origin') || '';
    let host = '';
    try { host = new URL(ref).hostname; } catch {}
    const ok = player.allowed_domains.some((d) => host === d || host.endsWith('.' + d));
    if (!ok) {
      return NextResponse.json({ error: 'Dominio no autorizado' }, { status: 403, headers: CORS });
    }
  }

  const v = player.videos || {};
  const cfg = { ...(player.config || {}) };
  if (!cfg.src && v.hls_url) cfg.src = v.hls_url;
  if (!cfg.srcFallback && v.mp4_url) cfg.srcFallback = v.mp4_url;
  if (!cfg.thumb && v.thumb_url) cfg.thumb = v.thumb_url;
  if (!cfg.trackUrl) cfg.trackUrl = new URL(req.url).origin + '/api/ingest';

  if (!cfg.src) {
    return NextResponse.json({ error: 'El vídeo aún no está listo' }, { status: 409, headers: CORS });
  }

  // Test A/B activo (si lo hay): el player asigna la variante de forma
  // determinista por visitante y la adjunta a las métricas.
  let test = null;
  const { data: tests } = await admin
    .from('ab_tests')
    .select('id, ab_variants(id, name, config_patch, weight)')
    .eq('player_id', player.id)
    .eq('status', 'running')
    .limit(1);
  if (tests && tests.length && tests[0].ab_variants?.length) {
    test = {
      id: tests[0].id,
      variants: tests[0].ab_variants.map((va) => ({
        id: va.id,
        patch: va.config_patch || {},
        weight: Number(va.weight) || 1
      }))
    };
  }

  return NextResponse.json(
    { key: player.player_key, config: cfg, test },
    {
      headers: {
        ...CORS,
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300'
      }
    }
  );
}
