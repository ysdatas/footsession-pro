/* ============================================================
   LMFC Performance — lmfc_v77_retour.sql : retour arrière de lmfc_v77.sql
   Le créateur d'une séance et tout administrateur règlent de nouveau ses
   droits d'accès (lmfc_v14.sql, lmfc_v52.sql). L'administrateur principal
   est oublié. Rejouable et transactionnel.
   ============================================================ */
begin;

drop policy if exists session_access_write on public.session_access;
create policy session_access_write on public.session_access for all
  using (exists (select 1 from public.sessions s where s.id = session_id and s.club_id = public.my_club_id()
                  and (s.created_by = auth.uid() or public.is_club_admin())))
  with check (
    exists (select 1 from public.sessions s where s.id = session_id and s.club_id = public.my_club_id()
             and (s.created_by = auth.uid() or public.is_club_admin()))
    and public.staff_can_receive(profile_id, niveau));

-- guard_session_access de lmfc_v52.sql
create or replace function public.guard_session_access()
returns trigger language plpgsql security invoker set search_path = public as $$
declare
  v_old  bigint[] := '{}';
  v_new  bigint[] := array_remove(array[new.team_id] || coalesce(new.other_team_ids, '{}'), null);
  v_team bigint;
begin
  if auth.uid() is null then return new; end if;   -- SQL Editor, tâches serveur
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    if (new.acces is distinct from old.acces or new.created_by is distinct from old.created_by)
       and not (old.created_by = auth.uid() or public.is_club_admin()) then
      new.acces := old.acces;
      new.created_by := old.created_by;
    end if;
    v_old := array_remove(array[old.team_id] || coalesce(old.other_team_ids, '{}'), null);
  end if;
  if public.has_role('analyste') then new.acces := 'equipe'; end if;
  -- Corbeille, suppression d'une équipe, fusion : les fonctions de la base passent.
  if current_user <> 'authenticated' then return new; end if;
  if tg_op = 'INSERT' then
    new.fusionnee_dans := null; new.fusionnee_le := null;
  else
    new.fusionnee_dans := old.fusionnee_dans; new.fusionnee_le := old.fusionnee_le;
  end if;
  foreach v_team in array v_new loop
    if not v_team = any(v_old) and public.team_level(v_team) <> 'modification' then
      raise exception 'Cette séance ne peut être rangée que dans une de vos équipes.' using errcode = '42501';
    end if;
  end loop;
  if tg_op = 'UPDATE' and not (old.created_by = auth.uid() or public.is_club_admin()) then
    foreach v_team in array v_old loop
      if not v_team = any(v_new) and public.team_level(v_team) <> 'modification' then
        raise exception 'Seul le staff de l''équipe « % » peut la retirer de cette séance.',
          (select t.nom from public.teams t where t.id = v_team) using errcode = '42501';
      end if;
    end loop;
  end if;
  return new;
end; $$;

drop function if exists public.set_admin_principal(uuid);
drop trigger if exists guard_admin_principal on public.clubs;
drop function if exists public.guard_admin_principal();
drop function if exists public.is_admin_principal();
alter table public.clubs drop column if exists admin_principal;

commit;
