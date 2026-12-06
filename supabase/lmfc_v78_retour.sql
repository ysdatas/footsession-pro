/* LMFC Performance — lmfc_v78_retour.sql : retour arrière de lmfc_v78.sql.
   Remet la clé étrangère de lmfc_v77.sql (et donc le refus PGRST201 des
   lectures profiles?select=…,clubs(…)) : à n'utiliser qu'avant lmfc_v77_retour.sql. */
begin;
drop function if exists public.club_profile_links();
drop trigger if exists clear_admin_principal on public.profiles;
drop function if exists public.clear_admin_principal();
alter table public.clubs drop constraint if exists clubs_admin_principal_fkey;
alter table public.clubs add constraint clubs_admin_principal_fkey
  foreign key (admin_principal) references public.profiles on delete set null;
commit;
