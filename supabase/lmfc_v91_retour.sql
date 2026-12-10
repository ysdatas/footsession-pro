/* ============================================================
   LMFC Performance — lmfc_v91_retour.sql : retour arrière de lmfc_v91.sql
   Les vidéos masquées redeviennent visibles des joueurs. my_matches() revient
   à sa version de lmfc_v76.sql.
   ============================================================ */
begin;

-- Joueur connecté : ses matchs ouverts, du plus récent au plus ancien. Rien pour un compte staff.
create or replace function public.my_matches()
returns table (id bigint, date_match date, heure time, adversaire text, competition text, lieu text, stade text,
               score_pour integer, score_contre integer, equipe text, video_id bigint)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, p.club_id from public.players p
     where p.auth_user_id = auth.uid() and public.has_role('joueur')
     limit 1)
  select m.id, m.date_match, m.heure, m.adversaire, m.competition, m.lieu, m.stade, m.score_pour, m.score_contre, t.nom,
         (select v.id from public.player_videos v where v.match_id = m.id and v.player_id = me.id order by v.created_at limit 1)
    from public.matches m
    cross join me
    left join public.teams t on t.id = m.team_id
   where m.club_id = me.club_id and public.match_open_to(m.id, me.id)
   order by m.date_match desc, m.heure desc nulls last, m.id desc;
$$;
revoke all on function public.my_matches() from public, anon;
grant execute on function public.my_matches() to authenticated;

drop policy if exists player_videos_masque on public.player_videos;
drop function if exists public.player_video_set_masque(bigint, boolean);
alter table public.player_videos drop column if exists masque;

commit;
