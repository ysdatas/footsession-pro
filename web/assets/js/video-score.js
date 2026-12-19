/* ============================================================
   LMFC Performance — video-score.js
   Chrono du match posé sur la vidéo (player_videos.chrono, lmfc_v97.sql) :
     - calcul, sans DOM (testé : tests/analyse-metrics.test.mjs) : mi-temps,
       minute, chrono et score à tout instant de la vidéo ;
     - bandeau de score en haut à gauche du lecteur (Analyse, Vidéos joueurs,
       vidéo du joueur) : noms, score au temps de la vidéo, minute. Chacun
       l'affiche ou le masque pour lui-même, gardé sur l'appareil.
     vsMount(stage, video, getChrono)   vsToggleButton(className)
   ============================================================ */

/* ---------- Chrono du match ----------
   ch = { d1, f1, d2, f2 } en secondes de la vidéo (chacun facultatif), buts : [{ t, pour }].
   Une mi-temps dure de son début à sa fin (1re sans fin : jusqu'au début de la 2e). */
const CH_KEYS = [['d1', 'Début 1re mi-temps'], ['f1', 'Fin 1re mi-temps'], ['d2', 'Début 2e mi-temps'], ['f2', 'Fin 2e mi-temps']];

/* Où en est le match au temps t : { periode, min, label, clock } ; null avant le coup d'envoi ou sans repère.
   min : minute entamée (1 à 45, 46 à 90 ; temps additionnel au-delà) ; label : « 23' », « 45+2' », « Mi-temps », « Fin ». */
function chAt(ch, t) {
  if (!ch || t == null) return null;
  const end1 = ch.f1 ?? ch.d2 ?? Infinity;
  const at = (periode, from) => {
    const e = Math.max(0, t - from), base = periode === 1 ? 0 : 45, m = Math.floor(e / 60);
    const label = m < 45 ? `${base + m + 1}'` : `${base + 45}+${m - 44}'`;
    const s = Math.floor(e % 60), mm = base + m;
    return { periode, min: base + m + 1, label, clock: `${String(mm).padStart(2, '0')}:${String(s).padStart(2, '0')}` };
  };
  if (ch.d2 != null && t >= ch.d2) return ch.f2 != null && t >= ch.f2 ? { periode: null, min: null, label: 'Fin', clock: '90:00' } : at(2, ch.d2);
  if (ch.d1 != null && t >= ch.d1) return t < end1 ? at(1, ch.d1) : { periode: null, min: null, label: 'Mi-temps', clock: '45:00' };
  return null;
}

/* Score au temps t (buts dont le temps est passé). */
function chScore(ch, t) {
  const done = (ch?.buts || []).filter(b => t != null && b.t <= t);
  return { pour: done.filter(b => b.pour).length, contre: done.filter(b => !b.pour).length };
}

/* Repères dans l'ordre (début 1re ≤ fin 1re ≤ début 2e ≤ fin 2e) : message d'erreur, ou null. */
function chCheck(ch) {
  const vals = CH_KEYS.map(([k]) => ch?.[k]).filter(v => v != null);
  return vals.every((v, i) => i === 0 || v >= vals[i - 1]) ? null : 'Repères dans le désordre : début 1re, fin 1re, début 2e, fin 2e.';
}

/* Un clip : sa mi-temps et sa minute d'après le chrono de sa vidéo (au début du clip). */
function chClip(ch, clip) {
  const a = chAt(ch, clip.start_sec);
  return a?.periode ? { periode_auto: a.periode, minute_auto: a.min, minute_label: a.label } : {};
}

/* ---------- Bandeau de score ---------- */

const VS_KEY = 'lmfc.score';
const vsDraws = new Set();
const vsEsc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function vsShown() { try { return localStorage.getItem(VS_KEY) !== '0'; } catch { return true; } }

/* Bandeau au temps t : le club à gauche s'il reçoit ; rien avant le coup d'envoi. */
function vsHtml(ch, t) {
  const a = chAt(ch, t);
  if (!a) return '';
  const sc = chScore(ch, t), eq = [ch.eq || 'LMFC', sc.pour], adv = [ch.adv || 'Adversaire', sc.contre];
  const [l, r] = ch.dom === false ? [adv, eq] : [eq, adv];
  return `<span class="vsb-team">${vsEsc(l[0])}</span><span class="vsb-score">${l[1]}<i>-</i>${r[1]}</span><span class="vsb-team">${vsEsc(r[0])}</span>
    <span class="vsb-clock">${a.periode ? a.clock : a.label}</span>`;
}

/* Pose le bandeau sur le lecteur ; il suit la lecture. Rend la fonction qui le redessine. */
function vsMount(stage, vid, getChrono) {
  if (!vsDraws.size) {   // un seul écouteur pour tous les boutons « Score » de la page
    document.addEventListener('click', (e) => {
      if (!e.target.closest?.('[data-vs="toggle"]')) return;
      try { localStorage.setItem(VS_KEY, vsShown() ? '0' : '1'); } catch (err) { console.warn('Bandeau de score : réglage non gardé', err); }
      vsDraws.forEach(d => d());
    });
  }
  const box = document.createElement('div');
  box.className = 'vsb';
  box.setAttribute('aria-hidden', 'true');   // décor : la minute et le score sont lus dans le panneau de codage
  stage.appendChild(box);
  const draw = () => {
    if (!box.isConnected) return vsDraws.delete(draw);
    const ch = getChrono(), html = ch && vsShown() ? vsHtml(ch, vid.currentTime) : '';
    if (box.innerHTML !== html) box.innerHTML = html;
    box.hidden = !html;
    document.querySelectorAll('[data-vs="toggle"]').forEach(b => { b.setAttribute('aria-pressed', String(vsShown())); b.hidden = !ch; });
  };
  vsDraws.add(draw);
  for (const ev of ['timeupdate', 'seeked', 'loadedmetadata']) vid.addEventListener(ev, draw);
  draw();
  return draw;
}

/* Bouton « Score » : affiche ou masque le bandeau, sur cet appareil. */
function vsToggleButton(cls = 'btn btn-sm', hidden = false) {
  return `<button type="button" class="${cls}" data-vs="toggle" aria-pressed="${vsShown()}"${hidden ? ' hidden' : ''} title="Afficher ou masquer le bandeau de score (sur cet appareil)">Score</button>`;
}
