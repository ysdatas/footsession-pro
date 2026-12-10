/* ============================================================
   LMFC Performance — lmfc_v86_retour.sql : retour arrière de lmfc_v86.sql
   Rend l'état de lmfc_v85.sql. Les schémas de salle restent dans
   exercise_templates, sans leur espace : le réathlé ne les voit plus, le
   staff les lit comme les autres schémas. Les images restent stockées.
   ============================================================ */
begin;

drop policy if exists reathle_schemas_read on storage.objects;
drop policy if exists reathle_schemas_insert on storage.objects;
drop policy if exists templates_reathle_read on public.exercise_templates;
drop policy if exists templates_reathle_insert on public.exercise_templates;
drop policy if exists templates_reathle_update on public.exercise_templates;
drop policy if exists templates_reathle_delete on public.exercise_templates;
drop function if exists public.reathle_schema_path_read(text);
drop function if exists public.schema_espaces();
alter table public.exercise_templates drop constraint if exists exercise_templates_espace_check;
alter table public.exercise_templates drop column if exists espace;

-- lmfc_v42.sql
create or replace function public.template_image_hidden(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.exercise_templates t where t.image_path = p_path
    and not (t.club_id = public.my_club_id() and public.has_role('admin', 'coach', 'prepa', 'analyste')
      and (t.created_by = auth.uid() or t.partage or public.is_club_admin())));
$$;
revoke all on function public.template_image_hidden(text) from public, anon;
grant execute on function public.template_image_hidden(text) to authenticated;

-- lmfc_v39.sql
create or replace function public.trash_root_visible(p_root bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select public.is_club_admin() or r.deleted_by = auth.uid() or case r.tbl
      when 'matches' then r.data->>'created_by' = auth.uid()::text
        or public.team_level(nullif(r.data->>'team_id', '')::bigint) <> 'aucun'
      when 'exercise_templates' then r.data->>'created_by' = auth.uid()::text or r.data->>'created_by' is null
        or coalesce((r.data->>'partage')::boolean, false)
      when 'procedures' then public.session_access_level((r.data->>'session_id')::bigint) <> 'aucun'
      else true
    end
    from public.trash r where r.id = p_root), true);
$$;
revoke all on function public.trash_root_visible(bigint) from public, anon;
grant execute on function public.trash_root_visible(bigint) to authenticated;

-- lmfc_v85.sql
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
    when 'rehab_exercises' then public.has_role('admin', 'reathle')
    else false
  end;
$$;
revoke all on function public.trash_right(text) from public, anon;
grant execute on function public.trash_right(text) to authenticated;

commit;
