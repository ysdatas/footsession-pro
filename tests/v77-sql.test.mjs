/* lmfc_v77.sql : droits d'accès des séances réservés à l'administrateur principal.
   Sur les migrations réelles (full-db.mjs) :
     - sans adresse remplie, la migration s'arrête et rien n'est appliqué ;
     - l'adresse d'un compte qui n'est pas admin : refusée ;
     - l'administrateur principal règle l'accès de base et les réglages par
       personne ; le créateur et un autre admin, plus ;
     - à la création, la séance d'un coach part en « equipe » même s'il demande « club » ;
     - les coachs de l'équipe modifient toujours la séance, le préparateur la lit ;
       un coach d'une autre équipe ne la voit pas ;
     - le champ admin_principal ne bouge pas par l'API ; set_admin_principal passe la main ;
     - témoin is_admin_principal() fermé à anon ; le retour rend l'état d'avant.
   Lancement : node tests/v77-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, v77WithMail, seed, actor, catalog, P, T } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v77-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v76.sql' });
assert.equal(rest[0], 'lmfc_v77.sql', 'v77 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
// Un second administrateur du club.
await q(`insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000099', 'admin2@test.fr')`);
await q(`update public.profiles set club_id = 1, role = 'admin' where id = '00000000-0000-0000-0000-000000000099'`);
const ADMIN2 = '00000000-0000-0000-0000-000000000099';
await q(`insert into public.sessions (id, club_id, created_by, titre, date_seance, team_id) overriding system value values
  (901, 1, '${P.coachPro}', 'Séance Pro', current_date, ${T.pro})`);

const before = await catalog(db);
await assert.rejects(db.exec(sqlFile('lmfc_v77.sql')), /remplacez ADRESSE@A\.REMPLACER/, 'adresse non remplie : arrêt');
await db.exec('rollback');
assert.deepEqual(await catalog(db), before, 'rien n’est appliqué');
await assert.rejects(db.exec(v77WithMail(`${P.coachPro}@test.fr`)), /aucun compte administrateur/, 'un coach : refusé');
await db.exec('rollback');
await db.exec(v77WithMail(`${P.admin}@test.fr`));
await db.exec(v77WithMail(`${P.admin}@test.fr`.toUpperCase()));   // rejouable, casse ignorée
assert.equal((await one('select admin_principal::text a from public.clubs where id = 1')).a, P.admin);

const principal = async (who) => (await as(who, () => one('select public.is_admin_principal() r'))).r;
assert.equal(await principal(P.admin), true);
assert.equal(await principal(ADMIN2), false, 'un autre admin ne l’est pas');
assert.equal(await principal(P.coachPro), false);

// Accès de base : le créateur et un autre admin ne le changent plus ; le principal oui.
const acces = async () => (await one('select acces from public.sessions where id = 901')).acces;
await as(P.coachPro, () => q(`update public.sessions set acces = 'club' where id = 901`));
assert.equal(await acces(), 'equipe', 'créateur : ignoré');
await as(ADMIN2, () => q(`update public.sessions set acces = 'club' where id = 901`));
assert.equal(await acces(), 'equipe', 'autre admin : ignoré');
await as(P.admin, () => q(`update public.sessions set acces = 'club' where id = 901`));
assert.equal(await acces(), 'club', 'administrateur principal : permis');
await as(P.admin, () => q(`update public.sessions set acces = 'equipe' where id = 901`));

// À la création : « equipe » imposé, sauf pour le principal.
await as(P.coachPro, () => q(`insert into public.sessions (club_id, titre, date_seance, team_id, acces) values (1, 'Coach club', current_date, ${T.pro}, 'club')`));
assert.equal((await one(`select acces from public.sessions where titre = 'Coach club'`)).acces, 'equipe');
await as(P.admin, () => q(`insert into public.sessions (club_id, titre, date_seance, team_id, acces) values (1, 'Admin club', current_date, ${T.pro}, 'club')`));
assert.equal((await one(`select acces from public.sessions where titre = 'Admin club'`)).acces, 'club');

// Réglages par personne : le principal seul.
const grant = (who, profile, niveau = 'lecture') => as(who, () => q(`insert into public.session_access (session_id, profile_id, niveau) values (901, $1, $2)`, [profile, niveau]));
await assert.rejects(grant(P.coachPro, P.coachU14), /row-level security/, 'créateur : refusé');
await assert.rejects(grant(ADMIN2, P.coachU14), /row-level security/, 'autre admin : refusé');
await grant(P.admin, P.coachU14);
assert.equal((await as(P.coachU14, () => q('select id from public.sessions where id = 901'))).rows.length, 1, 'le coach U14 lit la séance ouverte nommément');
assert.equal((await as(P.coachPro, () => q('delete from public.session_access where session_id = 901'))).affectedRows, 0, 'créateur : ne retire pas');
await as(P.admin, () => q('delete from public.session_access where session_id = 901'));

// Le reste ne change pas : coachs de l'équipe modifient, préparateur lit, autre équipe ne voit pas.
assert.equal((await as(P.coachPro, () => q(`update public.sessions set notes = 'ok' where id = 901`))).affectedRows, 1, 'coach de l’équipe : modifie');
assert.equal((await as(P.prepaPro, () => q('select id from public.sessions where id = 901'))).rows.length, 1, 'préparateur de l’équipe : lit');
assert.equal((await as(P.prepaPro, () => q(`update public.sessions set notes = 'non' where id = 901`))).affectedRows, 0, 'préparateur : ne modifie pas');
assert.equal((await as(P.coachU14, () => q('select id from public.sessions where id = 901'))).rows.length, 0, 'autre équipe : rien');

// Le champ ne bouge pas par l'API ; la main passe par set_admin_principal.
await as(ADMIN2, () => q(`update public.clubs set admin_principal = '${ADMIN2}' where id = 1`));
assert.equal((await one('select admin_principal::text a from public.clubs where id = 1')).a, P.admin, 'API : ignoré');
await assert.rejects(as(ADMIN2, () => q(`select public.set_admin_principal('${ADMIN2}')`)), /Réservé à l'administrateur principal/);
await assert.rejects(as(P.admin, () => q(`select public.set_admin_principal('${P.coachPro}')`)), /Choisissez un administrateur/);
await as(P.admin, () => q(`select public.set_admin_principal('${ADMIN2}')`));
assert.equal(await principal(ADMIN2), true, 'la main est passée');
assert.equal(await principal(P.admin), false);

await assert.rejects(as(null, () => q('select public.is_admin_principal()')), /permission denied/, 'témoin fermé à anon (42501)');

await db.exec(sqlFile('lmfc_v77_retour.sql'));
await db.exec(sqlFile('lmfc_v77_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'le retour rend l’état d’avant');
await as(P.coachPro, () => q(`insert into public.session_access (session_id, profile_id, niveau) values (901, $1, 'lecture')`, [P.coachU14]));

console.log('v77-sql : OK');
