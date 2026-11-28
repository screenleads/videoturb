/**
 * Aplica las migraciones de supabase/migrations contra el Postgres del proyecto.
 * Registra lo aplicado en la tabla _migrations para poder re-ejecutar sin daño.
 *
 *   node scripts/db-push.mjs
 *
 * Toma las credenciales de .env.local. Si defines DATABASE_URL, la usa tal cual;
 * si no, prueba el host directo y los poolers regionales de Supabase.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv() {
  const out = {};
  const raw = readFileSync(join(ROOT, '.env.local'), 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].trim();
  }
  return out;
}

const env = loadEnv();
const ref = (env.SUPABASE_URL || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
const password = env.SUPABASE_DB_PASSWORD;

if (!ref) { console.error('No pude deducir el project ref de SUPABASE_URL'); process.exit(1); }
if (!password) { console.error('Falta SUPABASE_DB_PASSWORD en .env.local'); process.exit(1); }

// Candidatos de conexión: directo (IPv6) y poolers por región (IPv4).
const REGIONS = ['eu-central-1', 'eu-central-2', 'eu-west-1', 'eu-west-2', 'eu-west-3',
                 'eu-north-1', 'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2',
                 'ca-central-1', 'sa-east-1', 'ap-south-1', 'ap-southeast-1',
                 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2'];
const candidates = [];

// Si pegas la cadena del panel (botón Connect) en DATABASE_URL, usamos su host
// y usuario pero SIEMPRE la contraseña de SUPABASE_DB_PASSWORD: así da igual que
// dejes el marcador [YOUR-PASSWORD] y evitamos líos de URL-encoding.
if (env.DATABASE_URL) {
  try {
    const u = new URL(env.DATABASE_URL.replace(/^postgres(ql)?:\/\//, 'http://'));
    candidates.push({
      label: `DATABASE_URL (${u.hostname}:${u.port || 5432})`,
      cfg: {
        host: u.hostname,
        port: Number(u.port || 5432),
        user: decodeURIComponent(u.username || 'postgres'),
        password,
        database: (u.pathname || '/postgres').slice(1) || 'postgres',
        ssl: { rejectUnauthorized: false }
      }
    });
  } catch {
    candidates.push({ label: 'DATABASE_URL (cruda)', cfg: { connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } } });
  }
}
candidates.push({
  label: 'directo db.' + ref + '.supabase.co',
  cfg: { host: `db.${ref}.supabase.co`, port: 5432, user: 'postgres', password, database: 'postgres', ssl: { rejectUnauthorized: false } }
});
for (const r of REGIONS) {
  for (const prefix of ['aws-0', 'aws-1']) {
    candidates.push({
      label: `pooler ${prefix}-${r}`,
      cfg: { host: `${prefix}-${r}.pooler.supabase.com`, port: 5432, user: `postgres.${ref}`, password, database: 'postgres', ssl: { rejectUnauthorized: false } }
    });
  }
}

async function connect() {
  for (const c of candidates) {
    const client = new pg.Client({ ...c.cfg, connectionTimeoutMillis: 8000, statement_timeout: 120000 });
    try {
      await client.connect();
      console.log(`✅ Conectado vía ${c.label}`);
      return client;
    } catch (err) {
      const msg = String(err.message).split('\n')[0];
      console.log(`   ✗ ${c.label}: ${msg}`);
      try { await client.end(); } catch {}
    }
  }
  return null;
}

const client = await connect();
if (!client) {
  console.error('\nNo se pudo conectar a Postgres.');
  console.error('Copia la cadena de conexión desde el panel de Supabase');
  console.error('(botón "Connect" → Session pooler) y añádela a .env.local como DATABASE_URL=...');
  process.exit(1);
}

try {
  await client.query(`
    create table if not exists _migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )`);

  const done = new Set(
    (await client.query('select name from _migrations')).rows.map(r => r.name)
  );

  const dir = join(ROOT, 'supabase', 'migrations');
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();

  for (const f of files) {
    if (done.has(f)) { console.log(`⏭  ${f} (ya aplicada)`); continue; }
    process.stdout.write(`▶  ${f} … `);
    const sql = readFileSync(join(dir, f), 'utf8');
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into _migrations(name) values ($1)', [f]);
      await client.query('commit');
      console.log('OK');
    } catch (err) {
      await client.query('rollback');
      console.log('FALLO');
      console.error('\n' + err.message);
      if (err.position) {
        const pos = Number(err.position);
        console.error('Contexto: …' + sql.slice(Math.max(0, pos - 160), pos + 160).replace(/\s+/g, ' ') + '…');
      }
      process.exit(1);
    }
  }

  const tables = await client.query(`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name`);
  console.log('\nTablas en public:');
  for (const t of tables.rows) console.log('  · ' + t.table_name);
} finally {
  await client.end();
}
