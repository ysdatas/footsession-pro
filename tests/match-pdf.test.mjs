/* Feuille de match en PDF (web/assets/js/match-pdf.js), partie sans dessin :
   rubriques, ordre des titulaires (du gardien aux attaquants), joueurs hors
   plateforme, titre selon qui reçoit.
   Lancement : node tests/match-pdf.test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ document: { getElementById: () => null }, Map, Object, Math, String,
  playerFullName: (p) => `${p?.prenom || ''} ${p?.nom || ''}`.trim() || 'Joueur' });
for (const f of ['match-compo.js', 'match-pdf.js']) vm.runInContext(readFileSync(`web/assets/js/${f}`, 'utf8'), ctx);
const players = [[1, 'Bah', 9, 'BU'], [2, 'Sall', 1, 'GB'], [3, 'Roux', 4, 'DC'], [4, 'Vidal', 2, 'DD'], [5, 'Kante', 12, 'MC'], [6, 'Petit', null, 'MC'], [7, 'Adam', 3, 'DG']]
  .map(([id, nom, numero, poste]) => ({ id, nom, prenom: 'P', numero, poste }));
ctx.who = (id) => players.find(p => p.id === id);
const sheet = (rows, extras, systeme) => JSON.parse(JSON.stringify(vm.runInContext(`mPdfSheet(${JSON.stringify(rows)}, ${JSON.stringify(extras)}, who, ${JSON.stringify(systeme)})`, ctx)));

const rows = [{ player_id: 1, statut: 'titulaire', poste: 8, buts: 2 }, { player_id: 2, statut: 'titulaire', poste: 0 }, { player_id: 3, statut: 'titulaire', poste: 4 },
  { player_id: 4, statut: 'titulaire', poste: 1 }, { player_id: 7, statut: 'titulaire', poste: null }, { player_id: 5, statut: 'remplacant', poste: null }, { player_id: 6, statut: 'non_entre' }];
const s = sheet(rows, [{ nom: 'DUPONT Jean', numero: 3, statut: 'remplacant', minutes: 20 }, { nom: 'SANS Statut' }], '4-3-3');
assert.deepEqual(s.titulaires.map(x => [x.nom, x.poste]), [['P Sall', 'GB'], ['P Roux', 'DC'], ['P Vidal', 'DD'], ['P Adam', 'DG'], ['P Bah', 'BU']]);
assert.deepEqual(s.places.map(x => x.nom).sort(), ['P Bah', 'P Roux', 'P Sall', 'P Vidal'], 'seuls les titulaires placés vont sur le terrain');
assert.deepEqual(s.remplacants.map(x => [x.numero, x.nom, x.minutes ?? null]), [[3, 'DUPONT Jean', 20], [12, 'P Kante', null]]);
assert.deepEqual(s.nonEntres.map(x => x.nom), ['P Petit']);
assert.deepEqual(s.autres.map(x => x.nom), ['SANS Statut']);
// Sans système : le poste de la fiche, aucun joueur sur le terrain.
const plain = sheet(rows, [], null);
assert.equal(plain.places.length, 0);
assert.deepEqual(plain.titulaires.map(x => x.poste), ['GB', 'DD', 'DG', 'DC', 'BU']);

const title = (m) => vm.runInContext(`mPdfTitle('Le Mans FC', ${JSON.stringify(m)})`, ctx);
assert.equal(title({ adversaire: 'Laval', lieu: 'domicile', score_pour: 2, score_contre: 1 }), 'Le Mans FC 2 – 1 Laval');
assert.equal(title({ adversaire: 'Laval', lieu: 'exterieur', score_pour: 2, score_contre: 1 }), 'Laval 1 – 2 Le Mans FC');
assert.equal(title({ adversaire: 'Laval', lieu: 'exterieur', score_pour: null, score_contre: null }), 'Laval – Le Mans FC');
assert.equal(title({ adversaire: 'Laval', score_pour: 0, score_contre: 0 }), 'Le Mans FC 0 – 0 Laval');
console.log('match-pdf : OK');
