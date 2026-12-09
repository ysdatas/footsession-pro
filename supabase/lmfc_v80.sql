/* ============================================================
   LMFC Performance — lmfc_v80.sql (n° 98) : rôle « Préparateur réathlétisation »
   À exécuter après lmfc_v79.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v80_retour.sql (refusé s'il reste un compte ou une
   invitation avec ce rôle).

   Nouveau rôle 'reathle' (plan : project-docs/plan-reathletisation.md) :
     - joueurs : tout le club en lecture (player_level_for), sans réglage
       d'équipe ; un joueur extérieur jamais ; l'exception « aucun » de
       Mon club › Accès le masque. Jamais « modification » sur une fiche ;
     - séances, matchs, événements : rien (team_level, session_level,
       session_level_for → 'aucun', même avec un accès nominatif) ;
     - il reste du staff (is_staff()) : il lit, pour les joueurs qu'il voit,
       le parcours, les objectifs et préventions, le programme individuel ;
       ni performance (can_view_performance), ni vidéos (can_read_videos),
       ni RPE, ni formulaires, ni bibliothèque vidéo (listes de rôles
       inchangées) ; aucune écriture : aucune règle d'écriture ne le cite ;
     - invitation sans périmètre (claim_club_access, club_access_perimetre_check) ;
       responsabilité « Préparateur réathlétisation » ('reathletiseur') ;
     - le statut « blessé » et l'espace réathlé arrivent avec lmfc_v81.sql.
   Aucune table nouvelle : les trois règles lecteur (lmfc_v22.sql) sont déjà
   sur toutes les tables touchées.
   Témoin : reathle_role() (refusée à anon : 42501).
   ============================================================ */
begin;

-- 1) Le rôle et la responsabilité ----------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'coach', 'prepa', 'analyste', 'lecteur', 'reathle', 'joueur'));
alter table public.club_access drop constraint if exists club_access_role_check;
alter table public.club_access add constraint club_access_role_check
  check (role in ('admin', 'coach', 'prepa', 'analyste', 'lecteur', 'reathle', 'joueur'));

alter table public.profiles drop constraint if exists profiles_responsabilite_check;
alter table public.profiles add constraint profiles_responsabilite_check check (
  responsabilite is null or responsabilite in ('administrateur', 'directeur_sportif', 'responsable_categorie',
  'entraineur_principal', 'entraineur_adjoint', 'preparateur', 'analyste', 'scout', 'reathletiseur'));
alter table public.club_access drop constraint if exists club_access_v55_check;
alter table public.club_access add constraint club_access_v55_check check (
  char_length(nom) <= 120
  and (responsabilite is null or responsabilite in ('administrateur', 'directeur_sportif', 'responsable_categorie',
       'entraineur_principal', 'entraineur_adjoint', 'preparateur', 'analyste', 'scout', 'reathletiseur')));
-- Pas de périmètre à choisir : il lit tout le club. NOT VALID, comme lmfc_v55.sql.
alter table public.club_access drop constraint if exists club_access_perimetre_check;
alter table public.club_access add constraint club_access_perimetre_check
  check (role in ('admin', 'joueur', 'reathle') or cardinality(team_ids) > 0 or lecture_club) not valid;

create or replace function public.is_reathle()
returns boolean language sql security definer stable set search_path = public as $$
  select public.has_role('reathle');
$$;
revoke all on function public.is_reathle() from public, anon;
grant execute on function public.is_reathle() to authenticated;

-- 2) Joueurs : tout le club en lecture (dernière définition : lmfc_v54.sql) -----------------
create or replace function public.player_level_for(p_profile uuid, p_player bigint)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when me.id is null or me.role = 'joueur' or pl.id is null or pl.club_id is distinct from me.club_id then 'aucun'
    when me.role = 'admin' then 'modification'
    -- Réathlé (lmfc_v80.sql) : tout le club en lecture, jamais un extérieur ; « aucun » réglé par l'admin le masque.
    when me.role = 'reathle' then case when pl.exterieur or x.niveau = 'aucun' then 'aucun' else 'lecture' end
    when pl.exterieur then case
      when x.niveau is not null then x.niveau
      when me.role in ('coach', 'analyste') then 'modification'
      when me.role = 'prepa' then 'lecture'
      else 'aucun'
    end
    when me.role = 'lecteur' then case
      when x.niveau = 'aucun' then 'aucun'
      when x.niveau is not null then 'lecture'
      when pl.team_id = any(me.team_ids) or coalesce(pl.other_team_ids, '{}') && me.team_ids then 'lecture'
      when cardinality(me.team_ids) > 0 then 'aucun'
      when pl.team_id is null and cardinality(coalesce(pl.other_team_ids, '{}')) = 0
           and exists (select 1 from public.teams t where t.club_id = me.club_id) then 'aucun'
      else 'lecture'
    end
    when me.role = 'analyste' then case
      when x.niveau = 'aucun' then 'aucun'
      when x.niveau is not null then x.niveau
      when pl.team_id = any(me.team_ids) or coalesce(pl.other_team_ids, '{}') && me.team_ids then 'modification'
      else 'aucun'
    end
    when x.niveau is not null then x.niveau
    when pl.team_id = any(me.team_ids) or coalesce(pl.other_team_ids, '{}') && me.team_ids then 'modification'
    when not exists (select 1 from public.teams t where t.club_id = me.club_id) then 'modification'
    when me.lecture_club and (pl.team_id is not null or cardinality(coalesce(pl.other_team_ids, '{}')) > 0) then 'lecture'
    else 'aucun'
  end
  from (select 1) d
  left join public.profiles me on me.id = p_profile
  left join public.players pl on pl.id = p_player
  left join public.staff_player_access x on x.profile_id = p_profile and x.player_id = p_player;
$function$;

-- 3) Séances et matchs : rien (dernières définitions, plus 'reathle' dans la première ligne) ---
create or replace function public.team_level(p_team bigint)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when me.id is null or me.role in ('joueur', 'lecteur', 'reathle') then 'aucun'
    when me.role = 'admin' then 'modification'
    when me.role = 'analyste' and (p_team is null or not (p_team = any(me.team_ids))) then 'aucun'
    when p_team is not null and p_team = any(me.team_ids) then case when me.role in ('coach', 'analyste') then 'modification' else 'lecture' end
    when p_team is null and cardinality(me.team_ids) > 0 then 'lecture'
    when not exists (select 1 from public.teams t where t.club_id = me.club_id)
      then case when me.role in ('coach', 'analyste') then 'modification' else 'lecture' end
    when me.lecture_club then 'lecture'
    else 'aucun'
  end
  from (select 1) d left join public.profiles me on me.id = auth.uid();
$function$;

create or replace function public.session_level(p_id bigint, p_club bigint, p_created_by uuid, p_acces text, p_team bigint)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when p_club is distinct from public.my_club_id() or me.role is null or me.role in ('joueur', 'lecteur', 'reathle') then 'aucun'
    when me.role = 'admin' then 'modification'
    when me.role = 'analyste' then case
      when p_team is not null and public.session_team_level(p_id, p_team) = 'modification' then 'modification'
      else 'aucun'
    end
    when p_created_by = auth.uid() then 'modification'
    when a.niveau = 'modification' and me.role not in ('admin', 'coach') then 'lecture'
    when a.niveau is not null then a.niveau
    when p_acces = 'club' then case when me.role in ('admin', 'coach') then 'modification' else 'lecture' end
    else public.session_team_level(p_id, p_team)
  end
  from (select 1) x
  left join public.session_access a on a.session_id = p_id and a.profile_id = auth.uid()
  left join public.profiles me on me.id = auth.uid();
$function$;

create or replace function public.session_level_for(p_profile uuid, p_id bigint, p_club bigint, p_created_by uuid, p_acces text, p_team bigint)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when me.id is null or p_club is distinct from me.club_id or me.role in ('joueur', 'lecteur', 'reathle') then 'aucun'
    when me.role = 'admin' then 'modification'
    when p_created_by = me.id then 'modification'
    when a.niveau = 'modification' and me.role not in ('admin', 'coach') then 'lecture'
    when a.niveau is not null then a.niveau
    when p_acces = 'club' then case when me.role in ('admin', 'coach') then 'modification' else 'lecture' end
    when p_team is not null and (array[p_team] || coalesce((select s.other_team_ids from public.sessions s where s.id = p_id), '{}')) && me.team_ids
      then case when me.role in ('coach', 'analyste') then 'modification' else 'lecture' end
    when p_team is null and cardinality(me.team_ids) > 0 then 'lecture'
    when not exists (select 1 from public.teams t where t.club_id = me.club_id)
      then case when me.role in ('coach', 'analyste') then 'modification' else 'lecture' end
    when me.lecture_club then 'lecture'
    else 'aucun'
  end
  from (select 1) x
  left join public.profiles me on me.id = p_profile
  left join public.session_access a on a.session_id = p_id and a.profile_id = p_profile;
$function$;

-- 4) Mon club : changer de rôle, rejoindre le club par son adresse ------------------------------
create or replace function public.club_set_member_role(p_profile_id uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_club_id bigint;
  v_pro_team bigint;
begin
  select club_id into v_club_id from public.profiles where id = auth.uid() and role = 'admin';
  if v_club_id is null then raise exception 'Action réservée à l’administrateur du club.'; end if;
  if p_profile_id = auth.uid() then raise exception 'Vous ne pouvez pas modifier votre propre rôle.'; end if;
  if p_role not in ('admin', 'coach', 'prepa', 'analyste', 'lecteur', 'reathle') then
    raise exception 'Rôle invalide. Pour le rôle Joueur, associez une fiche joueur.';
  end if;
  if not exists (select 1 from public.profiles where id = p_profile_id and club_id = v_club_id) then
    raise exception 'Ce membre ne fait pas partie de votre club.';
  end if;

  if p_role = 'analyste' then
    v_pro_team := public.analyste_default_team(v_club_id);
  end if;
  update public.players set auth_user_id = null where auth_user_id = p_profile_id;
  update public.profiles pr
     set role = p_role,
         team_ids = case when p_role = 'analyste' and cardinality(coalesce(pr.team_ids, '{}')) = 0
                         and v_pro_team is not null then array[v_pro_team] else pr.team_ids end
   where pr.id = p_profile_id and pr.club_id = v_club_id;
end; $function$;

create or replace function public.claim_club_access()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_acc public.club_access%rowtype;
  v_teams bigint[];
  v_pro_team bigint;
begin
  if v_uid is null then return null; end if;
  select lower(u.email) into v_email from auth.users u
    where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then return null; end if;
  select * into v_acc from public.club_access
    where email = v_email and claimed_at is null
    order by created_at desc limit 1;
  if v_acc.id is null then return null; end if;
  if exists (select 1 from public.profiles where id = v_uid
             and club_id is not null and club_id <> v_acc.club_id) then
    return null;
  end if;
  v_teams := array(select t.id from public.teams t where t.id = any(v_acc.team_ids) and t.club_id = v_acc.club_id order by t.id);
  -- Staff sans périmètre : rien n'est activé (aucun accès temporaire global).
  if v_acc.role not in ('admin', 'joueur', 'reathle') and cardinality(v_teams) = 0 and not v_acc.lecture_club then
    return 'en_attente';
  end if;
  if v_acc.player_id is not null then
    if exists (select 1 from public.players where id = v_acc.player_id
               and auth_user_id is not null and auth_user_id <> v_uid) then
      raise exception 'Cette fiche joueur est déjà associée à un autre compte.';
    end if;
    update public.players set auth_user_id = null where auth_user_id = v_uid and id <> v_acc.player_id;
    update public.players set auth_user_id = v_uid where id = v_acc.player_id;
  else
    update public.players set auth_user_id = null where auth_user_id = v_uid;
  end if;

  update public.profiles set club_id = v_acc.club_id, role = v_acc.role where id = v_uid;
  -- En second : la garde des profils vide les équipes d'un compte qui change de club.
  update public.profiles set team_ids = v_teams, lecture_club = v_acc.lecture_club,
         responsabilite = coalesce(v_acc.responsabilite, responsabilite),
         nom = coalesce(nullif(btrim(nom), ''), nullif(btrim(v_acc.nom), ''), nom)
   where id = v_uid;
  if v_acc.role = 'analyste' then
    v_pro_team := public.analyste_default_team(v_acc.club_id);
    if v_pro_team is not null then
      update public.profiles set team_ids = array[v_pro_team]
       where id = v_uid and club_id = v_acc.club_id and cardinality(coalesce(team_ids, '{}')) = 0;
    end if;
  end if;
  update public.club_access set claimed_by = v_uid, claimed_at = now() where id = v_acc.id;
  return v_acc.role;
end; $function$;

-- Témoin
create or replace function public.reathle_role()
returns text language sql immutable set search_path = public as $$ select 'reathle'::text $$;
revoke all on function public.reathle_role() from public, anon;
grant execute on function public.reathle_role() to authenticated;

commit;
