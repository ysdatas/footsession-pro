/* lmfc_v91.sql (masquer une vidéo au joueur) et son retour arrière, sur les
   migrations réelles (full-db.mjs) :
     - masquée : le joueur ne la lit plus, ni ses séquences ; my_matches() ne la
       propose plus ; le staff la voit toujours ; démasquée : elle revient ;
     - qui masque : le staff vidéo qui modifie ce joueur ; jamais le lecteur, le
       joueur, un coach d'une autre équipe, un autre club ;
     - une ligne par joueur : la vidéo du match reste aux autres joueurs ;
     - rejouable, témoin fermé à anon, retour à l'identique.
   Lancement : node tests/v91-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v91-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v90.sql' });
assert.equal(rest[0], 'lmfc_v91.sql', 'v91 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
await db.exec(`
insert into public.matches (id, club_id, created_by, team_id, date_match, adversaire, acces_joueurs) overriding system value values
  (901, 1, '${P.coachPro}', ${T.pro}, current_date - 1, 'LENS', 'equipe');
insert into public.player_videos (id, club_id, player_id, titre, storage_path, match_id) overriding system value values
  (501, 1, ${J.pro}, 'LENS', 'r2/1/1/1700000001.mp4', 901), (502, 1, ${J.pro}, 'Placement', 'r2/1/1/1700000002.mp4', null),
  (503, 1, ${J.mineure}, 'U14', 'r2/1/4/1700000003.mp4', null);
insert into public.video_sequences (id, club_id, player_id, video_id, label, start_sec, end_sec) overriding system value values
  (601, 1, ${J.pro}, 501, 'Capsule 1', 10, 20), (602, 1, ${J.pro}, 502, 'Placement 1', 0, 10);
`);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v91.sql'));
await db.exec(sqlFile('lmfc_v91.sql'));   // rejouable

await assert.rejects(as(null, () => q('select public.player_video_set_masque(501, true)')), /permission denied/, 'témoin fermé à anon');
const seen = (uid) => as(uid, async () => ({
  videos: (await q('select id from public.player_videos order by id')).rows.map(r => Number(r.id)),
  seqs: (await q('select id from public.video_sequences order by id')).rows.map(r => Number(r.id)) }));
const mask = (uid, id, on) => as(uid, async () => (await one('select public.player_video_set_masque($1, $2) r', [id, on])).r);
const myMatch = async () => (await as(P.joueurPro, () => one('select video_id from public.my_matches() where id = 901'))).video_id;

assert.deepEqual(await seen(P.joueurPro), { videos: [501, 502], seqs: [601, 602] }, 'avant : tout');
assert.equal(Number(await myMatch()), 501);
assert.equal(await mask(P.coachPro, 501, true), true);
assert.deepEqual(await seen(P.joueurPro), { videos: [502], seqs: [602] }, 'masquée : ni la vidéo ni ses séquences');
assert.equal(await myMatch(), null, 'Mes matchs : plus de vidéo');
assert.deepEqual((await seen(P.coachPro)).videos, [501, 502], 'le staff la voit toujours');
assert.equal((await as(P.coachPro, () => one('select masque from public.player_videos where id = 501'))).masque, true, 'avec la mention');
assert.equal(await mask(P.admin, 501, false), false);
assert.deepEqual(await seen(P.joueurPro), { videos: [501, 502], seqs: [601, 602] }, 'démasquée : elle revient');

const NO = /Vous ne pouvez pas masquer cette vidéo/;
await assert.rejects(mask(P.coachU14, 501, true), NO, 'coach d’une autre équipe : non');
await assert.rejects(mask(P.lecteur, 501, true), NO, 'lecteur : non');
await assert.rejects(mask(P.joueurPro, 501, true), NO, 'joueur : non');
await assert.rejects(mask(P.prepaPro, 501, true), NO, 'prépa (pas staff vidéo) : non');
await assert.rejects(mask(P.adminB, 501, true), NO, 'autre club : non');
assert.equal(await mask(P.coachU14, 503, true), true, 'coach U14 : son joueur');
assert.deepEqual((await seen(P.joueurU14)).videos, [], 'joueur U14 : masquée');
await assert.rejects(as(P.joueurPro, () => q('update public.player_videos set masque = false where id = 503')).then(async () => {
  if ((await one('select masque from public.player_videos where id = 503')).masque !== true) throw new Error('changée');
  throw new Error('sans effet');
}), /sans effet|permission denied/, 'le joueur ne démasque pas lui-même');

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v91_retour.sql'));
await db.exec(sqlFile('lmfc_v91_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
assert.deepEqual((await seen(P.joueurU14)).videos, [503], 'retour : les vidéos masquées reviennent');
await db.exec(sqlFile('lmfc_v91.sql'));
console.log('v91-sql : OK (masquée au joueur, séquences, Mes matchs, qui masque, retour)');
