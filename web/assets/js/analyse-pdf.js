/* ============================================================
   LMFC Performance — analyse-pdf.js
   « Fiche PDF » de l'onglet Analyse : toute la fiche sur papier, filtres
   actifs compris : pour chaque action codée, ses chiffres, son terrain
   (zones, flèches) et ses tableaux. Impression du navigateur, choix
   « Enregistrer au format PDF » : terrains vectoriels, aucune bibliothèque.
   ponytail: impression native ; un PDF généré (jsPDF, pdf-kit.js) si un envoi sans dialogue devient nécessaire.
   ============================================================ */

function anPrintHtml() {
  const name = playerFullName(AN.player), filters = [...document.querySelectorAll('#anFilters select')].filter(s => s.value)
    .map(s => `${s.closest('label').querySelector('span').textContent} : ${s.selectedOptions[0].textContent}`);
  const keep = AN.pitchEnd, acts = Object.keys(AN_ACTIONS).filter(a => anActionClips(AN.clips, AN.f, a).length);
  const blocks = acts.map(a => {
    const { A, sets } = anSynth(a), list = anActionClips(AN.clips, AN.f, a);
    // Passes : départ et arrivée, deux terrains.
    const pitches = (a === 'passe' ? ['zone_depart', 'zone_arrivee'] : [null]).map((end, i) => {
      if (end) AN.pitchEnd = end;
      return anPitchBlock(a, list).replaceAll(`an-${a}-`, `anp${i}-${a}-`);   // ids des flèches : propres à ce terrain
    }).join('');
    AN.pitchEnd = keep;
    return `<section class="anp-act"><h2>${esc(A.label)}</h2><div class="anp-top">${anKpisHtml(a, list)}<div class="anp-pitches">${pitches}</div></div>
      <div class="an-tables">${sets.map(s => anTableHtml(s, A, a)).join('')}</div></section>`;
  });
  return `<header class="anp-head"><p>LMFC Performance · Analyse vidéo</p><h1>${esc(name)}</h1>
    <p>${esc([AN.player.poste, `${AN.clips.filter(c => c.coded).length} actions codées`, new Date().toLocaleDateString('fr-FR')].filter(Boolean).join(' · '))}</p>
    ${filters.length ? `<p>Filtres : ${esc(filters.join(' · '))}</p>` : ''}</header>${blocks.join('') || '<p>Aucune action codée.</p>'}`;
}

function anPdf() {
  let box = document.getElementById('anPrint');
  if (!box) { box = Object.assign(document.createElement('div'), { id: 'anPrint', className: 'an-print' }); document.body.appendChild(box); }
  box.innerHTML = anPrintHtml();
  const title = document.title;
  document.title = `Analyse - ${playerFullName(AN.player)}`;   // nom proposé pour le fichier
  window.addEventListener('afterprint', () => { document.title = title; box.innerHTML = ''; }, { once: true });
  window.print();
}
