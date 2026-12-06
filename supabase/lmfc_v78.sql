/* ============================================================
   LMFC Performance — lmfc_v78.sql : correctif de lmfc_v77.sql
   À exécuter après lmfc_v77.sql. Transactionnelle ; rejouable.

   lmfc_v77.sql a créé une clé étrangère clubs.admin_principal → profiles.
   Il y avait déjà profiles.club_id → clubs : PostgREST voit alors deux
   relations entre profiles et clubs et refuse toute lecture imbriquée
   « profiles?select=…,clubs(…) » (PGRST201, « more than one relationship »).
   C'est la lecture du profil à chaque page (auth.js, player-nav.js) :
   plus aucune page ne s'ouvrait.

   La clé étrangère est retirée ; la colonne reste. Rien n'en dépendait :
   guard_admin_principal (aucun changement par l'API), set_admin_principal
   (un administrateur du club seulement) et is_admin_principal (jointure sur
   profiles : un compte supprimé n'est plus principal) gardent la règle.

   Témoin : club_profile_links() (2 = clé retirée ; refusée à anon : 42501).
   Retour arrière : lmfc_v78_retour.sql.
   ============================================================ */

begin;

do $$
declare r record;
begin
  for r in select conname from pg_constraint
            where conrelid = 'public.clubs'::regclass and contype = 'f'
              and confrelid = 'public.profiles'::regclass
  loop
    execute format('alter table public.clubs drop constraint %I', r.conname);
  end loop;
end $$;

-- Un compte supprimé ne reste pas désigné (ce que faisait « on delete set null »).
create or replace function public.clear_admin_principal()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.clubs set admin_principal = null where admin_principal = old.id;
  return old;
end $$;
revoke all on function public.clear_admin_principal() from public, anon, authenticated;
drop trigger if exists clear_admin_principal on public.profiles;
create trigger clear_admin_principal after delete on public.profiles
  for each row execute function public.clear_admin_principal();

-- Témoin : nombre de clés étrangères entre profiles et clubs (doit valoir 1).
create or replace function public.club_profile_links()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from pg_constraint
   where contype = 'f'
     and ((conrelid = 'public.clubs'::regclass and confrelid = 'public.profiles'::regclass)
       or (conrelid = 'public.profiles'::regclass and confrelid = 'public.clubs'::regclass));
$$;
revoke all on function public.club_profile_links() from public, anon;
grant execute on function public.club_profile_links() to authenticated;

commit;
