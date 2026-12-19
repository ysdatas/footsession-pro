/* lmfc_v96.sql : clips d'analyse séparés des capsules, sur toutes les
   migrations réelles (full-db.mjs), RLS active.
   - reprise : clip réservé au staff = analyse ; séquence partagée et codée,
     ou importée par le staff (XML gardé) = dédoublée, l'originale reste au
     joueur avec ses notes et ses vues, la copie emporte le codage ; clip fait
     par le joueur ou capsule du staff sans XML = capsule ;
   - le joueur ne voit jamais un clip d'analyse, n'en crée pas, ne démasque pas ;
   - save_sequence_code crée un clip d'analyse ;
   - rejouable sans redédoubler ; retour arrière puis nouveau passage : pas de
     nouvelle copie ; témoin fermé à anon.
   Lancement : PGlite relié en node_modules (CLAUDE.md, « Tests »). */
import assert from 'node:assert/strict';
import { fullDb, sqlFile, seed, actor, P, J } from './full-db.mjs';

let pg;
try {
  const [{ PGlite }, { pgcrypto }, { pg_trgm }, { unaccent }] = await Promise.all([import('@electric-sql/pglite'),
    import('@electric-sql/pglite/contrib/pgcrypto'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@electric-sql/pglite/contrib/unaccent')]);
  pg = { PGlite, pgcrypto, pg_trgm, unaccent };
} catch {
  console.error('v96-sql : PGlite absent, test NON lancé (voir CLAUDE.md, « Tests »)');
  process.exit(1);
}

const { db } = await fullDb(pg, { until: 'lmfc_v95.sql' });
await seed(db);
const as = actor(db), q = (s, p) => db.query(s, p);
const rows = async (uid, s) => (await as(uid, () => q(s))).rows;
const fails = async (uid, s, re, msg) => assert.rejects(as(uid, () => q(s)), re, msg);
const seqs = async () => (await q(`select id, label, staff_only, clip_analyse, player_note from public.video_sequences order by id`)).rows
  .map(r => [Number(r.id), r.label, r.staff_only, r.clip_analyse, r.player_note]);

// Avant v96. Vidéo 301 : un XML importé ; vidéo 302 : aucun.
await db.exec(`
insert into public.player_videos (id, club_id, player_id, titre, storage_path) overriding system value values
  (301, 1, ${J.pro}, 'Match A', 'r2/1/a.mp4'), (302, 1, ${J.pro}, 'Séance', 'r2/1/b.mp4');
insert into public.sportscode_imports (club_id, storage_path, instances) values (1, 'r2/1/a.mp4', '[]');
alter table public.video_sequences disable trigger guard_video_sequence;
insert into public.video_sequences (id, club_id, player_id, video_id, label, start_sec, end_sec, staff_only, created_by, player_note)
  overriding system value values
  (401, 1, ${J.pro}, 301, 'Passe 1',    10, 20, false, '${P.coachPro}', 'ma note'),   -- importée, partagée, codée
  (402, 1, ${J.pro}, 301, 'Capsule 8',  30, 40, false, '${P.coachPro}', null),        -- importée, partagée, à coder
  (403, 1, ${J.pro}, 301, 'Passe 2',    50, 60, true,  '${P.coachPro}', null),        -- clip d'analyse (réservé au staff)
  (404, 1, ${J.pro}, 301, 'Mon dribble', 70, 80, false, '${P.joueurPro}', 'à revoir'), -- faite par le joueur
  (405, 1, ${J.pro}, 302, 'Placement',  5, 9,  false, '${P.coachPro}', null);         -- capsule du staff, sans XML
alter table public.video_sequences enable trigger guard_video_sequence;
insert into public.sequence_codes (sequence_id, player_id, club_id, action, resultat) values
  (401, ${J.pro}, 1, 'passe', 'ok'), (403, ${J.pro}, 1, 'passe', 'ko');
insert into public.video_views (video_id, player_id, sequence_id, started_at) values (301, ${J.pro}, 401, now());`);

await db.exec(sqlFile('lmfc_v96.sql'));
const after = await seqs();
const ORIG = [401, 402, 403, 404, 405], copies = after.filter(r => !ORIG.includes(r[0]));
assert.equal(copies.length, 2, 'deux séquences dédoublées (401 codée, 402 importée)');
const copyOf = (label) => copies.find(r => r[1] === label)[0];
assert.deepEqual(after.filter(r => ORIG.includes(r[0])), [
  [401, 'Passe 1', false, false, 'ma note'], [402, 'Capsule 8', false, false, null], [403, 'Passe 2', true, true, null],
  [404, 'Mon dribble', false, false, 'à revoir'], [405, 'Placement', false, false, null]], 'originales : capsules, notes gardées');
assert.ok(copies.every(r => r[2] === true && r[3] === true && r[4] === null), 'copies : analyse, réservées au staff, sans le travail du joueur');
const codeOf = async (id) => (await q(`select action, resultat from public.sequence_codes where sequence_id = $1`, [id])).rows[0];
assert.deepEqual(await codeOf(copyOf('Passe 1')), { action: 'passe', resultat: 'ok' }, 'le codage part sur la copie');
assert.equal(await codeOf(401), undefined, 'la capsule du joueur n\'a plus de codage');
assert.equal((await q(`select sequence_id from public.video_views`)).rows[0].sequence_id, 401, 'les vues restent sur la capsule');
const creator = (await q(`select created_by from public.video_sequences where id = $1`, [copyOf('Passe 1')])).rows[0].created_by;
assert.equal(creator, P.coachPro, 'la copie garde son auteur');

// Rejouable : rien de plus.
await db.exec(sqlFile('lmfc_v96.sql'));
assert.deepEqual(await seqs(), after, 'deuxième passage : aucune nouvelle copie');

/* ---------- Le joueur ne voit que ses capsules ---------- */
const seen = async (uid, where = '') => (await rows(uid, `select id from public.video_sequences ${where} order by 1`)).map(r => Number(r.id));
assert.deepEqual(await seen(P.joueurPro), [401, 402, 404, 405]);
assert.deepEqual(await seen(P.coachPro, 'where clip_analyse'), [403, ...copies.map(r => r[0])].sort((a, b) => a - b), 'Analyse : les seuls clips d\'analyse');
assert.deepEqual(await seen(P.coachPro, 'where not clip_analyse'), [401, 402, 404, 405], 'Vidéos joueurs : les seules capsules');
await fails(P.joueurPro, `insert into public.video_sequences (club_id, player_id, video_id, start_sec, end_sec, clip_analyse) values (1, ${J.pro}, 301, 1, 2, true)`,
  /analyse_staff|row-level|violates/, 'le joueur ne crée pas de clip d\'analyse');
await fails(P.coachPro, `update public.video_sequences set staff_only = false where id = 403`, /analyse_staff/, 'un clip d\'analyse ne se démasque pas');

/* ---------- Création depuis l'Analyse ---------- */
const id = Number((await rows(P.coachPro, `select public.save_sequence_code(null, 301, 'Tir 1', 90, 95, '{"action": "tir"}'::jsonb) id`))[0].id);
assert.deepEqual((await q(`select staff_only, clip_analyse from public.video_sequences where id = $1`, [id])).rows[0], { staff_only: true, clip_analyse: true });
// Capsule créée par le staff (import XML, Vidéos joueurs) : pas d'analyse.
await as(P.coachPro, () => q(`insert into public.video_sequences (club_id, player_id, video_id, label, start_sec, end_sec) values (1, ${J.pro}, 301, 'Tir 1', 90, 95)`));
assert.equal((await q(`select count(*)::int n from public.video_sequences where label = 'Tir 1' and not clip_analyse`)).rows[0].n, 1);

/* ---------- Témoin, retour arrière, nouveau passage ---------- */
await fails(null, `select public.analyse_v96_ok()`, /permission denied/);
assert.equal((await rows(P.coachPro, `select public.analyse_v96_ok() ok`))[0].ok, true);
const n = (await q(`select count(*)::int n from public.video_sequences`)).rows[0].n;
await db.exec(sqlFile('lmfc_v96_retour.sql'));
assert.equal((await q(`select count(*)::int n from information_schema.columns where table_name = 'video_sequences' and column_name = 'clip_analyse'`)).rows[0].n, 0);
assert.equal((await q(`select count(*)::int n from public.video_sequences`)).rows[0].n, n, 'aucune séquence perdue');
await db.exec(sqlFile('lmfc_v96.sql'));
assert.equal((await q(`select count(*)::int n from public.video_sequences`)).rows[0].n, n, 'nouveau passage : pas de nouvelle copie');
const caps = await seen(P.coachPro, 'where not clip_analyse');
assert.ok(caps.length === 5 && [401, 402, 404, 405].every(x => caps.includes(x)), 'capsules intactes (la capsule « Tir 1 » a déjà sa copie d\'analyse)');
console.log('v96-sql : OK');
