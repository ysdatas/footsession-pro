/* ============================================================
   LMFC Performance — lmfc_v83_retour.sql : retour arrière de lmfc_v83.sql
   Retire le droit de télécharger les matchs (colonne, déclencheur, fonctions).
   Avec le Worker de lmfc_v83.sql, plus aucun lien de téléchargement n'est
   alors signé (staff compris) : remettre aussi le Worker d'avant.
   ============================================================ */
begin;

drop function if exists public.video_download_paths(text[]);
drop function if exists public.set_match_download(bigint[], boolean);
drop trigger if exists guard_players_telecharge on public.players;
drop function if exists public.guard_players_telecharge();
alter table public.players drop column if exists telecharge_matchs;

commit;
