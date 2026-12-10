/* ============================================================
   LMFC Performance — club-chat-people.js : choisir à qui écrire
   (messagerie du club, lmfc_v92.sql ; club-chat.js).
     - l'annuaire vient de la base (club_message_directory) : le staff du
       club et les joueurs que le compte voit ; le joueur : le staff ;
     - recherche par nom, rôle ou équipe ; staff puis joueurs ;
     - nouveau message : une personne, ou plusieurs avec un titre (groupe,
       staff seulement) ; « Ajouter » : d'autres personnes dans un groupe.
   ccPeople({ group, add })
   ============================================================ */

async function ccPeople({ group = false, add = null } = {}) {
  if (!CC.dir) {
    const { data, error } = await sb.rpc('club_message_directory');
    if (error) { console.error('Annuaire illisible', error); return toast(error.code === 'PGRST202' ? CC_MISSING : error.message, 'error'); }
    CC.dir = data || [];
  }
  const inConv = new Set(add ? (CC.convs.find(x => Number(x.id) === add)?.membres || []).map(m => m.user_id) : []);
  const people = CC.dir.filter(p => !inConv.has(p.user_id));
  const multi = group || !!add, picked = new Set();
  const search = el('input', { type: 'search', placeholder: 'Rechercher : nom, rôle, équipe…', 'aria-label': 'Rechercher une personne', autocomplete: 'off' });
  const list = el('div', { class: 'ccp-list', role: 'group', 'aria-label': 'Personnes' });
  const titre = el('input', { type: 'text', id: 'ccpTitre', maxlength: '80', placeholder: 'Ex : Staff U17' });
  const titreField = el('div', { class: 'field hidden' }, el('label', { for: 'ccpTitre' }, 'Nom du groupe'), titre);
  const no = el('button', { type: 'button', class: 'btn' }, 'Annuler');
  const yes = el('button', { type: 'submit', class: 'btn btn-primary', disabled: '' }, add ? 'Ajouter' : 'Écrire');
  const form = el('form', { class: 'modal dlg-box ccp', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ccpTitle' },
    el('h2', { class: 'as-h3', id: 'ccpTitle' }, add ? 'Ajouter des personnes' : 'Nouveau message'),
    el('p', { class: 'dlg-body' }, multi ? 'Une personne, ou plusieurs pour un groupe.' : 'Le staff de ton club.'),
    search, list, titreField, el('div', { class: 'modal-actions' }, no, yes));
  const box = el('div', { class: 'modal-backdrop open dlg', 'data-busy': '' }, form);
  const back = document.activeElement;
  const close = () => { box.remove(); back?.focus?.(); };
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const draw = () => {
    const q = norm(search.value).trim();
    const shown = people.filter(p => !q || norm(`${p.nom} ${p.detail || ''}`).includes(q));
    const section = (label, rows) => (rows.length ? `<p class="ccp-sep">${label}</p>${rows.map(p => `
      <label class="ccp-row"><input type="${multi ? 'checkbox' : 'radio'}" name="ccp" value="${escapeHtml(p.user_id)}"${picked.has(p.user_id) ? ' checked' : ''}>
        <span><strong>${escapeHtml(p.nom)}</strong>${p.detail ? `<small>${escapeHtml(p.detail)}</small>` : ''}</span></label>`).join('')}` : '');
    list.innerHTML = section('Staff', shown.filter(p => !p.joueur)) + section('Joueurs', shown.filter(p => p.joueur))
      || `<p class="text-muted">${people.length ? 'Personne ne correspond.' : 'Personne à qui écrire pour le moment.'}</p>`;
  };
  const sync = () => {
    yes.disabled = !picked.size;
    titreField.classList.toggle('hidden', !!add || picked.size < 2);
  };
  search.addEventListener('input', draw);
  list.addEventListener('change', (e) => {
    const v = e.target.value;
    if (!multi) picked.clear();
    if (e.target.checked) picked.add(v); else picked.delete(v);
    sync();
  });
  no.addEventListener('click', close);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    yes.disabled = true;
    const users = [...picked];
    const { data, error } = add
      ? await sb.rpc('club_conversation_add', { p_conv: add, p_users: users })
      : await sb.rpc('club_conversation_start', { p_users: users, p_titre: users.length > 1 ? titre.value.trim() || null : null });
    if (error) { console.error('Conversation non créée', error); yes.disabled = false; return toast(error.message, 'error'); }
    close();
    await ccLoadConvs();
    ccOpen(add || data);
  });
  draw(); sync();
  document.body.append(box);
  search.focus();
}
