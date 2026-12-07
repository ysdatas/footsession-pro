/* lmfc_v83.sql (téléchargement des matchs par les joueurs, l'administrateur décide)
   et son retour arrière, sur les migrations réelles (full-db.mjs) :
     - players.telecharge_matchs faux par défaut ; seul l'administrateur le change
       (set_match_download, et même un UPDATE direct permis par la RLS est refusé) ;
     - set_match_download : joueurs de son club seulement ;
     - video_download_paths : staff comme avant ; joueur : ses vidéos hors match,
       celles de ses matchs seulement s'il est coché ; rien d'un autre joueur ;
     - témoin fermé à anon ; rejouable ; le retour rend l'état d'avant à l'identique.
   Lancement : node tests/v83-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v83-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db } = await fullDb(pg, { until: 'lmfc_v79.sql' });   // indépendante de lmfc_v80 à v82
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const MATCH = 'r2/1/1/1700000001.mp4', PERSO = 'r2/1/1/1700000002.mp4', AUTRE = 'r2/1/4/1700000003.mp4';
await db.exec(`
insert into public.matches (club_id, created_by, team_id, date_match, adversaire) values (1, '${P.coachPro}', ${T.pro}, current_date - 1, 'LENS');
insert into public.player_videos (club_id, player_id, titre, storage_path, match_id) values
  (1, ${J.pro}, 'LENS', '${MATCH}', 1), (1, ${J.pro}, 'Ton placement', '${PERSO}', null), (1, ${J.mineure}, 'LENS', '${AUTRE}', 1);
`);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v83.sql'));
await db.exec(sqlFile('lmfc_v83.sql'));   // rejouable

const paths = (uid, list) => as(uid, async () => [...(await one('select public.video_download_paths($1) p', [list])).p].sort());
const flag = async (id) => (await one('select telecharge_matchs f from public.players where id = $1', [id])).f;
const set = (uid, ids, on) => as(uid, async () => (await one('select public.set_match_download($1, $2) n', [ids, on])).n);

/* Témoin fermé à anon. */
await assert.rejects(as(null, () => q('select public.video_download_paths($1)', [[MATCH]])), /permission denied/, 'témoin fermé à anon');

/* Par défaut : le joueur regarde son match sans le télécharger ; ses autres vidéos, oui. */
assert.equal(await flag(J.pro), false);
assert.deepEqual(await paths(P.joueurPro, [MATCH, PERSO, AUTRE]), [PERSO], 'hors match seulement, rien d’un autre joueur');
assert.deepEqual(await paths(P.coachPro, [MATCH, PERSO, AUTRE]), [MATCH, PERSO, AUTRE].sort(), 'staff : comme avant (la RLS filtre dans le Worker)');
assert.deepEqual(await paths(P.lecteur, [MATCH]), [MATCH], 'lecteur : comme avant');
assert.deepEqual(await paths(P.sansClub, [MATCH]), [MATCH], 'compte staff sans club : le Worker ne signe que ce que la RLS lui montre');

/* Seul l'administrateur décide. */
for (const who of [P.coachPro, P.prepaPro, P.lecteur, P.joueurPro]) {
  await assert.rejects(set(who, [J.pro], true), /administrateur/, `set_match_download refusé (${who})`);
}
await assert.rejects(as(P.coachPro, () => q('update public.players set telecharge_matchs = true where id = $1', [J.pro])),
  /administrateur/, 'UPDATE direct du coach refusé');
// Le joueur : la RLS ne lui laisse aucune ligne à modifier, ou le déclencheur refuse.
await as(P.joueurPro, () => q('update public.players set telecharge_matchs = true where id = $1', [J.pro])).catch(e => assert.match(e.message, /administrateur/));
assert.equal(await flag(J.pro), false, 'le joueur ne se l’accorde pas');
// Un coach modifie toujours la fiche sans toucher au droit.
await as(P.coachPro, () => q(`update public.players set prenom = 'Paulo' where id = $1`, [J.pro]));
assert.equal((await one('select prenom from public.players where id = $1', [J.pro])).prenom, 'Paulo');

assert.equal(await set(P.admin, [J.pro, J.autre], true), 1, 'joueur d’un autre club ignoré');
assert.equal(await flag(J.pro), true);
assert.equal(await flag(J.autre), false);
assert.equal(await set(P.adminB, [J.pro], false), 0, 'l’admin d’un autre club ne change rien');
assert.equal(await flag(J.pro), true);
assert.deepEqual(await paths(P.joueurPro, [MATCH, PERSO, AUTRE]), [MATCH, PERSO].sort(), 'coché : son match aussi');
assert.equal(await set(P.admin, [J.pro], true), 0, 'déjà coché : rien à changer');
assert.equal(await set(P.admin, [J.pro], false), 1);
assert.deepEqual(await paths(P.joueurPro, [MATCH]), [], 'décoché : plus de téléchargement du match');

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v83_retour.sql'));
await db.exec(sqlFile('lmfc_v83_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
console.log('v83-sql : OK (droit de l’administrateur, téléchargement du joueur, staff inchangé, retour)');
