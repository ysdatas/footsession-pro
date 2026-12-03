/* lmfc_v76.sql : l'accès des joueurs à un match, et son retour arrière.
   Sur les migrations réelles (full-db.mjs) :
     - par défaut (« aucun »), le joueur ne voit aucun match dans my_matches() ;
     - « equipe » : les joueurs de l'équipe du match ; « feuille » : ceux de la
       feuille ; « selection » : ceux choisis (liste nettoyée : joueurs du club) ;
     - le joueur ne lit jamais la table matches (commentaire, « À retenir ») ;
     - le réglage s'écrit avec les droits du match : coach Pro oui, coach U14 non ;
     - sa vidéo du match (player_videos.match_id) est rendue, pas celle d'un autre ;
     - témoin my_matches() fermé à anon ; le retour rend l'état d'avant.
   Lancement : node tests/v76-sql.test.mjs (PGlite relié en node_modules, CLAUDE.md). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, catalog, P, J, T } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v76-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db, rest } = await fullDb(pg, { until: 'lmfc_v75.sql' });
assert.equal(rest[0], 'lmfc_v76.sql', 'v76 est la migration suivante');
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const rows = async (s, p) => (await q(s, p)).rows;
await q(`insert into public.matches (id, club_id, team_id, adversaire, date_match, commentaire, a_retenir, created_by) overriding system value values
  (801, 1, ${T.pro}, 'Rennes', current_date - 1, 'secret staff', 'à retenir', '${P.coachPro}'),
  (802, 1, ${T.u14}, 'Laval', current_date - 2, null, null, '${P.coachU14}')`);
await q(`insert into public.match_players (club_id, match_id, player_id, statut) values (1, 802, ${J.mineure}, 'titulaire')`);

const before = await catalog(db);
await db.exec(sqlFile('lmfc_v76.sql'));
await db.exec(sqlFile('lmfc_v76.sql'));   // rejouable

const mine = async (who) => (await as(who, () => rows('select id, adversaire, score_pour, video_id from public.my_matches()'))).map(r => Number(r.id));
assert.deepEqual(await mine(P.joueurPro), [], 'par défaut : aucun match ouvert');
assert.deepEqual(await mine(P.joueurU14), [], 'sur la feuille, mais pas ouvert : rien');

// Le réglage suit les droits du match.
assert.equal((await as(P.coachU14, () => q(`update public.matches set acces_joueurs = 'equipe' where id = 801`))).affectedRows, 0, 'coach U14 : match Pro refusé');
assert.equal((await as(P.coachPro, () => q(`update public.matches set acces_joueurs = 'equipe' where id = 801`))).affectedRows, 1, 'coach Pro : permis');
await assert.rejects(q(`update public.matches set acces_joueurs = 'tous' where id = 801`), /matches_acces_joueurs_check/);

assert.deepEqual(await mine(P.joueurPro), [801], 'équipe : le joueur Pro le voit');
assert.deepEqual(await mine(P.joueurU14), [], 'équipe Pro : pas le joueur U14');
assert.deepEqual(await mine(P.coachPro), [], 'un compte staff n’a rien ici');
assert.equal((await as(P.joueurPro, () => q('select commentaire, a_retenir from public.matches'))).rows.length, 0, 'la table matches reste fermée au joueur');

// Feuille : seulement les joueurs de la feuille.
await as(P.coachU14, () => q(`update public.matches set acces_joueurs = 'feuille' where id = 802`));
assert.deepEqual(await mine(P.joueurU14), [802], 'feuille : la joueuse de la feuille');
await as(P.coachPro, () => q(`update public.matches set acces_joueurs = 'feuille' where id = 801`));
assert.deepEqual(await mine(P.joueurPro), [], 'feuille vide : plus rien pour le joueur Pro');

// Sélection : liste nettoyée (joueur d'un autre club et doublon retirés), vidée hors sélection.
await as(P.coachPro, () => q(`update public.matches set acces_joueurs = 'selection', acces_joueurs_ids = '{${J.pro},${J.pro},${J.autre}}' where id = 801`));
assert.deepEqual((await rows('select acces_joueurs_ids from public.matches where id = 801'))[0].acces_joueurs_ids.map(Number), [J.pro], 'liste nettoyée');
assert.deepEqual(await mine(P.joueurPro), [801], 'sélection : le joueur choisi');
await as(P.coachPro, () => q(`update public.matches set acces_joueurs = 'aucun' where id = 801`));
assert.deepEqual((await rows('select acces_joueurs_ids from public.matches where id = 801'))[0].acces_joueurs_ids, [], 'hors sélection : liste vidée');
assert.deepEqual(await mine(P.joueurPro), [], 'refermé : plus rien');

// Sa vidéo du match, pas celle d'un autre joueur.
await q(`update public.matches set acces_joueurs = 'equipe' where id = 801`);
const v = Number((await rows(`insert into public.player_videos (club_id, player_id, storage_path, titre, match_id) values
  (1, ${J.pro}, 'r2/1/1/1.mp4', 'Match', 801), (1, ${J.mixte}, 'r2/1/1/1.mp4', 'Match', 801) returning id`))[0].id);
assert.deepEqual((await as(P.joueurPro, () => rows('select video_id from public.my_matches()'))).map(r => Number(r.video_id)), [v], 'sa ligne de vidéo');

await assert.rejects(as(null, () => q('select * from public.my_matches()')), /permission denied/, 'témoin fermé à anon (42501)');
await assert.rejects(as(P.joueurPro, () => q('select public.match_open_to(801, 1)')), /permission denied/, 'fonction interne fermée');

await db.exec(sqlFile('lmfc_v76_retour.sql'));
await db.exec(sqlFile('lmfc_v76_retour.sql'));   // rejouable
assert.deepEqual(await catalog(db), before, 'le retour rend l’état d’avant');

console.log('v76-sql : OK');
