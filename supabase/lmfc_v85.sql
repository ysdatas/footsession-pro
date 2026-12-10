/* ============================================================
   LMFC Performance — lmfc_v85.sql (n° 103) : banque d'exercices de réathlé
   À exécuter après lmfc_v84.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v85_retour.sql (la banque et les tags sont perdus ;
   les photos restent dans le stockage).

   Phase 4 du plan (project-docs/plan-reathletisation.md) :
     - rehab_exercises : les exercices du club, créés à la main (décision 10 :
       aucun import) : nom, catégorie, matériel, muscles, consignes, photo ;
       admin et réathlés les lisent tous ; le réathlé modifie les siens,
       l'admin tous ; jamais le lecteur ; le joueur ne les voit que dans ses
       séances, recopiés ;
     - rehab_exercise_tags : les tags de CHACUN (cahier § 4) : un utilisateur
       ne voit, ne pose, ne renomme et ne retire que les siens ;
       rehab_tag_rename(ancien, nouveau) les renomme ou les fusionne (témoin) ;
     - photos : stockage privé « rehab-media », dossier du club ; lues par
       tout le club (le joueur les voit dans ses séances), envoyées par
       l'admin et les réathlés ; jamais effacées (une séance peut s'en servir) ;
     - rehab_blocks : exercise_id (l'exercice d'origine, facultatif) et
       image_path ; un exercice pris dans la banque est recopié dans la
       séance (titre, consignes, photo) : le modifier ensuite ne change pas
       les séances déjà faites ; rehab_session_save et my_rehab_sessions les
       reprennent ;
     - corbeille : un exercice supprimé y va avec les tags qu'il portait.
   Trois règles lecteur (lmfc_v22.sql) sur chaque table.
   ============================================================ */
begin;

-- ------------------------------------------------------------
-- 1) Tables
-- ------------------------------------------------------------
create table if not exists public.rehab_exercises (
  id          bigint generated always as identity primary key,
  club_id     bigint not null references public.clubs on delete cascade,
  nom         text not null check (char_length(btrim(nom)) between 1 and 120),
  categorie   text check (char_length(categorie) <= 60),
  materiel    text[] not null default '{}' check (cardinality(materiel) <= 20),
  muscles     text[] not null default '{}' check (cardinality(muscles) <= 20),
  consignes   text check (char_length(consignes) <= 2000),
  image_path  text check (char_length(image_path) <= 300),
  created_by  uuid default auth.uid() references auth.users on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists rehab_exercises_club_idx on public.rehab_exercises (club_id, nom);

create table if not exists public.rehab_exercise_tags (
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  exercise_id bigint not null references public.rehab_exercises on delete cascade,
  label       text not null check (char_length(btrim(label)) between 1 and 40),
  key         text not null,                      -- library_tag_key(label), posée par rehab_tags_keep (la corbeille la rend telle quelle)
  constraint rehab_exercise_tags_key_check check (key <> ''),
  primary key (user_id, exercise_id, key)
);
create index if not exists rehab_exercise_tags_exercise_idx on public.rehab_exercise_tags (exercise_id);

alter table public.rehab_blocks add column if not exists exercise_id bigint references public.rehab_exercises on delete set null;
alter table public.rehab_blocks add column if not exists image_path text check (char_length(image_path) <= 300);

-- ------------------------------------------------------------
-- 2) Cohérence : listes propres, club et auteur gardés, photo du club
-- ------------------------------------------------------------
-- Liste saisie : sans blancs ni vides, 40 caractères au plus, sans doublon (casse ignorée), dans l'ordre.
create or replace function public.rehab_clean_list(p text[])
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(v order by o), '{}') from (
    select distinct on (lower(v)) v, o
      from (select left(btrim(x), 40) v, o from unnest(coalesce(p, '{}')) with ordinality u(x, o) where btrim(x) <> '') a
     order by lower(v), o) z;
$$;
-- Une photo de réathlé : « <club>/<nom de fichier> ».
create or replace function public.rehab_media_ok(p_path text, p_club bigint)
returns boolean language sql immutable set search_path = public as $$
  select p_path is null or p_path ~ ('^' || p_club::text || '/[A-Za-z0-9._-]{1,120}$');
$$;

create or replace function public.rehab_exercises_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  new.nom := btrim(new.nom);
  new.categorie := nullif(btrim(new.categorie), '');
  new.consignes := nullif(btrim(new.consignes), '');
  new.materiel := public.rehab_clean_list(new.materiel);
  new.muscles := public.rehab_clean_list(new.muscles);
  if tg_op = 'UPDATE' then
    new.club_id := old.club_id; new.created_by := old.created_by; new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  if not public.rehab_media_ok(new.image_path, new.club_id) then
    raise exception 'Photo invalide.' using errcode = '22023';
  end if;
  return new;
end; $$;
drop trigger if exists trg_rehab_exercises_keep on public.rehab_exercises;
create trigger trg_rehab_exercises_keep before insert or update on public.rehab_exercises
  for each row execute function public.rehab_exercises_keep();

create or replace function public.rehab_tags_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  new.label := btrim(new.label);
  new.key := public.library_tag_key(new.label);
  return new;
end; $$;
drop trigger if exists trg_rehab_tags_keep on public.rehab_exercise_tags;
create trigger trg_rehab_tags_keep before insert or update on public.rehab_exercise_tags
  for each row execute function public.rehab_tags_keep();

-- lmfc_v84.sql + blocs : photo du club, exercice du club (sinon oublié : une
-- séance restaurée de la corbeille ne bute pas sur un exercice supprimé depuis).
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
  else
    if new.exercise_id is not null
       and not exists (select 1 from public.rehab_exercises e where e.id = new.exercise_id and e.club_id = v_club) then
      new.exercise_id := null;
    end if;
    if not public.rehab_media_ok(new.image_path, v_club) then
      raise exception 'Photo invalide.' using errcode = '22023';
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.rehab_child_keep() from public, anon, authenticated;
revoke all on function public.rehab_exercises_keep() from public, anon, authenticated;
revoke all on function public.rehab_tags_keep() from public, anon, authenticated;
revoke all on function public.rehab_clean_list(text[]) from public, anon;
revoke all on function public.rehab_media_ok(text, bigint) from public, anon;
grant execute on function public.rehab_clean_list(text[]) to authenticated;
grant execute on function public.rehab_media_ok(text, bigint) to authenticated;

-- ------------------------------------------------------------
-- 3) Droits
-- ------------------------------------------------------------
alter table public.rehab_exercises enable row level security;
alter table public.rehab_exercise_tags enable row level security;

drop policy if exists rehab_exercises_read on public.rehab_exercises;
create policy rehab_exercises_read on public.rehab_exercises for select using (
  club_id = (select public.my_club_id()) and (select public.has_role('admin', 'reathle')));
drop policy if exists rehab_exercises_insert on public.rehab_exercises;
create policy rehab_exercises_insert on public.rehab_exercises for insert with check (
  club_id = (select public.my_club_id()) and (select public.has_role('admin', 'reathle')) and created_by = (select auth.uid()));
drop policy if exists rehab_exercises_update on public.rehab_exercises;
create policy rehab_exercises_update on public.rehab_exercises for update
  using (club_id = (select public.my_club_id())
    and ((select public.has_role('admin')) or ((select public.has_role('reathle')) and created_by = (select auth.uid()))));
drop policy if exists rehab_exercises_delete on public.rehab_exercises;
create policy rehab_exercises_delete on public.rehab_exercises for delete
  using (club_id = (select public.my_club_id())
    and ((select public.has_role('admin')) or ((select public.has_role('reathle')) and created_by = (select auth.uid()))));

-- Tags : les siens, sur un exercice qu'il voit.
drop policy if exists rehab_exercise_tags_read on public.rehab_exercise_tags;
create policy rehab_exercise_tags_read on public.rehab_exercise_tags for select using (
  user_id = (select auth.uid()) and exists (select 1 from public.rehab_exercises e where e.id = exercise_id));
drop policy if exists rehab_exercise_tags_insert on public.rehab_exercise_tags;
create policy rehab_exercise_tags_insert on public.rehab_exercise_tags for insert with check (
  user_id = (select auth.uid()) and exists (select 1 from public.rehab_exercises e where e.id = exercise_id));
drop policy if exists rehab_exercise_tags_delete on public.rehab_exercise_tags;
create policy rehab_exercise_tags_delete on public.rehab_exercise_tags for delete using (user_id = (select auth.uid()));

-- Lecteur : aucune écriture (lmfc_v22.sql), table par table comme lmfc_v50.sql.
do $$
declare t text;
begin
  foreach t in array array['rehab_exercises', 'rehab_exercise_tags'] loop
    execute format('drop policy if exists lecteur_no_insert on public.%I', t);
    execute format('drop policy if exists lecteur_no_update on public.%I', t);
    execute format('drop policy if exists lecteur_no_delete on public.%I', t);
    execute format('create policy lecteur_no_insert on public.%I as restrictive for insert to authenticated with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_update on public.%I as restrictive for update to authenticated using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_delete on public.%I as restrictive for delete to authenticated using (not (select public.is_lecteur()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
grant select, insert, update, delete on public.rehab_exercises to authenticated;
grant select, insert, delete on public.rehab_exercise_tags to authenticated;

-- Renommer un de SES tags (partout où il le porte) ; vers un tag qu'il a déjà : fusion. Rend le nombre d'exercices.
create or replace function public.rehab_tag_rename(p_old text, p_new text)
returns integer language plpgsql security invoker set search_path = public as $$
declare v_label text := btrim(coalesce(p_new, '')); v_ex bigint[];
begin
  if char_length(v_label) not between 1 and 40 or public.library_tag_key(v_label) = '' then
    raise exception 'Un tag fait de 1 à 40 caractères.' using errcode = '22023';
  end if;
  select coalesce(array_agg(t.exercise_id), '{}') into v_ex from public.rehab_exercise_tags t
   where t.user_id = auth.uid() and t.key = public.library_tag_key(p_old);
  delete from public.rehab_exercise_tags where user_id = auth.uid() and key = public.library_tag_key(p_old);
  -- Déjà porteur du nouveau tag : il le garde tel quel (fusion).
  insert into public.rehab_exercise_tags (user_id, exercise_id, label)
  select auth.uid(), x, v_label from unnest(v_ex) x
  on conflict (user_id, exercise_id, key) do nothing;
  return cardinality(v_ex);
end; $$;
revoke all on function public.rehab_tag_rename(text, text) from public, anon;
grant execute on function public.rehab_tag_rename(text, text) to authenticated;

-- ------------------------------------------------------------
-- 4) Photos : stockage privé « rehab-media », un dossier par club
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rehab-media', 'rehab-media', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists rehab_media_read on storage.objects;
create policy rehab_media_read on storage.objects for select to authenticated
  using (bucket_id = 'rehab-media' and (storage.foldername(name))[1] = public.my_club_id()::text);
drop policy if exists rehab_media_insert on storage.objects;
create policy rehab_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'rehab-media' and (storage.foldername(name))[1] = public.my_club_id()::text
    and public.has_role('admin', 'reathle'));

-- ------------------------------------------------------------
-- 5) Séances : blocs avec leur exercice et leur photo (lmfc_v84.sql + exercise_id, image_path)
-- ------------------------------------------------------------
/* p_id null : nouvelle séance. p_data : { titre, date_seance, heure, duree_min, lieu, objectif,
   notes_staff, modele, cree_depuis, players: [id…], blocks: [{ titre, consignes, series,
   repetitions, duree_sec, repos_sec, charge, exercise_id, image_path }…] }. Security invoker :
   la RLS de l'appelant décide. Un joueur retiré perd sa réponse ; un joueur gardé la garde. */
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
  insert into public.rehab_blocks (session_id, club_id, ordre, titre, consignes, series, repetitions, duree_sec, repos_sec, charge, exercise_id, image_path)
  select v_id, 0, (b.n - 1)::smallint, b.j->>'titre', nullif(btrim(b.j->>'consignes'), ''), nullif(b.j->>'series', '')::smallint,
         nullif(btrim(b.j->>'repetitions'), ''), nullif(b.j->>'duree_sec', '')::integer, nullif(b.j->>'repos_sec', '')::integer,
         nullif(btrim(b.j->>'charge'), ''), nullif(b.j->>'exercise_id', '')::bigint, nullif(b.j->>'image_path', '')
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
                     'repetitions', b.repetitions, 'duree_sec', b.duree_sec, 'repos_sec', b.repos_sec, 'charge', b.charge,
                     'image_path', b.image_path) order by b.ordre, b.id)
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

-- ------------------------------------------------------------
-- 6) Corbeille : l'exercice avec ses tags (lmfc_v5.sql)
-- ------------------------------------------------------------
drop trigger if exists trash_capture on public.rehab_exercises;
create trigger trash_capture before delete on public.rehab_exercises
  for each row execute function public.trash_capture('root', '');
drop trigger if exists trash_capture on public.rehab_exercise_tags;
create trigger trash_capture before delete on public.rehab_exercise_tags
  for each row execute function public.trash_capture('child', 'rehab_exercises:exercise_id');

-- lmfc_v84.sql + la banque d'exercices.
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
