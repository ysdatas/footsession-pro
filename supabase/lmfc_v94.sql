/* ============================================================
   LMFC Performance — lmfc_v94.sql : composition sur le terrain
   À exécuter après lmfc_v33.sql (indépendante des migrations récentes).
   Rejouable et transactionnelle.

   Retours de match › un match › « Composition » (match-compo.js) : un
   terrain au-dessus de la liste des joueurs, les titulaires posés à leur
   poste.
     - matches.systeme : le système de jeu du match (4-3-3, 4-4-2,
       4-2-3-1, 3-5-2, 3-4-3, 5-3-2) ; vide = pas de composition ;
     - match_players.poste : la case du système occupée par le titulaire,
       de 0 (gardien) à 10 ; une case suit un rôle (numéro classique moins
       un) d'un système à l'autre (match-compo.js, MC_SYSTEMS) ;
     - un remplaçant (ou un non entré, ou un joueur sans statut) n'occupe
       pas de poste : la base vide poste dès que statut n'est plus
       « titulaire » (match_players_poste_titulaire), quelle que soit
       l'écriture (fiche du match, feuille FFF, réunion de doublons).
   Pas de nouvelle table : les droits restent ceux du match et de ses
   joueurs (lmfc_v19.sql, lmfc_v42.sql : staff en lecture, admin et coachs
   en écriture ; le lecteur et le joueur n'écrivent rien). Deux joueurs sur
   la même case (doublons réunis) : la fiche garde le premier, l'autre
   revient « sans poste ».

   Témoin : match_compo_ok() (API publique : 42501 si la migration est passée).
   Retour arrière : lmfc_v94_retour.sql (système et postes oubliés).
   ============================================================ */
begin;

alter table public.matches add column if not exists systeme text;
alter table public.matches drop constraint if exists matches_systeme_check;
alter table public.matches add constraint matches_systeme_check
  check (systeme is null or systeme in ('4-3-3', '4-4-2', '4-2-3-1', '3-5-2', '3-4-3', '5-3-2'));

alter table public.match_players add column if not exists poste smallint;
alter table public.match_players drop constraint if exists match_players_poste_check;
alter table public.match_players add constraint match_players_poste_check
  check (poste is null or (poste between 0 and 10 and statut = 'titulaire'));

/* Un joueur qui n'est plus titulaire quitte son poste : rien à refuser, la case se libère. */
create or replace function public.match_players_poste_titulaire()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.statut is distinct from 'titulaire' then new.poste := null; end if;
  return new;
end; $$;
drop trigger if exists trg_match_players_poste on public.match_players;
create trigger trg_match_players_poste before insert or update on public.match_players
  for each row execute function public.match_players_poste_titulaire();

create or replace function public.match_compo_ok()
returns boolean language sql immutable set search_path = public as $$ select true $$;
revoke all on function public.match_compo_ok() from public, anon;
grant execute on function public.match_compo_ok() to authenticated;

commit;
