/* lmfc_v86.sql (schémas de salle) et son retour arrière, sur les migrations
   réelles (full-db.mjs) :
     - espace 'terrain' par défaut, 'salle' ou rien d'autre ;
     - le réathlé lit les schémas de salle partagés et les siens, jamais un
       schéma de terrain ni un schéma de salle privé d'un autre ; il crée des
       schémas de salle, modifie, partage et supprime les siens ;
     - le staff garde ses règles ; le lecteur et le joueur n'écrivent rien ;
     - stockage « schemas » : le réathlé envoie dans <club>/templates/ et ne lit
       que les images des schémas qu'il lit (ni séances, ni brouillons) ;
     - corbeille : le réathlé retrouve et restaure ses schémas de salle ;
     - le retour rend l'état d'avant à l'identique.
   Lancement : node tests/v86-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v86-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v85.sql' });
assert.equal(rest[0], 'lmfc_v86.sql', 'v86 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const RLS = /row-level security|42501|permission denied/;
const RE = '00000000-0000-0000-0000-000000000030', RE2 = '00000000-0000-0000-0000-000000000031';
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now()), ('${RE2}', 'reathle2@test.fr', now());
update public.profiles set club_id = 1, role = 'reathle' where id in ('${RE}', '${RE2}');
insert into storage.buckets (id, name) values ('schemas', 'schemas') on conflict do nothing;
`);
// Un schéma de terrain partagé du coach, d'avant la migration.
const terrain = await as(P.coachPro, async () => Number((await one(`insert into public.exercise_templates (club_id, nom, image_path, partage)
  values (1, 'Rondo', '1/templates/rondo.jpg', true) returning id`)).id));

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v86.sql'));
await db.exec(sqlFile('lmfc_v86.sql'));   // rejouable

await assert.rejects(as(null, () => q(`select public.schema_espaces()`)), /permission denied/, 'témoin fermé à anon');
assert.deepEqual((await as(RE, () => one(`select public.schema_espaces() e`))).e, ['terrain', 'salle']);
assert.equal((await one(`select espace from public.exercise_templates where id = ${terrain}`)).espace, 'terrain', 'avant : terrain');
await assert.rejects(q(`update public.exercise_templates set espace = 'piscine' where id = ${terrain}`), /check constraint/, 'espace inconnu refusé');

/* Écriture. */
const add = (uid, nom, extra = {}) => as(uid, async () => Number((await one(`insert into public.exercise_templates (club_id, nom, espace, partage, image_path)
  values ($1, $2, $3, $4, $5) returning id`, [extra.club ?? 1, nom, extra.espace ?? 'salle', extra.partage ?? false, extra.img ?? null])).id));
const s1 = await add(RE, 'Gainage', { img: '1/templates/gainage.jpg' });
const s2 = await add(RE, 'Proprio', { partage: true, img: '1/templates/proprio.jpg' });
const s3 = await add(RE2, 'Privé de RE2', { img: '1/templates/prive.jpg' });
const s4 = await add(P.coachPro, 'Salle du coach', { partage: true });
assert.equal((await one(`select created_by from public.exercise_templates where id = ${s1}`)).created_by, RE, 'auteur : celui qui enregistre');
await assert.rejects(add(RE, 'Terrain', { espace: 'terrain' }), RLS, 'réathlé : jamais un schéma de terrain');
await assert.rejects(add(RE, 'Autre club', { club: 2 }), RLS, 'réathlé : pas un autre club');
await assert.rejects(add(P.lecteur, 'Lecteur'), RLS, 'lecteur : rien');
await assert.rejects(add(P.joueurPro, 'Joueur'), RLS, 'joueur : rien');

/* Lecture. */
const names = (uid) => as(uid, async () => (await q(`select nom from public.exercise_templates order by id`)).rows.map(r => r.nom));
assert.deepEqual(await names(RE), ['Gainage', 'Proprio', 'Salle du coach'], 'réathlé : les siens et les schémas de salle partagés');
assert.deepEqual(await names(RE2), ['Proprio', 'Privé de RE2', 'Salle du coach']);
assert.deepEqual(await names(P.coachU17), ['Rondo', 'Proprio', 'Salle du coach'], 'coach : les partagés, salle comprise');
assert.deepEqual(await names(P.admin), ['Rondo', 'Gainage', 'Proprio', 'Privé de RE2', 'Salle du coach'], 'admin : tout');
for (const uid of [P.lecteur, P.joueurPro, P.adminB, null]) {
  const r = await as(uid, () => q(`select nom from public.exercise_templates`)).catch(e => e);
  assert.ok(r instanceof Error || r.rows.length === 0, `rien pour ${uid}`);
}

/* Modifier, partager, supprimer : les siens seulement, toujours de salle. */
const upd = (uid, sql) => as(uid, async () => (await q(`update public.exercise_templates set ${sql}`)).affectedRows);
assert.equal(await upd(RE, `partage = true where id = ${s1}`), 1, 'réathlé : partage le sien');
assert.equal(await upd(RE, `nom = 'Volé' where id = ${s3}`), 0, 'pas celui d’un autre réathlé');
assert.equal(await upd(RE, `nom = 'Volé' where id = ${s4}`), 0, 'pas celui du coach');
assert.equal(await upd(RE, `nom = 'Volé' where id = ${terrain}`), 0, 'pas un schéma de terrain');
await assert.rejects(upd(RE, `espace = 'terrain' where id = ${s1}`), RLS, 'pas changé en terrain');
assert.equal(await upd(RE, `created_by = '${RE2}' where id = ${s1}`), 1);
assert.equal((await one(`select created_by from public.exercise_templates where id = ${s1}`)).created_by, RE, 'auteur gardé');

/* Stockage « schemas ». */
const put = (uid, name) => as(uid, () => q(`insert into storage.objects (bucket_id, name) values ('schemas', $1)`, [name]));
await db.exec(`insert into storage.objects (bucket_id, name) values ('schemas', '1/templates/rondo.jpg'), ('schemas', '1/sessions/9/proc.jpg'),
  ('schemas', '1/drafts/abc.jpg'), ('schemas', '1/templates/proprio.jpg'), ('schemas', '1/templates/prive.jpg'), ('schemas', '1/templates/orphelin.jpg')`);
await put(RE, '1/templates/gainage.jpg');
await assert.rejects(put(RE, '1/sessions/9/x.jpg'), RLS, 'pas hors des modèles');
await assert.rejects(put(RE, '2/templates/x.jpg'), RLS, 'pas dans un autre club');
await assert.rejects(put(P.lecteur, '1/templates/l.jpg'), RLS, 'lecteur : pas d’envoi');
const files = (uid) => as(uid, async () => (await q(`select name from storage.objects where bucket_id = 'schemas' order by name`)).rows.map(r => r.name));
assert.deepEqual(await files(RE), ['1/templates/gainage.jpg', '1/templates/proprio.jpg'], 'réathlé : seulement les images de ce qu’il lit');
assert.deepEqual(await files(RE2), ['1/templates/gainage.jpg', '1/templates/prive.jpg', '1/templates/proprio.jpg']);
assert.ok((await files(P.coachPro)).includes('1/sessions/9/proc.jpg'), 'coach : comme avant');
assert.ok(!(await files(P.coachU17)).includes('1/templates/prive.jpg'), 'coach : pas un schéma privé d’un autre');

/* Corbeille. */
assert.equal((await as(RE2, () => q(`delete from public.exercise_templates where id = ${s1}`))).affectedRows, 0, 'pas celui d’un autre');
assert.equal((await as(RE, () => q(`delete from public.exercise_templates where id = ${terrain}`))).affectedRows, 0, 'pas un terrain');
assert.equal((await as(RE, () => q(`delete from public.exercise_templates where id = ${s1}`))).affectedRows, 1);
await as(P.coachPro, () => q(`delete from public.exercise_templates where id = ${terrain}`));
const trash = (uid) => as(uid, async () => (await q(`select data->>'nom' n from public.trash where tbl = 'exercise_templates' order by id`)).rows.map(r => r.n));
assert.deepEqual(await trash(RE), ['Gainage'], 'réathlé : son schéma de salle, pas le terrain partagé');
assert.deepEqual(await trash(RE2), ['Gainage'], 'autre réathlé : le schéma partagé');
assert.deepEqual(await trash(P.coachU17), ['Gainage', 'Rondo'], 'coach : comme avant');
const root = Number((await one(`select id from public.trash where tbl = 'exercise_templates' and data->>'nom' = 'Gainage'`)).id);
await as(RE, () => q(`select public.trash_restore(array[${root}]::bigint[])`));
assert.deepEqual(await one(`select espace, created_by, partage from public.exercise_templates where nom = 'Gainage'`),
  { espace: 'salle', created_by: RE, partage: true }, 'restauré tel quel');

/* Fonctions et règles. */
assert.equal((await one(`select count(*)::int n from pg_policies where tablename = 'exercise_templates' and policyname like 'lecteur_no_%' and permissive = 'RESTRICTIVE'`)).n, 3, '3 règles lecteur');
await assert.rejects(as(null, () => q(`select public.reathle_schema_path_read('1/x.jpg')`)), /permission denied/);

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v86_retour.sql'));
await db.exec(sqlFile('lmfc_v86_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
assert.deepEqual(await names(RE), [], 'réathlé : plus rien');
await db.exec(sqlFile('lmfc_v86.sql'));
assert.equal((await one(`select count(*)::int n from public.exercise_templates where espace = 'salle'`)).n, 0, 'rejouée : tout redevient terrain');
console.log('v86-sql : OK (espace, lecture, écriture, stockage, corbeille, règles lecteur, retour)');
