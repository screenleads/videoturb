import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';

export default async function HomePage() {
  const supabase = await createClient();
  const [v, c, p, ready] = await Promise.all([
    supabase.from('videos').select('id', { count: 'exact', head: true }),
    supabase.from('campaigns').select('id', { count: 'exact', head: true }),
    supabase.from('players').select('id', { count: 'exact', head: true }),
    supabase.from('videos').select('id', { count: 'exact', head: true }).eq('status', 'ready')
  ]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Inicio</h1>
          <div className="sub">Estado general de tu plataforma VSL</div>
        </div>
        <Link href="/videos" className="btn btn-primary">+ Subir vídeo</Link>
      </div>

      <div className="tiles">
        <div className="tile">
          <div className="num">{v.count ?? 0}</div>
          <div className="label">Vídeos ({ready.count ?? 0} listos)</div>
        </div>
        <div className="tile">
          <div className="num">{c.count ?? 0}</div>
          <div className="label">Campañas</div>
        </div>
        <div className="tile">
          <div className="num">{p.count ?? 0}</div>
          <div className="label">Players configurados</div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h2>Flujo de trabajo</h2>
        <ol style={{ paddingLeft: 20, lineHeight: 2, color: 'var(--text-dim)' }}>
          <li><Link href="/campaigns">Crea una campaña</Link> para organizar tus VSL.</li>
          <li><Link href="/videos">Sube el MP4</Link> — se transcodifica solo a HLS multi-resolución.</li>
          <li>Copia el código de inserción y pégalo en tu landing.</li>
          <li>Players con configuración remota y métricas: próximas fases (F2.3 / F2.4).</li>
        </ol>
      </div>
    </>
  );
}
