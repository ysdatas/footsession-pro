/* lmfc_v85.sql (banque d'exercices de réathlé) et son retour arrière, sur les
   migrations réelles (full-db.mjs) :
     - lecture : admin et réathlés du club ; jamais coach, lecteur, joueur, autre club, anon ;
     - écriture : le réathlé ses exercices, l'admin tous ; club et auteur gardés ;
       listes nettoyées ; photo du dossier du club seulement ;
     - tags de chacun : invisibles des autres, renommer et fusionner ;
     - photos : stockage « rehab-media », lues par le club, envoyées par admin et réathlés ;
     - séances : blocs avec exercise_id et image_path, recopiés pour le joueur ;
       exercice supprimé : le lien tombe, la séance garde sa photo ;
     - corbeille : exercice et tags restaurés ; trois règles lecteur ;
     - le retour rend l'état d'avant à l'identique.
   Lancement : node tests/v85-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v85-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v84.sql' });
assert.equal(rest[0], 'lmfc_v85.sql', 'v85 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const RE = '00000000-0000-0000-0000-000000000030', RE2 = '00000000-0000-0000-0000-000000000031';
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now()), ('${RE2}', 'reathle2@test.fr', now());
update public.profiles set club_id = 1, role = 'reathle' where id in ('${RE}', '${RE2}');
`);
const tomorrow = (await one(`select ((now() at time zone 'Europe/Paris')::date + 1)::text d`)).d;

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v85.sql'));
await db.exec(sqlFile('lmfc_v85.sql'));   // rejouable

const RLS = /row-level security|42501|permission denied/;
const add = (uid, row) => as(uid, async () => Number((await one(`insert into public.rehab_exercises (club_id, nom, categorie, materiel, muscles, consignes, image_path)
  values (1, $1, $2, $3, $4, $5, $6) returning id`, [row.nom, row.categorie ?? null, row.materiel ?? [], row.muscles ?? [], row.consignes ?? null, row.image_path ?? null])).id));
const names = (uid) => as(uid, async () => (await q(`select nom from public.rehab_exercises order by id`)).rows.map(r => r.nom));

/* Témoin. */
await assert.rejects(as(null, () => q(`select public.rehab_tag_rename('a', 'b')`)), /permission denied/, 'témoin fermé à anon');

/* Création : listes nettoyées, photo du club. */
const e1 = await add(RE, { nom: ' Gainage frontal ', categorie: ' Gainage ', materiel: [' Tapis ', 'tapis', '', 'Élastique'], muscles: ['Abdos'], image_path: '1/gainage.jpg' });
assert.deepEqual(await one(`select nom, categorie, materiel, muscles, club_id::int c, created_by from public.rehab_exercises where id = ${e1}`),
  { nom: 'Gainage frontal', categorie: 'Gainage', materiel: ['Tapis', 'Élastique'], muscles: ['Abdos'], c: 1, created_by: RE }, 'nettoyé, club et auteur');
await assert.rejects(add(RE, { nom: 'X', image_path: '2/autre-club.jpg' }), /Photo invalide/, 'photo d’un autre club refusée');
await assert.rejects(add(RE, { nom: 'X', image_path: '1/../x.jpg' }), /Photo invalide/, 'chemin douteux refusé');
const e2 = await add(P.admin, { nom: 'Squat bulgare', materiel: ['Haltères'], muscles: ['Quadriceps', 'Fessiers'] });
const e3 = await add(RE2, { nom: 'Proprioception', categorie: 'Équilibre' });
await assert.rejects(add(P.coachPro, { nom: 'Coach' }), RLS, 'coach : pas d’écriture');
await assert.rejects(add(P.lecteur, { nom: 'Lecteur' }), RLS, 'lecteur : pas d’écriture');
await assert.rejects(add(P.joueurPro, { nom: 'Joueur' }), RLS, 'joueur : pas d’écriture');
await assert.rejects(as(RE, () => q(`insert into public.rehab_exercises (club_id, nom) values (2, 'Autre club')`)), RLS, 'autre club refusé');
await assert.rejects(as(RE, () => q(`insert into public.rehab_exercises (club_id, nom, created_by) values (1, 'Faux auteur', '${RE2}')`)), RLS, 'auteur imposé');

/* Lecture. */
for (const uid of [RE, RE2, P.admin]) assert.deepEqual(await names(uid), ['Gainage frontal', 'Squat bulgare', 'Proprioception'], `lit toute la banque : ${uid}`);
for (const uid of [P.coachPro, P.prepaPro, P.lecteur, P.joueurPro, P.adminB, null]) {
  const r = await as(uid, () => q(`select nom from public.rehab_exercises`)).catch(e => e);
  assert.ok(r instanceof Error ? /permission denied/.test(r.message) : r.rows.length === 0, `ne lit rien : ${uid}`);
}

/* Modification : le réathlé les siens, l'admin tous ; club et auteur gardés. */
assert.equal((await as(RE2, () => q(`update public.rehab_exercises set nom = 'Volé' where id = ${e1}`))).affectedRows, 0, 'réathlé : pas celui d’un autre');
assert.equal((await as(RE, () => q(`update public.rehab_exercises set nom = 'Gainage', club_id = 2, created_by = '${RE2}' where id = ${e1}`))).affectedRows, 1);
assert.deepEqual(await one(`select nom, club_id::int c, created_by from public.rehab_exercises where id = ${e1}`), { nom: 'Gainage', c: 1, created_by: RE });
assert.equal((await as(P.admin, () => q(`update public.rehab_exercises set consignes = 'Dos plat' where id = ${e3}`))).affectedRows, 1, 'admin : tous');

/* Tags de chacun. */
const tag = (uid, ex, label) => as(uid, () => q(`insert into public.rehab_exercise_tags (exercise_id, label) values ($1, $2)`, [ex, label]));
const tags = (uid) => as(uid, async () => (await q(`select exercise_id::int e, label from public.rehab_exercise_tags order by exercise_id, key`)).rows.map(r => `${r.e}:${r.label}`));
await tag(RE, e1, ' Genou '); await tag(RE, e2, 'genou'); await tag(RE, e2, 'Semaine 1');
await tag(RE2, e1, 'Mes favoris');
await assert.rejects(tag(RE, e1, 'GENOU'), /duplicate key|unique/, 'même tag (casse ignorée) refusé sur le même exercice');
assert.deepEqual(await tags(RE), [`${e1}:Genou`, `${e2}:genou`, `${e2}:Semaine 1`], 'les siens');
assert.deepEqual(await tags(RE2), [`${e1}:Mes favoris`], 'jamais ceux des autres');
await assert.rejects(as(RE, () => q(`insert into public.rehab_exercise_tags (user_id, exercise_id, label) values ('${RE2}', ${e1}, 'Pour toi')`)), RLS, 'pas pour un autre');
await assert.rejects(tag(P.coachPro, e1, 'Coach'), RLS, 'coach : exercice invisible');
assert.equal((await as(RE, () => q(`delete from public.rehab_exercise_tags where exercise_id = ${e1}`))).affectedRows, 1, 'retire seulement le sien');
assert.deepEqual(await tags(RE2), [`${e1}:Mes favoris`]);
await tag(RE, e1, 'Genou');
assert.equal((await as(RE, () => one(`select public.rehab_tag_rename('GENOU', 'Genou droit') n`))).n, 2, 'renommé partout');
assert.deepEqual(await tags(RE), [`${e1}:Genou droit`, `${e2}:Genou droit`, `${e2}:Semaine 1`]);
assert.equal((await as(RE, () => one(`select public.rehab_tag_rename('Semaine 1', 'genou droit') n`))).n, 1, 'fusion');
assert.deepEqual(await tags(RE), [`${e1}:Genou droit`, `${e2}:Genou droit`], 'fusionné, sans doublon');
assert.deepEqual(await tags(RE2), [`${e1}:Mes favoris`], 'les tags des autres ne bougent pas');
await assert.rejects(as(RE, () => q(`select public.rehab_tag_rename('Genou droit', '  ')`)), /1 à 40/);

/* Photos. */
const put = (uid, name) => as(uid, () => q(`insert into storage.objects (bucket_id, name) values ('rehab-media', $1)`, [name]));
await put(RE, '1/gainage.jpg');
await put(P.admin, '1/squat.jpg');
await assert.rejects(put(RE, '2/x.jpg'), RLS, 'pas dans le dossier d’un autre club');
await assert.rejects(put(P.coachPro, '1/coach.jpg'), RLS, 'coach : pas d’envoi');
await assert.rejects(put(P.lecteur, '1/lecteur.jpg'), RLS, 'lecteur : pas d’envoi');
const seeMedia = (uid) => as(uid, async () => (await q(`select name from storage.objects where bucket_id = 'rehab-media' order by name`)).rows.map(r => r.name));
for (const uid of [RE, P.coachPro, P.lecteur, P.joueurPro]) assert.deepEqual(await seeMedia(uid), ['1/gainage.jpg', '1/squat.jpg'], `le club lit les photos : ${uid}`);
assert.deepEqual(await seeMedia(P.adminB), [], 'autre club : rien');
assert.equal((await one(`select public::text p from storage.buckets where id = 'rehab-media'`)).p, 'false', 'stockage privé');

/* Séance : blocs pris dans la banque, recopiés pour le joueur. */
const save = (uid, id, data) => as(uid, async () => Number((await one(`select public.rehab_session_save($1, $2::jsonb) id`, [id, JSON.stringify(data)])).id));
const s1 = await save(RE, null, { titre: 'S1', date_seance: tomorrow, players: [J.pro], blocks: [
  { titre: 'Gainage', consignes: 'Dos plat', exercise_id: e1, image_path: '1/gainage.jpg', series: 3 },
  { titre: 'À la main' }] });
assert.deepEqual((await q(`select titre, exercise_id::int e, image_path from public.rehab_blocks where session_id = ${s1} order by ordre`)).rows,
  [{ titre: 'Gainage', e: e1, image_path: '1/gainage.jpg' }, { titre: 'À la main', e: null, image_path: null }], 'exercice et photo gardés');
await assert.rejects(save(RE, s1, { titre: 'S1', date_seance: tomorrow, players: [J.pro], blocks: [{ titre: 'X', image_path: '2/x.jpg' }] }),
  /Photo invalide/, 'photo d’un autre club refusée dans un bloc');
const mine = await as(P.joueurPro, async () => (await one(`select blocks from public.my_rehab_sessions() where id = ${s1}`)).blocks);
assert.deepEqual(mine.map(b => [b.titre, b.image_path]), [['Gainage', '1/gainage.jpg'], ['À la main', null]], 'le joueur voit la photo');
assert.equal(mine[0].exercise_id, undefined, 'pas l’exercice lui-même');

/* Suppression : corbeille avec les tags ; la séance garde sa copie ; restauration. */
assert.equal((await as(RE2, () => q(`delete from public.rehab_exercises where id = ${e1}`))).affectedRows, 0, 'réathlé : pas celui d’un autre');
assert.equal((await as(RE, () => q(`delete from public.rehab_exercises where id = ${e1}`))).affectedRows, 1);
assert.deepEqual(await one(`select exercise_id, image_path from public.rehab_blocks where session_id = ${s1} and ordre = 0`),
  { exercise_id: null, image_path: '1/gainage.jpg' }, 'la séance garde sa photo, le lien tombe');
const trash = (uid) => as(uid, async () => (await q(`select tbl from public.trash where coalesce(root_tbl, '') = 'rehab_exercises' order by tbl`)).rows.map(r => r.tbl));
assert.deepEqual(await trash(RE2), ['rehab_exercise_tags', 'rehab_exercise_tags', 'rehab_exercises'], 'corbeille : exercice et ses tags');
assert.deepEqual(await trash(P.coachPro), [], 'coach : rien');
const root = Number((await one(`select id from public.trash where tbl = 'rehab_exercises' and root_id is null`)).id);
await as(RE, () => q(`select public.trash_restore(array[${root}]::bigint[])`));
assert.deepEqual(await tags(RE2), [`${e1}:Mes favoris`], 'restauré avec les tags de chacun');
assert.deepEqual(await tags(RE), [`${e1}:Genou droit`, `${e2}:Genou droit`]);
// Séance restaurée dont l'exercice a disparu : le lien est oublié, pas d'erreur.
await as(RE, () => q(`delete from public.rehab_exercises where id = ${e1}`));
await as(RE, () => q(`delete from public.rehab_sessions where id = ${s1}`));
const sroot = Number((await one(`select id from public.trash where tbl = 'rehab_sessions' and root_id is null`)).id);
await as(RE, () => q(`select public.trash_restore(array[${sroot}]::bigint[])`));
assert.deepEqual(await one(`select exercise_id, image_path from public.rehab_blocks where session_id = ${s1} and ordre = 0`),
  { exercise_id: null, image_path: '1/gainage.jpg' }, 'séance restaurée sans l’exercice supprimé');

/* Règles lecteur et fonctions internes. */
for (const t of ['rehab_exercises', 'rehab_exercise_tags']) {
  assert.equal((await one(`select count(*)::int n from pg_policies where tablename = '${t}' and policyname like 'lecteur_no_%' and permissive = 'RESTRICTIVE'`)).n, 3, `3 règles lecteur : ${t}`);
}
for (const f of ['rehab_exercises_keep()', 'rehab_tags_keep()']) {
  await assert.rejects(as(P.admin, () => q(`select public.${f}`)), /permission denied|trigger functions can only be called/, `fermée : ${f}`);
}

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v85_retour.sql'));
await db.exec(sqlFile('lmfc_v85_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
assert.equal((await one(`select count(*)::int n from public.trash where tbl like 'rehab_exercise%'`)).n, 0);
await db.exec(sqlFile('lmfc_v85.sql'));
console.log('v85-sql : OK (lecture, écriture, tags de chacun, photos, séances, corbeille, règles lecteur, retour)');
