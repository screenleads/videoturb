/**
 * Crea (o actualiza la contraseña de) un usuario del panel usando la
 * Admin API de Supabase con la service role key de .env.local.
 *
 *   node scripts/create-user.mjs email@dominio.com "ContraseñaSegura"
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const raw = readFileSync(join(ROOT, '.env.local'), 'utf8');
const env = {};
for (const line of raw.split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].trim();
}

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Uso: node scripts/create-user.mjs email "contraseña"');
  process.exit(1);
}

const base = env.SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  'Content-Type': 'application/json'
};

// ¿Existe ya?
const q = await fetch(`${base}/auth/v1/admin/users?page=1&per_page=100`, { headers });
if (!q.ok) { console.error('Error listando usuarios:', q.status, await q.text()); process.exit(1); }
const list = await q.json();
const existing = (list.users || []).find((u) => u.email?.toLowerCase() === email.toLowerCase());

if (existing) {
  const r = await fetch(`${base}/auth/v1/admin/users/${existing.id}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ password, email_confirm: true })
  });
  if (!r.ok) { console.error('Error actualizando:', r.status, await r.text()); process.exit(1); }
  console.log(`✅ Usuario ${email} ya existía — contraseña actualizada.`);
} else {
  const r = await fetch(`${base}/auth/v1/admin/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password, email_confirm: true })
  });
  if (!r.ok) { console.error('Error creando:', r.status, await r.text()); process.exit(1); }
  const u = await r.json();
  console.log(`✅ Usuario creado: ${u.email} (id ${u.id})`);
}
