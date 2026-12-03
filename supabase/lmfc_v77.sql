/* ============================================================
   LMFC Performance — lmfc_v77.sql : droits d'accès des séances réservés
   à l'administrateur principal
   À exécuter après lmfc_v76.sql. Transactionnelle ; rejouable avec la même adresse.

   AVANT D'EXÉCUTER : remplacez ADRESSE@A.REMPLACER (section 4, en bas) par
   l'adresse de connexion de votre compte administrateur. Sans cela, rien
   n'est appliqué (erreur explicite).

   Un seul compte du club règle les droits d'accès des séances :
     - clubs.admin_principal : ce compte (un administrateur du club) ;
       is_admin_principal() : le compte connecté l'est ;
     - sessions.acces (« Accès de base » : staff de l'équipe / tout le staff
       du club) ne change que par lui ; à la création, une séance d'un autre
       compte part toujours en 'equipe' (guard_session_access) ;
     - session_access (réglages par personne : Aucun / Lecture / Modification)
       ne s'écrit que par lui (session_access_write). Le créateur d'une séance
       et les autres administrateurs ne règlent plus les droits ;
     - rien d'autre ne change : les coachs de l'équipe de la séance la
       modifient comme avant (session_level, team_level), le reste du staff de
       l'équipe la lit ; aucune séance d'une autre équipe n'est ouverte
       automatiquement. Les réglages déjà enregistrés restent ;
     - set_admin_principal(compte) : l'administrateur principal passe la main à
       un autre administrateur du club. Le champ ne s'écrit pas autrement par
       l'API (guard_admin_principal).
   Un administrateur principal qui perd le rôle admin ou quitte le club ne
   règle plus rien : désigner le suivant depuis le SQL Editor (section 4).

   Témoin : is_admin_principal() (API publique : 42501 si la migration est passée).
   Retour arrière : lmfc_v77_retour.sql (le créateur et tout administrateur
   règlent de nouveau les droits).
   ============================================================ */
begin;

-- ------------------------------------------------------------
-- 1) L'administrateur principal du club
-- ------------------------------------------------------------
alter table public.clubs add column if not exists admin_principal uuid references public.profiles on delete set null;

create or replace function public.is_admin_principal()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles me join public.clubs c on c.id = me.club_id
                  where me.id = auth.uid() and me.role = 'admin' and c.admin_principal = me.id);
$$;
revoke all on function public.is_admin_principal() from public, anon;
grant execute on function public.is_admin_principal() to authenticated;

-- Par l'API (club_update : tout administrateur), le champ ne bouge pas : seul set_admin_principal le change.
create or replace function public.guard_admin_principal()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_user = 'authenticated' then new.admin_principal := old.admin_principal; end if;
  return new;
end; $$;
drop trigger if exists guard_admin_principal on public.clubs;
create trigger guard_admin_principal before update of admin_principal on public.clubs
  for each row execute function public.guard_admin_principal();

create or replace function public.set_admin_principal(p_profile uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin_principal() then
    raise exception 'Réservé à l''administrateur principal.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile and p.club_id = public.my_club_id() and p.role = 'admin') then
    raise exception 'Choisissez un administrateur du club.' using errcode = '22023';
  end if;
  update public.clubs set admin_principal = p_profile where id = public.my_club_id();
end; $$;
revoke all on function public.set_admin_principal(uuid) from public, anon;
grant execute on function public.set_admin_principal(uuid) to authenticated;

-- ------------------------------------------------------------
-- 2) Accès de base d'une séance : l'administrateur principal seulement
--    (reprend lmfc_v52.sql ; seuls changent les deux blocs marqués v77)
-- ------------------------------------------------------------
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
    if not public.is_admin_principal() then new.acces := 'equipe'; end if;   -- v77
  else
    -- v77 : l'accès de base, par l'administrateur principal ; le créateur, comme avant.
    if new.acces is distinct from old.acces and not public.is_admin_principal() then
      new.acces := old.acces;
    end if;
    if new.created_by is distinct from old.created_by and not (old.created_by = auth.uid() or public.is_club_admin()) then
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

-- ------------------------------------------------------------
-- 3) Réglages par personne : l'administrateur principal seulement
-- ------------------------------------------------------------
drop policy if exists session_access_write on public.session_access;
create policy session_access_write on public.session_access for all
  using (public.is_admin_principal()
         and exists (select 1 from public.sessions s where s.id = session_id and s.club_id = public.my_club_id()))
  with check (public.is_admin_principal()
    and exists (select 1 from public.sessions s where s.id = session_id and s.club_id = public.my_club_id())
    and public.staff_can_receive(profile_id, niveau));

-- ------------------------------------------------------------
-- 4) Désignation : REMPLACEZ l'adresse ci-dessous par la vôtre avant d'exécuter
-- ------------------------------------------------------------
do $$
declare
  v_mail text := 'ADRESSE@A.REMPLACER';
begin
  if v_mail = 'ADRESSE@A.REMPLACER' then
    raise exception 'lmfc_v77.sql : remplacez ADRESSE@A.REMPLACER (section 4) par l''adresse de votre compte administrateur, puis relancez.';
  end if;
  update public.clubs c set admin_principal = pr.id
    from auth.users u join public.profiles pr on pr.id = u.id
   where lower(u.email) = lower(btrim(v_mail)) and pr.role = 'admin' and c.id = pr.club_id;
  if not found then
    raise exception 'lmfc_v77.sql : aucun compte administrateur rattaché à un club avec l''adresse %.', v_mail;
  end if;
end $$;

commit;
