/* ============================================================
   LMFC Performance — lmfc_v88.sql (n° 106) : rappels des séances de réathlé
   À exécuter après lmfc_v87.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v88_retour.sql.

   Phase 7 du plan (project-docs/plan-reathletisation.md, § 5.3, décision 9) :
     - le joueur attribué à une séance de réathlé reçoit un rappel la veille
       à 20 h (heure de Paris) et 2 h avant, si la séance a une heure ; en
       plus de la notification « séance prévue » (lmfc_v84.sql). Rien pour
       une séance déjà marquée faite, un joueur sans compte ou sans appareil ;
     - l'envoi part du Worker, sans page ouverte : son Cron Trigger
       (wrangler.jsonc, toutes les 15 minutes) appelle rehab_reminders_due()
       avec le secret CRON_SECRET. Aucune clé service_role : la base ne garde
       que l'empreinte SHA-256 du secret (cron_keys), posée depuis le SQL
       Editor par cron_secret_set('<le même secret que dans Cloudflare>') ;
     - rehab_reminders : les rappels envoyés (séance, joueur, veille ou avant,
       heure de la séance). Une séance déplacée a droit à de nouveaux rappels.
       Effacés après 30 jours ;
     - au plus 12 rappels par appel, 3 appareils chacun (le Worker gratuit
       permet 50 sous-requêtes) ; les suivants partent au passage suivant.
   Aucune règle de lecture sur les deux tables : seules les fonctions y
   touchent. Trois règles lecteur (lmfc_v22.sql) sur chacune.
   Témoin : rehab_reminders_due({"p_secret":"x"}) par l'API publique :
   42501 (« Refusé. ») si la migration est passée, PGRST202 sinon.
   ============================================================ */
begin;

-- ------------------------------------------------------------
-- 1) Tables
-- ------------------------------------------------------------
create table if not exists public.cron_keys (
  id      smallint primary key default 1 check (id = 1),
  hash    bytea not null check (octet_length(hash) = 32),
  pose_le timestamptz not null default now()
);

create table if not exists public.rehab_reminders (
  session_id bigint not null references public.rehab_sessions on delete cascade,
  player_id  bigint not null references public.players on delete cascade,
  kind       text not null check (kind in ('veille', 'avant')),
  starts_at  timestamp not null,                 -- date et heure de la séance (Paris) au moment du rappel
  sent_at    timestamptz not null default now(),
  primary key (session_id, player_id, kind, starts_at)
);
create index if not exists rehab_reminders_sent_idx on public.rehab_reminders (sent_at);

alter table public.cron_keys enable row level security;
alter table public.rehab_reminders enable row level security;
revoke all on table public.cron_keys from public, anon, authenticated;
revoke all on table public.rehab_reminders from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['cron_keys', 'rehab_reminders'] loop
    execute format('drop policy if exists lecteur_no_insert on public.%I', t);
    execute format('drop policy if exists lecteur_no_update on public.%I', t);
    execute format('drop policy if exists lecteur_no_delete on public.%I', t);
    execute format('create policy lecteur_no_insert on public.%I as restrictive for insert to authenticated with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_update on public.%I as restrictive for update to authenticated using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_delete on public.%I as restrictive for delete to authenticated using (not (select public.is_lecteur()))', t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- 2) Le secret du Worker
-- ------------------------------------------------------------
/* Depuis le SQL Editor seulement (aucun compte connecté, aucun droit donné à l'API).
   Le secret n'est pas gardé, seulement son empreinte. */
create or replace function public.cron_secret_set(p_secret text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    raise exception 'Réglage réservé au SQL Editor.' using errcode = '42501';
  end if;
  if p_secret is null or char_length(p_secret) < 32 then
    raise exception 'Secret trop court : 32 caractères au moins (openssl rand -hex 32).' using errcode = '22023';
  end if;
  insert into public.cron_keys (id, hash, pose_le) values (1, sha256(convert_to(p_secret, 'UTF8')), now())
  on conflict (id) do update set hash = excluded.hash, pose_le = excluded.pose_le;
end; $$;
revoke all on function public.cron_secret_set(text) from public, anon, authenticated;

create or replace function public.cron_secret_check(p_secret text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_secret is null or not exists (select 1 from public.cron_keys
                                      where id = 1 and hash = sha256(convert_to(p_secret, 'UTF8'))) then
    raise exception 'Refusé.' using errcode = '42501';
  end if;
end; $$;
revoke all on function public.cron_secret_check(text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- 3) Rappels dus
-- ------------------------------------------------------------
/* p_now : heure de Paris (paramètre pour les tests). Veille : de 20 h à minuit la veille.
   Avant : de 2 h à 30 minutes avant le début, séance avec heure seulement. Les rappels
   « avant » passent d'abord. Chaque rappel choisi est noté envoyé avant d'être rendu. */
create or replace function public.rehab_reminders_pick(p_now timestamp, p_max integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_out jsonb; v_more boolean;
begin
  delete from public.rehab_reminders where sent_at < now() - interval '30 days';
  with cand as (
    select s.id as session_id, x.player_id, k.kind, s.date_seance + coalesce(s.heure, time '00:00') as starts_at,
           p.auth_user_id as user_id, s.titre, s.heure, s.lieu
      from public.rehab_sessions s
      join public.rehab_session_players x on x.session_id = s.id and x.fait_le is null
      join public.players p on p.id = x.player_id and p.auth_user_id is not null
      cross join (values ('avant'), ('veille')) k(kind)
     where not s.modele and s.date_seance between p_now::date and p_now::date + 1
       and case k.kind
             when 'veille' then p_now >= (s.date_seance - 1) + time '20:00' and p_now < s.date_seance::timestamp
             else s.heure is not null and p_now >= s.date_seance + s.heure - interval '2 hours'
                                      and p_now < s.date_seance + s.heure - interval '30 minutes' end
       and exists (select 1 from public.push_subscriptions ps where ps.user_id = p.auth_user_id)),
  todo as (
    select c.*, row_number() over (order by (c.kind = 'veille'), c.starts_at, c.session_id, c.player_id) as rang,
           count(*) over () as total
      from cand c
     where not exists (select 1 from public.rehab_reminders r where r.session_id = c.session_id and r.player_id = c.player_id
                                                                  and r.kind = c.kind and r.starts_at = c.starts_at)),
  picked as (select * from todo where rang <= p_max),
  marked as (
    insert into public.rehab_reminders (session_id, player_id, kind, starts_at)
    select session_id, player_id, kind, starts_at from picked
    on conflict do nothing
    returning session_id, player_id, kind)
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', case d.kind when 'veille' then 'Séance de réathlé demain'
                     else 'Séance de réathlé à ' || regexp_replace(to_char(d.heure, 'FMHH24" h "MI'), ' h 00$', ' h') end,
           'body', left(d.titre
                        || case when d.kind = 'veille' and d.heure is not null then ', à ' || regexp_replace(to_char(d.heure, 'FMHH24" h "MI'), ' h 00$', ' h') else '' end
                        || coalesce(' · ' || nullif(btrim(d.lieu), ''), ''), 300),
           'url', 'ma-reathle.html',
           'subs', s.subs) order by d.rang), '[]'::jsonb),
         coalesce(max(d.total), 0) > p_max
    into v_out, v_more
    from picked d
    join marked m on m.session_id = d.session_id and m.player_id = d.player_id and m.kind = d.kind
    join lateral (select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)) as subs
                    from (select * from public.push_subscriptions where user_id = d.user_id order by created_at desc limit 3) ps) s
      on s.subs is not null;
  return jsonb_build_object('messages', v_out, 'more', v_more);
end; $$;
revoke all on function public.rehab_reminders_pick(timestamp, integer) from public, anon, authenticated;

-- Appelée par le Worker (clé publique, rôle anon) avec CRON_SECRET.
create or replace function public.rehab_reminders_due(p_secret text, p_max integer default 12)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.cron_secret_check(p_secret);
  return public.rehab_reminders_pick((now() at time zone 'Europe/Paris')::timestamp, least(greatest(coalesce(p_max, 12), 1), 12));
end; $$;
revoke all on function public.rehab_reminders_due(text, integer) from public, authenticated;
grant execute on function public.rehab_reminders_due(text, integer) to anon;

-- Appareils désabonnés (404, 410) vus par le Worker pendant l'envoi.
create or replace function public.rehab_reminders_gone(p_secret text, p_ids bigint[])
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform public.cron_secret_check(p_secret);
  if coalesce(cardinality(p_ids), 0) > 40 then raise exception 'Trop d''appareils.' using errcode = '22023'; end if;
  delete from public.push_subscriptions where id = any(p_ids);
  get diagnostics n = row_count;
  return n;
end; $$;
revoke all on function public.rehab_reminders_gone(text, bigint[]) from public, authenticated;
grant execute on function public.rehab_reminders_gone(text, bigint[]) to anon;

commit;
