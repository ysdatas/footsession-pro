/* ============================================================
   LMFC Performance — lmfc_v92_retour.sql : retour arrière de lmfc_v92.sql
   Retire la messagerie du club : conversations et messages perdus. Le fil de
   réathlé (lmfc_v87.sql) n'est pas touché.
   ============================================================ */
begin;

do $$
begin
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'club_messages') then
    execute 'alter publication supabase_realtime drop table public.club_messages';
  end if;
end $$;

drop function if exists public.club_message_notifs_take();
drop function if exists public.club_message_directory();
drop function if exists public.club_unread();
drop function if exists public.club_conversations_list();
drop function if exists public.club_message_retire(bigint);
drop function if exists public.club_conversation_read(bigint);
drop function if exists public.club_conversation_rename(bigint, text);
drop function if exists public.club_conversation_leave(bigint);
drop function if exists public.club_conversation_add(bigint, uuid[]);
drop function if exists public.club_conversation_start(uuid[], text);
drop table if exists public.club_messages;
drop table if exists public.club_conversation_members;
drop table if exists public.club_conversations;
drop function if exists public.club_messages_after();
drop function if exists public.club_messages_keep();
drop function if exists public.club_conv_member(bigint);
drop function if exists public.club_msg_can_reach(uuid);
drop function if exists public.club_msg_person(uuid);

commit;
