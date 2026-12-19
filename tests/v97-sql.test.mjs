/* lmfc_v97.sql : chrono du match posé sur la vidéo, sur toutes les migrations
   réelles (full-db.mjs), RLS active.
   - set_video_chrono écrit sur toutes les lignes du même fichier, pas ailleurs ;
   - forme vérifiée et nettoyée (ordre des repères, buts triés, noms rognés) ;
   - refusé au lecteur, au joueur, au coach d'une autre équipe ;
   - le joueur lit le chrono de sa vidéo ; témoin fermé à anon ; retour arrière.
   Lancement : PGlite relié en node_modules (CLAUDE.md, « Tests »). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, P, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v97-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db } = await fullDb(pg, { until: 'lmfc_v96.sql' });
await seed(db);
await db.exec(sqlFile('lmfc_v97.sql'));
await db.exec(sqlFile('lmfc_v97.sql'));   // rejouable
const as = actor(db), q = (s, p) => db.query(s, p);
const rows = async (uid, s) => (await as(uid, () => q(s))).rows;
const fails = async (uid, s, re, msg) => assert.rejects(as(uid, () => q(s)), re, msg);

// Un match filmé : une ligne par joueur sur le même fichier (501, 502), une autre vidéo (503).
await db.exec(`
insert into public.player_videos (id, club_id, player_id, titre, storage_path) overriding system value values
  (501, 1, ${J.pro}, 'Match A', 'r2/1/a.mp4'), (502, 1, ${J.mixte}, 'Match A', 'r2/1/a.mp4'), (503, 1, ${J.pro}, 'Match B', 'r2/1/b.mp4');`);
const chrono = async (id) => (await q(`select chrono from public.player_videos where id = $1`, [id])).rows[0].chrono;
const set = (who, id, c) => rows(who, `select public.set_video_chrono(${id}, '${JSON.stringify(c)}'::jsonb) n`);

const n = (await set(P.coachPro, 501, { d1: 12.345, f1: 2800, d2: 3700, f2: 6500, buts: [{ t: 4000, pour: false }, { t: 900, pour: true }],
  eq: '  LMFC  ', adv: 'Stade Briochin', dom: true, x: 'ignoré' }))[0].n;
assert.equal(n, 2, 'les deux lignes du même fichier');
const want = { d1: 12.35, f1: 2800, d2: 3700, f2: 6500, buts: [{ t: 900, pour: true }, { t: 4000, pour: false }], eq: 'LMFC', adv: 'Stade Briochin', dom: true };
assert.deepEqual(await chrono(501), want, 'nettoyé : arrondi, buts triés, noms rognés, clé inconnue retirée');
assert.deepEqual(await chrono(502), want, 'même fichier, même chrono');
assert.equal(await chrono(503), null, 'autre vidéo intacte');

// Repères partiels : permis ; désordre, valeurs folles : refusés.
await set(P.coachPro, 503, { d2: 10 });
assert.deepEqual(await chrono(503), { d2: 10 });
await assert.rejects(set(P.coachPro, 503, { d1: 100, f1: 50 }), /désordre/);
await assert.rejects(set(P.coachPro, 503, { d1: -1 }), /hors de la vidéo/);
await assert.rejects(set(P.coachPro, 503, { buts: [{ t: 5, pour: 'oui' }] }), /but mal formé/);
await assert.rejects(set(P.coachPro, 503, { d1: '10' }), /nombre/);
assert.deepEqual(await chrono(503), { d2: 10 }, 'un refus ne change rien');
await set(P.coachPro, 503, {});
assert.equal(await chrono(503), null, 'objet vide : chrono retiré');

// Droits.
await fails(P.lecteur, `select public.set_video_chrono(501, '{"d1": 1}'::jsonb)`, /refusée|permission/, 'lecteur refusé');
await fails(P.joueurPro, `select public.set_video_chrono(501, '{"d1": 1}'::jsonb)`, /refusée|permission/, 'joueur refusé');
await fails(P.coachU14, `select public.set_video_chrono(501, '{"d1": 1}'::jsonb)`, /refusée/, 'coach d\'une autre équipe refusé');
await fails(P.adminB, `select public.set_video_chrono(501, '{"d1": 1}'::jsonb)`, /refusée/, 'autre club refusé');
await fails(null, `select public.set_video_chrono(501, '{"d1": 1}'::jsonb)`, /permission denied/, 'anon refusé');
assert.equal((await chrono(501)).d1, 12.35, 'rien n\'a changé');
await fails(P.coachPro, `update public.player_videos set chrono = '[1]'::jsonb where id = 503`, /chrono_obj/, 'un tableau n\'est pas un chrono');

// Le joueur lit le chrono de sa vidéo.
assert.deepEqual((await rows(P.joueurPro, `select chrono from public.player_videos where id = 501`))[0]?.chrono, want);

/* ---------- Témoin, retour arrière ---------- */
await fails(null, `select public.analyse_v97_ok()`, /permission denied/);
assert.equal((await rows(P.coachPro, `select public.analyse_v97_ok() ok`))[0].ok, true);
await db.exec(sqlFile('lmfc_v97_retour.sql'));
assert.equal((await q(`select count(*)::int n from information_schema.columns where table_name = 'player_videos' and column_name = 'chrono'`)).rows[0].n, 0);
assert.equal((await q(`select count(*)::int n from pg_proc where proname in ('set_video_chrono', 'video_chrono_clean', 'analyse_v97_ok')`)).rows[0].n, 0);
await db.exec(sqlFile('lmfc_v97.sql'));
console.log('v97-sql : OK');
