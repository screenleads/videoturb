import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { bunnyFetch, BUNNY_LIB } from '@/lib/bunny';

// Elimina el vídeo en Bunny y después la fila local (players en cascada).
export async function POST(req) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  let body;
  try { body = await req.json(); } catch { body = {}; }
  if (!body.id) return NextResponse.json({ error: 'Falta id' }, { status: 400 });

  const { data: video } = await supabase
    .from('videos').select('*').eq('id', body.id).single();
  if (!video) return NextResponse.json({ error: 'Vídeo no encontrado' }, { status: 404 });

  if (video.bunny_video_id) {
    try {
      await bunnyFetch(`/library/${BUNNY_LIB}/videos/${video.bunny_video_id}`, { method: 'DELETE' });
    } catch (err) {
      // Si ya no existe en Bunny (404) seguimos; otros errores abortan
      if (!/Bunny 404/.test(err.message)) {
        return NextResponse.json({ error: err.message }, { status: 502 });
      }
    }
  }

  const { error } = await supabase.from('videos').delete().eq('id', video.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
