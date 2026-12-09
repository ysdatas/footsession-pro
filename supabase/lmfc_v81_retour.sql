/* ============================================================
   LMFC Performance — lmfc_v81_retour.sql : retour arrière de lmfc_v81.sql
   Retire le statut « Blessé » : les statuts posés sont perdus. Les présences
   des séances ne sont pas touchées. À passer après lmfc_v82_retour.sql si
   lmfc_v82.sql a été passée.
   ============================================================ */
begin;

drop function if exists public.player_unset_blesse(bigint);
drop function if exists public.player_set_blesse(bigint, date);
drop function if exists public.player_blesse_can_set(bigint);
drop table if exists public.player_blesse;

commit;
