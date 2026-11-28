'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as tus from 'tus-js-client';
import { supabaseBrowser } from '@/lib/supabase/browser';

const STATUS_LABEL = {
  uploading: 'Subiendo',
  processing: 'Procesando',
  ready: 'Listo',
  error: 'Error'
};

function fmtDur(s) {
  if (!s) return '';
  s = Math.round(s);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function playerKeyOf(v) {
  return (v.players && v.players[0] && v.players[0].player_key) || null;
}

export default function VideosPage() {
  const supabase = useMemo(() => supabaseBrowser(), []);
  const [videos, setVideos] = useState([]);
  const [folders, setFolders] = useState([]);
  const [folderId, setFolderId] = useState(null);        // null = raíz
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null);

  // Subida
  const [showUpload, setShowUpload] = useState(false);
  const [upl, setUpl] = useState(null);
  const [title, setTitle] = useState('');
  const fileRef = useRef(null);

  // Interacciones
  const [menuOpen, setMenuOpen] = useState(null);        // id de vídeo o 'folder-<id>'
  const [moveOpen, setMoveOpen] = useState(false);
  const [dragId, setDragId] = useState(null);            // vídeo que se está arrastrando
  const [dragOver, setDragOver] = useState(null);        // carpeta (o 'root') bajo el cursor
  const [renaming, setRenaming] = useState(null);        // { type: 'video'|'folder', id, value }
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const videosRef = useRef([]);
  useEffect(() => { videosRef.current = videos; }, [videos]);

  const folder = folders.find((f) => f.id === folderId) || null;
  const currentVideos = videos.filter((v) => (folderId ? v.campaign_id === folderId : !v.campaign_id));
  const folderCount = useMemo(() => {
    const m = {};
    videos.forEach((v) => { if (v.campaign_id) m[v.campaign_id] = (m[v.campaign_id] || 0) + 1; });
    return m;
  }, [videos]);

  async function load() {
    const [v, c] = await Promise.all([
      supabase.from('videos').select('*, players(player_key)').order('created_at', { ascending: false }),
      supabase.from('campaigns').select('id, name').order('name')
    ]);
    if (v.data) setVideos(v.data);
    if (c.data) setFolders(c.data);
    setLoading(false);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line

  // Cierra menús al hacer clic fuera
  useEffect(() => {
    function close(e) {
      if (!e.target.closest?.('.menu-wrap')) { setMenuOpen(null); setMoveOpen(false); }
    }
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  // Polling de transcodificación
  async function refreshOne(id) {
    try {
      const r = await fetch('/api/bunny/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      if (!r.ok) return;
      const row = await r.json();
      setVideos((vs) => vs.map((v) => (v.id === row.id ? { ...v, ...row } : v)));
    } catch {}
  }
  useEffect(() => {
    const t = setInterval(() => {
      videosRef.current
        .filter((v) => v.status === 'processing' || v.status === 'uploading')
        .forEach((v) => refreshOne(v.id));
    }, 6000);
    return () => clearInterval(t);
  }, []); // eslint-disable-line

  /* ---------- Subida ---------- */
  async function startUpload() {
    const file = fileRef.current?.files?.[0];
    if (!file) { setMsg({ type: 'error', text: 'Elige un archivo de vídeo primero' }); return; }
    const t = title.trim() || file.name.replace(/\.[^.]+$/, '');
    setMsg(null);
    setUpl({ title: t, pct: 0 });

    let payload;
    try {
      const res = await fetch('/api/bunny/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: t, campaignId: folderId })
      });
      if (!res.ok) throw new Error((await res.json()).error || res.statusText);
      payload = await res.json();
    } catch (err) {
      setUpl(null);
      setMsg({ type: 'error', text: 'No se pudo crear el vídeo: ' + err.message });
      return;
    }

    setVideos((vs) => [payload.video, ...vs]);
    setTitle('');
    if (fileRef.current) fileRef.current.value = '';

    const upload = new tus.Upload(file, {
      endpoint: payload.tus.endpoint,
      headers: payload.tus.headers,
      metadata: { filetype: file.type || 'video/mp4', title: t },
      chunkSize: 20 * 1024 * 1024,
      retryDelays: [0, 3000, 6000, 12000, 24000],
      onError(err) {
        setUpl(null);
        setMsg({ type: 'error', text: 'Error subiendo a Bunny: ' + err.message });
        refreshOne(payload.video.id);
      },
      onProgress(sent, total) {
        setUpl((u) => (u ? { ...u, pct: Math.round((sent / total) * 100) } : u));
      },
      async onSuccess() {
        setUpl(null);
        setShowUpload(false);
        setMsg({ type: 'ok', text: `«${t}» subido — transcodificando (se actualiza solo)` });
        await refreshOne(payload.video.id);
      }
    });
    upload.start();
  }

  /* ---------- Acciones de vídeo ---------- */
  async function removeVideo(v) {
    if (!confirm(`¿Eliminar «${v.title}»? Se borra también de Bunny y sus métricas dejarán de verse.`)) return;
    const r = await fetch('/api/bunny/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: v.id })
    });
    if (r.ok) setVideos((vs) => vs.filter((x) => x.id !== v.id));
    else setMsg({ type: 'error', text: 'No se pudo eliminar: ' + ((await r.json()).error || r.statusText) });
  }

  async function copyEmbed(v) {
    const key = playerKeyOf(v);
    if (!key) return;
    const snippet = [
      `<div class="slp-player" data-config="${window.location.origin}/api/p/${key}"></div>`,
      '<script src="https://TU-CDN.com/slplayer.js" async><' + '/script>'
    ].join('\n');
    try {
      await navigator.clipboard.writeText(snippet);
      setMsg({ type: 'ok', text: 'Embed copiado — pégalo una vez en tu landing; la config vive en el panel' });
    } catch {
      setMsg({ type: 'error', text: 'No se pudo copiar' });
    }
  }

  async function saveRename() {
    if (!renaming) return;
    const value = renaming.value.trim();
    if (!value) { setRenaming(null); return; }
    const table = renaming.type === 'video' ? 'videos' : 'campaigns';
    const field = renaming.type === 'video' ? 'title' : 'name';
    const { error } = await supabase.from(table).update({ [field]: value }).eq('id', renaming.id);
    if (error) setMsg({ type: 'error', text: error.message });
    setRenaming(null);
    load();
  }

  async function moveVideo(v, destId) {
    const { error } = await supabase.from('videos').update({ campaign_id: destId }).eq('id', v.id);
    if (error) { setMsg({ type: 'error', text: error.message }); return; }
    setMenuOpen(null); setMoveOpen(false);
    setVideos((vs) => vs.map((x) => (x.id === v.id ? { ...x, campaign_id: destId } : x)));
  }

  // Soltar un vídeo arrastrado sobre una carpeta (o sobre la raíz)
  async function dropVideo(e, destId) {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || dragId;
    setDragOver(null);
    setDragId(null);
    if (!id) return;
    const v = videos.find((x) => x.id === id);
    if (!v || v.campaign_id === destId) return;
    await moveVideo(v, destId);
    const dest = destId ? folders.find((f) => f.id === destId)?.name : 'la raíz';
    setMsg({ type: 'ok', text: `«${v.title}» movido a ${destId ? '📁 ' + dest : dest}` });
  }

  /* ---------- Carpetas ---------- */
  async function createFolder(e) {
    e.preventDefault();
    const n = newFolderName.trim();
    if (!n) return;
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('campaigns').insert({ name: n, owner_id: user.id });
    if (error) { setMsg({ type: 'error', text: error.message }); return; }
    setNewFolderName('');
    setNewFolderOpen(false);
    load();
  }

  async function removeFolder(f) {
    const count = folderCount[f.id] || 0;
    const extra = count ? ` Sus ${count} vídeo(s) pasarán a la raíz (no se borran).` : '';
    if (!confirm(`¿Eliminar la carpeta «${f.name}»?${extra}`)) return;
    const { error } = await supabase.from('campaigns').delete().eq('id', f.id);
    if (error) { setMsg({ type: 'error', text: error.message }); return; }
    if (folderId === f.id) setFolderId(null);
    load();
  }

  /* ---------- Render ---------- */
  return (
    <>
      <div className="page-head">
        <div className="crumbs">
          <a onClick={() => setFolderId(null)}
             className={dragOver === 'root' ? 'drag-over' : ''}
             onDragOver={(e) => { if (dragId && folderId) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragOver('root'); } }}
             onDragLeave={() => setDragOver((x) => (x === 'root' ? null : x))}
             onDrop={(e) => dropVideo(e, null)}>
            🎬 Mis vídeos
          </a>
          {folder ? (<><span className="sep">/</span><span>📁 {folder.name}</span></>) : null}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {!folder ? (
            <button className="btn" onClick={() => setNewFolderOpen((x) => !x)}>+ Nueva carpeta</button>
          ) : null}
          <button className="btn btn-primary" onClick={() => setShowUpload((x) => !x)}>⬆ Subir vídeo</button>
        </div>
      </div>

      {msg ? <div className={'msg ' + (msg.type === 'error' ? 'msg-error' : 'msg-ok')}>{msg.text}</div> : null}

      {newFolderOpen ? (
        <div className="card" style={{ marginBottom: 16 }}>
          <form className="form-row" onSubmit={createFolder}>
            <div className="field">
              <label>Nombre de la carpeta</label>
              <input type="text" autoFocus value={newFolderName} placeholder="Ej.: Oferta Enero — Tráfico frío"
                     onChange={(e) => setNewFolderName(e.target.value)} />
            </div>
            <button className="btn btn-primary" type="submit">Crear</button>
          </form>
        </div>
      ) : null}

      {showUpload ? (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Subir vídeo {folder ? `a «${folder.name}»` : 'a la raíz'}</h2>
          <div className="form-row">
            <div className="field">
              <label>Título</label>
              <input type="text" value={title} placeholder="(por defecto, el nombre del archivo)"
                     onChange={(e) => setTitle(e.target.value)} disabled={!!upl} />
            </div>
            <div className="field">
              <label>Archivo</label>
              <input type="file" ref={fileRef} accept="video/*" disabled={!!upl} />
            </div>
            <button className="btn btn-primary" onClick={startUpload} disabled={!!upl}>
              {upl ? 'Subiendo…' : 'Subir'}
            </button>
          </div>
          {upl ? (
            <div className="upload-progress">
              <div className="track"><div className="fill" style={{ width: upl.pct + '%' }} /></div>
              <div className="label">«{upl.title}» — {upl.pct}% (subida directa a Bunny, reanudable)</div>
            </div>
          ) : null}
        </div>
      ) : null}

      {loading ? <div className="empty">Cargando…</div> : (
        <>
          {/* Carpetas (solo en la raíz) */}
          {!folder && folders.length ? (
            <>
            <div className="folder-grid">
              {folders.map((f) => (
                <div className={'folder-card' + (dragOver === f.id ? ' drag-over' : '')}
                     key={f.id}
                     onClick={() => setFolderId(f.id)}
                     onDragOver={(e) => { if (dragId) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDragOver(f.id); } }}
                     onDragLeave={() => setDragOver((x) => (x === f.id ? null : x))}
                     onDrop={(e) => dropVideo(e, f.id)}>
                  <span className="ico">📁</span>
                  <div>
                    {renaming?.type === 'folder' && renaming.id === f.id ? (
                      <input type="text" autoFocus value={renaming.value}
                             onClick={(e) => e.stopPropagation()}
                             onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                             onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(null); }}
                             onBlur={saveRename} />
                    ) : (
                      <>
                        <div className="fname">{f.name}</div>
                        <div className="fcount">{folderCount[f.id] || 0} vídeo(s)</div>
                      </>
                    )}
                  </div>
                  <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
                    <button className="menu-btn" onClick={() => setMenuOpen(menuOpen === 'folder-' + f.id ? null : 'folder-' + f.id)}>⋮</button>
                    {menuOpen === 'folder-' + f.id ? (
                      <div className="menu">
                        <button onClick={() => { setRenaming({ type: 'folder', id: f.id, value: f.name }); setMenuOpen(null); }}>✏️ Renombrar</button>
                        <button className="danger" onClick={() => { setMenuOpen(null); removeFolder(f); }}>🗑 Eliminar carpeta</button>
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            <div className="drag-hint">💡 Arrastra un vídeo y suéltalo sobre una carpeta para moverlo (o usa su menú ⋮ → «Mover a…»). Dentro de una carpeta, arrástralo hasta «🎬 Mis vídeos» para sacarlo.</div>
            </>
          ) : null}

          {/* Vídeos de la vista actual */}
          {!currentVideos.length ? (
            <div className="empty">
              {folder ? 'Esta carpeta está vacía. Sube un vídeo o mueve uno desde su menú ⋮.' :
                'No hay vídeos en la raíz. Pulsa «⬆ Subir vídeo» para añadir tu primera VSL.'}
            </div>
          ) : (
            <div className="video-grid">
              {currentVideos.map((v) => {
                const key = playerKeyOf(v);
                return (
                  <div className={'video-card' + (dragId === v.id ? ' dragging' : '')}
                       key={v.id}
                       draggable={!renaming}
                       onDragStart={(e) => {
                         setDragId(v.id);
                         e.dataTransfer.setData('text/plain', v.id);
                         e.dataTransfer.effectAllowed = 'move';
                       }}
                       onDragEnd={() => { setDragId(null); setDragOver(null); }}>
                    <div className="video-thumb" style={v.thumb_url ? { backgroundImage: `url("${v.thumb_url}")` } : undefined}>
                      {!v.thumb_url ? '🎬' : null}
                      {v.duration_s ? <span className="dur">{fmtDur(v.duration_s)}</span> : null}
                    </div>
                    <div className="video-body">
                      {renaming?.type === 'video' && renaming.id === v.id ? (
                        <input type="text" autoFocus value={renaming.value}
                               onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                               onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(null); }}
                               onBlur={saveRename} />
                      ) : (
                        <div className="video-title">{v.title}</div>
                      )}
                      <div className="video-meta" style={{ justifyContent: 'space-between' }}>
                        <span>
                          <span className={'badge badge-' + v.status}>{STATUS_LABEL[v.status] || v.status}</span>
                          {v.width ? <span style={{ marginLeft: 8 }}>{v.width}×{v.height}</span> : null}
                        </span>
                        <span className="menu-wrap">
                          <button className="menu-btn" onClick={() => { setMenuOpen(menuOpen === v.id ? null : v.id); setMoveOpen(false); }}>⋮</button>
                          {menuOpen === v.id ? (
                            <div className="menu">
                              {v.status === 'ready' && key ? (
                                <>
                                  <a href={`/players/${key}`}>🎛 Configurar player</a>
                                  <a href={`/analytics?player=${key}`}>📊 Ver analytics</a>
                                  <button onClick={() => { copyEmbed(v); setMenuOpen(null); }}>📋 Copiar embed</button>
                                  <a href={v.hls_url} target="_blank" rel="noreferrer">↗ Abrir HLS</a>
                                  <div className="sep" />
                                </>
                              ) : (
                                <button onClick={() => { refreshOne(v.id); setMenuOpen(null); }}>🔄 Actualizar estado</button>
                              )}
                              <button onClick={() => { setRenaming({ type: 'video', id: v.id, value: v.title }); setMenuOpen(null); }}>✏️ Renombrar</button>
                              <button onClick={() => setMoveOpen((x) => !x)}>📁 Mover a…</button>
                              {moveOpen ? (
                                <div className="sub">
                                  {folderId ? <button onClick={() => moveVideo(v, null)}>🎬 Raíz (sin carpeta)</button> : null}
                                  {folders.filter((f) => f.id !== v.campaign_id).map((f) => (
                                    <button key={f.id} onClick={() => moveVideo(v, f.id)}>📁 {f.name}</button>
                                  ))}
                                  {!folders.length ? <button disabled>No hay carpetas</button> : null}
                                </div>
                              ) : null}
                              <div className="sep" />
                              <button className="danger" onClick={() => { setMenuOpen(null); removeVideo(v); }}>🗑 Eliminar</button>
                            </div>
                          ) : null}
                        </span>
                      </div>
                      {v.status === 'error' && v.error_message ? (
                        <div style={{ color: 'var(--danger)', fontSize: 12 }}>{v.error_message}</div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
}
