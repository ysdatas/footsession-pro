/* ============================================================
   LMFC Performance — lmfc_v86.sql (n° 104) : schémas de salle
   À exécuter après lmfc_v85.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v86_retour.sql (les schémas de salle restent, sans
   leur espace : le réathlé ne les voit plus).

   Phase 5 du plan (project-docs/plan-reathletisation.md) :
     - exercise_templates.espace : 'terrain' (tous les schémas d'avant) ou
       'salle' (vue « Salle » du tableau tactique) ; aucune table nouvelle ;
     - le réathlé lit les schémas de salle du club partagés et les siens, crée
       des schémas de salle, modifie, partage et supprime les siens ; jamais un
       schéma de terrain ; ni tags (library_tags reste au staff) ;
     - le staff garde ses règles (lmfc_v42.sql) : il lit les schémas de salle
       partagés comme les autres ;
     - stockage « schemas » : le réathlé envoie dans <club>/templates/ et ne lit
       que les images des schémas qu'il lit (règle restrictive : ni schémas de
       séance, ni brouillons) ;
     - corbeille : le réathlé y retrouve ses schémas de salle.
   Les trois règles lecteur sont déjà sur exercise_templates (lmfc_v22.sql).
   Témoin : schema_espaces() (refusée à anon : 42501).
   ============================================================ */
begin;

-- 1) Espace d'un schéma ---------------------------------------------------------------------
alter table public.exercise_templates add column if not exists espace text not null default 'terrain';
alter table public.exercise_templates drop constraint if exists exercise_templates_espace_check;
alter table public.exercise_templates add constraint exercise_templates_espace_check check (espace in ('terrain', 'salle'));

create or replace function public.schema_espaces()
returns text[] language sql immutable set search_path = public as $$
  select array['terrain', 'salle'];
$$;
revoke all on function public.schema_espaces() from public, anon;
grant execute on function public.schema_espaces() to authenticated;

-- 2) Le réathlé et les schémas de salle (s'ajoute aux règles du staff, lmfc_v42.sql) ---------
drop policy if exists templates_reathle_read on public.exercise_templates;
create policy templates_reathle_read on public.exercise_templates for select using (
  club_id = public.my_club_id() and public.has_role('reathle') and espace = 'salle'
  and (created_by = auth.uid() or partage));
drop policy if exists templates_reathle_insert on public.exercise_templates;
create policy templates_reathle_insert on public.exercise_templates for insert with check (
  club_id = public.my_club_id() and public.has_role('reathle') and espace = 'salle');
drop policy if exists templates_reathle_update on public.exercise_templates;
create policy templates_reathle_update on public.exercise_templates for update
  using (club_id = public.my_club_id() and public.has_role('reathle') and espace = 'salle' and created_by = auth.uid())
  with check (club_id = public.my_club_id() and public.has_role('reathle') and espace = 'salle' and created_by = auth.uid());
drop policy if exists templates_reathle_delete on public.exercise_templates;
create policy templates_reathle_delete on public.exercise_templates for delete
  using (club_id = public.my_club_id() and public.has_role('reathle') and espace = 'salle' and created_by = auth.uid());

-- 3) Images des schémas (stockage « schemas ») ------------------------------------------------
-- lmfc_v42.sql + le réathlé : une image de schéma lui est cachée sauf celles qu'il lit.
create or replace function public.template_image_hidden(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.exercise_templates t where t.image_path = p_path
    and not (t.club_id = public.my_club_id() and (
      (public.has_role('admin', 'coach', 'prepa', 'analyste') and (t.created_by = auth.uid() or t.partage or public.is_club_admin()))
      or (public.has_role('reathle') and t.espace = 'salle' and (t.created_by = auth.uid() or t.partage)))));
$$;
revoke all on function public.template_image_hidden(text) from public, anon;
grant execute on function public.template_image_hidden(text) to authenticated;

-- Ce que le réathlé lit dans « schemas » : l'image d'un schéma de salle qu'il lit, rien d'autre.
create or replace function public.reathle_schema_path_read(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.exercise_templates t where t.image_path = p_path
    and t.club_id = public.my_club_id() and t.espace = 'salle' and (t.created_by = auth.uid() or t.partage));
$$;
revoke all on function public.reathle_schema_path_read(text) from public, anon;
grant execute on function public.reathle_schema_path_read(text) to authenticated;

drop policy if exists reathle_schemas_read on storage.objects;
create policy reathle_schemas_read on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'schemas' or not public.has_role('reathle') or public.reathle_schema_path_read(name));
-- Envoi : le dossier des modèles du club seulement ; jamais de remplacement ni d'effacement.
drop policy if exists reathle_schemas_insert on storage.objects;
create policy reathle_schemas_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'schemas' and public.has_role('reathle')
  and (storage.foldername(name))[1] = public.my_club_id()::text and (storage.foldername(name))[2] = 'templates');

-- 4) Corbeille ---------------------------------------------------------------------------------
-- lmfc_v39.sql + le réathlé : un schéma supprimé ne lui apparaît que s'il est de salle.
create or replace function public.trash_root_visible(p_root bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select public.is_club_admin() or r.deleted_by = auth.uid() or case r.tbl
      when 'matches' then r.data->>'created_by' = auth.uid()::text
        or public.team_level(nullif(r.data->>'team_id', '')::bigint) <> 'aucun'
      when 'exercise_templates' then (r.data->>'created_by' = auth.uid()::text or r.data->>'created_by' is null
        or coalesce((r.data->>'partage')::boolean, false))
        and (not public.has_role('reathle') or r.data->>'espace' = 'salle')
      when 'procedures' then public.session_access_level((r.data->>'session_id')::bigint) <> 'aucun'
      else true
    end
    from public.trash r where r.id = p_root), true);
$$;
revoke all on function public.trash_root_visible(bigint) from public, anon;
grant execute on function public.trash_root_visible(bigint) to authenticated;

-- lmfc_v85.sql + les schémas de salle du réathlé.
create or replace function public.trash_right(p_tbl text)
returns boolean language sql security definer stable set search_path = public as $$
  select case p_tbl
    when 'teams' then public.is_club_admin()
    when 'players' then public.is_club_admin()
    when 'sessions' then public.can_edit_team_content()
    when 'procedures' then public.can_edit_team_content()
    when 'matches' then public.can_edit_team_content()
    when 'exercise_templates' then public.can_edit_team_content() or public.has_role('reathle')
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
