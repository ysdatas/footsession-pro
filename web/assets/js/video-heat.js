/* ============================================================
   LMFC Performance — video-heat.js
   Courbe du visionnage d'une vidéo par son joueur (lmfc_v89.sql,
   video_watch_curve) : au-dessus de la timeline, côté staff. Hauteur =
   secondes réellement regardées par tranche de 5 s, toutes lectures
   confondues : ce qu'il a vu, et ce qu'il a revu. Un saut du curseur ne
   compte pas. Sans lecture suivie (ou sans lmfc_v89.sql) : un texte court.
   ============================================================ */

const HEAT_BIN = 5;

/* el : le cadre (hauteur réservée en CSS) ; videoId : player_videos.id ; durationOf() : durée de la vidéo (s).
   Renvoie draw(range) : range = { start, end } de la séquence ouverte, ou null pour toute la vidéo. */
async function mountWatchCurve(el, videoId, durationOf) {
  if (!el) return;
  const { data, error } = await sb.rpc('video_watch_curve', { p_video: videoId });
  if (error) {
    if (error.code !== 'PGRST202') console.warn('Courbe de visionnage illisible', videoId, error);
    el.remove();
    return;
  }
  const bins = (data || []).map(Number);
  let win = null;   // séquence ouverte : la courbe se resserre sur sa portion, comme la timeline
  const draw = (r = win) => {
    win = r;
    const D = durationOf() || bins.length * HEAT_BIN;
    const a = r ? Math.max(0, r.start) : 0, b = r ? Math.min(D || r.end, r.end) : D;
    if (!(b > a)) { el.innerHTML = ''; return; }
    const i0 = Math.floor(a / HEAT_BIN), i1 = Math.max(i0 + 1, Math.ceil(b / HEAT_BIN));
    const part = bins.slice(i0, i1), n = i1 - i0;
    const seen = part.filter(s => s > 0).length, what = r ? 'de la séquence' : 'de la vidéo';
    if (!seen) {
      el.innerHTML = `<p class="vh-empty">${r && bins.some(s => s > 0)
        ? 'Le joueur n’a pas encore regardé ce passage.'
        : 'Pas encore de lecture suivie : la courbe montrera ce que le joueur regarde et revoit.'}</p>`;
      return;
    }
    const max = Math.max(...part), total = part.reduce((x, y) => x + y, 0), pct = Math.min(100, Math.round((seen / n) * 100));
    // Une colonne par tranche de 5 s, placée sur la même échelle que la timeline (0 → durée, ou début → fin de la séquence).
    const pos = (t) => Math.min(100, Math.max(0, ((t - a) / (b - a)) * 100));
    const cols = part.map((s, k) => {
      if (!(s > 0)) return '';
      const t = (i0 + k) * HEAT_BIN, l = pos(t), w = pos(t + HEAT_BIN) - l;
      return `<i style="left:${l}%;width:${w}%;height:${Math.max(8, Math.round((s / max) * 100))}%" title="${escapeHtml(`${heatTime(t)} : ${heatPlays(s)}`)}"></i>`;
    }).join('');
    el.innerHTML = `<div class="vh-bars" role="img" aria-label="${escapeHtml(`Visionnage du joueur : ${pct} % ${what} vue, ${heatTime(total)} de lecture`)}">${cols}</div>
      <p class="vh-legend"><span>Regardé par le joueur</span><span>${pct} % ${what} vue | ${escapeHtml(heatTime(total))} de lecture | plus haut = revu</span></p>`;
  };
  draw();
  return draw;   // à rappeler quand la durée est connue (loadedmetadata) ou avec la portion de la séquence ouverte
}

const heatTime = (s) => { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m} min${r ? ` ${String(r).padStart(2, '0')} s` : ''}` : `${r} s`; };
const heatPlays = (s) => { const x = Math.round((s / HEAT_BIN) * 10) / 10; return x <= 1 ? 'vu une fois' : `vu ${String(x).replace('.', ',')} fois`; };
