/* ============================================================
   LMFC Performance — lmfc_v84_retour.sql : retour arrière de lmfc_v84.sql
   Les séances de réathlé, leurs blocs et les réponses des joueurs sont
   perdus, comme leurs restes dans la corbeille et les notifications de
   réathlé encore en file. calendar_notif_title et trash_right
   redeviennent celles de lmfc_v30.sql et lmfc_v42.sql. Rejouable.
   ============================================================ */
begin;

drop table if exists public.rehab_session_players, public.rehab_blocks, public.rehab_sessions cascade;
drop function if exists public.rehab_session_save(bigint, jsonb);
drop function if exists public.my_rehab_sessions(date, date);
drop function if exists public.rehab_session_done(bigint, integer, text);
drop function if exists public.rehab_notify(bigint, text, bigint[]);
drop function if exists public.rehab_players_notify();
drop function if exists public.rehab_sessions_notify();
drop function if exists public.rehab_can_write(bigint);
drop function if exists public.rehab_player_ok(bigint);
drop function if exists public.rehab_child_keep();
drop function if exists public.rehab_sessions_keep();

delete from public.trash where root_tbl = 'rehab_sessions' or tbl in ('rehab_sessions', 'rehab_blocks', 'rehab_session_players');
delete from public.calendar_notifs where kind = 'reathle';
alter table public.calendar_notifs drop constraint if exists calendar_notifs_kind_check;
alter table public.calendar_notifs add constraint calendar_notifs_kind_check check (kind in ('seance', 'evenement'));

-- lmfc_v30.sql
create or replace function public.calendar_notif_title(p_action text, p_kind text, p_n integer)
returns text language sql immutable set search_path = public as $$
  select case when p_n = 1 then
    case p_action when 'ajout' then case p_kind when 'seance' then 'Nouvelle séance' else 'Nouvel événement' end
                  when 'modif' then case p_kind when 'seance' then 'Séance modifiée' else 'Événement modifié' end
                  else case p_kind when 'seance' then 'Séance annulée' else 'Événement annulé' end end
  else p_n || ' ' || case p_kind
    when 'seance' then 'séances ' || case p_action when 'ajout' then 'ajoutées' when 'modif' then 'modifiées' else 'annulées' end
    else 'événements ' || case p_action when 'ajout' then 'ajoutés' when 'modif' then 'modifiés' else 'annulés' end end
  end;
$$;
revoke all on function public.calendar_notif_title(text, text, integer) from public, anon, authenticated;

-- lmfc_v42.sql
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
    else false
  end;
$$;
revoke all on function public.trash_right(text) from public, anon;
grant execute on function public.trash_right(text) to authenticated;

commit;
