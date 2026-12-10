/* ============================================================
   LMFC Performance — lmfc_v93_retour.sql : retour arrière de lmfc_v93.sql
   Retire l'étape de réathlé : les étapes posées sont perdues. Les blessures
   et le statut « Blessé » ne sont pas touchés ; player_blessures_list()
   reprend sa forme de lmfc_v90.sql,
   video_watch_detail() celle de lmfc_v89.sql.
   ============================================================ */
begin;

-- Suivi vidéo : forme de lmfc_v89.sql.
drop function if exists public.video_watch_detail(bigint);
create function public.video_watch_detail(p_player bigint)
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
revoke all on function public.video_watch_detail(bigint) from public, anon;
grant execute on function public.video_watch_detail(bigint) to authenticated;

drop function if exists public.player_blessure_etape(bigint, text);
drop function if exists public.player_blessures_list(bigint);
create function public.player_blessures_list(p_player bigint)
returns table (id bigint, debut date, fin date, jours integer, seances integer)
language sql stable security invoker set search_path = public as $$
  select b.id, b.debut, b.fin,
         (coalesce(b.fin, (now() at time zone 'Europe/Paris')::date) - b.debut)::integer,
         (select count(*)::integer from public.attendance a join public.sessions s on s.id = a.session_id
           where a.player_id = b.player_id and a.statut = 'blesse'
             and s.date_seance >= b.debut and (b.fin is null or s.date_seance < b.fin))
    from public.player_blessures b
   where b.player_id = p_player
   order by b.debut desc;
$$;
revoke all on function public.player_blessures_list(bigint) from public, anon;
grant execute on function public.player_blessures_list(bigint) to authenticated;
alter table public.player_blessures drop constraint if exists player_blessures_etape_check;
alter table public.player_blessures drop column if exists etape;

commit;
