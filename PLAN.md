# SLeads VSL Platform — Plan de producto y arquitectura (producción)

Objetivo: pasar del player embebible (ya en v1.1.0) a una **plataforma completa tipo VTurb** para uso propio profesional: subir cientos de vídeos, organizarlos en campañas, configurar players desde un panel, embeberlos en cualquier landing, medirlo todo (retención, play rate, CTA) y correr tests A/B — sin tocar el código de las landings para cada cambio.

---

## 1. Visión del producto

**Lo que ya existe (base sólida, no se tira nada):**
- `slplayer.js` v1.1.0: player embebible completo con eventos, beacon de métricas, consent GDPR.
- Generador de embeds (se convierte en el editor de players del panel).
- Guía de integración.

**Lo que construye este plan:**

| Módulo | Qué hace |
|---|---|
| **Librería de vídeos** | Subes un MP4 desde el panel → se transcodifica solo a HLS multi-resolución → queda listo con miniatura y duración |
| **Campañas/carpetas** | Organización jerárquica: campaña → vídeos → players |
| **Players (configs)** | Un vídeo puede tener N players (configs distintas de CTA, headline, turbo…). Editor visual con preview en vivo |
| **Embed dinámico** | Una línea en la landing; la config vive en el servidor. Cambias el CTA desde el panel y todas las landings se actualizan sin tocarlas |
| **Analytics** | Curva de retención, funnel impresión→play→pitch→CTA, desglose por dispositivo/país/UTM, comparación entre players |
| **A/B testing** | Variantes de headline/thumbnail/turbo/CTA con asignación determinista y ganador por significancia estadística |

---

## 2. Arquitectura

```
                        ┌─────────────────────────────┐
                        │   DASHBOARD (Next.js)       │
                        │   app.tudominio.com         │
                        │   – login (Supabase Auth)   │
                        │   – vídeos / campañas       │
                        │   – editor de players       │
                        │   – analytics / A/B         │
                        └──────────┬──────────────────┘
                                   │ API (RLS)
        ┌──────────────────────────┼──────────────────────────┐
        │                          │                          │
┌───────▼────────┐        ┌────────▼─────────┐       ┌────────▼────────┐
│  BUNNY STREAM  │        │    SUPABASE      │       │  EDGE FUNCTIONS │
│  vídeo + CDN   │        │  Postgres + Auth │       │  /ingest        │
│  – upload TUS  │◄───────┤  – campaigns     │◄──────┤  /config/:id    │
│  – HLS multi-  │webhook │  – videos        │       │  (ingesta de    │
│    resolución  │        │  – players       │       │   eventos y     │
│  – thumbnails  │        │  – events_raw    │       │   config remota)│
└───────┬────────┘        │  – stats_daily   │       └────────▲────────┘
        │ .m3u8           │  – ab_tests      │                │ beacon + fetch config
        │                 └──────────────────┘                │
┌───────▼──────────────────────────────────────────────────────┴──────┐
│                    LANDING PAGES (las tuyas)                        │
│  <div class="slp-player" data-config="https://.../p/abc123"></div>  │
│  <script src="https://player.tudominio.com/slplayer.js"></script>   │
└─────────────────────────────────────────────────────────────────────┘
```

### Stack elegido (y por qué)

| Pieza | Elección | Motivo |
|---|---|---|
| Vídeo + CDN | **Bunny Stream** | Upload por API (TUS reanudable), transcodifica solo a HLS multi-resolución, genera miniaturas, CDN global, webhook al terminar, precio bajo (~10-30 €/mes al empezar). Elimina todo el pipeline FFmpeg |
| Base de datos + Auth + API | **Supabase** | Postgres real (agregaciones de analytics serias), Auth con magic-link, RLS para seguridad, Edge Functions para ingesta, free tier suficiente para arrancar |
| Dashboard | **Next.js + Recharts** en Vercel o Cloudflare Pages | SPA moderna con SSR opcional, deploy gratis, charts sólidos para retención |
| Player + estáticos | **Bunny pull zone** (`player.tudominio.com`) | slplayer.js + hls.min.js servidos desde tu dominio, sin dependencias de terceros |
| Ingesta de eventos | **Supabase Edge Function** (o Cloudflare Worker si hace falta más escala) | Valida, enriquece (país por cabecera, dispositivo por UA) e inserta en lote |

Alternativas descartadas: Cloudflare Stream (menos control del m3u8), R2+FFmpeg (pipeline manual que no aporta nada a tu caso), backend propio en VPS (mantenimiento innecesario).

---

## 3. Modelo de datos (Postgres / Supabase)

```sql
-- Organización
campaigns   (id uuid pk, name text, parent_id uuid null,      -- carpetas anidables
             created_at timestamptz)

videos      (id uuid pk, campaign_id uuid fk, title text,
             bunny_video_id text, hls_url text, mp4_url text, -- fallback
             thumb_url text, duration_s numeric,
             status text check (uploading|processing|ready|error),
             created_at timestamptz)

-- Un vídeo puede tener N players (configs). El "player_key" corto es el
-- id público que va en el embed (ej. "abc123").
players     (id uuid pk, video_id uuid fk, player_key text unique,
             name text, config jsonb,                          -- todos los data-* del slplayer
             allowed_domains text[],                           -- lock de dominios opcional
             created_at, updated_at timestamptz)

-- A/B
ab_tests    (id uuid pk, player_id uuid fk, status text,       -- draft|running|finished
             goal text,                                        -- unmute|cta_click|milestone_50
             min_confidence numeric default 0.95,
             winner_variant uuid null, started_at, finished_at)

ab_variants (id uuid pk, test_id uuid fk, name text,
             config_patch jsonb,                               -- solo lo que cambia
             weight numeric default 0.5)

-- Métricas (raw particionada por mes; se purga a 90 días tras agregar)
events_raw  (id bigint identity, player_key text, uid text, sid text,
             e text, at numeric, ts timestamptz, page text,
             device text, country text, utm jsonb,
             variant_id uuid null, received_at timestamptz)
             PARTITION BY RANGE (received_at);

-- Agregados que alimentan el dashboard (rollup con pg_cron cada hora)
stats_daily (player_key, day date, impressions int, unmutes int,
             uniques int, cta_views int, cta_clicks int,
             finishes int, avg_watch_s numeric,
             by_device jsonb, by_country jsonb, by_utm jsonb,
             primary key (player_key, day))

retention   (player_key, day date, bucket_s int, viewers int,  -- de los ticks
             primary key (player_key, day, bucket_s))
```

Claves de robustez: `events_raw` particionada por mes + purga a 90 días (el detalle vive en los agregados); rollups idempotentes; índices por `(player_key, received_at)`.

---

## 4. Embed dinámico (la funcionalidad comercial clave)

Hoy el embed lleva ~15 atributos `data-*` hardcodeados en la landing. En la plataforma pasa a:

```html
<div class="slp-player" data-config="https://api.tudominio.com/p/abc123"></div>
<script src="https://player.tudominio.com/slplayer.js" async></script>
```

Flujo:
1. El player detecta `data-config`, hace fetch del JSON de config (cacheado en CDN 60 s).
2. La config contiene todos los `data-*` + la URL HLS + el fallback + el endpoint de ingest.
3. Si hay un A/B activo, la respuesta incluye las variantes; el player asigna variante de forma **determinista** (hash del `uid` → siempre la misma para el mismo visitante) y adjunta `variant_id` a todos los eventos.
4. Cambias headline/CTA/turbo en el panel → 60 s después todas las landings lo sirven. Cero tocar landings.

Cambio necesario en `slplayer.js` (v1.2): soporte `data-config` + asignación de variantes (~80 líneas). Los atributos `data-*` directos siguen funcionando (modo standalone).

---

## 5. Pipeline de métricas

1. **Player** → beacon (ya implementado en v1.1): lotes de eventos + tick de retención cada 10 s, con `uid`/`sid`.
2. **Ingest (Edge Function)** `POST /ingest`: valida shape y player_key, enriquece (país desde cabecera CDN, device desde UA, UTM desde `page`), inserta en lote. Rate limit por IP+uid. Responde 204 en <50 ms.
3. **Rollup (pg_cron, cada hora)**: `events_raw` → `stats_daily` + `retention`. Idempotente (reprocesa el día en curso).
4. **Dashboard** lee solo agregados (rápido con cientos de campañas); el drill-down a raw solo para depurar.

KPIs del panel: play rate (`unmute/impression`), pitch rate (% que llega a `cta_time`), CTA CTR, retención por segundo, finish rate, autoplay bloqueado (`bigplay_shown/impression`), todo filtrable por fechas/dispositivo/país/UTM y comparable entre players.

---

## 6. A/B testing

- **Qué se testea**: cualquier campo de config — headline, thumbnail, turbo, textos/momento del CTA, overlays.
- **Asignación**: determinista por visitante (hash uid + test id → variante). Sin backend en el hot path: la config remota ya trae las variantes.
- **Medición**: cada evento lleva `variant_id`; el rollup separa métricas por variante.
- **Ganador**: test de proporciones (chi-cuadrado / z-test) sobre el goal elegido; el panel marca ganador cuando se supera `min_confidence` y un mínimo de muestra (configurable, p. ej. 200 conversiones). Botón "aplicar ganador" → la config del player adopta el patch ganador y el test se archiva.

---

## 7. Seguridad y robustez de producción

- **Auth del panel**: Supabase Auth (magic link), multi-usuario listo si algún día das acceso a alguien más. RLS en todas las tablas.
- **Ingest público endurecido**: validación estricta del payload, rate limit, tamaño máximo, player_key debe existir; opcional HMAC por player.
- **Domain lock**: `allowed_domains` por player — el config endpoint rechaza referers no autorizados (como hace VTurb).
- **CORS**: config e ingest solo para los dominios de tus landings.
- **Datos**: backups automáticos de Supabase (PITR en plan Pro), réplica de vídeo en Bunny; `events_raw` purgada a 90 días.
- **GDPR**: `uid` first-party aleatorio (no PII), IP no almacenada (solo país derivado), gate de consentimiento ya en el player, todo servido desde tus dominios.
- **Player**: presupuesto de peso <40 KB min+gzip, sin dependencias, `SLP_HLS_URL` propio, `data-src-fallback` siempre configurado desde el panel.
- **Observabilidad**: evento `error` del player ya llega al ingest → panel de salud (errores de carga por dominio/dispositivo).

---

## 8. Fases de construcción

Cada fase termina con algo usable en producción. Estimación en sesiones de trabajo conmigo.

| Fase | Entregable | Depende de | Est. |
|---|---|---|---|
| **F2.1 Cimientos** | Repo git + monorepo (`player/`, `dashboard/`, `supabase/`), proyecto Supabase con schema + RLS + seeds, dominios (`app.`, `player.`, `api.`), deploy vacío del dashboard con login funcionando | Cuentas (ver §10) | 1 sesión |
| **F2.2 Librería de vídeos** | Upload TUS desde el panel → Bunny → webhook → vídeo "ready" con HLS/thumb/duración; campañas/carpetas CRUD | F2.1 + API key Bunny | 1–2 sesiones |
| **F2.3 Players y embed dinámico** | Editor de player (el generador actual evolucionado, con preview en vivo), `player_key`, endpoint `/p/:key` cacheado, slplayer v1.2 con `data-config`, domain lock | F2.2 | 1–2 sesiones |
| **F2.4 Analytics** | Edge Function `/ingest` + rollups + dashboard de métricas (retención, funnel, desgloses, comparador) | F2.3 | 2 sesiones |
| **F2.5 A/B testing** | Variantes en config remota, asignación determinista en player, métricas por variante, cálculo de significancia, "aplicar ganador" | F2.4 | 1–2 sesiones |
| **F2.6 Hardening + QA real** | Rate limits, HMAC, pruebas en iPhone/Android/webviews IG-FB con tu VSL real, minificado del player, alertas de errores | F2.3+ | 1 sesión |

Total: **7–10 sesiones** hasta plataforma completa. Desde F2.3 ya puedes operar campañas reales (subir vídeo → configurar player → embeber); analytics llega en F2.4.

---

## 9. Costes estimados (arranque)

| Servicio | Plan | Coste/mes |
|---|---|---|
| Bunny Stream | pago por uso | ~10–30 € (según tráfico) |
| Supabase | Free → Pro cuando haya volumen | 0 → 25 € |
| Vercel / CF Pages | Free | 0 € |
| Dominio/subdominios | ya lo tienes (screenleads.com) | 0 € |
| **Total** | | **~10–55 €/mes** |

(VTurb cobra desde ~$97/mes: se amortiza el primer mes.)

---

## 10. Qué necesito de David para arrancar F2.1

1. **Cuenta Bunny.net** creada + API key de Stream (2 min: bunny.net → Stream → crear Video Library).
2. **Proyecto Supabase** creado + URL, `anon key` y `service_role key` (2 min: supabase.com → New project).
3. **Subdominios** (acceso DNS de screenleads.com o el dominio que prefieras): `app.`, `player.`, `api.` — pueden esperar a F2.3, al principio valen las URLs de Vercel/Supabase.
4. **Repo GitHub** (o te lo creo local y lo subes tú).
5. Confirmación de este plan (o los cambios que quieras).

Con 1 y 2 en la mano, F2.1 y F2.2 salen del tirón.
