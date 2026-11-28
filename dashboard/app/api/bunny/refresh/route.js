import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { bunnyFetch, mapBunnyStatus, bunnyUrls, BUNNY_LIB } from '@/lib/bunny';

// Consulta el estado de transcodificación en Bunny y actualiza la fila.
// (En producción esto lo hará también el webhook; el polling cubre el dev local.)
export async function POST(req) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  let body;
  try { body = await req.json(); } catch { body = {}; }
  if (!body.id) return NextResponse.json({ error: 'Falta id' }, { status: 400 });

  const { data: video, error } = await supabase
    .from('videos').select('*').eq('id', body.id).single();
  if (error || !video) return NextResponse.json({ error: 'Vídeo no encontrado' }, { status: 404 });
  if (!video.bunny_video_id) return NextResponse.json(video);

  let b;
  try {
    b = await bunnyFetch(`/library/${BUNNY_LIB}/videos/${video.bunny_video_id}`);
  } catch (err) {
    return NextResponse.json({ error: 'Bunny: ' + err.message }, { status: 502 });
  }

  const status = mapBunnyStatus(b);
  const patch = { status };
  if (status === 'ready') {
    Object.assign(patch, bunnyUrls(video.bunny_video_id, b), {
      duration_s: b.length || null,
      width: b.width || null,
      height: b.height || null,
      error_message: null
    });
  } else if (status === 'error') {
    patch.error_message = 'Fallo en la subida o transcodificación (estado Bunny ' + b.status + ')';
  }

  const { data: updated, error: upErr } = await supabase
    .from('videos').update(patch).eq('id', video.id).select().single();
  if (upErr) return NextResponse.json({ error: upErr.message }, { status: 500 });

  return NextResponse.json(updated);
}
