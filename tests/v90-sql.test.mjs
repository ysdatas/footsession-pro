/* lmfc_v90.sql (suivi des blessures : dates seulement) et son retour arrière, sur les
   migrations réelles (full-db.mjs) :
     - joueur déjà blessé : sa blessure en cours au passage de la migration ;
     - le statut tient la blessure en cours : posé (ouverte), date changée (suivie),
       levé (fermée au jour même) ; posé et levé le même jour : rien ne reste ;
     - antécédents : ajout et correction (fin obligatoire, jamais future, sans
       chevauchement), retrait ; la blessure en cours ne se touche pas à la main ;
       même staff que le statut ; jamais le lecteur ni le joueur ;
     - liste : durée en jours et séances notées « Blessé » sur la période ;
     - lecture comme le statut ; aucune écriture directe ; trois règles lecteur ;
     - rejouable, témoin fermé à anon, retour à l'identique.
   Lancement : node tests/v90-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v90-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v89.sql' });
assert.equal(rest[0], 'lmfc_v90.sql', 'v90 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const rows = async (s, p) => (await q(s, p)).rows;
const DAY = `(now() at time zone 'Europe/Paris')::date`;
const day = async (n) => (await rows(`select (${DAY} + $1::int)::text d`, [n]))[0].d;
const RE = '00000000-0000-0000-0000-000000000030';
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now());
update public.profiles set club_id = 1, role = 'reathle' where id = '${RE}';
`);
const set = (uid, player, n = 0) => as(uid, () => q(`select public.player_set_blesse($1, ${DAY} + $2::int)`, [player, n]));
const unset = (uid, player) => as(uid, () => q(`select public.player_unset_blesse($1)`, [player]));
const save = (uid, player, id, a, b) => as(uid, async () => Number((await rows(`select public.player_blessure_save($1, $2, ${DAY} + $3::int, ${DAY} + $4::int) id`, [player, id, a, b]))[0].id));
const del = (uid, id) => as(uid, () => q(`select public.player_blessure_delete($1)`, [id]));
const list = (uid, player) => as(uid, async () => (await rows(`select id, debut::text, fin::text, jours, seances from public.player_blessures_list($1)`, [player]))
  .map(r => ({ ...r, id: Number(r.id) })));

// Déjà blessé avant la migration.
await set(RE, J.mixte, -5);
const before = await catalog(db);
await db.exec(sqlFile('lmfc_v90.sql'));
await db.exec(sqlFile('lmfc_v90.sql'));   // rejouable

await assert.rejects(as(null, () => q(`select * from public.player_blessures_list(${J.pro})`)), /permission denied/, 'témoin fermé à anon');
assert.deepEqual((await list(RE, J.mixte)).map(({ debut, fin }) => [debut, fin]), [[await day(-5), null]], 'déjà blessé : blessure en cours reprise');

/* Le statut tient la blessure en cours. */
const s1 = Number((await rows(`insert into public.sessions (club_id, titre, date_seance, heure, team_id) values (1, 'A', ${DAY} - 8, '10:00', ${T.pro}) returning id`))[0].id);
const s2 = Number((await rows(`insert into public.sessions (club_id, titre, date_seance, heure, team_id) values (1, 'B', ${DAY} - 3, '10:00', ${T.pro}) returning id`))[0].id);
await rows(`insert into public.sessions (club_id, titre, date_seance, heure, team_id) values (1, 'C', ${DAY} - 20, '10:00', ${T.pro})`);
await set(P.coachPro, J.pro, -10);
let l = await list(P.coachPro, J.pro);
assert.deepEqual(l.map(({ debut, fin, jours, seances }) => [debut, fin, jours, seances]), [[await day(-10), null, 10, 2]], 'posé : en cours, 10 jours, 2 séances « Blessé »');
await set(P.coachPro, J.pro, -4);
l = await list(P.coachPro, J.pro);
assert.deepEqual(l.map(({ debut, seances }) => [debut, seances]), [[await day(-4), 1]], 'date changée : la blessure suit');
await unset(RE, J.pro);
l = await list(P.admin, J.pro);
assert.deepEqual(l.map(({ debut, fin, jours }) => [debut, fin, jours]), [[await day(-4), await day(0), 4]], 'levé : fermée au jour même');
assert.equal(l[0].seances, 1, 'la séance passée garde « Blessé »');
await set(RE, J.n2, 0);
await unset(RE, J.n2);
assert.deepEqual(await list(RE, J.n2), [], 'posé et levé le même jour : rien ne reste');

/* Antécédents. */
const NO = /Vous ne pouvez pas modifier les blessures de ce joueur/;
const old = await save(RE, J.pro, null, -60, -40);
assert.equal((await list(RE, J.pro)).length, 2, 'antécédent ajouté');
await save(P.coachPro, J.pro, old, -70, -45);
assert.deepEqual((await list(RE, J.pro)).find(x => x.id === old) && [(await list(RE, J.pro)).find(x => x.id === old).debut], [await day(-70)], 'antécédent corrigé');
await assert.rejects(save(RE, J.pro, null, -50, -30), /chevauchent/, 'chevauchement refusé');
await assert.rejects(save(RE, J.pro, null, -30, 2), /dans le futur/, 'fin future refusée');
await assert.rejects(save(RE, J.pro, null, -20, -25), /après le début/, 'fin avant le début refusée');
await assert.rejects(save(P.coachPro, J.mineure, null, -60, -40), NO, 'coach : pas une autre équipe');
await assert.rejects(save(P.lecteur, J.pro, null, -90, -80), NO, 'lecteur : non');
await assert.rejects(save(P.joueurPro, J.pro, null, -90, -80), NO, 'joueur : non');
await assert.rejects(save(P.adminB, J.pro, null, -90, -80), NO, 'autre club : non');
const open = (await list(RE, J.mixte))[0].id;
await assert.rejects(save(RE, J.mixte, open, -9, -2), /en cours/, 'la blessure en cours ne se corrige pas à la main');
await assert.rejects(del(RE, open), /Vous ne pouvez pas retirer/, 'ni ne se retire');
await assert.rejects(del(P.coachU14, old), /Vous ne pouvez pas retirer/, 'coach d’une autre équipe : non');
await del(P.coachPro, old);
assert.equal((await list(RE, J.pro)).length, 1, 'antécédent retiré');

/* Statut posé par-dessus un antécédent saisi à la main : l'antécédent s'arrête là. */
const before2 = await save(RE, J.n2, null, -15, -5);
await set(RE, J.n2, -8);
assert.deepEqual((await list(RE, J.n2)).map(({ id, debut, fin }) => [id === before2, debut, fin]),
  [[false, await day(-8), null], [true, await day(-15), await day(-8)]], 'antécédent arrêté au début de la blessure en cours');

/* Lecture. */
const seen = (uid) => as(uid, async () => (await rows(`select distinct player_id from public.player_blessures order by 1`)).map(r => Number(r.player_id)));
assert.deepEqual(await seen(P.admin), [J.pro, J.mixte, J.n2], 'admin : tout le club');
assert.deepEqual(await seen(P.coachPro), [J.pro], 'coach : ses joueurs');
assert.deepEqual(await seen(P.lecteur), [], 'lecteur : rien');
assert.deepEqual(await seen(P.joueurPro), [J.pro], 'joueur : lui-même');
assert.deepEqual(await seen(P.adminB), [], 'autre club : rien');
for (const s of [`insert into public.player_blessures (player_id, club_id, debut) values (${J.sans}, 1, current_date)`,
  'update public.player_blessures set fin = current_date', 'delete from public.player_blessures']) {
  await assert.rejects(as(P.admin, () => q(s)), /permission denied/, `écriture directe refusée : ${s}`);
}
const rules = (await rows(`select policyname from pg_policies where tablename = 'player_blessures' and permissive = 'RESTRICTIVE' order by 1`)).map(r => r.policyname);
assert.deepEqual(rules, ['lecteur_no_delete', 'lecteur_no_insert', 'lecteur_no_update'], 'trois règles lecteur');

/* Fiche supprimée : son historique part avec elle. */
await q(`delete from public.players where id = ${J.n2}`);
assert.deepEqual(await seen(P.admin), [J.pro, J.mixte]);

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v90_retour.sql'));
await db.exec(sqlFile('lmfc_v90_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
await db.exec(sqlFile('lmfc_v90.sql'));
console.log('v90-sql : OK (reprise, statut et blessure en cours, antécédents, séances, lecture, règles lecteur, retour)');
