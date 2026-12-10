/* lmfc_v88.sql (rappels des séances de réathlé) et son retour arrière, sur les
   migrations réelles (full-db.mjs) :
     - la veille à 20 h et 2 h avant (séance avec heure), heure de Paris ; rien
       pour un modèle, une séance faite, un joueur sans compte ou sans appareil ;
     - un seul rappel de chaque sorte, de nouveau si la séance est déplacée ;
       « avant » d'abord, au plus p_max par appel (more) ;
     - secret du Worker : empreinte seule, posée hors API ; due et gone
       refusés sans le bon secret, fermés aux comptes connectés ;
     - tables fermées, règles lecteur ; le retour rend l'état d'avant.
   Lancement : node tests/v88-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v88-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v87.sql' });
assert.equal(rest[0], 'lmfc_v88.sql', 'v88 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const KEY = 'B'.repeat(87), AUTH = 'a'.repeat(22), SECRET = 'c'.repeat(64);
await db.exec(`
insert into public.push_subscriptions (user_id, club_id, endpoint, p256dh, auth, created_at)
select '${P.joueurPro}', 1, 'https://fcm.googleapis.com/fcm/send/pro' || n, '${KEY}', '${AUTH}', now() - n * interval '1 day'
  from generate_series(1, 4) n;
insert into public.push_subscriptions (user_id, club_id, endpoint, p256dh, auth)
values ('${P.joueurU14}', 1, 'https://web.push.apple.com/mina', '${KEY}', '${AUTH}');
`);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v88.sql'));
await db.exec(sqlFile('lmfc_v88.sql'));   // rejouable

// Séances (sans compte connecté : pas de notification « séance prévue »).
const session = async (titre, date, heure, lieu = null, players = [J.pro]) => {
  const id = Number((await one(`insert into public.rehab_sessions (club_id, titre, date_seance, heure, lieu, modele)
    values (1, $1, $2, $3, $4, $2::date is null) returning id`, [titre, date, heure, lieu])).id);
  for (const p of players) await q(`insert into public.rehab_session_players (session_id, player_id, club_id) values ($1, $2, 1)`, [id, p]);
  return id;
};
const A = await session('Genou', '2026-03-11', '10:30', 'Salle 2', [J.pro, J.mineure, J.mixte]);
const B = await session('Gainage', '2026-03-10', '21:30');
const C = await session('Mobilité', '2026-03-11', null);
await session('Modèle', null, null, null, []);
await session('Plus tard', '2026-03-12', '09:00');
const F = await session('Faite', '2026-03-11', '18:00');
await q(`update public.rehab_session_players set fait_le = now(), rpe = 4 where session_id = $1`, [F]);

const pick = async (at, max = 12) => (await one(`select public.rehab_reminders_pick($1::timestamp, $2) r`, [at, max])).r;
const brief = (out) => out.messages.map(m => `${m.title} | ${m.body} | ${m.subs.length}`);

// --- La veille à 20 h et 2 h avant --------------------------------------------------------
assert.deepEqual((await pick('2026-03-10 19:25')).messages, [], 'ni 20 h, ni 2 h avant : rien');
let out = await pick('2026-03-10 20:05');
assert.deepEqual(brief(out), [
  'Séance de réathlé à 21 h 30 | Gainage | 3',
  'Séance de réathlé demain | Mobilité | 3',
  'Séance de réathlé demain | Genou, à 10 h 30 · Salle 2 | 3',
  'Séance de réathlé demain | Genou, à 10 h 30 · Salle 2 | 1',
], '« avant » d’abord, puis par heure (sans heure : en tête) ; ni modèle, ni faite, ni surlendemain, ni joueur sans compte ; 3 appareils au plus');
assert.equal(out.more, false);
assert.ok(out.messages.every(m => m.url === 'ma-reathle.html'), 'ouvre Ma réathlé');
const pro = out.messages[0].subs.map(s => s.endpoint);
assert.deepEqual(pro, [1, 2, 3].map(n => `https://fcm.googleapis.com/fcm/send/pro${n}`), 'les 3 appareils les plus récents');
assert.deepEqual((await pick('2026-03-10 20:20')).messages, [], 'une seule fois');

// Déplacée : nouveaux rappels ; au plus p_max par appel.
await q(`update public.rehab_sessions set heure = '11:00' where id = $1`, [A]);
out = await pick('2026-03-10 21:00', 1);
assert.deepEqual([out.messages.length, out.more], [1, true], 'p_max : le reste au passage suivant');
assert.deepEqual(brief(await pick('2026-03-10 21:15')), ['Séance de réathlé demain | Genou, à 11 h · Salle 2 | 1'], 'déplacée : rappelée à nouveau');
assert.deepEqual((await pick('2026-03-11 00:10')).messages, [], 'après minuit : plus de rappel « veille »');

// 2 h avant : jusqu'à 30 minutes avant le début.
assert.deepEqual((await pick('2026-03-11 08:55')).messages, [], 'plus de 2 h avant : rien');
assert.deepEqual(brief(await pick('2026-03-11 09:05')), ['Séance de réathlé à 11 h | Genou · Salle 2 | 3', 'Séance de réathlé à 11 h | Genou · Salle 2 | 1']);
const late = await session('Tardive', '2026-03-11', '12:00');
assert.deepEqual((await pick('2026-03-11 11:40')).messages, [], 'moins de 30 minutes avant : trop tard');
await q(`update public.rehab_session_players set fait_le = now(), rpe = 3 where session_id = $1`, [late]);
assert.deepEqual((await pick('2026-03-11 10:05')).messages, [], 'déjà faite : rien');
await q(`delete from public.push_subscriptions where user_id = '${P.joueurU14}'`);
await session('Sans appareil', '2026-03-12', '15:00', null, [J.mineure]);
assert.deepEqual((await pick('2026-03-12 13:30')).messages, [], 'sans appareil : rien');
assert.equal((await one(`select count(*)::int n from public.rehab_reminders where player_id = $1 and session_id > $2`, [J.mineure, late])).n, 0,
  'sans appareil : rien noté, il sera rappelé s’il s’abonne');
await q(`update public.rehab_reminders set sent_at = now() - interval '31 days' where session_id = $1`, [B]);
await pick('2026-03-12 13:31');
assert.equal((await one(`select count(*)::int n from public.rehab_reminders where session_id = $1`, [B])).n, 0, 'effacés après 30 jours');

// --- Secret du Worker -----------------------------------------------------------------------
const due = (who, secret) => as(who, () => one(`select public.rehab_reminders_due($1) r`, [secret]));
await assert.rejects(due(null, SECRET), /Refusé/, 'aucun secret posé : refusé');
await assert.rejects(as(P.admin, () => q(`select public.cron_secret_set($1)`, [SECRET])), /permission denied/, 'pas par l’API');
await assert.rejects(q(`select public.cron_secret_set('court')`), /trop court/);
await q(`select public.cron_secret_set($1)`, [SECRET]);
assert.equal((await one(`select octet_length(hash) n, position(convert_to($1, 'UTF8') in hash) p from public.cron_keys`, [SECRET])).p, 0, 'empreinte seule');
await assert.rejects(due(null, 'd'.repeat(64)), /Refusé/, 'mauvais secret');
await assert.rejects(due(null, null), /Refusé/, 'sans secret');
assert.ok(Array.isArray((await due(null, SECRET)).r.messages), 'bon secret : la file');
await assert.rejects(due(P.admin, SECRET), /permission denied/, 'compte connecté : fermé');
await assert.rejects(as(null, () => q(`select public.rehab_reminders_pick(now()::timestamp, 12)`)), /permission denied/, 'sélection : interne');
const sub = Number((await one(`select id from public.push_subscriptions order by id limit 1`)).id);
await assert.rejects(as(null, () => q(`select public.rehab_reminders_gone('x', array[$1::bigint])`, [sub])), /Refusé/);
assert.equal((await as(null, () => one(`select public.rehab_reminders_gone($1, array[$2::bigint]) n`, [SECRET, sub]))).n, 1, 'appareil désabonné effacé');
await assert.rejects(as(null, () => q(`select public.rehab_reminders_gone($1, array(select generate_series(1, 41)::bigint))`, [SECRET])), /Trop/);
for (const who of [null, P.admin, P.joueurPro]) {
  for (const t of ['cron_keys', 'rehab_reminders']) {
    await assert.rejects(as(who, () => q(`select * from public.${t}`)), /permission denied/, `${t} fermée (${who})`);
  }
}

// --- Règles lecteur -----------------------------------------------------------------------
for (const t of ['cron_keys', 'rehab_reminders']) {
  assert.equal((await one(`select count(*)::int n from pg_policies where tablename = $1 and policyname like 'lecteur_no_%' and permissive = 'RESTRICTIVE'`, [t])).n, 3, `3 règles lecteur : ${t}`);
}

// --- Retour arrière -------------------------------------------------------------------------
await db.exec(sqlFile('lmfc_v88_retour.sql'));
await db.exec(sqlFile('lmfc_v88_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
await db.exec(sqlFile('lmfc_v88.sql'));   // et de nouveau applicable
console.log('v88-sql : OK (veille, 2 h avant, doublons, déplacée, limite, secret, tables fermées, règles lecteur, retour)');
