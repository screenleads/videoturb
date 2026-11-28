'use client';

import { useMemo, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/browser';

export default function SettingsPage() {
  const supabase = useMemo(() => supabaseBrowser(), []);
  const [pwd, setPwd] = useState('');
  const [pwd2, setPwd2] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function changePassword(e) {
    e.preventDefault();
    if (pwd.length < 8) { setMsg({ type: 'error', text: 'Mínimo 8 caracteres' }); return; }
    if (pwd !== pwd2) { setMsg({ type: 'error', text: 'Las contraseñas no coinciden' }); return; }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pwd });
    setBusy(false);
    if (error) { setMsg({ type: 'error', text: error.message }); return; }
    setPwd(''); setPwd2('');
    setMsg({ type: 'ok', text: 'Contraseña actualizada' });
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Ajustes</h1>
          <div className="sub">Cuenta y conexiones</div>
        </div>
      </div>

      {msg ? <div className={'msg ' + (msg.type === 'error' ? 'msg-error' : 'msg-ok')}>{msg.text}</div> : null}

      <div className="card" style={{ maxWidth: 480 }}>
        <h2>Cambiar contraseña</h2>
        <form onSubmit={changePassword}>
          <div className="field">
            <label htmlFor="pwd">Nueva contraseña</label>
            <input id="pwd" type="password" value={pwd} onChange={(e) => setPwd(e.target.value)}
                   autoComplete="new-password" required />
          </div>
          <div className="field">
            <label htmlFor="pwd2">Repítela</label>
            <input id="pwd2" type="password" value={pwd2} onChange={(e) => setPwd2(e.target.value)}
                   autoComplete="new-password" required />
          </div>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </form>
      </div>

      <div style={{ height: 18 }} />

      <div className="card" style={{ maxWidth: 480 }}>
        <h2>Conexiones</h2>
        <div className="row-list">
          <div className="row-item">
            <div className="grow">
              <div className="title">Supabase</div>
              <div className="meta"><code>{process.env.NEXT_PUBLIC_SUPABASE_URL}</code></div>
            </div>
            <span className="badge badge-ready">conectado</span>
          </div>
          <div className="row-item">
            <div className="grow">
              <div className="title">Bunny Stream</div>
              <div className="meta">La API key vive solo en el servidor (.env.local)</div>
            </div>
            <span className="badge badge-ready">conectado</span>
          </div>
        </div>
      </div>
    </>
  );
}
