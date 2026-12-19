/* ============================================================
   LMFC Performance — lmfc_v97.sql : chrono du match sur la vidéo
   À exécuter après lmfc_v96.sql. Rejouable et transactionnelle.

   Repères posés par le staff sur la vidéo d'un match (Analyse, timeline) :
     player_videos.chrono = {
       d1, f1, d2, f2 : début et fin de chaque mi-temps, en secondes de la
                        vidéo (chacun facultatif) ;
       buts : [{ t, pour }] : chaque but, à son temps dans la vidéo, pour ou
                        contre le club ;
       eq, adv : noms affichés dans le bandeau de score ; dom : le club
                        reçoit (son nom à gauche)
     }
   Ce qui s'en déduit (sans rien écrire de plus) : la minute du match et la
   mi-temps de chaque clip, le chrono et le score affichés sur la vidéo,
   aussi pour le joueur dans Vidéos joueurs.

   Un même fichier a une ligne par joueur (player_videos) : set_video_chrono
   écrit le chrono sur toutes les lignes du club qui partagent ce fichier
   (storage_path). Droits : ceux de la modification de la vidéo choisie
   (règle « videos_update_staff », lmfc_v41.sql), jamais un lecteur ;
   la fonction vérifie, nettoie et refuse ce qui n'a pas la bonne forme.

   Témoin : analyse_v97_ok() (API publique : 42501 si la migration est passée).
   Retour arrière : lmfc_v97_retour.sql (les repères sont perdus).
   ============================================================ */
begin;

alter table public.player_videos add column if not exists chrono jsonb;
alter table public.player_videos drop constraint if exists player_videos_chrono_obj;
alter table public.player_videos add constraint player_videos_chrono_obj
  check (chrono is null or jsonb_typeof(chrono) = 'object');

/* Forme propre du chrono, ou une erreur qui dit ce qui ne va pas. */
create or replace function public.video_chrono_clean(p jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_out  jsonb := '{}'::jsonb;
  v_k    text;
  v_n    numeric;
  v_prev numeric := null;
  v_buts jsonb := '[]'::jsonb;
  b      jsonb;
begin
  if p is null or p = '{}'::jsonb then return null; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'chrono : objet attendu' using errcode = '22023'; end if;
  foreach v_k in array array['d1', 'f1', 'd2', 'f2'] loop
    if p ? v_k and jsonb_typeof(p -> v_k) <> 'null' then
      if jsonb_typeof(p -> v_k) <> 'number' then raise exception 'chrono : % doit être un nombre', v_k using errcode = '22023'; end if;
      v_n := round((p ->> v_k)::numeric, 2);
      if v_n < 0 or v_n > 86400 then raise exception 'chrono : % hors de la vidéo', v_k using errcode = '22023'; end if;
      if v_prev is not null and v_n < v_prev then
        raise exception 'chrono : repères dans le désordre (début 1re, fin 1re, début 2e, fin 2e)' using errcode = '22023';
      end if;
      v_prev := v_n;
      v_out := v_out || jsonb_build_object(v_k, v_n);
    end if;
  end loop;
  if p ? 'buts' and jsonb_typeof(p -> 'buts') <> 'null' then
    if jsonb_typeof(p -> 'buts') <> 'array' or jsonb_array_length(p -> 'buts') > 40 then
      raise exception 'chrono : 40 buts au plus' using errcode = '22023';
    end if;
    for b in select value from jsonb_array_elements(p -> 'buts') loop
      if jsonb_typeof(b) <> 'object' or jsonb_typeof(b -> 't') <> 'number' or jsonb_typeof(b -> 'pour') <> 'boolean'
         or (b ->> 't')::numeric < 0 then
        raise exception 'chrono : but mal formé' using errcode = '22023';
      end if;
      v_buts := v_buts || jsonb_build_array(jsonb_build_object('t', round((b ->> 't')::numeric, 2), 'pour', (b ->> 'pour')::boolean));
    end loop;
    v_out := v_out || jsonb_build_object('buts', (select coalesce(jsonb_agg(x order by (x ->> 't')::numeric), '[]'::jsonb) from jsonb_array_elements(v_buts) x));
  end if;
  foreach v_k in array array['eq', 'adv'] loop
    if p ? v_k and jsonb_typeof(p -> v_k) = 'string' and btrim(p ->> v_k) <> '' then
      v_out := v_out || jsonb_build_object(v_k, left(btrim(p ->> v_k), 40));
    end if;
  end loop;
  if p ? 'dom' and jsonb_typeof(p -> 'dom') = 'boolean' then v_out := v_out || jsonb_build_object('dom', (p ->> 'dom')::boolean); end if;
  return nullif(v_out, '{}'::jsonb);
end; $$;

/* Pose le chrono d'une vidéo, sur toutes les lignes du même fichier. Rend le nombre de lignes écrites.
   SECURITY DEFINER : les droits sont vérifiés en tête, sur la vidéo choisie. */
create or replace function public.set_video_chrono(p_video_id bigint, p_chrono jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v      public.player_videos;
  v_c    jsonb := public.video_chrono_clean(p_chrono);
  v_n    integer;
begin
  select * into v from public.player_videos where id = p_video_id and club_id = public.my_club_id();
  if v.id is null or not public.can_manage_player_videos() or public.is_lecteur()
     or public.player_level(v.player_id) is distinct from 'modification' then
    raise exception 'Vidéo introuvable ou modification refusée' using errcode = '42501';
  end if;
  update public.player_videos set chrono = v_c
   where club_id = v.club_id and (id = v.id or (v.storage_path is not null and storage_path = v.storage_path));
  get diagnostics v_n = row_count;
  return v_n;
end; $$;
revoke all on function public.set_video_chrono(bigint, jsonb) from public, anon;
grant execute on function public.set_video_chrono(bigint, jsonb) to authenticated;
revoke all on function public.video_chrono_clean(jsonb) from public, anon;
grant execute on function public.video_chrono_clean(jsonb) to authenticated;

create or replace function public.analyse_v97_ok()
returns boolean language sql stable security invoker set search_path = public as $$ select true $$;
revoke all on function public.analyse_v97_ok() from public, anon;
grant execute on function public.analyse_v97_ok() to authenticated;

commit;
