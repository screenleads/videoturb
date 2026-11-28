-- ============================================================================
-- SLeads VSL Platform — schema inicial
-- F2.1: campañas, vídeos, players, A/B, ingesta de eventos y agregados.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------

-- updated_at automático
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- Clave pública corta para los embeds (12 chars url-safe).
-- Va en la landing: data-config=".../p/<player_key>"
create or replace function gen_player_key() returns text
language sql volatile as $$
  select translate(encode(gen_random_bytes(9), 'base64'), '+/=', 'xyz');
$$;

-- ---------------------------------------------------------------------------
-- Campañas (carpetas anidables)
-- ---------------------------------------------------------------------------
create table if not exists campaigns (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  parent_id   uuid references campaigns(id) on delete cascade,
  name        text not null,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists campaigns_owner_idx  on campaigns(owner_id);
create index if not exists campaigns_parent_idx on campaigns(parent_id);

drop trigger if exists campaigns_updated_at on campaigns;
create trigger campaigns_updated_at before update on campaigns
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Vídeos (espejo local de la librería de Bunny Stream)
-- ---------------------------------------------------------------------------
do $$ begin
  create type video_status as enum ('uploading', 'processing', 'ready', 'error');
exception when duplicate_object then null;
end $$;

create table if not exists videos (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references auth.users(id) on delete cascade,
  campaign_id    uuid references campaigns(id) on delete set null,
  title          text not null,
  bunny_video_id text unique,              -- guid en Bunny Stream
  hls_url        text,                     -- .../playlist.m3u8
  mp4_url        text,                     -- fallback (data-src-fallback)
  thumb_url      text,
  duration_s     numeric,
  width          int,
  height         int,
  status         video_status not null default 'uploading',
  error_message  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists videos_owner_idx    on videos(owner_id);
create index if not exists videos_campaign_idx on videos(campaign_id);
create index if not exists videos_status_idx   on videos(status);

drop trigger if exists videos_updated_at on videos;
create trigger videos_updated_at before update on videos
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Players: un vídeo puede tener N configuraciones distintas.
-- `config` guarda los data-* del slplayer (headline, cta, turbo, overlays…).
-- ---------------------------------------------------------------------------
create table if not exists players (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references auth.users(id) on delete cascade,
  video_id        uuid not null references videos(id) on delete cascade,
  player_key      text not null unique default gen_player_key(),
  name            text not null default 'Player principal',
  config          jsonb not null default '{}'::jsonb,
  allowed_domains text[] not null default '{}',   -- vacío = sin restricción
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists players_owner_idx on players(owner_id);
create index if not exists players_video_idx on players(video_id);

drop trigger if exists players_updated_at on players;
create trigger players_updated_at before update on players
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Tests A/B
-- ---------------------------------------------------------------------------
do $$ begin
  create type ab_status as enum ('draft', 'running', 'finished');
exception when duplicate_object then null;
end $$;

create table if not exists ab_tests (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references auth.users(id) on delete cascade,
  player_id      uuid not null references players(id) on delete cascade,
  name           text not null,
  goal           text not null default 'cta_click',   -- unmute | cta_click | milestone_50…
  status         ab_status not null default 'draft',
  min_confidence numeric not null default 0.95,
  min_sample     int not null default 200,
  winner_id      uuid,
  started_at     timestamptz,
  finished_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists ab_tests_player_idx on ab_tests(player_id);

create table if not exists ab_variants (
  id           uuid primary key default gen_random_uuid(),
  test_id      uuid not null references ab_tests(id) on delete cascade,
  name         text not null,
  config_patch jsonb not null default '{}'::jsonb,   -- solo lo que cambia
  weight       numeric not null default 1,
  created_at   timestamptz not null default now()
);
create index if not exists ab_variants_test_idx on ab_variants(test_id);

alter table ab_tests drop constraint if exists ab_tests_winner_fk;
alter table ab_tests add constraint ab_tests_winner_fk
  foreign key (winner_id) references ab_variants(id) on delete set null;

drop trigger if exists ab_tests_updated_at on ab_tests;
create trigger ab_tests_updated_at before update on ab_tests
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Eventos crudos (particionado por mes; se purga a 90 días tras agregar)
-- Lo escribe la Edge Function /ingest con service_role.
-- ---------------------------------------------------------------------------
create table if not exists events_raw (
  id          bigint generated always as identity,
  player_key  text not null,
  uid         text,             -- visitante persistente (anónimo, no PII)
  sid         text,             -- sesión = una carga de página
  e           text not null,    -- impression | unmute | tick | cta_click…
  at          numeric,          -- segundo del vídeo
  ts          timestamptz,      -- reloj del cliente
  received_at timestamptz not null default now(),
  page        text,
  referrer    text,
  device      text,             -- mobile | tablet | desktop
  os          text,
  browser     text,
  country     text,             -- derivado de cabecera CDN (no guardamos IP)
  utm         jsonb,
  variant_id  uuid,
  props       jsonb,
  primary key (id, received_at)
) partition by range (received_at);

create index if not exists events_raw_key_time_idx on events_raw(player_key, received_at desc);
create index if not exists events_raw_uid_idx      on events_raw(uid);

-- Crea la partición mensual que corresponda (idempotente)
create or replace function ensure_events_partition(target date)
returns void language plpgsql as $$
declare
  start_d date := date_trunc('month', target)::date;
  end_d   date := (date_trunc('month', target) + interval '1 month')::date;
  part    text := 'events_raw_' || to_char(start_d, 'YYYY_MM');
begin
  if not exists (select 1 from pg_class where relname = part) then
    execute format(
      'create table %I partition of events_raw for values from (%L) to (%L)',
      part, start_d, end_d);
  end if;
end $$;

-- Particiones del mes actual y los 3 siguientes + default de seguridad
select ensure_events_partition((now() + (n || ' month')::interval)::date)
from generate_series(0, 3) as n;

create table if not exists events_raw_default partition of events_raw default;

-- ---------------------------------------------------------------------------
-- Agregados que alimentan el dashboard
-- ---------------------------------------------------------------------------
create table if not exists stats_daily (
  player_key  text not null,
  day         date not null,
  variant_id  uuid,
  impressions int  not null default 0,
  unmutes     int  not null default 0,
  uniques     int  not null default 0,
  cta_views   int  not null default 0,
  cta_clicks  int  not null default 0,
  finishes    int  not null default 0,
  errors      int  not null default 0,
  avg_watch_s numeric not null default 0,
  by_device   jsonb  not null default '{}'::jsonb,
  by_country  jsonb  not null default '{}'::jsonb,
  by_utm      jsonb  not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (player_key, day, variant_id)
);

-- Curva de retención: espectadores por tramo de N segundos
create table if not exists retention (
  player_key text not null,
  day        date not null,
  variant_id uuid,
  bucket_s   int  not null,
  viewers    int  not null default 0,
  primary key (player_key, day, variant_id, bucket_s)
);

-- ---------------------------------------------------------------------------
-- Row Level Security: cada usuario solo ve lo suyo.
-- La ingesta y el endpoint de config usan service_role (saltan RLS).
-- ---------------------------------------------------------------------------
alter table campaigns   enable row level security;
alter table videos      enable row level security;
alter table players     enable row level security;
alter table ab_tests    enable row level security;
alter table ab_variants enable row level security;
alter table events_raw  enable row level security;
alter table stats_daily enable row level security;
alter table retention   enable row level security;

do $$
declare t text;
begin
  foreach t in array array['campaigns','videos','players','ab_tests'] loop
    execute format('drop policy if exists owner_all on %I', t);
    execute format($f$
      create policy owner_all on %I
        for all to authenticated
        using (owner_id = auth.uid())
        with check (owner_id = auth.uid())
    $f$, t);
  end loop;
end $$;

drop policy if exists owner_all on ab_variants;
create policy owner_all on ab_variants
  for all to authenticated
  using (exists (select 1 from ab_tests t where t.id = test_id and t.owner_id = auth.uid()))
  with check (exists (select 1 from ab_tests t where t.id = test_id and t.owner_id = auth.uid()));

-- Métricas: solo lectura, y solo de players propios
do $$
declare t text;
begin
  foreach t in array array['events_raw','stats_daily','retention'] loop
    execute format('drop policy if exists owner_read on %I', t);
    execute format($f$
      create policy owner_read on %I
        for select to authenticated
        using (exists (select 1 from players p
                       where p.player_key = %I.player_key and p.owner_id = auth.uid()))
    $f$, t, t);
  end loop;
end $$;
