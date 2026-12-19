/* ============================================================
   LMFC Performance — lmfc_v95.sql : codage, perte de balle, CPA, groupe rapide
   À exécuter après lmfc_v94.sql (suppose lmfc_v49.sql). Rejouable et
   transactionnelle.

   Onglet Analyse (analyse-model.js, analyse-coding.js) :
     - nouvelle action « Perte de balle » (sequence_codes.action = 'perte') :
       type de perte (categorie : passe interceptée, conduite ou dribble,
       contrôle manqué, duel perdu), lieu et hauteur, pressing ;
     - centre : origine (sequence_codes.origine) dans le jeu, CPA corner ou
       CPA coup franc ; propre au centre ;
     - récupération : plus de pressing (sous pression / sans pression).
       Les valeurs déjà codées sur une récupération sont effacées ;
     - modification groupée (« Ajouter des descripteurs », tags sur
       plusieurs séquences) : bulk_update_sequence_codes et
       undo_sequence_changes vérifient les droits UNE fois pour toutes les
       séquences, puis écrivent sans repasser par la RLS ligne à ligne.
       Avant : chaque séquence relançait my_visible_players() (niveau sur
       chaque joueur du club) ; 38 séquences dépassaient la limite de temps
       (« canceling statement due to statement timeout »). Mêmes règles :
       admin, coach, analyste, niveau « modification » sur chaque joueur,
       son club, jamais le lecteur ; tout ou rien.

   Témoin : analyse_v95_ok() (API publique : 42501 si la migration est passée).
   Retour arrière : lmfc_v95_retour.sql (refusé s'il reste une perte de balle
   ou une origine de centre codée).
   ============================================================ */
begin;

-- 1) Colonnes et règles ----------------------------------------------------
alter table public.sequence_codes
  add column if not exists origine text check (origine in ('jeu', 'corner', 'coup_franc'));

update public.sequence_codes set pression = null where action = 'recuperation' and pression is not null;

alter table public.sequence_codes
  drop constraint if exists sequence_codes_action_check,
  drop constraint if exists sequence_codes_categorie_check,
  drop constraint if exists sequence_codes_champs_check;
alter table public.sequence_codes
  add constraint sequence_codes_action_check check (action in ('passe', 'tir', 'centre', 'duel_sol', 'duel_air', 'recuperation', 'perte')),
  add constraint sequence_codes_categorie_check check (categorie is null
    or (coalesce(action, '') = 'tir' and categorie in ('surface', 'hors_surface', 'six_metres'))
    or (coalesce(action, '') = 'centre' and categorie in ('tendu', 'aerien', 'retrait'))
    or (coalesce(action, '') = 'duel_sol' and categorie in ('marquage', 'interception', '1c1', 'couverture', 'anticipation', 'retour_defensif'))
    or (coalesce(action, '') = 'duel_air' and categorie in ('cpa', 'relance_adverse', 'degagement', 'gestion_profondeur'))
    or (coalesce(action, '') = 'perte' and categorie in ('passe', 'conduite', 'controle', 'duel'))),
  -- Un champ propre à une action reste vide pour les autres.
  add constraint sequence_codes_champs_check check (
    (coalesce(action, '') = 'passe' or (direction is null and distance is null and zone_arrivee is null and tiers_arrivee is null and lignes is null))
    and (coalesce(action, '') in ('passe', 'centre') or (x2 is null and y2 is null))
    and (coalesce(action, '') in ('passe', 'tir') or touches is null)
    and (coalesce(action, '') in ('passe', 'tir', 'centre') or pied is null)
    and (coalesce(action, '') = 'centre' or (couloir is null and origine is null))
    and (coalesce(action, '') = 'duel_air' or intervention is null)
    and (coalesce(action, '') <> 'recuperation' or pression is null));

-- 2) Écriture d'un codage : origine en plus ---------------------------------
create or replace function public.sequence_code_patch(p_sequence_id bigint, p_patch jsonb)
returns boolean language plpgsql security invoker set search_path = public as $$
begin
  update public.sequence_codes c
     set (action, resultat, periode, ligne, nb_attaquants, pression, direction, touches, distance, pied, couloir, intervention, lignes,
          zone_depart, zone_arrivee, tiers_depart, tiers_arrivee, x1, y1, x2, y2, categorie, minute_match, origine, tags)
       = (select n.action, n.resultat, n.periode, n.ligne, n.nb_attaquants, n.pression, n.direction, n.touches, n.distance, n.pied, n.couloir,
                 n.intervention, n.lignes, n.zone_depart, n.zone_arrivee, n.tiers_depart, n.tiers_arrivee, n.x1, n.y1, n.x2, n.y2, n.categorie,
                 n.minute_match, n.origine, coalesce(n.tags, '{}')
            from jsonb_populate_record(c, coalesce(p_patch, '{}'::jsonb)) n)
   where c.sequence_id = p_sequence_id;
  return found;
end; $$;

-- 3) Droits sur un lot de séquences, vérifiés une fois ----------------------
-- Les séquences de p_ids que le compte peut coder : son club, staff vidéo
-- (admin, coach, analyste), niveau « modification » sur leur joueur, jamais
-- le lecteur. Le niveau est calculé une fois par joueur, pas par séquence.
create or replace function public.sequence_ids_codables(p_ids bigint[])
returns bigint[] language sql stable security definer set search_path = public as $$
  with s as (
    select s.id, s.player_id from public.video_sequences s
     where s.id = any (p_ids) and s.club_id = public.my_club_id()
  ), ok as (
    select pl.player_id from (select distinct player_id from s) pl
     where public.player_level(pl.player_id) = 'modification'
  )
  select coalesce(array_agg(s.id order by s.id), '{}')
    from s join ok using (player_id)
   where public.can_manage_player_videos() and not public.is_lecteur();
$$;

-- 4) Plusieurs clips d'un coup ---------------------------------------------
-- Même contrat que lmfc_v49.sql. SECURITY DEFINER : les droits sont vérifiés
-- en tête (sequence_ids_codables), une séquence refusée ou introuvable
-- annule tout ; les écritures suivantes ne repassent pas par la RLS.
create or replace function public.bulk_update_sequence_codes(p_ids bigint[], p_set jsonb, p_add_tags text[], p_remove_tags text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_fields constant text[] := array['action', 'resultat', 'periode', 'ligne', 'nb_attaquants', 'pression', 'direction', 'touches', 'distance',
    'pied', 'couloir', 'intervention', 'lignes', 'zone_depart', 'zone_arrivee', 'tiers_depart', 'tiers_arrivee', 'categorie', 'minute_match', 'origine'];
  v_ids    bigint[] := array(select distinct i from unnest(p_ids) i where i is not null order by i);
  v_set    jsonb := coalesce(p_set, '{}'::jsonb);
  v_add    text[] := array(select btrim(t) from unnest(coalesce(p_add_tags, '{}')) t where btrim(coalesce(t, '')) <> '');
  v_del    text[] := coalesce(p_remove_tags, '{}');
  v_ok     bigint[];
  v_out    jsonb := '[]'::jsonb;
  c        public.sequence_codes;
  v_patch  jsonb;
  v_old    jsonb;
  v_new    jsonb;
  v_before jsonb;
  v_after  jsonb;
begin
  if cardinality(v_ids) = 0 then raise exception 'Aucune séquence sélectionnée.'; end if;
  if exists (select 1 from jsonb_object_keys(v_set) k where k <> all (v_fields)) then
    raise exception 'Ce champ ne se modifie pas en groupe.';
  end if;
  v_ok := public.sequence_ids_codables(v_ids);
  if cardinality(v_ok) <> cardinality(v_ids) then
    raise exception '% séquence(s) sur % introuvable(s) ou non modifiable(s) : rien n''a été modifié.', cardinality(v_ids) - cardinality(v_ok), cardinality(v_ids);
  end if;
  -- Une séquence pas encore codée reçoit sa ligne de codage, vide.
  insert into public.sequence_codes (sequence_id, player_id, club_id)
    select s.id, s.player_id, s.club_id from public.video_sequences s where s.id = any (v_ids)
    on conflict (sequence_id) do nothing;
  for c in select * from public.sequence_codes where sequence_id = any (v_ids) order by sequence_id for update loop
    v_patch := (case when c.action is null then v_set else v_set - 'action' end) || jsonb_build_object('tags', to_jsonb(array(
      select t from unnest(c.tags || v_add) with ordinality u(t, o) where t <> all (v_del) group by t order by min(o))));
    begin
      perform public.sequence_code_patch(c.sequence_id, v_patch);
    exception when check_violation then
      raise exception 'Séquence % : valeur incompatible avec ce clip (%). Rien n''a été modifié.', c.sequence_id, sqlerrm;
    end;
    v_old := to_jsonb(c);
    select to_jsonb(x) into v_new from public.sequence_codes x where x.sequence_id = c.sequence_id;
    select jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k) into v_before, v_after
      from jsonb_object_keys(v_patch) k where v_old -> k is distinct from v_new -> k;
    if v_after is not null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('sequence_id', c.sequence_id, 'before', v_before, 'after', v_after));
    end if;
  end loop;
  return v_out;
end; $$;

-- 5) Défaire une opération groupée : même contrat, droits vérifiés en tête --
-- Une séquence que le compte ne peut pas coder est laissée (« kept »).
create or replace function public.undo_sequence_changes(p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_fields constant text[] := array['action', 'resultat', 'periode', 'ligne', 'nb_attaquants', 'pression', 'direction', 'touches', 'distance',
    'pied', 'couloir', 'intervention', 'lignes', 'zone_depart', 'zone_arrivee', 'tiers_depart', 'tiers_arrivee', 'categorie', 'minute_match', 'origine'];
  v_ok       bigint[];
  ch         jsonb;
  c          public.sequence_codes;
  k          text;
  v_cur      jsonb;
  v_patch    jsonb;
  v_was      text[];
  v_now      text[];
  v_clean    boolean;
  v_restored integer := 0;
  v_kept     integer := 0;
begin
  v_ok := public.sequence_ids_codables(array(
    select (e ->> 'sequence_id')::bigint from jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) e));
  for ch in select * from jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) loop
    if not ((ch ->> 'sequence_id')::bigint = any (v_ok)) then v_kept := v_kept + 1; continue; end if;
    select * into c from public.sequence_codes where sequence_id = (ch ->> 'sequence_id')::bigint for update;
    if not found then v_kept := v_kept + 1; continue; end if;
    v_cur := to_jsonb(c); v_patch := '{}'::jsonb; v_clean := true;
    for k in select jsonb_object_keys(ch -> 'after') loop
      if k = 'tags' then
        v_was := array(select jsonb_array_elements_text(coalesce(ch -> 'before' -> 'tags', '[]'::jsonb)));
        v_now := array(select jsonb_array_elements_text(coalesce(ch -> 'after' -> 'tags', '[]'::jsonb)));
        v_patch := v_patch || jsonb_build_object('tags', to_jsonb(array(
          select t from unnest(c.tags || v_was) with ordinality u(t, o)
           where not (t = any (v_now) and t <> all (v_was))                    -- ajouté par l'opération : retiré
             and (t = any (c.tags) or (t = any (v_was) and t <> all (v_now)))  -- présent, ou retiré par l'opération : remis
           group by t order by min(o))));
      elsif k <> all (v_fields) then
        raise exception 'Ce champ ne s''annule pas.';
      elsif v_cur -> k is not distinct from ch -> 'after' -> k then
        v_patch := v_patch || jsonb_build_object(k, ch -> 'before' -> k);
      else
        v_clean := false;   -- modifié depuis : on n'y touche pas
      end if;
    end loop;
    begin
      if v_patch <> '{}'::jsonb then perform public.sequence_code_patch(c.sequence_id, v_patch); end if;
    exception when check_violation then
      v_clean := false;     -- l'état d'avant ne tient plus avec ce qui a été codé depuis
    end;
    if v_clean then v_restored := v_restored + 1; else v_kept := v_kept + 1; end if;
  end loop;
  return jsonb_build_object('restored', v_restored, 'kept', v_kept);
end; $$;

-- 6) Témoin -------------------------------------------------------------------
create or replace function public.analyse_v95_ok()
returns boolean language sql stable security invoker set search_path = public as $$ select true $$;

revoke all on function public.sequence_ids_codables(bigint[]) from public, anon;
revoke all on function public.bulk_update_sequence_codes(bigint[], jsonb, text[], text[]) from public, anon;
revoke all on function public.undo_sequence_changes(jsonb) from public, anon;
revoke all on function public.analyse_v95_ok() from public, anon;
grant execute on function public.sequence_ids_codables(bigint[]) to authenticated;
grant execute on function public.bulk_update_sequence_codes(bigint[], jsonb, text[], text[]) to authenticated;
grant execute on function public.undo_sequence_changes(jsonb) to authenticated;
grant execute on function public.analyse_v95_ok() to authenticated;

commit;
