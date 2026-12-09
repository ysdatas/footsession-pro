/* ============================================================
   LMFC Performance — player-exists.js
   « Nouveau joueur » : avant d'en créer un second, retrouver celui qui existe
   déjà dans le club (lmfc_v89.sql, club_player_directory) et l'ajouter à son
   équipe (player_join_team : une équipe du coach ; l'administrateur, toutes).
   Une seule fiche par joueur : ses données le suivent dans chaque équipe.
   Dépend de players-page.js (openPlayerModal, loadGrid) et de perf-metrics.js (normalizeName).
   ============================================================ */

const PX = { dir: null, loading: null };

async function pxDirectory() {
  if (PX.dir) return PX.dir;
  PX.loading ||= sb.rpc('club_player_directory').then(({ data, error }) => {
    if (error) {
      if (error.code !== 'PGRST202') console.warn('Joueurs du club illisibles', error.message);
      return [];
    }
    return (PX.dir = data || []);
  });
  return PX.loading;
}

async function pxCheck() {
  const box = document.getElementById('m-exists');
  const nom = normalizeName(document.getElementById('m-nom').value), pre = normalizeName(document.getElementById('m-prenom').value);
  if (document.getElementById('m-id').value || nom.length < 2) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const hits = (await pxDirectory()).filter(c => normalizeName(c.nom).startsWith(nom)
    && (!pre || normalizeName(c.prenom || '').startsWith(pre))).slice(0, 5);
  if (normalizeName(document.getElementById('m-nom').value) !== nom) return;   // la saisie a changé entre-temps
  const sel = document.getElementById('m-team'), team = Number(sel.value) || null;
  const teamLabel = team ? sel.selectedOptions[0]?.textContent || 'votre équipe' : null;
  box.classList.toggle('hidden', !hits.length);
  box.innerHTML = hits.length ? `<p class="m-exists-title">Déjà dans le club : ajoutez-le plutôt que d’en créer un second.</p>
    ${hits.map(c => `<div class="m-exists-row"><span><strong>${escapeHtml(`${c.prenom || ''} ${c.nom}`.trim())}</strong>
      <small>${escapeHtml(c.equipes || 'Sans équipe')}</small></span>${c.mine
        ? `<a class="btn btn-sm" href="player-performance?id=${Number(c.id)}">Ouvrir la fiche</a>`
        : `<button class="btn btn-sm" type="button" data-px-join="${Number(c.id)}"${team ? '' : ' disabled'}>${escapeHtml(team ? `Ajouter en ${teamLabel}` : 'Choisissez une équipe')}</button>`}</div>`).join('')}` : '';
}

async function pxJoin(btn) {
  const id = Number(btn.dataset.pxJoin), team = Number(document.getElementById('m-team').value) || null;
  if (!id || !team) return;
  btn.disabled = true;
  const { data, error } = await sb.rpc('player_join_team', { p_player: id, p_team: team });
  if (error) {
    console.error('Joueur non ajouté à l’équipe', id, team, error);
    toast(`Non ajouté : ${error.message}`, 'error');
    btn.disabled = false;
    return;
  }
  PX.dir = null; PX.loading = null;
  closeModal('playerModal');
  toast(data ? 'Joueur ajouté à votre équipe.' : 'Il était déjà dans cette équipe.', 'success');
  await loadGrid();
}

function pxInit() {
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = setTimeout(pxCheck, 200); };
  ['m-nom', 'm-prenom'].forEach(id => document.getElementById(id).addEventListener('input', later));
  document.getElementById('m-team').addEventListener('change', pxCheck);
  document.getElementById('m-exists').addEventListener('click', (e) => {
    const b = e.target.closest('[data-px-join]');
    if (b) pxJoin(b);
  });
}
