-- ============================================================================
-- 0002: Analytics — pitch time, player por defecto por vídeo y funciones RPC
-- que alimentan el dashboard (retención, desgloses, timeline, funnel, horas,
-- espectadores en vivo). Todas verifican propiedad vía auth.uid().
-- ============================================================================

-- Momento del pitch (para Pitch Retention / Pitch Audience)
alter table players add column if not exists pitch_time_s numeric;

-- Cada vídeo existente recibe un player por defecto: su player_key es el id
-- público que usan el embed y las métricas.
insert into players (owner_id, video_id, name)
select v.owner_id, v.id, 'Player principal'
from videos v
where not exists (select 1 from players p where p.video_id = v.id);

-- ---------------------------------------------------------------------------
-- Guard de propiedad (las funciones son security definer y saltan RLS,
-- así que comprueban explícitamente que el caller es dueño del player)
-- ---------------------------------------------------------------------------
create or replace function _assert_player_owner(p_key text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (
    select 1 from players where player_key = p_key and owner_id = auth.uid()
  ) then
    raise exception 'No autorizado para este player';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Resumen: tarjetas de métricas
-- ---------------------------------------------------------------------------
create or replace function analytics_summary(p_key text, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_dur numeric;
  v_pitch numeric;
  result jsonb;
begin
  perform _assert_player_owner(p_key);

  select v.duration_s, p.pitch_time_s into v_dur, v_pitch
  from players p left join videos v on v.id = p.video_id
  where p.player_key = p_key;

  with ev as (
    select * from events_raw
    where player_key = p_key and received_at >= p_from and received_at < p_to
  ),
  watch as (
    select sid, max(at) as w from ev where e = 'tick' group by sid
  )
  select jsonb_build_object(
    'views',             (select count(*) from ev where e = 'impression'),
    'unique_views',      (select count(distinct uid) from ev where e = 'impression'),
    'plays',             (select count(*) from ev where e = 'unmute'),
    'unique_plays',      (select count(distinct uid) from ev where e = 'unmute'),
    'cta_views',         (select count(*) from ev where e = 'cta_view'),
    'cta_clicks',        (select count(*) from ev where e = 'cta_click'),
    'unique_cta_clicks', (select count(distinct uid) from ev where e = 'cta_click'),
    'finishes',          (select count(*) from ev where e = 'ended'),
    'errors',            (select count(*) from ev where e = 'error'),
    'avg_watch_s',       coalesce((select avg(w) from watch), 0),
    'duration_s',        coalesce(v_dur, 0),
    'pitch_time_s',      v_pitch,
    'pitch_audience',    case when v_pitch is not null
                              then (select count(*) from watch where w >= v_pitch)
                              else null end
  ) into result;
  return result;
end $$;

-- ---------------------------------------------------------------------------
-- Curva de retención: espectadores únicos por tramo de p_bucket segundos
-- ---------------------------------------------------------------------------
create or replace function analytics_retention(p_key text, p_from timestamptz, p_to timestamptz, p_bucket int default 10)
returns table(bucket_s int, viewers bigint)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _assert_player_owner(p_key);
  return query
    select (floor(at / p_bucket) * p_bucket)::int, count(distinct sid)
    from events_raw
    where player_key = p_key and e = 'tick' and at is not null
      and received_at >= p_from and received_at < p_to
    group by 1
    order by 1;
end $$;

-- ---------------------------------------------------------------------------
-- Desglose por dimensión: country | device | os | browser | source
-- ---------------------------------------------------------------------------
create or replace function analytics_breakdown(p_key text, p_from timestamptz, p_to timestamptz, p_dim text)
returns table(dim text, views bigint, unique_views bigint, plays bigint, unique_plays bigint, avg_watch_s numeric)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _assert_player_owner(p_key);
  return query
  with base as (
    select coalesce(nullif(case p_dim
             when 'country' then er.country
             when 'device'  then er.device
             when 'os'      then er.os
             when 'browser' then er.browser
             when 'source'  then er.utm->>'source'
           end, ''), '—') as d,
           er.e, er.uid, er.sid, er.at
    from events_raw er
    where er.player_key = p_key and er.received_at >= p_from and er.received_at < p_to
  ),
  watch as (
    select b.d, b.sid, max(b.at) as w from base b where b.e = 'tick' group by b.d, b.sid
  )
  select b.d,
         count(*) filter (where b.e = 'impression'),
         count(distinct b.uid) filter (where b.e = 'impression'),
         count(*) filter (where b.e = 'unmute'),
         count(distinct b.uid) filter (where b.e = 'unmute'),
         coalesce((select avg(w.w) from watch w where w.d = b.d), 0)
  from base b
  group by b.d
  order by 2 desc;
end $$;

-- ---------------------------------------------------------------------------
-- Línea temporal por día (zona Europe/Madrid)
-- ---------------------------------------------------------------------------
create or replace function analytics_timeline(p_key text, p_from timestamptz, p_to timestamptz)
returns table(day date, views bigint, plays bigint, cta_clicks bigint)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _assert_player_owner(p_key);
  return query
    select (received_at at time zone 'Europe/Madrid')::date,
           count(*) filter (where e = 'impression'),
           count(*) filter (where e = 'unmute'),
           count(*) filter (where e = 'cta_click')
    from events_raw
    where player_key = p_key and received_at >= p_from and received_at < p_to
      and e in ('impression', 'unmute', 'cta_click')
    group by 1
    order by 1;
end $$;

-- ---------------------------------------------------------------------------
-- Mejores horas: plays por día de semana x franja de 2 horas
-- ---------------------------------------------------------------------------
create or replace function analytics_best_times(p_key text, p_from timestamptz, p_to timestamptz)
returns table(dow int, slot2h int, plays bigint)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _assert_player_owner(p_key);
  return query
    select extract(dow from received_at at time zone 'Europe/Madrid')::int,
           (extract(hour from received_at at time zone 'Europe/Madrid')::int / 2),
           count(*)
    from events_raw
    where player_key = p_key and e = 'unmute'
      and received_at >= p_from and received_at < p_to
    group by 1, 2;
end $$;

-- ---------------------------------------------------------------------------
-- Espectadores en vivo: sesiones con tick en los últimos 75 s
-- ---------------------------------------------------------------------------
create or replace function analytics_live(p_key text)
returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare n bigint;
begin
  perform _assert_player_owner(p_key);
  select count(distinct sid) into n
  from events_raw
  where player_key = p_key and e = 'tick'
    and received_at > now() - interval '75 seconds';
  return n;
end $$;

-- Solo usuarios autenticados pueden ejecutarlas (auth.uid() null -> excepción)
revoke execute on function _assert_player_owner(text) from public;
revoke execute on function analytics_summary(text, timestamptz, timestamptz) from public;
revoke execute on function analytics_retention(text, timestamptz, timestamptz, int) from public;
revoke execute on function analytics_breakdown(text, timestamptz, timestamptz, text) from public;
revoke execute on function analytics_timeline(text, timestamptz, timestamptz) from public;
revoke execute on function analytics_best_times(text, timestamptz, timestamptz) from public;
revoke execute on function analytics_live(text) from public;

grant execute on function analytics_summary(text, timestamptz, timestamptz) to authenticated;
grant execute on function analytics_retention(text, timestamptz, timestamptz, int) to authenticated;
grant execute on function analytics_breakdown(text, timestamptz, timestamptz, text) to authenticated;
grant execute on function analytics_timeline(text, timestamptz, timestamptz) to authenticated;
grant execute on function analytics_best_times(text, timestamptz, timestamptz) to authenticated;
grant execute on function analytics_live(text) to authenticated;
