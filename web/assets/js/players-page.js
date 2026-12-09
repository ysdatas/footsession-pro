/* ============================================================
   LMFC Performance — players-page.js (Chemin B / Supabase)
   Effectif en lignes compactes : le nom à gauche, taille — poids —
   poste à droite (dernière mesure connue, rien d'inventé). Recherche
   par nom, filtre par poste, ajout d'un joueur. Un clic ouvre la
   fiche joueur (player-performance), point d'entrée vers Performance et
   Vidéos. Les présences se consultent sur la fiche.
   Les données sont scopées au club via RLS, et à l'équipe choisie
   dans le menu (nav.js).
   ============================================================ */

let playersCache = [];
let myProfile = null;
let CAN_EDIT_PLAYERS = false;
let readOnlyIds = new Set();   // joueurs visibles en lecture seule (exception, lecture club : lmfc_v19.sql)
const canWritePlayer = (id) => CAN_EDIT_PLAYERS && !readOnlyIds.has(Number(id));
/* Mode sélection (administrateur, coachs) : plusieurs fiches d'un coup, modification
   groupée ; suppression : administrateur. Maj + clic prend une plage (pickRange). */
const pickPlayers = { on: false, ids: new Set(), anchor: null };

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  myProfile = ctx.profile;

  document.getElementById('uName').textContent = myProfile.nom || 'Utilisateur';
  document.getElementById('uRole').textContent = (ROLE_LABELS[myProfile.role] || myProfile.role).toUpperCase();
  document.getElementById('uAvatar').textContent = (myProfile.nom || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });

  const team = currentTeam();
  document.querySelector('.page-head h1').textContent = team ? `Joueurs — ${team.nom}` : 'Joueurs du club';

  CAN_EDIT_PLAYERS = canEditPlayers(myProfile.role);
  if (CAN_EDIT_PLAYERS) {
    document.getElementById('btnAddPlayer').classList.remove('hidden');
    document.getElementById('btnAddPlayer').addEventListener('click', () => openPlayerModal());
    document.getElementById('m-save').addEventListener('click', savePlayer);
    document.getElementById('m-delete').addEventListener('click', deleteFromModal);
    pxInit();   // joueur déjà dans le club (player-exists.js, lmfc_v89.sql)
  }

  // Import du classeur du préparateur : réservé aux rôles qui écrivent la
  // performance (can_edit_physical() côté base, lmfc_v60.sql : admin, coach, préparateur, analyste).
  if (canEditPerformanceData(myProfile.role)) {
    const btn = document.getElementById('btnImportExcel');
    btn.classList.remove('hidden');
    btn.addEventListener('click', () => ExcelImport.open({
      clubId: myProfile.club_id,
      seasonStartMonth: clubSeasonStartMonth(myProfile.clubs),
      userId: myProfile.id,
      onDone: loadGrid,
    }));
  }

  // Sélection : qui modifie des joueurs. Supprimer reste à l'administrateur (RLS players_delete).
  if (CAN_EDIT_PLAYERS) {
    const btn = document.getElementById('btnSelectPlayers');
    btn.classList.remove('hidden');
    btn.addEventListener('click', () => setPickPlayers(!pickPlayers.on));
  }

  document.getElementById('searchPlayer').addEventListener('input', renderGrid);
  document.getElementById('posteFilter').addEventListener('change', renderGrid);
  document.getElementById('videoFilter').addEventListener('change', renderGrid);
  document.getElementById('blesseFilter').addEventListener('change', renderGrid);
  // Relance « vidéos à regarder » (remind-ui.js, lmfc_v59.sql) : les joueurs affichés qui ne les ont pas toutes regardées.
  document.getElementById('btnRemindVideos').addEventListener('click', () => {
    const late = shownPlayers().filter(p => p.watch && p.watch.vues < p.watch.videos);
    if (!late.length) return toast('Les joueurs affichés ont regardé toutes leurs vidéos.', 'success');
    openRemindDialog({ kind: 'video', label: 'Joueurs affichés qui n’ont pas regardé toutes les vidéos envoyées.',
      players: late.map(p => ({ id: p.id, name: fullName(p) })) });
  });

  await loadGrid();
  onRestore(loadGrid);   // retour arrière : liste relue (app.js)
})();

function avatarClass(i) { return 'av' + (i % 6); }
/* Initiales : sans nom de famille, (p.nom || '')[0] vaut undefined et
   la concaténation affichait « Aundefined ». */
function playerInitials(p) {
  return (((p?.prenom || p?.nom || '')[0] || '') + ((p?.nom || '')[0] || '') || '?').toUpperCase();
}
const fullName = playerFullName;   // app.js

/* ---------- Grille ---------- */
async function loadGrid() {
  try {
    // select('*') : team_id et ligne n'existent qu'après leurs migrations ;
    // une liste explicite ferait échouer la page tant qu'elles manquent.
    // Joueurs, mesures et niveaux d'accès en une vague (avant : les joueurs d'abord).
    // La base ne renvoie que les mesures des joueurs permis ; seules celles des
    // joueurs affichés servent (latestMeasures, par joueur).
    const [pRes, mRes, lRes, wRes, blesses] = await Promise.all([
      byPlayerTeam(sb.from('players').select('*').order('nom')),
      sb.from('player_physical_measurements').select('player_id, season_key, month_label, measured_at, height_cm, weight_kg'),
      CAN_EDIT_PLAYERS ? sb.rpc('my_player_levels') : Promise.resolve({ data: [] }),
      // Vidéos regardées (lmfc_v58.sql) : mêmes droits que le suivi des lectures.
      ['admin', 'coach', 'analyste', 'lecteur'].includes(myProfile.role) ? sb.rpc('video_watch_summary') : Promise.resolve({ data: null }),
      myProfile.role === 'lecteur' ? Promise.resolve(new Map()) : loadBlesses(),   // statut « Blessé » (lmfc_v81.sql), jamais au lecteur
    ]);
    if (pRes.error) throw pRes.error;
    const players = pRes.data || [];
    // Photos : liens gardés en mémoire d'une page à l'autre (app.js), souvent sans réseau.
    const photos = await signedUrls('player-photos', players.map(p => p.photo_path));
    if (mRes.error) console.warn('Mesures indisponibles pour la liste des joueurs', mRes.error.message);
    if (lRes.error) console.warn('Niveaux d’accès indisponibles', lRes.error.message);
    readOnlyIds = new Set((lRes.data || []).filter(r => r.niveau !== 'modification').map(r => Number(r.player_id)));
    const last = latestMeasures(mRes.data || []);
    if (wRes.error) console.warn('Suivi des vidéos indisponible (lmfc_v58.sql ?)', wRes.error.message);
    const watch = new Map((wRes.data || []).map(w => [Number(w.player_id), w]));
    document.getElementById('videoFilter').classList.toggle('hidden', !wRes.data);
    document.getElementById('btnRemindVideos').classList.toggle('hidden', !wRes.data || !['admin', 'coach', 'analyste'].includes(myProfile.role));
    playersCache = players.map(p => ({ ...p, photo_url: photos.get(p.photo_path) || null, ...last.get(p.id), watch: watch.get(p.id) || null, blesse: blesses.get(p.id) || null }));
    document.getElementById('blesseFilter').classList.toggle('hidden', myProfile.role === 'lecteur' || blesseMissing);

    fillPosteFilter();
    renderUnassigned();
    renderGrid();
    document.getElementById('playersSub').textContent =
      `${playersCache.length} joueur${playersCache.length > 1 ? 's' : ''}`;
  } catch (e) { toast(e.message, 'error'); }
}

function fillPosteFilter() {
  const select = document.getElementById('posteFilter');
  const current = select.value;
  const postes = [...new Set(playersCache.map(p => (p.poste || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'fr'));
  select.innerHTML = '<option value="">Tous postes</option>'
    + postes.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
  select.value = postes.includes(current) ? current : '';
  restoreRemembered(select.parentElement);   // filtre retenu (mémoire de navigation)
}

/* Glisser une carte vers une autre rubrique enregistre la ligne du
   joueur (colonne players.ligne). Sans cette colonne (migration
   player_lines.sql non passée), les cartes ne se déplacent pas. */
const canDragLines = () => CAN_EDIT_PLAYERS && !pickPlayers.on && playersCache.some(p => 'ligne' in p)
  && matchMedia('(pointer: fine)').matches;   // glisser-déposer à la souris ; au doigt, la ligne se change sur la fiche

/* Dernière taille et dernier poids de chaque joueur, sur sa saison la
   plus récente (le mois fait foi, comme sur la fiche Performance). */
function latestMeasures(rows) {
  const out = new Map();
  const byPlayer = new Map();
  rows.forEach(r => byPlayer.set(r.player_id, [...(byPlayer.get(r.player_id) || []), r]));
  for (const [pid, list] of byPlayer) {
    const season = latestSeasonOf(list);
    const ordered = list.filter(r => !season || r.season_key === season)
      .sort((a, b) => (MONTHS.indexOf(a.month_label) - MONTHS.indexOf(b.month_label))
        || String(a.measured_at || '').localeCompare(String(b.measured_at || '')));
    const lastOf = (k) => ordered.filter(r => num(r[k]) !== null).at(-1)?.[k] ?? null;
    out.set(pid, { height_cm: lastOf('height_cm'), weight_kg: lastOf('weight_kg') });
  }
  return out;
}
const frNum = (v, d) => Number(v).toFixed(d).replace('.', ',');

function setPickPlayers(on) {
  pickPlayers.on = on; pickPlayers.ids.clear(); pickPlayers.anchor = null;
  const btn = document.getElementById('btnSelectPlayers');
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('active', on);
  renderGrid();
}
/* Joueurs affichés (recherche et filtre appliqués) : « Tout sélectionner » porte sur eux. */
function shownPlayers() {
  const q = normalizeName(document.getElementById('searchPlayer').value);
  const poste = document.getElementById('posteFilter').value, vid = document.getElementById('videoFilter').value;
  const bl = document.getElementById('blesseFilter').value;
  return playersCache.filter(p => (!q || normalizeName(fullName(p)).includes(q)) && (!poste || (p.poste || '').trim() === poste) && watchMatch(p.watch, vid)
    && (!bl || (bl === 'blesse') === !!p.blesse));
}
/* Filtre « vidéos » : w = résumé du joueur (video_watch_summary) ; sans vidéo envoyée, seul « Toutes » le montre. */
function watchMatch(w, f) {
  if (!f) return true;
  if (!w?.videos) return false;
  if (f === 'toutes') return w.vues === w.videos;
  if (f === 'partiel') return w.vues + w.ouvertes > 0 && w.vues < w.videos;
  if (f === 'aucune') return w.vues + w.ouvertes === 0;
  return w.vues < w.videos;   // reste
}
function renderPlayersBulk() {
  const box = document.getElementById('playersBulk');
  if (!pickPlayers.on) { box.innerHTML = ''; return; }
  box.innerHTML = bulkBarHtml({ n: pickPlayers.ids.size, total: shownPlayers().length, noun: PLAYER_NOUN,
    actions: [{ key: 'edit', label: 'Modifier', primary: true },
      ...(myProfile.role === 'admin' ? [{ key: 'delete', label: 'Supprimer', danger: true }] : [])] });
}
document.getElementById('playersBulk').addEventListener('click', (e) => {
  const act = e.target.closest('[data-bulk]')?.dataset.bulk;
  if (act === 'all') shownPlayers().forEach(p => pickPlayers.ids.add(p.id));
  else if (act === 'none') pickPlayers.ids.clear();
  else if (act === 'done') return setPickPlayers(false);
  else if (act === 'edit') return editPickedPlayers();
  else if (act === 'delete') return deletePickedPlayers();
  else return;
  renderGrid();
});
/* Modification groupée : équipe, poste, ligne ; le reste de chaque fiche ne bouge
   pas. Un coach ne range que dans ses équipes (une fiche qu'il ne verrait plus
   ferait refuser toute l'opération). La base décide joueur par joueur (RLS). */
const PLAYER_NOUN = ['joueur', 'joueurs', false];
async function editPickedPlayers() {
  const list = playersCache.filter(p => pickPlayers.ids.has(p.id));
  if (!list.length) return;
  const teams = window.CLUB_TEAMS || [];
  const mine = teams.filter(ownTeam);
  const postes = [...document.querySelectorAll('#poste-list option')].map(o => o.value);
  const fields = [];
  if (teams.length && (myProfile.role === 'admin' || mine.length) && list.every(p => 'team_id' in p)) {
    fields.push({ key: 'team_id', label: 'Équipe', options: [
      ...(myProfile.role === 'admin' ? [['', 'Sans équipe']] : []),
      ...mine.map(t => [t.id, t.nom]),
    ], parse: (v) => Number(v) || null });
  }
  fields.push({ key: 'poste', label: 'Poste', list: [...new Set([...playersCache.map(p => (p.poste || '').trim()).filter(Boolean), ...postes])] });
  if (list.every(p => 'ligne' in p)) {
    fields.push({ key: 'ligne', label: 'Ligne', options: [['', 'Selon le poste'], ...PLAYER_LINES.map(l => [l.key, LINE_SINGULAR[l.key]])], parse: (v) => v || null });
  }
  const patch = await bulkEditDialog({ noun: PLAYER_NOUN, rows: list, names: list.map(fullName), fields,
    blocked: list.filter(p => !canWritePlayer(p.id)).map(fullName) });
  if (!patch) return;
  try {
    const { data, error } = await sb.from('players').update(patch).in('id', list.map(p => p.id)).select('id');
    if (error) throw error;
    bulkReport(data?.length || 0, list.length, PLAYER_NOUN, 'modifié');
    await loadGrid();
  } catch (e) {
    console.error('Joueurs non modifiés', e);
    toast(e.message, 'error');
  }
}

/* Suppression groupée : chaque joueur part dans la corbeille avec toute sa
   fiche (mesures, tests, vidéos, objectifs, parcours, présences). */
async function deletePickedPlayers() {
  return deletePlayers(playersCache.filter(p => pickPlayers.ids.has(p.id)));
}
/* Depuis « Modifier le joueur » : la même suppression, pour lui seul. */
async function deleteFromModal() {
  const p = playersCache.find(x => x.id === Number(document.getElementById('m-id').value));
  if (!p) return;
  closeModal('playerModal');
  await deletePlayers([p]);
}
async function deletePlayers(list) {
  if (!list.length) return;
  if (!(await trashReady())) {
    return toast('La corbeille n’est pas disponible : la suppression d’un joueur doit rester récupérable. Prévenez l’administrateur du club.', 'error');
  }
  const linked = list.filter(p => p.auth_user_id).length;
  if (!await confirmDialog(`Supprimer ${list.length > 1 ? `ces ${list.length} joueurs` : 'ce joueur'} ?\n\n${namesList(list.map(fullName))}\n\n`
    + 'Chaque fiche part avec tout ce qui la concerne : mesures, tests, vidéos et séquences, objectifs et préventions, programme, parcours, présences.'
    + (linked ? `\n${linked > 1 ? `${linked} comptes joueurs n’auront` : 'Un compte joueur n’aura'} plus accès à son espace.` : '')
    + '\n\nRécupérable depuis la Corbeille.')) return;
  try {
    const { data, error } = await sb.from('players').delete().in('id', list.map(p => p.id)).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Suppression réservée à l’administrateur du club.');
    toast(`${data.length} joueur${data.length > 1 ? 's' : ''} dans la corbeille.`, 'success');
    pickPlayers.ids.clear();
    await loadGrid();
  } catch (e) {
    console.error('Suppression des joueurs impossible', e);
    toast(e.message, 'error');
  }
}

function playerRow(p) {
  const i = playersCache.indexOf(p);
  const photo = p.photo_url
    ? `<img class="pr-photo" src="${escapeHtml(p.photo_url)}" alt="" loading="lazy" draggable="false">`
    : `<span class="pr-avatar ${avatarClass(i)}">${escapeHtml(playerInitials(p))}</span>`;
  // L'équipe n'est rappelée que lorsque toutes les équipes sont affichées.
  const team = p.exterieur ? extTeamLabel(p)   // joueur extérieur : lmfc_v54.sql, player-exterieur.js
    : !currentTeamId() && 'team_id' in p ? [p.team_id, ...(p.other_team_ids || [])].map(teamName).filter(Boolean).join(' / ') : '';
  const data = [
    num(p.height_cm) !== null ? `<span title="Taille">${frNum(p.height_cm / 100, 2)} m</span>` : '',
    num(p.weight_kg) !== null ? `<span title="Poids">${frNum(p.weight_kg, 1)} kg</span>` : '',
    p.poste ? `<span class="pr-poste" title="Poste">${escapeHtml(p.poste)}</span>` : '',
  ].filter(Boolean).join('');
  if (pickPlayers.on) {
    const on = pickPlayers.ids.has(p.id);
    return `<div class="player-row is-selectable${on ? ' is-picked' : ''}" data-pick="${p.id}" role="checkbox" aria-checked="${on}" tabindex="0">
    ${selCheckHtml(on)}${photo}
    <span class="pr-name"><strong>${escapeHtml(fullName(p))}</strong>${team ? `<small>${escapeHtml(team)}</small>` : ''}</span>
    <span class="pr-data">${data}</span>
  </div>`;
  }
  // Modifier : double-clic sur la ligne, ou le crayon (toujours visible sur écran tactile).
  const edit = canWritePlayer(p.id) ? `<span class="pr-edit" data-edit="${p.id}" role="button" title="Modifier (ou double-clic sur la ligne)" aria-label="Modifier ${escapeHtml(fullName(p))}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg></span>` : '';
  return `<a class="player-row${canWritePlayer(p.id) ? ' can-edit' : ''}" href="player-performance?id=${p.id}" data-id="${p.id}" draggable="${canDragLines() && !p.exterieur}">
    ${photo}
    <span class="pr-name"><strong>${escapeHtml(fullName(p))}</strong>${team ? `<small>${escapeHtml(team)}</small>` : ''}${p.blesse ? `<small class="blesse-on">${escapeHtml(blesseLabel(p.blesse))}</small>` : ''}</span>
    <span class="pr-data">${data}</span>
    ${edit}
    <svg class="pr-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
  </a>`;
}

function renderGrid() {
  renderPlayersBulk();
  const wrap = document.getElementById('gridView');
  if (!playersCache.length) {
    wrap.innerHTML = `<div class="empty">Aucun joueur.${CAN_EDIT_PLAYERS ? '<br>Cliquez sur « Ajouter ».' : ''}</div>`;
    return;
  }
  const q = normalizeName(document.getElementById('searchPlayer').value);
  const poste = document.getElementById('posteFilter').value;
  const filtering = !!(q || poste || document.getElementById('videoFilter').value || document.getElementById('blesseFilter').value);
  const shown = shownPlayers();
  if (!shown.length) {
    wrap.innerHTML = '<div class="empty">Aucun joueur ne correspond à cette recherche.</div>';
    return;
  }
  const drag = canDragLines();
  const groups = [...PLAYER_LINES, { key: null, label: 'À classer' }];
  wrap.innerHTML = (drag ? '<p class="lines-hint">Glisser un joueur pour changer sa ligne.</p>' : '')
    + groups.map(g => {
      const members = shown.filter(p => !p.exterieur && lineOf(p) === g.key);
      // Rubriques vides : gardées comme zones de dépôt, sauf pendant une recherche.
      if (!members.length && (g.key === null || filtering || !drag)) return '';
      return `<section class="line-group line-${g.key || 'none'}" ${g.key && drag ? `data-line="${g.key}"` : ''}>
        <h2 class="line-title">${g.label}<span>${members.length}</span></h2>
        <div class="players-list">${members.map(playerRow).join('')
          || '<div class="line-empty">Glissez un joueur ici</div>'}</div>
      </section>`;
    }).join('')
    // Joueurs extérieurs (lmfc_v54.sql) : d'aucun effectif, à part, pour les retrouver.
    + (shown.some(p => p.exterieur) ? `<section class="line-group line-ext">
        <h2 class="line-title">Joueurs extérieurs<span>${shown.filter(p => p.exterieur).length}</span></h2>
        <div class="players-list">${shown.filter(p => p.exterieur).map(playerRow).join('')}</div></section>` : '');
}

/* Mode sélection : un clic (ou Espace / Entrée) coche la ligne ; Maj + clic,
   toute la plage depuis le clic précédent (dans l'ordre affiché). */
const togglePick = (row, range = false) => {
  const id = Number(row.dataset.pick);
  const order = () => [...document.querySelectorAll('.player-row[data-pick]')].map(r => Number(r.dataset.pick));
  if (range && pickPlayers.anchor !== null) pickRange(order(), pickPlayers.anchor, id).forEach(x => pickPlayers.ids.add(x));
  else if (pickPlayers.ids.has(id)) pickPlayers.ids.delete(id);
  else pickPlayers.ids.add(id);
  pickPlayers.anchor = id;
  renderGrid();
  document.querySelector(`.player-row[data-pick="${id}"]`)?.focus();
};
/* Clic simple : la fiche. Double-clic ou crayon : modifier le joueur. Pour qui
   peut modifier, la fiche s'ouvre après un court délai (le temps de voir venir
   un second clic) ; Ctrl/Cmd-clic et le clavier l'ouvrent comme un lien. */
let openTimer = null;
const playerById = (id) => playersCache.find(x => x.id === Number(id));
document.getElementById('gridView').addEventListener('click', (e) => {
  const row = e.target.closest('.player-row[data-pick]');
  if (row) return togglePick(row, e.shiftKey);
  const edit = e.target.closest('[data-edit]');
  if (edit) { e.preventDefault(); clearTimeout(openTimer); return openPlayerModal(playerById(edit.dataset.edit)); }
  const link = e.target.closest('a.player-row');
  if (!link || !canWritePlayer(link.dataset.id) || !e.detail || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  clearTimeout(openTimer);
  if (e.detail === 1) openTimer = setTimeout(() => { location.href = link.href; }, 220);
});
document.getElementById('gridView').addEventListener('dblclick', (e) => {
  const link = e.target.closest('a.player-row');
  if (!link || !canWritePlayer(link.dataset.id)) return;
  e.preventDefault();
  clearTimeout(openTimer);
  openPlayerModal(playerById(link.dataset.id));
});
document.getElementById('gridView').addEventListener('keydown', (e) => {
  const row = e.target.closest('.player-row[data-pick]');
  if (row && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); togglePick(row); }
});

/* ---------- Glisser-déposer entre rubriques ---------- */
let draggedId = null;
document.getElementById('gridView').addEventListener('dragstart', (e) => {
  const card = e.target.closest('.player-row[draggable="true"]');
  if (!card) return;
  draggedId = Number(card.dataset.id);
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(draggedId));
  card.classList.add('is-dragging');
});
document.getElementById('gridView').addEventListener('dragend', (e) => {
  e.target.closest('.player-row')?.classList.remove('is-dragging');
  document.querySelectorAll('.line-group.is-over').forEach(g => g.classList.remove('is-over'));
  draggedId = null;
});
document.getElementById('gridView').addEventListener('dragover', (e) => {
  const group = e.target.closest('.line-group[data-line]');
  if (!group || draggedId === null) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.line-group.is-over').forEach(g => { if (g !== group) g.classList.remove('is-over'); });
  group.classList.add('is-over');
});
document.getElementById('gridView').addEventListener('drop', async (e) => {
  const group = e.target.closest('.line-group[data-line]');
  if (!group || draggedId === null) return;
  e.preventDefault();
  const p = playersCache.find(x => x.id === draggedId);
  const target = group.dataset.line;
  if (!p || lineOf(p) === target) return;
  const previous = p.ligne;
  p.ligne = target;
  renderGrid();
  const { error } = await sb.from('players').update({ ligne: target }).eq('id', p.id);
  if (error) {
    p.ligne = previous;
    renderGrid();
    console.error('Changement de ligne refusé', error);
    toast(/ligne/.test(error.message) ? updateNeeded('player_lines.sql') : error.message, 'error');
    return;
  }
  toast(`${fullName(p)} → ${LINE_SINGULAR[target]}`, 'success');
});

/* ---------- Joueurs sans équipe ---------- */
/* Seul l'administrateur voit les fiches sans équipe (lmfc_v39.sql). Une équipe
   est choisie : on propose de les y rattacher en un clic plutôt que fiche par fiche. */
function renderUnassigned() {
  const box = document.getElementById('unassignedBar');
  const team = currentTeam();
  const orphans = playersCache.filter(p => 'team_id' in p && p.team_id == null && !p.exterieur);   // extérieur : sans équipe par nature
  if (!orphans.length || !CAN_EDIT_PLAYERS) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.innerHTML = `<span>${orphans.length} joueur${orphans.length > 1 ? 's' : ''} sans équipe : le staff des équipes ne ${orphans.length > 1 ? 'les' : 'le'} voit pas.</span>
    ${team ? `<button class="btn btn-sm btn-primary" type="button" id="btnAssignTeam">Rattacher à ${escapeHtml(team.nom)}</button>` : `<span>Choisissez une équipe dans le menu pour ${orphans.length > 1 ? 'les y' : 'l’y'} rattacher.</span>`}`;
  document.getElementById('btnAssignTeam')?.addEventListener('click', async (e) => {
    if (!await confirmDialog(`Rattacher ${orphans.length} joueur${orphans.length > 1 ? 's' : ''} à l'équipe ${team.nom} ?`)) return;
    e.target.disabled = true;
    try {
      const { error } = await sb.from('players').update({ team_id: team.id }).in('id', orphans.map(p => p.id));
      if (error) throw error;
      toast('Joueurs rattachés', 'success');
      await loadGrid();
    } catch (err) { e.target.disabled = false; toast(err.message, 'error'); }
  });
}

/* ---------- Ajout et modification ---------- */
/* Un coach n'ajoute ou ne retire que ses équipes, et crée dans l'une d'elles (lmfc_v39.sql). */
const ownTeam = (t) => myProfile.role === 'admin' || (myProfile.team_ids || []).includes(t.id);
function openPlayerModal(p = null) {
  document.getElementById('playerModalTitle').textContent = p ? 'Modifier le joueur' : 'Nouveau joueur';
  document.getElementById('m-id').value = p?.id || '';
  document.getElementById('m-prenom').value = p?.prenom || '';
  document.getElementById('m-nom').value = p?.nom || '';
  document.getElementById('m-poste').value = p?.poste || '';
  document.getElementById('m-exists').classList.add('hidden');
  // Supprimer : administrateur seulement (RLS players_delete), comme la sélection.
  document.getElementById('m-delete').classList.toggle('hidden', !(p?.id && myProfile.role === 'admin'));
  const teams = window.CLUB_TEAMS || [];
  document.getElementById('m-team-field').classList.toggle('hidden', !teams.length || (p && !('team_id' in p)));
  // Nouveau joueur : un coach le crée dans une de ses équipes ; une fiche existante garde la sienne.
  const admin = myProfile.role === 'admin', mine = teams.filter(t => ownTeam(t) || t.id === p?.team_id);
  document.getElementById('m-team').innerHTML = (admin ? '<option value="">Sans équipe</option>' : '')
    + mine.map(t => `<option value="${t.id}">${escapeHtml(t.nom)}</option>`).join('');
  document.getElementById('m-team').value = p ? (p.team_id ?? '') : (mine.some(t => t.id === currentTeamId()) ? currentTeamId() : admin ? '' : mine[0]?.id ?? '');
  // Plusieurs équipes (lmfc_v7.sql), comme sur la fiche : l'équipe principale compte
  // pour les moyennes « équipe », les autres le font apparaître dans leurs listes.
  // Celles d'autres coachs restent affichées, figées : seul l'administrateur y touche. Une seule équipe possible : rien à choisir.
  const others = p?.other_team_ids || [], choices = teams.filter(t => ownTeam(t) || others.includes(t.id));
  // Un coach qui voit un joueur d'une autre équipe peut aussi l'ajouter à la sienne (une seule fiche par joueur).
  const hasOther = (choices.length > 1 || choices.some(t => ownTeam(t) && t.id !== p?.team_id && p)) && (!p || 'other_team_ids' in p);
  document.getElementById('m-other-field').classList.toggle('hidden', !hasOther);
  document.getElementById('m-other-teams').innerHTML = !hasOther ? '' : choices.map(t => `<label class="check"><input type="checkbox" value="${t.id}"${
    others.includes(t.id) ? ' checked' : ''}${ownTeam(t) ? '' : ' disabled data-locked'}> ${escapeHtml(t.nom)}</label>`).join('');
  syncOtherTeams();
  openModal('playerModal');
}
/* L'équipe principale ne se coche pas aussi en « autre équipe ». */
function syncOtherTeams() {
  const main = Number(document.getElementById('m-team').value) || null;
  document.querySelectorAll('#m-other-teams input:not([data-locked])').forEach(b => {
    b.disabled = Number(b.value) === main;
    if (b.disabled) b.checked = false;
  });
}
document.getElementById('m-team').addEventListener('change', syncOtherTeams);
const otherTeamsOf = () => (document.getElementById('m-other-field').classList.contains('hidden') ? null
  : [...document.querySelectorAll('#m-other-teams input:checked')].map(b => Number(b.value)));

async function savePlayer() {
  const nom = document.getElementById('m-nom').value.trim();
  if (!nom) return toast('Le nom est obligatoire.', 'error');
  const editId = Number(document.getElementById('m-id').value) || null;
  if (editId) return updatePlayer(editId, nom);
  const body = {
    club_id: myProfile.club_id,
    nom, prenom: document.getElementById('m-prenom').value.trim() || null,
    poste: document.getElementById('m-poste').value.trim() || null,
  };
  const teamId = document.getElementById('m-team').value;
  if (!teamId && myProfile.role !== 'admin' && (window.CLUB_TEAMS || []).length) return toast('Choisissez l’équipe du joueur : seul l’administrateur crée une fiche sans équipe.', 'error');
  if (teamId) body.team_id = Number(teamId);
  if (otherTeamsOf()?.length) body.other_team_ids = otherTeamsOf();
  try {
    // Sans « .select() » : la règle de lecture (my_visible_players, lmfc_v21.sql) cherche le joueur
    // parmi ceux qui existent déjà, et refuserait l'ajout s'il fallait le renvoyer. Relu ensuite.
    const { error } = await sb.from('players').insert(body);
    if (error) throw error;
    const { data } = await sb.from('players').select('id').eq('club_id', body.club_id).eq('nom', nom)
      .order('id', { ascending: false }).limit(1).maybeSingle();
    closeModal('playerModal');
    toast('Joueur ajouté', 'success');
    window.location.href = data ? `player-performance?id=${data.id}` : 'players';
  } catch (e) { toast(e.message, 'error'); }
}

async function updatePlayer(id, nom) {
  const body = {
    nom, prenom: document.getElementById('m-prenom').value.trim() || null,
    poste: document.getElementById('m-poste').value.trim() || null,
  };
  if (!document.getElementById('m-team-field').classList.contains('hidden')) body.team_id = Number(document.getElementById('m-team').value) || null;
  if (otherTeamsOf()) body.other_team_ids = otherTeamsOf();
  try {
    // .select : une modification refusée par la base ne renvoie aucune ligne, sans erreur.
    const { data, error } = await sb.from('players').update(body).eq('id', id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Modification refusée : droits insuffisants.');
    closeModal('playerModal');
    toast('Joueur modifié', 'success');
    await loadGrid();
  } catch (e) {
    console.error('Joueur non modifié', e);
    toast(e.message, 'error');
  }
}
