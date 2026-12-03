/* ============================================================
   LMFC Performance — lmfc_v76.sql : l'accès des joueurs à un match
   À exécuter après lmfc_v75.sql. Rejouable et transactionnelle.

   Retours de match › un match › « Accès des joueurs » (match-access.js) : le
   staff décide si les joueurs peuvent consulter ce match, et lesquels :
     - matches.acces_joueurs : 'aucun' (défaut : staff seulement), 'equipe'
       (joueurs de l'équipe du match, principale ou « joue aussi en »),
       'feuille' (joueurs de la feuille de match), 'selection' (joueurs choisis :
       matches.acces_joueurs_ids, des joueurs du club que ce staff voit) ;
     - le réglage s'écrit avec les droits du match (matches_write, lmfc_v19.sql :
       staff de l'équipe du match en modification, administrateur) ;
     - my_matches() : pour le joueur connecté, les matchs ouverts à lui, avec ce
       qui lui est donné : infos (adversaire, date, heure, compétition, lieu,
       stade, équipe), score, et sa vidéo du match s'il l'a reçue (player_videos,
       lmfc_v75.sql). Jamais le commentaire général, « À retenir », les
       informations du staff ni la feuille de match (notes, commentaires) :
       la table matches reste fermée aux joueurs (matches_read inchangée).

   Témoin : my_matches() (API publique : 42501 si la migration est passée).
   Retour arrière : lmfc_v76_retour.sql (les matchs redeviennent fermés aux joueurs).
   ============================================================ */
begin;

alter table public.matches add column if not exists acces_joueurs text not null default 'aucun';
alter table public.matches add column if not exists acces_joueurs_ids bigint[] not null default '{}';
alter table public.matches drop constraint if exists matches_acces_joueurs_check;
alter table public.matches add constraint matches_acces_joueurs_check
  check (acces_joueurs in ('aucun', 'equipe', 'feuille', 'selection'));

-- Liste choisie : seulement en 'selection', des joueurs du club que l'auteur voit (RLS), sans doublon.
create or replace function public.guard_match_acces()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.acces_joueurs <> 'selection' then
    new.acces_joueurs_ids := '{}';
  else
    new.acces_joueurs_ids := coalesce((select array_agg(distinct p.id order by p.id) from public.players p
                                         where p.id = any(new.acces_joueurs_ids) and p.club_id = new.club_id), '{}');
  end if;
  return new;
end; $$;
drop trigger if exists guard_match_acces on public.matches;
create trigger guard_match_acces before insert or update of acces_joueurs, acces_joueurs_ids, club_id on public.matches
  for each row execute function public.guard_match_acces();

-- Le match est ouvert à ce joueur. Interne : dirait à n'importe quel compte quels matchs sont ouverts à qui.
create or replace function public.match_open_to(p_match bigint, p_player bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.matches m join public.players p on p.id = p_player and p.club_id = m.club_id
     where m.id = p_match and case m.acces_joueurs
       when 'equipe'    then m.team_id is not null and (m.team_id = p.team_id or m.team_id = any(coalesce(p.other_team_ids, '{}')))
       when 'feuille'   then exists (select 1 from public.match_players mp where mp.match_id = m.id and mp.player_id = p.id)
       when 'selection' then p.id = any(m.acces_joueurs_ids)
       else false end);
$$;
revoke all on function public.match_open_to(bigint, bigint) from public, anon, authenticated;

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

commit;
