/* ============================================================
   LMFC Performance — lmfc_v89.sql : vidéo du match selon « Accès des joueurs »,
   temps réellement regardé, joueur d'une autre équipe ajouté par son coach
   À exécuter après lmfc_v83.sql (indépendante de lmfc_v80 à v88).
   Rejouable et transactionnelle. Retour arrière : lmfc_v89_retour.sql.

   1. Vidéo d'un match (player_videos.match_id) : le joueur ne la voit, ni ses
      séquences, que si le match lui est ouvert (Retours de match › Accès des
      joueurs : équipe, feuille ou joueurs choisis ; « personne » = personne).
      Avant, toute la feuille la recevait, même un joueur non choisi.
      La règle est dans la RLS (player_videos_match_open, video_sequences_match_open,
      restrictives : les règles du staff ne changent pas) : le
      Worker ne signe plus son lien, la page ne la montre plus.
      match_videos_hidden(joueur) : pour le staff, les vidéos de match envoyées
      à ce joueur qu'il ne voit pas (mention dans Vidéos joueurs).
   2. Temps réellement regardé : video_views.bins, les secondes regardées par
      tranche de 5 s de la vidéo (lecture continue seulement : un saut du
      curseur ne compte plus). track_video_view(…, p_bins) les cumule.
      video_watch_detail / video_watch_summary : la part de la vidéo vue et le
      statut « vue » se comptent sur les tranches regardées (sinon, sans
      tranches, comme avant). video_watch_curve(vidéo) : la courbe (staff).
   3. Un coach ajoute à son équipe un joueur qui existe déjà dans le club
      (au lieu d'en créer un second) : club_player_directory() (noms et équipes
      des joueurs du club, staff qui modifie) et player_join_team(joueur, équipe)
      (une de ses équipes ; l'administrateur : toutes).
   Témoin : video_watch_curve() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

-- 1) Vidéo du match : seulement si le match est ouvert au joueur ------------------------
-- Pour la règle de lecture : vrai si p_player est le joueur de ce compte et que le match lui est ouvert.
-- Ne dit rien des autres joueurs (match_open_to reste fermée, lmfc_v76.sql).
create or replace function public.my_match_open(p_match bigint, p_player bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.players p where p.id = p_player and p.auth_user_id = auth.uid())
     and public.match_open_to(p_match, p_player);
$$;
revoke all on function public.my_match_open(bigint, bigint) from public, anon;
grant execute on function public.my_match_open(bigint, bigint) to authenticated;

-- Règles restrictives, en plus des règles de lecture existantes (staff inchangé) : un compte joueur
-- ne lit la vidéo d'un match, et les séquences de cette vidéo, que si le match lui est ouvert.
drop policy if exists player_videos_match_open on public.player_videos;
create policy player_videos_match_open on public.player_videos as restrictive for select
  using (match_id is null or not (select public.has_role('joueur')) or public.my_match_open(match_id, player_id));
-- La sous-requête suit la RLS de player_videos : séquence d'une vidéo cachée = cachée.
drop policy if exists video_sequences_match_open on public.video_sequences;
create policy video_sequences_match_open on public.video_sequences as restrictive for select
  using (not (select public.has_role('joueur')) or exists (select 1 from public.player_videos v where v.id = video_sequences.video_id));

-- Staff : les vidéos de match de ce joueur qu'il ne voit pas (match non ouvert).
create or replace function public.match_videos_hidden(p_player bigint)
returns bigint[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(v.id order by v.id), '{}')
    from public.player_videos v
   where v.player_id = p_player and v.match_id is not null
     and public.is_video_stats_staff() and p_player in (select public.my_visible_players())
     and not public.match_open_to(v.match_id, v.player_id);
$$;
revoke all on function public.match_videos_hidden(bigint) from public, anon;
grant execute on function public.match_videos_hidden(bigint) to authenticated;

-- 2) Temps réellement regardé ---------------------------------------------------------------
alter table public.video_views add column if not exists bins integer[];

drop function if exists public.track_video_view(bigint, bigint, int, int, boolean, int, bigint);
create or replace function public.track_video_view(
  p_video_id bigint,
  p_view_id  bigint default null,
  p_position int default 0,
  p_delta    int default 0,
  p_completed boolean default false,
  p_duration int default null,
  p_sequence_id bigint default null,
  p_bins jsonb default null   -- { "tranche": secondes } depuis le dernier envoi ; tranche = 5 s de vidéo
)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_player_id bigint;
  v_view_id bigint;
  v_seq bigint;
  v_bins integer[];
  k text; n integer; i integer;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise.';
  end if;

  -- La vidéo doit appartenir au joueur lié au compte appelant, et lui être ouverte (match).
  select p.id into v_player_id
  from public.players p
  join public.player_videos v on v.player_id = p.id
  where p.auth_user_id = auth.uid()
    and v.id = p_video_id
    and (v.match_id is null or public.match_open_to(v.match_id, p.id));

  if v_player_id is null then
    raise exception 'Vidéo introuvable pour ce compte.';
  end if;

  if p_duration is not null and p_duration > 0 then
    update public.player_videos set duree_sec = p_duration where id = p_video_id and duree_sec is null;
  end if;

  if p_view_id is null then
    select s.id into v_seq from public.video_sequences s
     where s.id = p_sequence_id and s.video_id = p_video_id and not s.staff_only;
    insert into public.video_views (video_id, player_id, started_at, last_heartbeat_at, sequence_id)
    values (p_video_id, v_player_id, now(), now(), v_seq)
    returning id into v_view_id;
    return v_view_id;
  end if;

  select w.bins into v_bins from public.video_views w
   where w.id = p_view_id and w.player_id = v_player_id and w.video_id = p_video_id for update;
  -- Tranches : 0 à 4319 (6 h de vidéo), 30 s au plus par tranche et par envoi (toutes les 5 s).
  if jsonb_typeof(p_bins) = 'object' then
    for k, n in select key, least(30, greatest(0, (value #>> '{}')::numeric))::int
                  from jsonb_each(p_bins) where key ~ '^\d{1,4}$' and jsonb_typeof(value) = 'number' loop
      i := k::int;
      if i < 4320 and n > 0 then
        v_bins := coalesce(v_bins, '{}');
        if coalesce(array_length(v_bins, 1), 0) < i + 1 then
          v_bins := v_bins || array_fill(0, array[i + 1 - coalesce(array_length(v_bins, 1), 0)]);
        end if;
        v_bins[i + 1] := v_bins[i + 1] + n;
      end if;
    end loop;
  end if;

  update public.video_views
  set watched_seconds      = watched_seconds + greatest(0, least(30, coalesce(p_delta, 0))),
      max_position_seconds = greatest(max_position_seconds, greatest(0, coalesce(p_position, 0))),
      last_heartbeat_at    = now(),
      completed            = completed or coalesce(p_completed, false),
      bins                 = v_bins
  where id = p_view_id
    and player_id = v_player_id
    and video_id = p_video_id
  returning id into v_view_id;

  if v_view_id is null then
    raise exception 'Session de lecture introuvable.';
  end if;
  return v_view_id;
end;
$$;
revoke all on function public.track_video_view(bigint, bigint, int, int, boolean, int, bigint, jsonb) from public, anon;
grant execute on function public.track_video_view(bigint, bigint, int, int, boolean, int, bigint, jsonb) to authenticated;

-- Secondes de la vidéo réellement vues au moins une fois (tranches de 5 s), toutes lectures du joueur ; null sans tranche.
create or replace function public.video_cover_sec(p_video bigint, p_player bigint)
returns integer language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then null else (5 * count(distinct b.i) filter (where b.s > 0))::int end
    from public.video_views w cross join lateral unnest(w.bins) with ordinality as b(s, i)
   where w.video_id = p_video and w.player_id = p_player;
$$;
revoke all on function public.video_cover_sec(bigint, bigint) from public, anon, authenticated;

-- Par vidéo d'un joueur (lmfc_v58.sql) : part vue et statut sur les tranches regardées quand il y en a.
create or replace function public.video_watch_detail(p_player bigint)
returns table (video_id bigint, titre text, created_at timestamptz, duree_sec integer, lectures integer, derniere timestamptz,
               regarde_sec integer, progression integer, statut text, sequences integer, sequences_vues integer)
language sql stable security definer set search_path = public as $$
  with droit as (
    select public.is_video_stats_staff() and p_player in (select public.my_visible_players()) ok,
           (select pl.auth_user_id from public.players pl where pl.id = p_player) compte),
  vids as (
    select v.id, v.titre, v.created_at, v.duree_sec,
           count(w.id)::int lectures, max(coalesce(w.last_heartbeat_at, w.started_at)) derniere,
           coalesce(sum(w.watched_seconds), 0)::int regarde, bool_or(w.completed) fini,
           public.video_cover_sec(v.id, v.player_id) couvert
      from public.player_videos v left join public.video_views w on w.video_id = v.id and w.player_id = v.player_id, droit
     where droit.ok and v.player_id = p_player
     group by v.id),
  seqs as (
    select s.video_id, count(*)::int n,
           count(*) filter (where public.video_watch_status(x.regarde, s.end_sec - s.start_sec, x.fini, x.lectures) = 'vue')::int vues
      from public.video_sequences s cross join droit
      left join lateral (select count(*)::int lectures, coalesce(sum(w.watched_seconds), 0) regarde, bool_or(w.completed) fini
                           from public.video_views w where w.sequence_id = s.id) x on true
     where droit.ok and s.player_id = p_player and not s.staff_only and s.created_by is distinct from droit.compte
     group by s.video_id)
  select v.id, v.titre, v.created_at, v.duree_sec, v.lectures, v.derniere, v.regarde,
         case when coalesce(v.duree_sec, 0) > 0 then least(100, round(100.0 * coalesce(v.couvert, v.regarde) / v.duree_sec))::int end,
         public.video_watch_status(coalesce(v.couvert, v.regarde), v.duree_sec, v.fini, v.lectures),
         coalesce(s.n, 0), coalesce(s.vues, 0)
    from vids v left join seqs s on s.video_id = v.id
   order by v.created_at desc;
$$;

create or replace function public.video_watch_summary()
returns table (player_id bigint, videos integer, vues integer, ouvertes integer, a_voir integer, derniere timestamptz)
language sql stable security definer set search_path = public as $$
  with v as (
    select v.player_id,
           public.video_watch_status(coalesce(public.video_cover_sec(v.id, v.player_id), sum(w.watched_seconds), 0),
                                     v.duree_sec, bool_or(w.completed), count(w.id)::int) statut,
           max(coalesce(w.last_heartbeat_at, w.started_at)) derniere
      from public.player_videos v left join public.video_views w on w.video_id = v.id and w.player_id = v.player_id
     where public.is_video_stats_staff() and v.club_id = public.my_club_id()
       and v.player_id in (select public.my_visible_players())
     group by v.id)
  select player_id, count(*)::int, count(*) filter (where statut = 'vue')::int, count(*) filter (where statut = 'ouverte')::int,
         count(*) filter (where statut = 'a_voir')::int, max(derniere)
    from v group by player_id;
$$;

-- La courbe : secondes regardées par tranche de 5 s, toutes lectures du joueur de cette vidéo (staff qui le suit).
create or replace function public.video_watch_curve(p_video bigint)
returns integer[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(coalesce(t.s, 0) order by g.i), '{}')
    from public.player_videos v
    cross join lateral (select max(coalesce(array_length(w.bins, 1), 0)) n from public.video_views w
                         where w.video_id = v.id and w.player_id = v.player_id) m
    cross join lateral generate_series(1, m.n) g(i)
    left join lateral (select sum(w.bins[g.i])::int s from public.video_views w
                        where w.video_id = v.id and w.player_id = v.player_id) t on true
   where v.id = p_video and public.is_video_stats_staff() and v.club_id = public.my_club_id()
     and v.player_id in (select public.my_visible_players());
$$;
revoke all on function public.video_watch_curve(bigint) from public, anon;
grant execute on function public.video_watch_curve(bigint) to authenticated;

-- 3) Un joueur du club ajouté à son équipe par le coach -------------------------------------
-- Noms et équipes des joueurs du club (pour retrouver un joueur avant d'en créer un second) ; mine : déjà visible.
create or replace function public.club_player_directory()
returns table (id bigint, prenom text, nom text, equipes text, mine boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.prenom, p.nom,
         (select string_agg(t.nom, ' / ' order by t.sort_order, t.nom) from public.teams t
           where t.id = p.team_id or t.id = any(coalesce(p.other_team_ids, '{}'))),
         p.id in (select public.my_visible_players())
    from public.players p
   where public.can_edit() and p.club_id = public.my_club_id()
   order by p.nom, p.prenom;
$$;
revoke all on function public.club_player_directory() from public, anon;
grant execute on function public.club_player_directory() to authenticated;

-- Ajoute une de ses équipes au joueur (équipe principale s'il n'en a pas, sinon « joue aussi en »).
create or replace function public.player_join_team(p_player bigint, p_team bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_p public.players;
begin
  if not public.can_edit() then
    raise exception 'Réservé au staff qui modifie les joueurs.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.teams t where t.id = p_team and t.club_id = public.my_club_id())
     or not (public.is_club_admin() or p_team = any(coalesce((select pr.team_ids from public.profiles pr where pr.id = auth.uid()), '{}'))) then
    raise exception 'Vous ne pouvez ajouter un joueur qu’à une de vos équipes.' using errcode = '42501';
  end if;
  select * into v_p from public.players p where p.id = p_player and p.club_id = public.my_club_id() for update;
  if v_p.id is null then
    raise exception 'Joueur introuvable dans votre club.' using errcode = 'P0002';
  end if;
  if v_p.team_id = p_team or p_team = any(coalesce(v_p.other_team_ids, '{}')) then
    return false;   -- déjà dans cette équipe
  end if;
  if v_p.team_id is null then
    update public.players set team_id = p_team where id = p_player;
  else
    update public.players set other_team_ids = coalesce(other_team_ids, '{}') || p_team where id = p_player;
  end if;
  return true;
end; $$;
revoke all on function public.player_join_team(bigint, bigint) from public, anon;
grant execute on function public.player_join_team(bigint, bigint) to authenticated;

commit;
