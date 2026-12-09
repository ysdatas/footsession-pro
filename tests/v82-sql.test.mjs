/* lmfc_v82.sql (« Blessé » d'office dans les séances) et son retour arrière,
   sur les migrations réelles (full-db.mjs) :
     - statut posé : séances de ses équipes à partir de « depuis » en « Blessé »
       d'office ; une présence notée par le staff jamais écrasée (sauf « Absent ») ;
       ni une autre équipe, ni un autre club, ni avant la date ;
     - statut déjà posé avant la migration : repris en la passant ;
     - le staff garde la main : un autre statut rend la ligne au staff ;
       « Absent » renvoyé par la feuille ne la remplace pas ; auto_blesse jamais
       posé par le staff ;
     - séance créée, déplacée, changée d'équipe, fusionnée ; joueur qui change
       d'équipe ; date d'effet changée ;
     - statut levé : lignes d'office du jour et après retirées, passées gardées ;
     - RPE plus demandée (player_session_ok, my_rpe_sessions) ;
     - fonctions internes fermées à l'API ; témoin fermé à anon ;
     - le retour rend l'état d'avant à l'identique (les « Blessé » écrits restent).
   Lancement : node tests/v82-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v82-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v81.sql' });
assert.equal(rest[0], 'lmfc_v82.sql', 'v82 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const rows = async (s, p) => (await q(s, p)).rows;
const DAY = `(now() at time zone 'Europe/Paris')::date`;
const day = async (n) => (await rows(`select (${DAY} + $1::int)::text d`, [n]))[0].d;
const sess = async (team, n, titre, club = 1) => Number((await rows(`insert into public.sessions (club_id, titre, date_seance, heure, team_id)
  values ($1, $2, ${DAY} + $3::int, '00:01', $4) returning id`, [club, titre, n, team]))[0].id);
const att = async (player, s) => (await rows(`select statut, present, auto_blesse from public.attendance where player_id = $1 and session_id = $2`, [player, s]))[0] || null;
const BL = { statut: 'blesse', present: false, auto_blesse: true };
const set = (uid, player, n = 0) => as(uid, async () => q(`select public.player_set_blesse($1, ${DAY} + $2::int)`, [player, n]));
const unset = (uid, player) => as(uid, () => q(`select public.player_unset_blesse($1)`, [player]));
const mark = (uid, player, s, statut, extra = '') => as(uid, () => q(`insert into public.attendance (player_id, session_id, statut${extra ? ', auto_blesse' : ''})
  values ($1, $2, $3${extra ? `, ${extra}` : ''}) on conflict (player_id, session_id) do update set statut = excluded.statut`, [player, s, statut]));
const ok = async (player, s) => (await rows(`select public.player_session_ok($1, $2) r`, [player, s]))[0].r;
const toRate = async () => (await as(P.joueurPro, () => rows('select session_id from public.my_rpe_sessions()'))).map(r => Number(r.session_id));

/* Séances : Pro il y a 5 jours, aujourd'hui, dans 3 et 7 jours ; N2 aujourd'hui ; Espoirs, U14 et autre club dans 3 jours. */
const proPast = await sess(T.pro, -5, 'Pro passée'), proToday = await sess(T.pro, 0, 'Pro du jour');
const proD3 = await sess(T.pro, 3, 'Pro J+3'), proD7 = await sess(T.pro, 7, 'Pro J+7');
const n2Today = await sess(T.n2, 0, 'N2 du jour'), espD3 = await sess(T.espoirs, 3, 'Espoirs J+3');
const u14D3 = await sess(T.u14, 3, 'U14 J+3'), autreD3 = await sess(T.autre, 3, 'Autre club', 2);

/* Avant la migration : un statut déjà posé (N2) et des présences notées par le coach Pro. */
await set(P.admin, J.n2, -2);
await mark(P.coachPro, J.pro, proToday, 'absent');
await mark(P.coachPro, J.pro, proD3, 'present');
assert.ok((await toRate()).includes(proToday), 'avant : RPE demandée pour la séance du jour');

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v82.sql'));
await db.exec(sqlFile('lmfc_v82.sql'));   // rejouable

/* Témoin, fonctions internes. */
await assert.rejects(as(null, () => q('select public.blesse_seances()')), /permission denied/, 'témoin fermé à anon');
assert.equal((await as(P.coachPro, () => rows('select public.blesse_seances() r')))[0].r, true);
for (const s of ['select public.blesse_sync(null, null)', `select * from public.blesse_due(${J.pro}, null)`]) {
  await assert.rejects(as(P.admin, () => q(s)), /permission denied/, `fermé à l’API : ${s}`);
}

/* Statut posé avant la migration : repris. */
assert.deepEqual(await att(J.n2, n2Today), BL, 'N2 : séance du jour en Blessé d’office');

/* Statut posé : séances Pro à partir d'aujourd'hui. */
await set(P.admin, J.pro);
assert.equal(await att(J.pro, proPast), null, 'avant la date : rien');
assert.deepEqual(await att(J.pro, proToday), BL, '« Absent » de départ : remplacé');
assert.deepEqual(await att(J.pro, proD3), { statut: 'present', present: true, auto_blesse: false }, 'noté présent par le coach : jamais écrasé');
assert.deepEqual(await att(J.pro, proD7), BL, 'séance à venir sans présence : Blessé');
for (const s of [espD3, u14D3, autreD3, n2Today]) assert.equal(await att(J.pro, s), null, `autre équipe ou autre club : rien (${s})`);

/* RPE plus demandée là où il est blessé ; toujours là où le coach l'a noté présent. */
assert.equal(await ok(J.pro, proToday), false, 'séance du jour : plus de RPE');
assert.equal(await ok(J.pro, proD3), true, 'noté présent : RPE demandée');
assert.ok(!(await toRate()).includes(proToday), 'my_rpe_sessions : plus la séance du jour');
await assert.rejects(as(P.joueurPro, () => q(`select public.rpe_set(${proToday}, 5)`)), /./, 'rpe_set refusé');

/* Le staff garde la main. */
await mark(P.coachPro, J.pro, proToday, 'absent');
assert.deepEqual(await att(J.pro, proToday), BL, '« Absent » renvoyé par la feuille : reste Blessé');
await as(P.coachPro, () => q(`update public.attendance set auto_blesse = true where player_id = $1 and session_id = $2`, [J.pro, proD3]));
assert.equal((await att(J.pro, proD3)).auto_blesse, false, 'auto_blesse jamais posé par le staff');
await mark(P.coachPro, J.pro, proD7, 'reprise');
assert.deepEqual(await att(J.pro, proD7), { statut: 'reprise', present: true, auto_blesse: false }, 'autre statut : la ligne est au staff');
await mark(P.coachPro, J.pro, proD7, 'absent');
assert.deepEqual(await att(J.pro, proD7), { statut: 'absent', present: false, auto_blesse: false }, 'ligne du staff : « Absent » s’applique');
assert.equal((await as(P.lecteur, () => q(`update public.attendance set statut = 'present' where player_id = ${J.pro}`))).affectedRows, 0, 'lecteur : rien changé');

/* Séance créée, changée d'équipe, déplacée, fusionnée. */
const proD10 = Number((await as(P.coachPro, () => rows(`insert into public.sessions (club_id, created_by, titre, date_seance, team_id)
  values (1, $1, 'Pro J+10', ${DAY} + 10, ${T.pro}) returning id`, [P.coachPro])))[0].id);
assert.deepEqual(await att(J.pro, proD10), BL, 'séance créée par le coach : Blessé d’office');
await mark(P.coachPro, J.pro, proD10, 'absent');   // la feuille d'une nouvelle séance envoie « Absent » pour tous
assert.deepEqual(await att(J.pro, proD10), BL, 'nouvelle séance : la feuille ne l’efface pas');
await q(`update public.sessions set team_id = ${T.espoirs} where id = ${proD10}`);
assert.equal(await att(J.pro, proD10), null, 'changée d’équipe : retirée');
await q(`update public.sessions set team_id = ${T.pro}, other_team_ids = '{}' where id = ${proD10}`);
assert.deepEqual(await att(J.pro, proD10), BL, 'rendue à Pro : de nouveau Blessé');
await q(`update public.sessions set date_seance = ${DAY} - 3 where id = ${proD10}`);
assert.equal(await att(J.pro, proD10), null, 'déplacée avant la date : retirée');
await q(`update public.sessions set date_seance = ${DAY} + 10 where id = ${proD10}`);
await q(`update public.sessions set fusionnee_dans = ${proD3}, fusionnee_le = now() where id = ${proD10}`);
assert.equal(await att(J.pro, proD10), null, 'fusionnée : retirée');

/* Joueur à deux équipes (U17 + Espoirs) ; il quitte les Espoirs. */
await set(P.coachEsp, J.mixte);
assert.deepEqual(await att(J.mixte, espD3), BL, 'Espoirs, son équipe associée : Blessé');
await q(`update public.players set other_team_ids = '{}' where id = ${J.mixte}`);
assert.equal(await att(J.mixte, espD3), null, 'il quitte les Espoirs : retirée');

/* Date d'effet : reculée, la séance passée suit ; avancée, elle part. */
await set(P.admin, J.pro, -10);
assert.deepEqual(await att(J.pro, proPast), BL, 'date reculée : séance passée remplie');
await set(P.admin, J.pro, -1);
assert.equal(await att(J.pro, proPast), null, 'date avancée : la ligne d’office d’avant part');
await set(P.admin, J.pro, -10);

/* Statut levé : du jour et après retirées, passées gardées, celles du staff intactes. */
await unset(P.admin, J.pro);
assert.deepEqual(await att(J.pro, proPast), BL, 'séance passée : garde Blessé');
assert.equal(await att(J.pro, proToday), null, 'séance du jour : retirée (Absent par défaut)');
assert.deepEqual(await att(J.pro, proD3), { statut: 'present', present: true, auto_blesse: false }, 'ligne du staff : intacte');
assert.equal(await att(J.pro, proD7), null, '« Absent » vaut vide : repris d’office au changement de date, puis retiré');
assert.equal(await ok(J.pro, proToday), true, 'RPE de nouveau demandée');
assert.equal((await rows(`select count(*)::int n from public.trash where tbl = 'attendance'`))[0].n, 0, 'rien dans la corbeille');

/* Fiche supprimée alors qu'il est blessé : sans erreur. */
await set(P.admin, J.n2, 0);
await q(`delete from public.players where id = ${J.n2}`);
assert.equal((await rows(`select count(*)::int n from public.attendance where player_id = ${J.n2}`))[0].n, 0);

/* Retour arrière : les « Blessé » écrits restent. */
await set(P.admin, J.pro);
await db.exec(sqlFile('lmfc_v82_retour.sql'));
await db.exec(sqlFile('lmfc_v82_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
const statut = async (s) => (await rows(`select statut from public.attendance where player_id = ${J.pro} and session_id = ${s}`))[0]?.statut;
assert.equal(await statut(proToday), 'blesse', 'présence écrite : reste');
assert.equal(await ok(J.pro, proToday), true, 'retour : RPE de nouveau demandée');
await db.exec(sqlFile('lmfc_v82.sql'));
assert.equal((await att(J.pro, proToday)).statut, 'blesse', 'repassée : sans erreur');
console.log('v82-sql : OK (Blessé d’office, staff jamais écrasé, séances et équipes qui changent, statut levé, RPE, retour)');
