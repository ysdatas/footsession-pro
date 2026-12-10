/* ============================================================
   LMFC Performance — player-blessures.js : suivi des blessures sur la
   fiche du joueur (lmfc_v90.sql). Des dates seulement : début, fin (ou
   « en cours »), durée, séances notées « Blessé ». Aucune donnée médicale.
     - la blessure en cours suit le statut « Blessé » (case du titre,
       player-blesse.js) : la carte se relit à chaque changement ;
     - « + Blessure » ajoute une blessure passée (début et fin) ; sans fin,
       c'est la blessure en cours : le statut « Blessé » est posé
       (player_set_blesse), le joueur passe en réathlé, une seule saisie ;
       « Modifier » et « Retirer » sur les blessures terminées ;
     - étape de réathlé (lmfc_v93.sql) : la liste sur la blessure en cours,
       la dernière atteinte sur les anciennes (bindEtape, player-blesse.js) ;
     - même staff que le statut (canSetBlesse) ; le joueur voit la sienne
       en lecture ; jamais le lecteur ni un joueur extérieur.
   La base décide de tout (player_blessure_save, player_blessure_delete).
   ============================================================ */

const BL = { box: null, player: null, editable: false, rows: [] };
const blDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const blDays = (n) => `${n} jour${n > 1 ? 's' : ''}`;

async function mountBlessures(box, player, level, role) {
  if (!box || !player || role === 'lecteur' || player.exterieur) return;
  Object.assign(BL, { box, player, editable: role !== 'joueur' && canSetBlesse(role, level) });
  box.classList.remove('hidden');
  box.querySelector('[data-bl-add]')?.classList.toggle('hidden', !BL.editable);
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', onBlClick);
    document.addEventListener('blesse-change', () => loadBlessures());   // statut posé ou levé (titre ou « + Blessure »)
    bindEtape(box, (_, etape) => { const r = BL.rows.find(x => !x.fin); if (r) r.etape = etape; });
  }
  await loadBlessures();
}

async function loadBlessures() {
  const list = BL.box.querySelector('[data-bl-list]');
  const { data, error } = await sb.rpc('player_blessures_list', { p_player: BL.player.id });
  if (error) {
    console.error('Suivi des blessures illisible', error);
    list.innerHTML = `<p class="text-muted">${escapeHtml(error.code === 'PGRST202' ? 'Passez lmfc_v90.sql dans Supabase pour le suivi des blessures.' : error.message)}</p>`;
    BL.box.querySelector('[data-bl-add]')?.classList.add('hidden');
    return;
  }
  BL.rows = data || [];
  renderBlessures();
}

function renderBlessures() {
  const rows = BL.rows, open = rows.find(r => !r.fin);
  const days = rows.reduce((a, r) => a + r.jours, 0), seances = rows.reduce((a, r) => a + r.seances, 0);
  BL.box.querySelector('[data-bl-sum]').innerHTML = rows.length
    ? `${open ? `<span class="blesse-on">Blessé depuis le ${escapeHtml(blDate(open.debut))}</span> · ` : '<span>Disponible</span> · '}`
      + `${rows.length} blessure${rows.length > 1 ? 's' : ''} · ${blDays(days)} d’arrêt · ${seances} séance${seances > 1 ? 's' : ''} « Blessé »`
    : 'Aucune blessure enregistrée.';
  BL.box.querySelector('[data-bl-list]').innerHTML = rows.length ? `<div class="bl-wrap"><table class="table bl-table">
    <thead><tr><th scope="col">Période</th><th scope="col">Étape</th><th scope="col" class="is-num">Durée</th><th scope="col" class="is-num">Séances</th>${BL.editable ? '<th scope="col"><span class="sr-only">Actions</span></th>' : ''}</tr></thead>
    <tbody>${rows.map(r => `<tr${r.fin ? '' : ' class="is-open"'}>
      <td>${escapeHtml(blDate(r.debut))} → ${r.fin ? escapeHtml(blDate(r.fin)) : '<b class="blesse-on">en cours</b>'}</td>
      <td>${r.etape ? etapeCell(BL.player, r.etape, BL.editable && !r.fin) : '<span class="text-muted">—</span>'}</td>
      <td class="is-num">${blDays(r.jours)}</td>
      <td class="is-num">${r.seances}</td>
      ${BL.editable ? `<td class="bl-acts">${r.fin ? `<button type="button" class="btn btn-sm" data-bl-edit="${r.id}">Modifier</button>
        <button type="button" class="btn btn-sm" data-bl-del="${r.id}">Retirer</button>` : '<span class="text-muted">suit le statut</span>'}</td>` : ''}
    </tr>`).join('')}</tbody></table></div>` : '';
}

async function onBlClick(e) {
  if (e.target.closest('[data-bl-add]')) return editBlessure(null);
  const ed = e.target.closest('[data-bl-edit]');
  if (ed) return editBlessure(BL.rows.find(r => String(r.id) === ed.dataset.blEdit));
  const del = e.target.closest('[data-bl-del]');
  if (!del) return;
  const r = BL.rows.find(x => String(x.id) === del.dataset.blDel);
  if (!r || !await confirmDialog(`Retirer la blessure du ${blDate(r.debut)} au ${blDate(r.fin)} ?`, { ok: 'Retirer' })) return;
  const { error } = await sb.rpc('player_blessure_delete', { p_id: r.id });
  if (error) { console.error('Blessure non retirée', error); return toast(error.message, 'error'); }
  toast('Blessure retirée.', 'success');
  loadBlessures();
}

/* Fenêtre « Début / Fin » : ajout (row null) ou correction d'une blessure terminée. */
function editBlessure(row) {
  const title = row ? 'Modifier la blessure' : 'Ajouter une blessure';
  const debut = el('input', { type: 'date', id: 'blDebut', value: row?.debut || '', max: parisDay(), required: '' });
  const fin = el('input', { type: 'date', id: 'blFin', value: row?.fin || '', max: parisDay(), ...(row ? { required: '' } : {}) });
  const msg = el('p', { class: 'text-danger', role: 'alert' });
  const no = el('button', { type: 'button', class: 'btn' }, 'Annuler');
  const yes = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Enregistrer');
  const form = el('form', { class: 'modal dlg-box', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'blTitle' },
    el('h2', { class: 'as-h3', id: 'blTitle' }, title),
    el('p', { class: 'dlg-body' }, row ? 'Des dates seulement.'
      : 'Des dates seulement. Sans date de fin, c’est la blessure en cours : le joueur est noté blessé et arrive en réathlé.'),
    el('div', { class: 'bl-dates' },
      el('label', { for: 'blDebut' }, 'Début', debut),
      el('label', { for: 'blFin' }, 'Fin (reprise)', fin)),
    msg, el('div', { class: 'modal-actions' }, no, yes));
  const box = el('div', { class: 'modal-backdrop open dlg', 'data-busy': '' }, form);
  const back = document.activeElement;
  const close = () => { box.remove(); back?.focus?.(); };
  no.addEventListener('click', close);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    yes.disabled = true; msg.textContent = '';
    const current = !row && !fin.value;
    if (current && BL.rows.some(r => !r.fin)) { yes.disabled = false; msg.textContent = 'Une blessure est déjà en cours : levez d’abord le statut « Blessé », ou indiquez une date de fin.'; return; }
    const { error } = current
      ? await sb.rpc('player_set_blesse', { p_player: BL.player.id, p_depuis: debut.value })   // même chemin que la case « Blessé »
      : await sb.rpc('player_blessure_save', { p_player: BL.player.id, p_id: row?.id ?? null, p_debut: debut.value, p_fin: fin.value });
    yes.disabled = false;
    if (error) { console.error('Blessure non enregistrée', error); msg.textContent = error.message; return; }
    close();
    toast(current ? `${playerFullName(BL.player)} est noté blessé : il apparaît en réathlé.` : row ? 'Blessure modifiée.' : 'Blessure ajoutée.', 'success');
    if (current) document.dispatchEvent(new CustomEvent('blesse-change', { detail: { player: BL.player.id, from: 'carte' } }));   // titre et carte relus
    else loadBlessures();
  });
  document.body.append(box);
  debut.focus();
}
