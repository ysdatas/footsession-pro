/* ============================================================
   LMFC Performance — reathle-exercises.js (page reathletisation, onglet Exercices)
   La banque d'exercices du club (rehab_exercises, lmfc_v85.sql) : exercices
   créés à la main, sans import. Recherche ; filtres catégorie, matériel,
   muscle et un de MES tags (rehab_exercise_tags : chacun les siens, les
   autres ne les voient pas) ; un tag choisi se renomme ou se retire partout
   (rehab_tag_rename). Le nom ouvre l'exercice (reathle-exercise-edit.js) :
   en écriture pour son auteur et l'admin, en lecture (et ses tags) sinon.
   ============================================================ */

const RX = { rows: [], tags: [], urls: new Map(), loaded: false };
const RX_FILTERS = ['rxSearch', 'rxCat', 'rxMat', 'rxMus', 'rxTag'];
const rxEl = (id) => document.getElementById(id);
const rxSort = (list) => [...list].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
/* Mes tags : une ligne par clé (le libellé le plus courant), avec ses exercices. */
function rxMyTags() {
  const by = new Map();
  RX.tags.forEach(t => { const x = by.get(t.key) || { key: t.key, label: t.label, ids: new Set() }; x.ids.add(Number(t.exercise_id)); by.set(t.key, x); });
  return [...by.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }));
}
const rxTagsOf = (id) => RX.tags.filter(t => Number(t.exercise_id) === id).map(t => t.label);

function bindRehabExercises() {
  restoreRemembered(document.querySelector('.rx-filters'));
  RX_FILTERS.forEach(id => rxEl(id).addEventListener(id === 'rxSearch' ? 'input' : 'change', renderRehabExercises));
  rxEl('rxNew').addEventListener('click', () => rxOpen(null));
  rxEl('rxList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rx-open]');
    if (b) rxOpen(RX.rows.find(r => r.id === Number(b.dataset.rxOpen)));
  });
  rxEl('rxTagRename').addEventListener('click', rxTagRename);
  rxEl('rxTagDelete').addEventListener('click', rxTagDelete);
  bindExerciseEdit();   // reathle-exercise-edit.js
}

async function loadRehabExercises() {
  const [eRes, tRes] = await Promise.all([
    sb.from('rehab_exercises').select('*').order('nom'),
    sb.from('rehab_exercise_tags').select('exercise_id, label, key'),
  ]);
  if (eRes.error || tRes.error) {
    const e = eRes.error || tRes.error;
    console.error('Banque d’exercices illisible', e);
    rxEl('rxList').innerHTML = `<div class="empty">${escapeHtml(rehabMissing(e) ? REHAB_BANK
      : 'Les exercices n’ont pas pu être chargés. Vérifiez la connexion.')}</div>`;
    return;
  }
  RX.rows = eRes.data || [];
  RX.tags = tRes.data || [];
  RX.urls = await rehabMediaUrls(RX.rows);
  RX.loaded = true;
  rxFillFilters();
  renderRehabExercises();
}

/* Les choix des filtres : ce que la banque contient ; un choix retenu qui n'existe plus est oublié. */
function rxFillFilters() {
  const fill = (id, values) => {
    const sel = rxEl(id), keep = sel.value, first = sel.options[0];
    sel.replaceChildren(first, ...values.map(([v, l]) => new Option(l, v)));
    sel.value = values.some(([v]) => v === keep) ? keep : '';
  };
  const uniq = (get) => rxSort([...new Map(RX.rows.flatMap(get).filter(Boolean).map(v => [v.toLowerCase(), v])).values()]).map(v => [v.toLowerCase(), v]);
  fill('rxCat', uniq(r => [r.categorie]));
  fill('rxMat', uniq(r => r.materiel || []));
  fill('rxMus', uniq(r => r.muscles || []));
  fill('rxTag', rxMyTags().map(t => [t.key, `${t.label} (${t.ids.size})`]));
  rxEl('rxCatList').replaceChildren(...uniq(r => [r.categorie]).map(([, l]) => new Option(l)));
  rxEl('rxTagList').replaceChildren(...rxMyTags().map(t => new Option(t.label)));
}

function rxShown() {
  const q = searchKey(rxEl('rxSearch').value.trim()), cat = rxEl('rxCat').value, mat = rxEl('rxMat').value, mus = rxEl('rxMus').value;
  const tag = rxMyTags().find(t => t.key === rxEl('rxTag').value);
  const has = (list, v) => !v || (list || []).some(x => x.toLowerCase() === v);
  return RX.rows.filter(r => (!q || searchKey([r.nom, r.categorie, r.consignes, ...(r.materiel || []), ...(r.muscles || [])].join(' ')).includes(q))
    && (!cat || (r.categorie || '').toLowerCase() === cat) && has(r.materiel, mat) && has(r.muscles, mus) && (!tag || tag.ids.has(r.id)));
}

function renderRehabExercises() {
  const box = rxEl('rxList');
  rxEl('rxTagTools').classList.toggle('hidden', !rxEl('rxTag').value);
  if (!RX.loaded) return;
  if (!RX.rows.length) { box.innerHTML = '<div class="empty">Aucun exercice dans la banque. « Nouvel exercice » crée le premier.</div>'; return; }
  const shown = rxShown();
  if (!shown.length) { box.innerHTML = '<div class="empty">Aucun exercice ne correspond.</div>'; return; }
  swapKeepView(box, `<p class="rs-status">${shown.length} exercice${shown.length > 1 ? 's' : ''}</p><ul class="rx-list">${shown.map(r => {
    const what = [(r.materiel || []).join(', '), (r.muscles || []).join(', ')].filter(Boolean).join(' | '), tags = rxTagsOf(r.id);
    return `<li class="rx-item">${rehabImg(r.image_path, RX.urls.get(r.image_path), 'rx-thumb') || '<span class="rx-thumb is-none" aria-hidden="true"></span>'}
      <div class="rx-text"><button class="rx-name" type="button" data-rx-open="${r.id}">${escapeHtml(r.nom)}</button>
        ${r.categorie ? `<small class="text-muted">${escapeHtml(r.categorie)}</small>` : ''}
        ${what ? `<span class="rx-what">${escapeHtml(what)}</span>` : ''}
        ${tags.length ? `<span class="rx-tags">${escapeHtml(tags.join(', '))}</span>` : ''}</div></li>`;
  }).join('')}</ul>`);
}

async function rxTagRename() {
  const t = rxMyTags().find(x => x.key === rxEl('rxTag').value);
  if (!t) return;
  const label = await promptDialog(`Renommer le tag « ${t.label} » sur ${t.ids.size} exercice${t.ids.size > 1 ? 's' : ''} ? Un nom que vous utilisez déjà les réunit.`, t.label);
  if (label === null || !label.trim() || label.trim() === t.label) return;
  const { error } = await sb.rpc('rehab_tag_rename', { p_old: t.label, p_new: label.trim() });
  if (error) { console.error('Tag non renommé', error); return toast(rehabError(error, REHAB_BANK), 'error'); }
  rxEl('rxTag').value = '';
  toast('Tag renommé.', 'success');
  await loadRehabExercises();
}

async function rxTagDelete() {
  const t = rxMyTags().find(x => x.key === rxEl('rxTag').value);
  if (!t || !await confirmDialog(`Retirer le tag « ${t.label} » de ${t.ids.size} exercice${t.ids.size > 1 ? 's' : ''} ?\n\nLes exercices restent dans la banque.`, { ok: 'Retirer' })) return;
  const { error } = await sb.from('rehab_exercise_tags').delete().eq('key', t.key).eq('user_id', window.CURRENT_USER?.id);
  if (error) { console.error('Tag non retiré', error); return toast(rehabError(error, REHAB_BANK), 'error'); }
  rxEl('rxTag').value = '';
  toast('Tag retiré.', 'success');
  await loadRehabExercises();
}
