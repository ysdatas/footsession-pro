/* ============================================================
   LMFC Performance — analyse-chrono.js
   Chrono du match dans la timeline de codage (vue « Match entier ») :
     - panneau « Chrono du match », à droite du lecteur : début et fin de
       chaque mi-temps posés à la position de la vidéo (« Ici »), buts pour et
       contre, noms du bandeau. Chaque geste s'enregistre seul, sur toutes les
       lignes du même fichier (set_video_chrono, lmfc_v97.sql) ;
     - ce qui s'en déduit : mi-temps et minute de chaque clip (anChronoClips),
       repères sur la règle des pistes, bandeau de score sur la vidéo
       (video-score.js), aussi pour les joueurs ;
     - après un import XML, ou tant que le coup d'envoi n'est pas posé, la
       barre de la timeline le propose.
   ============================================================ */

const AN_CH_SHORT = { d1: '1re', f1: 'MT', d2: '2e', f2: 'Fin' };
const anChVideo = () => AN.videos.find(v => v.id === AN.tl.video) || null;
const anChEl = () => document.getElementById('anChrono');

function anChronoMount() {
  if (anChEl()) return;
  anDockEl('side').insertAdjacentHTML('afterbegin', `<section class="an-pane an-chrono" id="anChrono" aria-labelledby="anChronoTitle">
    <div class="an-pane-head"><h2 class="as-h4" id="anChronoTitle">Chrono du match</h2>
      <button type="button" class="btn btn-sm btn-ghost" data-ch="close">Fermer</button></div>
    <div id="anChronoBody"></div></section>`);
  const box = anChEl();
  box.addEventListener('click', anChronoClick);
  box.addEventListener('change', anChronoChange);
}

/* Ouvre le panneau sur la vidéo du match choisi (vue « Match entier »). Noms du bandeau : ceux du match, la première fois. */
async function anChronoOpen() {
  const v = anChVideo();
  if (!v) return;
  if (AN.tl.mode !== 'video') { AN.tl.mode = 'video'; anTlRender(); }
  anTlReveal();
  anChronoMount();
  anChEl().classList.add('open');
  anChronoDraw();
  anDockEl('side').scrollTop = 0;
  if (!v.chrono?.adv && !AN.chDefaults?.[v.id]) {
    const [m, c] = await Promise.all([
      v.match_id ? sb.from('matches').select('adversaire, lieu').eq('id', v.match_id).maybeSingle() : { data: null },
      sb.from('clubs').select('nom').eq('id', v.club_id).maybeSingle(),
    ]);
    if (m.error || c.error) console.warn('Chrono : noms du match indisponibles', m.error || c.error);
    AN.chDefaults = { ...AN.chDefaults, [v.id]: { eq: c.data?.nom || 'LMFC', adv: m.data?.adversaire || '', dom: m.data ? m.data.lieu !== 'exterieur' : true } };
    anChronoDraw();
  }
}
function anChronoClose() { anChEl()?.classList.remove('open'); }

/* Après un import XML : le panneau s'ouvre si le coup d'envoi n'est pas encore posé. */
function anChronoAsk(videoId) {
  const v = AN.videos.find(x => x.id === videoId) || anChVideo();
  if (v && v.chrono?.d1 == null) { AN.tl.video = v.id; anChronoOpen(); toast('Posez le début et la fin des mi-temps : la minute de chaque clip se calculera seule.'); }
}

function anChronoDraw() {
  const body = document.getElementById('anChronoBody'), v = anChVideo();
  if (!body || !anChEl().classList.contains('open')) return;
  if (!v) { body.innerHTML = '<p class="an-hint">Choisissez un match dans la barre de la timeline.</p>'; return; }
  const ch = v.chrono || {}, def = AN.chDefaults?.[v.id] || {}, t = anTlTime(v.id), canHere = t != null;
  const here = canHere ? ` (${fmtT(t)})` : '';
  const row = ([k, label]) => `<div class="an-ch-row"><span class="an-ch-l">${label}</span><output>${ch[k] == null ? '–' : fmtT(ch[k])}</output>
    <button type="button" class="btn btn-sm" data-ch="here" data-key="${k}"${canHere ? '' : ' disabled'} title="Prendre la position de la vidéo${here}">Ici</button>
    <button type="button" class="btn btn-sm btn-ghost" data-ch="go" data-key="${k}"${ch[k] == null ? ' disabled' : ''}>Aller</button>
    <button type="button" class="btn btn-sm btn-ghost" data-ch="clear" data-key="${k}"${ch[k] == null ? ' disabled' : ''} aria-label="Retirer : ${label}">×</button></div>`;
  const eq = ch.eq || def.eq || 'LMFC', adv = ch.adv || def.adv || '';
  const goals = (ch.buts || []).map((b, i) => `<li><span>${esc(chAt(ch, b.t)?.label || fmtT(b.t))} · ${esc(b.pour ? eq : adv || 'Adversaire')}</span>
    <button type="button" class="btn btn-sm btn-ghost" data-ch="go-goal" data-value="${i}">Aller</button>
    <button type="button" class="btn btn-sm btn-ghost" data-ch="del-goal" data-value="${i}" aria-label="Retirer le but de ${fmtT(b.t)}">×</button></li>`).join('');
  body.innerHTML = `<p class="an-hint">Amenez la vidéo sur le coup d’envoi, puis « Ici ». La minute et la mi-temps de chaque clip, et le bandeau de score, en découlent.</p>
    ${CH_KEYS.map(row).join('')}
    <div class="an-ch-goals"><span class="an-ch-l">Buts</span>
      <button type="button" class="btn btn-sm" data-ch="goal" data-value="1"${canHere ? '' : ' disabled'}>But pour ici</button>
      <button type="button" class="btn btn-sm" data-ch="goal" data-value="0"${canHere ? '' : ' disabled'}>But contre ici</button></div>
    ${goals ? `<ul class="an-ch-list">${goals}</ul>` : ''}
    <div class="an-ch-names"><label class="an-xy"><span>Club</span><input type="text" maxlength="40" data-ch="eq" value="${esc(eq)}"></label>
      <label class="an-xy"><span>Adversaire</span><input type="text" maxlength="40" data-ch="adv" value="${esc(adv)}" placeholder="Adversaire"></label>
      <label class="an-ch-dom"><input type="checkbox" data-ch="dom"${(ch.dom ?? def.dom ?? true) ? ' checked' : ''}> Le club reçoit (à gauche)</label></div>
    <p class="an-hint an-ch-score">${vsToggleButton()} <span>Bandeau sur la vidéo : affiché ou masqué sur cet appareil.</span></p>`;
}

/* Écrit le chrono : tout de suite à l'écran (vidéos du même fichier, clips), puis en base ; un refus recharge. */
async function anChronoSave(next) {
  const v = anChVideo(), def = AN.chDefaults?.[v.id] || {};
  const ch = Object.fromEntries(Object.entries({ eq: def.eq, adv: def.adv, dom: def.dom, ...next }).filter(([, x]) => x != null && x !== ''));
  const err = chCheck(ch);
  if (err) return toast(err, 'error');
  for (const row of [...AN.videos, ...(AN.allVideos || [])]) if (row.storage_path === v.storage_path) row.chrono = Object.keys(ch).length ? ch : null;
  AN.clips = anChronoClips(AN.clips, AN.allVideos || AN.videos);
  anRender();
  anChronoDraw();
  try { await anSaveChrono(v.id, ch); }
  catch (e) { toast(e.message, 'error'); await anReload(); anChronoDraw(); }
}

function anChronoClick(e) {
  const b = e.target.closest('[data-ch]');
  if (!b || b.disabled || b.matches('input')) return;
  const v = anChVideo(), ch = { ...(v?.chrono || {}) }, { ch: act, key, value } = b.dataset, t = anTlTime(v?.id);
  if (act === 'close') return anChronoClose();
  if (!v) return;
  if (act === 'here' && t != null) return anChronoSave({ ...ch, [key]: Math.round(t * 100) / 100 });
  if (act === 'clear') { delete ch[key]; return anChronoSave(ch); }
  if (act === 'go') return anTlShow(v.id, ch[key]);
  if (act === 'goal' && t != null) return anChronoSave({ ...ch, buts: [...(ch.buts || []), { t: Math.round(t * 100) / 100, pour: value === '1' }].sort((a, c) => a.t - c.t) });
  if (act === 'go-goal') return anTlShow(v.id, Math.max(0, ch.buts[Number(value)].t - 5));   // 5 s avant : on voit l'action
  if (act === 'del-goal') return anChronoSave({ ...ch, buts: ch.buts.filter((_, i) => i !== Number(value)) });
}

function anChronoChange(e) {
  const t = e.target, k = t.dataset.ch, v = anChVideo();
  if (!v || !['eq', 'adv', 'dom'].includes(k)) return;
  anChronoSave({ ...(v.chrono || {}), [k]: k === 'dom' ? t.checked : t.value.trim() });
}

/* Repères sur la règle des pistes (vue « Match entier ») : mi-temps et buts. */
function anChronoTrack(pct) {
  const ch = anChVideo()?.chrono;
  if (!ch) return '';
  const marks = CH_KEYS.filter(([k]) => ch[k] != null).map(([k, l]) => `<span class="an-ch-mark is-${k}" style="left:${pct(ch[k])}%" title="${l} · ${fmtT(ch[k])}">${AN_CH_SHORT[k]}</span>`);
  const goals = (ch.buts || []).map(b => `<span class="an-ch-goal${b.pour ? ' is-pour' : ''}" style="left:${pct(b.t)}%" title="But ${b.pour ? 'pour' : 'contre'} · ${chAt(ch, b.t)?.label || fmtT(b.t)}"></span>`);
  return `<div class="an-ch-ruler" aria-hidden="true">${marks.join('')}${goals.join('')}</div>`;
}

/* Barre de la timeline : « Chrono », mis en avant tant que le coup d'envoi n'est pas posé. */
function anChronoBarButton(v) {
  return v.chrono?.d1 == null
    ? '<button type="button" class="btn btn-sm an-ch-ask" data-tl="chrono" title="Début et fin des mi-temps, buts : la minute de chaque clip se calcule seule">Poser les mi-temps</button>'
    : '<button type="button" class="btn btn-sm" data-tl="chrono" title="Repères de mi-temps, buts, bandeau de score">Chrono</button>';
}
