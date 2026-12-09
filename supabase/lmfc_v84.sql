/* ============================================================
   LMFC Performance — lmfc_v84.sql (n° 102) : séances de réathlétisation
   À exécuter après lmfc_v83.sql (indépendante d'elle : seule compte la suite
   v80 → v81 → v82). Rejouable et transactionnelle.
   Retour arrière : lmfc_v84_retour.sql (les séances de réathlé sont perdues).

   Phase 3 du plan (project-docs/plan-reathletisation.md) :
     - rehab_sessions : une séance datée, attribuée à un ou plusieurs joueurs,
       ou un modèle (modele = true, sans date ni joueur) : le répertoire ;
     - rehab_blocks : ses exercices, dans l'ordre (consignes, séries,
       répétitions, durée, repos, charge) ;
     - rehab_session_players : à qui elle est attribuée ; le joueur y note
       « faite », sa RPE (1 à 10) et son ressenti, par rehab_session_done()
       seulement, jusqu'à J+2 comme le RPE d'équipe (rpe_open, lmfc_v70.sql).
       La charge = durée × RPE, dans le Suivi RPE (décision 7) ;
     - droits : admin et réathlé lisent toutes les séances du club ; le
       réathlé écrit les siennes, l'admin toutes ; coach, prépa, analyste
       lisent celles de leurs joueurs (player_level <> 'aucun') ; jamais le
       lecteur ; le joueur, seulement par my_rehab_sessions(), sans les notes
       du staff ; un joueur attribué : de ce club, pas extérieur, vu par
       celui qui écrit ;
     - rehab_session_save(id, données) : la séance, ses blocs et ses joueurs
       en une fois, sous la RLS de l'appelant (security invoker) ;
     - notification « séance prévue » : la file du calendrier (lmfc_v30.sql),
       kind 'reathle' : attribuée, modifiée (titre, date, heure, lieu),
       retirée ou supprimée ; seulement à partir d'aujourd'hui, seulement
       depuis l'application. La page appelle ensuite /api/push/calendar,
       comme le calendrier : aucun changement dans le Worker ;
     - corbeille : une séance supprimée y va avec ses blocs et ses joueurs.
   Trois règles lecteur (lmfc_v22.sql) sur chaque table.
   Témoin : my_rehab_sessions() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

-- ------------------------------------------------------------
-- 1) Tables
-- ------------------------------------------------------------
create table if not exists public.rehab_sessions (
  id          bigint generated always as identity primary key,
  club_id     bigint not null references public.clubs on delete cascade,
  titre       text not null check (char_length(btrim(titre)) between 1 and 120),
  date_seance date,
  heure       time,
  duree_min   integer check (duree_min between 1 and 600),
  lieu        text check (char_length(lieu) <= 120),
  objectif    text check (char_length(objectif) <= 500),
  notes_staff text check (char_length(notes_staff) <= 2000),
  modele      boolean not null default false,
  cree_depuis bigint references public.rehab_sessions on delete set null,
  created_by  uuid default auth.uid(),            -- sans clé étrangère, comme player_blesse.pose_par
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint rehab_sessions_modele_check check (modele = (date_seance is null))
);
create index if not exists rehab_sessions_club_date_idx on public.rehab_sessions (club_id, date_seance);

create table if not exists public.rehab_blocks (
  id          bigint generated always as identity primary key,
  session_id  bigint not null references public.rehab_sessions on delete cascade,
  club_id     bigint not null references public.clubs on delete cascade,
  ordre       smallint not null default 0,
  titre       text not null check (char_length(btrim(titre)) between 1 and 120),
  consignes   text check (char_length(consignes) <= 2000),
  series      smallint check (series between 1 and 50),
  repetitions text check (char_length(repetitions) <= 30),
  duree_sec   integer check (duree_sec between 1 and 7200),
  repos_sec   integer check (repos_sec between 0 and 3600),
  charge      text check (char_length(charge) <= 60)
);
create index if not exists rehab_blocks_session_idx on public.rehab_blocks (session_id, ordre);

create table if not exists public.rehab_session_players (
  id          bigint generated always as identity primary key,
  session_id  bigint not null references public.rehab_sessions on delete cascade,
  player_id   bigint not null references public.players on delete cascade,
  club_id     bigint not null references public.clubs on delete cascade,
  fait_le     timestamptz,
  rpe         smallint check (rpe between 1 and 10),
  ressenti    text check (char_length(ressenti) <= 500),
  rpe_par     uuid,                                -- RPE saisie par le staff (plus tard) ; null : le joueur
  constraint rehab_session_players_uniq unique (session_id, player_id)
);
create index if not exists rehab_session_players_player_idx on public.rehab_session_players (player_id);

-- ------------------------------------------------------------
-- 2) Cohérence : club de la séance, modèle sans joueur, dates de mise à jour
-- ------------------------------------------------------------
create or replace function public.rehab_sessions_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  new.titre := btrim(new.titre);
  if tg_op = 'UPDATE' then
    new.club_id := old.club_id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.updated_at := now();
    if new.modele and exists (select 1 from public.rehab_session_players x where x.session_id = new.id) then
      raise exception 'Un modèle n’est attribué à personne : retirez d’abord les joueurs.' using errcode = '22023';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_rehab_sessions_keep on public.rehab_sessions;
create trigger trg_rehab_sessions_keep before insert or update on public.rehab_sessions
  for each row execute function public.rehab_sessions_keep();

-- Blocs et joueurs : le club de leur séance ; un joueur jamais sur un modèle.
create or replace function public.rehab_child_keep()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_club bigint; v_modele boolean;
begin
  select s.club_id, s.modele into v_club, v_modele from public.rehab_sessions s where s.id = new.session_id;
  new.club_id := v_club;
  if tg_table_name = 'rehab_session_players' then
    if v_modele then
      raise exception 'Un modèle n’est attribué à personne.' using errcode = '22023';
    end if;
    if tg_op = 'UPDATE' then new.session_id := old.session_id; new.player_id := old.player_id; end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_rehab_blocks_keep on public.rehab_blocks;
create trigger trg_rehab_blocks_keep before insert or update on public.rehab_blocks
  for each row execute function public.rehab_child_keep();
drop trigger if exists trg_rehab_session_players_keep on public.rehab_session_players;
create trigger trg_rehab_session_players_keep before insert or update on public.rehab_session_players
  for each row execute function public.rehab_child_keep();
revoke all on function public.rehab_sessions_keep() from public, anon, authenticated;
revoke all on function public.rehab_child_keep() from public, anon, authenticated;

-- ------------------------------------------------------------
-- 3) Droits
-- ------------------------------------------------------------
-- Qui écrit cette séance : l'admin du club, le réathlé qui l'a créée.
create or replace function public.rehab_can_write(p_session bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(not public.is_lecteur() and exists (
    select 1 from public.rehab_sessions s
     where s.id = p_session and s.club_id = public.my_club_id()
       and (public.has_role('admin') or (public.has_role('reathle') and s.created_by = auth.uid()))), false);
$$;
-- Un joueur qu'on peut lui attribuer : de ce club, pas extérieur, vu par celui qui écrit.
create or replace function public.rehab_player_ok(p_player bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(exists (
    select 1 from public.players p
     where p.id = p_player and p.club_id = public.my_club_id() and not coalesce(p.exterieur, false)
       and public.player_level(p.id) <> 'aucun'), false);
$$;
revoke all on function public.rehab_can_write(bigint) from public, anon;
revoke all on function public.rehab_player_ok(bigint) from public, anon;
grant execute on function public.rehab_can_write(bigint) to authenticated;
grant execute on function public.rehab_player_ok(bigint) to authenticated;

alter table public.rehab_sessions enable row level security;
alter table public.rehab_blocks enable row level security;
alter table public.rehab_session_players enable row level security;

-- Séances : admin et réathlé, tout le club ; coach, prépa, analyste, celles de leurs joueurs.
-- (Les joueurs attribués sont lus sans passer par la règle de rehab_session_players : pas de boucle.)
drop policy if exists rehab_sessions_read on public.rehab_sessions;
create policy rehab_sessions_read on public.rehab_sessions for select using (
  club_id = (select public.my_club_id())
  and ((select public.has_role('admin', 'reathle'))
       or ((select public.has_role('coach', 'prepa', 'analyste'))
           and exists (select 1 from public.rehab_session_players x
                        where x.session_id = rehab_sessions.id and public.player_level(x.player_id) <> 'aucun'))));
drop policy if exists rehab_sessions_insert on public.rehab_sessions;
create policy rehab_sessions_insert on public.rehab_sessions for insert with check (
  club_id = (select public.my_club_id()) and (select public.has_role('admin', 'reathle')) and created_by = auth.uid());
drop policy if exists rehab_sessions_update on public.rehab_sessions;
create policy rehab_sessions_update on public.rehab_sessions for update
  using (public.rehab_can_write(id)) with check (club_id = (select public.my_club_id()));
drop policy if exists rehab_sessions_delete on public.rehab_sessions;
create policy rehab_sessions_delete on public.rehab_sessions for delete using (public.rehab_can_write(id));

-- Blocs : lus avec leur séance ; écrits par qui écrit la séance.
drop policy if exists rehab_blocks_read on public.rehab_blocks;
create policy rehab_blocks_read on public.rehab_blocks for select using (
  exists (select 1 from public.rehab_sessions s where s.id = rehab_blocks.session_id));
drop policy if exists rehab_blocks_insert on public.rehab_blocks;
create policy rehab_blocks_insert on public.rehab_blocks for insert with check (public.rehab_can_write(session_id));
drop policy if exists rehab_blocks_update on public.rehab_blocks;
create policy rehab_blocks_update on public.rehab_blocks for update
  using (public.rehab_can_write(session_id)) with check (public.rehab_can_write(session_id));
drop policy if exists rehab_blocks_delete on public.rehab_blocks;
create policy rehab_blocks_delete on public.rehab_blocks for delete using (public.rehab_can_write(session_id));

-- Joueurs attribués : pas de mise à jour directe (RPE et ressenti : rehab_session_done).
drop policy if exists rehab_session_players_read on public.rehab_session_players;
create policy rehab_session_players_read on public.rehab_session_players for select using (
  club_id = (select public.my_club_id())
  and ((select public.has_role('admin', 'reathle'))
       or ((select public.has_role('coach', 'prepa', 'analyste')) and public.player_level(player_id) <> 'aucun')));
drop policy if exists rehab_session_players_insert on public.rehab_session_players;
create policy rehab_session_players_insert on public.rehab_session_players for insert with check (
  public.rehab_can_write(session_id) and public.rehab_player_ok(player_id));
drop policy if exists rehab_session_players_delete on public.rehab_session_players;
create policy rehab_session_players_delete on public.rehab_session_players for delete using (public.rehab_can_write(session_id));

-- Lecteur : aucune écriture (lmfc_v22.sql), table par table comme lmfc_v50.sql.
do $$
declare t text;
begin
  foreach t in array array['rehab_sessions', 'rehab_blocks', 'rehab_session_players'] loop
    execute format('drop policy if exists lecteur_no_insert on public.%I', t);
    execute format('drop policy if exists lecteur_no_update on public.%I', t);
    execute format('drop policy if exists lecteur_no_delete on public.%I', t);
    execute format('create policy lecteur_no_insert on public.%I as restrictive for insert to authenticated with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_update on public.%I as restrictive for update to authenticated using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_delete on public.%I as restrictive for delete to authenticated using (not (select public.is_lecteur()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
grant select, insert, update, delete on public.rehab_sessions to authenticated;
grant select, insert, update, delete on public.rehab_blocks to authenticated;
grant select, insert, delete on public.rehab_session_players to authenticated;

-- ------------------------------------------------------------
-- 4) Enregistrer une séance, ses blocs et ses joueurs en une fois
-- ------------------------------------------------------------
/* p_id null : nouvelle séance. p_data : { titre, date_seance, heure, duree_min, lieu, objectif,
   notes_staff, modele, cree_depuis, players: [id…], blocks: [{ titre, consignes, series,
   repetitions, duree_sec, repos_sec, charge }…] }. Security invoker : la RLS de l'appelant décide.
   Un joueur retiré perd sa réponse ; un joueur gardé la garde. */
create or replace function public.rehab_session_save(p_id bigint, p_data jsonb)
returns bigint language plpgsql security invoker set search_path = public as $$
declare
  v_id      bigint := p_id;
  v_modele  boolean := coalesce((p_data->>'modele')::boolean, false);
  v_date    date := case when coalesce((p_data->>'modele')::boolean, false) then null else nullif(p_data->>'date_seance', '')::date end;
  v_players bigint[] := coalesce((select array_agg(distinct (x)::bigint) from jsonb_array_elements_text(coalesce(p_data->'players', '[]')) x), '{}');
begin
  if not v_modele and v_date is null then
    raise exception 'La date de la séance est obligatoire.' using errcode = '22023';
  end if;
  if v_modele and cardinality(v_players) > 0 then
    raise exception 'Un modèle n’est attribué à personne.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.rehab_sessions (club_id, titre, date_seance, heure, duree_min, lieu, objectif, notes_staff, modele, cree_depuis, created_by)
    values (public.my_club_id(), p_data->>'titre', v_date, nullif(p_data->>'heure', '')::time, nullif(p_data->>'duree_min', '')::integer,
            nullif(btrim(p_data->>'lieu'), ''), nullif(btrim(p_data->>'objectif'), ''), nullif(btrim(p_data->>'notes_staff'), ''),
            v_modele, nullif(p_data->>'cree_depuis', '')::bigint, auth.uid())
    returning id into v_id;
  else
    -- Retirer les joueurs avant de faire d'une séance un modèle.
    delete from public.rehab_session_players where session_id = v_id and not (player_id = any(v_players));
    update public.rehab_sessions set titre = p_data->>'titre', date_seance = v_date, heure = nullif(p_data->>'heure', '')::time,
           duree_min = nullif(p_data->>'duree_min', '')::integer, lieu = nullif(btrim(p_data->>'lieu'), ''),
           objectif = nullif(btrim(p_data->>'objectif'), ''), notes_staff = nullif(btrim(p_data->>'notes_staff'), ''), modele = v_modele
     where id = v_id;
    if not found then
      raise exception 'Séance introuvable, ou vous ne pouvez pas la modifier.' using errcode = '42501';
    end if;
  end if;
  delete from public.rehab_blocks where session_id = v_id;
  insert into public.rehab_blocks (session_id, club_id, ordre, titre, consignes, series, repetitions, duree_sec, repos_sec, charge)
  select v_id, 0, (b.n - 1)::smallint, b.j->>'titre', nullif(btrim(b.j->>'consignes'), ''), nullif(b.j->>'series', '')::smallint,
         nullif(btrim(b.j->>'repetitions'), ''), nullif(b.j->>'duree_sec', '')::integer, nullif(b.j->>'repos_sec', '')::integer,
         nullif(btrim(b.j->>'charge'), '')
    from jsonb_array_elements(coalesce(p_data->'blocks', '[]')) with ordinality as b(j, n);
  insert into public.rehab_session_players (session_id, player_id, club_id)
  select v_id, x, 0 from unnest(v_players) x
  on conflict (session_id, player_id) do nothing;
  return v_id;
end; $$;
revoke all on function public.rehab_session_save(bigint, jsonb) from public, anon;
grant execute on function public.rehab_session_save(bigint, jsonb) to authenticated;

-- ------------------------------------------------------------
-- 5) Le joueur : ses séances, « faite », RPE et ressenti
-- ------------------------------------------------------------
create or replace function public.my_rehab_sessions(p_from date default null, p_to date default null)
returns table (id bigint, player_id bigint, titre text, date_seance date, heure time, duree_min integer, lieu text,
               objectif text, fait_le timestamptz, rpe smallint, ressenti text, rpe_staff boolean, blocks jsonb)
language sql stable security definer set search_path = public as $$
  select s.id, x.player_id, s.titre, s.date_seance, s.heure, s.duree_min, s.lieu, s.objectif,
         x.fait_le, x.rpe, x.ressenti, x.rpe_par is not null,
         coalesce((select jsonb_agg(jsonb_build_object('titre', b.titre, 'consignes', b.consignes, 'series', b.series,
                     'repetitions', b.repetitions, 'duree_sec', b.duree_sec, 'repos_sec', b.repos_sec, 'charge', b.charge) order by b.ordre, b.id)
                     from public.rehab_blocks b where b.session_id = s.id), '[]'::jsonb)
    from public.rehab_session_players x
    join public.rehab_sessions s on s.id = x.session_id and not s.modele
   where x.player_id in (select public.my_player_ids())
     and (p_from is null or s.date_seance >= p_from)
     and (p_to is null or s.date_seance <= p_to)
   order by s.date_seance, s.heure nulls last, s.id;
$$;
revoke all on function public.my_rehab_sessions(date, date) from public, anon;
grant execute on function public.my_rehab_sessions(date, date) to authenticated;

/* p_rpe null : « pas faite » (tout est effacé). Sinon : faite, RPE de 1 à 10, du jour de la
   séance à J+2 (rpe_open), comme le RPE d'équipe. */
create or replace function public.rehab_session_done(p_session bigint, p_rpe integer, p_ressenti text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_date date;
begin
  select s.date_seance into v_date
    from public.rehab_session_players x join public.rehab_sessions s on s.id = x.session_id
   where x.session_id = p_session and x.player_id in (select public.my_player_ids());
  if not found then
    raise exception 'Séance introuvable pour ce joueur.' using errcode = '42501';
  end if;
  if p_rpe is not null and (p_rpe < 1 or p_rpe > 10) then
    raise exception 'La RPE va de 1 à 10.' using errcode = '22023';
  end if;
  if not public.rpe_open(v_date) then
    raise exception 'Cette séance ne se note que le jour même et les deux jours suivants.' using errcode = '22023';
  end if;
  update public.rehab_session_players x
     set fait_le = case when p_rpe is null then null else coalesce(x.fait_le, now()) end,
         rpe = p_rpe, rpe_par = null,
         ressenti = case when p_rpe is null then null else nullif(left(btrim(coalesce(p_ressenti, '')), 500), '') end
   where x.session_id = p_session and x.player_id in (select public.my_player_ids());
end; $$;
revoke all on function public.rehab_session_done(bigint, integer, text) from public, anon;
grant execute on function public.rehab_session_done(bigint, integer, text) to authenticated;

-- ------------------------------------------------------------
-- 6) Notification « séance prévue » : la file du calendrier (lmfc_v30.sql)
-- ------------------------------------------------------------
alter table public.calendar_notifs drop constraint if exists calendar_notifs_kind_check;
alter table public.calendar_notifs add constraint calendar_notifs_kind_check check (kind in ('seance', 'evenement', 'reathle'));

-- lmfc_v30.sql + 'reathle'.
create or replace function public.calendar_notif_title(p_action text, p_kind text, p_n integer)
returns text language sql immutable set search_path = public as $$
  select case when p_kind = 'reathle' then
    case when p_n = 1 then
      case p_action when 'ajout' then 'Séance de réathlé prévue' when 'modif' then 'Séance de réathlé modifiée' else 'Séance de réathlé annulée' end
    else p_n || ' séances de réathlé ' || case p_action when 'ajout' then 'prévues' when 'modif' then 'modifiées' else 'annulées' end end
  when p_n = 1 then
    case p_action when 'ajout' then case p_kind when 'seance' then 'Nouvelle séance' else 'Nouvel événement' end
                  when 'modif' then case p_kind when 'seance' then 'Séance modifiée' else 'Événement modifié' end
                  else case p_kind when 'seance' then 'Séance annulée' else 'Événement annulé' end end
  else p_n || ' ' || case p_kind
    when 'seance' then 'séances ' || case p_action when 'ajout' then 'ajoutées' when 'modif' then 'modifiées' else 'annulées' end
    else 'événements ' || case p_action when 'ajout' then 'ajoutés' when 'modif' then 'modifiés' else 'annulés' end end
  end;
$$;
revoke all on function public.calendar_notif_title(text, text, integer) from public, anon, authenticated;

/* Met en file : séance p_session, action, joueurs (null : tous ceux de la séance). Rien depuis le
   SQL Editor, rien pour un modèle ou une séance passée, rien pour un joueur sans compte.
   Un ajout remplace une modification encore en file (et inversement, la modification n'est pas
   ajoutée) : le joueur reçoit « prévue », une seule fois. */
create or replace function public.rehab_notify(p_session bigint, p_action text, p_players bigint[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare s record;
begin
  if auth.uid() is null then return; end if;
  select * into s from public.rehab_sessions where id = p_session;
  if not found or s.modele or s.date_seance < (now() at time zone 'Europe/Paris')::date then return; end if;
  if p_action = 'ajout' then
    delete from public.calendar_notifs n
     where n.created_by = auth.uid() and n.sent_at is null and n.kind = 'reathle' and n.item_id = p_session
       and n.action = 'modif' and n.player_id = any(p_players);
  end if;
  insert into public.calendar_notifs (club_id, created_by, player_id, action, kind, item_id, titre, date_cal, heure)
  select s.club_id, auth.uid(), p.id, p_action, 'reathle', s.id, s.titre, s.date_seance, s.heure
    from public.rehab_session_players x join public.players p on p.id = x.player_id and p.auth_user_id is not null
   where x.session_id = p_session and (p_players is null or x.player_id = any(p_players))
     and not (p_action = 'modif' and exists (select 1 from public.calendar_notifs n
               where n.created_by = auth.uid() and n.sent_at is null and n.kind = 'reathle' and n.item_id = p_session
                 and n.action = 'ajout' and n.player_id = p.id));
end; $$;
revoke all on function public.rehab_notify(bigint, text, bigint[]) from public, anon, authenticated;

-- Attribuée : en fin de transaction (la séance a alors son titre et sa date définitifs).
create or replace function public.rehab_players_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.rehab_session_players x where x.id = new.id) then
      perform public.rehab_notify(new.session_id, 'ajout', array[new.player_id]);
    end if;
    return null;
  end if;
  -- Retirée. Séance supprimée : elle n'est plus visible ici, rehab_sessions_notify s'en est chargé.
  perform public.rehab_notify(old.session_id, 'annul', array[old.player_id]);
  return old;
end; $$;
drop trigger if exists rehab_notify_ins on public.rehab_session_players;
create constraint trigger rehab_notify_ins after insert on public.rehab_session_players
  deferrable initially deferred for each row execute function public.rehab_players_notify();
drop trigger if exists rehab_notify_del on public.rehab_session_players;
create trigger rehab_notify_del before delete on public.rehab_session_players
  for each row execute function public.rehab_players_notify();

-- Modifiée (titre, date, heure, lieu) ou supprimée.
create or replace function public.rehab_sessions_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    perform public.rehab_notify(new.id, 'modif');
    return null;
  end if;
  perform public.rehab_notify(old.id, 'annul');
  return old;
end; $$;
drop trigger if exists rehab_notify_upd on public.rehab_sessions;
create constraint trigger rehab_notify_upd after update on public.rehab_sessions
  deferrable initially deferred for each row
  when (old.titre is distinct from new.titre or old.date_seance is distinct from new.date_seance
        or old.heure is distinct from new.heure or old.lieu is distinct from new.lieu)
  execute function public.rehab_sessions_notify();
drop trigger if exists rehab_notify_del on public.rehab_sessions;
create trigger rehab_notify_del before delete on public.rehab_sessions
  for each row execute function public.rehab_sessions_notify();
revoke all on function public.rehab_players_notify() from public, anon, authenticated;
revoke all on function public.rehab_sessions_notify() from public, anon, authenticated;

-- ------------------------------------------------------------
-- 7) Corbeille : la séance avec ses blocs et ses joueurs (lmfc_v5.sql)
-- ------------------------------------------------------------
drop trigger if exists trash_capture on public.rehab_sessions;
create trigger trash_capture before delete on public.rehab_sessions
  for each row execute function public.trash_capture('root', '');
drop trigger if exists trash_capture on public.rehab_blocks;
create trigger trash_capture before delete on public.rehab_blocks
  for each row execute function public.trash_capture('child', 'rehab_sessions:session_id');
drop trigger if exists trash_capture on public.rehab_session_players;
create trigger trash_capture before delete on public.rehab_session_players
  for each row execute function public.trash_capture('child', 'rehab_sessions:session_id|players:player_id');

-- lmfc_v42.sql + les séances de réathlé.
create or replace function public.trash_right(p_tbl text)
returns boolean language sql security definer stable set search_path = public as $$
  select case p_tbl
    when 'teams' then public.is_club_admin()
    when 'players' then public.is_club_admin()
    when 'sessions' then public.can_edit_team_content()
    when 'procedures' then public.can_edit_team_content()
    when 'matches' then public.can_edit_team_content()
    when 'exercise_templates' then public.can_edit_team_content()
    when 'player_career' then public.can_edit_players()
    when 'player_videos' then public.can_manage_player_videos()
    when 'video_sequences' then public.can_manage_player_videos()
    when 'player_performance_notes' then public.can_manage_plans()
    when 'program_exercises' then public.can_manage_plans()
    when 'rehab_sessions' then public.has_role('admin', 'reathle')
    else false
  end;
$$;
revoke all on function public.trash_right(text) from public, anon;
grant execute on function public.trash_right(text) to authenticated;

commit;
