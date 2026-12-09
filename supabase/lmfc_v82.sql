/* ============================================================
   LMFC Performance — lmfc_v82.sql (n° 100) : « Blessé » d'office dans les séances
   À exécuter après lmfc_v81.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v82_retour.sql (les présences « Blessé » déjà écrites
   restent, comme des présences notées par le staff).

   Un joueur noté blessé (player_blesse, lmfc_v81.sql) est noté « Blessé » dans
   la liste de présence de chaque séance de ses équipes datée à partir de
   « depuis », tant que le statut est posé. La base l'écrit, l'interface le lit
   (même modèle que le renvoi « Groupe », lmfc_v73.sql) :
     - attendance.auto_blesse : ligne écrite d'office ; seule la base la pose ;
     - écrite quand le statut est posé ou sa date changée, quand une séance est
       créée, déplacée, changée d'équipe ou fusionnée, quand le joueur change
       d'équipe ; seulement là où rien n'est noté (pas de ligne, ou « Absent ») ;
       jamais une ligne notée par le staff ; seulement une séance du club et
       de ses équipes ; jamais un joueur extérieur ;
     - le staff garde la main : un autre statut (Présent, Reprise, Autre…) rend
       la ligne au staff (auto_blesse = false) ; « Absent », valeur de départ
       que la feuille de présence envoie pour tout l'effectif, ne remplace pas
       une ligne d'office : le joueur reste « Blessé » ;
     - statut levé : les lignes d'office du jour même et après sont retirées
       (il redevient « Absent » par défaut) ; les séances passées gardent
       « Blessé ». Date d'effet avancée : les lignes d'office d'avant la
       nouvelle date sont retirées ;
     - player_session_ok : une séance où il est noté « Blessé » (d'office ou
       par le staff) ne lui demande plus rien : ni RPE, ni relance, ni
       questionnaire d'après séance (décision 5 du plan).
   Écriture par security definer : seulement les lignes de ce joueur et de ces
   séances ; aucune fonction ouverte à l'API.
   Témoin : blesse_seances() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

alter table public.attendance add column if not exists auto_blesse boolean not null default false;
create index if not exists attendance_auto_blesse_idx on public.attendance (player_id) where auto_blesse;

-- ------------------------------------------------------------
-- 1) Écriture du staff : auto_blesse n'est posé que par la base
-- ------------------------------------------------------------
-- Nom choisi pour passer avant trg_attendance_groupe_check et trg_attendance_present (ordre alphabétique).
create or replace function public.attendance_blesse_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  -- Écrite par la base : statut blessé (blesse_sync lève un drapeau le temps d'écrire), renvoi « Groupe ».
  if pg_trigger_depth() > 1 or current_setting('lmfc.blesse_sync', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.auto_blesse := false;
  elsif old.auto_blesse and (new.statut is null or new.statut = 'absent') then
    -- « Absent » de départ envoyé pour tout l'effectif : la ligne d'office reste.
    new.statut := 'blesse'; new.statut_libre := null; new.groupe_team_id := null; new.auto_blesse := true;
  elsif new.statut is distinct from old.statut then
    new.auto_blesse := false;   -- changée par le staff : elle devient la sienne
  else
    new.auto_blesse := old.auto_blesse;
  end if;
  return new;
end; $$;
drop trigger if exists trg_attendance_blesse_keep on public.attendance;
create trigger trg_attendance_blesse_keep before insert or update on public.attendance
  for each row execute function public.attendance_blesse_keep();

-- ------------------------------------------------------------
-- 2) Les séances où il doit être « Blessé », puis la mise à jour
-- ------------------------------------------------------------
create or replace function public.blesse_due(p_player bigint, p_session bigint)
returns table (player_id bigint, session_id bigint) language sql stable security definer set search_path = public as $$
  select b.player_id, s.id
    from public.player_blesse b
    join public.players p on p.id = b.player_id and p.club_id = b.club_id and not coalesce(p.exterieur, false)
    join public.sessions s on s.club_id = b.club_id and s.date_seance >= b.depuis and s.fusionnee_dans is null
   where (p_player is null or b.player_id = p_player)
     and (p_session is null or s.id = p_session)
     and array_remove(array[s.team_id] || coalesce(s.other_team_ids, '{}'), null)
         && array_remove(array[p.team_id] || coalesce(p.other_team_ids, '{}'), null);
$$;

-- p_player et/ou p_session : la portée (null = tous).
create or replace function public.blesse_sync(p_player bigint, p_session bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Europe/Paris')::date;
begin
  perform set_config('lmfc.blesse_sync', 'on', true);
  -- Lignes d'office qui ne valent plus. Statut levé : les séances passées gardent « Blessé ».
  delete from public.attendance a using public.sessions s
   where s.id = a.session_id and a.auto_blesse
     and (p_player is null or a.player_id = p_player)
     and (p_session is null or a.session_id = p_session)
     and not exists (select 1 from public.blesse_due(a.player_id, a.session_id))
     and (s.date_seance >= v_today or exists (select 1 from public.player_blesse b where b.player_id = a.player_id));
  -- Lignes à écrire : seulement là où rien n'est noté.
  insert into public.attendance (player_id, session_id, statut, present, invite, auto_blesse)
  select d.player_id, d.session_id, 'blesse', false, false, true from public.blesse_due(p_player, p_session) d
  on conflict (player_id, session_id) do update set statut = 'blesse', statut_libre = null, auto_blesse = true
   where public.attendance.statut is null or public.attendance.statut = 'absent';
  perform set_config('lmfc.blesse_sync', '', true);
end; $$;
revoke all on function public.blesse_due(bigint, bigint) from public, anon, authenticated;
revoke all on function public.blesse_sync(bigint, bigint) from public, anon, authenticated;

-- Statut posé, date changée ou levé.
create or replace function public.player_blesse_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_player bigint := coalesce(new.player_id, old.player_id);
begin
  -- Fiche supprimée : ses présences partent avec elle (cascade), rien à faire.
  if exists (select 1 from public.players p where p.id = v_player) then
    perform public.blesse_sync(v_player, null);
  end if;
  return null;
end; $$;
drop trigger if exists trg_player_blesse_after on public.player_blesse;
create trigger trg_player_blesse_after after insert or update or delete on public.player_blesse
  for each row execute function public.player_blesse_after();

-- Séance créée, déplacée, changée d'équipe ou fusionnée.
create or replace function public.sessions_blesse_after()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.blesse_sync(null, new.id);
  return null;
end; $$;
drop trigger if exists trg_sessions_blesse_after on public.sessions;
create trigger trg_sessions_blesse_after after insert or update of date_seance, team_id, other_team_ids, fusionnee_dans on public.sessions
  for each row execute function public.sessions_blesse_after();

-- Joueur blessé qui change d'équipe (ou devient extérieur).
create or replace function public.players_blesse_after()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.player_blesse b where b.player_id = new.id)
     or exists (select 1 from public.attendance a where a.player_id = new.id and a.auto_blesse) then
    perform public.blesse_sync(new.id, null);
  end if;
  return null;
end; $$;
drop trigger if exists trg_players_blesse_after on public.players;
create trigger trg_players_blesse_after after update of team_id, other_team_ids, exterieur on public.players
  for each row execute function public.players_blesse_after();

revoke all on function public.attendance_blesse_keep() from public, anon, authenticated;
revoke all on function public.player_blesse_after() from public, anon, authenticated;
revoke all on function public.sessions_blesse_after() from public, anon, authenticated;
revoke all on function public.players_blesse_after() from public, anon, authenticated;

-- ------------------------------------------------------------
-- 3) Noté « Blessé » : la séance ne lui demande plus rien
-- ------------------------------------------------------------
-- lmfc_v73.sql + la dernière condition.
create or replace function public.player_session_ok(p_player bigint, p_session bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.sessions s join public.players p on p.id = p_player and p.club_id = s.club_id
     where s.id = p_session and s.fusionnee_dans is null
       and (array_remove(array[s.team_id] || s.other_team_ids, null) && array_remove(array[p.team_id] || coalesce(p.other_team_ids, '{}'), null)
            or exists (select 1 from public.attendance a where a.session_id = s.id and a.player_id = p.id and a.invite)
            or (s.team_id is null and not exists (select 1 from public.teams t where t.club_id = s.club_id))))
    and not exists (select 1 from public.attendance a where a.session_id = p_session and a.player_id = p_player and a.statut = 'non_concerne')
    and not exists (select 1 from public.attendance a where a.session_id = p_session and a.player_id = p_player and a.statut = 'groupe'
                      and exists (select 1 from public.attendance x where x.groupe_de = p_session and x.player_id = p_player))
    and not exists (select 1 from public.attendance a where a.session_id = p_session and a.player_id = p_player and a.statut = 'blesse');
$$;
revoke all on function public.player_session_ok(bigint, bigint) from public, anon, authenticated;

-- Statuts déjà posés (lmfc_v81.sql) : leurs séances suivent tout de suite.
select public.blesse_sync(null, null);

-- Témoin
create or replace function public.blesse_seances()
returns boolean language sql immutable set search_path = public as $$ select true $$;
revoke all on function public.blesse_seances() from public, anon;
grant execute on function public.blesse_seances() to authenticated;

commit;
