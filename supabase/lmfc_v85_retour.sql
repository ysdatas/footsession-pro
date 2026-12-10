/* ============================================================
   LMFC Performance — lmfc_v85_retour.sql : retour arrière de lmfc_v85.sql
   La banque d'exercices de réathlé et les tags de chacun sont perdus, comme
   leurs restes dans la corbeille ; les blocs des séances perdent le lien
   vers leur exercice et leur photo. Les photos restent dans le stockage
   (« rehab-media », sans règle d'accès : plus personne ne les lit).
   rehab_child_keep, rehab_session_save, my_rehab_sessions et trash_right
   redeviennent celles de lmfc_v84.sql. Rejouable.
   ============================================================ */
begin;

drop policy if exists rehab_media_read on storage.objects;
drop policy if exists rehab_media_insert on storage.objects;
delete from public.trash where root_tbl = 'rehab_exercises' or tbl in ('rehab_exercises', 'rehab_exercise_tags');
alter table public.rehab_blocks drop column if exists exercise_id;
alter table public.rehab_blocks drop column if exists image_path;
drop table if exists public.rehab_exercise_tags, public.rehab_exercises cascade;
drop function if exists public.rehab_tag_rename(text, text);
drop function if exists public.rehab_exercises_keep();
drop function if exists public.rehab_tags_keep();
drop function if exists public.rehab_media_ok(text, bigint);
drop function if exists public.rehab_clean_list(text[]);

-- lmfc_v84.sql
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
revoke all on function public.rehab_child_keep() from public, anon, authenticated;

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
