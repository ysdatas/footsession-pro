/* ============================================================
   LMFC Performance — lmfc_v81.sql (n° 99) : statut « Blessé » d'un joueur
   À exécuter après lmfc_v80.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v81_retour.sql (les statuts posés sont perdus).

   Un statut, rien d'autre : blessé ou pas blessé (décision du 07/12/2026,
   project-docs/plan-reathletisation.md). Aucune information sur la blessure.
     - player_blesse : une ligne = joueur blessé ; pas de ligne = pas blessé.
       depuis : jour à partir duquel il est blessé (choisi en cochant,
       aujourd'hui par défaut, jamais dans le futur, un an en arrière au plus) ;
       pose_par, pose_le : qui l'a changé, quand ;
     - écriture seulement par player_set_blesse(joueur, depuis) et
       player_unset_blesse(joueur) :
         admin et réathlé : tout joueur qu'ils voient (player_level <> 'aucun') ;
         coach, prépa, analyste : les joueurs qu'ils modifient (leurs équipes,
         player_level = 'modification') ;
         jamais le lecteur ni le joueur ; jamais un joueur extérieur ;
     - lecture : ce même staff pour les joueurs qu'il voit, et le joueur pour
       lui-même ; jamais le lecteur.
   Le lien avec les séances (présence « Blessé » d'office, plus de RPE) vient
   avec lmfc_v82.sql.
   Témoin : player_set_blesse() (refusée à anon : 42501).
   ============================================================ */
begin;

create table if not exists public.player_blesse (
  player_id bigint primary key references public.players on delete cascade,
  club_id   bigint not null references public.clubs on delete cascade,
  depuis    date not null,
  pose_par  uuid,                                  -- sans clé étrangère, comme rpe_reminders.sent_by
  pose_le   timestamptz not null default now()
);
create index if not exists player_blesse_club_idx on public.player_blesse (club_id);

alter table public.player_blesse enable row level security;
drop policy if exists player_blesse_read on public.player_blesse;
create policy player_blesse_read on public.player_blesse for select using (
  club_id = (select public.my_club_id())
  and (player_id in (select public.my_player_ids())
       or ((select public.has_role('admin', 'coach', 'prepa', 'analyste', 'reathle')) and public.player_level(player_id) <> 'aucun')));
-- Lecteur : aucune écriture (lmfc_v22.sql) ; de toute façon, aucun droit direct d'écriture.
drop policy if exists lecteur_no_insert on public.player_blesse;
drop policy if exists lecteur_no_update on public.player_blesse;
drop policy if exists lecteur_no_delete on public.player_blesse;
create policy lecteur_no_insert on public.player_blesse as restrictive for insert to authenticated
  with check (not (select public.is_lecteur()));
create policy lecteur_no_update on public.player_blesse as restrictive for update to authenticated
  using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()));
create policy lecteur_no_delete on public.player_blesse as restrictive for delete to authenticated
  using (not (select public.is_lecteur()));
revoke all on public.player_blesse from anon, authenticated;
grant select on public.player_blesse to authenticated;

-- Qui peut changer le statut de ce joueur (la page s'en sert aussi pour montrer la case).
create or replace function public.player_blesse_can_set(p_player bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    not public.is_lecteur()
    and exists (select 1 from public.players p
                 where p.id = p_player and p.club_id = public.my_club_id() and not coalesce(p.exterieur, false))
    and case
      when public.has_role('admin', 'reathle') then public.player_level(p_player) <> 'aucun'
      when public.has_role('coach', 'prepa', 'analyste') then public.player_level(p_player) = 'modification'
      else false
    end, false);
$$;

create or replace function public.player_set_blesse(p_player bigint, p_depuis date default null)
returns date language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_depuis date := coalesce(p_depuis, (now() at time zone 'Europe/Paris')::date);
begin
  if not public.player_blesse_can_set(p_player) then
    raise exception 'Vous ne pouvez pas changer le statut de ce joueur.' using errcode = '42501';
  end if;
  if v_depuis > v_today then
    raise exception 'La date ne peut pas être dans le futur.' using errcode = '22023';
  end if;
  if v_depuis < v_today - 365 then
    raise exception 'La date ne peut pas remonter à plus d’un an.' using errcode = '22023';
  end if;
  insert into public.player_blesse (player_id, club_id, depuis, pose_par, pose_le)
  select p.id, p.club_id, v_depuis, auth.uid(), now() from public.players p where p.id = p_player
  on conflict (player_id) do update set depuis = excluded.depuis, pose_par = excluded.pose_par, pose_le = excluded.pose_le;
  return v_depuis;
end; $$;

create or replace function public.player_unset_blesse(p_player bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.player_blesse_can_set(p_player) then
    raise exception 'Vous ne pouvez pas changer le statut de ce joueur.' using errcode = '42501';
  end if;
  delete from public.player_blesse where player_id = p_player;
end; $$;

do $$
declare f text;
begin
  foreach f in array array['player_blesse_can_set(bigint)', 'player_set_blesse(bigint, date)', 'player_unset_blesse(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
