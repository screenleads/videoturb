import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { bunnyFetch, tusAuth, BUNNY_LIB } from '@/lib/bunny';

// Crea el vídeo en Bunny + la fila en la BD y devuelve la autorización TUS
// para que el navegador suba el archivo directamente a Bunny.
export async function POST(req) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  let body;
  try { body = await req.json(); } catch { body = {}; }
  const title = (body.title || '').trim();
  const campaignId = body.campaignId || null;
  if (!title) return NextResponse.json({ error: 'Falta el título' }, { status: 400 });

  let bunny;
  try {
    bunny = await bunnyFetch(`/library/${BUNNY_LIB}/videos`, {
      method: 'POST',
      body: JSON.stringify({ title })
    });
  } catch (err) {
    return NextResponse.json({ error: 'Bunny: ' + err.message }, { status: 502 });
  }

  const { data: video, error } = await supabase
    .from('videos')
    .insert({
      owner_id: user.id,
      campaign_id: campaignId,
      title,
      bunny_video_id: bunny.guid,
      status: 'uploading'
    })
    .select()
    .single();

  if (error) {
    // No dejes huérfanos en Bunny si la BD falla
    try { await bunnyFetch(`/library/${BUNNY_LIB}/videos/${bunny.guid}`, { method: 'DELETE' }); } catch {}
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Player por defecto: su player_key es el id público del embed y las métricas
  const { data: player } = await supabase
    .from('players')
    .insert({ owner_id: user.id, video_id: video.id, name: 'Player principal' })
    .select('player_key')
    .single();

  return NextResponse.json({
    video: { ...video, players: player ? [{ player_key: player.player_key }] : [] },
    tus: tusAuth(bunny.guid)
  });
}
