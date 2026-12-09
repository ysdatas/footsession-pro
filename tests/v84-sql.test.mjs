/* lmfc_v84.sql (séances de réathlétisation) et son retour arrière, sur les
   migrations réelles (full-db.mjs) :
     - lecture : admin et réathlés, tout le club ; coach, prépa, analyste, les
       séances de leurs joueurs ; jamais le lecteur, le joueur en direct, un
       autre club, anon ;
     - écriture : le réathlé ses séances, l'admin toutes ; joueurs attribués
       du club, non extérieurs ; modèle sans date ni joueur ; pas de mise à
       jour directe des réponses ;
     - joueur : my_rehab_sessions (sans les notes du staff), rehab_session_done
       (J à J+2, RPE 1 à 10, annuler) ;
     - notifications par la file du calendrier : prévue, modifiée, retirée,
       supprimée ; un ajout n'est pas doublé d'une modification ; rien pour le
       passé, un modèle, un joueur sans compte ; titres de réathlé ;
     - corbeille : séance, blocs et joueurs, restaurés ; trois règles lecteur ;
     - le retour rend l'état d'avant à l'identique.
   Lancement : node tests/v84-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v84-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v83.sql' });
assert.equal(rest[0], 'lmfc_v84.sql', 'v84 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
const RE = '00000000-0000-0000-0000-000000000030', RE2 = '00000000-0000-0000-0000-000000000031', ANALYSTE = '00000000-0000-0000-0000-000000000032';
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${RE}', 'reathle@test.fr', now()), ('${RE2}', 'reathle2@test.fr', now()), ('${ANALYSTE}', 'analyste@test.fr', now());
update public.profiles set club_id = 1, role = 'reathle' where id in ('${RE}', '${RE2}');
update public.profiles set club_id = 1, role = 'analyste' where id = '${ANALYSTE}';
update public.profiles set team_ids = '{${T.n2}}' where id = '${ANALYSTE}';
insert into public.players (club_id, nom, prenom, team_id, exterieur) values (1, 'EXTERIEUR', 'Eric', null, true);
insert into public.push_subscriptions (user_id, club_id, endpoint, p256dh, auth) values
 ('${P.joueurPro}', 1, 'https://fcm.googleapis.com/fcm/send/pro', repeat('A', 87), repeat('B', 22)),
 ('${P.joueurU14}', 1, 'https://fcm.googleapis.com/fcm/send/u14', repeat('C', 87), repeat('D', 22));
`);
const ext = Number((await one(`select id from public.players where nom = 'EXTERIEUR'`)).id);
const day = async (n) => (await one(`select ((now() at time zone 'Europe/Paris')::date + $1::int)::text d`, [n])).d;
const today = await day(0), tomorrow = await day(1), later = await day(5), old = await day(-10);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v84.sql'));
await db.exec(sqlFile('lmfc_v84.sql'));   // rejouable

const BLOCKS = [{ titre: 'Gainage', consignes: 'Dos plat', series: 3, duree_sec: 30, repos_sec: 30 }, { titre: 'Squat', series: 3, repetitions: '10', charge: '20 kg' }];
const save = (uid, id, data) => as(uid, async () => Number((await one(`select public.rehab_session_save($1, $2::jsonb) id`, [id, JSON.stringify(data)])).id));
const seenS = (uid) => as(uid, async () => (await q(`select titre from public.rehab_sessions order by id`)).rows.map(r => r.titre));
const notifs = async () => (await q(`select player_id, action from public.calendar_notifs where kind = 'reathle' and sent_at is null order by player_id, action`)).rows
  .map(r => `${r.player_id}:${r.action}`);
const take = (uid) => as(uid, async () => (await one(`select public.calendar_notifs_take(12) t`)).t);
const RLS = /row-level security|42501|permission denied|ne pouvez pas/;

/* Témoin. */
await assert.rejects(as(null, () => q(`select * from public.my_rehab_sessions()`)), /permission denied/, 'témoin fermé à anon');

/* Création par le réathlé : séance, blocs, joueurs ; notification « prévue ». */
const s1 = await save(RE, null, { titre: ' Réathlé S1 ', date_seance: tomorrow, heure: '10:00', duree_min: 45, lieu: 'Salle',
  objectif: 'Reprise', notes_staff: 'Note interne', players: [J.pro, J.mineure, J.mixte], blocks: BLOCKS });
assert.deepEqual(await one(`select titre, club_id::int c, created_by, modele from public.rehab_sessions where id = ${s1}`),
  { titre: 'Réathlé S1', c: 1, created_by: RE, modele: false }, 'titre nettoyé, club et auteur posés');
assert.deepEqual((await q(`select titre, ordre, club_id::int c from public.rehab_blocks where session_id = ${s1} order by ordre`)).rows,
  [{ titre: 'Gainage', ordre: 0, c: 1 }, { titre: 'Squat', ordre: 1, c: 1 }], 'blocs dans l’ordre, club de la séance');
assert.deepEqual(await notifs(), [`${J.pro}:ajout`, `${J.mineure}:ajout`], 'prévue : les joueurs avec un compte (pas Max, sans compte)');
const t1 = await take(RE);
assert.equal(t1.messages.length, 2);
assert.equal(t1.messages[0].title, 'Séance de réathlé prévue');
assert.match(t1.messages[0].body, /^Réathlé S1 · .+ à 10h00$/);
assert.deepEqual(await notifs(), [], 'envoyées');

/* Lecture. */
const s2 = await save(RE2, null, { titre: 'Réathlé N2', date_seance: tomorrow, players: [J.n2] });
assert.deepEqual(await seenS(RE), ['Réathlé S1', 'Réathlé N2'], 'réathlé : tout le club');
assert.deepEqual(await seenS(RE2), ['Réathlé S1', 'Réathlé N2']);
assert.deepEqual(await seenS(P.admin), ['Réathlé S1', 'Réathlé N2'], 'admin : tout le club');
assert.deepEqual(await seenS(P.coachPro), ['Réathlé S1'], 'coach Pro : celle de son joueur');
assert.deepEqual(await seenS(P.prepaU14), ['Réathlé S1'], 'prépa U14 : celle de sa joueuse');
assert.deepEqual(await seenS(ANALYSTE), ['Réathlé N2'], 'analyste N2 : la sienne');
assert.deepEqual(await seenS(P.coachEsp), ['Réathlé S1'], 'coach Espoirs : Max joue aussi en Espoirs');
assert.deepEqual(await seenS(P.coachU17), ['Réathlé S1'], 'coach U17 : Max');
for (const who of [P.lecteur, P.lecteurU17, P.joueurPro, P.adminB, P.coachSans]) assert.deepEqual(await seenS(who), [], `rien pour ${who}`);
assert.deepEqual(await as(P.coachPro, async () => (await q(`select player_id::int p from public.rehab_session_players where session_id = ${s1} order by 1`)).rows.map(r => r.p)),
  [J.pro], 'coach Pro : seulement la ligne de son joueur');
assert.equal((await as(P.coachPro, () => one(`select count(*)::int n from public.rehab_blocks where session_id = ${s1}`))).n, 2, 'coach : les blocs de la séance qu’il voit');
assert.equal((await as(P.lecteur, () => one(`select count(*)::int n from public.rehab_blocks`))).n, 0, 'lecteur : aucun bloc');
await assert.rejects(as(null, () => q(`select 1 from public.rehab_sessions`)), /permission denied/, 'anon : refusé');

/* Écriture. */
await assert.rejects(save(RE2, s1, { titre: 'Pris', date_seance: tomorrow }), /introuvable, ou vous ne pouvez pas/, 'réathlé : pas la séance d’un autre');
await assert.rejects(save(P.coachPro, null, { titre: 'Coach', date_seance: tomorrow }), RLS, 'coach : ne crée pas');
await assert.rejects(save(P.lecteur, null, { titre: 'Lecteur', date_seance: tomorrow }), RLS, 'lecteur : ne crée pas');
await assert.rejects(save(P.joueurPro, null, { titre: 'Joueur', date_seance: tomorrow }), RLS, 'joueur : ne crée pas');
await assert.rejects(save(RE, null, { titre: 'Ext', date_seance: tomorrow, players: [ext] }), RLS, 'extérieur : refusé');
await assert.rejects(save(RE, null, { titre: 'Autre club', date_seance: tomorrow, players: [J.autre] }), RLS, 'autre club : refusé');
await assert.rejects(save(RE, null, { titre: '', date_seance: tomorrow }), /check/, 'titre obligatoire');
await assert.rejects(save(RE, null, { titre: 'Sans date' }), /date de la séance est obligatoire/);
await assert.rejects(save(RE, null, { titre: 'Modèle', modele: true, players: [J.pro] }), /attribué à personne/);
await assert.rejects(as(RE, () => q(`update public.rehab_session_players set rpe = 5`)), /permission denied/, 'réponses : pas de mise à jour directe');
await as(RE, () => q(`update public.rehab_sessions set club_id = 2, created_by = '${RE2}' where id = ${s1}`));
assert.deepEqual(await one(`select club_id::int c, created_by from public.rehab_sessions where id = ${s1}`), { c: 1, created_by: RE }, 'club et auteur : ne changent pas');
assert.equal((await as(P.admin, () => q(`update public.rehab_sessions set objectif = 'Admin' where id = ${s2}`))).affectedRows, 1, 'admin : toutes');
assert.equal((await as(P.coachPro, () => q(`update public.rehab_sessions set objectif = 'X' where id = ${s1}`))).affectedRows, 0, 'coach : lecture seule');
assert.equal((await as(P.coachPro, () => q(`delete from public.rehab_session_players where session_id = ${s1}`))).affectedRows, 0, 'coach : ne retire personne');
const rules = (await q(`select tablename, policyname from pg_policies where tablename like 'rehab%' and permissive = 'RESTRICTIVE' order by 1, 2`)).rows;
assert.deepEqual(rules.map(r => `${r.tablename}.${r.policyname}`), ['rehab_blocks', 'rehab_session_players', 'rehab_sessions']
  .flatMap(t => ['lecteur_no_delete', 'lecteur_no_insert', 'lecteur_no_update'].map(p => `${t}.${p}`)), 'trois règles lecteur par table');

/* Modèle : répertoire, sans date ni joueur ; une séance faite d'après lui. */
const m1 = await save(RE, null, { titre: 'Modèle genou', modele: true, date_seance: tomorrow, duree_min: 40, blocks: BLOCKS });
assert.deepEqual(await one(`select date_seance, modele from public.rehab_sessions where id = ${m1}`), { date_seance: null, modele: true }, 'modèle : la date est ignorée');
const fromModel = await save(RE, null, { titre: 'Modèle genou', date_seance: later, cree_depuis: m1, players: [J.pro], blocks: BLOCKS });
assert.equal(Number((await one(`select cree_depuis from public.rehab_sessions where id = ${fromModel}`)).cree_depuis), m1);
await take(RE);
await assert.rejects(as(RE, () => q(`update public.rehab_sessions set modele = true, date_seance = null where id = ${fromModel}`)), /retirez d’abord les joueurs/);

/* Modification : ajout sans doublon, retrait, déplacement. */
await save(RE, s1, { titre: 'Réathlé S1', date_seance: tomorrow, heure: '11:00', duree_min: 45, players: [J.pro, J.mixte], blocks: BLOCKS.slice(0, 1) });
assert.deepEqual(await notifs(), [`${J.pro}:modif`, `${J.mineure}:annul`], 'heure changée : modifiée ; Mina retirée : annulée');
assert.equal((await one(`select count(*)::int n from public.rehab_blocks where session_id = ${s1}`)).n, 1, 'blocs remplacés');
assert.equal((await one(`select count(*)::int n from public.trash where root_tbl = 'rehab_blocks' or tbl = 'rehab_blocks'`)).n, 0, 'bloc retiré seul : pas dans la corbeille');
await take(RE);
await save(RE, s1, { titre: 'Réathlé S1', date_seance: later, heure: '11:00', duree_min: 45, players: [J.pro, J.mineure], blocks: BLOCKS });
assert.deepEqual(await notifs(), [`${J.pro}:modif`, `${J.mineure}:ajout`], 'déplacée et Mina remise : une seule notification chacun');
await take(RE);
const past = await save(RE, null, { titre: 'Passée', date_seance: old, players: [J.pro] });
assert.deepEqual(await notifs(), [], 'séance passée : rien');

/* Le joueur : ses séances, sans les notes du staff ; « faite » de J à J+2. */
const mine = (uid) => as(uid, async () => (await q(`select * from public.my_rehab_sessions()`)).rows);
const rows = await mine(P.joueurPro);
assert.deepEqual(rows.map(r => r.titre), ['Passée', 'Réathlé S1', 'Modèle genou'], 'joueur Pro : ses séances, par date et heure (pas le modèle)');
assert.ok(!('notes_staff' in rows[0]), 'pas de notes du staff');
assert.equal(rows[1].blocks.length, 2);
assert.deepEqual(rows[1].blocks[1], { titre: 'Squat', consignes: null, series: 3, repetitions: '10', duree_sec: null, repos_sec: null, charge: '20 kg' });
assert.deepEqual((await as(P.joueurPro, () => q(`select titre from public.my_rehab_sessions($1, $2)`, [tomorrow, later]))).rows.map(r => r.titre), ['Réathlé S1', 'Modèle genou'], 'période');
assert.deepEqual((await mine(P.joueurU14)).map(r => r.titre), ['Réathlé S1'], 'Mina : la sienne');
assert.deepEqual(await mine(P.coachPro), [], 'staff : rien par cette fonction');
const done = (uid, s, rpe, txt = null) => as(uid, () => q(`select public.rehab_session_done($1, $2, $3)`, [s, rpe, txt]));
await assert.rejects(done(P.joueurPro, s1, 6), /jour même et les deux jours suivants/, 'future : pas encore');
await assert.rejects(done(P.joueurPro, past, 6), /jour même et les deux jours suivants/, 'trop ancienne');
await assert.rejects(done(P.joueurU14, s2, 6), /introuvable pour ce joueur/, 'pas la sienne');
await assert.rejects(done(P.coachPro, s1, 6), /introuvable pour ce joueur/, 'staff : non');
await q(`update public.rehab_sessions set date_seance = (now() at time zone 'Europe/Paris')::date where id = ${s1}`);   // superutilisateur : pas de notification
assert.deepEqual(await notifs(), [], 'SQL Editor : rien');
await assert.rejects(done(P.joueurPro, s1, 11), /de 1 à 10/);
await done(P.joueurPro, s1, 6, '  Genou un peu raide  ');
const r1 = await one(`select rpe, ressenti, fait_le is not null f from public.rehab_session_players where session_id = ${s1} and player_id = ${J.pro}`);
assert.deepEqual(r1, { rpe: 6, ressenti: 'Genou un peu raide', f: true }, 'faite, RPE, ressenti');
assert.deepEqual(await as(P.coachPro, () => one(`select rpe from public.rehab_session_players where session_id = ${s1} and player_id = ${J.pro}`)), { rpe: 6 }, 'le coach lit la RPE');
await done(P.joueurPro, s1, null);
assert.deepEqual(await one(`select rpe, ressenti, fait_le from public.rehab_session_players where session_id = ${s1} and player_id = ${J.pro}`),
  { rpe: null, ressenti: null, fait_le: null }, 'pas faite : tout est effacé');
await done(P.joueurPro, s1, 7);
await assert.rejects(as(P.joueurPro, () => q(`update public.rehab_session_players set rpe = 1`)), /permission denied/);

/* Suppression : annulée, corbeille, restauration. */
await as(RE, () => q(`update public.rehab_sessions set date_seance = $1 where id = ${s1}`, [tomorrow]));
await take(RE);
assert.equal((await as(RE2, () => q(`delete from public.rehab_sessions where id = ${s1}`))).affectedRows, 0, 'réathlé : pas celle d’un autre');
assert.equal((await as(RE, () => q(`delete from public.rehab_sessions where id = ${s1}`))).affectedRows, 1);
assert.deepEqual(await notifs(), [`${J.pro}:annul`, `${J.mineure}:annul`], 'supprimée : annulée pour chacun, une fois');
assert.equal((await take(RE)).messages[0].title, 'Séance de réathlé annulée');
const trash = (uid) => as(uid, async () => (await q(`select tbl from public.trash where coalesce(root_tbl, '') = 'rehab_sessions' order by id`)).rows.map(r => r.tbl));
assert.deepEqual((await trash(RE)).sort(), ['rehab_blocks', 'rehab_blocks', 'rehab_session_players', 'rehab_session_players', 'rehab_sessions'], 'corbeille : séance, blocs, joueurs');
assert.deepEqual(await trash(P.coachPro), [], 'coach : pas dans sa corbeille');
const root = Number((await one(`select id from public.trash where tbl = 'rehab_sessions' and root_id is null`)).id);
await as(RE, () => q(`select public.trash_restore(array[${root}]::bigint[])`));
assert.equal((await one(`select count(*)::int n from public.rehab_blocks where session_id = ${s1}`)).n, 2, 'restaurée avec ses blocs');
assert.deepEqual(await one(`select rpe from public.rehab_session_players where session_id = ${s1} and player_id = ${J.pro}`), { rpe: 7 }, 'et la réponse du joueur');
assert.deepEqual(await notifs(), [`${J.pro}:ajout`, `${J.mineure}:ajout`], 'restaurée : de nouveau prévue');
await take(RE);

/* Fiche du joueur supprimée : ses lignes partent, la séance reste. */
await q(`delete from public.players where id = ${J.n2}`);
assert.equal((await one(`select count(*)::int n from public.rehab_session_players where player_id = ${J.n2}`)).n, 0);
assert.equal((await one(`select count(*)::int n from public.rehab_sessions`)).n, 5);

/* Fonctions internes fermées à l'API. */
for (const f of ['rehab_notify(1, \'ajout\')', 'rehab_sessions_keep()', 'rehab_child_keep()']) {
  await assert.rejects(as(P.admin, () => q(`select public.${f}`)), /permission denied|trigger functions can only be called/, `fermée : ${f}`);
}

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v84_retour.sql'));
await db.exec(sqlFile('lmfc_v84_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
assert.equal((await one(`select count(*)::int n from public.trash where tbl like 'rehab%'`)).n, 0);
await db.exec(sqlFile('lmfc_v84.sql'));
console.log('v84-sql : OK (lecture, écriture, modèles, joueur, notifications, corbeille, règles lecteur, retour)');
