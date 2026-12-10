/* ============================================================
   LMFC Performance — lmfc_v91.sql (n° 109) : masquer une vidéo au joueur
   À exécuter après lmfc_v90.sql (et lmfc_v89.sql). Rejouable et transactionnelle.
   Retour arrière : lmfc_v91_retour.sql (les vidéos masquées redeviennent visibles).

   Le staff vidéo cache une vidéo à un joueur sans la supprimer, depuis la fiche
   du joueur ou Vidéos joueurs (pas seulement Retours de match) :
     - player_videos.masque : vrai = le joueur ne la voit plus, ni ses
       séquences (video_sequences_match_open, lmfc_v89.sql, suit la lecture de
       player_videos) ; le Worker ne signe plus son lien ; my_matches() ne la
       propose plus ; le staff la voit toujours, avec la mention « Masquée » ;
     - player_video_set_masque(vidéo, masque) : seulement le staff vidéo
       (can_manage_player_videos) qui modifie ce joueur (player_level =
       'modification') ; jamais le lecteur ni le joueur. Une ligne par joueur :
       la vidéo d'un match reste visible des autres joueurs.
   Témoin : player_video_set_masque() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

alter table public.player_videos add column if not exists masque boolean not null default false;

-- Règle restrictive, en plus des autres : un compte joueur ne lit pas une vidéo masquée.
drop policy if exists player_videos_masque on public.player_videos;
create policy player_videos_masque on public.player_videos as restrictive for select
  using (not masque or not (select public.has_role('joueur')));

create or replace function public.player_video_set_masque(p_video bigint, p_masque boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_player bigint;
begin
  select v.player_id into v_player from public.player_videos v
   where v.id = p_video and v.club_id = public.my_club_id();
  if v_player is null or not public.can_manage_player_videos() or public.is_lecteur()
     or public.player_level(v_player) <> 'modification' then
    raise exception 'Vous ne pouvez pas masquer cette vidéo.' using errcode = '42501';
  end if;
  update public.player_videos set masque = coalesce(p_masque, false) where id = p_video;
  return coalesce(p_masque, false);
end; $$;
revoke all on function public.player_video_set_masque(bigint, boolean) from public, anon;
grant execute on function public.player_video_set_masque(bigint, boolean) to authenticated;

-- Mes matchs (lmfc_v76.sql) : la vidéo du match seulement si elle n'est pas masquée.
create or replace function public.my_matches()
returns table (id bigint, date_match date, heure time, adversaire text, competition text, lieu text, stade text,
               score_pour integer, score_contre integer, equipe text, video_id bigint)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, p.club_id from public.players p
     where p.auth_user_id = auth.uid() and public.has_role('joueur')
     limit 1)
  select m.id, m.date_match, m.heure, m.adversaire, m.competition, m.lieu, m.stade, m.score_pour, m.score_contre, t.nom,
         (select v.id from public.player_videos v where v.match_id = m.id and v.player_id = me.id and not v.masque order by v.created_at limit 1)
    from public.matches m
    cross join me
    left join public.teams t on t.id = m.team_id
   where m.club_id = me.club_id and public.match_open_to(m.id, me.id)
   order by m.date_match desc, m.heure desc nulls last, m.id desc;
$$;
revoke all on function public.my_matches() from public, anon;
grant execute on function public.my_matches() to authenticated;

commit;
