/* ============================================================
   LMFC Performance — lmfc_v76_retour.sql : retour arrière de lmfc_v76.sql
   Les matchs redeviennent fermés aux joueurs : le réglage « Accès des
   joueurs » est oublié. Rejouable et transactionnel.
   ============================================================ */
begin;
drop function if exists public.my_matches();
drop function if exists public.match_open_to(bigint, bigint);
drop trigger if exists guard_match_acces on public.matches;
drop function if exists public.guard_match_acces();
alter table public.matches drop constraint if exists matches_acces_joueurs_check;
alter table public.matches drop column if exists acces_joueurs_ids;
alter table public.matches drop column if exists acces_joueurs;
commit;
