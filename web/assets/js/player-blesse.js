/* ============================================================
   LMFC Performance — player-blesse.js : statut « Blessé » d'un joueur
   (lmfc_v81.sql). Un statut, rien d'autre : blessé depuis le …, ou pas.
   Sert à Réathlé, Joueurs et la fiche du joueur.
     - loadBlesses() → Map(player_id → { depuis }) ; vide sans la migration ;
     - canSetBlesse(role, niveau) : admin et réathlé sur tout joueur vu ;
       coach, prépa, analyste sur leurs équipes (= player_blesse_can_set) ;
     - blesseCell(player, row, editable) : la case « Blessé » ou la mention ;
     - bindBlesse(root, onChange) : un clic sur une case pose ou lève le
       statut (fenêtre « À partir du », aujourd'hui par défaut).
   La base décide de tout : un refus revient en message, la case se remet.
   ============================================================ */

const BLESSE_ALL = ['admin', 'reathle'], BLESSE_TEAM = ['coach', 'prepa', 'analyste'];
const canSetBlesse = (role, niveau) => (BLESSE_ALL.includes(role) && niveau !== 'aucun')
  || (BLESSE_TEAM.includes(role) && niveau === 'modification');

/* Jour de Paris (AAAA-MM-JJ), celui de la base. */
const parisDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' })
  .format(new Date(Date.now() + offset * 86400000));
const fmtDay = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : '');
const blesseLabel = (row) => (row ? `Blessé depuis le ${fmtDay(row.depuis)}` : '');

let blesseMissing = false;
async function loadBlesses() {
  const { data, error } = await sb.from('player_blesse').select('player_id, depuis');
  if (error) {
    blesseMissing = true;
    console.warn('Statut « Blessé » indisponible (lmfc_v81.sql non passée ?) :', error.message);
    return new Map();
  }
  return new Map((data || []).map(r => [Number(r.player_id), r]));
}

/* Case à cocher (si permis) suivie de « depuis le 08/12 » ; sinon la mention seule. */
function blesseCell(player, row, editable) {
  const name = escapeHtml(playerFullName(player));
  const since = row ? `<span class="blesse-since">depuis le ${escapeHtml(fmtDay(row.depuis))}</span>` : '';
  if (!editable || blesseMissing) return row ? `<span class="blesse-on">Blessé</span> ${since}` : '';
  return `<label class="blesse-check${row ? ' is-on' : ''}"><input type="checkbox" data-blesse="${player.id}"${row ? ' checked' : ''}
    aria-label="${name} blessé">Blessé</label>${since}`;
}

/* Pose ou lève le statut ; rend la nouvelle ligne (ou null), undefined si abandon ou refus. */
async function toggleBlesse(player, on) {
  const name = playerFullName(player);
  if (on) {
    const day = await askDialog(`Noter ${name} blessé ?\n\nÀ partir du :`, {
      input: parisDay(), ok: 'Noter blessé', inputAttrs: { type: 'date', min: parisDay(-365), max: parisDay() } });
    if (!day) return undefined;
    const { data, error } = await sb.rpc('player_set_blesse', { p_player: player.id, p_depuis: day });
    if (error) return blesseError(error);
    toast(`${name} : blessé depuis le ${fmtDay(data)}.`, 'success');
    return { player_id: player.id, depuis: data };
  }
  if (!await confirmDialog(`Lever le statut « Blessé » de ${name} ?`, { ok: 'Lever' })) return undefined;
  const { error } = await sb.rpc('player_unset_blesse', { p_player: player.id });
  if (error) return blesseError(error);
  toast(`${name} n’est plus noté blessé.`, 'success');
  return null;
}
function blesseError(error) {
  console.error('Statut « Blessé » :', error);
  toast(/PGRST202|function/i.test(`${error.code} ${error.message}`) ? updateNeeded(error.message) : error.message, 'error');
  return undefined;
}

/* Délégation : players(id) → la fiche ; onChange(id, ligne ou null) après un changement. */
function bindBlesse(root, players, onChange) {
  root.addEventListener('change', async (e) => {
    const box = e.target.closest?.('[data-blesse]');
    if (!box) return;
    const p = players(Number(box.dataset.blesse));
    const wanted = box.checked;
    box.checked = !wanted;   // la case suit la base, pas le clic
    if (!p) return;
    box.disabled = true;
    const row = await toggleBlesse(p, wanted);
    box.disabled = false;
    if (row !== undefined) onChange(p.id, row);
  });
}

/* Fiche du joueur : la case (si permis) ou la mention, dans la ligne du titre.
   level : player_level du compte (null pour le joueur lui-même). Jamais au lecteur. */
async function mountBlesse(box, player, level, role) {
  if (!box || !player || role === 'lecteur' || player.exterieur) return;
  const { data, error } = await sb.from('player_blesse').select('player_id, depuis').eq('player_id', player.id).maybeSingle();
  if (error) { blesseMissing = true; console.warn('Statut « Blessé » indisponible (lmfc_v81.sql non passée ?) :', error.message); return; }
  const editable = role !== 'joueur' && canSetBlesse(role, level);
  box.innerHTML = blesseCell(player, data, editable);
  if (!editable || box.dataset.bound) return;
  box.dataset.bound = '1';
  bindBlesse(box, () => player, (_, row) => {
    box.innerHTML = blesseCell(player, row, true);
    document.dispatchEvent(new CustomEvent('blesse-change', { detail: { player: player.id } }));   // suivi blessure (player-blessures.js)
  });
}
