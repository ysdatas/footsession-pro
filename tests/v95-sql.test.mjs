/* lmfc_v95.sql : perte de balle, origine du centre, pas de pressing sur une
   récupération, modification groupée vérifiée une fois (SECURITY DEFINER),
   sur toutes les migrations réelles (full-db.mjs), RLS active.
   - perte : type de perte propre à l'action ; origine propre au centre ;
   - récupération : pressing refusé (et effacé à la migration) ;
   - bulk_update_sequence_codes : 40 séquences d'un coup, mêmes refus qu'avant
     (lecteur, joueur, coach sans droit, autre club, séquence introuvable),
     tout ou rien ; undo_sequence_changes : le joueur ne défait rien ;
   - témoin fermé à anon ; rejouable ; retour arrière refusé tant qu'une
     perte est codée, puis rend les fonctions de lmfc_v49.sql.
   Lancement : PGlite relié en node_modules (CLAUDE.md, « Tests »). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, P, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v95-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db } = await fullDb(pg, { until: 'lmfc_v94.sql' });
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (uid, s) => (await as(uid, () => q(s))).rows[0];
const fails = async (uid, s, re, msg) => assert.rejects(as(uid, () => q(s)), re, msg);
const J$ = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`;
const code = async (id) => (await q(`select * from public.sequence_codes where sequence_id = $1`, [id])).rows[0];

// Avant v95 : une récupération codée sous pression (effacée par la migration).
await db.exec(`
insert into public.player_videos (id, club_id, player_id, titre, storage_path) overriding system value values
  (301, 1, ${J.pro}, 'Match A', 'r2/1/a.mp4'), (302, 2, ${J.autre}, 'Autre', 'r2/2/b.mp4'), (303, 1, ${J.mineure}, 'U14', 'r2/1/c.mp4');
insert into public.video_sequences (id, club_id, player_id, video_id, label, start_sec, end_sec) overriding system value values
  (401, 1, ${J.pro}, 301, 'Récup', 10, 20), (402, 2, ${J.autre}, 302, 'Autre club', 1, 2), (403, 1, ${J.mineure}, 303, 'U14', 1, 2);
insert into public.sequence_codes (sequence_id, player_id, club_id, action, pression) values (401, ${J.pro}, 1, 'recuperation', true);`);

await db.exec(sqlFile('lmfc_v95.sql'));
await db.exec(sqlFile('lmfc_v95.sql'));   // rejouable
assert.equal((await code(401)).pression, null, 'pressing effacé des récupérations');

/* ---------- Codage ---------- */
const save = (c) => `select public.save_sequence_code(null, 301, 'S', 50, 58, ${J$(c)}) id`;
const perte = Number((await one(P.coachPro, save({ action: 'perte', categorie: 'passe', pression: true, zone_depart: 'carre', tiers_depart: 2 }))).id);
assert.deepEqual((({ action, categorie, pression }) => ({ action, categorie, pression }))(await code(perte)), { action: 'perte', categorie: 'passe', pression: true });
await fails(P.coachPro, save({ action: 'perte', categorie: 'tendu' }), /categorie_check/, 'type de centre sur une perte');
await fails(P.coachPro, save({ action: 'perte', resultat: 'ok' }), /resultat_check/, 'pas de résultat pour une perte');
await fails(P.coachPro, save({ action: 'recuperation', pression: false }), /champs_check/, 'pas de pressing sur une récupération');
const corner = Number((await one(P.coachPro, save({ action: 'centre', origine: 'corner', couloir: 'droit', x1: 0.5, y1: 0.5 }))).id);
assert.equal((await code(corner)).origine, 'corner');
await fails(P.coachPro, save({ action: 'passe', origine: 'corner' }), /champs_check/, 'origine propre au centre');
await fails(P.coachPro, save({ action: 'centre', origine: 'touche' }), /origine_check/);

/* ---------- Groupe : 40 séquences d'un coup ---------- */
await db.exec(`insert into public.video_sequences (id, club_id, player_id, video_id, label, start_sec, end_sec) overriding system value
  select 500 + i, 1, ${J.pro}, 301, 'Capsule ' || i, i * 10, i * 10 + 5 from generate_series(1, 40) i;`);
const many = Array.from({ length: 40 }, (_, i) => 501 + i);
const bulk = (ids, set, add = null, del = null) => `select public.bulk_update_sequence_codes(array[${ids}]::bigint[], ${J$(set)},
  ${add ? `array[${add.map(t => `'${t}'`)}]` : 'null'}, ${del ? `array[${del.map(t => `'${t}'`)}]` : 'null'}) r`;
const ch = (await one(P.coachPro, bulk(many, { periode: 2, ligne: 4, nb_attaquants: 2 }, ['1re MT']))).r;
assert.equal(ch.length, 40, '40 séquences modifiées');
const got = (await q(`select count(*)::int n from public.sequence_codes where sequence_id between 501 and 540 and periode = 2 and ligne = 4
  and nb_attaquants = 2 and tags = '{1re MT}'`)).rows[0].n;
assert.equal(got, 40);
assert.equal((await q(`select prosecdef from pg_proc where proname = 'bulk_update_sequence_codes'`)).rows[0].prosecdef, true);

// Mêmes refus qu'avant, et rien d'écrit.
const before = JSON.stringify((await q(`select sequence_id, periode, tags from public.sequence_codes order by 1`)).rows);
await fails(P.lecteur, bulk([501], { periode: 1 }), /introuvable/, 'le lecteur ne modifie pas en groupe');
await fails(P.joueurPro, bulk([501], { periode: 1 }), /introuvable/, 'le joueur non plus');
await fails(P.coachU14, bulk([501], { periode: 1 }), /introuvable/, 'coach sans droit sur ce joueur');
await fails(P.coachPro, bulk([501, 402], { periode: 1 }), /1 séquence\(s\) sur 2/, 'séquence d\'un autre club : tout refusé');
await fails(P.coachPro, bulk([501, 403], { periode: 1 }), /1 séquence\(s\) sur 2/, 'joueur d\'une autre équipe : tout refusé');
await fails(P.coachPro, bulk([501, 99999], { periode: 1 }), /introuvable/);
await fails(P.coachPro, bulk([501], { x1: 5 }), /ne se modifie pas en groupe/);
await fails(P.coachPro, bulk([perte, 501], { direction: 'verticale' }), new RegExp(`Séquence ${perte} : valeur incompatible`));
await fails(P.coachPro, bulk([401], { pression: true }), /valeur incompatible/, 'pressing refusé sur une récupération, même en groupe');
assert.equal(JSON.stringify((await q(`select sequence_id, periode, tags from public.sequence_codes order by 1`)).rows), before, 'rien n\'a bougé');
// L'action ne se pose que sur un clip pas codé ; le codage est horodaté au nom du compte.
await as(P.coachPro, () => q(bulk([perte, 501], { action: 'tir' })));
assert.deepEqual([(await code(perte)).action, (await code(501)).action], ['perte', 'tir']);
assert.equal((await code(501)).updated_by, P.coachPro);

/* ---------- Défaire ---------- */
assert.deepEqual((await one(P.joueurPro, `select public.undo_sequence_changes(${J$(ch)}) r`)).r, { restored: 0, kept: 40 }, 'le joueur ne défait rien');
await as(P.coachPro, () => q(`select public.save_sequence_code(502, 301, null, null, null, '{"periode": 1}'::jsonb)`));
assert.deepEqual((await one(P.coachPro, `select public.undo_sequence_changes(${J$(ch)}) r`)).r, { restored: 39, kept: 1 }, '502 modifiée depuis : gardée');
assert.deepEqual([(await code(503)).periode, (await code(503)).tags, (await code(502)).periode, (await code(502)).tags], [null, [], 1, []]);

/* ---------- Témoin, retour arrière ---------- */
await fails(null, `select public.analyse_v95_ok()`, /permission denied/);
assert.equal((await one(P.coachPro, `select public.analyse_v95_ok() ok`)).ok, true);
await assert.rejects(db.exec(sqlFile('lmfc_v95_retour.sql')), /Retour arrière refusé/);
await db.exec('rollback');
await db.exec(`delete from public.sequence_codes where action = 'perte' or origine is not null`);
await db.exec(sqlFile('lmfc_v95_retour.sql'));
assert.equal((await q(`select prosecdef from pg_proc where proname = 'bulk_update_sequence_codes'`)).rows[0].prosecdef, false, 'version de lmfc_v49.sql');
assert.equal((await one(P.coachPro, bulk([501], { periode: 2 }))).r.length, 1, 'le groupe marche encore après le retour arrière');
await fails(P.coachPro, save({ action: 'perte' }), /action_check/);
await db.exec(sqlFile('lmfc_v95.sql'));   // et se repasse
console.log('v95-sql : OK');
