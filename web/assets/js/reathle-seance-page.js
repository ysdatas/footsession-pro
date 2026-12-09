/* ============================================================
   LMFC Performance — reathle-seance-page.js (page reathle-seance)
   Une séance de réathlé (lmfc_v84.sql) : titre, date, heure, durée, lieu,
   objectif, notes du staff ; joueurs (blessés en premier, avec la réponse de
   chacun : faite, RPE, ressenti) ; exercices (reathle-blocks.js).
     ?id=      ouvrir (un modèle : sans date ni joueurs) ;
     ?copie=   nouvelle séance, copie d'une autre (sans joueurs) ;
     ?modele=  nouvelle séance d'après un modèle (cree_depuis) ;
     sans rien : nouvelle séance.
   Enregistrer : rehab_session_save (la RLS décide), puis les notifications
   « séance prévue » mises en file par la base (rehabNotify). « Enregistrer
   comme modèle » crée un modèle à partir de la page, sans toucher la séance.
   Une séance d'un autre réathlé : lecture seule, « Dupliquer » seulement.
   ============================================================ */

const RE = { id: null, row: null, modele: false, cree: null, players: [], blesses: new Map(), picked: new Set(), answers: new Map(), busy: false };
const reEl = (id) => document.getElementById(id);
const RE_FIELDS = { titre: 'rsTitre', date_seance: 'rsDate', heure: 'rsHeure', duree_min: 'rsDuree', lieu: 'rsLieu', objectif: 'rsObjectif', notes_staff: 'rsNotes' };

(async () => {
  const ctx = await requireAuth();
  if (!ctx) return;
  fillUserBlock(ctx.profile.nom || 'Utilisateur', ROLE_LABELS[ctx.profile.role] || ctx.profile.role);
  reEl('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });
  bindBlocks();
  reEl('rsForm').addEventListener('submit', (e) => { e.preventDefault(); reSave(false); });
  reEl('rsAsModel').addEventListener('click', () => reSave(true));
  reEl('rsDelete').addEventListener('click', async () => { if (await rehabDelete(RE.row)) location.href = 'reathletisation?vue=seances'; });
  reEl('rsPlayerSearch').addEventListener('input', rePlayersRender);
  reEl('rsPlayers').addEventListener('change', (e) => {
    const box = e.target.closest('[data-re-player]');
    if (!box) return;
    const id = Number(box.dataset.rePlayer);
    if (box.checked) RE.picked.add(id); else RE.picked.delete(id);
    reEl('rsPlayersN').textContent = RE.picked.size ? String(RE.picked.size) : '';
  });
  await reLoad();
})();

async function reLoad() {
  const url = new URL(location.href), from = Number(url.searchParams.get('id') || url.searchParams.get('copie') || url.searchParams.get('modele')) || null;
  const [pRes, blesses, sRes] = await Promise.all([
    sb.from('players').select('id, nom, prenom, team_id, other_team_ids, exterieur').order('nom'),
    loadBlesses(),
    from ? sb.from('rehab_sessions').select('*, rehab_blocks(*), rehab_session_players(player_id, fait_le, rpe, ressenti)').eq('id', from).maybeSingle() : { data: null },
  ]);
  if (pRes.error) console.error('Joueurs illisibles', pRes.error);
  RE.players = (pRes.data || []).filter(p => !p.exterieur);
  RE.blesses = blesses;
  if (sRes.error || (from && !sRes.data)) {
    if (sRes.error) console.error('Séance de réathlé illisible', sRes.error);
    reEl('rsSub').textContent = sRes.error ? rehabError(sRes.error) : 'Séance introuvable (supprimée, ou d’un autre club).';
    reEl('rsForm').classList.add('hidden');
    return;
  }
  const s = sRes.data, blocks = (s?.rehab_blocks || []).sort((a, b) => a.ordre - b.ordre || a.id - b.id);
  if (url.searchParams.has('id') && s) {
    RE.id = s.id; RE.row = s; RE.modele = s.modele;
    (s.rehab_session_players || []).forEach(x => { RE.picked.add(Number(x.player_id)); RE.answers.set(Number(x.player_id), x); });
  } else if (s && url.searchParams.has('modele')) {
    RE.cree = s.id;   // d'après un modèle : ni date ni joueurs à reprendre
  }
  Object.entries(RE_FIELDS).forEach(([k, id]) => { reEl(id).value = s && !(k === 'date_seance' && !RE.id) ? (k === 'heure' ? rhHour(s[k]) : s[k] ?? '') : ''; });
  if (!RE.id && s && !s.modele && url.searchParams.has('copie')) reEl('rsTitre').value = `${s.titre} (copie)`;
  const readOnly = !!RE.id && !rehabCanWrite(s);
  rbSet(blocks, readOnly);
  reHead(readOnly);
  rePlayersRender();
}

function reHead(readOnly) {
  const s = RE.row;
  reEl('rsTitle').textContent = RE.id ? (RE.modele ? `Modèle : ${s.titre}` : s.titre) : RE.cree ? 'Nouvelle séance d’après un modèle' : 'Nouvelle séance de réathlé';
  document.title = `LMFC Performance — ${reEl('rsTitle').textContent}`;
  reEl('rsSub').textContent = readOnly ? 'Séance d’un autre préparateur : lecture seule. « Dupliquer » en fait une à vous.'
    : RE.modele ? 'Un modèle n’a ni date ni joueurs : « Utiliser » dans la liste en fait une séance.'
    : RE.id ? `${rhWhen(s)}${s.lieu ? ` | ${s.lieu}` : ''}` : 'Les joueurs choisis sont prévenus à l’enregistrement (s’ils ont activé les notifications).';
  document.querySelectorAll('.rs-dated').forEach(x => x.classList.toggle('hidden', RE.modele));
  reEl('rsDate').required = !RE.modele;
  reEl('rsForm').querySelectorAll('.rs-card:first-child input, .rs-card:first-child textarea, #rsPlayerSearch').forEach(x => { x.disabled = readOnly; });
  reEl('rsSave').classList.toggle('hidden', readOnly);
  reEl('rsAsModel').classList.toggle('hidden', RE.modele);
  reEl('rsDelete').classList.toggle('hidden', !RE.id || readOnly);
  reEl('rsCopy').classList.toggle('hidden', !RE.id || RE.modele);
  reEl('rsCopy').href = `reathle-seance?copie=${RE.id || ''}`;
  RE.readOnly = readOnly;
}

/* Joueurs : les cochés et les blessés d'abord, puis par nom ; la réponse de chacun. */
function rePlayersRender() {
  const box = reEl('rsPlayers'), q = searchKey(reEl('rsPlayerSearch').value.trim());
  const rank = (p) => (RE.picked.has(p.id) ? 0 : RE.blesses.has(p.id) ? 1 : 2);
  const list = RE.players.filter(p => !q || searchKey(playerFullName(p)).includes(q) || RE.picked.has(p.id))
    .sort((a, b) => rank(a) - rank(b) || playerFullName(a).localeCompare(playerFullName(b), 'fr'));
  reEl('rsPlayersN').textContent = RE.picked.size ? String(RE.picked.size) : '';
  box.innerHTML = !list.length ? '<p class="text-muted">Aucun joueur ne correspond.</p>' : list.map(p => {
    const a = RE.answers.get(p.id), b = RE.blesses.get(p.id), name = playerFullName(p);
    const answer = a?.fait_le ? `Faite | RPE ${a.rpe}${a.ressenti ? ` | « ${a.ressenti} »` : ''}` : a ? 'Pas encore faite' : '';
    return `<label class="rs-player${RE.picked.has(p.id) ? ' is-on' : ''}">
      <input type="checkbox" data-re-player="${p.id}"${RE.picked.has(p.id) ? ' checked' : ''}${RE.readOnly ? ' disabled' : ''}>
      <span class="rs-player-name">${escapeHtml(name)}${b ? ` <span class="blesse-on">Blessé</span>` : ''}</span>
      ${teamName(p.team_id) ? `<small class="text-muted">${escapeHtml(teamName(p.team_id))}</small>` : ''}
      ${answer ? `<small class="rs-answer">${escapeHtml(answer)}</small>` : ''}</label>`;
  }).join('');
}

function reData(asModel) {
  const v = (id) => reEl(id).value.trim();
  return { titre: v('rsTitre'), date_seance: asModel || RE.modele ? null : v('rsDate') || null, heure: asModel || RE.modele ? null : v('rsHeure') || null,
    duree_min: v('rsDuree') ? Number(v('rsDuree')) : null, lieu: v('rsLieu'), objectif: v('rsObjectif'), notes_staff: v('rsNotes'),
    modele: asModel || RE.modele, cree_depuis: asModel ? null : RE.cree, players: asModel || RE.modele ? [] : [...RE.picked], blocks: rbPayload() };
}

async function reSave(asModel) {
  if (RE.busy) return;
  const data = reData(asModel), status = reEl('rsStatus');
  if (!data.titre) { toast('Le titre est obligatoire.', 'error'); return reEl('rsTitre').focus(); }
  if (!data.modele && !data.date_seance) { toast('La date est obligatoire.', 'error'); return reEl('rsDate').focus(); }
  const gone = RE.id && !asModel ? [...RE.answers.values()].filter(a => a.fait_le && !RE.picked.has(Number(a.player_id))) : [];
  if (gone.length && !await confirmDialog(`${gone.length} joueur${gone.length > 1 ? 's retirés avaient' : ' retiré avait'} déjà fait la séance : sa réponse (RPE, ressenti) sera perdue. Enregistrer quand même ?`,
    { ok: 'Enregistrer' })) return;
  RE.busy = true;
  status.textContent = 'Enregistrement…';
  const { data: id, error } = await sb.rpc('rehab_session_save', { p_id: asModel ? null : RE.id, p_data: data });
  RE.busy = false;
  if (error) { console.error('Séance de réathlé non enregistrée', error); status.textContent = ''; return toast(rehabError(error), 'error'); }
  status.textContent = '';
  if (asModel) { toast('Modèle enregistré : il est dans la liste des modèles.', 'success'); return; }
  toast(RE.modele ? 'Modèle enregistré.' : 'Séance enregistrée.', 'success');
  await rehabNotify();   // avant de quitter la page : l'envoi serait coupé
  if (RE.id !== Number(id)) { location.replace(`reathle-seance?id=${id}`); return; }
  const { data: row } = await sb.from('rehab_sessions').select('*').eq('id', id).maybeSingle();
  if (row) { RE.row = row; reHead(false); }
}
