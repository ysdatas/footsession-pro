/* ============================================================
   LMFC Performance — rehab-view.js : séances de réathlé (lmfc_v84.sql),
   l'affichage commun au staff (Réathlé, éditeur) et au joueur (Ma réathlé).
     - rhDay('2026-12-11') → « jeu. 11/12 » ; rhHour('10:00:00') → « 10:00 » ;
     - rehabDosage(bloc) → « 3 × 10 | 30 s | repos 60 s | 20 kg » ;
     - rehabBlocksHtml(blocs, liens) : la liste numérotée des exercices, échappée,
       avec la photo de l'exercice (lmfc_v85.sql) : place réservée, rien ne bouge ;
     - rehabMediaUrls(blocs ou exercices) → Map(chemin → lien signé), stockage
       privé « rehab-media » (signedUrls, app.js).
   ============================================================ */
const REHAB_MEDIA = 'rehab-media';
const rehabMediaUrls = (rows) => signedUrls(REHAB_MEDIA, (rows || []).map(r => r.image_path).filter(Boolean));
/* Photo d'un exercice ; sans lien (pas encore lu, ou perdu) : la même place, vide. */
const rehabImg = (path, url, cls = 'rh-img') => (!path ? '' : url
  ? `<img class="${cls}" src="${escapeHtml(url)}" alt="" width="240" height="180" loading="lazy" decoding="async">`
  : `<span class="${cls} is-empty" aria-hidden="true"></span>`);

const rhDay = (iso) => (iso ? new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })
  .format(new Date(`${iso}T12:00`)) : '');
const rhHour = (t) => (t ? String(t).slice(0, 5) : '');
const rhWhen = (s) => [rhDay(s.date_seance), rhHour(s.heure)].filter(Boolean).join(' à ');
const rhSec = (n) => (n >= 60 && n % 60 === 0 ? `${n / 60} min` : `${n} s`);

function rehabDosage(b) {
  const reps = b.repetitions ? String(b.repetitions) : '';
  return [
    b.series && reps ? `${b.series} × ${reps}` : b.series ? `${b.series} série${b.series > 1 ? 's' : ''}` : reps,
    b.duree_sec ? rhSec(b.duree_sec) : '',
    b.repos_sec ? `repos ${rhSec(b.repos_sec)}` : '',
    b.charge || '',
  ].filter(Boolean).join(' | ');
}

function rehabBlocksHtml(blocks, urls = new Map()) {
  if (!blocks?.length) return '<p class="text-muted">Aucun exercice.</p>';
  return `<ol class="rh-blocks">${blocks.map(b => {
    const dose = rehabDosage(b);
    return `<li><div class="rh-row${b.image_path ? ' has-img' : ''}"><div><strong>${escapeHtml(b.titre)}</strong>${dose ? `<span class="rh-dose">${escapeHtml(dose)}</span>` : ''}
      ${b.consignes ? `<p>${escapeHtml(b.consignes)}</p>` : ''}</div>${rehabImg(b.image_path, urls.get(b.image_path))}</div></li>`;
  }).join('')}</ol>`;
}
