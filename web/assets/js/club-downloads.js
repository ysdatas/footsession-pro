/* ============================================================
   LMFC Performance — club-downloads.js
   Mon club › Téléchargement des matchs (lmfc_v83.sql) : l'administrateur coche
   les joueurs qui peuvent télécharger la vidéo de leurs matchs (Mes vidéos).
   Les autres la regardent en ligne seulement. La base refuse le changement à
   tout autre compte (set_match_download, déclencheur sur players) et le Worker
   ne signe le lien de téléchargement qu'aux joueurs cochés.
   ============================================================ */

const DL = { players: [], teams: new Map(), team: '', q: '' };

(async () => {
  try {
    const ctx = await requireAuth();
    if (!ctx || ctx.profile.role !== 'admin') return;
    const [pl, tm] = await Promise.all([
      sb.from('players').select('id, prenom, nom, team_id, auth_user_id, telecharge_matchs').order('nom').order('prenom'),
      sb.from('teams').select('id, nom, sort_order').order('sort_order').order('nom'),
    ]);
    const card = document.getElementById('dlCard');
    card.classList.remove('hidden');
    if (pl.error) {
      console.error('Téléchargement des matchs : joueurs illisibles', pl.error);
      document.getElementById('dlList').innerHTML = `<p class="text-muted">${escapeHtml(pl.error.code === '42703'
        ? 'Passez lmfc_v83.sql dans Supabase pour choisir qui télécharge les matchs.' : pl.error.message)}</p>`;
      return;
    }
    DL.players = pl.data || [];
    (tm.data || []).forEach(t => DL.teams.set(t.id, t.nom));
    document.getElementById('dlTeam').innerHTML = `<option value="">Toutes les équipes</option>${(tm.data || [])
      .map(t => `<option value="${t.id}">${escapeHtml(t.nom)}</option>`).join('')}`;
    dlRender();
  } catch (e) {
    console.error('Téléchargement des matchs : chargement impossible', e);
  }
})();

const dlShown = () => DL.players.filter(p => (!DL.team || String(p.team_id) === DL.team)
  && (!DL.q || playerFullName(p).toLowerCase().includes(DL.q)));

function dlRender() {
  const allowed = DL.players.filter(p => p.telecharge_matchs).length, list = dlShown();
  document.getElementById('dlCount').textContent = `| ${allowed} autorisé${allowed > 1 ? 's' : ''}`;
  document.getElementById('dlList').innerHTML = list.length ? list.map(p => `
    <label class="dl-row"><input type="checkbox" data-dl-p="${p.id}"${p.telecharge_matchs ? ' checked' : ''} aria-label="${escapeHtml(`${playerFullName(p)} peut télécharger ses matchs`)}">
      <span class="dl-name">${escapeHtml(playerFullName(p))}</span>
      <small>${escapeHtml(DL.teams.get(p.team_id) || 'Sans équipe')}${p.auth_user_id ? '' : ' | pas encore de compte'}</small></label>`).join('')
    : '<p class="text-muted">Aucun joueur.</p>';
}

// Enregistré tout de suite ; refusé : la case revient comme avant.
async function dlSet(ids, on) {
  const { error } = await sb.rpc('set_match_download', { p_players: ids, p_on: on });
  if (error) {
    console.error('Téléchargement des matchs non enregistré', ids, error);
    toast(`Non enregistré : ${error.message}`, 'error');
  } else {
    DL.players.forEach(p => { if (ids.includes(p.id)) p.telecharge_matchs = on; });
  }
  dlRender();
}

document.getElementById('dlList').addEventListener('change', (e) => {
  const box = e.target.closest('[data-dl-p]');
  if (box) dlSet([Number(box.dataset.dlP)], box.checked);
});
document.getElementById('dlTools').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dl-all]');
  if (!b) return;
  const on = b.dataset.dlAll === '1', ids = dlShown().filter(p => p.telecharge_matchs !== on).map(p => p.id);
  if (ids.length) dlSet(ids, on);
});
document.getElementById('dlTeam').addEventListener('change', (e) => { DL.team = e.target.value; dlRender(); });
document.getElementById('dlSearch').addEventListener('input', (e) => { DL.q = e.target.value.trim().toLowerCase(); dlRender(); });
