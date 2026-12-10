/* ============================================================
   LMFC Performance — lmfc_v90_retour.sql : retour arrière de lmfc_v90.sql
   Retire le suivi des blessures : l'historique est perdu. Le statut
   « Blessé » (lmfc_v81.sql) et les présences des séances ne sont pas touchés.
   ============================================================ */
begin;

drop trigger if exists trg_player_blesse_history on public.player_blesse;
drop function if exists public.player_blesse_history();
drop function if exists public.player_blessures_list(bigint);
drop function if exists public.player_blessure_delete(bigint);
drop function if exists public.player_blessure_save(bigint, bigint, date, date);
drop table if exists public.player_blessures;

commit;
