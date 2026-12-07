/* ============================================================
   LMFC Performance — lmfc_v83.sql : téléchargement des matchs par les joueurs
   À exécuter après lmfc_v79.sql (indépendante de lmfc_v80 à v82).
   Rejouable et transactionnelle. Retour arrière : lmfc_v83_retour.sql.

   1. players.telecharge_matchs : le joueur peut télécharger la vidéo de ses
      matchs (player_videos.match_id renseigné). Faux par défaut : il la
      regarde seulement. Seul l'administrateur du club la change (déclencheur
      guard_players_telecharge, même par un UPDATE direct permis par la RLS).
   2. set_match_download(joueurs, oui/non) : l'administrateur coche ou décoche
      des joueurs de son club (Mon club › Téléchargement des matchs).
   3. video_download_paths(chemins) : parmi des fichiers vidéo, ceux que ce
      compte a le droit de télécharger. Le Worker (/api/videos/sign) ne signe
      le lien de téléchargement (?dl=1) que pour eux :
        - staff (admin, coach, prépa, lecteur) : comme avant, tout ce qu'il voit
          (le Worker a déjà filtré par la RLS de player_videos / library_files) ;
        - joueur : ses vidéos hors match, et celles de ses matchs s'il est
          autorisé (telecharge_matchs).
      La lecture en ligne ne change pas.
   Témoin : video_download_paths() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

-- 1) Le droit, sur la fiche du joueur ---------------------------------------------------
alter table public.players add column if not exists telecharge_matchs boolean not null default false;

create or replace function public.guard_players_telecharge()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if ((tg_op = 'INSERT' and new.telecharge_matchs)
      or (tg_op = 'UPDATE' and new.telecharge_matchs is distinct from old.telecharge_matchs))
     and not public.has_role('admin') then
    raise exception 'Seul l''administrateur du club décide qui télécharge les matchs.' using errcode = '42501';
  end if;
  return new;
end; $$;
drop trigger if exists guard_players_telecharge on public.players;
create trigger guard_players_telecharge before insert or update of telecharge_matchs on public.players
  for each row execute function public.guard_players_telecharge();

-- 2) L'administrateur coche ou décoche (joueurs de son club seulement) ------------------
create or replace function public.set_match_download(p_players bigint[], p_on boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.has_role('admin') then
    raise exception 'Seul l''administrateur du club décide qui télécharge les matchs.' using errcode = '42501';
  end if;
  update public.players set telecharge_matchs = coalesce(p_on, false)
   where id = any(coalesce(p_players, '{}')) and club_id = public.my_club_id()
     and telecharge_matchs is distinct from coalesce(p_on, false);
  get diagnostics n = row_count;
  return n;
end; $$;
revoke all on function public.set_match_download(bigint[], boolean) from public, anon;
grant execute on function public.set_match_download(bigint[], boolean) to authenticated;

-- 3) Ce que ce compte peut télécharger (Worker) -------------------------------------------
create or replace function public.video_download_paths(p_paths text[])
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.p), '{}')
    from unnest(coalesce(p_paths, '{}')) as x(p)
   where public.has_role('admin', 'coach', 'prepa', 'lecteur')
      or exists (select 1 from public.player_videos v
                   join public.players pl on pl.id = v.player_id
                  where v.storage_path = x.p and pl.auth_user_id = auth.uid() and public.has_role('joueur')
                    and (v.match_id is null or pl.telecharge_matchs));
$$;
revoke all on function public.video_download_paths(text[]) from public, anon;
grant execute on function public.video_download_paths(text[]) to authenticated;

commit;
