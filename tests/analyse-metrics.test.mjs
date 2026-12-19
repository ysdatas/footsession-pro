// Chrono du match (video-score.js) et critères de comparaison (analyse-metrics.js), sans DOM.
// node tests/analyse-metrics.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({});
for (const f of ['analyse-model.js', 'analyse-metrics.js', 'video-score.js']) vm.runInContext(readFileSync(`web/assets/js/${f}`, 'utf8'), ctx);
const run = (code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)) ?? 'null');

// Chrono : coup d'envoi à 60 s, fin de 1re à 2 820 s (45 min + 2 min de temps additionnel), reprise à 3 700 s.
vm.runInContext(`var CH = { d1: 60, f1: 2820, d2: 3700, f2: 6500, buts: [{ t: 600, pour: true }, { t: 4000, pour: false }] };`, ctx);
assert.equal(run('chAt(CH, 30)'), null, 'avant le coup d\'envoi');
assert.deepEqual(run('chAt(CH, 60)'), { periode: 1, min: 1, label: "1'", clock: '00:00' });
assert.equal(run('chAt(CH, 60 + 22 * 60 + 5).label'), "23'");
assert.equal(run('chAt(CH, 60 + 45 * 60 + 30).label'), "45+1'", 'temps additionnel');
assert.equal(run('chAt(CH, 3000).label'), 'Mi-temps');
assert.deepEqual(run('chAt(CH, 3700)'), { periode: 2, min: 46, label: "46'", clock: '45:00' });
assert.equal(run('chAt(CH, 6600).label'), 'Fin');
assert.equal(run('chAt({ d1: 0, d2: 100 }, 99).periode'), 1, 'sans fin de 1re : jusqu\'à la reprise');
assert.deepEqual(run('chScore(CH, 599)'), { pour: 0, contre: 0 });
assert.deepEqual(run('chScore(CH, 4000)'), { pour: 1, contre: 1 });
assert.equal(run('chCheck(CH)'), null);
assert.equal(run('chCheck({ d1: 0, d2: 50 })'), null, 'repères partiels');
assert.match(run('chCheck({ d1: 100, f1: 50 })'), /désordre/);
assert.deepEqual(run('chClip(CH, { start_sec: 3760 })'), { periode_auto: 2, minute_auto: 47, minute_label: "47'" });
assert.deepEqual(run('chClip(CH, { start_sec: 3000 })'), {}, 'clip à la mi-temps : rien');

// Critères : 2 matchs (vidéos 1 et 2), 120 minutes connues + 1 match sans feuille (90).
vm.runInContext(`var CL = [
  { video_id: 1, action: 'passe', resultat: 'ok', direction: 'verticale' },
  { video_id: 1, action: 'passe', resultat: 'rate' },
  { video_id: 2, action: 'passe', resultat: 'ok' },
  { video_id: 2, action: 'perte' },
  { video_id: 3, action: null },
];`, ctx);
assert.deepEqual(run('anBase(CL, v => v === 1 ? 30 : null)'), { matches: 2, minutes: 120, unknown: 1 }, 'vidéo sans clip codé : pas un match');
const m = run(`anMetricValues(CL, { matches: 2, minutes: 120 }, 'match')`);
assert.deepEqual(m.passes, { v: 1.5, n: 3 });
assert.deepEqual(m.passes_pct, { v: 66.7, n: 3 });
assert.deepEqual(m.passes_vert, { v: 0.5, n: 1 });
assert.deepEqual(m.tirs_cadres, { v: null, n: 0 }, 'taux sans tentative : null');
assert.equal(run(`anMetricValues(CL, { matches: 2, minutes: 120 }, '90').passes.v`), 2.25, 'par 90 minutes');

assert.equal(run('anPercentile(5, [1, 5, 9, null])'), 50);
assert.equal(run('anPercentile(9, [1, 5, 9])'), 83);
assert.equal(run('anPercentile(1, [1, 5, 9], true)'), 83, 'moins = mieux');
assert.equal(run('anPercentile(null, [1])'), null);
assert.equal(run('anLean(2, 4)'), 0.5);
assert.equal(run('anLean(2, 4, true)'), -0.5);
assert.equal(run('anLean(3, 3)'), 0);
assert.equal(run('anLean(null, 3)'), 0);
assert.equal(run('anFmt({ kind: "rate" }, 66.66)'), '66,7 %');
assert.equal(run('anFmt({ kind: "count" }, null)'), '–');

console.log('analyse-metrics : OK');
