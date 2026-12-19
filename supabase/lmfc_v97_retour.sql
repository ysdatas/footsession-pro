/* ============================================================
   LMFC Performance — lmfc_v97_retour.sql : retour arrière de lmfc_v97.sql
   Les repères de mi-temps et les buts posés sur les vidéos sont perdus.
   ============================================================ */
begin;
drop function if exists public.analyse_v97_ok();
drop function if exists public.set_video_chrono(bigint, jsonb);
drop function if exists public.video_chrono_clean(jsonb);
alter table public.player_videos drop constraint if exists player_videos_chrono_obj;
alter table public.player_videos drop column if exists chrono;
commit;
