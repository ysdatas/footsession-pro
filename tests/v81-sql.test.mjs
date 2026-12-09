/* lmfc_v81.sql (statut « Blessé » d'un joueur) et son retour arrière, sur les
   migrations réelles (full-db.mjs) :
     - qui pose ou lève le statut : admin et réathlé sur tout joueur qu'ils voient ;
       coach, prépa, analyste sur leurs équipes ; jamais le lecteur, le joueur,
       un autre club, un extérieur ; un coach en « lecture club » non plus ;
     - date : aujourd'hui par défaut, passé permis (un an au plus), jamais le futur ;
     - lecture : ce staff pour les joueurs qu'il voit, le joueur pour lui-même ;
       jamais le lecteur ; aucune écriture directe dans la table ;
     - trois règles lecteur sur la table ; témoin fermé à anon ;
     - le retour rend l'état d'avant à l'identique.
   Lancement : node tests/v81-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v81-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v80.sql' });
assert.equal(rest[0], 'lmfc_v81.sql', 'v81 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const RE = '00000000-0000-0000-0000-000000000030', ANALYSTE = '00000000-0000-0000-0000-000000000032';
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now()), ('${ANALYSTE}', 'analyste@test.fr', now());
update public.profiles set club_id = 1, role = 'reathle' where id = '${RE}';
update public.profiles set club_id = 1, role = 'analyste' where id = '${ANALYSTE}';
update public.profiles set team_ids = '{${T.n2}}' where id = '${ANALYSTE}';
insert into public.players (club_id, nom, prenom, team_id, exterieur) values (1, 'EXTERIEUR', 'Eric', null, true);
`);
const ext = Number((await one(`select id from public.players where nom = 'EXTERIEUR'`)).id);
const today = (await one(`select (now() at time zone 'Europe/Paris')::date::text d`)).d;

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v81.sql'));
await db.exec(sqlFile('lmfc_v81.sql'));   // rejouable

const set = (uid, player, depuis = null) => as(uid, async () => (await one(`select public.player_set_blesse($1, $2::date)::text d`, [player, depuis])).d);
const unset = (uid, player) => as(uid, () => q(`select public.player_unset_blesse($1)`, [player]));
const can = async (uid, player) => (await as(uid, () => one(`select public.player_blesse_can_set($1) c`, [player]))).c;
const seen = (uid) => as(uid, async () => (await q(`select player_id from public.player_blesse order by 1`)).rows.map(r => Number(r.player_id)));
const NO = /Vous ne pouvez pas changer le statut de ce joueur/;

/* Témoin. */
await assert.rejects(as(null, () => q(`select public.player_set_blesse(${J.pro})`)), /permission denied/, 'témoin fermé à anon');

/* Qui pose le statut. */
assert.equal(await set(RE, J.mineure), today, 'réathlé : aujourd’hui par défaut');
assert.equal(await set(RE, J.sans), today, 'réathlé : même un joueur sans équipe');
assert.equal(await set(P.coachPro, J.pro), today, 'coach : son équipe');
assert.equal(await set(P.prepaPro, J.pro), today, 'prépa : son équipe');
assert.equal(await set(ANALYSTE, J.n2), today, 'analyste : son équipe');
assert.equal(await set(P.admin, J.mixte), today, 'admin : tout le club');
await assert.rejects(set(P.coachPro, J.mineure), NO, 'coach : pas une autre équipe');
await assert.rejects(set(P.lectureClub, J.pro), NO, 'coach en lecture club : non');
await assert.rejects(set(ANALYSTE, J.pro), NO, 'analyste : pas une autre équipe');
await assert.rejects(set(P.lecteur, J.pro), NO, 'lecteur : non');
await assert.rejects(set(P.joueurPro, J.pro), NO, 'joueur : pas lui-même');
await assert.rejects(set(P.adminB, J.pro), NO, 'admin d’un autre club : non');
await assert.rejects(set(P.admin, ext), NO, 'extérieur : non');
await assert.rejects(set(RE, ext), NO, 'extérieur : non');
await assert.rejects(set(P.admin, J.autre), NO, 'joueur d’un autre club : non');
assert.deepEqual([await can(RE, J.pro), await can(P.coachPro, J.pro), await can(P.coachPro, J.mineure), await can(P.lecteur, J.pro), await can(P.joueurPro, J.pro)],
  [true, true, false, false, false], 'player_blesse_can_set suit les mêmes règles');

/* La date. */
const past = (await one(`select ((now() at time zone 'Europe/Paris')::date - 10)::text d`)).d;
assert.equal(await set(RE, J.mineure, past), past, 'date passée : changée');
assert.equal((await one(`select depuis::text d, pose_par from public.player_blesse where player_id = ${J.mineure}`)).d, past);
assert.equal((await one(`select pose_par from public.player_blesse where player_id = ${J.mineure}`)).pose_par, RE, 'qui l’a changé');
await assert.rejects(set(RE, J.mineure, '2099-01-01'), /dans le futur/);
await assert.rejects(set(RE, J.mineure, '2000-01-01'), /plus d’un an/);
assert.equal((await one(`select count(*)::int n from public.player_blesse`)).n, 5, 'une ligne par joueur (Pro posé deux fois)');

/* Lecture. */
assert.deepEqual(await seen(RE), [J.pro, J.mixte, J.sans, J.mineure, J.n2], 'réathlé : tout le club');
assert.deepEqual(await seen(P.admin), [J.pro, J.mixte, J.sans, J.mineure, J.n2], 'admin : tout le club');
assert.deepEqual(await seen(P.coachPro), [J.pro], 'coach : ses joueurs');
assert.deepEqual(await seen(P.coachU17), [J.mixte], 'coach U17 : ses joueurs');
assert.deepEqual(await seen(ANALYSTE), [J.n2], 'analyste : ses équipes');
assert.deepEqual(await seen(P.lectureClub), [J.pro, J.mixte, J.mineure, J.n2], 'coach en lecture club : il voit, sans pouvoir changer');
assert.deepEqual(await seen(P.lecteur), [], 'lecteur : rien');
assert.deepEqual(await seen(P.joueurPro), [J.pro], 'joueur : lui-même');
assert.deepEqual(await seen(P.joueurU14), [J.mineure], 'joueur U14 : lui-même');
assert.deepEqual(await seen(P.adminB), [], 'autre club : rien');
await assert.rejects(as(null, () => q(`select 1 from public.player_blesse`)), /permission denied/, 'anon : refusé');

/* Aucune écriture directe, même l'admin. */
for (const s of [`insert into public.player_blesse (player_id, club_id, depuis) values (${J.mixte}, 1, current_date)`,
  `update public.player_blesse set depuis = current_date`, `delete from public.player_blesse`]) {
  await assert.rejects(as(P.admin, () => q(s)), /permission denied/, `écriture directe refusée : ${s}`);
}
const rules = (await q(`select policyname from pg_policies where tablename = 'player_blesse' and permissive = 'RESTRICTIVE' order by 1`)).rows.map(r => r.policyname);
assert.deepEqual(rules, ['lecteur_no_delete', 'lecteur_no_insert', 'lecteur_no_update'], 'trois règles lecteur');

/* Lever le statut. */
await assert.rejects(unset(P.coachPro, J.mineure), NO, 'coach : pas une autre équipe');
await assert.rejects(unset(P.lecteur, J.pro), NO);
await unset(P.coachU14, J.mineure);
await unset(RE, J.pro);
await unset(RE, J.pro);   // déjà levé : sans erreur
assert.deepEqual(await seen(P.admin), [J.mixte, J.sans, J.n2], 'statuts levés');

/* Fiche supprimée : son statut part avec elle. */
await q(`delete from public.players where id = ${J.sans}`);
assert.deepEqual(await seen(P.admin), [J.mixte, J.n2]);

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v81_retour.sql'));
await db.exec(sqlFile('lmfc_v81_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
await db.exec(sqlFile('lmfc_v81.sql'));
console.log('v81-sql : OK (qui pose le statut, date, lecture, aucune écriture directe, règles lecteur, retour)');
