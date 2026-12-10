/* ============================================================
   LMFC Performance — reathle-page.js (page reathletisation)
   Espace du préparateur réathlétisation (lmfc_v80.sql) et de l'administrateur :
   tous les joueurs du club, par équipe, avec la case « Blessé » (lmfc_v81.sql).
   Un statut, rien d'autre : blessé depuis le …, ou pas. Le nom ouvre la fiche.
   Par défaut, les blessés seulement (filtre « Blessés »), avec l'étape de
   réathlé de leur blessure en cours (lmfc_v93.sql) : cocher « Blessé » ici,
   dans Joueurs ou sur la fiche suffit, le joueur arrive dans la liste.
   Recherche, équipe et statut sont retenus (mémoire de navigation, app.js).
   Onglet Séances (?vue=seances) : reathle-sessions.js (lmfc_v84.sql) ;
   onglet Exercices (?vue=exercices) : reathle-exercises.js (lmfc_v85.sql) ;
   onglet Messages (?vue=messages&joueur=) : reathle-messages.js (lmfc_v87.sql).
   ============================================================ */

let rehabPlayers = [], rehabBlesses = new Map(), rehabEtapes = new Map(), rehabLevels = new Map(), rehabProfile = null;

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  rehabProfile = ctx.profile;
  document.getElementById('uName').textContent = rehabProfile.nom || 'Utilisateur';
  document.getElementById('uRole').textContent = (ROLE_LABELS[rehabProfile.role] || rehabProfile.role).toUpperCase();
  document.getElementById('uAvatar').textContent = (rehabProfile.nom || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });

  const teamSel = document.getElementById('rehabTeam');
  (window.CLUB_TEAMS || []).forEach(t => teamSel.append(new Option(t.nom, t.id)));
  teamSel.classList.toggle('hidden', !(window.CLUB_TEAMS || []).length);
  restoreRemembered(document.querySelector('.rehab-filters'));
  ['rehabSearch', 'rehabTeam', 'rehabStatut'].forEach(id => document.getElementById(id)
    .addEventListener(id === 'rehabSearch' ? 'input' : 'change', renderRehab));
  bindBlesse(document.getElementById('rehabList'), (id) => rehabPlayers.find(p => p.id === id), (id, row) => {
    if (row) { rehabBlesses.set(id, row); rehabEtapes.set(id, rehabEtapes.get(id) || 'soins'); }   // nouvelle blessure : « soins » (lmfc_v93.sql)
    else { rehabBlesses.delete(id); rehabEtapes.delete(id); }
    renderRehab();
    document.querySelector(`[data-blesse="${id}"]`)?.focus();
  });
  bindEtape(document.getElementById('rehabList'), (id, etape) => rehabEtapes.set(id, etape));   // player-blesse.js
  bindRehabSessions();   // reathle-sessions.js
  bindRehabExercises();  // reathle-exercises.js
  bindRehabMessages();   // reathle-messages.js
  document.querySelector('.rehab-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rehab-view]');
    if (b) rehabView(b.dataset.rehabView);
  });
  const vue = new URL(location.href).searchParams.get('vue');
  rehabView(['seances', 'exercices', 'messages'].includes(vue) ? vue : 'joueurs', false);
  await loadRehab();
  if (vue !== 'messages') rmLoad();   // non-lus dans le titre de l'onglet (reathle-messages.js)
  onRestore(loadRehab);   // retour arrière : liste relue (app.js)
})();

/* Joueurs, Séances, Exercices ou Messages ; séances et exercices sont lus à la première ouverture de leur onglet,
   les messages à chaque ouverture (abonnement coupé en quittant l'onglet). */
function rehabView(view, push = true) {
  const was = document.querySelector('[data-rehab-view][aria-pressed="true"]')?.dataset.rehabView;
  document.querySelectorAll('[data-rehab-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.rehabView === view)));
  document.getElementById('rehabPlayers').classList.toggle('hidden', view !== 'joueurs');
  document.getElementById('rehabSessions').classList.toggle('hidden', view !== 'seances');
  document.getElementById('rehabExercises').classList.toggle('hidden', view !== 'exercices');
  document.getElementById('rehabMessages').classList.toggle('hidden', view !== 'messages');
  if (push) {
    const u = new URL(location.href);
    if (view !== 'joueurs') u.searchParams.set('vue', view); else u.searchParams.delete('vue');
    if (view !== 'messages') u.searchParams.delete('joueur');
    history.replaceState(null, '', u);
  }
  if (view === 'seances' && !RS.rows.length && !RS.models.length) loadRehabSessions();
  if (view === 'exercices' && !RX.loaded) loadRehabExercises();
  if (view === 'messages' && (was !== 'messages' || !RM.loaded)) loadRehabMessages();
  if (view !== 'messages' && was === 'messages') rehabMessagesLeave();
}

async function loadRehab() {
  const [pRes, lRes, blesses, etapes] = await Promise.all([
    sb.from('players').select('id, nom, prenom, team_id, other_team_ids, exterieur').order('nom'),
    sb.rpc('my_player_levels'),
    loadBlesses(),
    loadEtapes(),
  ]);
  if (pRes.error) {
    console.error('Joueurs illisibles', pRes.error);
    document.getElementById('rehabList').innerHTML = '<div class="empty">Les joueurs n’ont pas pu être chargés. Vérifiez la connexion.</div>';
    return;
  }
  if (lRes.error) console.warn('Niveaux d’accès indisponibles', lRes.error.message);
  rehabPlayers = (pRes.data || []).filter(p => !p.exterieur);
  rehabLevels = new Map((lRes.data || []).map(r => [Number(r.player_id), r.niveau]));
  rehabBlesses = blesses;
  rehabEtapes = etapes;
  if (blesseMissing) toast(UPDATE_NEEDED, 'error');
  renderRehab();
  if (RS.rows.length) renderRehabSessions();   // noms des joueurs arrivés après les séances
  if (RM.loaded) rmNames();                    // et après les fils de messages
}

function shownRehab() {
  const q = searchKey(document.getElementById('rehabSearch').value.trim());
  const team = Number(document.getElementById('rehabTeam').value) || null;
  const st = document.getElementById('rehabStatut').value;
  return rehabPlayers.filter(p => (!q || searchKey(playerFullName(p)).includes(q))
    && (!team || p.team_id === team || (p.other_team_ids || []).includes(team))
    && (!st || (st === 'blesse') === rehabBlesses.has(p.id)));
}

function renderRehab() {
  const n = rehabBlesses.size;
  document.getElementById('rehabSub').textContent = `${rehabPlayers.length} joueur${rehabPlayers.length > 1 ? 's' : ''} | ${n} blessé${n > 1 ? 's' : ''}`;
  const wrap = document.getElementById('rehabList');
  if (!rehabPlayers.length) { wrap.innerHTML = '<div class="empty">Aucun joueur.</div>'; return; }
  const shown = shownRehab();
  if (!shown.length) {
    wrap.innerHTML = document.getElementById('rehabStatut').value === 'blesse' && !document.getElementById('rehabSearch').value.trim()
      ? '<div class="empty">Aucun joueur blessé. Cochez « Blessé » sur un joueur (ici avec « Tous les joueurs », dans Joueurs ou sur sa fiche) : il arrive dans cette liste.</div>'
      : '<div class="empty">Aucun joueur ne correspond à cette recherche.</div>';
    return;
  }
  // Par équipe principale, dans l'ordre des équipes du club ; puis ceux sans équipe.
  const teams = window.CLUB_TEAMS || [];
  const groups = [...teams.map(t => [t.nom, shown.filter(p => p.team_id === t.id)]),
    [teams.length ? 'Sans équipe' : 'Joueurs', shown.filter(p => !teams.some(t => t.id === p.team_id))]].filter(([, list]) => list.length);
  wrap.innerHTML = groups.map(([label, list]) => {
    const hurt = list.filter(p => rehabBlesses.has(p.id)).length;
    return `<section class="rehab-group">
      <h2>${escapeHtml(label)} <span>${list.length} joueur${list.length > 1 ? 's' : ''}${hurt ? ` | ${hurt} blessé${hurt > 1 ? 's' : ''}` : ''}</span></h2>
      <table class="table rehab-table"><thead><tr><th scope="col">Joueur</th><th scope="col">Statut</th><th scope="col">Étape de réathlé</th></tr></thead><tbody>
      ${list.map(rehabRow).join('')}</tbody></table></section>`;
  }).join('');
}

function rehabRow(p) {
  const editable = canSetBlesse(rehabProfile.role, rehabLevels.get(p.id) || 'lecture');
  const also = (p.other_team_ids || []).map(teamName).filter(Boolean);
  return `<tr><td>${playerLink(p.id, playerFullName(p))}${also.length ? ` <small class="text-muted">| aussi ${escapeHtml(also.join(', '))}</small>` : ''}</td>
    <td>${blesseCell(p, rehabBlesses.get(p.id), editable) || '<span class="text-muted">—</span>'}</td>
    <td>${etapeCell(p, rehabBlesses.has(p.id) && rehabEtapes.get(p.id), editable)}</td></tr>`;
}
