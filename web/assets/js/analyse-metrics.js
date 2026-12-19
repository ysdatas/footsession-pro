/* ============================================================
   LMFC Performance — analyse-metrics.js
   Sans DOM ni base (testé : tests/analyse-metrics.test.mjs), après analyse-model.js :
   critères objectifs de la comparaison de joueurs, par match analysé ou par
   90 minutes, et percentiles dans le club. (Chrono du match : video-score.js.)
   ============================================================ */

/* ---------- Critères de comparaison ----------
   kind count : nombre, ramené par match ou par 90 minutes ; rate : pourcentage sur les actions comptées (n).
   lower : moins, c'est mieux (pertes). Chaque critère s'appuie sur les valeurs du codage (anValue). */
const anIs = (k, ...vals) => (c) => vals.includes(String(anValue(c, k) ?? ''));
const AN_METRICS = [
  { key: 'passes', group: 'passe', label: 'Passes', kind: 'count', where: c => c.action === 'passe' },
  { key: 'passes_pct', group: 'passe', label: 'Réussite des passes', kind: 'rate', where: c => c.action === 'passe' && c.resultat, ok: c => c.resultat === 'ok' },
  { key: 'passes_vert', group: 'passe', label: 'Passes verticales réussies', kind: 'count', where: c => c.action === 'passe' && c.resultat === 'ok' && c.direction === 'verticale' },
  { key: 'passes_lignes', group: 'passe', label: 'Passes qui cassent une ligne', kind: 'count',
    where: c => c.action === 'passe' && c.resultat === 'ok' && !['', 'aucune'].includes(String(anValue(c, 'lignes') ?? '')) },
  { key: 'passes_prof', group: 'passe', label: 'Passes réussies vers la profondeur', kind: 'count',
    where: c => c.action === 'passe' && c.resultat === 'ok' && anIs('zone_arrivee', 'profondeur_droite', 'axe', 'profondeur_gauche')(c) },
  { key: 'tirs', group: 'tir', label: 'Tirs', kind: 'count', where: c => c.action === 'tir' },
  { key: 'tirs_cadres', group: 'tir', label: 'Tirs cadrés', kind: 'rate', where: c => c.action === 'tir' && c.resultat, ok: c => ['but', 'cadre'].includes(c.resultat) },
  { key: 'buts', group: 'tir', label: 'Buts', kind: 'count', where: c => c.action === 'tir' && c.resultat === 'but' },
  { key: 'centres', group: 'centre', label: 'Centres', kind: 'count', where: c => c.action === 'centre' },
  { key: 'centres_pct', group: 'centre', label: 'Réussite des centres', kind: 'rate', where: c => c.action === 'centre' && c.resultat, ok: c => c.resultat === 'ok' },
  { key: 'duels_sol', group: 'duel_sol', label: 'Duels terrestres', kind: 'count', where: c => c.action === 'duel_sol' },
  { key: 'duels_sol_pct', group: 'duel_sol', label: 'Duels terrestres gagnés', kind: 'rate', where: c => c.action === 'duel_sol' && c.resultat, ok: c => c.resultat === 'ok' },
  { key: 'duels_air', group: 'duel_air', label: 'Duels aériens', kind: 'count', where: c => c.action === 'duel_air' },
  { key: 'duels_air_pct', group: 'duel_air', label: 'Duels aériens gagnés', kind: 'rate', where: c => c.action === 'duel_air' && c.resultat, ok: c => c.resultat === 'ok' },
  { key: 'recups', group: 'recuperation', label: 'Récupérations', kind: 'count', where: c => c.action === 'recuperation' },
  { key: 'recups_hautes', group: 'recuperation', label: 'Récupérations hautes (3e tiers)', kind: 'count', where: c => c.action === 'recuperation' && anIs('tiers_depart', '3')(c) },
  { key: 'pertes', group: 'perte', label: 'Pertes de balle', kind: 'count', lower: true, where: c => c.action === 'perte' },
  { key: 'pertes_basses', group: 'perte', label: 'Pertes dans notre tiers', kind: 'count', lower: true, where: c => c.action === 'perte' && anIs('tiers_depart', '1')(c) },
];
/* Axes du radar : un critère par famille, les plus parlants. */
const AN_RADAR = ['passes', 'passes_pct', 'passes_lignes', 'tirs', 'centres', 'duels_sol_pct', 'duels_air_pct', 'recups', 'pertes'];

/* Base d'un joueur : matchs analysés (vidéos où il a au moins un clip codé) et minutes jouées.
   minutesOf(videoId) : minutes de la feuille de match, ou null (comptée 90, signalée). */
function anBase(clips, minutesOf = () => null) {
  const vids = [...new Set(clips.filter(c => c.action).map(c => c.video_id))];
  const mins = vids.map(v => minutesOf(v));
  return { matches: vids.length, minutes: mins.reduce((s, m) => s + (m ?? 90), 0), unknown: mins.filter(m => m == null).length };
}

/* Valeurs d'un joueur : { clé: { v, n } } ; per 'match' ou '90'. v null : rien à mesurer. */
function anMetricValues(clips, base, per = 'match') {
  const div = per === '90' ? base.minutes / 90 : base.matches, coded = clips.filter(c => c.action);
  return Object.fromEntries(AN_METRICS.map(m => {
    const list = coded.filter(m.where);
    if (m.kind === 'rate') return [m.key, { v: list.length ? Math.round((list.filter(m.ok).length / list.length) * 1000) / 10 : null, n: list.length }];
    return [m.key, { v: div > 0 ? Math.round((list.length / div) * 100) / 100 : null, n: list.length }];
  }));
}

/* Percentile (0 à 100) de v parmi les valeurs du club : part des joueurs en dessous, plus la moitié des égaux.
   Critère où moins vaut mieux : retourné (100 = le moins de pertes). */
function anPercentile(v, all, lower = false) {
  const xs = all.filter(x => x != null);
  if (v == null || !xs.length) return null;
  const below = xs.filter(x => (lower ? x > v : x < v)).length, same = xs.filter(x => x === v).length;
  return Math.round(((below + same / 2) / xs.length) * 100);
}

/* Écart entre deux joueurs sur un critère : -1 (A bien meilleur) à 1 (B bien meilleur), 0 à égalité ou sans valeur. */
function anLean(a, b, lower = false) {
  if (a == null || b == null || a === b) return 0;
  const d = (b - a) / Math.max(Math.abs(a), Math.abs(b));
  return Math.max(-1, Math.min(1, lower ? -d : d));
}

/* Format français : 2,5 ; « – » sans valeur ; pourcentage avec « % ». */
function anFmt(m, v) { return v == null ? '–' : `${String(m.kind === 'rate' ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100).replace('.', ',')}${m.kind === 'rate' ? ' %' : ''}`; }
