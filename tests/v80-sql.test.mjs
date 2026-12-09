/* lmfc_v80.sql (rôle « Préparateur réathlétisation ») et son retour arrière,
   sur les migrations réelles (full-db.mjs) :
     - joueurs : tout le club en lecture, sauf un extérieur ou une exception « aucun » ;
       jamais « modification », même avec une exception ;
     - séances, matchs : rien, même une séance « club » ou un accès nominatif ;
     - aucune écriture (fiche, séance, programme, présence) ; ni performance ni vidéos ;
     - Mon club : changer un membre en réathlé, invitation sans périmètre réclamée ;
     - témoin reathle_role() fermé à anon ;
     - retour refusé tant qu'un réathlé existe, puis état d'avant à l'identique.
   Lancement : node tests/v80-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v80-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v79.sql' });
assert.equal(rest[0], 'lmfc_v80.sql', 'v80 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const ids = (uid, s) => as(uid, async () => (await q(s)).rows.map(r => Number(r.id)));
const level = async (uid, player) => (await one(`select public.player_level_for($1, $2) l`, [uid, player])).l;
const RE = '00000000-0000-0000-0000-000000000030', INVITE = '00000000-0000-0000-0000-000000000031';

await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now()), ('${INVITE}', 'invite@test.fr', now());
insert into public.players (club_id, nom, prenom, team_id, exterieur) values (1, 'EXTERIEUR', 'Eric', null, true);
insert into public.sessions (club_id, created_by, titre, date_seance, team_id, acces) values
  (1, '${P.coachPro}', 'Pro club', current_date, ${T.pro}, 'club'), (1, '${P.coachPro}', 'Pro équipe', current_date, ${T.pro}, 'equipe');
insert into public.matches (club_id, created_by, team_id, date_match, adversaire) values (1, '${P.coachPro}', ${T.pro}, current_date, 'LENS');
`);
const ext = Number((await one(`select id from public.players where nom = 'EXTERIEUR'`)).id);
await assert.rejects(q(`update public.profiles set club_id = 1, role = 'reathle' where id = '${RE}'`), /profiles_role_check/, 'avant v80 : rôle inconnu');

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v80.sql'));
await db.exec(sqlFile('lmfc_v80.sql'));   // rejouable

/* Témoin. */
assert.equal((await as(P.coachPro, () => one('select public.reathle_role() r'))).r, 'reathle');
await assert.rejects(as(null, () => q('select public.reathle_role()')), /permission denied/, 'témoin fermé à anon');

/* Mon club : l'admin change un membre en réathlé ; personne d'autre. */
await q(`update public.profiles set club_id = 1, role = 'coach', team_ids = '{}' where id = '${RE}'`);
await assert.rejects(as(P.coachPro, () => q(`select public.club_set_member_role($1, 'reathle')`, [RE])), /réservée à l’administrateur/);
await as(P.admin, () => q(`select public.club_set_member_role($1, 'reathle')`, [RE]));
assert.equal((await one(`select role from public.profiles where id = $1`, [RE])).role, 'reathle');
assert.equal((await as(RE, () => one('select public.is_reathle() r'))).r, true);
assert.equal((await as(P.coachPro, () => one('select public.is_reathle() r'))).r, false);

/* Joueurs : tout le club en lecture, pas l'extérieur. */
assert.deepEqual(await ids(RE, `select id from public.players order by id`), [J.pro, J.mixte, J.sans, J.mineure, J.n2], 'tout le club, sans l’extérieur ni l’autre club');
for (const j of [J.pro, J.mixte, J.sans, J.mineure, J.n2]) assert.equal(await level(RE, j), 'lecture', `joueur ${j} : lecture`);
assert.equal(await level(RE, ext), 'aucun', 'extérieur : aucun');
assert.equal(await level(RE, J.autre), 'aucun', 'autre club : aucun');
await q(`insert into public.staff_player_access (profile_id, player_id, club_id, niveau) values ($1, ${J.pro}, 1, 'aucun'), ($1, ${J.mineure}, 1, 'modification')`, [RE]);
assert.equal(await level(RE, J.pro), 'aucun', 'exception « aucun » : masqué');
assert.equal(await level(RE, J.mineure), 'lecture', 'exception « modification » : lecture seulement');
assert.equal((await as(RE, () => q(`select player_id, niveau from public.my_player_levels() order by 1`))).rows.every(r => r.niveau === 'lecture'), true);
await q(`delete from public.staff_player_access where profile_id = $1`, [RE]);

/* Séances et matchs : rien, même « club » ou un accès nominatif. */
assert.deepEqual(await ids(RE, `select id from public.sessions`), [], 'aucune séance');
assert.deepEqual(await ids(RE, `select id from public.matches`), [], 'aucun match');
await q(`insert into public.session_access (session_id, profile_id, niveau) select id, $1, 'lecture' from public.sessions where titre = 'Pro équipe'`, [RE]);
assert.deepEqual(await ids(RE, `select id from public.sessions`), [], 'accès nominatif : toujours rien');
assert.equal((await one(`select public.session_level_for($1, s.id, s.club_id, s.created_by, s.acces, s.team_id) l from public.sessions s where titre = 'Pro club'`, [RE])).l, 'aucun');
assert.equal((await as(RE, () => one(`select public.team_level(${T.pro}) l`))).l, 'aucun');

/* Aucune écriture ; ni performance ni vidéos. */
const refused = (s) => assert.rejects(as(RE, () => q(s)), /row-level security|permission denied|42501|Seul l’administrateur|ne peut être rangée/, `refus attendu : ${s}`);
assert.equal((await as(RE, () => q(`update public.players set nom = 'X' where id = ${J.mixte}`))).affectedRows, 0, 'fiche : rien modifié');
await refused(`insert into public.players (club_id, nom, team_id) values (1, 'Nouveau', ${T.pro})`);
await refused(`insert into public.sessions (club_id, titre, date_seance, team_id) values (1, 'Réathlé', current_date, ${T.pro})`);
await refused(`insert into public.program_exercises (club_id, player_id, title) values (1, ${J.mixte}, 'Gainage')`);
await refused(`insert into public.player_programs (club_id, player_id, title) values (1, ${J.mixte}, 'Prévention')`);
const sessId = Number((await one(`select id from public.sessions where titre = 'Pro équipe'`)).id);
await refused(`insert into public.attendance (player_id, session_id, statut) values (${J.pro}, ${sessId}, 'blesse')`);
const flags = await as(RE, () => one(`select public.can_view_performance() perf, public.can_read_videos() vid, public.can_manage_plans() plans,
  public.can_edit_players() fiche, public.is_performance_editor() phys, public.is_staff() staff`));
assert.deepEqual(flags, { perf: false, vid: false, plans: false, fiche: false, phys: false, staff: true }, 'droits : staff sans écriture');

/* Invitation sans périmètre : réclamée tout de suite (pas « en_attente »). */
await as(P.admin, () => q(`insert into public.club_access (club_id, email, role, created_by, responsabilite) values (1, 'invite@test.fr', 'reathle', $1, 'reathletiseur')`, [P.admin]));
assert.equal((await as(INVITE, () => one('select public.claim_club_access() r'))).r, 'reathle');
assert.deepEqual(await one(`select role, club_id, responsabilite from public.profiles where id = $1`, [INVITE]), { role: 'reathle', club_id: 1, responsabilite: 'reathletiseur' });

/* Le coach garde ses droits (non-régression). */
assert.equal(await level(P.coachPro, J.pro), 'modification');
assert.equal((await ids(P.coachPro, `select id from public.sessions`)).length, 2);

/* Retour arrière : refusé tant qu'un réathlé existe. */
await assert.rejects(db.exec(sqlFile('lmfc_v80_retour.sql')), /Préparateur réathlétisation/);
await db.exec('rollback');
await q(`update public.profiles set role = 'coach', responsabilite = null where id in ($1, $2)`, [RE, INVITE]);
await assert.rejects(db.exec(sqlFile('lmfc_v80_retour.sql')), /Préparateur réathlétisation/, 'invitation encore là');
await db.exec('rollback');
await q(`update public.club_access set role = 'coach', responsabilite = null, team_ids = '{1}' where email = 'invite@test.fr'`);
await db.exec(sqlFile('lmfc_v80_retour.sql'));
await db.exec(sqlFile('lmfc_v80_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
await db.exec(sqlFile('lmfc_v80.sql'));
console.log('v80-sql : OK (joueurs en lecture, ni séances ni matchs, aucune écriture, Mon club, invitation, témoin, retour)');
