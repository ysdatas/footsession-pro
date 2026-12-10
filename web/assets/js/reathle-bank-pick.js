/* ============================================================
   LMFC Performance — reathle-bank-pick.js (page reathle-seance)
   « Depuis la banque » : choisir un exercice de la banque du club
   (rehab_exercises, lmfc_v85.sql), cherché par nom ou par un de MES tags.
   Il est recopié en fin de séance (titre, consignes, photo, exercise_id) ;
   la fenêtre reste ouverte pour en ajouter d'autres.
   ============================================================ */

const RBK = { rows: null, tags: [], urls: new Map(), added: 0 };
const rbkEl = (id) => document.getElementById(id);

document.addEventListener('DOMContentLoaded', () => {
  rbkEl('rbBankOpen').addEventListener('click', rbkOpen);
  rbkEl('rbBankSearch').addEventListener('input', rbkRender);
  rbkEl('rbBankTag').addEventListener('change', rbkRender);
  rbkEl('rbBankList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rbk]');
    if (b) rbkAdd(RBK.rows.find(r => r.id === Number(b.dataset.rbk)), b);
  });
});

async function rbkOpen() {
  RBK.added = 0;
  openModal('rbBank');
  rbkEl('rbBankSearch').focus();
  if (RBK.rows) return rbkRender();
  rbkEl('rbBankList').innerHTML = '<div class="empty">Chargement…</div>';
  const [eRes, tRes] = await Promise.all([
    sb.from('rehab_exercises').select('id, nom, categorie, consignes, image_path, materiel').order('nom'),
    sb.from('rehab_exercise_tags').select('exercise_id, label, key'),
  ]);
  if (eRes.error || tRes.error) {
    const e = eRes.error || tRes.error;
    console.error('Banque d’exercices illisible', e);
    rbkEl('rbBankList').innerHTML = `<div class="empty">${escapeHtml(rehabMissing(e) ? REHAB_BANK
      : 'La banque n’a pas pu être chargée. Vérifiez la connexion.')}</div>`;
    return;
  }
  RBK.rows = eRes.data || []; RBK.tags = tRes.data || [];
  RBK.urls = await rehabMediaUrls(RBK.rows);
  const keys = new Map(RBK.tags.map(t => [t.key, t.label]));
  rbkEl('rbBankTag').replaceChildren(rbkEl('rbBankTag').options[0],
    ...[...keys].sort((a, b) => a[1].localeCompare(b[1], 'fr', { sensitivity: 'base' })).map(([k, l]) => new Option(l, k)));
  rbkRender();
}

function rbkRender() {
  const box = rbkEl('rbBankList');
  if (!RBK.rows) return;
  if (!RBK.rows.length) { box.innerHTML = '<div class="empty">La banque est vide : ajoutez des exercices dans Réathlé › Exercices.</div>'; return; }
  const q = searchKey(rbkEl('rbBankSearch').value.trim()), tag = rbkEl('rbBankTag').value;
  const ids = tag ? new Set(RBK.tags.filter(t => t.key === tag).map(t => Number(t.exercise_id))) : null;
  const list = RBK.rows.filter(r => (!q || searchKey([r.nom, r.categorie, ...(r.materiel || [])].join(' ')).includes(q)) && (!ids || ids.has(r.id)));
  box.innerHTML = !list.length ? '<div class="empty">Aucun exercice ne correspond.</div>' : `<ul class="rx-list">${list.map(r => `<li class="rx-item">
    ${rehabImg(r.image_path, RBK.urls.get(r.image_path), 'rx-thumb') || '<span class="rx-thumb is-none" aria-hidden="true"></span>'}
    <div class="rx-text"><strong>${escapeHtml(r.nom)}</strong>${r.categorie ? `<small class="text-muted">${escapeHtml(r.categorie)}</small>` : ''}</div>
    <button class="btn btn-sm" type="button" data-rbk="${r.id}" aria-label="Ajouter ${escapeHtml(r.nom)} à la séance">Ajouter</button></li>`).join('')}</ul>`;
}

function rbkAdd(r, btn) {
  if (!r) return;
  RB.blocks.push({ titre: r.nom, consignes: r.consignes || '', series: null, repetitions: '', duree_sec: null, repos_sec: null, charge: '',
    exercise_id: r.id, image_path: r.image_path || null });
  if (r.image_path && RBK.urls.has(r.image_path)) RB.urls.set(r.image_path, RBK.urls.get(r.image_path));
  rbRender();
  RBK.added += 1;
  toast(`« ${r.nom} » ajouté à la séance${RBK.added > 1 ? ` (${RBK.added})` : ''}.`, 'success');
  btn.focus();
}
