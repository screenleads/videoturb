import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdmin } from '@supabase/supabase-js';

// Resetea las métricas de un player:
//   scope 'seed' -> borra solo los datos de muestra (uid seed-…)
//   scope 'all'  -> borra TODOS los eventos del player
// Requiere sesión y ser dueño del player (la comprobación usa RLS).

const admin = createAdmin(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

export async function POST(req) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  let body;
  try { body = await req.json(); } catch { body = {}; }
  const key = String(body.playerKey || '').slice(0, 64);
  const scope = body.scope === 'all' ? 'all' : 'seed';
  if (!key) return NextResponse.json({ error: 'Falta playerKey' }, { status: 400 });

  // RLS garantiza que solo ve sus propios players
  const { data: player } = await supabase
    .from('players').select('id').eq('player_key', key).maybeSingle();
  if (!player) return NextResponse.json({ error: 'Player no encontrado' }, { status: 404 });

  let q = admin.from('events_raw').delete({ count: 'exact' }).eq('player_key', key);
  if (scope === 'seed') q = q.like('uid', 'seed-%');
  const { count, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ deleted: count ?? 0, scope });
}
