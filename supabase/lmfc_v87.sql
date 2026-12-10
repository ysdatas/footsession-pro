/* ============================================================
   LMFC Performance — lmfc_v87.sql (n° 105) : messagerie de réathlétisation
   À exécuter après lmfc_v86.sql. Rejouable et transactionnelle.
   Retour arrière : lmfc_v87_retour.sql (les messages sont perdus).

   Phase 6 du plan (project-docs/plan-reathletisation.md) :
     - rehab_messages : un fil par joueur (player_id), texte seul (1 à 2 000
       caractères), sans champ prévu pour la santé. Lu et écrit par le joueur
       (son fil), les réathlés et l'administrateur du club, et le coach qui
       suit le joueur (décision 8) ; jamais le prépa, l'analyste, le lecteur,
       ni pour un joueur extérieur. Auteur, son nom et la date sont posés par
       la base. Retirer : son auteur, dans les 10 minutes
       (rehab_message_retire) ; le texte est effacé, la ligne reste ;
     - rehab_message_reads : jusqu'où chacun a lu chaque fil
       (rehab_thread_read) ; rehab_threads() : les fils lisibles, avec le
       dernier message et les non-lus ; rehab_unread() : le total ;
     - Realtime : rehab_messages dans la publication supabase_realtime
       (Supabase y applique la règle de lecture) ;
     - notification « message reçu » : après l'envoi, la page appelle
       /api/push/message ; message_notifs_take() choisit les destinataires :
       le joueur si le message vient du staff ; sinon les réathlés et ceux
       du staff qui ont déjà écrit dans ce fil. Au plus un envoi par fil et
       par personne toutes les 5 minutes, tant qu'il n'a pas lu. Le texte
       n'est jamais dans la notification (écran verrouillé) ;
     - message_notifs : le dernier envoi par fil et par personne ; aucune
       règle de lecture, seules les fonctions y touchent.
   Trois règles lecteur (lmfc_v22.sql) sur chaque table.
   Témoin : rehab_unread() (API publique : 42501 si la migration est passée).
   ============================================================ */
begin;

-- ------------------------------------------------------------
-- 1) Tables
-- ------------------------------------------------------------
create table if not exists public.rehab_messages (
  id          bigint generated always as identity primary key,
  club_id     bigint not null references public.clubs on delete cascade,
  player_id   bigint not null references public.players on delete cascade,   -- le fil
  sender      uuid not null default auth.uid(),                                -- sans clé étrangère, comme rehab_sessions.created_by
  auteur      text not null default '',                                        -- son nom à l'envoi (le joueur ne lit pas les profils)
  du_joueur   boolean not null default false,
  body        text,
  created_at  timestamptz not null default now(),
  retire_le   timestamptz,
  notif_le    timestamptz,                                                     -- pris par message_notifs_take
  constraint rehab_messages_body_check check (
    (retire_le is null and char_length(btrim(body)) between 1 and 2000) or (retire_le is not null and body is null))
);
create index if not exists rehab_messages_thread_idx on public.rehab_messages (player_id, created_at);
create index if not exists rehab_messages_sender_idx on public.rehab_messages (sender) where notif_le is null;

create table if not exists public.rehab_message_reads (
  player_id   bigint not null references public.players on delete cascade,
  user_id     uuid not null,
  lu_jusqua   timestamptz not null default now(),
  primary key (player_id, user_id)
);

create table if not exists public.message_notifs (
  player_id   bigint not null references public.players on delete cascade,
  user_id     uuid not null,
  pushed_at   timestamptz not null default now(),
  primary key (player_id, user_id)
);

-- ------------------------------------------------------------
-- 2) Qui lit et écrit un fil
-- ------------------------------------------------------------
-- Le joueur lui-même ; l'admin, le réathlé et le coach qui le suivent (player_level), pas un extérieur.
create or replace function public.rehab_thread_ok(p_player bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(exists (
    select 1 from public.players p
     where p.id = p_player and not coalesce(p.exterieur, false)
       and ((auth.uid() is not null and p.auth_user_id = auth.uid())
            or (p.club_id = public.my_club_id() and public.has_role('admin', 'reathle', 'coach')
                and public.player_level(p.id) <> 'aucun'))), false);
$$;
revoke all on function public.rehab_thread_ok(bigint) from public, anon;
grant execute on function public.rehab_thread_ok(bigint) to authenticated;

-- Club, auteur, nom, date : posés par la base ; ensuite, seul le retrait change une ligne.
create or replace function public.rehab_messages_keep()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if tg_op = 'INSERT' then
    select * into p from public.players where id = new.player_id;
    new.club_id := p.club_id; new.sender := auth.uid(); new.created_at := now();
    new.retire_le := null; new.notif_le := null; new.body := btrim(new.body);
    new.du_joueur := auth.uid() is not null and p.auth_user_id is not distinct from auth.uid();
    new.auteur := case when new.du_joueur then btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, ''))
      else coalesce((select nullif(btrim(pr.nom), '') from public.profiles pr where pr.id = auth.uid()), 'Staff') end;
  else
    new.club_id := old.club_id; new.player_id := old.player_id; new.sender := old.sender;
    new.auteur := old.auteur; new.du_joueur := old.du_joueur; new.created_at := old.created_at;
  end if;
  return new;
end; $$;
drop trigger if exists trg_rehab_messages_keep on public.rehab_messages;
create trigger trg_rehab_messages_keep before insert or update on public.rehab_messages
  for each row execute function public.rehab_messages_keep();
revoke all on function public.rehab_messages_keep() from public, anon, authenticated;

alter table public.rehab_messages enable row level security;
alter table public.rehab_message_reads enable row level security;
alter table public.message_notifs enable row level security;

-- Messages : lus et écrits par qui a le fil ; ni modification ni suppression directe.
drop policy if exists rehab_messages_read on public.rehab_messages;
create policy rehab_messages_read on public.rehab_messages for select using (public.rehab_thread_ok(player_id));
drop policy if exists rehab_messages_insert on public.rehab_messages;
create policy rehab_messages_insert on public.rehab_messages for insert with check (
  public.rehab_thread_ok(player_id) and sender = auth.uid());
-- Lectures : chacun ses lignes, écrites par rehab_thread_read.
drop policy if exists rehab_message_reads_read on public.rehab_message_reads;
create policy rehab_message_reads_read on public.rehab_message_reads for select using (user_id = auth.uid());
-- message_notifs : aucune règle permissive, seules les fonctions y touchent.

do $$
declare t text;
begin
  foreach t in array array['rehab_messages', 'rehab_message_reads', 'message_notifs'] loop
    execute format('drop policy if exists lecteur_no_insert on public.%I', t);
    execute format('drop policy if exists lecteur_no_update on public.%I', t);
    execute format('drop policy if exists lecteur_no_delete on public.%I', t);
    execute format('create policy lecteur_no_insert on public.%I as restrictive for insert to authenticated with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_update on public.%I as restrictive for update to authenticated using (not (select public.is_lecteur())) with check (not (select public.is_lecteur()))', t);
    execute format('create policy lecteur_no_delete on public.%I as restrictive for delete to authenticated using (not (select public.is_lecteur()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
grant select, insert on public.rehab_messages to authenticated;
grant select on public.rehab_message_reads to authenticated;

-- ------------------------------------------------------------
-- 3) Retirer, lire, compter
-- ------------------------------------------------------------
create or replace function public.rehab_message_retire(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.rehab_messages set retire_le = now(), body = null
   where id = p_id and sender = auth.uid() and retire_le is null
     and created_at > now() - interval '10 minutes' and public.rehab_thread_ok(player_id);
  if not found then
    raise exception 'Ce message ne peut plus être retiré : seul son auteur le peut, dans les 10 minutes.' using errcode = '42501';
  end if;
end; $$;

create or replace function public.rehab_thread_read(p_player bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.rehab_thread_ok(p_player) then return; end if;
  insert into public.rehab_message_reads (player_id, user_id, lu_jusqua) values (p_player, auth.uid(), now())
  on conflict (player_id, user_id) do update set lu_jusqua = excluded.lu_jusqua;
end; $$;

-- Les fils lisibles (security invoker : la règle de lecture décide), le plus récent d'abord.
create or replace function public.rehab_threads()
returns table (player_id bigint, dernier timestamptz, auteur text, apercu text, non_lus integer)
language sql stable security invoker set search_path = public as $$
  select m.player_id, max(m.created_at),
         (array_agg(m.auteur order by m.created_at desc))[1],
         (array_agg(coalesce(left(m.body, 140), 'Message retiré') order by m.created_at desc))[1],
         (count(*) filter (where m.sender <> auth.uid() and m.retire_le is null
                             and m.created_at > coalesce(r.lu_jusqua, '-infinity')))::int
    from public.rehab_messages m
    left join public.rehab_message_reads r on r.player_id = m.player_id and r.user_id = auth.uid()
   group by m.player_id, r.lu_jusqua
   order by 2 desc;
$$;

create or replace function public.rehab_unread()
returns integer language sql stable security invoker set search_path = public as $$
  select coalesce(sum(non_lus), 0)::int from public.rehab_threads();
$$;

do $$
declare f text;
begin
  foreach f in array array['rehab_message_retire(bigint)', 'rehab_thread_read(bigint)', 'rehab_threads()', 'rehab_unread()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ------------------------------------------------------------
-- 4) Notification « message reçu » (/api/push/message)
-- ------------------------------------------------------------
/* Les messages de l'appelant pas encore pris (dernières 24 h) → un message par destinataire,
   3 appareils chacun, comme le calendrier (lmfc_v30.sql). Destinataires : le joueur si
   l'appelant est du staff ; sinon les réathlés qui le suivent, et l'admin ou le coach qui
   a déjà écrit dans ce fil. Rien pour qui a reçu une notification de ce fil il y a moins de
   5 minutes et ne l'a pas lu depuis. */
create or replace function public.message_notifs_take()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_out jsonb;
begin
  if auth.uid() is null then return jsonb_build_object('messages', '[]'::jsonb); end if;
  with mine as (
    update public.rehab_messages m set notif_le = now()
     where m.sender = auth.uid() and m.notif_le is null and m.retire_le is null
       and m.created_at > now() - interval '1 day'
     returning m.player_id, m.club_id, m.du_joueur, m.auteur),
  fil as (
    select player_id, club_id, bool_or(du_joueur) as du_joueur, min(auteur) as auteur from mine group by player_id, club_id),
  dest as (
    select f.player_id, f.auteur, false as staff, p.auth_user_id as user_id, null::text as role
      from fil f join public.players p on p.id = f.player_id
     where not f.du_joueur and p.auth_user_id is not null and p.auth_user_id <> auth.uid()
    union
    select f.player_id, f.auteur, true, pr.id, pr.role
      from fil f join public.profiles pr on pr.club_id = f.club_id
     where f.du_joueur and pr.id <> auth.uid() and pr.role in ('admin', 'reathle', 'coach')
       and public.player_level_for(pr.id, f.player_id) <> 'aucun'
       and (pr.role = 'reathle'
            or exists (select 1 from public.rehab_messages w where w.player_id = f.player_id and w.sender = pr.id))),
  due as (
    select d.* from dest d
      left join public.message_notifs n on n.player_id = d.player_id and n.user_id = d.user_id
      left join public.rehab_message_reads r on r.player_id = d.player_id and r.user_id = d.user_id
     where n.pushed_at is null or n.pushed_at < now() - interval '5 minutes' or r.lu_jusqua >= n.pushed_at),
  marked as (
    insert into public.message_notifs (player_id, user_id, pushed_at)
    select player_id, user_id, now() from due
    on conflict (player_id, user_id) do update set pushed_at = excluded.pushed_at
    returning player_id, user_id)
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', left('Nouveau message de ' || coalesce(nullif(d.auteur, ''), 'Staff'), 80),
           'body', case when d.staff then 'Messagerie de réathlé : ouvre le fil pour le lire.'
                        else 'Ouvre Ma réathlé pour le lire.' end,
           'url', case when not d.staff then 'ma-reathle.html?vue=messages'
                       when d.role = 'coach' then 'player-performance.html?id=' || d.player_id || '&messages=1'
                       else 'reathletisation.html?vue=messages&joueur=' || d.player_id end,
           'subs', s.subs)), '[]'::jsonb)
    into v_out
    from due d join marked k on k.player_id = d.player_id and k.user_id = d.user_id
    join lateral (select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)) as subs
                    from (select * from public.push_subscriptions where user_id = d.user_id order by created_at desc limit 3) ps) s
      on s.subs is not null;
  return jsonb_build_object('messages', v_out);
end; $$;
revoke all on function public.message_notifs_take() from public, anon;
grant execute on function public.message_notifs_take() to authenticated;

-- ------------------------------------------------------------
-- 5) Realtime : les nouveaux messages arrivent sans recharger (fil ouvert)
-- ------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rehab_messages') then
    execute 'alter publication supabase_realtime add table public.rehab_messages';
  end if;
end $$;

commit;
