/* lmfc_v92.sql (messagerie du club) et son retour arrière, sur les migrations
   réelles (full-db.mjs) :
     - qui écrit à qui : staff entre eux et vers les joueurs qu'il voit ; joueur
       vers le staff seulement, une personne à la fois ; jamais le lecteur (ni
       écrire ni être choisi), un autre club ;
     - à deux : la conversation est reprise ; groupe : titre, ajout par le staff,
       renommer, quitter (la dernière personne emporte la conversation) ;
     - lecture par les membres seulement ; auteur, club, date posés par la base ;
       non-lus, lu ; retrait par l'auteur dans les 10 minutes ;
     - notification : les autres membres, une fois par 5 minutes tant que non lu ;
     - annuaire ; aucune écriture directe hors message ; trois règles lecteur ;
     - rejouable, témoin fermé à anon, retour à l'identique.
   Lancement : node tests/v92-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v92-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v91.sql' });
assert.equal(rest[0], 'lmfc_v92.sql', 'v92 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const rows = async (s, p) => (await q(s, p)).rows;
const one = async (s, p) => (await rows(s, p))[0];
const RE = '00000000-0000-0000-0000-000000000030';
const KEY = 'B'.repeat(87), AUTH = 'a'.repeat(22);
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now());
update public.profiles set club_id = 1, role = 'reathle', nom = 'Rémi Réathlé' where id = '${RE}';
update public.profiles set nom = 'Alice Admin' where id = '${P.admin}';
update public.profiles set nom = 'Carl Coach' where id = '${P.coachPro}';
update public.profiles set nom = 'Paula Prépa' where id = '${P.prepaPro}';
insert into public.push_subscriptions (club_id, user_id, endpoint, p256dh, auth)
  values (1, '${P.joueurPro}', 'https://fcm.googleapis.com/fcm/send/1', '${KEY}', '${AUTH}');
create publication supabase_realtime;
`);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v92.sql'));
await db.exec(sqlFile('lmfc_v92.sql'));   // rejouable

await assert.rejects(as(null, () => q('select * from public.club_conversations_list()')), /permission denied/, 'témoin fermé à anon');
const start = (uid, users, titre = null) => as(uid, async () => Number((await one('select public.club_conversation_start($1::uuid[], $2) id', [users, titre])).id));
const send = (uid, conv, body) => as(uid, async () => one('insert into public.club_messages (conversation_id, body) values ($1, $2) returning *', [conv, body]));
const list = (uid) => as(uid, () => rows('select id, titre, groupe, membres, auteur, apercu, non_lus from public.club_conversations_list()'));
const msgs = (uid, conv) => as(uid, async () => (await rows('select body from public.club_messages where conversation_id = $1 order by id', [conv])).map(r => r.body));
const NO = /Vous ne pouvez pas écrire à l’une de ces personnes/;

assert.equal((await one(`select count(*)::int n from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'club_messages'`)).n, 1, 'Realtime');

/* Qui écrit à qui. */
const c1 = await start(P.coachPro, [P.prepaPro]);
assert.equal(await start(P.prepaPro, [P.coachPro]), c1, 'à deux : la conversation est reprise, dans les deux sens');
const cJ = await start(P.coachPro, [P.joueurPro]);
assert.ok(cJ !== c1);
await assert.rejects(start(P.coachPro, [P.joueurU14]), NO, 'coach : pas un joueur d’une autre équipe');
assert.ok(await start(P.admin, [P.joueurU14]), 'admin : tout joueur du club');
assert.equal(await start(P.joueurPro, [P.coachPro]), cJ, 'joueur : écrit au staff (conversation reprise)');
await assert.rejects(start(P.joueurPro, [P.joueurU14]), NO, 'joueur : jamais à un autre joueur');
await assert.rejects(start(P.joueurPro, [P.coachPro, P.admin]), /une personne à la fois/, 'joueur : pas de groupe');
await assert.rejects(start(P.coachPro, [P.lecteur]), NO, 'le lecteur ne se choisit pas');
await assert.rejects(start(P.lecteur, [P.coachPro]), /pas ouverte/, 'le lecteur n’écrit pas');
await assert.rejects(start(P.coachPro, [P.adminB]), NO, 'pas un autre club');
await assert.rejects(start(P.coachPro, []), /au moins une personne/);

/* Messages. */
const m1 = await send(P.coachPro, c1, '  Séance décalée à 10 h  ');
assert.equal(m1.body, 'Séance décalée à 10 h', 'texte nettoyé');
assert.equal(m1.auteur, 'Carl Coach', 'auteur posé par la base');
assert.equal(Number(m1.club_id), 1);
await assert.rejects(send(P.admin, c1, 'intrus'), /row-level security/, 'hors de la conversation : refusé');
await assert.rejects(as(P.coachPro, () => q(`insert into public.club_messages (conversation_id, body, sender) values (${c1}, 'x', '${P.admin}')`)), /permission denied/, 'pas d’auteur choisi');
assert.deepEqual(await msgs(P.prepaPro, c1), ['Séance décalée à 10 h'], 'le membre lit');
assert.deepEqual(await msgs(P.admin, c1), [], 'les autres non, même l’admin');
let l = await list(P.prepaPro);
assert.equal(l.find(x => Number(x.id) === c1).non_lus, 1, 'non lu');
assert.equal(l.find(x => Number(x.id) === c1).membres[0].nom, 'Carl Coach');
assert.equal((await list(P.coachPro)).find(x => Number(x.id) === c1).non_lus, 0, 'ses propres messages ne comptent pas');
await as(P.prepaPro, () => q('select public.club_conversation_read($1)', [c1]));
assert.equal((await as(P.prepaPro, () => one('select public.club_unread() n'))).n, 0, 'lu');

/* Joueur. */
await send(P.joueurPro, cJ, 'Je serai en retard');
assert.deepEqual(await msgs(P.coachPro, cJ), ['Je serai en retard']);
assert.deepEqual((await list(P.joueurPro)).map(x => Number(x.id)), [cJ], 'le joueur : ses conversations seulement');

/* Groupe. */
const g = await start(P.admin, [P.coachPro, P.prepaPro, RE], 'Staff pro');
assert.equal((await list(P.admin)).find(x => Number(x.id) === g).groupe, true);
await assert.rejects(as(P.coachPro, () => q('select public.club_conversation_add($1, $2::uuid[])', [g, [P.joueurU14]])), /ajouter l’une de ces personnes/, 'coach : pas un joueur d’une autre équipe');
assert.equal((await as(P.coachPro, () => one('select public.club_conversation_add($1, $2::uuid[]) n', [g, [P.joueurPro]]))).n, 1);
await assert.rejects(as(P.joueurPro, () => q('select public.club_conversation_add($1, $2::uuid[])', [g, [P.admin]])), /Vous ne pouvez pas ajouter/, 'un joueur n’ajoute personne');
await assert.rejects(as(P.coachPro, () => q('select public.club_conversation_add($1, $2::uuid[])', [c1, [P.admin]])), /Vous ne pouvez pas ajouter/, 'conversation à deux : pas d’ajout');
await as(RE, () => q('select public.club_conversation_rename($1, $2)', [g, 'Staff Pro 2026']));
assert.equal((await list(P.admin)).find(x => Number(x.id) === g).titre, 'Staff Pro 2026');
await as(RE, () => q('select public.club_conversation_leave($1)', [g]));
assert.ok(!(await list(RE)).some(x => Number(x.id) === g), 'parti : il ne la voit plus');

/* Retrait. */
const m2 = await send(P.coachPro, c1, 'Erreur');
await assert.rejects(as(P.prepaPro, () => q('select public.club_message_retire($1)', [m2.id])), /Seul son auteur/);
await as(P.coachPro, () => q('select public.club_message_retire($1)', [m2.id]));
assert.deepEqual(await msgs(P.prepaPro, c1), ['Séance décalée à 10 h', null], 'retiré : la ligne reste, sans texte');
// La date est gardée par la base : on la vieillit sans le déclencheur.
await db.exec(`set session_replication_role = replica; update public.club_messages set created_at = now() - interval '11 minutes' where id = ${m1.id};
  set session_replication_role = origin;`);
await assert.rejects(as(P.coachPro, () => q('select public.club_message_retire($1)', [m1.id])), /10 minutes/, 'trop tard');

/* Notification. */
const take = (uid) => as(uid, async () => (await one('select public.club_message_notifs_take() r')).r.messages);
await send(P.coachPro, cJ, 'Rendez-vous 9 h');
let n = await take(P.coachPro);
assert.deepEqual(n.map(x => [x.title, x.url]), [['Nouveau message de Carl Coach', `mes-messages.html?c=${cJ}`]], 'le joueur (seul appareil connu), vers sa page');
assert.ok(!JSON.stringify(n).includes('Rendez-vous'), 'jamais le texte');
await send(P.coachPro, cJ, 'Et 9 h 30');
assert.deepEqual(await take(P.coachPro), [], 'pas deux fois en 5 minutes sans lecture');
await as(P.joueurPro, () => q('select public.club_conversation_read($1)', [cJ]));
await send(P.coachPro, cJ, 'Encore');
assert.equal((await take(P.coachPro)).length, 1, 'lu depuis : notifié à nouveau');

/* Annuaire. */
const dir = async (uid) => (await as(uid, () => rows('select user_id, nom, joueur, detail from public.club_message_directory()')));
const dc = await dir(P.coachPro);
assert.ok(dc.some(r => r.user_id === P.admin) && dc.some(r => r.user_id === P.joueurPro), 'coach : staff et ses joueurs');
assert.ok(!dc.some(r => r.user_id === P.joueurU14 || r.user_id === P.lecteur || r.user_id === P.coachPro), 'ni autre équipe, ni lecteur, ni lui-même');
const dj = await dir(P.joueurPro);
assert.ok(dj.every(r => !r.joueur) && dj.some(r => r.user_id === P.coachPro), 'joueur : le staff seulement');
assert.deepEqual(await dir(P.lecteur), [], 'lecteur : personne');

/* Aucune écriture directe hors message ; règles lecteur. */
for (const s of [`insert into public.club_conversations (club_id) values (1)`, `update public.club_conversations set titre = 'x'`,
  `insert into public.club_conversation_members (conversation_id, user_id) values (${c1}, '${P.admin}')`,
  `update public.club_messages set body = 'x'`, `delete from public.club_messages`]) {
  await assert.rejects(as(P.coachPro, () => q(s)), /permission denied/, `écriture directe refusée : ${s}`);
}
for (const t of ['club_conversations', 'club_conversation_members', 'club_messages']) {
  const r = (await rows(`select policyname from pg_policies where tablename = $1 and permissive = 'RESTRICTIVE' order by 1`, [t])).map(x => x.policyname);
  assert.deepEqual(r, ['lecteur_no_delete', 'lecteur_no_insert', 'lecteur_no_update'], `trois règles lecteur : ${t}`);
}
await assert.rejects(as(P.coachPro, () => q(`select * from public.club_msg_person('${P.admin}')`)), /permission denied/, 'qui est qui : interne');

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v92_retour.sql'));
await db.exec(sqlFile('lmfc_v92_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
await db.exec(sqlFile('lmfc_v92.sql'));
console.log('v92-sql : OK (qui écrit à qui, à deux, groupe, lecture, non-lus, retrait, notification, annuaire, règles lecteur, retour)');
