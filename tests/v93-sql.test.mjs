/* lmfc_v93.sql (étape de réathlé sur la blessure en cours) et son retour arrière,
   sur les migrations réelles (full-db.mjs) :
     - blessure ouverte en « soins » ; l'étape change sur la blessure en cours
       seulement, même staff que le statut ; jamais le lecteur ni le joueur ;
       refusée sans blessure en cours ou pour une étape inconnue ;
     - la blessure terminée garde sa dernière étape ; une nouvelle repart en « soins » ;
     - player_blessures_list() rend l'étape ; témoin fermé à anon ;
     - video_watch_detail() : séquences vues et commencées (ouvertes, pas vues) ;
     - rejouable, retour à l'identique.
   Lancement : node tests/v93-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v93-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v92.sql' });
assert.equal(rest[0], 'lmfc_v93.sql', 'v93 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const rows = async (s, p) => (await q(s, p)).rows;
const DAY = `(now() at time zone 'Europe/Paris')::date`;
const set = (uid, player, n = 0) => as(uid, () => q(`select public.player_set_blesse($1, ${DAY} + $2::int)`, [player, n]));
const unset = (uid, player) => as(uid, () => q(`select public.player_unset_blesse($1)`, [player]));
const etape = (uid, player, e) => as(uid, () => q(`select public.player_blessure_etape($1, $2)`, [player, e]));
const list = (uid, player) => as(uid, async () => (await rows(`select fin::text, etape from public.player_blessures_list($1)`, [player])));

const before = await catalog(db);
await set(P.admin, J.pro, -10);   // blessure ouverte avant la migration
await db.exec(sqlFile('lmfc_v93.sql'));
await db.exec(sqlFile('lmfc_v93.sql'));   // rejouable

await assert.rejects(as(null, () => q(`select public.player_blessure_etape(${J.pro}, 'salle')`)), /permission denied/, 'témoin fermé à anon');
assert.deepEqual(await list(P.admin, J.pro), [{ fin: null, etape: 'soins' }], 'blessure déjà ouverte : « soins »');

const NO = /Vous ne pouvez pas changer l’étape/;
await etape(P.coachPro, J.pro, 'salle');
assert.equal((await list(P.admin, J.pro))[0].etape, 'salle', 'coach de son équipe : oui');
await assert.rejects(etape(P.coachU14, J.pro, 'terrain'), NO, 'coach d’une autre équipe : non');
await assert.rejects(etape(P.lecteur, J.pro, 'terrain'), NO, 'lecteur : non');
await assert.rejects(etape(P.joueurPro, J.pro, 'terrain'), NO, 'joueur : non');
await assert.rejects(etape(P.adminB, J.pro, 'terrain'), NO, 'autre club : non');
await assert.rejects(etape(P.admin, J.pro, 'plage'), /Étape inconnue/, 'étape inconnue refusée');
await assert.rejects(etape(P.admin, J.n2, 'salle'), /pas noté blessé/, 'sans blessure en cours : refusé');
await assert.rejects(as(P.admin, () => q(`update public.player_blessures set etape = 'reprise'`)), /permission denied/, 'écriture directe refusée');

await etape(P.admin, J.pro, 'reprise');
await unset(P.admin, J.pro);
assert.deepEqual(await list(P.admin, J.pro), [{ fin: (await rows(`select ${DAY}::text d`))[0].d, etape: 'reprise' }], 'terminée : garde sa dernière étape');
await q(`update public.player_blessures set fin = fin - 3, debut = debut - 3 where player_id = ${J.pro}`);   // reprise il y a 3 jours
await set(P.admin, J.pro, -1);
assert.deepEqual((await list(P.admin, J.pro)).map(r => r.etape), ['soins', 'reprise'], 'nouvelle blessure : repart en « soins », l’ancienne reste');

/* Suivi vidéo : séquences commencées (ouvertes, pas vues) à côté des vues. */
await db.exec(`
insert into public.player_videos (id, club_id, player_id, titre, storage_path, duree_sec) overriding system value values
  (701, 1, ${J.pro}, 'Placement', 'r2/1/1/1700000009.mp4', 100);
insert into public.video_sequences (id, club_id, player_id, video_id, label, start_sec, end_sec) overriding system value values
  (801, 1, ${J.pro}, 701, 'A', 0, 10), (802, 1, ${J.pro}, 701, 'B', 20, 30), (803, 1, ${J.pro}, 701, 'C', 40, 50);
insert into public.video_views (video_id, player_id, sequence_id, watched_seconds, completed) values
  (701, ${J.pro}, 801, 1, false), (701, ${J.pro}, 802, 10, true), (701, ${J.pro}, 802, 0, false);
`);
const vd = (await as(P.coachPro, () => q('select * from public.video_watch_detail($1)', [J.pro]))).rows.find(r => Number(r.video_id) === 701);
assert.deepEqual([vd.sequences, vd.sequences_vues, vd.sequences_commencees], [3, 1, 1], '3 séquences : 1 vue, 1 commencée, 1 à voir');
assert.equal(vd.lectures, 3, 'trois ouvertures');

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v93_retour.sql'));
await db.exec(sqlFile('lmfc_v93_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
console.log('v93-sql : OK (étape sur la blessure en cours, droits, historique, liste, retour)');
