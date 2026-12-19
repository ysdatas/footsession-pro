/* ============================================================
   LMFC Performance — lmfc_v95_retour.sql : retour arrière de lmfc_v95.sql
   Refusé tant qu'une perte de balle ou une origine de centre est codée
   (rien n'est effacé en silence). Le pressing retiré des récupérations ne
   revient pas. Les fonctions groupées reprennent leur version de
   lmfc_v49.sql (recopiées ici).
   ============================================================ */
begin;

do $$
begin
  if exists (select 1 from public.sequence_codes where action = 'perte' or origine is not null) then
    raise exception 'Retour arrière refusé : des pertes de balle ou des origines de centre sont codées. Les retirer d''abord.';
  end if;
end $$;

drop function if exists public.analyse_v95_ok();
alter table public.sequence_codes
  drop constraint if exists sequence_codes_action_check,
  drop constraint if exists sequence_codes_categorie_check,
  drop constraint if exists sequence_codes_champs_check;
alter table public.sequence_codes
  add constraint sequence_codes_action_check check (action in ('passe', 'tir', 'centre', 'duel_sol', 'duel_air', 'recuperation')),
  add constraint sequence_codes_categorie_check check (categorie is null
    or (coalesce(action, '') = 'tir' and categorie in ('surface', 'hors_surface', 'six_metres'))
    or (coalesce(action, '') = 'centre' and categorie in ('tendu', 'aerien', 'retrait'))
    or (coalesce(action, '') = 'duel_sol' and categorie in ('marquage', 'interception', '1c1', 'couverture', 'anticipation', 'retour_defensif'))
    or (coalesce(action, '') = 'duel_air' and categorie in ('cpa', 'relance_adverse', 'degagement', 'gestion_profondeur'))),
  add constraint sequence_codes_champs_check check (
    (coalesce(action, '') = 'passe' or (direction is null and distance is null and zone_arrivee is null and tiers_arrivee is null and lignes is null))
    and (coalesce(action, '') in ('passe', 'centre') or (x2 is null and y2 is null))
    and (coalesce(action, '') in ('passe', 'tir') or touches is null)
    and (coalesce(action, '') in ('passe', 'tir', 'centre') or pied is null)
    and (coalesce(action, '') = 'centre' or couloir is null)
    and (coalesce(action, '') = 'duel_air' or intervention is null));

-- sequence_code_patch, bulk_update_sequence_codes, undo_sequence_changes : versions de lmfc_v49.sql.
create or replace function public.sequence_code_patch(p_sequence_id bigint, p_patch jsonb)
returns boolean language plpgsql security invoker set search_path = public as $$
begin
  update public.sequence_codes c
     set (action, resultat, periode, ligne, nb_attaquants, pression, direction, touches, distance, pied, couloir, intervention, lignes,
          zone_depart, zone_arrivee, tiers_depart, tiers_arrivee, x1, y1, x2, y2, categorie, minute_match, tags)
       = (select n.action, n.resultat, n.periode, n.ligne, n.nb_attaquants, n.pression, n.direction, n.touches, n.distance, n.pied, n.couloir,
                 n.intervention, n.lignes, n.zone_depart, n.zone_arrivee, n.tiers_depart, n.tiers_arrivee, n.x1, n.y1, n.x2, n.y2, n.categorie,
                 n.minute_match, coalesce(n.tags, '{}')
            from jsonb_populate_record(c, coalesce(p_patch, '{}'::jsonb)) n)
   where c.sequence_id = p_sequence_id;
  return found;
end; $$;

create or replace function public.bulk_update_sequence_codes(p_ids bigint[], p_set jsonb, p_add_tags text[], p_remove_tags text[])
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_fields constant text[] := array['action', 'resultat', 'periode', 'ligne', 'nb_attaquants', 'pression', 'direction', 'touches', 'distance',
    'pied', 'couloir', 'intervention', 'lignes', 'zone_depart', 'zone_arrivee', 'tiers_depart', 'tiers_arrivee', 'categorie', 'minute_match'];
  v_ids    bigint[] := array(select distinct i from unnest(p_ids) i where i is not null order by i);
  v_set    jsonb := coalesce(p_set, '{}'::jsonb);
  v_add    text[] := array(select btrim(t) from unnest(coalesce(p_add_tags, '{}')) t where btrim(coalesce(t, '')) <> '');
  v_del    text[] := coalesce(p_remove_tags, '{}');
  v_out    jsonb := '[]'::jsonb;
  v_n      integer := 0;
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
  -- Une séquence pas encore codée reçoit sa ligne de codage, vide.
  insert into public.sequence_codes (sequence_id, player_id, club_id)
    select s.id, s.player_id, s.club_id from public.video_sequences s where s.id = any (v_ids)
    on conflict (sequence_id) do nothing;
  for c in select * from public.sequence_codes where sequence_id = any (v_ids) order by sequence_id for update loop
    v_n := v_n + 1;
    v_patch := (case when c.action is null then v_set else v_set - 'action' end) || jsonb_build_object('tags', to_jsonb(array(
      select t from unnest(c.tags || v_add) with ordinality u(t, o) where t <> all (v_del) group by t order by min(o))));
    begin
      if not public.sequence_code_patch(c.sequence_id, v_patch) then raise exception 'modification refusée'; end if;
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
  if v_n <> cardinality(v_ids) then
    raise exception '% séquence(s) sur % introuvable(s) ou non modifiable(s) : rien n''a été modifié.', cardinality(v_ids) - v_n, cardinality(v_ids);
  end if;
  return v_out;
end; $$;

create or replace function public.undo_sequence_changes(p_changes jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_fields constant text[] := array['action', 'resultat', 'periode', 'ligne', 'nb_attaquants', 'pression', 'direction', 'touches', 'distance',
    'pied', 'couloir', 'intervention', 'lignes', 'zone_depart', 'zone_arrivee', 'tiers_depart', 'tiers_arrivee', 'categorie', 'minute_match'];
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
  for ch in select * from jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) loop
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
      if v_patch <> '{}'::jsonb and not public.sequence_code_patch(c.sequence_id, v_patch) then v_clean := false; end if;
    exception when check_violation then
      v_clean := false;     -- l'état d'avant ne tient plus avec ce qui a été codé depuis
    end;
    if v_clean then v_restored := v_restored + 1; else v_kept := v_kept + 1; end if;
  end loop;
  return jsonb_build_object('restored', v_restored, 'kept', v_kept);
end; $$;

drop function if exists public.sequence_ids_codables(bigint[]);
alter table public.sequence_codes drop column if exists origine;

commit;
