/* ============================================================
   LMFC Performance — lmfc_v94_retour.sql : retour arrière de lmfc_v94.sql
   Retire la composition sur le terrain : système de jeu et postes perdus.
   Les joueurs du match, leurs statuts et leurs statistiques restent.
   ============================================================ */
begin;

drop function if exists public.match_compo_ok();
drop trigger if exists trg_match_players_poste on public.match_players;
drop function if exists public.match_players_poste_titulaire();
alter table public.match_players drop constraint if exists match_players_poste_check;
alter table public.match_players drop column if exists poste;
alter table public.matches drop constraint if exists matches_systeme_check;
alter table public.matches drop column if exists systeme;

commit;
