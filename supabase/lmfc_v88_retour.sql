/* ============================================================
   LMFC Performance — lmfc_v88_retour.sql : retour arrière de lmfc_v88.sql
   (rappels des séances de réathlé). La trace des rappels et l'empreinte du
   secret du Worker sont perdues. Rejouable et transactionnelle.
   Penser à retirer aussi le Cron Trigger (wrangler.jsonc) : sans ces
   fonctions, il échoue toutes les 15 minutes (sans autre effet).
   ============================================================ */
begin;

drop function if exists public.rehab_reminders_gone(text, bigint[]);
drop function if exists public.rehab_reminders_due(text, integer);
drop function if exists public.rehab_reminders_pick(timestamp, integer);
drop function if exists public.cron_secret_check(text);
drop function if exists public.cron_secret_set(text);

drop table if exists public.rehab_reminders;
drop table if exists public.cron_keys;

commit;
