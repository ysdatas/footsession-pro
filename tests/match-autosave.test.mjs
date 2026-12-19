/* Enregistrement automatique d'un match (web/assets/js/match-autosave.js), avec
   une fausse base : seul ce qui a changé part ; un nom d'adversaire à moitié
   tapé ne crée rien ; une réponse perdue ne crée pas deux matchs ; un refus de
   la base n'est pas pris pour un enregistrement ; un doublon laissé en suspens
   n'est pas écrit ; une valeur hors limites non plus.
   Lancement : node tests/match-autosave.test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const log = [];
let fail = null, existing = [], dialog = null, dialogs = 0, twins = [];
const els = new Map();
const node = (id) => ({ id, value: '', dataset: {}, textContent: '', title: '', validity: {}, min: '0', max: '130',
  classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, addEventListener() {}, closest: () => null, getAttribute: () => 'Minutes' });
const $ = (id) => (els.has(id) || els.set(id, node(id)), els.get(id));
const fields = { active: null, bad: [] };

/* Fausse base : mémorise chaque écriture, répond comme PostgREST. */
const query = (table) => {
  const q = { table, op: 'select', filters: {} };
  const chain = new Proxy({}, { get: (_, k) => {
    if (k === 'then') return (ok, ko) => Promise.resolve(answer(q)).then(ok, ko);
    return (a, b) => {
      if (['insert', 'update', 'upsert', 'delete'].includes(k)) { q.op = k; q.value = a; }
      if (k === 'eq' || k === 'in') q.filters[a] = b;
      return chain;
    };
  } });
  return chain;
};
function answer(q) {
  if (q.op === 'select') return { data: existing, error: null };
  const f = fail?.(q);
  if (f !== 'perdue') log.push(JSON.parse(JSON.stringify({ table: q.table, op: q.op, value: q.value, filters: q.filters })));
  if (f) { if (f === 'perdue') { existing = [{ id: 7 }]; return { data: null, error: { message: 'TypeError: Failed to fetch' } }; } return f; }
  return { data: q.op === 'insert' ? { id: 5, ...q.value } : [{ id: 1 }], error: null };
}

const row = { adversaire: '', date_match: '2026-12-13', competition: null, team_id: 2, score_pour: null, commentaire: null };
const ctx = vm.createContext({
  console: { error() {}, warn() {} }, setTimeout: () => 0, clearTimeout() {}, Date, JSON, Object, Math, Promise, Map, Set,
  document: { getElementById: (id) => (id === 'matchModal' ? null : $(id)), querySelectorAll: () => fields.bad, get activeElement() { return fields.active; } },
  sb: { from: query }, myProfile: { id: 'moi', club_id: 1 }, allMatches: [], MV: { match: null, videos: [] }, MA: { ready: false },
  matchRow: () => ({ ...row }), val: (id) => ({ 'm-adv': row.adversaire, 'm-date': row.date_match, 'm-comp': row.competition || '', 'm-team': String(row.team_id) }[id]),
  mcRowValue: () => ({}), mhTwins: () => twins, dupOpts: () => ({}), dupDialog: async () => { dialogs++; return dialog; }, markNotDuplicate: async () => {},
  playerOf: () => null, playerName: () => '', renderRows() {}, mvShow() {}, mvDraw() {}, maCount() {}, mRemindShow() {}, toast() {}, updateNeeded: (f) => f, openMatch: async () => {},
});
vm.runInContext(`let editing = null;\n${readFileSync('web/assets/js/match-autosave.js', 'utf8')}`, ctx);
const run = (code) => vm.runInContext(code, ctx);
const open = (id, players = []) => {
  log.length = 0; fail = null; twins = []; dialogs = 0; fields.bad = []; fields.active = null;
  ctx.PLAYERS = players; ctx.ID = id;
  run('editing = { id: ID, orig: ID ? { id: ID } : null, rows: new Map(PLAYERS.map(p => [p.player_id, p])), extras: [], editable: true }; mSaveStart(); mSaveReady();');
};
const flush = () => run('mSaveFlush()');

// Un match ouvert et rien touché : rien ne part, rien n'est en attente.
row.adversaire = 'Laval';
open(1, [{ player_id: 10, statut: 'titulaire', minutes: 90 }, { player_id: 11, statut: 'remplacant' }]);
assert.equal(run('mSavePending()'), false);
assert.equal(await flush(), true);
assert.equal(log.length, 0);

// Un champ changé : lui seul. Une note : ce joueur seul.
row.commentaire = 'Bien';
run('editing.rows.get(10).minutes = 80');
assert.equal(await flush(), true);
assert.deepEqual(log.map(w => [w.table, w.op]), [['matches', 'update'], ['match_players', 'upsert']]);
assert.deepEqual(log[0].value, { commentaire: 'Bien' }, 'les autres colonnes ne sont pas renvoyées : elles effaceraient le travail d’un autre');
assert.deepEqual(log[1].value.map(r => [r.player_id, r.minutes, r.match_id, r.club_id]), [[10, 80, 1, 1]]);
assert.equal($('mSaveStatus').dataset.state, 'saved');
log.length = 0;
assert.equal(await flush(), true);
assert.equal(log.length, 0, 'déjà enregistré : plus rien à envoyer');

// Joueur retiré : sa ligne seule est supprimée.
run('editing.rows.delete(11)');
await flush();
assert.deepEqual(log.map(w => [w.op, w.filters]), [['delete', { match_id: 1, player_id: [11] }]]);

// Refus de la base (0 ligne, sans erreur) : pas « Enregistré », la modification reste à envoyer.
log.length = 0;
row.commentaire = 'Refusé';
fail = () => ({ data: [], error: null });
assert.equal(await flush(), false);
assert.equal($('mSaveStatus').dataset.state, 'error');
assert.equal(run('mSavePending()'), true);
fail = null;
assert.equal(await flush(), true);
assert.deepEqual(log.at(-1).value, { commentaire: 'Refusé' });

// Valeur hors limites : rien ne part, la raison s'affiche.
log.length = 0;
row.score_pour = 200;
fields.bad = [{ ...node('m-pour'), validity: { rangeOverflow: true }, max: '99' }];
assert.equal(await flush(), false);
assert.equal(log.length, 0);
assert.match($('mSaveStatus').textContent, /de 0 à 99/);
row.score_pour = null;

// Nouveau match : sans adversaire, rien ; pendant la frappe de l'adversaire, rien ; champ quitté, créé une fois.
Object.assign(row, { adversaire: '', commentaire: null });
open(null);
assert.equal(run('mSavePending()'), false, 'fenêtre ouverte puis refermée sans rien saisir');
row.adversaire = 'Lav';
fields.active = $('m-adv');
run('mSaveAuto()');
await run('MSAVE.running');
assert.equal(log.length, 0, 'un nom à moitié tapé ne crée pas de match');
row.adversaire = 'Laval';
fields.active = null;
run('mSaveAuto()');
await run('MSAVE.running');
assert.deepEqual(log.map(w => w.op), ['insert']);
assert.equal(log[0].value.adversaire, 'Laval');
assert.equal(run('editing.id'), 5);

// Réponse perdue à la création : le match existe déjà, on le reprend au lieu d'en créer un second.
row.adversaire = '';
open(null);
row.adversaire = 'Rennes';
fail = (q) => (q.op === 'insert' ? 'perdue' : null);
assert.equal(await flush(), false);
fail = null;
assert.equal(await flush(), true);
assert.deepEqual(log.map(w => w.op), ['update'], 'aucun second insert');
assert.equal(run('editing.id'), 7);

// Doublon possible : « Annuler » n'écrit rien et ne redemande pas à chaque frappe ; « Garder les deux » crée.
row.adversaire = '';
existing = [];
open(null);
row.adversaire = 'Angers';
twins = [{ id: 3 }];
dialog = null;
assert.equal(await flush(), false);
assert.equal(log.length, 0);
assert.equal($('mSaveStatus').dataset.state, 'dup');
row.commentaire = 'pluie';
run('mSaveAuto()');
assert.equal(dialogs, 1);
dialog = 'both';
run('editing.save.hold = null');
assert.equal(await flush(), true);
assert.deepEqual(log.map(w => w.op), ['insert']);
row.date_match = '2026-12-14';
assert.equal(await flush(), true);
assert.equal(dialogs, 2, 'un doublon gardé n’est pas redemandé');

// Lecture seule : jamais rien d'écrit.
open(1);
run('editing.editable = false');
row.commentaire = 'non';
assert.equal(await flush(), true);
assert.equal(log.length, 0);

console.log('match-autosave : OK');
