/* ============================================================
   LMFC Performance — match-access.js (Retours de match)
   Rubrique « Accès des joueurs » d'un match (lmfc_v76.sql) : le staff
   décide qui, parmi les joueurs, peut consulter ce match dans son compte
   (Mes matchs) :
     - Personne (défaut) ; les joueurs de l'équipe du match ; ceux de la
       feuille de match ; des joueurs choisis (cases à cocher : la feuille,
       l'équipe du match, puis ceux déjà choisis) ;
     - enregistré avec le match (matchRow : maValue) ; la base n'écrit que
       si le compte peut modifier le match (matches_write) ;
     - le joueur voit infos, score et sa vidéo du match ; jamais le
       commentaire général, « À retenir » ni les notes du staff (my_matches()).
   Sans lmfc_v76.sql : la rubrique reste cachée et rien n'est envoyé.
   Dépend de matchs-page.js (editing, clubPlayers, playerOf, playerName, val),
   app.js (escapeHtml, playerInTeam).
   ============================================================ */

const MA = { ready: null, ids: new Set() };

/* Colonne présente ? Une seule question par page (un match ouvert le dit aussi). */
async function maReady(m) {
  if (m && 'acces_joueurs' in m) MA.ready = true;
  if (MA.ready !== null) return MA.ready;
  const { error } = await sb.from('matches').select('acces_joueurs').limit(1);
  if (error && !['42703', 'PGRST204'].includes(error.code)) console.warn('Accès des joueurs : vérification impossible', error);
  MA.ready = !error;
  return MA.ready;
}

/* À l'ouverture d'un match (openMatch), avant que l'enregistrement automatique ne démarre (mSaveStart). */
function maFill(m) {
  const box = document.getElementById('maBox'), sel = document.getElementById('m-acces');
  if (m && 'acces_joueurs' in m) MA.ready = true;   // un match lu avec la colonne : migration passée
  MA.ids = new Set((m?.acces_joueurs_ids || []).map(Number));
  sel.value = m?.acces_joueurs || 'aucun';
  sel.disabled = !editing.editable;
  box.classList.toggle('hidden', MA.ready !== true);
  maDraw();
  if (MA.ready === null) {   // première ouverture : la réponse arrive après, la rubrique apparaît alors
    maReady(m).then(ok => {
      box.classList.toggle('hidden', !ok);
      if (!ok || !editing) return;
      maDraw();
      if (MV.match) mvDraw();
      mSaveBase(['acces_joueurs', 'acces_joueurs_ids']);   // réglage lu, pas une modification (match-autosave.js)
    });
  }
}

/* Joueurs proposés à cocher : la feuille, l'équipe du match, puis ceux déjà choisis. */
function maCandidates() {
  const team = Number(val('m-team')) || editing?.orig?.team_id || null;
  const ids = new Set([...(editing?.rows?.keys() || []), ...clubPlayers.filter(p => team && playerInTeam(p, team)).map(p => p.id), ...MA.ids]);
  return [...ids].map(id => playerOf(id)).filter(Boolean).sort((a, b) => playerName(a).localeCompare(playerName(b), 'fr'));
}

function maDraw() {
  const mode = document.getElementById('m-acces').value, pick = document.getElementById('maPick');
  pick.classList.toggle('hidden', mode !== 'selection');
  if (mode === 'selection') {
    const list = maCandidates();
    pick.innerHTML = list.length ? list.map(p => `<label class="ma-chip"><input type="checkbox" value="${p.id}"${MA.ids.has(p.id) ? ' checked' : ''}${editing.editable ? '' : ' disabled'}>
      ${escapeHtml(playerName(p))}</label>`).join('')
      : '<p class="text-muted">Ajoutez des joueurs à la feuille ou choisissez l’équipe du match.</p>';
  } else pick.innerHTML = '';
  maCount();
}
function maCount() {
  const mode = document.getElementById('m-acces').value, n = maPlayers().length;
  document.getElementById('maCount').textContent = mode === 'aucun' ? '' : `${n} joueur${n > 1 ? 's' : ''}`;
}

/* Joueurs qui auront accès avec le réglage affiché (même règle que match_open_to, lmfc_v76.sql). */
function maPlayers() {
  if (MA.ready !== true) return [];
  const mode = document.getElementById('m-acces').value, team = Number(val('m-team')) || editing?.orig?.team_id || null;
  // Strict, comme la base : équipe principale ou « joue aussi en » (playerInTeam compte aussi les joueurs sans équipe).
  if (mode === 'equipe') return team ? clubPlayers.filter(p => p.team_id === team || (p.other_team_ids || []).includes(team)).map(p => p.id) : [];
  if (mode === 'feuille') return [...(editing?.rows?.keys() || [])];
  if (mode === 'selection') return [...MA.ids];
  return [];
}

/* Ce que la fiche enregistre : rien sans la migration. */
function maValue() {
  if (MA.ready !== true) return {};
  const mode = document.getElementById('m-acces').value;
  return { acces_joueurs: mode, acces_joueurs_ids: mode === 'selection' ? [...MA.ids] : [] };
}

document.getElementById('m-acces')?.addEventListener('change', () => { maDraw(); if (typeof mvDraw === 'function' && MV.match) mvDraw(); });
document.getElementById('m-team')?.addEventListener('change', () => { if (MA.ready) maDraw(); });
document.getElementById('maPick')?.addEventListener('change', (e) => {
  const box = e.target.closest('input[type="checkbox"]');
  if (!box) return;
  if (box.checked) MA.ids.add(Number(box.value)); else MA.ids.delete(Number(box.value));
  maCount();
  if (typeof mvDraw === 'function' && MV.match) mvDraw();
});
