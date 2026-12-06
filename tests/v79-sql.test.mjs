/* lmfc_v79.sql (relances sans délai, courbatures et formulaires ; import Sportscode gardé)
   et son retour arrière, sur les migrations réelles (full-db.mjs) :
     - plus de délai de 12 h : deux relances de suite partent (RPE, avis) ;
     - courbatures du jour : joueur avec séance aujourd'hui, pas encore répondu ; lien Mes formulaires ;
     - formulaire : affecté à son équipe, pas rempli (une fois : cette version) ; form_id tracé ;
     - droits par sorte (lecteur, analyste, autre club) ; témoin remind_kinds() fermé à anon ;
     - sportscode_imports : staff vidéo du club seulement ;
     - le retour rend l'état d'avant à l'identique.
   Lancement : node tests/v79-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v79-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v78.sql' });
assert.equal(rest[0], 'lmfc_v79.sql', 'v79 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const KEY = 'B' + 'x'.repeat(86), AUTH = 'y'.repeat(22);
const sess = Number((await one(`insert into public.sessions (club_id, titre, date_seance, heure, team_id)
  values (1, 'Pro du jour', current_date, '00:00', ${T.pro}) returning id`)).id);
await db.exec(`
insert into public.matches (club_id, created_by, team_id, date_match, adversaire) values (1, '${P.coachPro}', ${T.pro}, current_date - 1, 'LENS');
insert into public.match_players (club_id, match_id, player_id, statut, minutes) values (1, 1, ${J.pro}, 'titulaire', 90);
insert into public.push_subscriptions (user_id, club_id, endpoint, p256dh, auth) values ('${P.joueurPro}', 1, 'https://fcm.googleapis.com/fcm/send/x', '${KEY}', '${AUTH}');
`);
const QS = [{ id: 'forme', label: 'Ta forme ?', type: 'scale', min: 0, max: 10, required: true }];
const form = Number((await as(P.admin, () => one(`select public.custom_form_save(null, 'Bien-être', null, $1::jsonb, $2::bigint[], true, null) r`,
  [JSON.stringify(QS), [T.pro]]))).r.id);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v79.sql'));
await db.exec(sqlFile('lmfc_v79.sql'));   // rejouable

const take = (uid, kind, id, players, preview = false) => as(uid, async () =>
  (await one(`select public.remind_take($1, $2, $3, $4) r`, [kind, id, players, preview])).r);
const reasons = (r) => Object.fromEntries(r.skipped.map(s => [s.player_id, s.reason]));

/* Témoin. */
assert.deepEqual((await as(P.coachPro, () => one('select public.remind_kinds() k'))).k, ['rpe', 'avis', 'video', 'courbatures', 'formulaire']);
await assert.rejects(as(null, () => q('select public.remind_kinds()')), /permission denied/, 'témoin fermé à anon');

/* Sans délai : deux relances de suite. */
const rpe = () => as(P.coachPro, async () => (await one(`select public.rpe_remind_take('seance', $1, $2) r`, [sess, [J.pro]])).r);
assert.equal((await rpe()).messages.length, 1);
assert.equal((await rpe()).messages.length, 1, 'RPE : relancé une seconde fois tout de suite');
assert.equal((await take(P.coachPro, 'avis', 1, [J.pro])).messages.length, 1);
assert.equal((await take(P.coachPro, 'avis', 1, [J.pro])).messages.length, 1, 'avis : relancé une seconde fois tout de suite');

/* Courbatures du jour. */
const pre = await take(P.admin, 'courbatures', null, [J.pro, J.n2], true);
assert.deepEqual([pre.ready, reasons(pre)], [[J.pro], { [J.n2]: 'non_concerne' }], 'séance aujourd’hui : le joueur Pro ; N2 sans séance');
const c = await take(P.coachPro, 'courbatures', null, [J.pro]);
assert.equal(c.messages[0].title, 'Courbatures du jour');
assert.match(c.messages[0].url, new RegExp(`^mes-formulaires\\.html\\?rappel=${c.messages[0].reminder}$`), 'lien Mes formulaires, avec la relance');
assert.deepEqual(await one(`select kind, form_id, match_id, session_id from public.rpe_reminders where id = $1`, [c.messages[0].reminder]),
  { kind: 'courbatures', form_id: null, match_id: null, session_id: null });
assert.equal((await take(P.prepaPro, 'courbatures', null, [J.pro])).messages.length, 1, 'préparateur : relance aussi, sans délai');
await as(P.joueurPro, () => q(`select public.soreness_set(0, '{}')`));
assert.equal(reasons(await take(P.coachPro, 'courbatures', null, [J.pro], true))[J.pro], 'deja_repondu', 'déjà répondu aujourd’hui');
await assert.rejects(take(P.coachPro, 'courbatures', 3, [J.pro], true), /sans identifiant/);

/* Formulaire. */
const fpre = await take(P.admin, 'formulaire', form, [J.pro, J.n2], true);
assert.deepEqual([fpre.ready, reasons(fpre)], [[J.pro], { [J.n2]: 'non_concerne' }], 'affecté à Pro seulement');
const f = await take(P.prepaPro, 'formulaire', form, [J.pro]);
assert.equal(f.messages[0].title, 'Questionnaire à remplir');
assert.match(f.messages[0].body, /^« Bien-être » n’est pas encore rempli/);
assert.match(f.messages[0].url, /^mes-formulaires\.html\?rappel=\d+$/);
assert.equal((await one(`select form_id from public.rpe_reminders where id = $1`, [f.messages[0].reminder])).form_id, form, 'form_id tracé');
const mine = (await as(P.joueurPro, async () => (await q(`select * from public.custom_forms_my_pending()`)).rows)).find(r => Number(r.form_id) === form);
await as(P.joueurPro, () => q(`select public.custom_form_submit($1, $2::jsonb, $3)`, [mine.version_id, JSON.stringify({ forme: 7 }), mine.occurrence]));
assert.equal(reasons(await take(P.admin, 'formulaire', form, [J.pro], true))[J.pro], 'deja_repondu', 'rempli : plus de relance');
await assert.rejects(take(P.admin, 'formulaire', null, [J.pro], true), /Formulaire introuvable/);
await assert.rejects(take(P.adminB, 'formulaire', form, [J.pro], true), /Formulaire introuvable/, 'autre club');
await q(`update public.custom_forms set actif = false where id = $1`, [form]);
await assert.rejects(take(P.admin, 'formulaire', form, [J.pro], true), /désactivé/);
await q(`update public.custom_forms set actif = true where id = $1`, [form]);

/* Droits. */
await assert.rejects(take(P.lecteur, 'courbatures', null, [J.pro], true), /réservée au staff/);
await q(`update public.profiles set role = 'analyste' where id = '${P.coachU17}'`);
await assert.rejects(take(P.coachU17, 'courbatures', null, [J.pro], true), /réservée au staff/, 'analyste : pas les courbatures');
await assert.rejects(take(P.coachU17, 'formulaire', form, [J.pro], true), /réservée au staff/, 'analyste : pas les formulaires');
await assert.rejects(take(P.coachPro, 'formulaire', form, [J.pro], true), /réservée au staff/, 'coach : pas les formulaires (il ne les voit pas)');
await assert.rejects(take(P.prepaU14, 'formulaire', form, [J.pro], true), /Formulaire introuvable/, 'prépa d’une autre équipe : formulaire hors de ses équipes');
await q(`update public.profiles set role = 'coach' where id = '${P.coachU17}'`);
await assert.rejects(take(P.coachPro, 'inconnu', null, [J.pro], true), /Type inconnu/);

/* Import Sportscode gardé : staff vidéo du club seulement. */
const keep = (uid) => as(uid, () => q(`insert into public.sportscode_imports (storage_path, file_name, instances, assign)
  values ('r2/1/m.mp4', 'm.xml', '[{"start":1,"end":5,"code":"Aaron","labels":[]}]', '{"c:Aaron":1}')
  on conflict (club_id, storage_path) do update set instances = excluded.instances returning id`));
await keep(P.coachPro);
await keep(P.coachPro);   // reprise : même ligne
const seen = async (uid) => (await as(uid, () => one(`select count(*)::int n from public.sportscode_imports`))).n;
assert.deepEqual([await seen(P.coachPro), await seen(P.admin), await seen(P.prepaPro), await seen(P.lecteur), await seen(P.joueurPro), await seen(P.adminB)],
  [1, 1, 0, 0, 0, 0], 'staff vidéo du club seulement');
await assert.rejects(keep(P.lecteur), /row-level security/, 'lecteur : rien');
await assert.rejects(keep(P.joueurPro), /row-level security/, 'joueur : rien');

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v79_retour.sql'));
await db.exec(sqlFile('lmfc_v79_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
assert.deepEqual((await q(`select kind, count(*)::int n from public.rpe_reminders group by kind order by kind`)).rows,
  [{ kind: 'avis', n: 2 }, { kind: 'rpe', n: 2 }], 'les relances RPE et d’avis restent');
await db.exec(sqlFile('lmfc_v79.sql'));
console.log('v79-sql : OK (sans délai, courbatures, formulaires, droits, import Sportscode gardé, retour)');
