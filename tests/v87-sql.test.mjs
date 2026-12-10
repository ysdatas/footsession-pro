/* lmfc_v87.sql (messagerie de réathlé) et son retour arrière, sur les migrations
   réelles (full-db.mjs) :
     - un fil par joueur : le joueur (le sien), les réathlés, l'admin et le coach
       qui le suit lisent et écrivent ; ni le prépa, ni le lecteur, ni un autre
       club, ni un autre joueur, ni pour un extérieur ;
     - auteur, nom, club et date posés par la base ; ni modification ni
       suppression directe ; retrait par son auteur dans les 10 minutes ;
     - non-lus (rehab_threads, rehab_unread, rehab_thread_read) ;
     - notification « message reçu » : destinataires, regroupement 5 minutes,
       jamais le texte du message ;
     - publication Realtime ; règles lecteur ; le retour rend l'état d'avant.
   Lancement : node tests/v87-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v87-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v86.sql' });
assert.equal(rest[0], 'lmfc_v87.sql', 'v87 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const RLS = /row-level security|42501|permission denied/;
const RE = '00000000-0000-0000-0000-000000000030', RE2 = '00000000-0000-0000-0000-000000000031';
const KEY = 'B'.repeat(87), AUTH = 'a'.repeat(22);
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now()), ('${RE2}', 'reathle2@test.fr', now());
update public.profiles set club_id = 1, role = 'reathle' where id in ('${RE}', '${RE2}');
update public.profiles set nom = 'Rémi Réathlé' where id = '${RE}';
insert into public.players (club_id, nom, prenom, exterieur) values (1, 'DEHORS', 'Eli', true);
insert into public.push_subscriptions (user_id, club_id, endpoint, p256dh, auth)
select u, 1, 'https://fcm.googleapis.com/fcm/send/' || n, '${KEY}', '${AUTH}'
  from unnest(array['${P.joueurPro}', '${RE}', '${RE2}', '${P.coachPro}', '${P.admin}', '${P.coachU17}']::uuid[]) with ordinality t(u, n);
create publication supabase_realtime;
`);
const EXT = Number((await one(`select id from public.players where nom = 'DEHORS'`)).id);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v87.sql'));
await db.exec(sqlFile('lmfc_v87.sql'));   // rejouable
assert.equal((await one(`select count(*)::int n from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'rehab_messages'`)).n, 1, 'Realtime');

const send = (who, player, body = 'Bonjour') => as(who, () => one(`insert into public.rehab_messages (player_id, body) values ($1, $2)
  returning id, club_id, sender, auteur, du_joueur`, [player, body]));
const refused = async (who, player, why) => assert.rejects(send(who, player), RLS, why);
const visible = (who, player) => as(who, async () => (await one(`select count(*)::int n from public.rehab_messages where player_id = $1`, [player])).n);

// --- Qui écrit dans quel fil --------------------------------------------------
const m1 = await send(P.joueurPro, J.pro, 'Genou un peu raide ce matin');
assert.deepEqual([Number(m1.club_id), m1.sender, m1.auteur, m1.du_joueur], [1, P.joueurPro, 'Paul PRO', true], 'joueur : son fil');
const m2 = await send(RE, J.pro, 'On allège demain');
assert.deepEqual([m2.auteur, m2.du_joueur], ['Rémi Réathlé', false], 'réathlé : nom du profil');
const m3 = await send(P.coachPro, J.pro, 'Vu, merci');
await send(P.admin, J.mineure, 'Rendez-vous lundi');
await refused(P.joueurPro, J.mineure, 'le fil d’un autre joueur');
await refused(P.coachU17, J.pro, 'coach qui ne suit pas le joueur');
await refused(P.prepaPro, J.pro, 'prépa : pas de messagerie');
await refused(P.lecteur, J.pro, 'lecteur');
await refused(P.adminB, J.pro, 'admin d’un autre club');
await refused(RE, EXT, 'joueur extérieur');
await refused(null, J.pro, 'anonyme');
await assert.rejects(send(RE, J.pro, '   '), /check/, 'message vide');
await assert.rejects(send(RE, J.pro, 'x'.repeat(2001)), /check/, 'plus de 2 000 caractères');

// Champs forcés : auteur, club, date et expéditeur viennent de la base.
const forged = await as(RE, () => one(`insert into public.rehab_messages (player_id, body, sender, auteur, club_id, du_joueur, created_at, notif_le)
  values ($1, 'test', '${P.admin}', 'Faux', 2, true, now() - interval '1 year', now()) returning *`, [J.pro]));
assert.deepEqual([forged.sender, forged.auteur, Number(forged.club_id), forged.du_joueur, forged.notif_le],
  [RE, 'Rémi Réathlé', 1, false, null], 'rien de forcé');
assert.ok(Date.now() - new Date(forged.created_at) < 60000, 'date du jour');

// --- Qui lit --------------------------------------------------------------------
assert.equal(await visible(P.joueurPro, J.pro), 4, 'le joueur lit son fil');
assert.equal(await visible(P.joueurU14, J.pro), 0, 'un autre joueur, rien');
assert.equal(await visible(RE2, J.pro), 4, 'tous les réathlés du club');
assert.equal(await visible(P.coachPro, J.pro), 4, 'son coach');
for (const who of [P.coachU17, P.prepaPro, P.lecteur, P.adminB]) assert.equal(await visible(who, J.pro), 0, `rien pour ${who}`);
assert.equal(await visible(P.joueurPro, J.mineure), 0);

// --- Ni modification ni suppression ; retrait par l'auteur, 10 minutes ----------
await assert.rejects(as(RE, () => q(`update public.rehab_messages set body = 'x' where id = $1`, [m2.id])), RLS, 'pas de modification');
await assert.rejects(as(RE, () => q(`delete from public.rehab_messages where id = $1`, [m2.id])), RLS, 'pas de suppression');
await assert.rejects(as(RE, () => q(`select public.rehab_message_retire($1)`, [m3.id])), /10 minutes/, 'message d’un autre');
await as(RE, () => q(`select public.rehab_message_retire($1)`, [forged.id]));
const gone = await one(`select body, retire_le from public.rehab_messages where id = $1`, [forged.id]);
assert.ok(gone.body === null && gone.retire_le, 'retiré : texte effacé, ligne gardée');
await db.exec(`set session_replication_role = replica; update public.rehab_messages set created_at = now() - interval '11 minutes' where id = ${m2.id}; set session_replication_role = default;`);   // la date gardée par la base
await assert.rejects(as(RE, () => q(`select public.rehab_message_retire($1)`, [m2.id])), /10 minutes/, 'trop tard');

// --- Non-lus ------------------------------------------------------------------------
const unread = (who) => as(who, async () => (await one(`select public.rehab_unread() n`)).n);
assert.equal(await unread(P.joueurPro), 2, 'joueur : réathlé et coach, pas le message retiré');
assert.equal(await unread(RE), 3, 'réathlé : joueur et coach (fil de Paul), admin (fil de Mina)');
await as(P.joueurPro, () => q(`select public.rehab_thread_read($1)`, [J.pro]));
assert.equal(await unread(P.joueurPro), 0, 'lu');
await as(P.joueurPro, () => q(`select public.rehab_thread_read($1)`, [J.mineure]));   // pas son fil : rien
assert.equal((await one(`select count(*)::int n from public.rehab_message_reads where user_id = $1`, [P.joueurPro])).n, 1);
const threads = await as(RE, async () => (await q(`select * from public.rehab_threads()`)).rows);
assert.deepEqual(threads.map(t => Number(t.player_id)), [J.pro, J.mineure], 'fils, le plus récent d’abord');
assert.equal(threads[0].apercu, 'Message retiré');
assert.equal(await as(P.coachPro, async () => (await one(`select count(*)::int n from public.rehab_message_reads`)).n), 0, 'ses lignes seulement');
await assert.rejects(as(null, () => q(`select public.rehab_unread()`)), /permission denied/, 'témoin fermé à anon');

// --- Notification « message reçu » ------------------------------------------------
const take = (who) => as(who, async () => (await one(`select public.message_notifs_take() r`)).r.messages);
const pushedTo = async (msgs) => (await q(`select user_id from public.push_subscriptions where id = any($1::bigint[]) order by user_id`,
  [msgs.flatMap(m => m.subs.map(s => s.id))])).rows.map(r => r.user_id);
await take(RE); await take(P.admin);   // vide les files de la mise en place
await q(`delete from public.message_notifs`);
let msgs = await take(P.coachPro);
assert.deepEqual(await pushedTo(msgs), [P.joueurPro], 'staff → le joueur');
assert.equal(msgs[0].url, 'ma-reathle.html?vue=messages');
assert.ok(!JSON.stringify(msgs).includes('Vu, merci'), 'jamais le texte');
assert.deepEqual(await take(P.coachPro), [], 'pris une seule fois');

await q(`delete from public.message_notifs`);
await take(P.joueurPro);   // ses messages de la mise en place
await q(`delete from public.message_notifs`);
await send(P.joueurPro, J.pro, 'Douleur 2/10');
msgs = await take(P.joueurPro);
assert.deepEqual(await pushedTo(msgs), [P.coachPro, RE, RE2].sort(), 'joueur → réathlés et staff qui a écrit (pas l’admin, pas un autre coach)');
assert.ok(msgs.every(m => m.title === 'Nouveau message de Paul PRO'));
assert.ok(msgs.some(m => m.url === `player-performance.html?id=${J.pro}&messages=1`) && msgs.some(m => m.url === `reathletisation.html?vue=messages&joueur=${J.pro}`));
assert.ok(!JSON.stringify(msgs).includes('Douleur'), 'jamais le texte');
await send(P.joueurPro, J.pro, 'Encore un');
assert.deepEqual(await take(P.joueurPro), [], 'moins de 5 minutes, pas lu : rien');
await as(RE, () => q(`select public.rehab_thread_read($1)`, [J.pro]));
await send(P.joueurPro, J.pro, 'Et un autre');
assert.deepEqual(await pushedTo(await take(P.joueurPro)), [RE], 'a lu depuis : prévenu à nouveau');
await q(`update public.message_notifs set pushed_at = now() - interval '6 minutes'`);
await send(P.joueurPro, J.pro, 'Plus tard');
assert.equal((await take(P.joueurPro)).length, 3, 'après 5 minutes : tous à nouveau');
await assert.rejects(take(null), /permission denied/, 'anonyme : fermé');
await assert.rejects(as(RE, () => q(`select * from public.message_notifs`)), RLS, 'file fermée');

// --- Règles lecteur ---------------------------------------------------------------------
for (const t of ['rehab_messages', 'rehab_message_reads', 'message_notifs']) {
  assert.equal((await one(`select count(*)::int n from pg_policies where tablename = $1 and policyname like 'lecteur_no_%' and permissive = 'RESTRICTIVE'`, [t])).n, 3, `3 règles lecteur : ${t}`);
}

// --- Retour arrière -------------------------------------------------------------------
await db.exec(sqlFile('lmfc_v87_retour.sql'));
await db.exec(sqlFile('lmfc_v87_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
assert.equal((await one(`select count(*)::int n from pg_publication_tables where pubname = 'supabase_realtime'`)).n, 0);
await db.exec(sqlFile('lmfc_v87.sql'));   // et de nouveau applicable
console.log('v87-sql : OK (fils, droits, retrait, non-lus, notifications, Realtime, règles lecteur, retour)');
