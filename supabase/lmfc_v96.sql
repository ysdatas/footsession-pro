/* ============================================================
   LMFC Performance — lmfc_v96.sql : clips d'analyse séparés des capsules
   À exécuter après lmfc_v95.sql. Rejouable et transactionnelle.

   Une séquence est soit un clip d'ANALYSE (onglet Analyse, timeline de
   codage, statistiques), soit une CAPSULE (Vidéos joueurs : celles du staff
   et celles que le joueur se fait). Avant, les deux se mêlaient : l'Analyse
   montrait aussi les clips des joueurs, et coder une séquence importée
   touchait celle que le joueur regardait.
     - video_sequences.clip_analyse : vrai pour un clip d'analyse ; un clip
       d'analyse est toujours réservé au staff (staff_only, règle de
       lmfc_v49.sql : le joueur ne le voit jamais) ;
     - save_sequence_code (création depuis l'Analyse ou l'import XML) crée
       un clip d'analyse ; l'import XML crée en plus, à part, la capsule de
       chaque joueur (analyse-import-ui.js) : ensuite, l'une ne touche plus
       l'autre ;
     - reprise de l'existant, une seule fois (au premier passage) :
         * séquence réservée au staff : clip d'analyse ;
         * séquence partagée avec le joueur ET codée, ou créée par le staff
           sur une vidéo où un XML a été importé (sportscode_imports) :
           dédoublée. L'originale reste la capsule du joueur (ses vues,
           notes, dessins, envoi, retour du staff) ; la copie, réservée au
           staff, devient le clip d'analyse et emporte le codage ;
         * le reste (capsules du staff, clips faits par les joueurs) :
           capsule, hors de l'Analyse.
   Droits inchangés : RLS de video_sequences (lmfc_v49.sql et avant).

   Témoin : analyse_v96_ok() (API publique : 42501 si la migration est passée).
   Retour arrière : lmfc_v96_retour.sql (les copies restent, comme clips
   réservés au staff).
   ============================================================ */
begin;

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'video_sequences' and column_name = 'clip_analyse') then
    return;   -- déjà passée : la reprise ne se refait pas
  end if;

  alter table public.video_sequences add column clip_analyse boolean not null default false;

  -- Les copies gardent leur auteur et leur date : la garde (rôle du compte) ne s'en mêle pas.
  alter table public.video_sequences disable trigger guard_video_sequence;

  create temp table v96_dup on commit drop as
    select s.id orig, nextval(pg_get_serial_sequence('public.video_sequences', 'id')) copie
      from public.video_sequences s
     where not s.staff_only
       and (exists (select 1 from public.sequence_codes c where c.sequence_id = s.id)
            or (not exists (select 1 from public.players p where p.auth_user_id = s.created_by)
                and exists (select 1 from public.player_videos v join public.sportscode_imports i
                              on i.storage_path = v.storage_path and i.club_id = v.club_id
                             where v.id = s.video_id)))
       -- déjà dédoublée (retour arrière puis nouveau passage) : la copie existe, on ne recommence pas
       and not exists (select 1 from public.video_sequences t where t.staff_only and t.video_id = s.video_id
                         and (t.start_sec, t.end_sec) = (s.start_sec, s.end_sec) and t.label is not distinct from s.label);

  insert into public.video_sequences (id, club_id, player_id, video_id, label, start_sec, end_sec, staff_only, clip_analyse,
                                      created_by, created_at, thumb)
    overriding system value
    select d.copie, s.club_id, s.player_id, s.video_id, s.label, s.start_sec, s.end_sec, true, true, s.created_by, s.created_at, s.thumb
      from v96_dup d join public.video_sequences s on s.id = d.orig;
  update public.sequence_codes c set sequence_id = d.copie from v96_dup d where c.sequence_id = d.orig;

  update public.video_sequences set clip_analyse = true where staff_only and id not in (select copie from v96_dup);

  alter table public.video_sequences enable trigger guard_video_sequence;
end $$;

alter table public.video_sequences drop constraint if exists video_sequences_analyse_staff;
alter table public.video_sequences add constraint video_sequences_analyse_staff check (not clip_analyse or staff_only);
create index if not exists video_sequences_analyse_idx on public.video_sequences (player_id, clip_analyse);

-- Création depuis l'Analyse ou l'import : un clip d'analyse (lmfc_v49.sql, sinon inchangée).
create or replace function public.save_sequence_code(p_sequence_id bigint, p_video_id bigint, p_label text, p_start numeric, p_end numeric,
  p_code jsonb)
returns bigint language plpgsql security invoker set search_path = public as $$
declare
  s public.video_sequences;
begin
  if p_sequence_id is null then
    insert into public.video_sequences (club_id, player_id, video_id, label, start_sec, end_sec, staff_only, clip_analyse)
      select v.club_id, v.player_id, v.id, nullif(btrim(coalesce(p_label, '')), ''), p_start, p_end, true, true
        from public.player_videos v where v.id = p_video_id
      returning * into s;
    if not found then raise exception 'Vidéo introuvable : le clip n''est pas créé.'; end if;
  else
    select * into s from public.video_sequences where id = p_sequence_id;
    if not found then raise exception 'Séquence introuvable.'; end if;
    if (coalesce(p_start, s.start_sec), coalesce(p_end, s.end_sec)) is distinct from (s.start_sec, s.end_sec) then
      update public.video_sequences set start_sec = coalesce(p_start, start_sec), end_sec = coalesce(p_end, end_sec)
       where id = p_sequence_id returning * into s;
      if not found then raise exception 'Vous n''avez pas le droit de modifier cette séquence.'; end if;
    end if;
  end if;
  insert into public.sequence_codes (sequence_id, player_id, club_id) values (s.id, s.player_id, s.club_id)
    on conflict (sequence_id) do nothing;
  if not public.sequence_code_patch(s.id, p_code) then raise exception 'Vous n''avez pas le droit de coder cette séquence.'; end if;
  return s.id;
end; $$;

create or replace function public.analyse_v96_ok()
returns boolean language sql stable security invoker set search_path = public as $$ select true $$;
revoke all on function public.analyse_v96_ok() from public, anon;
grant execute on function public.analyse_v96_ok() to authenticated;

commit;
