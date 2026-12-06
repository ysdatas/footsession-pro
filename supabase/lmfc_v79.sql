/* ============================================================
   LMFC Performance — lmfc_v79.sql (n° 97) : relances sans délai, courbatures et
   formulaires ; import Sportscode gardé pour le reprendre
   À exécuter après lmfc_v78.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v79_retour.sql.

   1. Relances (rpe_remind_take, remind_take, lmfc_v59.sql) : plus de délai de
      12 h entre deux relances du même joueur pour la même chose ; le staff
      relance quand il veut (« deja_relance » n'est plus rendu).
   2. Deux nouvelles relances (remind_take, Worker /api/push/remind) :
        - 'courbatures' (p_id : null) : le questionnaire courbatures du jour,
          aux joueurs qui ont une séance aujourd'hui (player_session_ok) et
          n'ont pas répondu ; admin, coach, prépa (données de santé) ;
        - 'formulaire' (p_id : le formulaire) : un formulaire actif du club,
          dans sa période, aux joueurs d'une équipe à qui il est affecté et qui
          ne l'ont pas rempli (une fois : la dernière version ; sinon :
          aujourd'hui) ; admin, prépa qui gère le formulaire (custom_form_can_read).
      Le lien ouvre Mes formulaires (« ?rappel= » : ouverture notée).
      rpe_reminders.form_id : le formulaire relancé.
   3. sportscode_imports : le XML importé sur une vidéo (son fichier, partagé
      par les joueurs du match), lu et gardé (actions, joueurs reliés), pour
      reprendre l'import sans rechoisir le fichier : ajouter d'autres actions
      ou modifier celles déjà créées. Staff vidéo du club (admin, coach,
      analyste) ; jamais le lecteur.
   Témoin : remind_kinds() (refusée à anon : 42501).
   ============================================================ */
begin;

-- 1) Journal des relances : deux sortes de plus -----------------------------------------
alter table public.rpe_reminders add column if not exists form_id bigint references public.custom_forms on delete cascade;
alter table public.rpe_reminders drop constraint if exists rpe_reminders_kind_check;
alter table public.rpe_reminders add constraint rpe_reminders_kind_check
  check (kind in ('rpe', 'avis', 'video', 'courbatures', 'formulaire'));
alter table public.rpe_reminders drop constraint if exists rpe_reminders_one_target;
alter table public.rpe_reminders add constraint rpe_reminders_one_target check (
  (kind = 'rpe' and num_nonnulls(session_id, match_id) = 1 and form_id is null)
  or (kind = 'avis' and session_id is null and match_id is not null and form_id is null)
  or (kind in ('video', 'courbatures') and session_id is null and match_id is null and form_id is null)
  or (kind = 'formulaire' and session_id is null and match_id is null and form_id is not null));
create index if not exists rpe_reminders_form_idx on public.rpe_reminders (form_id, player_id) where form_id is not null;

-- 2) Relances sans délai ; courbatures et formulaires ---------------------------------
-- Relance RPE : sans délai entre deux relances (lmfc_v59.sql et le texte de lmfc_v70.sql, sinon inchangée).
create or replace function public.rpe_remind_take(p_kind text, p_id bigint, p_players bigint[], p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_club bigint; v_team bigint; v_by uuid; v_date date; v_heure time; v_titre text;
  v_p bigint; v_user uuid; v_subs jsonb; v_rid bigint; v_why text;
  v_msgs jsonb := '[]'; v_skip jsonb := '[]'; v_ready jsonb := '[]';
begin
  if p_kind not in ('seance', 'match') then raise exception 'Type inconnu.' using errcode = '22023'; end if;
  if coalesce(cardinality(p_players), 0) not between 1 and (case when p_preview then 300 else 12 end) then
    raise exception 'De 1 à 12 joueurs par envoi.' using errcode = '22023';
  end if;
  if not public.has_role('admin', 'coach', 'prepa', 'analyste') or public.is_lecteur() then
    raise exception 'Relance réservée au staff.' using errcode = '42501';
  end if;
  if p_kind = 'seance' then
    select s.club_id, s.date_seance, s.heure, s.titre into v_club, v_date, v_heure, v_titre from public.sessions s where s.id = p_id;
    if v_club is distinct from public.my_club_id() or public.session_access_level(p_id) = 'aucun' then
      raise exception 'Séance introuvable.' using errcode = '42501';
    end if;
  else
    select m.club_id, m.team_id, m.created_by, m.date_match, m.heure, 'Match – ' || m.adversaire
      into v_club, v_team, v_by, v_date, v_heure, v_titre from public.matches m where m.id = p_id;
    if v_club is distinct from public.my_club_id() or not (public.team_level(v_team) <> 'aucun' or v_by = auth.uid()) then
      raise exception 'Match introuvable.' using errcode = '42501';
    end if;
  end if;
  if not public.rpe_open(v_date) then
    raise exception 'La saisie est fermée (jusqu’à 2 jours après) : le joueur ne peut plus répondre.' using errcode = '22023';
  end if;
  -- Deux envois simultanés pour la même séance passent l'un après l'autre.
  if not p_preview then perform pg_advisory_xact_lock(hashtext('rpe_remind:' || p_kind || ':' || p_id)); end if;

  foreach v_p in array (select array_agg(distinct x) from unnest(p_players) x) loop
    select p.auth_user_id into v_user from public.players p where p.id = v_p and p.club_id = v_club;
    v_why := case
      when public.player_level(v_p) <> 'modification' then 'non_suivi'
      when not (case p_kind when 'seance' then public.player_session_ok(v_p, p_id) else public.player_match_rpe_ok(v_p, p_id) end) then 'non_concerne'
      when exists (select 1 from public.session_rpe r where p_kind = 'seance' and r.session_id = p_id and r.player_id = v_p)
        or exists (select 1 from public.match_rpe r where p_kind = 'match' and r.match_id = p_id and r.player_id = v_p) then 'deja_repondu'
      when v_user is null then 'sans_compte'
    end;
    if v_why is null then
      select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth))
        into v_subs
        from (select * from public.push_subscriptions ps where ps.user_id = v_user order by ps.created_at desc limit 3) ps;
      if v_subs is null then v_why := 'sans_appareil'; end if;
    end if;
    if v_why is not null then
      v_skip := v_skip || jsonb_build_object('player_id', v_p, 'reason', v_why);
      continue;
    end if;
    if p_preview then v_ready := v_ready || to_jsonb(v_p); continue; end if;
    insert into public.rpe_reminders (club_id, session_id, match_id, player_id, sent_by, devices)
    values (v_club, case when p_kind = 'seance' then p_id end, case when p_kind = 'match' then p_id end, v_p, auth.uid(), jsonb_array_length(v_subs))
    returning id into v_rid;
    v_msgs := v_msgs || jsonb_build_object('reminder', v_rid, 'player_id', v_p, 'subs', v_subs,
      'title', 'Note ton effort (RPE)',
      'body', left(v_titre || ' du ' || to_char(v_date, 'DD/MM') || coalesce(' à ' || to_char(v_heure, 'HH24:MI'), '')
                   || ' : ton RPE n’est pas encore renseigné. Touche pour répondre.', 300),
      'url', 'mon-espace.html?rpe=' || case p_kind when 'seance' then 's' else 'm' end || p_id || '&rappel=' || v_rid);
  end loop;
  return jsonb_build_object('messages', v_msgs, 'skipped', v_skip, 'ready', v_ready);
end $$;
revoke all on function public.rpe_remind_take(text, bigint, bigint[], boolean) from public, anon;
grant execute on function public.rpe_remind_take(text, bigint, bigint[], boolean) to authenticated;


/* p_kind : 'avis' (p_id : le match) | 'video' (p_id : null) | 'courbatures' (p_id : null, le jour même)
   | 'formulaire' (p_id : le formulaire) ; p_players : 12 au plus par envoi, 300 en aperçu.
   → { messages: [{ reminder, player_id, title, body, url, subs }], skipped: [{ player_id, reason }], ready: [player_id] }
   reason : non_suivi | non_concerne | deja_repondu | a_jour | sans_compte | sans_appareil */
create or replace function public.remind_take(p_kind text, p_id bigint, p_players bigint[], p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_club bigint; v_team bigint; v_by uuid; v_date date; v_titre text;
  v_p bigint; v_user uuid; v_subs jsonb; v_rid bigint; v_why text; v_left integer; v_plan jsonb; v_questions jsonb;
  v_msgs jsonb := '[]'; v_skip jsonb := '[]'; v_ready jsonb := '[]';
begin
  if p_kind not in ('avis', 'video', 'courbatures', 'formulaire') then raise exception 'Type inconnu.' using errcode = '22023'; end if;
  if coalesce(cardinality(p_players), 0) not between 1 and (case when p_preview then 300 else 12 end) then
    raise exception 'De 1 à 12 joueurs par envoi.' using errcode = '22023';
  end if;
  if public.is_lecteur() or not (case p_kind when 'avis' then public.has_role('admin', 'coach', 'prepa', 'analyste')
                                              when 'video' then public.has_role('admin', 'coach', 'analyste')
                                              when 'formulaire' then public.has_role('admin', 'prepa')
                                              else public.has_role('admin', 'coach', 'prepa') end) then
    raise exception 'Relance réservée au staff.' using errcode = '42501';
  end if;
  if p_kind = 'avis' then
    select m.club_id, m.team_id, m.created_by, m.date_match, 'Match – ' || m.adversaire
      into v_club, v_team, v_by, v_date, v_titre from public.matches m where m.id = p_id;
    if v_club is distinct from public.my_club_id() or not (public.team_level(v_team) <> 'aucun' or v_by = auth.uid()) then
      raise exception 'Match introuvable.' using errcode = '42501';
    end if;
    if v_date > current_date or v_date < current_date - 30 then
      raise exception 'L’avis s’ouvre le jour du match et se ferme 30 jours après : le joueur ne peut pas répondre.' using errcode = '22023';
    end if;
  elsif p_kind = 'formulaire' then
    -- Un formulaire actif du club, posé par le staff (pas les questions ajoutées au RPE ou aux courbatures).
    select f.club_id, v.titre, f.planning, v.questions into v_club, v_titre, v_plan, v_questions
      from public.custom_forms f
      join lateral (select fv.titre, fv.questions from public.custom_form_versions fv
                     where fv.form_id = f.id order by fv.version_no desc limit 1) v on true
     where f.id = p_id and f.actif and f.source is null;
    if v_club is distinct from public.my_club_id() or not public.custom_form_can_read(p_id) then
      raise exception 'Formulaire introuvable ou désactivé.' using errcode = '42501';
    end if;
    if not public.custom_form_in_period(v_plan, current_date) then
      raise exception 'Ce formulaire n’est pas ouvert aujourd’hui (hors de sa période).' using errcode = '22023';
    end if;
  else
    if p_id is not null then raise exception 'Relance sans identifiant.' using errcode = '22023'; end if;
    v_club := public.my_club_id();
  end if;
  -- Deux envois simultanés pour la même chose passent l'un après l'autre.
  if not p_preview then perform pg_advisory_xact_lock(hashtext('remind:' || p_kind || ':' || coalesce(p_id, 0))); end if;

  foreach v_p in array (select array_agg(distinct x) from unnest(p_players) x) loop
    select p.auth_user_id into v_user from public.players p where p.id = v_p and p.club_id = v_club;
    v_left := null;
    if p_kind = 'video' then
      select count(*) filter (where x.statut <> 'vue') into v_left from (
        select public.video_watch_status(coalesce(sum(w.watched_seconds), 0), v.duree_sec, bool_or(w.completed), count(w.id)::int) statut
          from public.player_videos v left join public.video_views w on w.video_id = v.id and w.player_id = v.player_id
         where v.player_id = v_p group by v.id) x;
    end if;
    v_why := case
      when public.player_level(v_p) <> 'modification' then 'non_suivi'
      when p_kind = 'avis' and not public.player_match_rpe_ok(v_p, p_id) then 'non_concerne'
      when p_kind = 'avis' and exists (select 1 from public.match_feedback f where f.match_id = p_id and f.player_id = v_p
                                          and (f.individuel is not null or f.collectif is not null)) then 'deja_repondu'
      when p_kind = 'video' and coalesce(v_left, 0) = 0 then 'a_jour'
      -- Courbatures : le questionnaire du jour, proposé les jours de séance qui le concernent (lmfc_v35.sql).
      when p_kind = 'courbatures' and not exists (select 1 from public.sessions s
              where s.club_id = v_club and s.date_seance = current_date and s.fusionnee_dans is null
                and public.player_session_ok(v_p, s.id)) then 'non_concerne'
      when p_kind = 'courbatures' and exists (select 1 from public.player_soreness ps
              where ps.player_id = v_p and ps.jour = current_date) then 'deja_repondu'
      -- Formulaire : affecté à une de ses équipes ; déjà rempli (une fois : cette version ; sinon : aujourd'hui).
      when p_kind = 'formulaire' and not exists (select 1 from public.custom_form_teams ft join public.players p on p.id = v_p
              where ft.form_id = p_id and (ft.team_id = p.team_id or ft.team_id = any(coalesce(p.other_team_ids, '{}')))) then 'non_concerne'
      when p_kind = 'formulaire' and exists (select 1 from public.custom_form_responses r
              where r.form_id = p_id and r.player_id = v_p
                and (case when coalesce(v_plan->>'mode', 'une_fois') = 'une_fois' then r.questions_snapshot = v_questions
                          else (r.submitted_at at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date end)) then 'deja_repondu'
      when v_user is null then 'sans_compte'
    end;
    if v_why is null then
      select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth))
        into v_subs
        from (select * from public.push_subscriptions ps where ps.user_id = v_user order by ps.created_at desc limit 3) ps;
      if v_subs is null then v_why := 'sans_appareil'; end if;
    end if;
    if v_why is not null then
      v_skip := v_skip || jsonb_build_object('player_id', v_p, 'reason', v_why);
      continue;
    end if;
    if p_preview then v_ready := v_ready || to_jsonb(v_p); continue; end if;
    insert into public.rpe_reminders (club_id, kind, match_id, form_id, player_id, sent_by, devices)
    values (v_club, p_kind, case when p_kind = 'avis' then p_id end, case when p_kind = 'formulaire' then p_id end,
            v_p, auth.uid(), jsonb_array_length(v_subs))
    returning id into v_rid;
    v_msgs := v_msgs || case p_kind
      when 'avis' then jsonb_build_object('reminder', v_rid, 'player_id', v_p, 'subs', v_subs,
        'title', 'Ton avis sur le match',
        'body', left(v_titre || ' du ' || to_char(v_date, 'DD/MM') || ' : ton avis n’est pas encore donné. Touche pour répondre.', 300),
        'url', 'mon-espace.html?avis=' || p_id || '&rappel=' || v_rid)
      when 'courbatures' then jsonb_build_object('reminder', v_rid, 'player_id', v_p, 'subs', v_subs,
        'title', 'Courbatures du jour',
        'body', 'Ton questionnaire courbatures du ' || to_char(current_date, 'DD/MM') || ' n’est pas encore rempli. Touche pour répondre.',
        'url', 'mes-formulaires.html?rappel=' || v_rid)
      when 'formulaire' then jsonb_build_object('reminder', v_rid, 'player_id', v_p, 'subs', v_subs,
        'title', 'Questionnaire à remplir',
        'body', left('« ' || v_titre || ' » n’est pas encore rempli. Touche pour répondre.', 300),
        'url', 'mes-formulaires.html?rappel=' || v_rid)
      else jsonb_build_object('reminder', v_rid, 'player_id', v_p, 'subs', v_subs,
        'title', 'Vidéos à regarder',
        'body', v_left || case when v_left > 1 then ' vidéos envoyées par le staff ne sont' else ' vidéo envoyée par le staff n’est' end
                || ' pas encore regardée' || case when v_left > 1 then 's' else '' end || '. Touche pour les voir.',
        'url', 'mes-videos.html?rappel=' || v_rid) end;
  end loop;
  return jsonb_build_object('messages', v_msgs, 'skipped', v_skip, 'ready', v_ready);
end $$;
revoke all on function public.remind_take(text, bigint, bigint[], boolean) from public, anon;
grant execute on function public.remind_take(text, bigint, bigint[], boolean) to authenticated;


-- 3) Import Sportscode gardé ------------------------------------------------------------
create table if not exists public.sportscode_imports (
  id            bigint generated always as identity primary key,
  club_id       bigint not null default public.my_club_id() references public.clubs on delete cascade,
  storage_path  text not null check (length(storage_path) between 1 and 500),
  file_name     text not null default '' check (length(file_name) <= 200),
  instances     jsonb not null check (jsonb_typeof(instances) = 'array' and pg_column_size(instances) < 8000000),
  assign        jsonb not null default '{}' check (jsonb_typeof(assign) = 'object'),
  created_by    uuid default auth.uid() references auth.users on delete set null,
  updated_at    timestamptz not null default now(),
  unique (club_id, storage_path)
);
alter table public.sportscode_imports enable row level security;
drop policy if exists sportscode_imports_staff on public.sportscode_imports;
create policy sportscode_imports_staff on public.sportscode_imports for all to authenticated
  using (club_id = (select public.my_club_id()) and (select public.can_manage_player_videos()))
  with check (club_id = (select public.my_club_id()) and (select public.can_manage_player_videos()));
drop policy if exists lecteur_no_insert on public.sportscode_imports;
drop policy if exists lecteur_no_update on public.sportscode_imports;
drop policy if exists lecteur_no_delete on public.sportscode_imports;
create policy lecteur_no_insert on public.sportscode_imports as restrictive for insert to authenticated
  with check (not (select public.is_lecteur()));
create policy lecteur_no_update on public.sportscode_imports as restrictive for update to authenticated
  using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()));
create policy lecteur_no_delete on public.sportscode_imports as restrictive for delete to authenticated
  using (not (select public.is_lecteur()));
revoke all on public.sportscode_imports from anon, authenticated;
grant select, insert, update, delete on public.sportscode_imports to authenticated;

-- Témoin de la migration (vérification par l'API publique : 42501 pour anon).
create or replace function public.remind_kinds()
returns text[] language sql immutable set search_path = public as $$
  select array['rpe', 'avis', 'video', 'courbatures', 'formulaire'];
$$;
revoke all on function public.remind_kinds() from public, anon;
grant execute on function public.remind_kinds() to authenticated;

commit;
