/* lmfc_v78.sql : une seule relation entre profiles et clubs (PostgREST, PGRST201).
   Sur les migrations réelles (full-db.mjs) :
     - après v77, deux clés étrangères entre profiles et clubs (la panne) ;
     - après v78, une seule ; admin_principal garde sa valeur et sa règle ;
     - un compte principal supprimé n'est plus désigné ;
     - témoin club_profile_links() fermé à anon ; le retour rend l'état d'avant.
   Lancement : node tests/v78-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, v77WithMail, seed, actor, catalog, P } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v78-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v76.sql' });
assert.deepEqual(rest.slice(0, 2), ['lmfc_v77.sql', 'lmfc_v78.sql'], 'v77 puis v78');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const links = async () => (await one(`select count(*)::int n from pg_constraint where contype = 'f'
  and ((conrelid = 'public.clubs'::regclass and confrelid = 'public.profiles'::regclass)
    or (conrelid = 'public.profiles'::regclass and confrelid = 'public.clubs'::regclass))`)).n;

const mail = (await one(`select email from auth.users where id = '${P.admin}'`)).email;
await db.exec(v77WithMail(mail));
assert.equal(await links(), 2, 'après v77 : deux relations (PGRST201 sur profiles → clubs)');

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v78.sql'));
assert.equal(await links(), 1, 'après v78 : une seule relation');
await db.exec(sqlFile('lmfc_v78.sql'));   // rejouable
assert.equal((await one('select admin_principal::text a from public.clubs where id = 1')).a, P.admin, 'désignation gardée');
assert.equal((await as(P.admin, () => one('select public.is_admin_principal() r'))).r, true);
assert.equal((await as(P.coachPro, () => one('select public.club_profile_links() n'))).n, 1, 'témoin');
await assert.rejects(as(null, () => q('select public.club_profile_links()')), /permission denied/, 'témoin fermé à anon');

// Compte principal supprimé : plus désigné.
await q(`insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000098', 'admin3@test.fr')`);
await q(`update public.profiles set club_id = 1, role = 'admin' where id = '00000000-0000-0000-0000-000000000098'`);
await as(P.admin, () => q(`select public.set_admin_principal('00000000-0000-0000-0000-000000000098')`));
await q(`delete from public.profiles where id = '00000000-0000-0000-0000-000000000098'`);
assert.equal((await one('select admin_principal from public.clubs where id = 1')).admin_principal, null, 'compte supprimé : plus principal');
await q(`update public.clubs set admin_principal = '${P.admin}' where id = 1`);

await db.exec(sqlFile('lmfc_v78_retour.sql'));
assert.equal(await links(), 2, 'retour : la clé de v77 revient');
assert.deepEqual(await catalog(db), before, 'retour : état d\'avant v78');
console.log('v78-sql : OK (une relation profiles ↔ clubs, désignation gardée, compte supprimé, témoin, retour)');
