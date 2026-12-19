/* ============================================================
   LMFC Performance — match-sheet-ui.js (matchs)
   « Coller la feuille de match » dans la fiche d'un match : la page « Le
   match » d'epreuves.fff.fr → aperçu (score, joueurs reconnus, à
   confirmer, à choisir, non reconnus ; statut, buts, cartons, minutes) →
   le staff corrige les associations → « Préremplir la fiche ».
   « Préremplir » enregistre (match-autosave.js) ; les valeurs lues sont
   gardées dans ext_data (lmfc_v33.sql) : une correction à la main
   s'affiche « FFF · modifié » (mpSrcHtml). Une valeur absente de la feuille ne remplace
   rien de ce que le staff a déjà saisi. Un joueur sans fiche (un pro qui
   descend) peut être gardé « hors plateforme » : sur ce match seulement,
   sans fiche ni statistiques (matches.hors_plateforme, lmfc_v37.sql).
   Dépend de match-sheet.js, fff-import.js, matchs-page.js (editing,
   clubPlayers, myProfile, addRow, renderRows, val).
   ============================================================ */

const SHEET = { parsed: null, rows: [] };
const SHEET_ST = { ok: ['Reconnu', 'is-new'], confirm: ['À confirmer', 'is-warn'], choose: ['À choisir', 'is-warn'], none: ['Non reconnu', ''],
  extra: ['Hors plateforme', 'is-warn'] };
const sheetDur = () => Number(document.getElementById('sheetDuree').value) || null;

function openSheet() {
  SHEET.parsed = null; SHEET.rows = [];
  document.getElementById('sheetText').value = '';
  document.getElementById('sheetStatus').textContent = '';
  document.getElementById('sheetPreview').innerHTML = '';
  document.getElementById('sheetApply').classList.add('hidden');
  openModal('sheetModal');
}

function sheetAnalyse() {
  const club = myProfile.clubs?.nom || 'Le Mans FC', teamId = Number(val('m-team')) || currentTeamId(), status = document.getElementById('sheetStatus');
  const parsed = msParse(document.getElementById('sheetText').value, club);
  SHEET.parsed = parsed;
  if (!parsed.team) {
    SHEET.rows = [];
    document.getElementById('sheetPreview').innerHTML = '';
    document.getElementById('sheetApply').classList.add('hidden');
    status.innerHTML = `<span class="text-danger">${escapeHtml(parsed.teams.length
      ? `Aucune composition de ${club} dans ce texte (équipes lues : ${parsed.teams.join(', ')}).`
      : 'Aucune composition trouvée. Copiez la page « Le match » d’une rencontre jouée (tout sélectionner).')}</span>`;
    return;
  }
  const found = msMatch(parsed.players.map(p => p.name), clubPlayers, teamId);
  SHEET.rows = parsed.players.map((p, i) => ({ ...p, ...found[i], on: found[i].status === 'ok' }));
  sheetRender();
}

function sheetRender() {
  const { parsed, rows } = SHEET, h = parsed.head, dur = sheetDur(), teamId = Number(val('m-team')) || currentTeamId();
  const team = clubPlayers.filter(p => playerInTeam(p, teamId)), num = (v) => (v === null || v === undefined ? '—' : v);
  // Proposés d'abord, puis l'équipe du match, puis tout le club : un joueur non reconnu s'attribue à la main.
  const others = clubPlayers.filter(p => !team.includes(p)).sort((a, b) => playerName(a).localeCompare(playerName(b), 'fr'));
  const options = (r) => {
    const first = r.candidates || [], opt = (p) => `<option value="${p.id}"${r.player?.id === p.id ? ' selected' : ''}>${escapeHtml(playerName(p))}</option>`;
    const group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map(opt).join('')}</optgroup>` : '');
    return `<option value="">— Ignorer —</option><option value="hors"${r.extra ? ' selected' : ''}>+ Hors plateforme</option>${first.map(opt).join('')}${group('Équipe du match', team.filter(p => !first.includes(p)))}${group('Autres joueurs du club', others.filter(p => !first.includes(p)))}`;
  };
  const counts = Object.fromEntries(Object.keys(SHEET_ST).map(k => [k, rows.filter(r => r.status === k).length]));
  document.getElementById('sheetStatus').textContent = [`${rows.length} joueurs lus pour ${parsed.team}`,
    counts.ok && `${counts.ok} reconnus`, counts.confirm && `${counts.confirm} à confirmer`, counts.choose && `${counts.choose} à choisir`,
    counts.none && `${counts.none} non reconnus (« + Hors plateforme » : gardé sur ce match, sans fiche)`, !parsed.goalsKnown && 'buteurs non publiés sur la feuille (buts laissés vides)'].filter(Boolean).join(' – ');
  document.getElementById('sheetPreview').innerHTML = `
    ${h ? `<label class="sheet-head"><input type="checkbox" id="sheetScore"${val('m-pour') === '' ? ' checked' : ''}>
      Reporter dans la fiche : <strong>${escapeHtml(h.home)} ${h.score_home ?? '–'} – ${h.score_away ?? '–'} ${escapeHtml(h.away)}</strong>
      | ${escapeHtml(h.competition)} | ${fmtDateFr(h.date)}${h.heure ? ` | ${h.heure}` : ''}</label>` : ''}
    ${counts.confirm ? '<button class="btn btn-sm" type="button" id="sheetConfirmAll">Tout confirmer</button>' : ''}
    <div class="sheet-wrap"><table class="table sheet-table">
      <thead><tr><th scope="col"><span class="sr-only">Retenu</span></th><th scope="col">Feuille</th><th scope="col">Fiche du club</th>
        <th scope="col">Statut</th><th scope="col">Min</th><th scope="col">Buts</th><th scope="col">Cartons</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr class="${r.on ? '' : 'is-off'}">
        <td><input type="checkbox" data-sheet-on="${i}" aria-label="Retenir ${escapeHtml(r.name)}"${r.on ? ' checked' : ''}${r.player || r.extra ? '' : ' disabled'}></td>
        <td><span class="sheet-num">${r.numero}</span> ${escapeHtml(r.name)} <span class="fff-st ${SHEET_ST[r.status][1]}">${SHEET_ST[r.status][0]}</span></td>
        <td><select data-sheet-player="${i}" aria-label="Fiche du club pour ${escapeHtml(r.name)}">${options(r)}</select></td>
        <td>${STATUT_MATCH_LABEL[r.statut]}${r.entre != null && r.statut === 'remplacant' ? ` (${r.entre}e)` : ''}</td>
        <td>${num(msMinutes(r, dur))}</td><td>${num(r.buts)}</td>
        <td>${r.cartons_jaunes ? `<span class="card-y" title="Carton jaune">${r.cartons_jaunes}</span>` : ''}${r.carton_rouge ? '<span class="card-r" title="Carton rouge">R</span>' : ''}${!r.cartons_jaunes && !r.carton_rouge ? '—' : ''}</td>
      </tr>`).join('')}</tbody></table></div>`;
  document.getElementById('sheetApply').classList.toggle('hidden', !rows.some(r => r.on && (r.player || r.extra)));
}

function sheetApply() {
  const dur = sheetDur();
  let n = 0;
  for (const r of SHEET.rows.filter(x => x.on && x.player)) {
    addRow(r.player.id);
    const row = editing.rows.get(r.player.id);
    const vals = { statut: r.statut, minutes: msMinutes(r, dur), buts: r.buts, cartons_jaunes: r.cartons_jaunes, carton_rouge: r.carton_rouge };
    Object.entries(vals).forEach(([k, v]) => { if (v !== null && v !== undefined) row[k] = v; });   // absent de la feuille : on garde la saisie
    row.ext_data = { source: 'fff-feuille', ...vals };
    n++;
  }
  // Hors plateforme : gardés sur ce match (même nom : remplacé), sans fiche.
  for (const r of SHEET.rows.filter(x => x.on && x.extra)) {
    const x = { nom: r.name, numero: r.numero ?? null, statut: r.statut || null, minutes: msMinutes(r, dur),
      buts: r.buts ?? null, cartons_jaunes: r.cartons_jaunes ?? null, carton_rouge: r.carton_rouge ?? null };
    const i = editing.extras.findIndex(e => e.nom.toLowerCase() === x.nom.toLowerCase());
    if (i >= 0) editing.extras[i] = x; else editing.extras.push(x);
    n++;
  }
  const h = SHEET.parsed.head, side = SHEET.parsed.side;
  if (h && document.getElementById('sheetScore')?.checked && (side === 'home' || side === 'away')) {
    const inc = fffIncoming(h, side), set = (id, v, always) => { const e = document.getElementById(id); if (v != null && (always || !e.value)) e.value = v; };
    set('m-pour', inc.score_pour, true); set('m-contre', inc.score_contre, true);
    set('m-adv', inc.adversaire); set('m-date', inc.date_match); set('m-heure', inc.heure); set('m-comp', inc.competition); set('m-lieu', inc.lieu);
  }
  renderRows();
  closeModal('sheetModal');
  toast(`${n} joueur${n > 1 ? 's' : ''} prérempli${n > 1 ? 's' : ''} : vérifiez la fiche, elle s’enregistre seule.`, 'success');
}

/* Badge d'une ligne du match (renderRows, matchs-page.js), sur une ligne : « FFF » = lue sur la feuille ;
   « FFF · modifié » = corrigée à la main depuis, le titre dit quoi et la valeur de la feuille.
   Rien sur la feuille vaut 0 but, 0 jaune, pas de rouge : ce n'est pas une modification. */
const MS_EDIT_KEYS = [['statut', 'statut'], ['minutes', 'minutes'], ['buts', 'buts'], ['cartons_jaunes', 'carton jaune'], ['carton_rouge', 'carton rouge']];
const msSame = (k, a, b) => (k === 'carton_rouge' ? !!a === !!b
  : k === 'buts' || k === 'cartons_jaunes' ? (a || 0) === (b || 0) : (a ?? null) === (b ?? null));
const msSheetValue = (k, v) => (k === 'statut' ? STATUT_MATCH_LABEL[v] || '—' : k === 'carton_rouge' ? (v ? 'oui' : 'non') : v ?? '—');
function mpSrcHtml(r) {
  if (!r.ext_data) return '';
  const edits = MS_EDIT_KEYS.filter(([k]) => k in r.ext_data && !msSame(k, r[k], r.ext_data[k]));
  const title = edits.length
    ? `Lu sur la feuille de match FFF, puis modifié à la main : ${edits.map(([k, l]) => `${l} (feuille : ${msSheetValue(k, r.ext_data[k])})`).join(', ')}`
    : 'Lu sur la feuille de match FFF';
  return `<span class="mp-src is-fff${edits.length ? ' is-edited' : ''}" title="${escapeHtml(title)}">FFF${edits.length ? '<span class="mp-src-mod"> · modifié</span>' : ''}</span>`;
}
function mpSrcNode(r) {
  const t = document.createElement('template');
  t.innerHTML = mpSrcHtml(r);
  return t.content.firstElementChild;
}

(function initSheet() {
  document.getElementById('btnSheet').addEventListener('click', openSheet);
  document.getElementById('sheetAnalyse').addEventListener('click', sheetAnalyse);
  document.getElementById('sheetApply').addEventListener('click', sheetApply);
  document.getElementById('sheetDuree').addEventListener('input', () => { if (SHEET.rows.length) sheetRender(); });
  const box = document.getElementById('sheetPreview');
  box.addEventListener('change', (e) => {
    const on = e.target.dataset.sheetOn, pick = e.target.dataset.sheetPlayer;
    if (on != null) SHEET.rows[Number(on)].on = e.target.checked;
    if (pick != null) {
      const r = SHEET.rows[Number(pick)];
      r.extra = e.target.value === 'hors';
      r.player = r.extra ? null : clubPlayers.find(p => p.id === Number(e.target.value)) || null;
      r.on = !!(r.player || r.extra);
      if (r.player) r.status = 'ok';   // choisi par le staff
      else if (r.extra) r.status = 'extra';
      else if (r.status === 'extra') r.status = 'none';   // repassé sur « Ignorer »
    }
    sheetRender();
  });
  box.addEventListener('click', (e) => {
    if (!e.target.closest('#sheetConfirmAll')) return;
    SHEET.rows.filter(r => r.status === 'confirm').forEach(r => { r.on = true; r.status = 'ok'; });
    sheetRender();
  });
})();
