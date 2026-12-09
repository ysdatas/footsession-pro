/* ============================================================
   LMFC Performance — reathle-blocks.js (page reathle-seance)
   Les exercices d'une séance de réathlé (rehab_blocks, lmfc_v84.sql) :
   titre, séries, répétitions, durée, repos, charge, consignes ; monter,
   descendre, retirer, ajouter. L'état vit dans RB.blocks, recopié à chaque
   saisie ; la page l'envoie à rehab_session_save.
   ============================================================ */

const RB = { blocks: [], readOnly: false };
const RB_FIELDS = [
  ['titre', 'Exercice', 'text', 'rs-wide', { maxlength: 120, placeholder: 'Squat bulgare' }],
  ['series', 'Séries', 'number', 'span-2', { min: 1, max: 50, inputmode: 'numeric' }],
  ['repetitions', 'Répétitions', 'text', 'span-2', { maxlength: 30, placeholder: '10' }],
  ['duree_sec', 'Durée (s)', 'number', 'span-2', { min: 1, max: 7200, inputmode: 'numeric' }],
  ['repos_sec', 'Repos (s)', 'number', 'span-2', { min: 0, max: 3600, inputmode: 'numeric' }],
  ['charge', 'Charge', 'text', 'span-4', { maxlength: 60, placeholder: '20 kg, élastique rouge' }],
];
const rbVal = (v) => (v === null || v === undefined ? '' : String(v));

function rbSet(blocks, readOnly = false) {
  RB.blocks = (blocks || []).map(b => ({ titre: b.titre || '', consignes: b.consignes || '', series: b.series ?? null, repetitions: b.repetitions || '',
    duree_sec: b.duree_sec ?? null, repos_sec: b.repos_sec ?? null, charge: b.charge || '' }));
  RB.readOnly = readOnly;
  document.getElementById('rbAdd').classList.toggle('hidden', readOnly);
  rbRender();
}

/* Ce qu'on envoie : sans les exercices sans titre. */
const rbPayload = () => RB.blocks.filter(b => b.titre.trim());

function rbRender(focus = null) {
  const box = document.getElementById('rbList'), n = RB.blocks.length, dis = RB.readOnly ? ' disabled' : '';
  document.getElementById('rbN').textContent = n ? `${n}` : '';
  box.innerHTML = !n ? `<p class="text-muted">${RB.readOnly ? 'Aucun exercice.' : 'Aucun exercice pour l’instant.'}</p>` : RB.blocks.map((b, i) => {
    const id = (k) => `rb-${i}-${k}`;
    return `<fieldset class="rb-block" data-rb="${i}"><legend>Exercice ${i + 1}</legend>
      <div class="field-grid">
        ${RB_FIELDS.map(([k, label, type, span, attrs]) => `<div class="field ${span}"><label for="${id(k)}">${label}</label>
          <input id="${id(k)}" data-rb-k="${k}" type="${type}" value="${escapeHtml(rbVal(b[k]))}"${dis}
            ${Object.entries(attrs).map(([a, v]) => `${a}="${escapeHtml(String(v))}"`).join(' ')}></div>`).join('')}
        <div class="field rs-wide"><label for="${id('consignes')}">Consignes</label>
          <textarea id="${id('consignes')}" data-rb-k="consignes" rows="2" maxlength="2000"${dis}>${escapeHtml(b.consignes)}</textarea></div>
      </div>
      ${RB.readOnly ? '' : `<div class="rb-tools">
        <button class="btn btn-sm" type="button" data-rb-move="-1"${i === 0 ? ' disabled' : ''} aria-label="Monter l’exercice ${i + 1}">Monter</button>
        <button class="btn btn-sm" type="button" data-rb-move="1"${i === n - 1 ? ' disabled' : ''} aria-label="Descendre l’exercice ${i + 1}">Descendre</button>
        <button class="btn btn-sm rs-del" type="button" data-rb-del aria-label="Retirer l’exercice ${i + 1}">Retirer</button></div>`}
    </fieldset>`;
  }).join('');
  if (focus) document.getElementById(focus)?.focus();
}

function bindBlocks() {
  const box = document.getElementById('rbList');
  box.addEventListener('input', (e) => {
    const k = e.target.dataset.rbK, i = Number(e.target.closest('[data-rb]')?.dataset.rb);
    if (!k || !RB.blocks[i]) return;
    const v = e.target.value;
    RB.blocks[i][k] = e.target.type === 'number' ? (v === '' ? null : Number(v)) : v;
  });
  box.addEventListener('click', (e) => {
    const i = Number(e.target.closest('[data-rb]')?.dataset.rb), mv = e.target.closest('[data-rb-move]');
    if (mv) {
      const j = i + Number(mv.dataset.rbMove);
      [RB.blocks[i], RB.blocks[j]] = [RB.blocks[j], RB.blocks[i]];
      rbRender(`rb-${j}-titre`);
    } else if (e.target.closest('[data-rb-del]')) {
      RB.blocks.splice(i, 1);
      rbRender(RB.blocks.length ? `rb-${Math.min(i, RB.blocks.length - 1)}-titre` : 'rbAdd');
    }
  });
  document.getElementById('rbAdd').addEventListener('click', () => {
    RB.blocks.push({ titre: '', consignes: '', series: null, repetitions: '', duree_sec: null, repos_sec: null, charge: '' });
    rbRender(`rb-${RB.blocks.length - 1}-titre`);
  });
}
