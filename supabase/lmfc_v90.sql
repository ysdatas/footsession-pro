/* ============================================================
   LMFC Performance — lmfc_v90.sql (n° 108) : suivi des blessures d'un joueur
   À exécuter après lmfc_v89.sql (et lmfc_v82.sql). Rejouable et transactionnelle.
   Retour arrière : lmfc_v90_retour.sql (l'historique est perdu, le statut reste).

   Historique des blessures, des DATES seulement (décision du 10/12/2026 : pas de
   type, pas de zone, aucune donnée médicale ; le statut reste « Blessé » seul) :
     - player_blessures : une ligne par blessure, debut (premier jour blessé) et
       fin (jour où le statut a été levé ; vide = en cours). Au plus une en cours
       par joueur ;
     - tenue par la base : poser le statut (player_set_blesse) ouvre une ligne,
       changer sa date la suit, le lever (player_unset_blesse) la ferme ; posé et
       levé le même jour (erreur) : la ligne disparaît. Les joueurs déjà blessés
       reçoivent leur ligne en cours au passage de la migration ;
     - antécédents : player_blessure_save(joueur, id, debut, fin) ajoute ou corrige
       une blessure passée (fin obligatoire, jamais dans le futur, jamais à
       cheval sur une autre) ; player_blessure_delete(id) la retire ; la blessure
       en cours, elle, suit le statut. Même staff que le statut
       (player_blesse_can_set, lmfc_v81.sql) ;
     - player_blessures_list(joueur) : l'historique, avec la durée en jours et
       les séances notées « Blessé » sur la période (RLS de attendance) ;
     - lecture : comme le statut (ce staff pour les joueurs qu'il voit, le joueur
       pour lui-même ; jamais le lecteur). Aucune écriture directe.
   Trois règles lecteur (lmfc_v22.sql) sur la table.
   Témoin : player_blessures_list() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

create table if not exists public.player_blessures (
  id         bigint generated always as identity primary key,
  player_id  bigint not null references public.players on delete cascade,
  club_id    bigint not null references public.clubs on delete cascade,
  debut      date not null,
  fin        date,
  saisi_par  uuid,                                  -- sans clé étrangère, comme player_blesse.pose_par
  saisi_le   timestamptz not null default now(),
  check (fin is null or fin >= debut)
);
create index if not exists player_blessures_player_idx on public.player_blessures (player_id, debut desc);
create unique index if not exists player_blessures_open_idx on public.player_blessures (player_id) where fin is null;

alter table public.player_blessures enable row level security;
drop policy if exists player_blessures_read on public.player_blessures;
create policy player_blessures_read on public.player_blessures for select using (
  club_id = (select public.my_club_id())
  and (player_id in (select public.my_player_ids())
       or ((select public.has_role('admin', 'coach', 'prepa', 'analyste', 'reathle')) and public.player_level(player_id) <> 'aucun')));
drop policy if exists lecteur_no_insert on public.player_blessures;
drop policy if exists lecteur_no_update on public.player_blessures;
drop policy if exists lecteur_no_delete on public.player_blessures;
create policy lecteur_no_insert on public.player_blessures as restrictive for insert to authenticated
  with check (not (select public.is_lecteur()));
create policy lecteur_no_update on public.player_blessures as restrictive for update to authenticated
  using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()));
create policy lecteur_no_delete on public.player_blessures as restrictive for delete to authenticated
  using (not (select public.is_lecteur()));
revoke all on public.player_blessures from anon, authenticated;
grant select on public.player_blessures to authenticated;

-- ------------------------------------------------------------
-- 1) Le statut tient la blessure en cours
-- ------------------------------------------------------------
create or replace function public.player_blesse_history()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Europe/Paris')::date;
begin
  if tg_op = 'INSERT' then
    -- Une blessure passée saisie à la main qui chevauche : elle s'arrête ce jour-là (fin = reprise).
    update public.player_blessures set fin = new.depuis
     where player_id = new.player_id and fin is not null and debut < new.depuis and fin > new.depuis;
    delete from public.player_blessures where player_id = new.player_id and fin is not null and debut >= new.depuis;
    insert into public.player_blessures (player_id, club_id, debut, saisi_par)
    values (new.player_id, new.club_id, new.depuis, new.pose_par)
    on conflict (player_id) where fin is null do update set debut = excluded.debut;
  elsif tg_op = 'UPDATE' then
    update public.player_blessures set debut = new.depuis where player_id = new.player_id and fin is null;
  else
    delete from public.player_blessures where player_id = old.player_id and fin is null and debut >= v_today;
    update public.player_blessures set fin = greatest(v_today, debut) where player_id = old.player_id and fin is null;
  end if;
  return null;
end; $$;
drop trigger if exists trg_player_blesse_history on public.player_blesse;
create trigger trg_player_blesse_history after insert or update of depuis or delete on public.player_blesse
  for each row execute function public.player_blesse_history();

-- Joueurs déjà blessés : leur blessure en cours.
insert into public.player_blessures (player_id, club_id, debut, saisi_par, saisi_le)
select b.player_id, b.club_id, b.depuis, b.pose_par, b.pose_le from public.player_blesse b
 where not exists (select 1 from public.player_blessures x where x.player_id = b.player_id and x.fin is null);

-- ------------------------------------------------------------
-- 2) Antécédents : ajouter, corriger, retirer une blessure passée
-- ------------------------------------------------------------
create or replace function public.player_blessure_save(p_player bigint, p_id bigint, p_debut date, p_fin date)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_id bigint;
begin
  if not public.player_blesse_can_set(p_player) then
    raise exception 'Vous ne pouvez pas modifier les blessures de ce joueur.' using errcode = '42501';
  end if;
  if p_debut is null or p_fin is null then
    raise exception 'Indiquez le début et la fin de la blessure.' using errcode = '22023';
  end if;
  if p_fin < p_debut then
    raise exception 'La fin doit venir après le début.' using errcode = '22023';
  end if;
  if p_fin > v_today then
    raise exception 'Une blessure passée ne peut pas finir dans le futur : pour une blessure en cours, cochez « Blessé ».' using errcode = '22023';
  end if;
  if p_debut < v_today - 3650 then
    raise exception 'La date ne peut pas remonter à plus de dix ans.' using errcode = '22023';
  end if;
  if p_id is not null and not exists (select 1 from public.player_blessures where id = p_id and player_id = p_player and fin is not null) then
    raise exception 'Blessure introuvable, ou en cours (elle suit le statut « Blessé »).' using errcode = '22023';
  end if;
  if exists (select 1 from public.player_blessures
              where player_id = p_player and id is distinct from p_id
                and debut < p_fin and coalesce(fin, 'infinity'::date) > p_debut) then
    raise exception 'Ces dates chevauchent une autre blessure de ce joueur.' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.player_blessures (player_id, club_id, debut, fin, saisi_par)
    select p.id, p.club_id, p_debut, p_fin, auth.uid() from public.players p where p.id = p_player
    returning id into v_id;
  else
    update public.player_blessures set debut = p_debut, fin = p_fin, saisi_par = auth.uid(), saisi_le = now()
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end; $$;

create or replace function public.player_blessure_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_player bigint;
begin
  select player_id into v_player from public.player_blessures where id = p_id and fin is not null;
  if v_player is null or not public.player_blesse_can_set(v_player) then
    raise exception 'Vous ne pouvez pas retirer cette blessure.' using errcode = '42501';
  end if;
  delete from public.player_blessures where id = p_id;
end; $$;

-- ------------------------------------------------------------
-- 3) Lecture : l'historique avec durée et séances manquées
-- ------------------------------------------------------------
create or replace function public.player_blessures_list(p_player bigint)
returns table (id bigint, debut date, fin date, jours integer, seances integer)
language sql stable security invoker set search_path = public as $$
  select b.id, b.debut, b.fin,
         (coalesce(b.fin, (now() at time zone 'Europe/Paris')::date) - b.debut)::integer,
         (select count(*)::integer from public.attendance a join public.sessions s on s.id = a.session_id
           where a.player_id = b.player_id and a.statut = 'blesse'
             and s.date_seance >= b.debut and (b.fin is null or s.date_seance < b.fin))
    from public.player_blessures b
   where b.player_id = p_player
   order by b.debut desc;
$$;

do $$
declare f text;
begin
  foreach f in array array['player_blessure_save(bigint, bigint, date, date)', 'player_blessure_delete(bigint)', 'player_blessures_list(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function public.player_blesse_history() from public, anon, authenticated;

commit;
