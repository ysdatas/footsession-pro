/* ============================================================
   LMFC Performance — match-compo.js (Retours de match)
   Composition sur le terrain (lmfc_v94.sql), au-dessus de la liste des
   joueurs du match :
     - le système de jeu (matches.systeme) ; ses 11 cases, de 0 (gardien)
       à 10, suivent le rôle (numéro classique moins un, MC_SYSTEMS) :
       changer de système garde chacun à son rôle ;
     - chaque titulaire à sa case (match_players.poste), avec son numéro
       et son nom ; les remplaçants et les titulaires sans case à côté ;
     - déplacer : cliquer un joueur puis une case (clavier : Tab, Entrée,
       Échap annule), ou le glisser à la souris. Un remplaçant posé sur le
       terrain devient titulaire ; le titulaire qu'il remplace passe sur
       le banc. « Sur le banc » : remplaçant, sans case ;
     - un remplaçant n'occupe jamais de case (la base vide poste aussi) ;
     - séquences vidéo de chaque joueur sur ce match (video_sequences.player_id,
       vidéos reliées au match par player_videos.match_id, lmfc_v75.sql).
   La liste des statistiques reste la saisie ; le statut changé là
   (Titulaire, Remplaçant) se voit aussitôt ici.
   Dépend de matchs-page.js (editing, playerOf, renderRows), app.js.
   ============================================================ */

/* Cases d'un système : [libellé, x %, y % depuis le haut (on attaque vers le haut), ligne]. La case suit le
   numéro classique du rôle moins un : 0 gardien, 1 côté droit, 2 côté gauche, 3 et 4 axe de la défense,
   5 sentinelle (3e axial à trois derrière), 6 couloir droit devant, 7 milieu droit, 8 avant-centre,
   9 meneur ou 2e attaquant, 10 couloir gauche devant : d'un système à l'autre, chacun garde son rôle. */
const MC_SYSTEMS = {
  '4-3-3': [['GB', 50, 91, 'G'], ['DD', 86, 73, 'D'], ['DG', 14, 73, 'D'], ['DC', 63, 77, 'D'], ['DC', 37, 77, 'D'],
    ['MDC', 50, 59, 'M'], ['AD', 83, 27, 'A'], ['MC', 73, 52, 'M'], ['BU', 50, 19, 'A'], ['MC', 27, 52, 'M'], ['AG', 17, 27, 'A']],
  '4-4-2': [['GB', 50, 91, 'G'], ['DD', 86, 73, 'D'], ['DG', 14, 73, 'D'], ['DC', 63, 77, 'D'], ['DC', 37, 77, 'D'],
    ['MC', 38, 53, 'M'], ['MD', 86, 48, 'M'], ['MC', 62, 53, 'M'], ['BU', 63, 22, 'A'], ['BU', 37, 22, 'A'], ['MG', 14, 48, 'M']],
  '4-2-3-1': [['GB', 50, 91, 'G'], ['DD', 86, 73, 'D'], ['DG', 14, 73, 'D'], ['DC', 63, 77, 'D'], ['DC', 37, 77, 'D'],
    ['MDC', 37, 59, 'M'], ['MOD', 83, 37, 'M'], ['MDC', 63, 59, 'M'], ['BU', 50, 18, 'A'], ['MOC', 50, 39, 'M'], ['MOG', 17, 37, 'M']],
  '3-5-2': [['GB', 50, 91, 'G'], ['PD', 90, 49, 'D'], ['PG', 10, 49, 'D'], ['DC', 74, 76, 'D'], ['DC', 26, 76, 'D'],
    ['DC', 50, 78, 'D'], ['MC', 69, 54, 'M'], ['MDC', 50, 60, 'M'], ['BU', 63, 22, 'A'], ['BU', 37, 22, 'A'], ['MC', 31, 54, 'M']],
  '3-4-3': [['GB', 50, 91, 'G'], ['MD', 88, 50, 'M'], ['MG', 12, 50, 'M'], ['DC', 74, 76, 'D'], ['DC', 26, 76, 'D'],
    ['DC', 50, 78, 'D'], ['AD', 83, 27, 'A'], ['MC', 62, 55, 'M'], ['BU', 50, 19, 'A'], ['MC', 38, 55, 'M'], ['AG', 17, 27, 'A']],
  '5-3-2': [['GB', 50, 91, 'G'], ['PD', 91, 64, 'D'], ['PG', 9, 64, 'D'], ['DC', 71, 76, 'D'], ['DC', 29, 76, 'D'],
    ['DC', 50, 78, 'D'], ['MC', 72, 50, 'M'], ['MDC', 50, 55, 'M'], ['BU', 63, 22, 'A'], ['BU', 37, 22, 'A'], ['MC', 28, 50, 'M']],
};
/* Ordre de lecture (haut en bas, gauche à droite) : celui du clavier, Tab passe d'une case à sa voisine. */
const mcOrder = (defs) => defs.map((d, i) => i).sort((a, b) => defs[a][2] - defs[b][2] || defs[a][1] - defs[b][1]);
const MC_LINES = `<svg class="mc-lines" viewBox="0 0 68 105" preserveAspectRatio="none" aria-hidden="true">
  <rect x="1" y="1" width="66" height="103"/><line x1="1" y1="52.5" x2="67" y2="52.5"/><circle cx="34" cy="52.5" r="9.15"/>
  <rect x="13.85" y="1" width="40.3" height="16.5"/><rect x="24.85" y="1" width="18.3" height="5.5"/>
  <rect x="13.85" y="87.5" width="40.3" height="16.5"/><rect x="24.85" y="98.5" width="18.3" height="5.5"/></svg>`;
const MC = { sel: null, seqs: new Map(), seqMatch: null };

/* Ligne du poste de la fiche joueur (GB, DC, MDF, BU…) : G, D, M ou A. */
function mcLineOf(poste) {
  const p = String(poste || '').trim().toUpperCase();
  if (!p) return null;
  if (/^(GB|G|GK|GARDIEN)/.test(p)) return 'G';
  if (/^(D|LAT|PISTON|P[GD]$)/.test(p)) return 'D';
  if (/^(M|MIL)/.test(p)) return 'M';
  return /^(A|BU|RW|LW|ST|ATT|AV)/.test(p) ? 'A' : null;
}
const mcRows = () => [...(editing?.rows.values() || [])];
const mcShort = (p) => (p ? `${p.prenom ? `${p.prenom[0]}. ` : ''}${p.nom || ''}`.trim() : 'Joueur');
const mcSeqText = (id) => { const n = MC.seqs.get(id) || 0; return n ? `${n} séq.` : ''; };

/* Titulaires seulement, une case chacun, dans le système choisi : la base dit pareil (lmfc_v94.sql). */
function mcNormalize() {
  const taken = new Set();
  mcRows().sort((a, b) => a.player_id - b.player_id).forEach(r => {
    if (r.statut !== 'titulaire' || r.poste == null || r.poste < 0 || r.poste > 10 || taken.has(r.poste)) r.poste = null;
    else taken.add(r.poste);
  });
}
const mcAt = (slot) => mcRows().find(r => r.statut === 'titulaire' && r.poste === slot);

/* Ouverture d'un match (openMatch) : système, séquences des joueurs (après coup, sans rien décaler). */
function mcOpen(m) {
  editing.systeme = m?.systeme || null;
  MC.sel = null;
  document.getElementById('m-systeme').value = editing.systeme || '';
  document.getElementById('mcBox').classList.toggle('hidden', !editing.editable && !editing.systeme);
  if (MC.seqMatch !== (m?.id || null)) { MC.seqs = new Map(); MC.seqMatch = m?.id || null; }
  mcRender();   // terrain vide à sa taille pendant la lecture des joueurs
  if (m?.id) mcLoadSeqs(m.id);
}
async function mcLoadSeqs(id) {
  const { data: vids, error } = await sb.from('player_videos').select('id').eq('match_id', id);
  if (error) return console.warn('Vidéos du match illisibles (composition)', error.message);
  const ids = (vids || []).map(v => v.id), counts = new Map();
  if (ids.length) {
    const { data, error: e2 } = await sb.from('video_sequences').select('player_id').in('video_id', ids).eq('clip_analyse', false).limit(10000);
    if (e2) return console.warn('Séquences du match illisibles (composition)', e2.message);
    (data || []).forEach(s => counts.set(s.player_id, (counts.get(s.player_id) || 0) + 1));
  }
  if (editing?.id !== id) return;   // un autre match a été ouvert entre-temps
  MC.seqs = counts;
  mcRender();
}

/* Valeurs enregistrées avec le match (matchRow, mSavePlayers) : rien sans lmfc_v94.sql tant que le staff ne choisit pas de système. */
const mcUsed = () => !!editing.systeme || 'systeme' in (editing.orig || {});
const mcMatchValue = () => (mcUsed() ? { systeme: editing.systeme || null } : {});
const mcRowValue = (r) => (mcUsed() ? { poste: editing.systeme && r.statut === 'titulaire' ? r.poste ?? null : null } : {});

function mcToken(r, attrs) {
  const p = playerOf(r.player_id), seq = mcSeqText(r.player_id), name = playerName(p);
  const num = p?.numero != null ? escapeHtml(String(p.numero)) : '';
  return `<span class="mc-kit${p?.photo_url ? ' has-photo' : ''}">${p?.photo_url ? `${mpPhoto(p)}${num ? `<b>${num}</b>` : ''}` : num}</span>
    <span class="mc-name" title="${escapeHtml(name)}">${escapeHtml(mcShort(p))}</span><span class="mc-seq"${attrs}>${seq}</span>`;
}
function mcSlotHtml(def, i, can) {
  const [label, x, y] = def, r = mcAt(i), p = r && playerOf(r.player_id);
  const tag = can ? 'button' : 'div', on = r && MC.sel === r.player_id;
  const aria = r ? `${label} : ${playerName(p)}${p?.numero != null ? `, numéro ${p.numero}` : ''}${mcSeqText(r.player_id) ? `, ${MC.seqs.get(r.player_id)} séquences` : ''}`
    : `${label} : case libre`;
  const a = can ? ` type="button" data-mc-slot="${i}" aria-label="${escapeHtml(aria)}"${r ? ` data-mc-player="${r.player_id}" draggable="true" aria-pressed="${!!on}"` : ''}` : ` aria-label="${escapeHtml(aria)}" role="img"`;
  return `<${tag} class="mc-slot${r ? '' : ' is-empty'}${on ? ' is-sel' : ''}" style="left:${x}%;top:${y}%"${a}>
    <span class="mc-pos">${label}</span>${r ? mcToken(r, '') : '<span class="mc-kit"></span><span class="mc-name"></span><span class="mc-seq"></span>'}</${tag}>`;
}
function mcBenchHtml(title, list, can, empty, extra = '') {
  const item = (r) => {
    const p = playerOf(r.player_id), on = MC.sel === r.player_id, seq = mcSeqText(r.player_id);
    const inner = `<span class="mc-bnum">${p?.numero != null ? escapeHtml(String(p.numero)) : '–'}</span><span class="mc-bname">${escapeHtml(playerName(p))}</span><span class="mc-bseq">${seq}</span>`;
    return can ? `<li><button type="button" class="mc-bitem${on ? ' is-sel' : ''}" data-mc-player="${r.player_id}" draggable="true" aria-pressed="${on}">${inner}</button></li>`
      : `<li><span class="mc-bitem">${inner}</span></li>`;
  };
  return `<div class="mc-group"><p class="mc-gtitle">${title} <span>${list.length}</span>${extra}</p>
    ${list.length ? `<ul class="mc-blist">${list.map(item).join('')}</ul>` : `<p class="mc-none">${empty}</p>`}</div>`;
}

function mcRender() {
  const box = document.getElementById('mcBox');
  if (!editing || box.classList.contains('hidden')) return;
  mcNormalize();
  const can = editing.editable, defs = MC_SYSTEMS[editing.systeme] || [];
  const byName = (a, b) => playerName(playerOf(a.player_id)).localeCompare(playerName(playerOf(b.player_id)), 'fr');
  const rows = mcRows(), tit = rows.filter(r => r.statut === 'titulaire');
  const loose = tit.filter(r => r.poste == null || !defs.length).sort(byName), subs = rows.filter(r => r.statut === 'remplacant').sort(byName);
  const placed = defs.length ? tit.length - loose.length : 0;
  if (MC.sel != null && !editing.rows.has(MC.sel)) MC.sel = null;
  box.classList.toggle('is-picking', MC.sel != null && !!defs.length);
  document.getElementById('mcPitch').innerHTML = MC_LINES + (defs.length ? mcOrder(defs).map(i => mcSlotHtml(defs[i], i, can)).join('')
    : `<p class="mc-empty">${can ? 'Choisissez un système pour placer les titulaires.' : 'Pas de composition.'}</p>`);
  document.getElementById('mcCount').textContent = defs.length ? `${placed} / 11 placés` : '';
  const auto = can && defs.length && loose.length && placed < 11 ? ' <button type="button" class="btn btn-sm mc-auto" data-mc-auto>Placer</button>' : '';
  document.getElementById('mcBench').innerHTML = mcBenchHtml('Remplaçants', subs, can, 'Aucun remplaçant.')
    + mcBenchHtml(defs.length ? 'Titulaires sans poste' : 'Titulaires', loose, can, 'Aucun.', auto);
  const sel = MC.sel != null && playerOf(MC.sel), r = sel && editing.rows.get(MC.sel);
  document.getElementById('mcHint').innerHTML = !can ? '' : sel
    ? `<span><strong>${escapeHtml(playerName(sel))}</strong> : choisissez une case du terrain.</span>
      ${r.statut !== 'remplacant' ? '<button type="button" class="btn btn-sm" data-mc-bench>Sur le banc</button>' : ''}
      ${r.poste != null ? '<button type="button" class="btn btn-sm" data-mc-free>Sans poste</button>' : ''}
      <button type="button" class="btn btn-sm" data-mc-cancel>Annuler</button>`
    : defs.length ? '<span>Cliquez un joueur puis une case, ou glissez-le. Un remplaçant posé sur le terrain devient titulaire.</span>' : '';
}

/* Après un changement : la liste (statuts, tri) et le terrain se redessinent ; le focus revient où il était. */
function mcCommit(focus) {
  renderRows();
  if (focus) document.querySelector(`#mcBox ${focus}`)?.focus();
}
function mcPlace(pid, slot) {
  const r = editing.rows.get(pid);
  if (!r || !MC_SYSTEMS[editing.systeme]?.[slot]) return;
  const other = mcAt(slot);
  if (other && other !== r) {
    if (r.statut === 'titulaire' && r.poste != null) other.poste = r.poste;   // échange de cases
    else { other.poste = null; if (r.statut === 'remplacant') other.statut = 'remplacant'; }   // le remplacé prend sa place sur le banc
  }
  r.statut = 'titulaire';
  r.poste = slot;
  MC.sel = null;
  mcCommit(`[data-mc-slot="${slot}"]`);
}
function mcAutoPlace() {
  const defs = MC_SYSTEMS[editing.systeme];
  if (!defs) return;
  mcNormalize();
  const free = new Set(defs.map((_, i) => i).filter(i => !mcAt(i)));
  const loose = mcRows().filter(r => r.statut === 'titulaire' && r.poste == null);
  const take = (r, ok) => { const i = [...free].find(ok); if (i == null) return false; r.poste = i; free.delete(i); return true; };
  // Poste exact de la fiche (DC, BU…), puis même ligne, puis la première case libre.
  const rest = loose.filter(r => !take(r, i => defs[i][0] === String(playerOf(r.player_id)?.poste || '').trim().toUpperCase()));
  rest.filter(r => !take(r, i => defs[i][3] === mcLineOf(playerOf(r.player_id)?.poste))).forEach(r => take(r, () => true));
}

(function initCompo() {
  const box = document.getElementById('mcBox');
  if (!box) return;
  document.getElementById('m-systeme').addEventListener('change', (e) => {
    editing.systeme = e.target.value || null;
    MC.sel = null;
    mcAutoPlace();   // les titulaires sans case vont aux cases libres ; ceux déjà placés gardent leur numéro de case
    mcCommit();
  });
  box.addEventListener('click', (e) => {
    if (!editing?.editable) return;
    const t = e.target.closest('[data-mc-slot], [data-mc-player], [data-mc-bench], [data-mc-free], [data-mc-cancel], [data-mc-auto]');
    if (!t) return;
    const r = MC.sel != null && editing.rows.get(MC.sel);
    if (t.matches('[data-mc-auto]')) { mcAutoPlace(); return mcCommit(); }
    if (t.matches('[data-mc-cancel]')) { const back = MC.sel; MC.sel = null; return mcCommit(`[data-mc-player="${back}"]`); }
    if (t.matches('[data-mc-bench]') && r) { r.statut = 'remplacant'; r.poste = null; MC.sel = null; return mcCommit(`.mc-bitem[data-mc-player="${r.player_id}"]`); }
    if (t.matches('[data-mc-free]') && r) { r.poste = null; MC.sel = null; return mcCommit(`.mc-bitem[data-mc-player="${r.player_id}"]`); }
    const slot = t.dataset.mcSlot, pid = Number(t.dataset.mcPlayer) || null;
    if (r && slot != null && pid !== MC.sel) return mcPlace(MC.sel, Number(slot));   // joueur choisi → cette case
    MC.sel = pid === MC.sel ? null : pid;   // second clic : il est relâché
    mcCommit(pid ? `[data-mc-player="${pid}"]${slot != null ? '.mc-slot' : '.mc-bitem'}` : null);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && MC.sel != null) { e.stopPropagation(); const back = MC.sel; MC.sel = null; mcCommit(`[data-mc-player="${back}"]`); }
  });
  // Glisser à la souris : un joueur (terrain ou banc) vers une case, ou vers le banc.
  box.addEventListener('dragstart', (e) => {
    const t = e.target.closest('[data-mc-player]');
    if (!t || !editing?.editable) return;
    e.dataTransfer.setData('text/plain', t.dataset.mcPlayer);
    e.dataTransfer.effectAllowed = 'move';
  });
  const dropMark = (slot) => box.querySelectorAll('.mc-slot.is-drop').forEach(s => { if (s !== slot) s.classList.remove('is-drop'); });
  box.addEventListener('dragover', (e) => {
    const slot = e.target.closest('[data-mc-slot]');
    dropMark(slot);
    slot?.classList.add('is-drop');
    if (slot || e.target.closest('#mcBench')) e.preventDefault();
  });
  box.addEventListener('dragend', () => dropMark(null));
  box.addEventListener('drop', (e) => {
    dropMark(null);
    const pid = Number(e.dataTransfer.getData('text/plain')), r = editing?.rows.get(pid);
    if (!r) return;
    e.preventDefault();
    const slot = e.target.closest('[data-mc-slot]');
    if (slot) return mcPlace(pid, Number(slot.dataset.mcSlot));
    if (e.target.closest('#mcBench') && r.statut === 'titulaire') { r.statut = 'remplacant'; r.poste = null; MC.sel = null; mcCommit(); }
  });
})();
