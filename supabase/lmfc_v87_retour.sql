/* ============================================================
   LMFC Performance — lmfc_v87_retour.sql : retour arrière de lmfc_v87.sql
   (messagerie de réathlétisation). Les messages, les lectures et la trace
   des notifications sont perdus. Rejouable et transactionnelle.
   ============================================================ */
begin;

do $$
begin
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rehab_messages') then
    execute 'alter publication supabase_realtime drop table public.rehab_messages';
  end if;
end $$;

drop function if exists public.message_notifs_take();
drop function if exists public.rehab_unread();
drop function if exists public.rehab_threads();
drop function if exists public.rehab_thread_read(bigint);
drop function if exists public.rehab_message_retire(bigint);

drop table if exists public.message_notifs;
drop table if exists public.rehab_message_reads;
drop table if exists public.rehab_messages;

drop function if exists public.rehab_messages_keep();
drop function if exists public.rehab_thread_ok(bigint);

commit;
