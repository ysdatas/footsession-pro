/* ============================================================
   LMFC Performance — lmfc_v96_retour.sql : retour arrière de lmfc_v96.sql
   La colonne clip_analyse part : l'Analyse remontre toutes les séquences. Les
   copies faites par la reprise restent, comme clips réservés au staff, avec
   leur codage ; les capsules des joueurs aussi. save_sequence_code reprend
   sa version de lmfc_v49.sql.
   ============================================================ */
begin;

drop function if exists public.analyse_v96_ok();

create or replace function public.save_sequence_code(p_sequence_id bigint, p_video_id bigint, p_label text, p_start numeric, p_end numeric,
  p_code jsonb)
returns bigint language plpgsql security invoker set search_path = public as $$
declare
  s public.video_sequences;
begin
  if p_sequence_id is null then
    insert into public.video_sequences (club_id, player_id, video_id, label, start_sec, end_sec, staff_only)
      select v.club_id, v.player_id, v.id, nullif(btrim(coalesce(p_label, '')), ''), p_start, p_end, true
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

drop index if exists public.video_sequences_analyse_idx;
alter table public.video_sequences drop constraint if exists video_sequences_analyse_staff;
alter table public.video_sequences drop column if exists clip_analyse;

commit;
