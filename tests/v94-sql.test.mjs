/* Composition sur le terrain (supabase/lmfc_v94.sql) sur un vrai Postgres
   (PGlite, WASM), RLS active : système de jeu du match (liste fermée),
   poste de 0 à 10 pour un titulaire seulement (un remplaçant quitte son
   poste), droits du match inchangés (prépa et joueur n'écrivent rien),
   témoin match_compo_ok() fermé à anon, rejouable, retour arrière.
   Lancement : PGlite relié en node_modules, puis node tests/v94-sql.test.mjs
   (sans PGlite, le test échoue). */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch {
  console.error('v94-sql : PGlite absent, test NON lancé (npm i --no-save @electric-sql/pglite)');
  process.exit(1);
}
const read = (f) => readFileSync(new URL(`../supabase/${f}`, import.meta.url), 'utf8');
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const ADMIN = U(1), COACH = U(2), PREPA = U(3), JOUEUR = U(4);
const ROLES = { [ADMIN]: 'admin', [COACH]: 'coach', [PREPA]: 'prepa', [JOUEUR]: 'joueur' };
const db = new PGlite();
const q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const fails = async (fn, re) => { await assert.rejects(fn, re); };

await db.exec(`
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key);
create table public.sim (uid uuid, role text);
insert into public.sim values ('${ADMIN}', 'admin');
create function auth.uid() returns uuid language sql stable as $$ select uid from public.sim $$;
create table public.clubs (id bigint generated always as identity primary key, nom text);
insert into public.clubs (nom) values ('LMFC'), ('Autre');
create table public.teams (id bigint generated always as identity primary key, club_id bigint not null references public.clubs, nom text not null);
insert into public.teams (club_id, nom) values (1, 'N2');
create table public.profiles (id uuid primary key, club_id bigint references public.clubs, role text);
insert into auth.users values ('${ADMIN}'), ('${COACH}'), ('${PREPA}'), ('${JOUEUR}');
insert into public.profiles values ('${ADMIN}', 1, 'admin'), ('${COACH}', 1, 'coach'), ('${PREPA}', 1, 'prepa'), ('${JOUEUR}', 1, 'joueur');
create function public.my_club_id() returns bigint language sql stable security definer as $$ select club_id from public.profiles where id = auth.uid() $$;
create function public.has_role(variadic r text[]) returns boolean language sql stable as $$ select (select role from public.sim) = any(r) $$;
create function public.can_edit() returns boolean language sql stable as $$ select public.has_role('admin','coach') $$;
create function public.is_staff() returns boolean language sql stable as $$ select not public.has_role('joueur') $$;
create table public.players (id bigint generated always as identity primary key, club_id bigint not null references public.clubs on delete cascade, nom text not null);
insert into public.players (club_id, nom) values (1, 'ADAME'), (1, 'BARAKAT'), (1, 'BOREE');
grant usage on schema auth to authenticated;
grant select on public.sim, public.profiles, public.teams, public.players to authenticated;
`);
await db.exec(read('lmfc_v11.sql'));
await db.exec(read('lmfc_v33.sql'));
await db.exec(read('lmfc_v94.sql'));
await db.exec(read('lmfc_v94.sql'));   // rejouable
await db.exec(`grant usage on all sequences in schema public to authenticated;`);

const as = async (uid, fn) => {
  await q('update public.sim set uid = $1, role = $2', [uid, ROLES[uid]]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); await q('update public.sim set uid = $1, role = $2', [ADMIN, 'admin']); }
};

// 1) Le coach crée un match en 4-3-3 et pose ses titulaires.
const m = await as(COACH, () => one(`insert into public.matches (club_id, team_id, adversaire, date_match, systeme)
  values (1, 1, 'FC Nantes B', '2026-12-05', '4-3-3') returning id, systeme`));
assert.equal(m.systeme, '4-3-3');
await as(COACH, () => q(`insert into public.match_players (club_id, match_id, player_id, statut, poste) values
  (1, $1, 1, 'titulaire', 0), (1, $1, 2, 'titulaire', 9), (1, $1, 3, 'remplacant', 4)`, [m.id]));
const postes = async () => Object.fromEntries((await q('select player_id, poste from public.match_players where match_id = $1', [m.id])).rows.map(r => [r.player_id, r.poste]));
assert.deepEqual(await postes(), { 1: 0, 2: 9, 3: null }, 'un remplaçant n’occupe pas de poste, même envoyé');

// 2) Système hors liste, poste hors du terrain : refusés.
await fails(() => as(COACH, () => q(`update public.matches set systeme = '4-6-0' where id = $1`, [m.id])), /matches_systeme_check/);
await fails(() => as(COACH, () => q(`update public.match_players set poste = 11 where match_id = $1 and player_id = 1`, [m.id])), /match_players_poste_check/);
await fails(() => as(COACH, () => q(`update public.match_players set poste = -1 where match_id = $1 and player_id = 1`, [m.id])), /match_players_poste_check/);
for (const s of ['4-4-2', '4-2-3-1', '3-5-2', '3-4-3', '5-3-2']) {
  assert.equal((await as(COACH, () => one(`update public.matches set systeme = $2 where id = $1 returning systeme`, [m.id, s]))).systeme, s);
}
assert.equal((await as(COACH, () => one(`update public.matches set systeme = null where id = $1 returning systeme`, [m.id]))).systeme, null, 'pas de composition');

// 3) Titulaire passé remplaçant (feuille FFF, réunion de doublons…) : il quitte son poste ; remis titulaire, il en reprend un.
await as(COACH, () => q(`update public.match_players set statut = 'remplacant' where match_id = $1 and player_id = 2`, [m.id]));
assert.equal((await postes())[2], null);
await as(COACH, () => q(`update public.match_players set statut = 'titulaire', poste = 7 where match_id = $1 and player_id = 2`, [m.id]));
assert.equal((await postes())[2], 7);
// Upsert de la fiche (on conflict) : échange de deux postes en une fois.
await as(COACH, () => q(`insert into public.match_players (club_id, match_id, player_id, statut, poste) values (1, $1, 1, 'titulaire', 7), (1, $1, 2, 'titulaire', 0)
  on conflict (match_id, player_id) do update set statut = excluded.statut, poste = excluded.poste`, [m.id]));
assert.deepEqual(await postes(), { 1: 7, 2: 0, 3: null });

// 4) Droits inchangés : le prépa lit mais n'écrit rien, le joueur ne voit rien.
assert.equal((await as(PREPA, () => one('select systeme from public.matches where id = $1', [m.id]))).systeme, null);
assert.equal((await as(PREPA, () => q(`update public.matches set systeme = '4-4-2' where id = $1`, [m.id]))).affectedRows, 0);
assert.equal((await as(PREPA, () => q(`update public.match_players set poste = 5 where match_id = $1`, [m.id]))).affectedRows, 0);
assert.equal((await as(JOUEUR, () => q('select poste from public.match_players'))).rows.length, 0);
assert.equal((await as(JOUEUR, () => q('select systeme from public.matches'))).rows.length, 0);

// 5) Témoin : ouvert aux connectés, fermé à anon (42501 sur l'API publique).
assert.equal((await as(COACH, () => one('select public.match_compo_ok() as ok'))).ok, true);
await db.exec('set role anon');
await fails(() => q('select public.match_compo_ok()'), /permission denied/);
await db.exec('reset role');

// 6) Retour arrière : colonnes, déclencheur et témoin retirés, joueurs gardés ; rejouable, puis v94 se repasse.
await db.exec(read('lmfc_v94_retour.sql'));
await db.exec(read('lmfc_v94_retour.sql'));
assert.equal((await one(`select count(*)::int n from information_schema.columns where table_name in ('matches', 'match_players') and column_name in ('systeme', 'poste')`)).n, 0);
assert.equal((await one(`select count(*)::int n from pg_proc where proname in ('match_compo_ok', 'match_players_poste_titulaire')`)).n, 0);
assert.equal((await one('select count(*)::int n from public.match_players where match_id = $1', [m.id])).n, 3);
await db.exec(read('lmfc_v94.sql'));
assert.equal((await one('select count(*)::int n from public.match_players where poste is not null')).n, 0);

console.log('v94-sql : OK (système, postes, remplaçant sans poste, droits, témoin, retour arrière)');
