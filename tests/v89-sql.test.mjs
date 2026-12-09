/* lmfc_v89.sql (vidéo du match selon « Accès des joueurs », temps réellement regardé,
   joueur du club ajouté à son équipe par le coach) et son retour arrière, sur les
   migrations réelles (full-db.mjs) :
     - match fermé : ni la vidéo du match ni ses séquences pour le joueur ; ouvert : oui ;
       ses vidéos hors match toujours ; le staff voit lesquelles le joueur ne voit pas ;
     - lecture d'une vidéo fermée refusée ; tranches cumulées (bornées) ; part vue sur
       les tranches, pas sur le curseur ; courbe pour le staff seulement ;
     - annuaire du club au staff qui modifie ; ajout à une de ses équipes seulement ;
     - rejouable, témoin fermé à anon, retour à l'identique.
   Lancement : node tests/v89-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, T, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v89-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db } = await fullDb(pg, { until: 'lmfc_v79.sql' });
await db.exec(sqlFile('lmfc_v83.sql'));   // après lmfc_v83.sql (indépendante de v80 à v88)
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const one = async (s, p) => (await q(s, p)).rows[0];
await db.exec(`
insert into public.matches (id, club_id, created_by, team_id, date_match, adversaire) overriding system value values
  (901, 1, '${P.coachPro}', ${T.pro}, current_date - 1, 'LENS');
insert into public.player_videos (id, club_id, player_id, titre, storage_path, match_id, duree_sec) overriding system value values
  (501, 1, ${J.pro}, 'LENS', 'r2/1/1/1700000001.mp4', 901, 100), (502, 1, ${J.pro}, 'Placement', 'r2/1/1/1700000002.mp4', null, 100);
insert into public.video_sequences (id, club_id, player_id, video_id, label, start_sec, end_sec) overriding system value values
  (601, 1, ${J.pro}, 501, 'Capsule 1', 10, 20), (602, 1, ${J.pro}, 502, 'Placement 1', 0, 10);
`);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v89.sql'));
await db.exec(sqlFile('lmfc_v89.sql'));   // rejouable

await assert.rejects(as(null, () => q('select public.video_watch_curve(501)')), /permission denied/, 'témoin fermé à anon');

/* 1) La vidéo du match suit « Accès des joueurs ». */
const seen = (uid) => as(uid, async () => ({
  videos: (await q('select id from public.player_videos order by id')).rows.map(r => Number(r.id)),
  seqs: (await q('select id from public.video_sequences order by id')).rows.map(r => Number(r.id)) }));
assert.deepEqual(await seen(P.joueurPro), { videos: [502], seqs: [602] }, 'match fermé (personne) : ni sa vidéo ni ses séquences');
assert.deepEqual((await as(P.coachPro, () => one('select public.match_videos_hidden($1) h', [J.pro]))).h.map(Number), [501], 'le staff voit laquelle est cachée');
assert.deepEqual((await as(P.joueurPro, () => one('select public.match_videos_hidden($1) h', [J.pro]))).h, [], 'rien au joueur');
await assert.rejects(as(P.joueurPro, () => q('select public.track_video_view(501)')), /introuvable/, 'pas de lecture sur une vidéo fermée');

await q(`update public.matches set acces_joueurs = 'selection', acces_joueurs_ids = '{${J.mixte}}' where id = 901`);
assert.deepEqual((await seen(P.joueurPro)).videos, [502], 'joueurs choisis : pas lui');
await q(`update public.matches set acces_joueurs = 'equipe' where id = 901`);
assert.deepEqual(await seen(P.joueurPro), { videos: [501, 502], seqs: [601, 602] }, 'équipe du match : il la voit');
assert.deepEqual((await as(P.coachPro, () => one('select public.match_videos_hidden($1) h', [J.pro]))).h, []);
assert.deepEqual((await seen(P.coachPro)).videos, [501, 502], 'le staff voit tout, comme avant');

/* 2) Temps réellement regardé. */
const track = (args) => as(P.joueurPro, async () => Number((await one(
  'select public.track_video_view(p_video_id => $1, p_view_id => $2, p_position => $3, p_delta => $4, p_bins => $5) r',
  [args.video, args.view ?? null, args.pos ?? 0, args.delta ?? 0, args.bins ? JSON.stringify(args.bins) : null])).r));
const view = await track({ video: 501 });
await track({ video: 501, view, pos: 95, delta: 15, bins: { 0: 5, 1: 5, 2: 5 } });
await track({ video: 501, view, pos: 95, delta: 5, bins: { 1: 5, 7: 999, 9999: 5, x: 3, 3: 'a' } });   // 999 → 30 ; hors bornes ignorés
assert.deepEqual((await one('select bins from public.video_views where id = $1', [view])).bins, [5, 10, 5, 0, 0, 0, 0, 30]);
const detail = async () => (await as(P.coachPro, () => q('select * from public.video_watch_detail($1)', [J.pro]))).rows.find(r => Number(r.video_id) === 501);
let d = await detail();
assert.equal(d.progression, 20, 'part vue : 4 tranches de 5 s sur 100 s, pas la position du curseur (95 %)');
assert.equal(d.regarde_sec, 20, 'temps passé : la somme envoyée');
assert.equal(d.statut, 'ouverte');
assert.deepEqual((await as(P.coachPro, () => one('select public.video_watch_curve(501) c'))).c, [5, 10, 5, 0, 0, 0, 0, 30], 'courbe');
assert.deepEqual((await as(P.joueurPro, () => one('select public.video_watch_curve(501) c'))).c, [], 'courbe : jamais au joueur');
assert.deepEqual((await as(P.coachU14, () => one('select public.video_watch_curve(501) c'))).c, [], 'ni au staff d’une autre équipe');
// Une autre lecture s'ajoute à la courbe ; 16 tranches vues sur 20 : « vue ».
const v2 = await track({ video: 501 });
await track({ video: 501, view: v2, delta: 30, bins: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, 5])) });
d = await detail();
assert.equal(d.progression, 80);
assert.equal(d.statut, 'vue');
assert.equal((await as(P.coachPro, () => one('select public.video_watch_curve(501) c'))).c[1], 15, 'deux lectures cumulées');
const sum = (await as(P.coachPro, () => q('select * from public.video_watch_summary()'))).rows.find(r => Number(r.player_id) === J.pro);
assert.equal(sum.vues, 1, 'résumé : la vidéo du match comptée vue');
// Sans tranche (ancien suivi) : comme avant, sur le temps lu.
const v3 = await track({ video: 502 });
await track({ video: 502, view: v3, delta: 30 });
assert.equal((await as(P.coachPro, () => q('select * from public.video_watch_detail($1)', [J.pro]))).rows.find(r => Number(r.video_id) === 502).progression, 30);

/* 3) Un joueur du club ajouté à son équipe par son coach. */
const dir = (await as(P.coachU17, () => q('select * from public.club_player_directory()'))).rows;
assert.ok(dir.some(r => Number(r.id) === J.pro && r.equipes === 'Pro'), 'le coach U17 retrouve le joueur Pro');
assert.ok(!dir.some(r => Number(r.id) === J.autre), 'rien d’un autre club');
assert.equal((await as(P.lecteur, () => q('select * from public.club_player_directory()'))).rows.length, 0, 'pas au lecteur');
assert.equal((await as(P.joueurPro, () => q('select * from public.club_player_directory()'))).rows.length, 0, 'pas au joueur');
const join = (uid, p, t) => as(uid, async () => (await one('select public.player_join_team($1, $2) r', [p, t])).r);
assert.equal(await join(P.coachU17, J.pro, T.u17), true);
assert.deepEqual((await one('select team_id, other_team_ids from public.players where id = $1', [J.pro])), { team_id: T.pro, other_team_ids: [T.u17] });
assert.equal(await join(P.coachU17, J.pro, T.u17), false, 'déjà dedans');
await assert.rejects(join(P.coachU17, J.n2, T.pro), /vos équipes/, 'pas dans l’équipe d’un autre coach');
await assert.rejects(join(P.coachU17, J.autre, T.u17), /introuvable/, 'pas un joueur d’un autre club');
await assert.rejects(join(P.lecteur, J.n2, T.u17), /staff/, 'pas le lecteur');
assert.equal(await join(P.coachU17, J.sans, T.u17), true);
assert.equal(Number((await one('select team_id from public.players where id = $1', [J.sans])).team_id), T.u17, 'sans équipe : devient la sienne');
assert.equal(await join(P.admin, J.n2, T.espoirs), true, 'l’administrateur : toutes les équipes');

/* Retour arrière. */
await db.exec(sqlFile('lmfc_v89_retour.sql'));
await db.exec(sqlFile('lmfc_v89_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'retour arrière : état d’avant à l’identique');
await q(`update public.matches set acces_joueurs = 'aucun' where id = 901`);
assert.deepEqual((await seen(P.joueurPro)).videos, [501, 502], 'retour : la vidéo du match revient à tous ceux qui l’ont reçue');
console.log('v89-sql : OK (accès du match, temps regardé, courbe, coach et joueur du club, retour)');
