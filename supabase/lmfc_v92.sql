/* ============================================================
   LMFC Performance — lmfc_v92.sql (n° 110) : messagerie du club
   À exécuter après lmfc_v91.sql (et lmfc_v87.sql). Rejouable et transactionnelle.
   Retour arrière : lmfc_v92_retour.sql (les conversations sont perdues).

   Tout le club se parle (décision du 10/12/2026) : conversations à deux ou en
   groupe, entre membres du staff (admin, coach, prépa, analyste, réathlé) et
   avec les joueurs. Le fil de réathlé (lmfc_v87.sql) reste tel quel, la page
   Messages le montre à côté.
     - qui écrit à qui (club_msg_can_reach) : un membre du staff à tout le
       staff du club et aux joueurs qu'il voit (player_level <> 'aucun') ; un
       joueur au staff de son club, jamais à un autre joueur ; jamais le
       lecteur (ni écrire ni être choisi), jamais un joueur extérieur, jamais
       un autre club ;
     - club_conversations (titre pour un groupe), club_conversation_members
       (son nom à l'arrivée, jusqu'où il a lu), club_messages (texte seul,
       1 à 2 000 caractères ; auteur, club et date posés par la base) ;
     - lecture : les membres de la conversation seulement (club_conv_member) ;
       écriture : un message par un membre ; le reste par les fonctions :
         club_conversation_start(personnes, titre) : à deux, la conversation
           existante est reprise ; club_conversation_add (groupe, par le staff),
           club_conversation_leave, club_conversation_rename,
           club_conversation_read, club_message_retire (son message, 10 min) ;
         club_conversations_list() (témoin), club_unread(),
         club_message_directory() : les personnes à qui écrire ;
     - Realtime : club_messages dans la publication supabase_realtime ;
     - notification « Nouveau message de … » sans le texte :
       club_message_notifs_take() (Worker /api/push/chat), au plus une par
       conversation et par personne toutes les 5 minutes tant qu'elle n'a pas lu.
   Trois règles lecteur (lmfc_v22.sql) sur chaque table.
   Témoin : club_conversations_list() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

-- ------------------------------------------------------------
-- 1) Tables
-- ------------------------------------------------------------
create table if not exists public.club_conversations (
  id          bigint generated always as identity primary key,
  club_id     bigint not null references public.clubs on delete cascade,
  titre       text check (titre is null or char_length(titre) between 1 and 80),
  groupe      boolean not null default false,
  created_by  uuid,                                    -- sans clé étrangère, comme rehab_messages.sender
  created_at  timestamptz not null default now(),
  dernier     timestamptz not null default now()
);
create index if not exists club_conversations_club_idx on public.club_conversations (club_id, dernier desc);

create table if not exists public.club_conversation_members (
  conversation_id bigint not null references public.club_conversations on delete cascade,
  user_id     uuid not null,
  nom         text not null default '',
  joueur      boolean not null default false,
  lu_jusqua   timestamptz not null default now(),
  notif_le    timestamptz,                             -- dernière notification envoyée (club_message_notifs_take)
  primary key (conversation_id, user_id)
);
create index if not exists club_conversation_members_user_idx on public.club_conversation_members (user_id);

create table if not exists public.club_messages (
  id              bigint generated always as identity primary key,
  conversation_id bigint not null references public.club_conversations on delete cascade,
  club_id         bigint not null references public.clubs on delete cascade,
  sender          uuid not null default auth.uid(),
  auteur          text not null default '',
  body            text,
  created_at      timestamptz not null default now(),
  retire_le       timestamptz,
  notif_le        timestamptz,
  constraint club_messages_body_check check (
    (retire_le is null and char_length(btrim(body)) between 1 and 2000) or (retire_le is not null and body is null))
);
create index if not exists club_messages_conv_idx on public.club_messages (conversation_id, created_at);
create index if not exists club_messages_sender_idx on public.club_messages (sender) where notif_le is null;

-- ------------------------------------------------------------
-- 2) Qui est qui, qui écrit à qui
-- ------------------------------------------------------------
-- Une personne du club : staff (profil, hors lecteur et joueur) ou joueur (fiche liée à un compte, pas extérieur).
create or replace function public.club_msg_person(p_user uuid)
returns table (club_id bigint, nom text, joueur boolean, player_id bigint)
language sql stable security definer set search_path = public as $$
  select pr.club_id, coalesce(nullif(btrim(pr.nom), ''), 'Staff'), false, null::bigint
    from public.profiles pr
   where pr.id = p_user and pr.club_id is not null and pr.role in ('admin', 'coach', 'prepa', 'analyste', 'reathle')
  union all
  select p.club_id, btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), true, p.id
    from public.players p
   where p.auth_user_id = p_user and not coalesce(p.exterieur, false)
     and not exists (select 1 from public.profiles pr where pr.id = p_user and pr.role in ('admin', 'coach', 'prepa', 'analyste', 'reathle', 'lecteur'))
  limit 1;
$$;

-- Le compte connecté peut-il écrire à cette personne ?
create or replace function public.club_msg_can_reach(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select me.club_id = t.club_id and p_user <> auth.uid() and not public.is_lecteur()
           and case when me.joueur then not t.joueur
                    when t.joueur then public.player_level(t.player_id) <> 'aucun'
                    else true end
      from public.club_msg_person(auth.uid()) me, public.club_msg_person(p_user) t), false);
$$;

create or replace function public.club_conv_member(p_conv bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.club_conversation_members m where m.conversation_id = p_conv and m.user_id = auth.uid());
$$;

-- ------------------------------------------------------------
-- 3) Messages : club, auteur, date posés par la base
-- ------------------------------------------------------------
create or replace function public.club_messages_keep()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.club_id := (select c.club_id from public.club_conversations c where c.id = new.conversation_id);
    new.sender := auth.uid(); new.created_at := now(); new.retire_le := null; new.notif_le := null;
    new.body := btrim(new.body);
    new.auteur := coalesce((select nullif(m.nom, '') from public.club_conversation_members m
                             where m.conversation_id = new.conversation_id and m.user_id = auth.uid()), 'Staff');
  else
    new.conversation_id := old.conversation_id; new.club_id := old.club_id; new.sender := old.sender;
    new.auteur := old.auteur; new.created_at := old.created_at;
  end if;
  return new;
end; $$;
drop trigger if exists trg_club_messages_keep on public.club_messages;
create trigger trg_club_messages_keep before insert or update on public.club_messages
  for each row execute function public.club_messages_keep();

-- Après l'envoi : la conversation remonte, l'auteur a lu jusque-là.
create or replace function public.club_messages_after()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.club_conversations set dernier = new.created_at where id = new.conversation_id;
  update public.club_conversation_members set lu_jusqua = now()
   where conversation_id = new.conversation_id and user_id = new.sender;
  return null;
end; $$;
drop trigger if exists trg_club_messages_after on public.club_messages;
create trigger trg_club_messages_after after insert on public.club_messages
  for each row execute function public.club_messages_after();
revoke all on function public.club_messages_keep() from public, anon, authenticated;
revoke all on function public.club_messages_after() from public, anon, authenticated;

-- ------------------------------------------------------------
-- 4) Règles : les membres seulement
-- ------------------------------------------------------------
alter table public.club_conversations enable row level security;
alter table public.club_conversation_members enable row level security;
alter table public.club_messages enable row level security;

drop policy if exists club_conversations_read on public.club_conversations;
create policy club_conversations_read on public.club_conversations for select using (public.club_conv_member(id));
drop policy if exists club_conversation_members_read on public.club_conversation_members;
create policy club_conversation_members_read on public.club_conversation_members for select using (public.club_conv_member(conversation_id));
drop policy if exists club_messages_read on public.club_messages;
create policy club_messages_read on public.club_messages for select using (public.club_conv_member(conversation_id));
drop policy if exists club_messages_insert on public.club_messages;
create policy club_messages_insert on public.club_messages for insert with check (
  public.club_conv_member(conversation_id) and sender = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['club_conversations', 'club_conversation_members', 'club_messages'] loop
    execute format('drop policy if exists lecteur_no_insert on public.%I', t);
    execute format('drop policy if exists lecteur_no_update on public.%I', t);
    execute format('drop policy if exists lecteur_no_delete on public.%I', t);
    execute format('create policy lecteur_no_insert on public.%I as restrictive for insert to authenticated
      with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_update on public.%I as restrictive for update to authenticated
      using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_delete on public.%I as restrictive for delete to authenticated
      using (not (select public.is_lecteur()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant insert (conversation_id, body) on public.club_messages to authenticated;

-- ------------------------------------------------------------
-- 5) Conversations
-- ------------------------------------------------------------
create or replace function public.club_conversation_start(p_users uuid[], p_titre text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  me record;
  v_others uuid[];
  v_titre text := nullif(btrim(coalesce(p_titre, '')), '');
  v_conv bigint;
  u uuid;
begin
  select * into me from public.club_msg_person(auth.uid());
  if auth.uid() is null or me.club_id is null or public.is_lecteur() then
    raise exception 'La messagerie n’est pas ouverte à ce compte.' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_others from unnest(coalesce(p_users, '{}')) x where x is not null and x <> auth.uid();
  if cardinality(v_others) = 0 then
    raise exception 'Choisissez au moins une personne.' using errcode = '22023';
  end if;
  if cardinality(v_others) > 50 then
    raise exception 'Cinquante personnes au plus par conversation.' using errcode = '22023';
  end if;
  if me.joueur and cardinality(v_others) > 1 then
    raise exception 'Un joueur écrit à une personne à la fois.' using errcode = '42501';
  end if;
  foreach u in array v_others loop
    if not public.club_msg_can_reach(u) then
      raise exception 'Vous ne pouvez pas écrire à l’une de ces personnes.' using errcode = '42501';
    end if;
  end loop;
  if char_length(v_titre) > 80 then
    raise exception 'Titre trop long : 80 caractères au plus.' using errcode = '22023';
  end if;
  -- À deux, sans titre : la conversation existante est reprise.
  if cardinality(v_others) = 1 and v_titre is null then
    select c.id into v_conv from public.club_conversations c
     where not c.groupe and c.club_id = me.club_id
       and exists (select 1 from public.club_conversation_members m where m.conversation_id = c.id and m.user_id = auth.uid())
       and exists (select 1 from public.club_conversation_members m where m.conversation_id = c.id and m.user_id = v_others[1])
       and (select count(*) from public.club_conversation_members m where m.conversation_id = c.id) = 2
     limit 1;
    if v_conv is not null then return v_conv; end if;
  end if;
  insert into public.club_conversations (club_id, titre, groupe, created_by)
  values (me.club_id, v_titre, cardinality(v_others) > 1 or v_titre is not null, auth.uid())
  returning id into v_conv;
  insert into public.club_conversation_members (conversation_id, user_id, nom, joueur)
  select v_conv, x.u, p.nom, p.joueur
    from unnest(array_append(v_others, auth.uid())) x(u), public.club_msg_person(x.u) p;
  return v_conv;
end; $$;

-- Ajouter des personnes à un groupe : un membre du staff du groupe.
create or replace function public.club_conversation_add(p_conv bigint, p_users uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_n integer := 0;
  u uuid;
begin
  if not public.club_conv_member(p_conv) or public.is_lecteur()
     or coalesce((select joueur from public.club_msg_person(auth.uid())), true)
     or not exists (select 1 from public.club_conversations c where c.id = p_conv and c.groupe) then
    raise exception 'Vous ne pouvez pas ajouter de personnes à cette conversation.' using errcode = '42501';
  end if;
  foreach u in array coalesce(p_users, '{}') loop
    if u is null or u = auth.uid() then continue; end if;
    if not public.club_msg_can_reach(u) then
      raise exception 'Vous ne pouvez pas ajouter l’une de ces personnes.' using errcode = '42501';
    end if;
    insert into public.club_conversation_members (conversation_id, user_id, nom, joueur)
    select p_conv, u, p.nom, p.joueur from public.club_msg_person(u) p
    on conflict do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  if (select count(*) from public.club_conversation_members where conversation_id = p_conv) > 51 then
    raise exception 'Cinquante personnes au plus par conversation.' using errcode = '22023';
  end if;
  return v_n;
end; $$;

create or replace function public.club_conversation_leave(p_conv bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.club_conversation_members where conversation_id = p_conv and user_id = auth.uid();
  -- Plus personne : la conversation part avec ses messages.
  delete from public.club_conversations c where c.id = p_conv
     and not exists (select 1 from public.club_conversation_members m where m.conversation_id = c.id);
end; $$;

create or replace function public.club_conversation_rename(p_conv bigint, p_titre text)
returns void language plpgsql security definer set search_path = public as $$
declare v_titre text := nullif(btrim(coalesce(p_titre, '')), '');
begin
  if not public.club_conv_member(p_conv) or public.is_lecteur()
     or not exists (select 1 from public.club_conversations c where c.id = p_conv and c.groupe) then
    raise exception 'Vous ne pouvez pas renommer cette conversation.' using errcode = '42501';
  end if;
  if v_titre is null or char_length(v_titre) > 80 then
    raise exception 'Titre : 1 à 80 caractères.' using errcode = '22023';
  end if;
  update public.club_conversations set titre = v_titre where id = p_conv;
end; $$;

create or replace function public.club_conversation_read(p_conv bigint)
returns void language sql security definer set search_path = public as $$
  update public.club_conversation_members set lu_jusqua = now()
   where conversation_id = p_conv and user_id = auth.uid();
$$;

-- Retirer son message, dans les 10 minutes : le texte part, la ligne reste.
create or replace function public.club_message_retire(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.club_messages set body = null, retire_le = now()
   where id = p_id and sender = auth.uid() and retire_le is null and created_at > now() - interval '10 minutes';
  if not found then
    raise exception 'Seul son auteur retire un message, dans les 10 minutes.' using errcode = '42501';
  end if;
end; $$;

-- ------------------------------------------------------------
-- 6) Lecture : conversations, non-lus, annuaire
-- ------------------------------------------------------------
-- Ses conversations (security invoker : la règle de lecture décide), la plus récente d'abord.
create or replace function public.club_conversations_list()
returns table (id bigint, titre text, groupe boolean, membres jsonb, dernier timestamptz, auteur text, apercu text, non_lus integer)
language sql stable security invoker set search_path = public as $$
  select c.id, c.titre, c.groupe,
         coalesce((select jsonb_agg(jsonb_build_object('user_id', o.user_id, 'nom', o.nom, 'joueur', o.joueur) order by o.nom)
                     from public.club_conversation_members o where o.conversation_id = c.id and o.user_id <> auth.uid()), '[]'::jsonb),
         c.dernier, l.auteur, l.apercu,
         (select count(*)::int from public.club_messages x
           where x.conversation_id = c.id and x.sender <> auth.uid() and x.retire_le is null and x.created_at > me.lu_jusqua)
    from public.club_conversations c
    join public.club_conversation_members me on me.conversation_id = c.id and me.user_id = auth.uid()
    left join lateral (select x.auteur, coalesce(left(x.body, 140), 'Message retiré') as apercu
                         from public.club_messages x where x.conversation_id = c.id order by x.created_at desc limit 1) l on true
   order by c.dernier desc;
$$;

create or replace function public.club_unread()
returns integer language sql stable security invoker set search_path = public as $$
  select coalesce(sum(non_lus), 0)::int from public.club_conversations_list();
$$;

-- Les personnes à qui ce compte peut écrire, avec leur rôle ou leur équipe.
create or replace function public.club_message_directory()
returns table (user_id uuid, nom text, joueur boolean, detail text)
language sql stable security definer set search_path = public as $$
  select pr.id, coalesce(nullif(btrim(pr.nom), ''), 'Staff'), false,
         case pr.role when 'admin' then 'Administrateur' when 'coach' then 'Coach' when 'prepa' then 'Préparateur physique'
                      when 'analyste' then 'Analyste vidéo' when 'reathle' then 'Préparateur réathlétisation' end
    from public.profiles pr
   where pr.club_id = public.my_club_id() and pr.role in ('admin', 'coach', 'prepa', 'analyste', 'reathle')
     and public.club_msg_can_reach(pr.id)
  union all
  select p.auth_user_id, btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), true, t.nom
    from public.players p left join public.teams t on t.id = p.team_id
   where p.club_id = public.my_club_id() and p.auth_user_id is not null and public.club_msg_can_reach(p.auth_user_id)
  order by 3, 2;
$$;

-- ------------------------------------------------------------
-- 7) Notification « message reçu » (/api/push/chat)
-- ------------------------------------------------------------
/* Les messages de l'appelant pas encore pris (dernières 24 h) → un message par
   destinataire (les autres membres), 3 appareils chacun. Rien pour qui a reçu une
   notification de cette conversation il y a moins de 5 minutes et ne l'a pas lue depuis. */
create or replace function public.club_message_notifs_take()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_out jsonb;
begin
  if auth.uid() is null then return jsonb_build_object('messages', '[]'::jsonb); end if;
  with mine as (
    update public.club_messages m set notif_le = now()
     where m.sender = auth.uid() and m.notif_le is null and m.retire_le is null
       and m.created_at > now() - interval '1 day'
     returning m.conversation_id, m.auteur),
  conv as (select conversation_id, min(auteur) as auteur from mine group by conversation_id),
  due as (
    select c.conversation_id, c.auteur, m.user_id, m.joueur
      from conv c join public.club_conversation_members m on m.conversation_id = c.conversation_id
     where m.user_id <> auth.uid()
       and (m.notif_le is null or m.notif_le < now() - interval '5 minutes' or m.lu_jusqua >= m.notif_le)),
  marked as (
    update public.club_conversation_members m set notif_le = now()
      from due d where m.conversation_id = d.conversation_id and m.user_id = d.user_id
    returning m.conversation_id, m.user_id)
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', left('Nouveau message de ' || coalesce(nullif(d.auteur, ''), 'Staff'), 80),
           'body', 'Messagerie du club : ouvre la conversation pour le lire.',
           'url', case when d.joueur then 'mes-messages.html?c=' else 'messages.html?c=' end || d.conversation_id,   -- page du joueur ou du staff
           'subs', s.subs)), '[]'::jsonb)
    into v_out
    from due d join marked k on k.conversation_id = d.conversation_id and k.user_id = d.user_id
    join lateral (select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)) as subs
                    from (select * from public.push_subscriptions where user_id = d.user_id order by created_at desc limit 3) ps) s
      on s.subs is not null;
  return jsonb_build_object('messages', v_out);
end; $$;

do $$
declare f text;
begin
  foreach f in array array['club_msg_person(uuid)', 'club_msg_can_reach(uuid)', 'club_conv_member(bigint)',
    'club_conversation_start(uuid[], text)', 'club_conversation_add(bigint, uuid[])', 'club_conversation_leave(bigint)',
    'club_conversation_rename(bigint, text)', 'club_conversation_read(bigint)', 'club_message_retire(bigint)',
    'club_conversations_list()', 'club_unread()', 'club_message_directory()', 'club_message_notifs_take()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
-- Interne : qui est qui ne s'appelle pas depuis l'API.
revoke execute on function public.club_msg_person(uuid) from authenticated;

-- ------------------------------------------------------------
-- 8) Realtime : les nouveaux messages arrivent sans recharger
-- ------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'club_messages') then
    execute 'alter publication supabase_realtime add table public.club_messages';
  end if;
end $$;

commit;
