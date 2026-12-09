/* ============================================================
   LMFC Performance — lmfc_v82_retour.sql : retour arrière de lmfc_v82.sql
   Plus de « Blessé » d'office dans les séances ; player_session_ok redevient
   celle de lmfc_v73.sql (la RPE est de nouveau demandée à un joueur noté
   « Blessé »). Les présences « Blessé » déjà écrites restent, comme des
   présences notées par le staff. Rejouable. À passer avant lmfc_v81_retour.sql.
   ============================================================ */
begin;

drop trigger if exists trg_players_blesse_after on public.players;
drop trigger if exists trg_sessions_blesse_after on public.sessions;
do $$ begin
  if to_regclass('public.player_blesse') is not null then
    drop trigger if exists trg_player_blesse_after on public.player_blesse;
  end if;
end $$;
drop trigger if exists trg_attendance_blesse_keep on public.attendance;
drop function if exists public.players_blesse_after();
drop function if exists public.sessions_blesse_after();
drop function if exists public.player_blesse_after();
drop function if exists public.blesse_sync(bigint, bigint);
drop function if exists public.blesse_due(bigint, bigint);
drop function if exists public.attendance_blesse_keep();
drop function if exists public.blesse_seances();
drop index if exists public.attendance_auto_blesse_idx;
alter table public.attendance drop column if exists auto_blesse;

-- lmfc_v73.sql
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
                      and exists (select 1 from public.attendance x where x.groupe_de = p_session and x.player_id = p_player));
$$;
revoke all on function public.player_session_ok(bigint, bigint) from public, anon, authenticated;

commit;
